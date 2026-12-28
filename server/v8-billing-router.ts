/**
 * SERS v8.1-S10b — Billing, Dual-Mode ZATCA Invoicing, Signed Webhooks,
 * 21-Day Grace Period & Permanent Read-Only Faris Evidence Archive (`billingRouter`).
 *
 * Security & Domain Guarantees:
 * - Prices come exclusively from `shared/pricing-plans-2026.ts` with halala-exact 15% VAT.
 * - All 3 legal consents (`validateCheckoutConsents`) are strictly enforced on checkout.
 * - `processPaymentWebhook` strictly verifies HMAC-SHA256 via `crypto.timingSafeEqual`
 *   AND enforces atomic idempotency via `billing_webhook_events` `UNIQUE(provider, eventId)`.
 * - `approvePurchaseOrder` is strictly `adminProcedure` (platform admin only).
 * - Strict active org membership (`memberships.status = "active"`) on all org-scoped operations.
 * - 21-day grace period (`BILLING_GRACE_DAYS = 21`) on expiry.
 * - Permanent Read-Only Faris Evidence Archive (`getFarisPermanentArchive`): NEVER locked out,
 *   even when `status === "faris_archive_readonly"` or `"canceled"`.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations, outputs, workItems } from "../drizzle/domain-core";
import { evidenceCaptureInbox } from "../drizzle/evidence-interlink";
import {
  billingInvoices,
  billingSubscriptions,
  billingWebhookEvents,
  type BillingInvoice,
  type BillingSubscription,
} from "../drizzle/launch-commerce";
import { portfolios } from "../drizzle/schema";
import {
  BILLING_GRACE_DAYS,
  computeSubscriptionLifecycleState,
  PAYMENT_PROVIDER_LABELS_AR,
  PAYMENT_PROVIDERS,
  ZATCA_MODES,
  type BillingConsentsSnapshot,
  type PaymentProvider,
  type SubscriptionLifecycleComputed,
  type ZatcaMode,
} from "../shared/launch-commerce-contracts";
import {
  CHECKOUT_CONSENTS,
  getPricingPlan,
  isPricingPlanId,
  PRICING_PLANS_2026,
  splitVatInclusive,
  validateCheckoutConsents,
  type PricingPlanId,
} from "../shared/pricing-plans-2026";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { createAuditLog, getDb } from "./db";
import { isMySqlDuplicateEntryError } from "./mysql-errors";
import {
  computeHalalaVatSplit,
  createZatcaAdapter,
  renderZatcaQrSvg,
  renderZatcaTaxInvoicePdf,
  ZATCA_GENESIS_PIH,
  type ZatcaAdapter,
  type ZatcaPdfRendererFn,
} from "./v8-zatca-adapter";

// ─── Constants & Helpers ─────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
const ANNUAL_PERIOD_DAYS = 365;
const SEMESTER_PERIOD_DAYS = 180;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;

function randomCode(len: number): string {
  const bytes = randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return out;
}

function generateCheckoutRef(provider: PaymentProvider, now: Date): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const prefix = provider === "moyasar" ? "MOY" : provider === "tamara" ? "TAM" : "PO";
  return `${prefix}-${ym}-${randomCode(8)}`;
}

function generateInvoiceNumber(now: Date, icv: number): string {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const seq = String(icv).padStart(4, "0");
  return `SERS-INV-${ym}-${seq}-${randomCode(4)}`;
}

function hashIp(ip: string | undefined): string | null {
  if (!ip) return null;
  const salt = process.env.JWT_SECRET || "sers-billing-ip";
  return createHash("sha256").update(`${salt}:${ip}`, "utf8").digest("hex");
}

function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function resolveWebhookSecret(
  provider: PaymentProvider,
  explicitSecret?: string,
): string | null {
  if (explicitSecret && explicitSecret.trim().length > 0) {
    return explicitSecret.trim();
  }
  const byProvider =
    provider === "moyasar"
      ? process.env.MOYASAR_WEBHOOK_SECRET
      : provider === "tamara"
        ? process.env.TAMARA_WEBHOOK_SECRET
        : process.env.BANK_PO_WEBHOOK_SECRET;
  const candidate = byProvider?.trim() || process.env.BILLING_WEBHOOK_SECRET?.trim() || "";
  return candidate.length > 0 ? candidate : null;
}

/**
 * Computes canonical hex HMAC-SHA256 signature over raw webhook payload.
 */
export function computePaymentWebhookSignature(rawPayload: string, secret: string): string {
  return createHmac("sha256", secret).update(rawPayload, "utf8").digest("hex");
}

/**
 * Strictly verifies an HMAC-SHA256 webhook signature using constant-time `crypto.timingSafeEqual`.
 * Fails closed on empty secret, malformed hex, or length mismatch.
 */
export function verifyPaymentWebhookSignature(input: {
  provider: PaymentProvider;
  rawPayload: string;
  signature: string;
  secret?: string;
}): boolean {
  const secret = resolveWebhookSecret(input.provider, input.secret);
  if (!secret || !input.rawPayload || !input.signature) {
    return false;
  }

  const cleanedSig = input.signature.trim().replace(/^sha256=/i, "");
  if (!/^[a-fA-F0-9]{64}$/.test(cleanedSig)) {
    return false;
  }

  const expectedHex = computePaymentWebhookSignature(input.rawPayload, secret);
  const actualBuf = Buffer.from(cleanedSig.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "hex");

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة بيانات الفوترة غير متاحة حالياً.",
    });
  }
  return db;
}

async function assertActiveOrgMembership(
  db: DbInstance,
  organizationId: number,
  userId: number,
): Promise<{
  org: { id: number; name: string };
  membership: { id: number; role: string; status: string };
}> {
  const [org] = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "المدرسة المطلوبة غير موجودة.",
    });
  }

  const [membership] = await db
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك عضوية نشطة في هذه المدرسة.",
    });
  }

  return { org, membership };
}

function isOrgAdminRole(role: string): boolean {
  return role === "owner" || role === "admin";
}

function formatInvoiceSummary(inv: BillingInvoice) {
  return {
    id: inv.id,
    subscriptionId: inv.subscriptionId,
    invoiceNumber: inv.invoiceNumber,
    invoiceUuid: inv.invoiceUuid,
    icv: inv.icv,
    pih: inv.pih,
    invoiceXmlHash: inv.invoiceXmlHash,
    zatcaMode: inv.zatcaMode,
    invoiceKind: inv.invoiceKind,
    planId: inv.planId,
    planNameAr: inv.planNameAr,
    provider: inv.provider,
    providerRef: inv.providerRef,
    sellerNameAr: inv.sellerNameAr,
    sellerVatNumber: inv.sellerVatNumber,
    sellerCrNumber: inv.sellerCrNumber,
    buyerNameAr: inv.buyerNameAr,
    buyerVatNumber: inv.buyerVatNumber,
    currency: inv.currency,
    netHalalas: inv.netHalalas,
    vatHalalas: inv.vatHalalas,
    totalHalalas: inv.totalHalalas,
    netSar: inv.netHalalas / 100,
    vatSar: inv.vatHalalas / 100,
    totalSar: inv.totalHalalas / 100,
    tlvQrBase64: inv.tlvQrBase64,
    clearanceStatus: inv.clearanceStatus,
    issuedAtIso: inv.issuedAt.toISOString(),
  };
}

function formatSubscriptionSummary(
  sub: BillingSubscription,
  lifecycle: SubscriptionLifecycleComputed,
  options: { redactSensitiveFinancials?: boolean } = {},
) {
  const redact = options.redactSensitiveFinancials === true;
  return {
    id: sub.id,
    userId: sub.userId,
    organizationId: sub.organizationId,
    planId: sub.planId,
    provider: sub.provider,
    storedStatus: sub.status,
    effectiveStatus: lifecycle.effectiveStatus,
    billingPeriod: sub.billingPeriod,
    amountHalalas: sub.amountHalalas,
    netHalalas: sub.netHalalas,
    vatHalalas: sub.vatHalalas,
    amountSar: sub.amountHalalas / 100,
    netSar: sub.netHalalas / 100,
    vatSar: sub.vatHalalas / 100,
    currency: sub.currency,
    providerCheckoutRef: redact ? null : sub.providerCheckoutRef,
    providerPaymentStatus: sub.providerPaymentStatus,
    poDocumentRef: redact ? null : sub.poDocumentRef,
    buyerNameAr: redact ? null : sub.buyerNameAr,
    buyerVatNumber: redact ? null : sub.buyerVatNumber,
    currentPeriodStartAtIso: sub.currentPeriodStartAt?.toISOString() ?? null,
    currentPeriodEndAtIso: sub.currentPeriodEndAt?.toISOString() ?? null,
    graceEndsAtIso: lifecycle.graceEndsAtIso,
    canceledAtIso: sub.canceledAt?.toISOString() ?? null,
    invoiceCounter: sub.invoiceCounter,
    approvedAtIso: sub.approvedAt?.toISOString() ?? null,
    createdAtIso: sub.createdAt.toISOString(),
    updatedAtIso: sub.updatedAt.toISOString(),
  };
}

function buildProviderReadiness() {
  const moyasarLive = Boolean(process.env.MOYASAR_SECRET_KEY?.trim());
  const tamaraLive = Boolean(process.env.TAMARA_API_TOKEN?.trim());
  return [
    {
      provider: "moyasar" as const,
      labelAr: PAYMENT_PROVIDER_LABELS_AR.moyasar,
      ready: true,
      mode: moyasarLive ? ("live" as const) : ("sandbox" as const),
      supportsInstallments: false,
      descriptionAr: "دفع فوري ببطاقات مدى وفيزا وماستركارد وآبل باي مع إصدار فاتورة ZATCA تلقائياً.",
    },
    {
      provider: "tamara" as const,
      labelAr: PAYMENT_PROVIDER_LABELS_AR.tamara,
      ready: true,
      mode: tamaraLive ? ("live" as const) : ("sandbox" as const),
      supportsInstallments: true,
      descriptionAr: "قسّم اشتراكك السنوي على 4 دفعات متساوية بدون فوائد أو رسوم إضافية.",
    },
    {
      provider: "bank_po" as const,
      labelAr: PAYMENT_PROVIDER_LABELS_AR.bank_po,
      ready: true,
      mode: "live" as const,
      supportsInstallments: false,
      descriptionAr: "للمدارس والمجمّعات التعليمية: إصدار مرجع أمر شراء وتحويل بنكي وتفعيل رسمي مع فاتورة ضريبية.",
    },
  ];
}

// ─── Input Schemas ───────────────────────────────────────────────────────────

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(v => !/[<>{}\u0000-\u001f]/.test(v), "يحتوي النص على رموز غير مسموح بها.");

const initiateCheckoutInputSchema = z
  .object({
    planId: z.string().trim().max(48).refine(isPricingPlanId, "الباقة المختارة غير معروفة."),
    provider: z.enum(PAYMENT_PROVIDERS),
    billingPeriod: z.enum(["annual", "semester"]).default("annual"),
    organizationId: z.number().int().positive().optional(),
    buyerNameAr: safeText(180).optional(),
    buyerVatNumber: z
      .string()
      .trim()
      .regex(/^\d{15}$/, "الرقم الضريبي للمشتري يجب أن يتكون من 15 رقماً.")
      .optional()
      .or(z.literal("").transform(() => undefined)),
    poDocumentRef: safeText(160).optional(),
    consents: z
      .object({
        terms: z.boolean(),
        refund: z.boolean(),
        digital_exception: z.boolean(),
      })
      .strict(),
  })
  .strict();

const processWebhookInputSchema = z
  .object({
    provider: z.enum(PAYMENT_PROVIDERS),
    eventId: z.string().trim().min(3).max(128),
    eventType: z.enum(["payment.paid", "payment.failed", "payment.refunded"]),
    providerCheckoutRef: z.string().trim().min(3).max(128),
    rawPayload: z.string().min(2).max(32_000),
    signature: z.string().trim().min(16).max(256),
    zatcaMode: z.enum(ZATCA_MODES).optional(),
  })
  .strict();

const approvePurchaseOrderInputSchema = z
  .object({
    subscriptionId: z.number().int().positive(),
    poDocumentRef: safeText(160).optional(),
    zatcaMode: z.enum(ZATCA_MODES).optional(),
  })
  .strict();

// ─── Router Factory ──────────────────────────────────────────────────────────

export interface CreateBillingRouterOptions {
  zatcaAdapter?: ZatcaAdapter;
  renderPdf?: ZatcaPdfRendererFn;
  now?: () => Date;
  webhookSecret?: string;
}

export function createBillingRouter(options: CreateBillingRouterOptions = {}) {
  const zatca = options.zatcaAdapter ?? createZatcaAdapter();
  const nowFn = options.now ?? (() => new Date());

  async function activateAndIssueInvoiceInTx(
    tx: DbInstance,
    sub: BillingSubscription,
    params: {
      now: Date;
      providerRef: string;
      zatcaMode?: ZatcaMode;
      approvedByUserId?: number | null;
      poDocumentRef?: string | null;
    },
  ): Promise<{ invoice: BillingInvoice; periodEnd: Date; graceEnd: Date }> {
    const planId = (isPricingPlanId(sub.planId) ? sub.planId : "pro") as PricingPlanId;
    const plan = getPricingPlan(planId);
    const periodDays = sub.billingPeriod === "semester" ? SEMESTER_PERIOD_DAYS : ANNUAL_PERIOD_DAYS;
    const periodStart = params.now;
    const periodEnd = new Date(periodStart.getTime() + periodDays * DAY_MS);
    const graceEnd = new Date(periodEnd.getTime() + BILLING_GRACE_DAYS * DAY_MS);
    const nextIcv = (sub.invoiceCounter ?? 0) + 1;

    const invoiceNumber = generateInvoiceNumber(params.now, nextIcv);
    const issued = zatca.issueInvoice({
      invoiceNumber,
      icv: nextIcv,
      previousInvoiceHash: sub.lastInvoiceHash || ZATCA_GENESIS_PIH,
      issuedAt: params.now,
      invoiceKind: sub.buyerVatNumber || sub.organizationId ? "standard" : "simplified",
      mode: params.zatcaMode ?? zatca.seller.defaultMode,
      planId: plan.id,
      planNameAr: plan.nameAr,
      provider: sub.provider,
      providerRef: params.providerRef,
      buyerNameAr: sub.buyerNameAr || "عميل منصة سيرس SERS",
      buyerVatNumber: sub.buyerVatNumber ?? null,
      totalSar: sub.amountHalalas / 100,
    });

    await tx
      .update(billingSubscriptions)
      .set({
        status: "active",
        providerPaymentStatus: "paid",
        currentPeriodStartAt: periodStart,
        currentPeriodEndAt: periodEnd,
        graceEndsAt: graceEnd,
        canceledAt: null,
        invoiceCounter: nextIcv,
        lastInvoiceHash: issued.invoiceXmlHash,
        ...(params.poDocumentRef ? { poDocumentRef: params.poDocumentRef } : {}),
        ...(params.approvedByUserId
          ? { approvedByUserId: params.approvedByUserId, approvedAt: params.now }
          : {}),
      })
      .where(eq(billingSubscriptions.id, sub.id));

    const [inserted] = await tx
      .insert(billingInvoices)
      .values({
        subscriptionId: sub.id,
        userId: sub.userId,
        organizationId: sub.organizationId,
        invoiceNumber: issued.invoiceNumber,
        invoiceUuid: issued.invoiceUuid,
        icv: issued.icv,
        pih: issued.pih,
        invoiceXmlHash: issued.invoiceXmlHash,
        zatcaMode: issued.zatcaMode,
        invoiceKind: issued.invoiceKind,
        planId: issued.planId,
        planNameAr: issued.planNameAr,
        provider: issued.provider,
        providerRef: issued.providerRef,
        sellerNameAr: issued.sellerNameAr,
        sellerVatNumber: issued.sellerVatNumber,
        sellerCrNumber: issued.sellerCrNumber,
        buyerNameAr: issued.buyerNameAr,
        buyerVatNumber: issued.buyerVatNumber,
        currency: issued.currency,
        netHalalas: issued.netHalalas,
        vatHalalas: issued.vatHalalas,
        totalHalalas: issued.totalHalalas,
        tlvQrBase64: issued.tlvQrBase64,
        ublXml: issued.ublXml,
        clearanceStatus: issued.clearanceStatus,
        issuedAt: issued.issuedAt,
      })
      .$returningId();

    const [invoice] = await tx
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.id, inserted!.id))
      .limit(1);

    if (!invoice) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "تعذر استرجاع الفاتورة الضريبية بعد إصدارها.",
      });
    }

    return { invoice, periodEnd, graceEnd };
  }

  async function assertInvoiceReadAccess(
    db: DbInstance,
    invoice: BillingInvoice,
    user: { id: number; role: string },
  ): Promise<void> {
    if (user.role === "admin" || invoice.userId === user.id) {
      return;
    }
    if (invoice.organizationId !== null) {
      const { membership } = await assertActiveOrgMembership(db, invoice.organizationId, user.id);
      if (isOrgAdminRole(membership.role)) {
        return;
      }
    }
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية الوصول إلى هذه الفاتورة الضريبية.",
    });
  }

  return router({
    /**
     * 1. Active subscription overview with live 21-day grace period state,
     *    permanent Faris archive guarantee, invoices, and provider readiness.
     */
    getSubscriptionOverview: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive().optional() }).strict().optional())
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const now = nowFn();

        let scopeOrg: { id: number; name: string } | null = null;
        let isOrgAdmin = false;

        if (input?.organizationId !== undefined) {
          const resolved = await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);
          scopeOrg = resolved.org;
          isOrgAdmin = isOrgAdminRole(resolved.membership.role);
        }

        const subQueryCondition = scopeOrg
          ? eq(billingSubscriptions.organizationId, scopeOrg.id)
          : and(
              eq(billingSubscriptions.userId, ctx.user.id),
              isNull(billingSubscriptions.organizationId),
            );

        const [latestSub] = await db
          .select()
          .from(billingSubscriptions)
          .where(subQueryCondition)
          .orderBy(desc(billingSubscriptions.updatedAt), desc(billingSubscriptions.id))
          .limit(1);

        const lifecycle: SubscriptionLifecycleComputed = latestSub
          ? computeSubscriptionLifecycleState({
              status: latestSub.status,
              currentPeriodEndAt: latestSub.currentPeriodEndAt,
              graceEndsAt: latestSub.graceEndsAt,
              now,
            })
          : computeSubscriptionLifecycleState({
              status: "trial",
              currentPeriodEndAt: null,
              graceEndsAt: null,
              now,
            });

        const activePlanId: PricingPlanId =
          latestSub && isPricingPlanId(latestSub.planId) ? latestSub.planId : "free";
        const activePlan = getPricingPlan(activePlanId);

        const canViewOrgFinancials = !scopeOrg || isOrgAdmin;

        const invoiceCondition = scopeOrg
          ? eq(billingInvoices.organizationId, scopeOrg.id)
          : and(eq(billingInvoices.userId, ctx.user.id), isNull(billingInvoices.organizationId));

        const invoiceRows = canViewOrgFinancials
          ? await db
              .select()
              .from(billingInvoices)
              .where(invoiceCondition)
              .orderBy(desc(billingInvoices.issuedAt), desc(billingInvoices.id))
              .limit(50)
          : [];

        return {
          organizationId: scopeOrg?.id ?? null,
          organizationName: scopeOrg?.name ?? null,
          isOrgAdmin,
          activePlan: {
            ...activePlan,
            vatBreakdown: splitVatInclusive(activePlan.priceSar),
          },
          subscription: latestSub
            ? formatSubscriptionSummary(latestSub, lifecycle, {
                redactSensitiveFinancials: !canViewOrgFinancials,
              })
            : null,
          lifecycle,
          graceDaysPolicy: BILLING_GRACE_DAYS,
          farisArchiveReadOnlyAlwaysAccessible: true as const,
          invoices: canViewOrgFinancials ? invoiceRows.map(formatInvoiceSummary) : [],
          providers: buildProviderReadiness(),
          availablePlans: PRICING_PLANS_2026.map(p => ({
            ...p,
            vatBreakdown: splitVatInclusive(p.priceSar),
          })),
          requiredConsents: CHECKOUT_CONSENTS,
          zatcaConfig: {
            defaultMode: zatca.seller.defaultMode,
            sellerNameAr: zatca.seller.sellerNameAr,
            vatPlaceholderActive: zatca.seller.vatPlaceholderActive,
            crPlaceholderActive: zatca.seller.crPlaceholderActive,
          },
        };
      }),

    /**
     * 2. Initiates checkout for Moyasar, Tamara (4 installments), or School Bank PO.
     *    Strictly validates plan from `shared/pricing-plans-2026.ts` and all 3 legal consents.
     */
    initiateCheckout: protectedProcedure
      .input(initiateCheckoutInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const now = nowFn();

        const consentCheck = validateCheckoutConsents(input.consents);
        if (!consentCheck.ok) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `يجب تأكيد جميع الموافقات القانونية الثلاث قبل المتابعة (${consentCheck.missing.join(", ")}).`,
          });
        }

        const plan = getPricingPlan(input.planId as PricingPlanId);
        if (plan.priceSar <= 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "الباقة المجانية لا تتطلب عملية دفع إلكتروني.",
          });
        }

        if (input.provider === "bank_po" && !plan.acceptsPurchaseOrder) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "أمر الشراء والتحويل البنكي متاح لباقات المدارس والمجمّعات فقط.",
          });
        }

        if (input.provider === "tamara" && !plan.installmentOf4Sar) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "التقسيط عبر تمارا غير متاح لهذه الباقة؛ يرجى اختيار أمر الشراء أو الدفع المباشر.",
          });
        }

        if (input.billingPeriod === "semester" && !plan.semesterPriceSar) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "خيار الاشتراك الفصلي غير متاح لهذه الباقة.",
          });
        }

        let resolvedOrgId: number | null = null;
        let resolvedBuyerName = input.buyerNameAr || ctx.user.name || "مشترك منصة سيرس SERS";

        if (plan.audience === "school" || input.organizationId !== undefined) {
          if (input.organizationId === undefined) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "يجب تحديد المدرسة (organizationId) لاشتراكات المدارس والمجمّعات.",
            });
          }
          const { org, membership } = await assertActiveOrgMembership(
            db,
            input.organizationId,
            ctx.user.id,
          );
          if (!isOrgAdminRole(membership.role)) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "تفعيل اشتراكات المدرسة مقصور على مدير المدرسة أو مسؤول الحساب النشط.",
            });
          }
          resolvedOrgId = org.id;
          resolvedBuyerName = input.buyerNameAr || org.name;
        }

        const totalSar =
          input.billingPeriod === "semester" && plan.semesterPriceSar
            ? plan.semesterPriceSar
            : plan.priceSar;
        const amounts = computeHalalaVatSplit(totalSar);
        const providerCheckoutRef = generateCheckoutRef(input.provider, now);

        const consentsSnapshot: BillingConsentsSnapshot = {
          terms: true,
          refund: true,
          digital_exception: true,
          acceptedAtIso: now.toISOString(),
          ipHash: hashIp(ctx.req.ip || ctx.req.socket?.remoteAddress),
        };

        const providerPaymentStatus =
          input.provider === "bank_po" ? "pending_po_verification" : "pending";

        const [inserted] = await db
          .insert(billingSubscriptions)
          .values({
            userId: ctx.user.id,
            organizationId: resolvedOrgId,
            planId: plan.id,
            provider: input.provider,
            status: "trial",
            billingPeriod: input.billingPeriod,
            amountHalalas: amounts.totalHalalas,
            netHalalas: amounts.netHalalas,
            vatHalalas: amounts.vatHalalas,
            currency: "SAR",
            consentsJson: consentsSnapshot,
            providerCheckoutRef,
            providerPaymentStatus,
            poDocumentRef: input.poDocumentRef ?? null,
            buyerNameAr: resolvedBuyerName,
            buyerVatNumber: input.buyerVatNumber ?? null,
            invoiceCounter: 0,
          })
          .$returningId();

        await createAuditLog({
          actorUserId: ctx.user.id,
          action: "billing.checkout_initiated",
          resourceType: "billing_subscription",
          resourceId: String(inserted!.id),
          metadata: {
            planId: plan.id,
            provider: input.provider,
            organizationId: resolvedOrgId,
            totalHalalas: amounts.totalHalalas,
          },
        }).catch(() => undefined);

        const installmentOf4Sar =
          input.provider === "tamara"
            ? Math.round((totalSar / 4) * 100) / 100
            : null;

        return {
          subscriptionId: inserted!.id,
          planId: plan.id,
          planNameAr: plan.nameAr,
          provider: input.provider,
          providerLabelAr: PAYMENT_PROVIDER_LABELS_AR[input.provider],
          providerCheckoutRef,
          providerPaymentStatus,
          billingPeriod: input.billingPeriod,
          totalHalalas: amounts.totalHalalas,
          netHalalas: amounts.netHalalas,
          vatHalalas: amounts.vatHalalas,
          totalSar: amounts.totalHalalas / 100,
          netSar: amounts.netHalalas / 100,
          vatSar: amounts.vatHalalas / 100,
          consentsAcceptedAtIso: consentsSnapshot.acceptedAtIso,
          moyasarIntent:
            input.provider === "moyasar"
              ? {
                  checkoutRef: providerCheckoutRef,
                  amountHalalas: amounts.totalHalalas,
                  currency: "SAR" as const,
                  supportedMethods: ["mada", "visa", "mastercard", "applepay"] as const,
                  mode: process.env.MOYASAR_SECRET_KEY?.trim() ? ("live" as const) : ("sandbox" as const),
                }
              : null,
          tamaraInstallments:
            input.provider === "tamara" && installmentOf4Sar !== null
              ? {
                  checkoutRef: providerCheckoutRef,
                  installmentsCount: 4 as const,
                  perInstallmentSar: installmentOf4Sar,
                  totalSar: amounts.totalHalalas / 100,
                  mode: process.env.TAMARA_API_TOKEN?.trim() ? ("live" as const) : ("sandbox" as const),
                }
              : null,
          bankPoInstructions:
            input.provider === "bank_po"
              ? {
                  poReferenceCode: providerCheckoutRef,
                  poDocumentRef: input.poDocumentRef ?? null,
                  pendingVerification: true as const,
                  instructionsAr:
                    "تم إنشاء طلب أمر الشراء/التحويل البنكي بانتظار اعتماد الإدارة المالية وتفعيل اشتراك المدرسة وإصدار الفاتورة الضريبية.",
                }
              : null,
        };
      }),

    /**
     * 3. Signed payment webhook (`publicProcedure`):
     *    - Strictly requires HMAC-SHA256 signature verification via `crypto.timingSafeEqual`.
     *    - Strictly idempotent via `billing_webhook_events` `UNIQUE(provider, eventId)`.
     *    - Activates subscription, increments invoice counter (ICV), and issues ZATCA invoice.
     */
    processPaymentWebhook: publicProcedure
      .input(processWebhookInputSchema)
      .mutation(async ({ input }) => {
        if (input.provider === "bank_po") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "أوامر الشراء والتحويلات البنكية تُعتمد حصرياً عبر إجراء اعتماد أمر الشراء الإداري.",
          });
        }

        const db = await requireDb();
        const now = nowFn();

        const verified = verifyPaymentWebhookSignature({
          provider: input.provider,
          rawPayload: input.rawPayload,
          signature: input.signature,
          secret: options.webhookSecret,
        });

        if (!verified) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "توقيع إشعار الدفع (HMAC-SHA256) غير صالح أو غير موثوق.",
          });
        }

        // Cross-check signed rawPayload JSON fields against top-level input to prevent payload tampering
        let parsedPayload: Record<string, unknown>;
        try {
          parsedPayload = JSON.parse(input.rawPayload) as Record<string, unknown>;
        } catch {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "صيغة بيانات إشعار الدفع غير صالحة.",
          });
        }
        if (
          parsedPayload.eventId !== input.eventId ||
          parsedPayload.providerCheckoutRef !== input.providerCheckoutRef ||
          parsedPayload.eventType !== input.eventType
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "عدم تطابق بيانات الحمولة الموقّعة مع حقول الطلب.",
          });
        }

        const payloadHashSha256 = sha256Hex(input.rawPayload);

        return db.transaction(async tx => {
          const txDb = tx as unknown as DbInstance;
          let webhookEventId: number;

          try {
            const [insertedEvent] = await txDb
              .insert(billingWebhookEvents)
              .values({
                provider: input.provider,
                eventId: input.eventId,
                eventType: input.eventType,
                signatureVerified: true,
                payloadHashSha256,
                processingStatus: "processed",
                processedAt: now,
              })
              .$returningId();
            webhookEventId = insertedEvent!.id;
          } catch (error) {
            if (isMySqlDuplicateEntryError(error)) {
              const [existing] = await txDb
                .select()
                .from(billingWebhookEvents)
                .where(
                  and(
                    eq(billingWebhookEvents.provider, input.provider),
                    eq(billingWebhookEvents.eventId, input.eventId),
                  ),
                )
                .limit(1);

              return {
                ok: true as const,
                idempotentReplay: true as const,
                eventId: input.eventId,
                subscriptionId: existing?.subscriptionId ?? null,
                invoiceId: existing?.invoiceId ?? null,
                invoice: null,
              };
            }
            throw error;
          }

          // Lock subscription row with FOR UPDATE to avoid concurrent counter races
          const lockedRows: unknown = await txDb.execute(
            sql`SELECT id FROM billing_subscriptions WHERE providerCheckoutRef = ${input.providerCheckoutRef} FOR UPDATE`,
          );
          const rawRows = (Array.isArray(lockedRows) ? lockedRows[0] : lockedRows) as
            | Array<{ id: number }>
            | undefined;
          const lockedId = Array.isArray(rawRows) ? rawRows[0]?.id : undefined;

          if (!lockedId) {
            await txDb
              .update(billingWebhookEvents)
              .set({ processingStatus: "failed" })
              .where(eq(billingWebhookEvents.id, webhookEventId));
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "مرجع عملية الدفع غير مرتبط بأي اشتراك.",
            });
          }

          const [sub] = await txDb
            .select()
            .from(billingSubscriptions)
            .where(eq(billingSubscriptions.id, lockedId))
            .limit(1);

          if (!sub) {
            throw new TRPCError({ code: "NOT_FOUND", message: "الاشتراك غير موجود." });
          }

          if (sub.provider !== input.provider) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "مزود الدفع في الإشعار لا يطابق مزود الاشتراك.",
            });
          }

          if (input.eventType === "payment.paid") {
            const { invoice } = await activateAndIssueInvoiceInTx(txDb, sub, {
              now,
              providerRef: input.eventId,
              zatcaMode: input.zatcaMode,
            });

            await txDb
              .update(billingWebhookEvents)
              .set({
                subscriptionId: sub.id,
                invoiceId: invoice.id,
                processingStatus: "processed",
              })
              .where(eq(billingWebhookEvents.id, webhookEventId));

            return {
              ok: true as const,
              idempotentReplay: false as const,
              eventId: input.eventId,
              subscriptionId: sub.id,
              invoiceId: invoice.id,
              invoice: formatInvoiceSummary(invoice),
            };
          }

          if (input.eventType === "payment.failed") {
            await txDb
              .update(billingSubscriptions)
              .set({ providerPaymentStatus: "failed" })
              .where(eq(billingSubscriptions.id, sub.id));
            await txDb
              .update(billingWebhookEvents)
              .set({ subscriptionId: sub.id, processingStatus: "processed" })
              .where(eq(billingWebhookEvents.id, webhookEventId));

            return {
              ok: true as const,
              idempotentReplay: false as const,
              eventId: input.eventId,
              subscriptionId: sub.id,
              invoiceId: null,
              invoice: null,
            };
          }

          // payment.refunded — cancels subscription while preserving Permanent Read-Only Faris Archive
          await txDb
            .update(billingSubscriptions)
            .set({
              status: "canceled",
              providerPaymentStatus: "refunded",
              canceledAt: now,
            })
            .where(eq(billingSubscriptions.id, sub.id));

          await txDb
            .update(billingWebhookEvents)
            .set({ subscriptionId: sub.id, processingStatus: "processed" })
            .where(eq(billingWebhookEvents.id, webhookEventId));

          return {
            ok: true as const,
            idempotentReplay: false as const,
            eventId: input.eventId,
            subscriptionId: sub.id,
            invoiceId: null,
            invoice: null,
          };
        });
      }),

    /**
     * 4. Admin-only School Purchase Order (PO) approval — activates school subscription
     *    and issues a ZATCA Tax Invoice atomically.
     */
    approvePurchaseOrder: adminProcedure
      .input(approvePurchaseOrderInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const now = nowFn();

        const result = await db.transaction(async tx => {
          const txDb = tx as unknown as DbInstance;

          const lockedRows: unknown = await txDb.execute(
            sql`SELECT id FROM billing_subscriptions WHERE id = ${input.subscriptionId} FOR UPDATE`,
          );
          const rawRows = (Array.isArray(lockedRows) ? lockedRows[0] : lockedRows) as
            | Array<{ id: number }>
            | undefined;
          const lockedId = Array.isArray(rawRows) ? rawRows[0]?.id : undefined;
          if (!lockedId) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "طلب الاشتراك أو أمر الشراء غير موجود.",
            });
          }

          const [sub] = await txDb
            .select()
            .from(billingSubscriptions)
            .where(eq(billingSubscriptions.id, input.subscriptionId))
            .limit(1);

          if (!sub) {
            throw new TRPCError({ code: "NOT_FOUND", message: "طلب الاشتراك غير موجود." });
          }

          if (sub.provider !== "bank_po") {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "هذا الطلب ليس أمر شراء/حوالة بنكية (PO).",
            });
          }

          if (sub.providerPaymentStatus === "paid") {
            throw new TRPCError({
              code: "CONFLICT",
              message: "تم اعتماد أمر الشراء وتفعيل الاشتراك مسبقاً.",
            });
          }

          const poRef = input.poDocumentRef || sub.poDocumentRef || sub.providerCheckoutRef;
          const { invoice, periodEnd, graceEnd } = await activateAndIssueInvoiceInTx(txDb, sub, {
            now,
            providerRef: poRef,
            zatcaMode: input.zatcaMode,
            approvedByUserId: ctx.user.id,
            poDocumentRef: poRef,
          });

          return { sub, invoice, periodEnd, graceEnd };
        });

        await createAuditLog({
          actorUserId: ctx.user.id,
          action: "billing.purchase_order_approved",
          resourceType: "billing_subscription",
          resourceId: String(result.sub.id),
          metadata: {
            invoiceNumber: result.invoice.invoiceNumber,
            organizationId: result.sub.organizationId,
            totalHalalas: result.invoice.totalHalalas,
          },
        }).catch(() => undefined);

        return {
          ok: true as const,
          subscriptionId: result.sub.id,
          status: "active" as const,
          currentPeriodEndAtIso: result.periodEnd.toISOString(),
          graceEndsAtIso: result.graceEnd.toISOString(),
          invoice: formatInvoiceSummary(result.invoice),
        };
      }),

    /**
     * 5. Owner / org-admin scoped ZATCA Tax Invoice PDF export (`headerMode: "commercial"`).
     */
    exportInvoicePdf: protectedProcedure
      .input(z.object({ invoiceId: z.number().int().positive() }).strict())
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();

        const [invoice] = await db
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.id, input.invoiceId))
          .limit(1);

        if (!invoice) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الفاتورة الضريبية المطلوبة غير موجودة.",
          });
        }

        await assertInvoiceReadAccess(db, invoice, ctx.user);

        const rendered = await renderZatcaTaxInvoicePdf(
          {
            invoiceNumber: invoice.invoiceNumber,
            invoiceUuid: invoice.invoiceUuid,
            icv: invoice.icv,
            pih: invoice.pih,
            invoiceXmlHash: invoice.invoiceXmlHash,
            zatcaMode: invoice.zatcaMode,
            invoiceKind: invoice.invoiceKind,
            planNameAr: invoice.planNameAr,
            provider: invoice.provider,
            providerRef: invoice.providerRef,
            sellerNameAr: invoice.sellerNameAr,
            sellerVatNumber: invoice.sellerVatNumber,
            sellerCrNumber: invoice.sellerCrNumber,
            buyerNameAr: invoice.buyerNameAr,
            buyerVatNumber: invoice.buyerVatNumber,
            netHalalas: invoice.netHalalas,
            vatHalalas: invoice.vatHalalas,
            totalHalalas: invoice.totalHalalas,
            tlvQrBase64: invoice.tlvQrBase64,
            issuedAt: invoice.issuedAt,
          },
          options.renderPdf,
        );

        await createAuditLog({
          actorUserId: ctx.user.id,
          action: "billing.invoice_pdf_exported",
          resourceType: "billing_invoice",
          resourceId: invoice.invoiceNumber,
          metadata: {
            invoiceId: invoice.id,
            zatcaMode: invoice.zatcaMode,
            bytes: rendered.bytes,
          },
        }).catch(() => undefined);

        return {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          zatcaMode: invoice.zatcaMode,
          icv: invoice.icv,
          tlvQrBase64: invoice.tlvQrBase64,
          filename: rendered.filename,
          mimeType: rendered.mimeType,
          base64: rendered.pdf.toString("base64"),
          bytes: rendered.bytes,
        };
      }),

    /**
     * 5b. Owner / org-admin scoped ZATCA QR SVG + UBL 2.1 XML inspection payload.
     */
    getInvoiceZatcaArtifact: protectedProcedure
      .input(z.object({ invoiceId: z.number().int().positive() }).strict())
      .query(async ({ ctx, input }) => {
        const db = await requireDb();

        const [invoice] = await db
          .select()
          .from(billingInvoices)
          .where(eq(billingInvoices.id, input.invoiceId))
          .limit(1);

        if (!invoice) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الفاتورة الضريبية المطلوبة غير موجودة.",
          });
        }

        await assertInvoiceReadAccess(db, invoice, ctx.user);

        return {
          ...formatInvoiceSummary(invoice),
          qrSvg: renderZatcaQrSvg(invoice.tlvQrBase64, { cellSize: 2, margin: 4 }),
          ublXml: invoice.ublXml,
        };
      }),

    /**
     * 6. Permanent Read-Only Faris Evidence Archive (`getFarisPermanentArchive`):
     *    GUARANTEE: Strictly ALWAYS accessible to the authenticated owner EVEN WHEN
     *    `status === "faris_archive_readonly"` or `status === "canceled"`. ZERO lock-out!
     */
    getFarisPermanentArchive: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive().optional() }).strict().optional())
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const now = nowFn();

        let scopeOrgId: number | null = null;
        if (input?.organizationId !== undefined) {
          const { org } = await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);
          scopeOrgId = org.id;
        }

        const [latestSub] = await db
          .select()
          .from(billingSubscriptions)
          .where(
            scopeOrgId
              ? eq(billingSubscriptions.organizationId, scopeOrgId)
              : eq(billingSubscriptions.userId, ctx.user.id),
          )
          .orderBy(desc(billingSubscriptions.updatedAt), desc(billingSubscriptions.id))
          .limit(1);

        const lifecycle = latestSub
          ? computeSubscriptionLifecycleState({
              status: latestSub.status,
              currentPeriodEndAt: latestSub.currentPeriodEndAt,
              graceEndsAt: latestSub.graceEndsAt,
              now,
            })
          : computeSubscriptionLifecycleState({
              status: "trial",
              currentPeriodEndAt: null,
              graceEndsAt: null,
              now,
            });

        // Always readable regardless of subscription status (trial / active / grace_21d / faris_archive_readonly / canceled)
        const [userPortfolios, userWorkItems, userOutputs, userInbox] = await Promise.all([
          db
            .select({
              id: portfolios.id,
              jobTitle: portfolios.jobTitle,
              status: portfolios.status,
              completionPercentage: portfolios.completionPercentage,
              updatedAt: portfolios.updatedAt,
            })
            .from(portfolios)
            .where(eq(portfolios.userId, ctx.user.id))
            .orderBy(desc(portfolios.updatedAt))
            .limit(50),
          db
            .select({
              id: workItems.id,
              title: workItems.title,
              type: workItems.type,
              status: workItems.status,
              currentVersionNumber: workItems.currentVersionNumber,
              updatedAt: workItems.updatedAt,
            })
            .from(workItems)
            .where(
              and(
                eq(workItems.ownerUserId, ctx.user.id),
                isNull(workItems.deletedAt),
              ),
            )
            .orderBy(desc(workItems.updatedAt))
            .limit(50),
          db
            .select({
              id: outputs.id,
              type: outputs.type,
              visibility: outputs.visibility,
              token: outputs.token,
              createdAt: outputs.createdAt,
            })
            .from(outputs)
            .where(
              and(
                eq(outputs.createdByUserId, ctx.user.id),
                isNull(outputs.revokedAt),
              ),
            )
            .orderBy(desc(outputs.createdAt))
            .limit(50),
          db
            .select({
              id: evidenceCaptureInbox.id,
              titleAr: evidenceCaptureInbox.titleAr,
              sourceModuleCode: evidenceCaptureInbox.sourceModuleCode,
              triageStatus: evidenceCaptureInbox.triageStatus,
              createdAt: evidenceCaptureInbox.createdAt,
            })
            .from(evidenceCaptureInbox)
            .where(eq(evidenceCaptureInbox.userId, ctx.user.id))
            .orderBy(desc(evidenceCaptureInbox.createdAt))
            .limit(50),
        ]);

        const totalArchivedArtifacts =
          userPortfolios.length + userWorkItems.length + userOutputs.length + userInbox.length;

        return {
          alwaysAccessible: true as const,
          farisArchiveReadOnlyAlwaysAccessible: true as const,
          readOnlyMode: !lifecycle.isWritable,
          subscriptionStatus: lifecycle.effectiveStatus,
          lifecycle,
          guaranteeNoticeAr:
            "أرشيف شواهد فارس الدائم متاح دائماً للقراءة والتنزيل بلا إغلاق حتى بعد انتهاء الاشتراك أو إلغائه.",
          summary: {
            portfoliosCount: userPortfolios.length,
            workItemsCount: userWorkItems.length,
            outputsCount: userOutputs.length,
            evidenceInboxCount: userInbox.length,
            totalArchivedArtifacts,
          },
          portfolios: userPortfolios.map(p => ({
            id: p.id,
            jobTitle: p.jobTitle,
            status: p.status,
            completionPercentage: p.completionPercentage ?? 0,
            updatedAtIso: p.updatedAt.toISOString(),
          })),
          workItems: userWorkItems.map(w => ({
            id: w.id,
            title: w.title,
            type: w.type,
            status: w.status,
            currentVersionNumber: w.currentVersionNumber,
            updatedAtIso: w.updatedAt.toISOString(),
          })),
          outputs: userOutputs.map(o => ({
            id: o.id,
            type: o.type,
            visibility: o.visibility,
            token: o.token,
            createdAtIso: o.createdAt.toISOString(),
          })),
          evidenceItems: userInbox.map(e => ({
            id: e.id,
            titleAr: e.titleAr,
            sourceModuleCode: e.sourceModuleCode,
            triageStatus: e.triageStatus,
            createdAtIso: e.createdAt.toISOString(),
          })),
        };
      }),
  });
}

export const billingRouter = createBillingRouter();

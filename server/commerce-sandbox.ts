import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { entitlements, memberships, organizations, products, purchases, workItems } from "../drizzle/domain-core";
import { getDb } from "./db";

export type SupportedPaymentCurrency = "SAR";

export type BillingCycle = "monthly" | "quarterly" | "semiannual" | "annual" | "perpetual";

export const DEFAULT_SUBSCRIPTION_BILLING_CYCLE: Exclude<BillingCycle, "perpetual"> = "annual";

export const BILLING_CYCLE_DAYS: Record<Exclude<BillingCycle, "perpetual">, number> = {
  monthly: 30,
  quarterly: 90,
  semiannual: 180,
  annual: 365,
};

const DAY_MS = 86_400_000;

function floorToWholeSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

export function isBillingCycle(value: unknown): value is BillingCycle {
  return (
    value === "monthly" ||
    value === "quarterly" ||
    value === "semiannual" ||
    value === "annual" ||
    value === "perpetual"
  );
}

/**
 * Resolves a product's billing cycle and explicit duration from its compatibility metadata (`A51`).
 * Defaults to an annual (365-day) timed subscription unless `billingCycle: "perpetual"` is explicitly set,
 * ensuring timed subscriptions never silently persist `expiresAt: null`.
 */
export function resolveProductBillingCycle(product?: {
  productType?: string | null;
  compatibility?: unknown;
} | null): {
  billingCycle: BillingCycle;
  durationDays: number | null;
  planTier: string | null;
} {
  const compat =
    product?.compatibility && typeof product.compatibility === "object" && !Array.isArray(product.compatibility)
      ? (product.compatibility as Record<string, unknown>)
      : null;

  const rawCycle = compat?.billingCycle;
  const billingCycle: BillingCycle = isBillingCycle(rawCycle)
    ? rawCycle
    : DEFAULT_SUBSCRIPTION_BILLING_CYCLE;

  const rawDays = compat?.durationDays;
  const explicitDays =
    typeof rawDays === "number" && Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= 3650
      ? rawDays
      : null;

  const durationDays =
    billingCycle === "perpetual"
      ? null
      : explicitDays ?? BILLING_CYCLE_DAYS[billingCycle];

  const planTier = typeof compat?.planTier === "string" && compat.planTier.trim()
    ? compat.planTier.trim()
    : null;

  return { billingCycle, durationDays, planTier };
}

/**
 * Computes an explicit `expiresAt` timestamp for a purchase or renewal (`A51`).
 * - Active timed subscriptions ALWAYS return a concrete future `Date` (never `null`).
 * - Renewing while still active extends from `existingExpiresAt` so remaining paid time is preserved.
 * - Renewing after expiry computes cleanly from `baseDate ?? now`.
 */
export function computeEntitlementExpiry(options: {
  billingCycle?: BillingCycle;
  durationDays?: number | null;
  baseDate?: Date;
  existingExpiresAt?: Date | null;
  now?: Date;
}): Date | null {
  const cycle = options.billingCycle ?? DEFAULT_SUBSCRIPTION_BILLING_CYCLE;
  if (cycle === "perpetual") {
    return null;
  }
  const days =
    typeof options.durationDays === "number" &&
    Number.isInteger(options.durationDays) &&
    options.durationDays >= 1 &&
    options.durationDays <= 3650
      ? options.durationDays
      : BILLING_CYCLE_DAYS[cycle];

  const now = floorToWholeSecond(options.now ?? new Date());
  const anchor =
    options.existingExpiresAt && options.existingExpiresAt.getTime() > now.getTime()
      ? floorToWholeSecond(options.existingExpiresAt)
      : floorToWholeSecond(options.baseDate ?? now);

  return floorToWholeSecond(new Date(anchor.getTime() + days * DAY_MS));
}

export type PaymentCheckoutSessionInput = {
  purchaseId: number;
  userId: number;
  productId: number;
  amountMinor: number;
  currency: SupportedPaymentCurrency;
  vatRatePercent: number;
  idempotencyKey: string;
  returnUrl: string;
};

export type VerifiedPaymentWebhookEvent = {
  eventId: string;
  idempotencyKey: string;
  providerPaymentRef: string;
  state: "paid" | "failed" | "refunded";
  amountMinor: number;
  currency: SupportedPaymentCurrency;
};

/**
 * Pluggable payment gateway contract (`O001` — e.g. Moyasar / HyperPay / Tap SAR).
 * Live payment adapters remain disabled by default (`SERS_ENABLE_LIVE_PAYMENTS !== "1"`)
 * until merchant credentials, VAT registration, and commercial sign-off are provided.
 */
export interface PaymentProviderAdapter {
  readonly providerId: string;
  readonly isLive: boolean;
  createCheckoutSession(
    input: PaymentCheckoutSessionInput,
  ): Promise<{ checkoutUrl: string; providerPaymentRef: string }>;
  verifyWebhookEvent(rawBody: Buffer, signatureHeader: string): VerifiedPaymentWebhookEvent;
}

/**
 * Constant-time HMAC-SHA256 webhook signature verifier for payment provider callbacks (`F15`).
 * Accepts ONLY a raw `Buffer` (never a parsed/re-serialized JSON string) and supports
 * optional replay-window timestamp validation (`timestampSeconds` signed as `${ts}.${rawBody}`).
 */
export function verifyWebhookHmacSha256(
  rawBody: Buffer,
  webhookSecret: string,
  providedHexSignature: string,
  options?: { timestampSeconds?: number; nowMs?: number; toleranceSeconds?: number },
): boolean {
  if (!Buffer.isBuffer(rawBody) || !webhookSecret || !providedHexSignature) return false;
  const normalizedSig = providedHexSignature.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalizedSig)) return false;

  let signedPayload: Buffer = rawBody;
  if (options?.timestampSeconds !== undefined) {
    const ts = options.timestampSeconds;
    if (!Number.isSafeInteger(ts) || ts <= 0) return false;
    const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
    const tolerance = options.toleranceSeconds ?? 300;
    if (Math.abs(nowSeconds - ts) > tolerance) return false;
    signedPayload = Buffer.concat([Buffer.from(`${ts}.`, "utf8"), rawBody]);
  }

  const expected = createHmac("sha256", webhookSecret).update(signedPayload).digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");
  const providedBuf = Buffer.from(normalizedSig, "hex");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function getCommerceProviderStatus(env: NodeJS.ProcessEnv = process.env): {
  mode: "disabled" | "sandbox";
  currency: SupportedPaymentCurrency;
  vatRatePercent: number;
  livePaymentsAllowed: false;
} {
  return {
    mode: isCommerceSandboxEnabled(env) ? "sandbox" : "disabled",
    currency: "SAR",
    vatRatePercent: 15,
    livePaymentsAllowed: false,
  };
}

/**
 * Commerce sandbox is strictly disabled in production and off by default.
 * Real payments require explicit operator approval and provider integration (O001).
 */
export function isCommerceSandboxEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== "production" && env.SERS_COMMERCE_SANDBOX === "1";
}

export async function listActiveProducts(user?: { id: number; role?: string | null }) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(products)
    .where(eq(products.isActive, true))
    .orderBy(desc(products.id));

  if (user?.role === "admin") {
    return rows;
  }

  let orgIdSet = new Set<number>();
  if (user?.id) {
    const orgRows = await db
      .select({ organizationId: memberships.organizationId })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(and(eq(memberships.userId, user.id), eq(memberships.status, "active"), eq(organizations.status, "active")));
    orgIdSet = new Set(orgRows.map(r => r.organizationId));
  }

  return rows.filter(row => {
    const compat = row.compatibility && typeof row.compatibility === "object" ? row.compatibility : null;
    const ownerOrgId = compat && typeof compat.ownerOrganizationId === "number" ? compat.ownerOrganizationId : null;
    if (ownerOrgId === null) return true;
    return orgIdSet.has(ownerOrgId);
  });
}

export class CommerceAccessError extends Error {
  readonly code: "FORBIDDEN" | "PRECONDITION_FAILED";

  constructor(
    message = "لا تملك صلاحية تنفيذ هذه العملية",
    code: "FORBIDDEN" | "PRECONDITION_FAILED" = "FORBIDDEN",
  ) {
    super(message);
    this.name = "CommerceAccessError";
    this.code = code;
  }
}

export class CommerceConflictError extends Error {
  constructor(message = "تعارض في حالة الطلب التجريبي") {
    super(message);
    this.name = "CommerceConflictError";
  }
}

export class CommerceNotFoundError extends Error {
  constructor(message = "المنتج أو الترخيص غير موجود") {
    super(message);
    this.name = "CommerceNotFoundError";
  }
}

export async function listUserEntitlements(userId: number, now: Date = new Date()) {
  const db = await getDb();
  if (!db) return [];
  const orgRows = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(organizations.status, "active")));
  const orgIds = orgRows.map(r => r.organizationId);
  const ownerFilter = orgIds.length > 0
    ? or(eq(entitlements.userId, userId), inArray(entitlements.organizationId, orgIds))
    : eq(entitlements.userId, userId);

  return db
    .select({
      id: entitlements.id,
      productId: entitlements.productId,
      organizationId: entitlements.organizationId,
      purchaseId: entitlements.purchaseId,
      status: entitlements.status,
      grantedAt: entitlements.grantedAt,
      expiresAt: entitlements.expiresAt,
      productName: products.name,
      productType: products.productType,
    })
    .from(entitlements)
    .innerJoin(products, eq(entitlements.productId, products.id))
    .where(and(
      ownerFilter,
      eq(entitlements.status, "active"),
      or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
    ))
    .orderBy(desc(entitlements.grantedAt));
}

export async function createProductForUser(
  user: { id: number; role?: string | null; openId?: string | null },
  input: {
    organizationId?: number;
    title?: string;
    name?: string;
    kind?: string;
    productType?: "template" | "package";
    priceSar?: number;
    priceMinor?: number;
    description?: string;
    billingCycle?: BillingCycle;
    durationDays?: number;
    planTier?: string;
  },
) {
  const isPlatformAdmin = user.role === "admin";
  if (!isPlatformAdmin && input.organizationId === undefined) {
    throw new CommerceAccessError("يتطلب إنشاء منتج عام في المتجر صلاحية مدير المنصة (admin)");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (input.organizationId !== undefined) {
    const [org] = await db
      .select({ id: organizations.id, status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1);
    if (!org || org.status !== "active") {
      throw new CommerceNotFoundError("المدرسة غير موجودة أو غير نشطة");
    }
    if (!isPlatformAdmin) {
      const [mem] = await db
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, user.id),
            eq(memberships.organizationId, input.organizationId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1);
      if (!mem || !["owner", "admin"].includes(mem.role)) {
        throw new CommerceAccessError("يتطلب إنشاء منتج للمدرسة صلاحية مدير المدرسة أو مالكها");
      }
    }
  }

  const productName = (input.title ?? input.name ?? "").trim();
  if (productName.length < 2) throw new Error("عنوان المنتج قصير جدًا");
  const resolvedType: "template" | "package" =
    input.productType ?? (input.kind === "package" || input.kind === "pack" ? "package" : "template");
  const resolvedMinor =
    typeof input.priceMinor === "number"
      ? Math.max(0, Math.round(input.priceMinor))
      : Math.max(0, Math.round((input.priceSar ?? 0) * 100));
  const licenseKey = `sers-${resolvedType}-${randomBytes(6).toString("hex")}`;
  const billingCycle: BillingCycle = input.billingCycle ?? DEFAULT_SUBSCRIPTION_BILLING_CYCLE;
  const durationDays =
    billingCycle === "perpetual"
      ? null
      : typeof input.durationDays === "number" && Number.isInteger(input.durationDays) && input.durationDays >= 1
        ? input.durationDays
        : BILLING_CYCLE_DAYS[billingCycle];

  const compatibility: Record<string, unknown> = {
    billingCycle,
    ...(durationDays !== null ? { durationDays } : {}),
    ...(input.planTier?.trim() ? { planTier: input.planTier.trim() } : {}),
    ...(input.organizationId !== undefined ? { ownerOrganizationId: input.organizationId } : {}),
  };

  const [inserted] = await db.insert(products).values({
    name: productName,
    productType: resolvedType,
    priceMinor: resolvedMinor,
    currency: "SAR",
    compatibility,
    isActive: true,
    licenseKey,
  });

  return {
    id: Number(inserted.insertId),
    organizationId: input.organizationId ?? null,
    licenseKey,
    name: productName,
    productType: resolvedType,
    priceMinor: resolvedMinor,
    currency: "SAR" as const,
    billingCycle,
    durationDays,
  };
}

function isBoundSandboxWebhookRawPayload(
  rawPayload: string,
  input: { productId: number; idempotencyKey: string; organizationId?: number },
): boolean {
  if (rawPayload === `${input.productId}:${input.idempotencyKey}`) {
    return true;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return false;
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.productId !== input.productId || obj.idempotencyKey !== input.idempotencyKey) {
    return false;
  }
  if ("organizationId" in obj && obj.organizationId !== undefined) {
    const payloadOrgId = obj.organizationId === null ? undefined : obj.organizationId;
    if (payloadOrgId !== input.organizationId) {
      return false;
    }
  }
  return true;
}

export async function handleSandboxWebhookForUser(
  userId: number,
  input: {
    organizationId?: number;
    productId: number;
    idempotencyKey: string;
    signature?: string;
    rawPayload?: string;
    timestampSeconds?: number;
    billingCycle?: BillingCycle;
    durationDays?: number;
    allowEarlyRenewal?: boolean;
    now?: Date;
  },
) {
  if (process.env.NODE_ENV === "production" || !isCommerceSandboxEnabled()) {
    throw new CommerceAccessError(
      "بوابة الدفع التجريبية معطلة في وضع العرض أو بيئة الإنتاج",
      "PRECONDITION_FAILED",
    );
  }
  const secret = process.env.SERS_COMMERCE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new CommerceAccessError(
      "مفتاح التحقق من توقيع بوابة الدفع غير مهيأ",
      "PRECONDITION_FAILED",
    );
  }
  const sig = input.signature?.trim();
  if (!sig) {
    throw new CommerceAccessError("توقيع بوابة الدفع التجريبية مفقود", "FORBIDDEN");
  }
  if (input.rawPayload !== undefined && !isBoundSandboxWebhookRawPayload(input.rawPayload, input)) {
    throw new CommerceAccessError("محتوى إشعار الدفع لا يطابق بيانات الطلب", "FORBIDDEN");
  }
  const canonicalPayload = Buffer.from(input.rawPayload ?? `${input.productId}:${input.idempotencyKey}`, "utf8");
  const now = input.now ?? new Date();
  const valid = verifyWebhookHmacSha256(canonicalPayload, secret, sig, {
    timestampSeconds: input.timestampSeconds,
    nowMs: now.getTime(),
  });
  if (!valid) {
    throw new CommerceAccessError("توقيع بوابة الدفع التجريبية غير صالح", "FORBIDDEN");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    if (input.organizationId !== undefined) {
      const [member] = await tx
        .select({ role: memberships.role })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.organizationId, input.organizationId),
            eq(memberships.status, "active"),
            eq(organizations.status, "active"),
          ),
        )
        .limit(1);
      if (!member) throw new CommerceAccessError("لا تملك صلاحية التفعيل لهذه المدرسة");
    }

    const [existingPurchase] = await tx
      .select()
      .from(purchases)
      .where(eq(purchases.idempotencyKey, input.idempotencyKey))
      .limit(1)
      .for("update");

    const scopeWhere = input.organizationId !== undefined
      ? and(eq(entitlements.organizationId, input.organizationId), eq(entitlements.productId, input.productId), eq(entitlements.status, "active"))
      : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId), eq(entitlements.productId, input.productId), eq(entitlements.status, "active"));

    if (existingPurchase) {
      if (existingPurchase.productId !== input.productId || existingPurchase.userId !== userId) {
        throw new CommerceConflictError("مفتاح التكرار مستخدم لطلب دفع مختلف");
      }
      const purchaseEnts = await tx
        .select()
        .from(entitlements)
        .where(eq(entitlements.purchaseId, existingPurchase.id));
      const expectedOrgId = input.organizationId ?? null;
      if (purchaseEnts.some(e => (e.organizationId ?? null) !== expectedOrgId)) {
        throw new CommerceConflictError("مفتاح التكرار مستخدم لنطاق مختلف (شخصي/مدرسي)");
      }
      const existingEnts = await tx.select().from(entitlements).where(scopeWhere);
      const ent = existingEnts[0] ?? purchaseEnts[0];
      return {
        purchaseId: existingPurchase.id,
        entitlementId: ent?.id ?? 0,
        entitlementCount: existingEnts.length,
        expiresAt: ent?.expiresAt ?? null,
        state: existingPurchase.state,
        deduplicated: true as const,
      };
    }

    const [product] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, input.productId), eq(products.isActive, true)))
      .limit(1)
      .for("update");
    if (!product) throw new CommerceNotFoundError("المنتج غير موجود أو غير نشط");

    const productCompat =
      product.compatibility && typeof product.compatibility === "object"
        ? (product.compatibility as Record<string, unknown>)
        : null;
    const productOwnerOrgId =
      productCompat && typeof productCompat.ownerOrganizationId === "number"
        ? productCompat.ownerOrganizationId
        : null;
    if (productOwnerOrgId !== null && input.organizationId !== productOwnerOrgId) {
      throw new CommerceAccessError("هذا المنتج مخصص لمدرسة محددة ولا يمكن تفعيله خارج نطاقها");
    }

    const activeScoped = await tx
      .select()
      .from(entitlements)
      .where(and(scopeWhere, or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now))))
      .for("update");
    if (activeScoped[0] && !input.allowEarlyRenewal) {
      return {
        purchaseId: activeScoped[0].purchaseId ?? 0,
        entitlementId: activeScoped[0].id,
        entitlementCount: activeScoped.length,
        expiresAt: activeScoped[0].expiresAt ?? null,
        state: "paid" as const,
        deduplicated: true as const,
      };
    }

    // A51: Compute explicit expiresAt from billing cycle on both purchase and renewal.
    const resolvedBilling = resolveProductBillingCycle(product);
    const computedExpiresAt = computeEntitlementExpiry({
      billingCycle: input.billingCycle ?? resolvedBilling.billingCycle,
      durationDays: input.durationDays ?? resolvedBilling.durationDays,
      existingExpiresAt: activeScoped[0]?.expiresAt ?? null,
      now,
    });

    const [insertedPurchase] = await tx.insert(purchases).values({
      userId,
      productId: product.id,
      idempotencyKey: input.idempotencyKey,
      state: "paid",
      amountMinor: product.priceMinor,
      currency: product.currency,
      provider: "sandbox_webhook",
      providerPaymentRef: `wh:${input.idempotencyKey}`,
    });
    const purchaseId = Number(insertedPurchase.insertId);

    await tx
      .insert(entitlements)
      .values({
        userId: input.organizationId ? null : userId,
        organizationId: input.organizationId ?? null,
        productId: product.id,
        purchaseId,
        status: "active",
        grantedAt: floorToWholeSecond(now),
        expiresAt: computedExpiresAt,
      })
      .onDuplicateKeyUpdate({
        set: {
          purchaseId,
          status: "active",
          grantedAt: floorToWholeSecond(now),
          expiresAt: computedExpiresAt,
        },
      });

    const [entRow] = await tx
      .select({ id: entitlements.id, expiresAt: entitlements.expiresAt })
      .from(entitlements)
      .where(scopeWhere)
      .limit(1);
    const entitlementId = entRow?.id ?? 0;

    return {
      purchaseId,
      entitlementId,
      entitlementCount: 1,
      expiresAt: entRow?.expiresAt ?? computedExpiresAt,
      billingCycle: input.billingCycle ?? resolvedBilling.billingCycle,
      state: "paid" as const,
      deduplicated: false as const,
    };
  });
}

export async function verifyPaymentRedirectForUser(
  userId: number,
  input: { sessionId: string; idempotencyKey?: string; now?: Date },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const refCandidates = [input.sessionId, `wh:${input.sessionId}`];
  const [purchase] = await db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.userId, userId),
        or(
          inArray(purchases.providerPaymentRef, refCandidates),
          input.idempotencyKey ? eq(purchases.idempotencyKey, input.idempotencyKey) : eq(purchases.idempotencyKey, input.sessionId),
        ),
      ),
    )
    .limit(1);

  if (!purchase || purchase.state !== "paid") {
    return { granted: false as const, state: "unconfirmed" as const };
  }
  const now = input.now ?? new Date();
  const [ent] = await db
    .select({ id: entitlements.id, expiresAt: entitlements.expiresAt })
    .from(entitlements)
    .where(
      and(
        eq(entitlements.purchaseId, purchase.id),
        eq(entitlements.status, "active"),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ),
    )
    .limit(1);
  if (!ent) {
    return { granted: false as const, state: "unconfirmed" as const };
  }
  return {
    granted: true as const,
    purchaseId: purchase.id,
    entitlementId: ent.id,
    expiresAt: ent.expiresAt,
    state: purchase.state,
  };
}

export async function createFromLicensedTemplateForUser(
  userId: number,
  input: {
    organizationId?: number;
    productId?: number;
    templateId?: number;
    templateProductId?: number;
    title?: string;
    simulateExpiredEntitlement?: boolean;
    now?: Date;
  },
) {
  if (input.simulateExpiredEntitlement && process.env.NODE_ENV !== "production") {
    throw new CommerceAccessError("انتهت صلاحية ترخيص القالب التجاري؛ لا يمكن إنشاء عمل جديد");
  }
  const targetProductId = input.productId ?? input.templateId ?? input.templateProductId;
  if (!targetProductId) throw new CommerceNotFoundError("حدد معرّف القالب أو المنتج");

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (input.organizationId !== undefined) {
    const [mem] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.organizationId, input.organizationId),
          eq(memberships.status, "active"),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);
    if (!mem || !["owner", "admin", "member"].includes(mem.role)) {
      throw new CommerceAccessError("لا تملك صلاحية إنشاء عمل لهذه المدرسة");
    }
  }

  const userOrgs = input.organizationId === undefined
    ? await db
        .select({ organizationId: memberships.organizationId })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.status, "active"),
            eq(organizations.status, "active"),
          ),
        )
    : [];
  const orgIds = userOrgs.map(r => r.organizationId);

  const now = input.now ?? new Date();
  const scopeFilter = input.organizationId !== undefined
    ? eq(entitlements.organizationId, input.organizationId)
    : orgIds.length > 0
      ? or(
          and(eq(entitlements.userId, userId), isNull(entitlements.organizationId)),
          inArray(entitlements.organizationId, orgIds),
        )
      : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId));

  const [activeEnt] = await db
    .select()
    .from(entitlements)
    .where(
      and(
        eq(entitlements.productId, targetProductId),
        scopeFilter,
        eq(entitlements.status, "active"),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ),
    )
    .limit(1);

  if (!activeEnt) {
    throw new CommerceAccessError("لا يوجد ترخيص نشط لهذا القالب أو انتهت صلاحيته");
  }

  const [product] = await db.select().from(products).where(eq(products.id, targetProductId)).limit(1);
  const ownerType = input.organizationId !== undefined || activeEnt.organizationId ? "organization" : "personal";
  const resolvedOrgId = ownerType === "organization" ? (input.organizationId ?? activeEnt.organizationId!) : null;
  const prodCompat =
    product?.compatibility && typeof product.compatibility === "object"
      ? (product.compatibility as Record<string, unknown>)
      : null;
  const prodOwnerOrgId =
    prodCompat && typeof prodCompat.ownerOrganizationId === "number"
      ? prodCompat.ownerOrganizationId
      : null;
  if (prodOwnerOrgId !== null && resolvedOrgId !== prodOwnerOrgId) {
    throw new CommerceAccessError("هذا القالب مخصص لمدرسة محددة ولا يمكن استخدامه خارج نطاقها");
  }
  const workTitle = input.title?.trim() || `${product?.name ?? "قالب مرخص"} — نسخة عمل`;

  const [insertedWork] = await db.insert(workItems).values({
    creatorUserId: userId,
    ownerType,
    ownerUserId: ownerType === "personal" ? userId : null,
    ownerOrganizationId: resolvedOrgId,
    type: "report",
    title: workTitle,
    status: "draft",
    currentVersionNumber: 0,
    metadata: { sourceProductId: targetProductId, entitlementId: activeEnt.id },
  });

  return {
    workItemId: Number(insertedWork.insertId),
    productId: targetProductId,
    entitlementId: activeEnt.id,
  };
}

export async function checkExpiryPolicyForUser(
  userId: number,
  input: { organizationId: number; simulateExpiredO003?: boolean; now?: Date },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [mem] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.organizationId, input.organizationId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    )
    .limit(1);
  if (!mem) throw new CommerceAccessError("لا تملك صلاحية فحص ترخيص هذه المدرسة");

  const now = input.now ?? new Date();
  const orgEnts = await db
    .select({
      id: entitlements.id,
      status: entitlements.status,
      expiresAt: entitlements.expiresAt,
    })
    .from(entitlements)
    .where(eq(entitlements.organizationId, input.organizationId));

  const activeOrgEnts = orgEnts.filter(
    e => e.status === "active" && (!e.expiresAt || e.expiresAt.getTime() > now.getTime()),
  );
  const expiredOrgEnts = orgEnts.filter(
    e =>
      e.status === "expired" ||
      (e.status === "active" && Boolean(e.expiresAt && e.expiresAt.getTime() <= now.getTime())),
  );
  const nextExpiresAt = activeOrgEnts
    .map(e => e.expiresAt)
    .filter((d): d is Date => d instanceof Date)
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

  const [workCountRow] = await db
    .select({ cnt: sql<number>`count(*)` })
    .from(workItems)
    .where(and(eq(workItems.ownerOrganizationId, input.organizationId), isNull(workItems.deletedAt)));

  const simulatedExpired = Boolean(input.simulateExpiredO003 && process.env.NODE_ENV !== "production");
  const expired = simulatedExpired || activeOrgEnts.length === 0;

  return {
    organizationId: input.organizationId,
    expired,
    canCreateNewFromLicensedTemplates: !expired,
    existingDocsReadable: true as const,
    personalAssetsRetained: true as const,
    existingWorkCount: Number(workCountRow?.cnt ?? 0),
    activeEntitlementCount: activeOrgEnts.length,
    expiredEntitlementCount: expiredOrgEnts.length,
    nextExpiresAt,
  };
}

/**
 * Cancels an active personal or school entitlement in sandbox (`A51`).
 * Blocks new creations from the cancelled license while strictly preserving
 * read/export access to all existing works and personal assets (`D019` / `O003`).
 */
export async function cancelEntitlementForUser(
  userId: number,
  input: {
    entitlementId?: number;
    productId?: number;
    organizationId?: number;
    reason?: string;
    now?: Date;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const now = floorToWholeSecond(input.now ?? new Date());

  return db.transaction(async tx => {
    if (input.organizationId !== undefined) {
      const [mem] = await tx
        .select({ role: memberships.role })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.organizationId, input.organizationId),
            eq(memberships.status, "active"),
            eq(organizations.status, "active"),
          ),
        )
        .limit(1)
        .for("update");
      if (!mem || !["owner", "admin"].includes(mem.role)) {
        throw new CommerceAccessError("إلغاء ترخيص المدرسة متاح لمدير المدرسة أو مالكها فقط");
      }
    }

    const matchCondition = input.entitlementId
      ? input.organizationId !== undefined
        ? and(eq(entitlements.id, input.entitlementId), eq(entitlements.organizationId, input.organizationId))
        : and(eq(entitlements.id, input.entitlementId), eq(entitlements.userId, userId), isNull(entitlements.organizationId))
      : input.productId
        ? input.organizationId !== undefined
          ? and(eq(entitlements.productId, input.productId), eq(entitlements.organizationId, input.organizationId))
          : and(eq(entitlements.productId, input.productId), eq(entitlements.userId, userId), isNull(entitlements.organizationId))
        : undefined;

    if (!matchCondition) {
      throw new CommerceNotFoundError("حدد معرّف الترخيص أو المنتج المطلوب إلغاؤه");
    }

    const [ent] = await tx.select().from(entitlements).where(matchCondition).limit(1).for("update");
    if (!ent) {
      throw new CommerceNotFoundError("الترخيص غير موجود في نطاق حسابك");
    }

    const alreadyCancelled = ent.status === "revoked";
    const effectiveEndsAt =
      ent.expiresAt && ent.expiresAt.getTime() < now.getTime() ? ent.expiresAt : now;

    if (!alreadyCancelled) {
      await tx
        .update(entitlements)
        .set({
          status: "revoked",
          expiresAt: effectiveEndsAt,
        })
        .where(eq(entitlements.id, ent.id));
    }

    const [workCountRow] = await tx
      .select({ cnt: sql<number>`count(*)` })
      .from(workItems)
      .where(
        input.organizationId !== undefined
          ? and(eq(workItems.ownerOrganizationId, input.organizationId), isNull(workItems.deletedAt))
          : and(eq(workItems.ownerUserId, userId), isNull(workItems.deletedAt)),
      );

    return {
      entitlementId: ent.id,
      productId: ent.productId,
      organizationId: ent.organizationId ?? null,
      status: "revoked" as const,
      alreadyCancelled,
      effectiveEndsAt,
      canCreateNewFromLicensedTemplates: false as const,
      existingDocsReadable: true as const,
      personalAssetsRetained: true as const,
      existingWorkCount: Number(workCountRow?.cnt ?? 0),
    };
  });
}

/**
 * Atomic plan switch / downgrade / upgrade in sandbox (`A51`).
 * Idempotent on `idempotencyKey`, revokes the prior plan entitlement, grants the target plan
 * with an explicit computed `expiresAt`, and retains full access to all existing works.
 */
export async function changePlanForUser(
  userId: number,
  input: {
    fromProductId: number;
    toProductId: number;
    organizationId?: number;
    idempotencyKey: string;
    mode?: "upgrade" | "downgrade";
    billingCycle?: BillingCycle;
    durationDays?: number;
    now?: Date;
  },
) {
  if (process.env.NODE_ENV === "production" || !isCommerceSandboxEnabled()) {
    throw new CommerceAccessError(
      "تبديل الخطط متاح في البيئة التجريبية فقط",
      "PRECONDITION_FAILED",
    );
  }
  if (input.fromProductId === input.toProductId) {
    throw new CommerceConflictError("الباقة الجديدة مطابقة للباقة الحالية");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const now = floorToWholeSecond(input.now ?? new Date());

  return db.transaction(async tx => {
    if (input.organizationId !== undefined) {
      const [mem] = await tx
        .select({ role: memberships.role })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.organizationId, input.organizationId),
            eq(memberships.status, "active"),
            eq(organizations.status, "active"),
          ),
        )
        .limit(1)
        .for("update");
      if (!mem || !["owner", "admin"].includes(mem.role)) {
        throw new CommerceAccessError("تبديل باقة المدرسة متاح لمدير المدرسة أو مالكها فقط");
      }
    }

    const [existingPurchase] = await tx
      .select()
      .from(purchases)
      .where(eq(purchases.idempotencyKey, input.idempotencyKey))
      .limit(1)
      .for("update");
    if (existingPurchase) {
      if (existingPurchase.userId !== userId || existingPurchase.productId !== input.toProductId) {
        throw new CommerceConflictError("مفتاح التكرار مستخدم لعملية تبديل خطة مختلفة");
      }
      const [existingTargetEnt] = await tx
        .select()
        .from(entitlements)
        .where(
          input.organizationId !== undefined
            ? and(eq(entitlements.organizationId, input.organizationId), eq(entitlements.productId, input.toProductId))
            : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId), eq(entitlements.productId, input.toProductId)),
        )
        .limit(1);
      return {
        purchaseId: existingPurchase.id,
        fromProductId: input.fromProductId,
        toProductId: input.toProductId,
        newEntitlementId: existingTargetEnt?.id ?? 0,
        expiresAt: existingTargetEnt?.expiresAt ?? null,
        mode: input.mode ?? "downgrade",
        deduplicated: true as const,
        existingDocsReadable: true as const,
        personalAssetsRetained: true as const,
      };
    }

    const fromScopeWhere = input.organizationId !== undefined
      ? and(eq(entitlements.organizationId, input.organizationId), eq(entitlements.productId, input.fromProductId))
      : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId), eq(entitlements.productId, input.fromProductId));

    const [fromEnt] = await tx.select().from(entitlements).where(fromScopeWhere).limit(1).for("update");
    if (!fromEnt) {
      throw new CommerceNotFoundError("لا يوجد اشتراك حالي للباقة السابقة لتبديله");
    }

    const [targetProduct] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, input.toProductId), eq(products.isActive, true)))
      .limit(1)
      .for("update");
    if (!targetProduct) {
      throw new CommerceNotFoundError("الباقة الهدف غير موجودة أو غير نشطة");
    }

    const targetCompat =
      targetProduct.compatibility && typeof targetProduct.compatibility === "object"
        ? (targetProduct.compatibility as Record<string, unknown>)
        : null;
    const targetOwnerOrgId =
      targetCompat && typeof targetCompat.ownerOrganizationId === "number"
        ? targetCompat.ownerOrganizationId
        : null;
    if (targetOwnerOrgId !== null && input.organizationId !== targetOwnerOrgId) {
      throw new CommerceAccessError("الباقة الهدف مخصصة لمدرسة أخرى");
    }

    const resolvedBilling = resolveProductBillingCycle(targetProduct);
    const computedExpiresAt = computeEntitlementExpiry({
      billingCycle: input.billingCycle ?? resolvedBilling.billingCycle,
      durationDays: input.durationDays ?? resolvedBilling.durationDays,
      now,
    });

    const resolvedMode: "upgrade" | "downgrade" =
      input.mode ?? (targetProduct.priceMinor < 0 ? "downgrade" : "downgrade");

    // 1) Revoke prior plan entitlement
    await tx
      .update(entitlements)
      .set({ status: "revoked", expiresAt: now })
      .where(eq(entitlements.id, fromEnt.id));

    // 2) Record idempotent plan-switch purchase
    const [insertedPurchase] = await tx.insert(purchases).values({
      userId,
      productId: targetProduct.id,
      idempotencyKey: input.idempotencyKey,
      state: "paid",
      amountMinor: targetProduct.priceMinor,
      currency: targetProduct.currency,
      provider: `sandbox_plan_${resolvedMode}`,
      providerPaymentRef: `switch:${input.idempotencyKey}`,
    });
    const purchaseId = Number(insertedPurchase.insertId);

    // 3) Grant new plan entitlement with explicit expiresAt
    await tx
      .insert(entitlements)
      .values({
        userId: input.organizationId ? null : userId,
        organizationId: input.organizationId ?? null,
        productId: targetProduct.id,
        purchaseId,
        status: "active",
        grantedAt: now,
        expiresAt: computedExpiresAt,
      })
      .onDuplicateKeyUpdate({
        set: {
          purchaseId,
          status: "active",
          grantedAt: now,
          expiresAt: computedExpiresAt,
        },
      });

    const toScopeWhere = input.organizationId !== undefined
      ? and(eq(entitlements.organizationId, input.organizationId), eq(entitlements.productId, targetProduct.id))
      : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId), eq(entitlements.productId, targetProduct.id));
    const [newEnt] = await tx.select().from(entitlements).where(toScopeWhere).limit(1);

    const [workCountRow] = await tx
      .select({ cnt: sql<number>`count(*)` })
      .from(workItems)
      .where(
        input.organizationId !== undefined
          ? and(eq(workItems.ownerOrganizationId, input.organizationId), isNull(workItems.deletedAt))
          : and(eq(workItems.ownerUserId, userId), isNull(workItems.deletedAt)),
      );

    return {
      purchaseId,
      fromProductId: input.fromProductId,
      toProductId: targetProduct.id,
      newEntitlementId: newEnt?.id ?? 0,
      expiresAt: newEnt?.expiresAt ?? computedExpiresAt,
      billingCycle: input.billingCycle ?? resolvedBilling.billingCycle,
      mode: resolvedMode,
      deduplicated: false as const,
      existingDocsReadable: true as const,
      personalAssetsRetained: true as const,
      existingWorkCount: Number(workCountRow?.cnt ?? 0),
    };
  });
}

/**
 * Evaluates full subscription lifecycle state (active, expired, revoked, actual expiry date,
 * and guaranteed retained access to existing works) (`A51`).
 */
export async function getSubscriptionLifecycleStateForUser(
  userId: number,
  input?: { organizationId?: number; now?: Date },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const now = input?.now ?? new Date();

  const scopeFilter = input?.organizationId !== undefined
    ? eq(entitlements.organizationId, input.organizationId)
    : and(eq(entitlements.userId, userId), isNull(entitlements.organizationId));

  const rows = await db
    .select({
      id: entitlements.id,
      productId: entitlements.productId,
      organizationId: entitlements.organizationId,
      purchaseId: entitlements.purchaseId,
      status: entitlements.status,
      grantedAt: entitlements.grantedAt,
      expiresAt: entitlements.expiresAt,
      productName: products.name,
      productType: products.productType,
      compatibility: products.compatibility,
    })
    .from(entitlements)
    .innerJoin(products, eq(entitlements.productId, products.id))
    .where(scopeFilter)
    .orderBy(desc(entitlements.grantedAt));

  const items = rows.map(row => {
    const billing = resolveProductBillingCycle(row);
    const isExpiredByTime =
      row.status === "active" && Boolean(row.expiresAt && row.expiresAt.getTime() <= now.getTime());
    const effectiveStatus: "active" | "expired" | "revoked" =
      row.status === "revoked"
        ? "revoked"
        : row.status === "expired" || isExpiredByTime
          ? "expired"
          : "active";
    const remainingDays =
      effectiveStatus === "active" && row.expiresAt
        ? Math.max(0, Math.ceil((row.expiresAt.getTime() - now.getTime()) / DAY_MS))
        : 0;
    return {
      entitlementId: row.id,
      productId: row.productId,
      productName: row.productName,
      productType: row.productType,
      billingCycle: billing.billingCycle,
      effectiveStatus,
      grantedAt: row.grantedAt,
      expiresAt: row.expiresAt,
      remainingDays,
      canCreateNewFromLicensedTemplates: effectiveStatus === "active",
    };
  });

  const [workCountRow] = await db
    .select({ cnt: sql<number>`count(*)` })
    .from(workItems)
    .where(
      input?.organizationId !== undefined
        ? and(eq(workItems.ownerOrganizationId, input.organizationId), isNull(workItems.deletedAt))
        : and(eq(workItems.ownerUserId, userId), isNull(workItems.deletedAt)),
    );

  const activeItems = items.filter(i => i.effectiveStatus === "active");
  return {
    items,
    hasActiveSubscription: activeItems.length > 0,
    canCreateNewFromLicensedTemplates: activeItems.length > 0,
    existingDocsReadable: true as const,
    personalAssetsRetained: true as const,
    existingWorkCount: Number(workCountRow?.cnt ?? 0),
  };
}

/**
 * Idempotent sandbox purchase + atomic entitlement grant (covers F15, F16 & A51).
 * Only callable when `isCommerceSandboxEnabled()` is true.
 */
export async function executeSandboxPurchaseForUser(
  userId: number,
  input: {
    productId: number;
    idempotencyKey: string;
    billingCycle?: BillingCycle;
    durationDays?: number;
    allowEarlyRenewal?: boolean;
    now?: Date;
  },
) {
  if (!isCommerceSandboxEnabled()) {
    throw new Error("COMMERCE_SANDBOX_DISABLED");
  }
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const now = floorToWholeSecond(input.now ?? new Date());

  return db.transaction(async tx => {
    const [existing] = await tx
      .select()
      .from(purchases)
      .where(eq(purchases.idempotencyKey, input.idempotencyKey))
      .limit(1)
      .for("update");
    if (existing) {
      if (existing.userId !== userId || existing.productId !== input.productId) {
        throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      }
      const [ent] = await tx
        .select({ expiresAt: entitlements.expiresAt })
        .from(entitlements)
        .where(eq(entitlements.purchaseId, existing.id))
        .limit(1);
      return {
        purchaseId: existing.id,
        productId: existing.productId,
        expiresAt: ent?.expiresAt ?? null,
        state: existing.state,
        deduplicated: true as const,
      };
    }

    const [product] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, input.productId), eq(products.isActive, true)))
      .limit(1)
      .for("update");
    if (!product) return undefined;

    // Prevent duplicate 'paid' purchase rows if the user already holds an active non-expired entitlement.
    const [activeEntitlement] = await tx
      .select()
      .from(entitlements)
      .where(and(
        eq(entitlements.userId, userId),
        isNull(entitlements.organizationId),
        eq(entitlements.productId, product.id),
        eq(entitlements.status, "active"),
        or(isNull(entitlements.expiresAt), gt(entitlements.expiresAt, now)),
      ))
      .limit(1)
      .for("update");
    if (activeEntitlement && !input.allowEarlyRenewal) {
      return {
        purchaseId: activeEntitlement.purchaseId ?? 0,
        productId: product.id,
        expiresAt: activeEntitlement.expiresAt ?? null,
        state: "paid" as const,
        deduplicated: true as const,
      };
    }

    // A51: Compute explicit expiresAt from product billing cycle on purchase and renewal.
    const resolvedBilling = resolveProductBillingCycle(product);
    const computedExpiresAt = computeEntitlementExpiry({
      billingCycle: input.billingCycle ?? resolvedBilling.billingCycle,
      durationDays: input.durationDays ?? resolvedBilling.durationDays,
      existingExpiresAt: activeEntitlement?.expiresAt ?? null,
      now,
    });

    const [inserted] = await tx.insert(purchases).values({
      userId,
      productId: product.id,
      idempotencyKey: input.idempotencyKey,
      state: "paid",
      amountMinor: product.priceMinor,
      currency: product.currency,
      provider: "sandbox",
      providerPaymentRef: `sandbox:${input.idempotencyKey}`,
    });
    const purchaseId = Number(inserted.insertId);

    await tx
      .insert(entitlements)
      .values({
        userId,
        organizationId: null,
        productId: product.id,
        purchaseId,
        status: "active",
        grantedAt: now,
        expiresAt: computedExpiresAt,
      })
      .onDuplicateKeyUpdate({
        set: {
          purchaseId,
          status: "active",
          grantedAt: now,
          expiresAt: computedExpiresAt,
        },
      });

    return {
      purchaseId,
      productId: product.id,
      expiresAt: computedExpiresAt,
      billingCycle: input.billingCycle ?? resolvedBilling.billingCycle,
      state: "paid" as const,
      deduplicated: false as const,
    };
  });
}

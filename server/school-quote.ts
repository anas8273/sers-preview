/**
 * v8.0-S5 — Instant official school quote PDF (KS-05 / C-10).
 *
 * Public form → persisted quote (quote number + 12-char verification code, 30-day validity)
 * → Arabic RTL A4 PDF rendered through the shared smart-document exporter (letterhead,
 * QR verification block, ١٢٣⇄123 numerals). Prices come ONLY from
 * `shared/pricing-plans-2026.ts` and are VAT-inclusive; the PDF shows the 15% breakdown.
 *
 * Abuse controls: per-IP rate limit on generate + verify, honeypot field, bounded inputs,
 * no contact data ever returned by the public verify endpoint.
 */
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { SCHOOL_QUOTE_STAGES, schoolQuotes } from "../drizzle/privacy-quotes";
import {
  getPricingPlan,
  isPricingPlanId,
  PRICING_PLANS_2026,
  type PricingPlan2026,
  splitVatInclusive,
  VAT_RATE,
} from "../shared/pricing-plans-2026";
import { publicProcedure, router } from "./_core/trpc";
import { createAuditLog, getDb } from "./db";
import { isMySqlDuplicateEntryError } from "./mysql-errors";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import { formatVerificationCode12Display, normalizeVerificationCode12 } from "./verify-router";

// ─── Constants ───────────────────────────────────────────────────────────────

export const SCHOOL_QUOTE_VALIDITY_DAYS = 30 as const;
export const SCHOOL_QUOTE_VERIFY_PATH = "/school-quote/verify" as const;
export const SCHOOL_QUOTE_ROUTE = "/school-quote" as const;

export type SchoolQuoteStage = (typeof SCHOOL_QUOTE_STAGES)[number];

export const SCHOOL_QUOTE_STAGE_LABELS_AR: Record<SchoolQuoteStage, string> = {
  kindergarten: "رياض الأطفال",
  primary: "الابتدائية",
  intermediate: "المتوسطة",
  secondary: "الثانوية",
  complex: "مجمّع تعليمي (عدة مراحل)",
};

const CODE12_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DAY_MS = 24 * 60 * 60_000;

/** Quote-eligible plans are exactly those whose CTA is an official quote. */
export function listQuoteEligiblePlans(): PricingPlan2026[] {
  return PRICING_PLANS_2026.filter(p => p.ctaKind === "quote");
}

export function isQuoteEligiblePlanId(id: string): boolean {
  return isPricingPlanId(id) && getPricingPlan(id).ctaKind === "quote";
}

/** Smallest quote plan whose seat cap covers the teacher count (null if none). */
export function recommendQuotePlanForTeachers(teacherCount: number): PricingPlan2026 | null {
  const sorted = [...listQuoteEligiblePlans()].sort((a, b) => a.maxSeats - b.maxSeats);
  return sorted.find(p => teacherCount <= p.maxSeats) ?? null;
}

export interface SchoolQuoteAmounts {
  readonly quantity: number;
  readonly unitPriceSar: number;
  readonly totalHalalas: number;
  readonly netHalalas: number;
  readonly vatHalalas: number;
}

/** VAT-inclusive pricing: total is the list price; net = total / 1.15 (halala-exact). */
export function computeSchoolQuoteAmounts(plan: PricingPlan2026, quantity = 1): SchoolQuoteAmounts {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new Error("quantity must be an integer between 1 and 50");
  }
  const split = splitVatInclusive(plan.priceSar * quantity);
  const totalHalalas = Math.round(split.totalSar * 100);
  const netHalalas = Math.round(split.netSar * 100);
  return {
    quantity,
    unitPriceSar: plan.priceSar,
    totalHalalas,
    netHalalas,
    vatHalalas: totalHalalas - netHalalas,
  };
}

export function formatSar(halalas: number): string {
  const sar = halalas / 100;
  return `${sar.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

export function generateSchoolQuoteNumber(now: Date = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const bytes = randomBytes(6);
  let suffix = "";
  for (let i = 0; i < bytes.length; i++) suffix += CODE12_ALPHABET[bytes[i]! % CODE12_ALPHABET.length];
  return `SQ-${y}${m}-${suffix}`;
}

/** Cryptographically random 12-char code (unambiguous alphabet), unique-indexed in MySQL. */
export function generateQuoteVerifyCode12(): string {
  const bytes = randomBytes(12);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += CODE12_ALPHABET[bytes[i]! % CODE12_ALPHABET.length];
  return out;
}

export function hashRequesterIp(ip: string | undefined): string | null {
  if (!ip) return null;
  const salt = process.env.JWT_SECRET || "sers-quote-ip";
  return createHash("sha256").update(`${salt}:${ip}`, "utf8").digest("hex");
}

// ─── Input ───────────────────────────────────────────────────────────────────

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(v => !/[<>{}\u0000-\u001f]/.test(v), "يحتوي النص على رموز غير مسموح بها.");

export const schoolQuoteInputSchema = z
  .object({
    schoolName: safeText(160).pipe(z.string().min(3, "اسم المدرسة مطلوب.")),
    educationDepartment: safeText(120).optional(),
    stage: z.enum(SCHOOL_QUOTE_STAGES),
    studentCount: z.number().int().min(1).max(20_000),
    teacherCount: z.number().int().min(1).max(2_000),
    planId: z.string().trim().max(48).refine(isQuoteEligiblePlanId, "الباقة المختارة لا تدعم عرض السعر الرسمي."),
    contactName: safeText(120).optional(),
    contactEmail: z.string().trim().email().max(320).optional().or(z.literal("").transform(() => undefined)),
    /** Honeypot: humans never fill this hidden field. */
    website: z.string().max(200).optional(),
  })
  .strict();

export type SchoolQuoteInput = z.infer<typeof schoolQuoteInputSchema>;

// ─── Rendering ───────────────────────────────────────────────────────────────

export interface SchoolQuoteRecord {
  readonly quoteNumber: string;
  readonly verifyCode12: string;
  readonly schoolName: string;
  readonly educationDepartment: string | null;
  readonly stage: SchoolQuoteStage;
  readonly studentCount: number;
  readonly teacherCount: number;
  readonly plan: PricingPlan2026;
  readonly amounts: SchoolQuoteAmounts;
  readonly contactName: string | null;
  readonly issuedAt: Date;
  readonly validUntil: Date;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function buildSchoolQuoteVerifyUrl(origin: string, code12: string): string {
  return `${origin.replace(/\/+$/, "")}${SCHOOL_QUOTE_VERIFY_PATH}?code=${encodeURIComponent(code12)}`;
}

export function buildSchoolQuoteHtml(record: SchoolQuoteRecord, origin: string): string {
  const { plan, amounts } = record;
  const vatPercent = `${Math.round(VAT_RATE * 100)}%`;
  const seatNote =
    record.teacherCount > plan.maxSeats
      ? `تنبيه: عدد المعلمين (${record.teacherCount}) يتجاوز سعة الباقة (${plan.maxSeats} مقعدًا)؛ يُنصح بالباقة الأعلى.`
      : `سعة الباقة ${plan.maxSeats} مقعدًا وتغطي ${record.teacherCount} معلمًا ومعلمة.`;
  const rawHtml = renderSmartDocumentHtml({
    code: record.quoteNumber,
    titleAr: "عرض سعر رسمي",
    subtitleAr: `اشتراك سنوي في منصة SERS — ${plan.nameAr}`,
    schoolName: record.schoolName,
    educationDepartment: record.educationDepartment ?? undefined,
    themeId: "diriyah-emerald",
    layoutMasterId: "L2_EXECUTIVE_KPI_REPORT",
    numeralMode: "western",
    showMinistryLogo: false,
    headerMode: "commercial",
    commercialIssuer: {
      titleAr: "منصة سيرس التقنية — SERS",
      subtitleAr: "منصة تقنية تعليمية مستقلة",
      linesAr: [
        "السجل التجاري: [يستكمله المالك: رقم السجل التجاري]",
        "الرقم الضريبي: [يستكمله المالك: الرقم الضريبي 15 رقمًا]",
      ],
    },
    metaFields: [
      { label: "رقم العرض", value: record.quoteNumber },
      { label: "تاريخ الإصدار", value: isoDate(record.issuedAt) },
      { label: "الجهة المستفيدة", value: record.schoolName },
      { label: "صالح حتى", value: `${isoDate(record.validUntil)} (${SCHOOL_QUOTE_VALIDITY_DAYS} يومًا)` },
      ...(record.educationDepartment ? [{ label: "إدارة التعليم", value: record.educationDepartment }] : []),
      { label: "المرحلة", value: SCHOOL_QUOTE_STAGE_LABELS_AR[record.stage] },
      { label: "عدد الطلاب / المعلمين", value: `${record.studentCount} طالبًا · ${record.teacherCount} معلمًا` },
      ...(record.contactName ? [{ label: "مقدَّم إلى", value: record.contactName }] : []),
    ],
    kpis: [
      { label: "الإجمالي شامل الضريبة", value: formatSar(amounts.totalHalalas) },
      { label: `ضريبة القيمة المضافة ${vatPercent}`, value: formatSar(amounts.vatHalalas) },
      { label: "مدة الاشتراك", value: "12 شهرًا" },
    ],
    table: {
      headers: [
        "البند",
        "الكمية",
        "سعر الوحدة (شامل)",
        "المبلغ قبل الضريبة",
        `ضريبة القيمة المضافة ${vatPercent}`,
        "الإجمالي",
      ],
      nowrapColumns: [1, 2, 3, 4, 5],
      rows: [
        [
          `${plan.nameAr} — اشتراك سنوي لكل مدرسة`,
          String(amounts.quantity),
          formatSar(amounts.unitPriceSar * 100),
          formatSar(amounts.netHalalas),
          formatSar(amounts.vatHalalas),
          formatSar(amounts.totalHalalas),
        ],
        ["الإجمالي المستحق", "", "", formatSar(amounts.netHalalas), formatSar(amounts.vatHalalas), formatSar(amounts.totalHalalas)],
      ],
    },
    sections: [
      { title: "ما يشمله الاشتراك", body: plan.featuresAr.join("\n") },
      {
        title: "الشروط",
        body: [
          "الأسعار بالريال السعودي وشاملة ضريبة القيمة المضافة بنسبة 15%.",
          `العرض صالح لمدة ${SCHOOL_QUOTE_VALIDITY_DAYS} يومًا من تاريخ الإصدار، ويُعتمد بعد ذلك بالأسعار السارية.`,
          plan.acceptsPurchaseOrder ? "طرق السداد: حوالة بنكية أو أمر شراء رسمي (PO) باسم المدرسة." : "طرق السداد: الدفع الإلكتروني.",
          "تصدر الفاتورة الضريبية الإلكترونية عند السداد، وتنطبق سياسة الاسترداد المنشورة في /legal/refund.",
          seatNote,
        ].join("\n"),
      },
    ],
    signers: [{ roleTitle: "إدارة المبيعات — منصة SERS", name: "" }],
    verifyUrl: buildSchoolQuoteVerifyUrl(origin, record.verifyCode12),
    verifyCode12: formatVerificationCode12Display(record.verifyCode12),
  });
  return rawHtml.replace(
    "في /legal/refund.",
    'في <span dir="ltr" style="unicode-bidi:isolate">/legal/refund</span>.',
  );
}

export type SchoolQuotePdfRenderer = (html: string) => Promise<Buffer>;

const defaultRenderer: SchoolQuotePdfRenderer = html =>
  renderHtmlToPdf(html, { format: "A4", printBackground: true, embedOnlyFonts: true });

// ─── Persistence ─────────────────────────────────────────────────────────────

async function persistQuote(
  input: SchoolQuoteInput,
  plan: PricingPlan2026,
  amounts: SchoolQuoteAmounts,
  meta: { userId: number | null; ip: string | undefined; now: Date },
): Promise<SchoolQuoteRecord> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "خدمة عروض الأسعار غير متاحة حاليًا." });
  }
  const validUntil = new Date(meta.now.getTime() + SCHOOL_QUOTE_VALIDITY_DAYS * DAY_MS);
  for (let attempt = 0; attempt < 4; attempt++) {
    const quoteNumber = generateSchoolQuoteNumber(meta.now);
    const verifyCode12 = generateQuoteVerifyCode12();
    try {
      await db.insert(schoolQuotes).values({
        quoteNumber,
        verifyCode12,
        schoolName: input.schoolName,
        educationDepartment: input.educationDepartment || null,
        stage: input.stage,
        studentCount: input.studentCount,
        teacherCount: input.teacherCount,
        planId: plan.id,
        planNameAr: plan.nameAr,
        quantity: amounts.quantity,
        totalHalalas: amounts.totalHalalas,
        netHalalas: amounts.netHalalas,
        vatHalalas: amounts.vatHalalas,
        contactName: input.contactName || null,
        contactEmail: input.contactEmail || null,
        requestedByUserId: meta.userId,
        requesterIpHash: hashRequesterIp(meta.ip),
        issuedAt: meta.now,
        validUntil,
      });
      return {
        quoteNumber,
        verifyCode12,
        schoolName: input.schoolName,
        educationDepartment: input.educationDepartment || null,
        stage: input.stage,
        studentCount: input.studentCount,
        teacherCount: input.teacherCount,
        plan,
        amounts,
        contactName: input.contactName || null,
        issuedAt: meta.now,
        validUntil,
      };
    } catch (error) {
      if (isMySqlDuplicateEntryError(error) && attempt < 3) continue;
      throw error;
    }
  }
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر إصدار رقم عرض فريد. حاول مجددًا." });
}

export interface SchoolQuoteVerification {
  readonly valid: boolean;
  readonly status: "valid" | "expired" | "not_found" | "invalid_format";
  readonly messageAr: string;
  readonly quote?: {
    readonly quoteNumber: string;
    readonly schoolName: string;
    readonly planNameAr: string;
    readonly totalSar: number;
    readonly vatSar: number;
    readonly issuedAt: string;
    readonly validUntil: string;
  };
}

/** Public verification: returns only non-personal commercial metadata (no contact fields). */
export async function verifySchoolQuoteByCode(rawCode: string, now: Date = new Date()): Promise<SchoolQuoteVerification> {
  const code = normalizeVerificationCode12(rawCode);
  if (!code) return { valid: false, status: "invalid_format", messageAr: "رمز التحقق يجب أن يتكون من 12 خانة." };
  const db = await getDb();
  if (!db) return { valid: false, status: "not_found", messageAr: "لم يُعثر على عرض سعر بهذا الرمز." };
  const [row] = await db
    .select({
      quoteNumber: schoolQuotes.quoteNumber,
      schoolName: schoolQuotes.schoolName,
      planNameAr: schoolQuotes.planNameAr,
      totalHalalas: schoolQuotes.totalHalalas,
      vatHalalas: schoolQuotes.vatHalalas,
      issuedAt: schoolQuotes.issuedAt,
      validUntil: schoolQuotes.validUntil,
    })
    .from(schoolQuotes)
    .where(eq(schoolQuotes.verifyCode12, code))
    .limit(1);
  if (!row) return { valid: false, status: "not_found", messageAr: "لم يُعثر على عرض سعر بهذا الرمز." };
  const expired = row.validUntil.getTime() < now.getTime();
  return {
    valid: !expired,
    status: expired ? "expired" : "valid",
    messageAr: expired
      ? "عرض السعر صحيح لكنه منتهي الصلاحية؛ اطلب عرضًا محدثًا."
      : "عرض سعر رسمي صادر من منصة SERS وساري المفعول.",
    quote: {
      quoteNumber: row.quoteNumber,
      schoolName: row.schoolName,
      planNameAr: row.planNameAr,
      totalSar: row.totalHalalas / 100,
      vatSar: row.vatHalalas / 100,
      issuedAt: row.issuedAt.toISOString(),
      validUntil: row.validUntil.toISOString(),
    },
  };
}

// ─── Router ──────────────────────────────────────────────────────────────────

function resolveOrigin(req: { headers?: Record<string, unknown>; protocol?: string }): string {
  const configured = process.env.PUBLIC_APP_ORIGIN || process.env.VITE_APP_URL;
  if (configured && /^https?:\/\//.test(configured)) return configured;
  const host = typeof req.headers?.host === "string" ? req.headers.host : "sers.sa";
  const safeHost = /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? host : "sers.sa";
  const proto = req.protocol === "http" || safeHost.startsWith("localhost") ? "http" : "https";
  return `${proto}://${safeHost}`;
}

export interface CreateSchoolQuoteRouterOptions {
  renderPdf?: SchoolQuotePdfRenderer;
  now?: () => Date;
  generateLimiter?: ReturnType<typeof createPublicOutputRateLimiter>;
  verifyLimiter?: ReturnType<typeof createPublicOutputRateLimiter>;
}

export function createSchoolQuoteRouter(options: CreateSchoolQuoteRouterOptions = {}) {
  const renderPdf = options.renderPdf ?? defaultRenderer;
  const now = options.now ?? (() => new Date());
  // Generating is expensive (PDF): 6 quotes per IP per 10 minutes.
  const generateLimiter =
    options.generateLimiter ??
    createPublicOutputRateLimiter({ windowMs: 10 * 60_000, maxIpAttempts: 6, maxTokenAttempts: 6 });
  const verifyLimiter =
    options.verifyLimiter ??
    createPublicOutputRateLimiter({ windowMs: 5 * 60_000, maxIpAttempts: 60, maxTokenAttempts: 20 });

  return router({
    plans: publicProcedure.query(() => ({
      validityDays: SCHOOL_QUOTE_VALIDITY_DAYS,
      vatRate: VAT_RATE,
      stages: SCHOOL_QUOTE_STAGES.map(id => ({ id, labelAr: SCHOOL_QUOTE_STAGE_LABELS_AR[id] })),
      plans: listQuoteEligiblePlans().map(p => ({
        id: p.id,
        nameAr: p.nameAr,
        priceSar: p.priceSar,
        maxSeats: p.maxSeats,
        acceptsPurchaseOrder: p.acceptsPurchaseOrder,
        ...splitVatInclusive(p.priceSar),
      })),
    })),

    generate: publicProcedure.input(schoolQuoteInputSchema).mutation(async ({ ctx, input }) => {
      const ip = ctx.req.ip || ctx.req.socket?.remoteAddress;
      if (!generateLimiter.allow(ip, "school-quote")) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "تجاوزت حد إصدار العروض. حاول بعد 10 دقائق." });
      }
      if (input.website && input.website.trim().length > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "تعذر معالجة الطلب." });
      }
      if (!isPricingPlanId(input.planId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "الباقة غير معروفة." });
      }
      const plan = getPricingPlan(input.planId);
      const amounts = computeSchoolQuoteAmounts(plan, 1);
      const record = await persistQuote(input, plan, amounts, {
        userId: ctx.user?.id ?? null,
        ip,
        now: now(),
      });
      const html = buildSchoolQuoteHtml(record, resolveOrigin(ctx.req as never));
      const pdf = await renderPdf(html);
      if (ctx.user) {
        await createAuditLog({
          actorUserId: ctx.user.id,
          action: "commerce.school_quote_issued",
          resourceType: "school_quote",
          resourceId: record.quoteNumber,
          metadata: { planId: plan.id, totalHalalas: amounts.totalHalalas },
        }).catch(() => undefined);
      }
      return {
        quoteNumber: record.quoteNumber,
        verifyCode12: record.verifyCode12,
        verifyCodeDisplay: formatVerificationCode12Display(record.verifyCode12),
        validUntil: record.validUntil.toISOString(),
        planNameAr: plan.nameAr,
        totalSar: amounts.totalHalalas / 100,
        netSar: amounts.netHalalas / 100,
        vatSar: amounts.vatHalalas / 100,
        filename: `sers-quote-${record.quoteNumber}.pdf`,
        mimeType: "application/pdf" as const,
        base64: pdf.toString("base64"),
        bytes: pdf.byteLength,
      };
    }),

    verify: publicProcedure
      .input(z.object({ code: z.string().trim().min(1).max(32) }).strict())
      .query(async ({ ctx, input }) => {
        const ip = ctx.req.ip || ctx.req.socket?.remoteAddress;
        if (!verifyLimiter.allow(ip, input.code.toUpperCase())) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "محاولات تحقق كثيرة. حاول لاحقًا." });
        }
        return verifySchoolQuoteByCode(input.code, now());
      }),
  });
}

export const schoolQuoteRouter = createSchoolQuoteRouter();

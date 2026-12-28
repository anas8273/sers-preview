/**
 * SERS v8.0-S5 — خطط التسعير التجارية 2026 + بذور `feature_flags` + بوابة موافقات الدفع.
 *
 * - يقرأ الباقات من المصدر الوحيد `shared/pricing-plans-2026.ts` (لا تكرار للأسعار هنا).
 * - يزرع أعلام الميزات التجارية في جدول `feature_flags` القائم (ترحيل 0034) بنمط
 *   «أدخل إن لم يوجد» حتى لا تُمسح تعديلات المشرف العام أبداً.
 * - يتحقق خادمياً من الموافقات الثلاث الإلزامية (الشروط + الاسترداد + الاستثناء الرقمي)
 *   ويسجّلها مؤرخة في سجل التدقيق قبل أي خطوة دفع أو عرض سعر.
 */
import { TRPCError } from "@trpc/server";
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { featureFlags } from "../drizzle/saas-ops";
import {
  CHECKOUT_CONSENT_KEYS,
  CHECKOUT_CONSENTS,
  getPricingPlan,
  PRICING_CATALOG_VERSION,
  PRICING_PLAN_IDS,
  PRICING_PLANS_2026,
  REFUND_POLICY_2026,
  splitVatInclusive,
  TOP_UP_PACKS_2026,
  validateCheckoutConsents,
  VAT_RATE,
  type CheckoutConsentKey,
  type PricingPlanId,
} from "../shared/pricing-plans-2026";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { createAuditLog, getDb } from "./db";

// ─── Feature flag seeds ──────────────────────────────────────────────────────

export const COMMERCE_FLAG_KEYS = {
  pricing2026: "commerce.pricing_2026",
  checkoutLive: "commerce.checkout_live",
  schoolQuote: "commerce.school_quote",
  topUps: "commerce.top_ups",
  installments: "commerce.installments_4",
} as const;

export interface CommerceFlagSeed {
  readonly flagKey: string;
  readonly descriptionAr: string;
  readonly enabledGlobally: boolean;
  readonly rolloutPercent: number;
  readonly targetPlans: readonly string[];
}

export function planFlagKey(planId: PricingPlanId): string {
  return `plan.${planId}.enabled`;
}

export const COMMERCE_FEATURE_FLAG_SEEDS: readonly CommerceFlagSeed[] = Object.freeze([
  {
    flagKey: COMMERCE_FLAG_KEYS.pricing2026,
    descriptionAr: `تفعيل جدول الباقات المعتمد ${PRICING_CATALOG_VERSION} (7 باقات شاملة الضريبة) في المتجر وصفحة الباقات.`,
    enabledGlobally: true,
    rolloutPercent: 100,
    targetPlans: [],
  },
  {
    flagKey: COMMERCE_FLAG_KEYS.checkoutLive,
    descriptionAr: "فتح الدفع الإلكتروني الحي (مدى وآبل باي) — يبقى موقوفاً حتى ربط بوابة الدفع والفوترة الضريبية.",
    enabledGlobally: false,
    rolloutPercent: 0,
    targetPlans: [],
  },
  {
    flagKey: COMMERCE_FLAG_KEYS.schoolQuote,
    descriptionAr: "تفعيل مسار عرض السعر الفوري للمدارس (حوالة بنكية أو أمر شراء).",
    enabledGlobally: true,
    rolloutPercent: 100,
    targetPlans: PRICING_PLANS_2026.filter(p => p.acceptsPurchaseOrder).map(p => p.id),
  },
  {
    flagKey: COMMERCE_FLAG_KEYS.topUps,
    descriptionAr: "بيع حزم شحن النقاط الإضافية (300 / 1,000 / 3,500 نقطة).",
    enabledGlobally: false,
    rolloutPercent: 0,
    targetPlans: [],
  },
  {
    flagKey: COMMERCE_FLAG_KEYS.installments,
    descriptionAr: "عرض خيار التقسيط على 4 دفعات للباقات المؤهلة.",
    enabledGlobally: false,
    rolloutPercent: 0,
    targetPlans: PRICING_PLANS_2026.filter(p => p.installmentOf4Sar !== undefined).map(p => p.id),
  },
  ...PRICING_PLANS_2026.map(
    (plan): CommerceFlagSeed => ({
      flagKey: planFlagKey(plan.id),
      descriptionAr: `إتاحة باقة «${plan.nameAr}» (${plan.priceSar} ر.س شاملة الضريبة) للاشتراك.`,
      enabledGlobally: true,
      rolloutPercent: 100,
      targetPlans: [plan.id],
    }),
  ),
]);

export interface CommerceFlagState {
  readonly flagKey: string;
  readonly enabled: boolean;
  readonly source: "db" | "seed-default";
}

function isSeedEnabled(seed: Pick<CommerceFlagSeed, "enabledGlobally" | "rolloutPercent">): boolean {
  return seed.enabledGlobally && seed.rolloutPercent > 0;
}

/** إزالة أي تكرار في مفاتيح البذور (حماية من خطأ تحرير مستقبلي). */
export function assertUniqueSeedKeys(seeds: readonly CommerceFlagSeed[] = COMMERCE_FEATURE_FLAG_SEEDS): void {
  const seen = new Set<string>();
  for (const seed of seeds) {
    if (seen.has(seed.flagKey)) throw new Error(`Duplicate commerce flag seed: ${seed.flagKey}`);
    seen.add(seed.flagKey);
  }
}

let seedPromise: Promise<{ inserted: number; mode: "db" | "memory" }> | null = null;

/**
 * يزرع أعلام التجارة في `feature_flags` بنمط INSERT IGNORE (لا يغيّر صفاً موجوداً).
 * آمن للاستدعاء المتكرر؛ يُخزَّن الوعد لتجنّب تكرار الزرع داخل نفس العملية.
 */
export async function seedCommerceFeatureFlags(options: { force?: boolean } = {}): Promise<{
  inserted: number;
  mode: "db" | "memory";
}> {
  if (seedPromise && !options.force) return seedPromise;
  const run = (async () => {
    assertUniqueSeedKeys();
    const db = await getDb();
    if (!db) return { inserted: 0, mode: "memory" as const };
    const result = await db
      .insert(featureFlags)
      .ignore()
      .values(
        COMMERCE_FEATURE_FLAG_SEEDS.map(seed => ({
          flagKey: seed.flagKey,
          descriptionAr: seed.descriptionAr,
          enabledGlobally: seed.enabledGlobally,
          rolloutPercent: seed.rolloutPercent,
          targetPlansJson: seed.targetPlans.length > 0 ? [...seed.targetPlans] : null,
        })),
      );
    const header = Array.isArray(result) ? result[0] : result;
    const affected = Number((header as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
    return { inserted: affected, mode: "db" as const };
  })();
  seedPromise = run.catch(error => {
    seedPromise = null;
    throw error;
  });
  return seedPromise;
}

export function resetCommerceSeedStateForTests(): void {
  seedPromise = null;
}

/** يقرأ حالة أعلام التجارة من القاعدة (بعد الزرع) أو يعود للقيم الافتراضية للبذور. */
export async function readCommerceFlagStates(): Promise<Record<string, CommerceFlagState>> {
  const states: Record<string, CommerceFlagState> = {};
  for (const seed of COMMERCE_FEATURE_FLAG_SEEDS) {
    states[seed.flagKey] = { flagKey: seed.flagKey, enabled: isSeedEnabled(seed), source: "seed-default" };
  }
  try {
    await seedCommerceFeatureFlags();
    const db = await getDb();
    if (!db) return states;
    const rows = await db
      .select({
        flagKey: featureFlags.flagKey,
        enabledGlobally: featureFlags.enabledGlobally,
        rolloutPercent: featureFlags.rolloutPercent,
      })
      .from(featureFlags)
      .where(inArray(featureFlags.flagKey, COMMERCE_FEATURE_FLAG_SEEDS.map(s => s.flagKey)));
    for (const row of rows) {
      states[row.flagKey] = {
        flagKey: row.flagKey,
        enabled: isSeedEnabled({ enabledGlobally: Boolean(row.enabledGlobally), rolloutPercent: row.rolloutPercent }),
        source: "db",
      };
    }
  } catch (error) {
    console.warn("[commerce-plans] feature flag read failed; using seed defaults", error);
  }
  return states;
}

// ─── Checkout consent gate ───────────────────────────────────────────────────

export const CHECKOUT_CONSENT_VERSION = `consents-${PRICING_CATALOG_VERSION}` as const;

export type CheckoutNextStep = "payment" | "quote" | "payment_pending_launch";

export interface CheckoutGateDecision {
  readonly planId: PricingPlanId;
  readonly nextStep: CheckoutNextStep;
  readonly nextHref: string | null;
  readonly messageAr: string;
}

export const SCHOOL_QUOTE_PATH = "/school-quote";

/**
 * قرار خالص (بلا قاعدة بيانات) لما بعد اكتمال الموافقات — قابل للاختبار مباشرة.
 * يرمي `BAD_REQUEST` إذا نقصت أي موافقة أو كانت الباقة مجانية أو موقوفة.
 */
export function decideCheckoutGate(input: {
  planId: PricingPlanId;
  consents: Partial<Record<CheckoutConsentKey, boolean>>;
  checkoutLive: boolean;
  planEnabled: boolean;
}): CheckoutGateDecision {
  const plan = getPricingPlan(input.planId);
  if (plan.priceSar <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الباقة المجانية لا تحتاج إلى دفع؛ يكفي إنشاء حساب." });
  }
  if (!input.planEnabled) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "هذه الباقة غير متاحة للاشتراك حالياً." });
  }
  const validation = validateCheckoutConsents(input.consents);
  if (!validation.ok) {
    const labels = CHECKOUT_CONSENTS.filter(c => validation.missing.includes(c.key)).map(c => c.linkLabelAr);
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `يلزم الموافقة على: ${labels.join("، ")} قبل المتابعة.`,
    });
  }
  if (plan.ctaKind === "quote") {
    return {
      planId: plan.id,
      nextStep: "quote",
      nextHref: `${SCHOOL_QUOTE_PATH}?plan=${plan.id}`,
      messageAr: "سُجّلت موافقتك. أكمل بيانات المدرسة لإصدار عرض السعر الرسمي فوراً.",
    };
  }
  if (input.checkoutLive) {
    return {
      planId: plan.id,
      nextStep: "payment",
      nextHref: null,
      messageAr: "سُجّلت موافقتك. سيتم تحويلك إلى بوابة الدفع الآمنة.",
    };
  }
  return {
    planId: plan.id,
    nextStep: "payment_pending_launch",
    nextHref: null,
    messageAr:
      "سُجّلت موافقتك المؤرخة وحُجز اختيارك للباقة. الدفع الإلكتروني يُفتح قريباً وسنُشعرك داخل المنصة فور تفعيله.",
  };
}

const consentInputSchema = z.object(
  Object.fromEntries(CHECKOUT_CONSENT_KEYS.map(key => [key, z.boolean()])) as Record<
    CheckoutConsentKey,
    z.ZodBoolean
  >,
);

const confirmCheckoutInputSchema = z.object({
  planId: z.enum(PRICING_PLAN_IDS),
  consents: consentInputSchema,
});

// ─── Router ──────────────────────────────────────────────────────────────────

export const commercePlansRouter = router({
  /** كتالوج عام للمتجر وصفحة الباقات (بلا تسجيل دخول). */
  catalog: publicProcedure.query(async () => {
    const flags = await readCommerceFlagStates();
    return {
      version: PRICING_CATALOG_VERSION,
      vatRate: VAT_RATE,
      plans: PRICING_PLANS_2026.map(plan => ({
        ...plan,
        vat: splitVatInclusive(plan.priceSar),
        available: flags[planFlagKey(plan.id)]?.enabled ?? true,
      })),
      topUps: TOP_UP_PACKS_2026,
      consents: CHECKOUT_CONSENTS,
      refundPolicy: REFUND_POLICY_2026,
      flags: {
        checkoutLive: flags[COMMERCE_FLAG_KEYS.checkoutLive]?.enabled ?? false,
        schoolQuote: flags[COMMERCE_FLAG_KEYS.schoolQuote]?.enabled ?? true,
        topUps: flags[COMMERCE_FLAG_KEYS.topUps]?.enabled ?? false,
        installments: flags[COMMERCE_FLAG_KEYS.installments]?.enabled ?? false,
      },
    };
  }),

  /** يتحقق من الموافقات الثلاث ويسجّلها مؤرخة في سجل التدقيق ثم يحدد الخطوة التالية. */
  confirmCheckout: protectedProcedure.input(confirmCheckoutInputSchema).mutation(async ({ ctx, input }) => {
    const flags = await readCommerceFlagStates();
    const decision = decideCheckoutGate({
      planId: input.planId,
      consents: input.consents,
      checkoutLive: flags[COMMERCE_FLAG_KEYS.checkoutLive]?.enabled ?? false,
      planEnabled: flags[planFlagKey(input.planId)]?.enabled ?? true,
    });
    const plan = getPricingPlan(input.planId);
    const acceptedAt = new Date().toISOString();
    let consentRecordId: number | null = null;
    try {
      const saved = await createAuditLog({
        actorUserId: ctx.user.id,
        action: "commerce.checkout_consent",
        resourceType: "pricing_plan",
        resourceId: plan.id,
        metadata: {
          consentVersion: CHECKOUT_CONSENT_VERSION,
          planId: plan.id,
          priceSar: plan.priceSar,
          billingUnit: plan.billingUnit,
          terms: input.consents.terms,
          refund: input.consents.refund,
          digitalException: input.consents.digital_exception,
          nextStep: decision.nextStep,
          acceptedAt,
        },
      });
      consentRecordId = saved.id;
    } catch (error) {
      console.error("[commerce-plans] failed to persist checkout consent", error);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "تعذر حفظ موافقتك الآن. أعد المحاولة بعد قليل.",
      });
    }
    return { ...decision, consentRecordId, consentVersion: CHECKOUT_CONSENT_VERSION, acceptedAt };
  }),

  /** إعادة زرع الأعلام يدوياً من لوحة المشرف العام (لا يغيّر القيم الموجودة). */
  seedFeatureFlags: adminProcedure.mutation(async () => seedCommerceFeatureFlags({ force: true })),
});

/**
 * SERS v8.0-S5 — المصدر الوحيد المعتمد لباقات التسعير 2026 (Single Source of Truth).
 *
 * - جميع الأسعار بالريال السعودي وشاملة ضريبة القيمة المضافة 15% (VAT-inclusive).
 * - يستهلكه: المتجر `/store`، صفحة الباقات `/pricing`، مولّد عرض السعر للمدارس،
 *   وبذور `feature_flags` في `server/v8-commerce-plans.ts`.
 * - قاعدة الاستثناء الرقمي: يسقط حق الاسترداد الكامل بعد استهلاك أكثر من 10% من نقاط
 *   الذكاء الاصطناعي أو تصدير 3 مستندات مدفوعة (مع موافقة صريحة مؤرخة عند الدفع).
 *
 * لا تُكرّر هذه الأرقام في أي ملف آخر — استوردها من هنا.
 */

export const PRICING_CATALOG_VERSION = "2026.1" as const;
export const PRICING_CURRENCY = "SAR" as const;
export const PRICING_CURRENCY_LABEL_AR = "ر.س" as const;
/** نسبة ضريبة القيمة المضافة في المملكة العربية السعودية. */
export const VAT_RATE = 0.15 as const;

export const PRICING_PLAN_IDS = [
  "free",
  "pro",
  "creator",
  "school_leadership",
  "school_full_ops_40",
  "school_full_ops_80",
  "complex_150",
] as const;

export type PricingPlanId = (typeof PRICING_PLAN_IDS)[number];
export type PricingAudience = "individual" | "school";
/** `per_user` = اشتراك فردي لمستخدم واحد · `per_school` = اشتراك مؤسسي لمدرسة/مجمّع كامل. */
export type PricingBillingUnit = "per_user" | "per_school";
/** `forever` للباقة المجانية · `annual` اشتراك سنوي (عام دراسي). */
export type PricingBillingPeriod = "forever" | "annual";
/** مسار الشراء: تسجيل مجاني · دفع إلكتروني · عرض سعر/حوالة/أمر شراء. */
export type PricingCtaKind = "signup" | "checkout" | "quote";

export interface PricingPlan2026 {
  readonly id: PricingPlanId;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly taglineAr: string;
  readonly audienceAr: string;
  readonly audience: PricingAudience;
  readonly billingUnit: PricingBillingUnit;
  readonly billingPeriod: PricingBillingPeriod;
  /** السعر المعلن شامل الضريبة (ر.س). */
  readonly priceSar: number;
  /** سعر فصل دراسي بديل (إن وُجد) شامل الضريبة. */
  readonly semesterPriceSar?: number;
  /** قيمة الدفعة الواحدة عند التقسيط على 4 دفعات (إن كان متاحاً). */
  readonly installmentOf4Sar?: number;
  /** الحد الأقصى للمقاعد/الكادر المشمول. */
  readonly maxSeats: number;
  /** حصة نقاط الذكاء الاصطناعي السنوية (للمجانية: نقاط ترحيبية لمرة واحدة). */
  readonly aiCreditsPerYear: number;
  /** سقف فرعي لنسبة النقاط المسموح صرفها على الفيديو التوليدي (للمؤسسات). */
  readonly videoCreditCapPercent?: number;
  /** سعة التخزين السحابي بالميغابايت. */
  readonly storageMb: number;
  readonly featuresAr: readonly string[];
  readonly badgeAr?: string;
  readonly highlight?: boolean;
  readonly ctaKind: PricingCtaKind;
  /** يقبل الحوالة البنكية / أمر الشراء (PO) وعرض السعر الرسمي. */
  readonly acceptsPurchaseOrder: boolean;
}

const GB = 1024;

export const PRICING_PLANS_2026: readonly PricingPlan2026[] = Object.freeze([
  {
    id: "free",
    nameAr: "سيرس البداية",
    nameEn: "Free",
    taglineAr: "مجانية للأبد لتجربة الأثر الحقيقي بلا بطاقة دفع.",
    audienceAr: "كل معلم ومعلمة ومدير وموجه",
    audience: "individual",
    billingUnit: "per_user",
    billingPeriod: "forever",
    priceSar: 0,
    maxSeats: 1,
    aiCreditsPerYear: 25,
    storageMb: 200,
    featuresAr: [
      "أكثر من 37 نموذجاً رسمياً A4 مع رمز تحقق QR هادئ",
      "محلل الدرجات المحلي وحاسبة الأداء الوظيفي",
      "تصحيح ورقي محلي: 3 اختبارات لكل فصل × 40 ورقة",
      "فحص عدالة الجدول المدرسي مرة كل فصل",
      "حفظ سحابي: 15 عملاً · 50 شاهداً · 200 ميغابايت",
      "25 نقطة ذكية ترحيبية + المكتبة المشتركة بلا نقاط",
    ],
    ctaKind: "signup",
    acceptsPurchaseOrder: false,
  },
  {
    id: "pro",
    nameAr: "المعلم المحترف",
    nameEn: "Pro",
    taglineAr: "رباعي التصدير بلا علامة وملف إنجاز تفاعلي متكامل.",
    audienceAr: "المعلمون والموجهون والمختصون",
    audience: "individual",
    billingUnit: "per_user",
    billingPeriod: "annual",
    priceSar: 149,
    semesterPriceSar: 89,
    installmentOf4Sar: 37.25,
    maxSeats: 1,
    aiCreditsPerYear: 600,
    storageMb: 5 * GB,
    featuresAr: [
      "تصدير PDF · DOCX · XLSX · PPTX بلا علامة مائية",
      "مصفوفة الأداء الوظيفي وملف الإنجاز التفاعلي",
      "تصحيح ورقي غير محدود + الاختبارات الإلكترونية والخطط العلاجية",
      "وحدة التخصص كاملة (صحي · بدني · سلوكي · تربية خاصة · موهوبون)",
      "600 نقطة ذكية سنوياً + تدقيق الخصوصية مجاناً",
      "تخزين سحابي 5 غيغابايت",
    ],
    badgeAr: "الأكثر اختياراً للمعلم",
    highlight: true,
    ctaKind: "checkout",
    acceptsPurchaseOrder: false,
  },
  {
    id: "creator",
    nameAr: "الاستوديو الإبداعي",
    nameEn: "Creator",
    taglineAr: "للمعلم المتميز: وسائط تفاعلية ثلاثية الأبعاد وتفريغ حصص مطوّل.",
    audienceAr: "المعلمون المتميزون وصنّاع المحتوى التعليمي",
    audience: "individual",
    billingUnit: "per_user",
    billingPeriod: "annual",
    priceSar: 219,
    installmentOf4Sar: 54.75,
    maxSeats: 1,
    aiCreditsPerYear: 1500,
    storageMb: 15 * GB,
    featuresAr: [
      "كل مزايا المعلم المحترف",
      "مسرح الوسائط التفاعلية ثلاثية الأبعاد كاملاً",
      "رسوم تعليمية وفيديو توليدي قصير بالنقاط",
      "تفريغ وتلخيص الحصص المطوّل",
      "1,500 نقطة ذكية سنوياً + أولوية التصدير",
      "تخزين سحابي 15 غيغابايت",
    ],
    ctaKind: "checkout",
    acceptsPurchaseOrder: false,
  },
  {
    id: "school_leadership",
    nameAr: "إدارة المدرسة",
    nameEn: "School Leadership",
    taglineAr: "لمدير المدرسة ومديرة المدرسة والوكلاء والمختصين.",
    audienceAr: "حتى 8 مقاعد إدارية وتخصصية",
    audience: "school",
    billingUnit: "per_school",
    billingPeriod: "annual",
    priceSar: 690,
    installmentOf4Sar: 172.5,
    maxSeats: 8,
    aiCreditsPerYear: 2500,
    videoCreditCapPercent: 25,
    storageMb: 25 * GB,
    featuresAr: [
      "التقويم المدرسي الخارجي (52 مؤشراً) وملف الالتزام",
      "استيراد تقرير التقويم وتوليد الخطط الأربع",
      "الجدول والانتظار العادل والجرس وشاشة العرض",
      "لجان الاختبارات والمراجعات والاعتماد",
      "وصول مجاني للمعلمين لاستلام الانتظار ورفع الشواهد",
      "2,500 نقطة مؤسسية سنوياً · تخزين 25 غيغابايت",
    ],
    badgeAr: "للمدارس الحكومية",
    ctaKind: "quote",
    acceptsPurchaseOrder: true,
  },
  {
    id: "school_full_ops_40",
    nameAr: "المدرسة الرقمية الكاملة 40",
    nameEn: "School Full-Ops 40",
    taglineAr: "مقعد محترف لكل معلم ومعلمة حتى 40 كادراً.",
    audienceAr: "المدارس الحكومية الكبيرة والأهلية والعالمية",
    audience: "school",
    billingUnit: "per_school",
    billingPeriod: "annual",
    priceSar: 1495,
    installmentOf4Sar: 373.75,
    maxSeats: 40,
    aiCreditsPerYear: 10000,
    videoCreditCapPercent: 25,
    storageMb: 100 * GB,
    featuresAr: [
      "كل مزايا إدارة المدرسة",
      "مقعد المعلم المحترف لكل كادر المدرسة (حتى 40)",
      "بوابة الأسرة والطالب الموحّدة",
      "معالج تأسيس المدرسة في 30 دقيقة",
      "فاتورة ضريبية للمنشآت + اتفاقية معالجة البيانات",
      "10,000 نقطة مؤسسية سنوياً · تخزين 100 غيغابايت",
    ],
    badgeAr: "الأفضل قيمة للمدارس",
    highlight: true,
    ctaKind: "quote",
    acceptsPurchaseOrder: true,
  },
  {
    id: "school_full_ops_80",
    nameAr: "المدرسة الرقمية الكاملة 80",
    nameEn: "School Full-Ops 80",
    taglineAr: "للمدارس الكبرى حتى 80 كادراً بمقاعد محترفة كاملة.",
    audienceAr: "المدارس الكبرى ومتعددة المسارات",
    audience: "school",
    billingUnit: "per_school",
    billingPeriod: "annual",
    priceSar: 2300,
    installmentOf4Sar: 575,
    maxSeats: 80,
    aiCreditsPerYear: 18000,
    videoCreditCapPercent: 25,
    storageMb: 100 * GB,
    featuresAr: [
      "كل مزايا المدرسة الرقمية الكاملة",
      "مقعد المعلم المحترف لكل كادر المدرسة (حتى 80)",
      "دعم أولوية في أسابيع إغلاق ملفات الأداء",
      "18,000 نقطة مؤسسية سنوياً · تخزين 100 غيغابايت",
    ],
    ctaKind: "quote",
    acceptsPurchaseOrder: true,
  },
  {
    id: "complex_150",
    nameAr: "المجمّع التعليمي 150",
    nameEn: "Complex 150",
    taglineAr: "ربط المراحل الثلاث في مجمّع واحد حتى 150 كادراً.",
    audienceAr: "مجمّعات المدارس (ابتدائي + متوسط + ثانوي)",
    audience: "school",
    billingUnit: "per_school",
    billingPeriod: "annual",
    priceSar: 3450,
    maxSeats: 150,
    aiCreditsPerYear: 30000,
    videoCreditCapPercent: 25,
    storageMb: 250 * GB,
    featuresAr: [
      "ربط المراحل الثلاث بلوحة إدارة موحّدة للمجمّع",
      "منع تداخل المعلم المشترك بين توقيتات الحصص",
      "30,000 نقطة مشتركة سنوياً · تخزين 250 غيغابايت",
      "حوالة بنكية أو أمر شراء مع عرض سعر رسمي",
    ],
    ctaKind: "quote",
    acceptsPurchaseOrder: true,
  },
] satisfies PricingPlan2026[]);

export interface TopUpPack2026 {
  readonly id: "topup_300" | "topup_1000" | "topup_3500";
  readonly nameAr: string;
  readonly credits: number;
  readonly priceSar: number;
}

/** حزم شحن النقاط — لا تنتهي طوال العام الدراسي، شاملة الضريبة. */
export const TOP_UP_PACKS_2026: readonly TopUpPack2026[] = Object.freeze([
  { id: "topup_300", nameAr: "باقة خفيفة", credits: 300, priceSar: 39 },
  { id: "topup_1000", nameAr: "باقة متوسطة", credits: 1000, priceSar: 99 },
  { id: "topup_3500", nameAr: "باقة مدرسية", credits: 3500, priceSar: 299 },
] satisfies TopUpPack2026[]);

export function isPricingPlanId(value: unknown): value is PricingPlanId {
  return typeof value === "string" && (PRICING_PLAN_IDS as readonly string[]).includes(value);
}

export function getPricingPlan(id: PricingPlanId): PricingPlan2026 {
  const plan = PRICING_PLANS_2026.find(p => p.id === id);
  if (!plan) throw new Error(`Unknown pricing plan: ${id}`);
  return plan;
}

export function getPlansByAudience(audience: PricingAudience): PricingPlan2026[] {
  return PRICING_PLANS_2026.filter(p => p.audience === audience);
}

export interface VatBreakdown {
  /** الإجمالي شامل الضريبة. */
  readonly totalSar: number;
  /** المبلغ قبل الضريبة. */
  readonly netSar: number;
  /** قيمة الضريبة. */
  readonly vatSar: number;
}

/**
 * يفصل سعراً شاملاً للضريبة إلى صافي + ضريبة بدقة الهللة (حساب صحيح بالهللات لتفادي أخطاء الفاصلة).
 * net + vat === total دائماً.
 */
export function splitVatInclusive(totalSar: number, vatRate: number = VAT_RATE): VatBreakdown {
  if (!Number.isFinite(totalSar) || totalSar < 0) {
    throw new Error("totalSar must be a non-negative finite number");
  }
  const totalHalalas = Math.round(totalSar * 100);
  const netHalalas = Math.round(totalHalalas / (1 + vatRate));
  const vatHalalas = totalHalalas - netHalalas;
  return {
    totalSar: totalHalalas / 100,
    netSar: netHalalas / 100,
    vatSar: vatHalalas / 100,
  };
}

/** متوسط تكلفة المقعد سنوياً للباقات المؤسسية (للعرض التسويقي). */
export function perSeatAnnualSar(plan: PricingPlan2026): number {
  if (plan.maxSeats <= 0) return plan.priceSar;
  return Math.round((plan.priceSar / plan.maxSeats) * 100) / 100;
}

// ─── سياسة الاسترداد والاستثناء الرقمي ───────────────────────────────────────

export const REFUND_POLICY_2026 = Object.freeze({
  /** مهلة الإلغاء دون إبداء أسباب (أيام). */
  coolingOffDays: 7,
  /** مهلة إعادة المبلغ لوسيلة الدفع الأصلية (أيام). */
  refundProcessingDays: 14,
  /** يسقط حق الاسترداد الكامل بعد استهلاك أكثر من هذه النسبة من نقاط الذكاء الاصطناعي. */
  digitalExceptionAiUsageRatio: 0.1,
  /** يسقط حق الاسترداد الكامل عند بلوغ هذا العدد من المستندات المدفوعة المصدّرة. */
  digitalExceptionPaidExports: 3,
  /** مهلة تصحيح أخطاء الطلب (ساعات). */
  orderCorrectionHours: 24,
});

export interface DigitalUsageSnapshot {
  readonly aiCreditsUsed: number;
  readonly aiCreditsIncluded: number;
  readonly paidExports: number;
  readonly daysSincePurchase: number;
}

export type RefundEligibilityReason =
  | "eligible"
  | "cooling_off_expired"
  | "ai_usage_exceeded"
  | "exports_exceeded";

export interface RefundEligibility {
  readonly eligible: boolean;
  readonly reason: RefundEligibilityReason;
}

/**
 * يحدد أهلية الاسترداد الكامل وفق الاستثناء الرقمي:
 * - خلال 7 أيام من الشراء،
 * - ما لم يتجاوز الاستهلاك 10% من نقاط الذكاء الاصطناعي،
 * - أو يبلغ عدد المستندات المدفوعة المصدّرة 3.
 */
export function evaluateRefundEligibility(usage: DigitalUsageSnapshot): RefundEligibility {
  if (usage.daysSincePurchase > REFUND_POLICY_2026.coolingOffDays) {
    return { eligible: false, reason: "cooling_off_expired" };
  }
  if (usage.paidExports >= REFUND_POLICY_2026.digitalExceptionPaidExports) {
    return { eligible: false, reason: "exports_exceeded" };
  }
  const included = Math.max(0, usage.aiCreditsIncluded);
  if (included > 0 && usage.aiCreditsUsed / included > REFUND_POLICY_2026.digitalExceptionAiUsageRatio) {
    return { eligible: false, reason: "ai_usage_exceeded" };
  }
  return { eligible: true, reason: "eligible" };
}

// ─── موافقات صفحة الدفع (Checkout Consents) ─────────────────────────────────

export const CHECKOUT_CONSENT_KEYS = ["terms", "refund", "digital_exception"] as const;
export type CheckoutConsentKey = (typeof CHECKOUT_CONSENT_KEYS)[number];
export type CheckoutConsentState = Partial<Record<CheckoutConsentKey, boolean>>;

export interface CheckoutConsentDefinition {
  readonly key: CheckoutConsentKey;
  readonly labelAr: string;
  readonly linkLabelAr: string;
  readonly href: string;
}

export const CHECKOUT_CONSENTS: readonly CheckoutConsentDefinition[] = Object.freeze([
  {
    key: "terms",
    labelAr: "أوافق على شروط الاستخدام الخاصة بمنصة سيرس.",
    linkLabelAr: "شروط الاستخدام",
    href: "/legal/terms",
  },
  {
    key: "refund",
    labelAr: `اطلعت على سياسة الإلغاء والاسترداد (الإلغاء خلال ${REFUND_POLICY_2026.coolingOffDays} أيام وإعادة المبلغ خلال ${REFUND_POLICY_2026.refundProcessingDays} يوماً).`,
    linkLabelAr: "سياسة الإلغاء والاسترداد",
    href: "/legal/refund",
  },
  {
    key: "digital_exception",
    labelAr: `أقرّ بأن الاشتراك محتوى رقمي يبدأ تنفيذه فوراً، وأن حق الاسترداد الكامل يسقط بعد استهلاك أكثر من ${Math.round(
      REFUND_POLICY_2026.digitalExceptionAiUsageRatio * 100,
    )}% من نقاط الذكاء الاصطناعي أو تصدير ${REFUND_POLICY_2026.digitalExceptionPaidExports} مستندات مدفوعة.`,
    linkLabelAr: "الاستثناء الرقمي",
    href: "/legal/refund#digital-exception",
  },
] satisfies CheckoutConsentDefinition[]);

export interface CheckoutConsentValidation {
  readonly ok: boolean;
  readonly missing: CheckoutConsentKey[];
}

/** جميع الموافقات الثلاث إلزامية؛ لا يُفعَّل زر الدفع قبل اكتمالها. */
export function validateCheckoutConsents(
  state: CheckoutConsentState | null | undefined,
): CheckoutConsentValidation {
  const missing = CHECKOUT_CONSENT_KEYS.filter(key => state?.[key] !== true);
  return { ok: missing.length === 0, missing };
}

/** هل تتطلب الباقة موافقات الدفع؟ (المجانية لا تتطلب دفعاً). */
export function planRequiresCheckoutConsents(plan: PricingPlan2026): boolean {
  return plan.priceSar > 0;
}

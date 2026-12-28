/**
 * SERS v8.1-S10b — Arabic Plural Formatters (`shared/arabic-plural.ts`),
 * Numeral Mode (`١٢٣ ⇄ 123`), Halala-Exact VAT SAR Formatting, Status Badges,
 * Safe File Download Helpers, & Error Extractors.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import { PRICING_CURRENCY_LABEL_AR, splitVatInclusive } from "@shared/pricing-plans-2026";
import {
  BILLING_GRACE_DAYS,
  CRYPTO_SHRED_CONFIRM_PHRASE,
  PDPL_REDACTION_CATEGORY_LABELS_AR,
} from "@shared/launch-commerce-contracts";
import type {
  BillingPaymentProvider,
  BillingSubscriptionStatus,
  BillingZatcaMode,
  RagStoreKind,
  SetupWizardStepDefinitionView,
} from "./launch-commerce-ui-types";

export const CRYPTO_SHRED_CONFIRM_PHRASE_AR = CRYPTO_SHRED_CONFIRM_PHRASE;
export const BILLING_GRACE_PERIOD_DAYS = BILLING_GRACE_DAYS;

export const COMMERCE_COUNT_FORMS = {
  day: {
    zero: "لا توجد أيام متبقية",
    one: "يوم واحد",
    singular: "يوم",
    dual: "يومان",
    plural: "أيام",
    accusativeSingular: "يومًا",
    genitiveSingular: "يوم",
  },
  minute: {
    zero: "٠ دقائق",
    one: "دقيقة واحدة",
    singular: "دقيقة",
    dual: "دقيقتان",
    plural: "دقائق",
    accusativeSingular: "دقيقةً",
    genitiveSingular: "دقيقة",
  },
  step: {
    zero: "لا توجد خطوات",
    one: "خطوة واحدة",
    singular: "خطوة",
    dual: "خطوتان",
    plural: "خطوات",
    accusativeSingular: "خطوةً",
    genitiveSingular: "خطوة",
  },
  invoice: {
    zero: "لا توجد فواتير ضريبية",
    one: "فاتورة واحدة",
    singular: "فاتورة",
    dual: "فاتورتان",
    plural: "فواتير",
    accusativeSingular: "فاتورةً",
    genitiveSingular: "فاتورة",
  },
  evidence: {
    zero: "لا توجد شواهد مؤرشفة",
    one: "شاهد واحد",
    singular: "شاهد",
    dual: "شاهدان",
    plural: "شواهد",
    accusativeSingular: "شاهدًا",
    genitiveSingular: "شاهد",
  },
  document: {
    zero: "لا توجد وثائق",
    one: "وثيقة واحدة",
    singular: "وثيقة",
    dual: "وثيقتان",
    plural: "وثائق",
    accusativeSingular: "وثيقةً",
    genitiveSingular: "وثيقة",
  },
  store: {
    zero: "لا توجد مخازن",
    one: "مخزن واحد",
    singular: "مخزن",
    dual: "مخزنان",
    plural: "مخازن",
    accusativeSingular: "مخزنًا",
    genitiveSingular: "مخزن",
  },
  redaction: {
    zero: "٠ عناصر منقّحة",
    one: "عنصر واحد منقّح",
    singular: "عنصر منقّح",
    dual: "عنصران منقّحان",
    plural: "عناصر منقّحة",
    accusativeSingular: "عنصرًا منقّحًا",
    genitiveSingular: "عنصر منقّح",
  },
  citation: {
    zero: "لا توجد استشهادات",
    one: "استشهاد واحد",
    singular: "استشهاد",
    dual: "استشهادان",
    plural: "استشهادات",
    accusativeSingular: "استشهادًا",
    genitiveSingular: "استشهاد",
  },
  record: {
    zero: "٠ سجلات",
    one: "سجل واحد",
    singular: "سجل",
    dual: "سجلان",
    plural: "سجلات",
    accusativeSingular: "سجلًا",
    genitiveSingular: "سجل",
  },
  installment: {
    zero: "٠ دفعات",
    one: "دفعة واحدة",
    singular: "دفعة",
    dual: "دفعتان",
    plural: "دفعات",
    accusativeSingular: "دفعةً",
    genitiveSingular: "دفعة",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type CommerceCountKey = keyof typeof COMMERCE_COUNT_FORMS;

export function formatCommerceCount(
  count: number,
  key: CommerceCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(count, COMMERCE_COUNT_FORMS[key], numeralMode);
}

export function formatCommerceNumber(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(value, numeralMode, { smartPreserve: false });
}

export function formatCommerceText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function formatSarAmount(
  amountSar: number,
  numeralMode: NumeralMode,
  fractionDigits = 2,
): string {
  const safe = Number.isFinite(amountSar) ? amountSar : 0;
  const fixed = safe.toFixed(fractionDigits);
  return `${formatCommerceNumber(fixed, numeralMode)} ${PRICING_CURRENCY_LABEL_AR}`;
}

export function formatVatBreakdownAr(totalSar: number, numeralMode: NumeralMode) {
  const split = splitVatInclusive(totalSar);
  return {
    netLabel: formatSarAmount(split.netSar, numeralMode),
    vatLabel: formatSarAmount(split.vatSar, numeralMode),
    totalLabel: formatSarAmount(split.totalSar, numeralMode),
    raw: split,
  };
}

export function getSubscriptionStatusMeta(status: BillingSubscriptionStatus): {
  labelAr: string;
  badgeClass: string;
} {
  switch (status) {
    case "active":
      return {
        labelAr: "اشتراك نشط",
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
      };
    case "trial":
      return {
        labelAr: "فترة تجريبية",
        badgeClass: "border-sky-200 bg-sky-50 text-sky-900",
      };
    case "grace_21d":
      return {
        labelAr: "مهلة سماح 21 يومًا",
        badgeClass: "border-amber-300 bg-amber-50 text-amber-950",
      };
    case "faris_archive_readonly":
      return {
        labelAr: "أرشيف فارس للقراءة الدائمة",
        badgeClass: "border-[#C8A24B] bg-[#FFFBEB] text-[#3F2E05]",
      };
    case "canceled":
      return {
        labelAr: "ملغي (الأرشيف متاح للقراءة)",
        badgeClass: "border-slate-300 bg-slate-100 text-slate-800",
      };
  }
}

export function getPaymentProviderLabelAr(provider: BillingPaymentProvider): string {
  switch (provider) {
    case "moyasar":
      return "ميسّر (مدى / Visa / Apple Pay)";
    case "tamara":
      return "تمارا (4 دفعات ميسّرة)";
    case "bank_po":
      return "أمر شراء / تحويل بنكي للمدارس (PO)";
  }
}

export function getZatcaModeBadgeMeta(mode: BillingZatcaMode): {
  labelAr: string;
  badgeClass: string;
} {
  if (mode === "phase2_ubl_sandbox") {
    return {
      labelAr: "المرحلة 2 — UBL 2.1 تجريبي",
      badgeClass: "border-[#C8A24B]/70 bg-[#FFFBEB] text-[#3F2E05]",
    };
  }
  return {
    labelAr: "المرحلة 1 — رمز QR (TLV)",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
  };
}

export const RAG_STORE_METADATA_MAP: Readonly<
  Record<
    RagStoreKind,
    {
      titleAr: string;
      descriptionAr: string;
      scopeLabelAr: string;
    }
  >
> = Object.freeze({
  moe_regulations_1448: {
    titleAr: "الأنظمة واللوائح والخطط الرسمية 1448هـ",
    descriptionAr: "الأدلة التنظيمية والإجرائية والتقويم الدراسي ولوائح الاختبارات والانضباط.",
    scopeLabelAr: "مرجعي مشترك",
  },
  etec_evidence_rubrics: {
    titleAr: "معايير هيئة تقويم التعليم ومؤشرات 49 / 50 / 52",
    descriptionAr: "أدلة ومستويات التقدير والامتثال الثماني ومصفوفات الشواهد المعتمدة.",
    scopeLabelAr: "مرجعي ETEC",
  },
  school_operational_templates: {
    titleAr: "نماذج وخطط المدرسة التشغيلية",
    descriptionAr: "الخطط واللجان والمحاضر المدرسية المنقّحة محليًا والمحصورة بمدرستك.",
    scopeLabelAr: "نطاق المدرسة",
  },
  teacher_private_corpus: {
    titleAr: "حقيبة المعلم الخاصة المعزولة",
    descriptionAr: "ملفات المعلم ومذكراته وخططه العلاجية المعزولة لحسابه الشخصي فقط.",
    scopeLabelAr: "خاص بالمعلم",
  },
});

export const SETUP_WIZARD_STEP_DEFINITIONS_6: readonly SetupWizardStepDefinitionView[] = Object.freeze([
  {
    id: "school_profile",
    stepNumber: 1,
    titleAr: "بيانات المدرسة والمرحلة ووضع المجمّع",
    descriptionAr: "تحديد المرحلة التعليمية، ونمط المدرسة (بنين / بنات)، ووضع المجمّع، والتقويم المناطقي والمدينة.",
    estimatedMinutes: 5,
    targetRoute: "/account",
    targetActionLabelAr: "فتح إعدادات المدرسة",
    highlightsAr: [
      "تثبيت الترويسة الرسمية والختم الرقمي وتوقيع مدير أو مديرة المدرسة.",
      "ضبط التقويم الدراسي المناطقي (المسار العام أو مكة المكرمة / المدينة المنورة).",
    ],
  },
  {
    id: "roles_structure",
    stepNumber: 2,
    titleAr: "تعيين الهيكل والأدوار الـ 18",
    descriptionAr: "دعوة منسوبي المدرسة وتوزيع الصلاحيات والتكليفات المستقلة عبر الأدوار الـ 18 المعتمدة.",
    estimatedMinutes: 5,
    targetRoute: "/account",
    targetActionLabelAr: "إدارة الأعضاء والتكليفات",
    secondaryRoute: "/discovery",
    secondaryActionLabelAr: "استعراض حقائب الأدوار",
    highlightsAr: [
      "إسناد أدوار الوكلاء، والموجه الطلابي، والمرشد الصحي، ومعلم التربية البدنية، والمختصين.",
      "فصل صلاحيات التوقيع والمراجعة عن الوصول اليومي للمعلمين.",
    ],
  },
  {
    id: "timing_adhan",
    stepNumber: 3,
    titleAr: "رفع الجدول أو التوقيت الشتوي / الصيفي مع أذان المدينة",
    descriptionAr: "استيراد الجدول المدرسي وضبط الجرس الذكي وشاشة غرفة المعلمين ومواقيت الصلاة.",
    estimatedMinutes: 5,
    targetRoute: "/support/timing",
    targetActionLabelAr: "فتح منظومة الجداول والجرس",
    highlightsAr: [
      "استيراد مباشر من aSc أو العرف أو Excel مع مقياس العدالة من 100.",
      "تفعيل توزيع الانتظار العادل وجرس اليوم الدراسي وتنبيه أذان المدينة.",
    ],
  },
  {
    id: "health_compliance",
    stepNumber: 4,
    titleAr: "تفعيل حملة الصحة QR الـ 16 حالة وملف الالتزام الـ 8",
    descriptionAr: "إطلاق استمارة الحصر الصحي لولي الأمر عبر رمز QR وتهيئة بنود الامتثال الثمانية.",
    estimatedMinutes: 5,
    targetRoute: "/support/health",
    targetActionLabelAr: "فتح منظومة الصحة المدرسية",
    secondaryRoute: "/support/paperless",
    secondaryActionLabelAr: "فتح مدرسة بلا ورق",
    highlightsAr: [
      "تشغيل خزنة الهوية الصحية المشفّرة AES-256-GCM مع شارات غير تشخيصية للمعلم.",
      "إصدار روابط توقيع أولياء الأمور بالإصبع بدون تسجيل دخول.",
    ],
  },
  {
    id: "pdpl_ai_policy",
    stepNumber: 5,
    titleAr: "إعداد سياسة PDPL وخيار إيقاف المعالجة بالذكاء الاصطناعي",
    descriptionAr: "ضبط خيار AI Opt-Out المحلي، ووضع الإجازة المدرسية، ومراجعة التنقيح المحلي للبيانات.",
    estimatedMinutes: 5,
    targetRoute: "/support/ai-knowledge",
    targetActionLabelAr: "فتح مركز المعرفة والحوكمة",
    highlightsAr: [
      "تفعيل التنقيح المحلي وطمس الوجوه قبل أي تحليل ذكي (صفر تسرب للهويات الوطنية).",
      "إمكانية تشغيل وضع الإجازة المدرسية لإيقاف التنبيهات غير الحرجة تلقائيًا.",
    ],
  },
  {
    id: "etec_baseline",
    stepNumber: 6,
    titleAr: "توليد خط الأساس ETEC وبدء العمل",
    descriptionAr: "تشغيل التقييم الذاتي وفق مسار المدرسة (49 / 50 / 52) ومحاكاة يوم الزيارة بالذكاء الاصطناعي.",
    estimatedMinutes: 5,
    targetRoute: "/self-evaluation",
    targetActionLabelAr: "فتح التقويم الذاتي ETEC",
    secondaryRoute: "/support/visit-readiness",
    secondaryActionLabelAr: "فتح محاكاة يوم الزيارة",
    highlightsAr: [
      "احتساب خط الأساس لمؤشرات التقويم المدرسي وربطها بخطة التحسين.",
      "تجهيز كتيبات الجاهزية الـ 11 وبوابة المقوّم والمشرف المجانية.",
    ],
  },
]);

export const REDACTION_CATEGORY_LABELS_AR: Readonly<Record<string, string>> = Object.freeze({
  ...PDPL_REDACTION_CATEGORY_LABELS_AR,
  iban: PDPL_REDACTION_CATEGORY_LABELS_AR.saudi_iban,
  nationalIds: PDPL_REDACTION_CATEGORY_LABELS_AR.national_id,
  saudiMobiles: PDPL_REDACTION_CATEGORY_LABELS_AR.saudi_mobile,
  ibans: PDPL_REDACTION_CATEGORY_LABELS_AR.saudi_iban,
  emails: PDPL_REDACTION_CATEGORY_LABELS_AR.email,
  medicalDiagnoses: PDPL_REDACTION_CATEGORY_LABELS_AR.medical_diagnosis,
  student_name: "بيان تعريفي لطالب",
});

export function triggerCommerceDownload(
  payload: string,
  filename: string,
  mimeType: string,
  isBase64: boolean,
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  let blob: Blob;
  if (isBase64) {
    const binary = window.atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    blob = new Blob([bytes], { type: mimeType });
  } else {
    blob = new Blob([payload], { type: mimeType });
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function extractCommerceErrorMessage(err: unknown): string {
  const obj = err as { message?: string } | null;
  const raw = obj?.message ?? (err instanceof Error ? err.message : "");
  if (raw && /[\u0600-\u06FF]/.test(raw)) {
    return raw;
  }
  if (raw.includes("FORBIDDEN")) {
    return "هذا الإجراء متاح فقط لمالك المدرسة أو مديرها المعتمد.";
  }
  if (raw.includes("PDPL_EGRESS_VIOLATION")) {
    return "تم حجب الإرسال حمايةً للخصوصية (PDPL): يحتوي النص على بيانات حساسة غير منقّحة.";
  }
  return "تعذّر إتمام العملية حاليًا. يُرجى التحقق من البيانات والمحاولة مجددًا.";
}

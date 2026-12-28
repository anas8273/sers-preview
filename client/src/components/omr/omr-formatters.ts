/**
 * SERS v8.1-S6 — Saudi Arabic Grammar, Numeral Mode (`١٢٣ ⇄ 123`), and OMR Domain Helpers.
 * Aligns strictly with `shared/omr-contracts.ts` and `shared/arabic-plural.ts`.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  OMR_ASSESSMENT_TYPE_LABELS_AR,
  OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR,
  getOmrChoiceLabels,
  isOfficialFinalExamType,
  type OmrAssessmentTypeInput,
  type OmrBubbleStatus,
  type OmrChoiceCount,
  type OmrDifficultyBand,
  type OmrDiscriminationBand,
} from "@shared/omr-contracts";

export const OMR_ARABIC_COUNT_FORMS = {
  question: {
    zero: "لا توجد أسئلة",
    one: "سؤال واحد",
    singular: "سؤال",
    dual: "سؤالان",
    plural: "أسئلة",
    accusativeSingular: "سؤالًا",
    genitiveSingular: "سؤال",
  },
  sheet: {
    zero: "0 أوراق",
    one: "ورقة واحدة",
    singular: "ورقة",
    dual: "ورقتان",
    plural: "أوراق",
    accusativeSingular: "ورقةً",
    genitiveSingular: "ورقة",
  },
  flagged: {
    zero: "لا توجد فقرات ملتبسة",
    one: "فقرة واحدة للمراجعة",
    singular: "فقرة للمراجعة",
    dual: "فقرتان للمراجعة",
    plural: "فقرات للمراجعة",
    accusativeSingular: "فقرةً للمراجعة",
    genitiveSingular: "فقرة للمراجعة",
  },
  student: {
    zero: "0 طلاب",
    one: "طالب واحد",
    singular: "طالب",
    dual: "طالبان",
    plural: "طلاب",
    accusativeSingular: "طالبًا",
    genitiveSingular: "طالب",
  },
  queued: {
    zero: "لا توجد أوراق معلّقة",
    one: "ورقة واحدة بانتظار المزامنة",
    singular: "ورقة بانتظار المزامنة",
    dual: "ورقتان بانتظار المزامنة",
    plural: "أوراق بانتظار المزامنة",
    accusativeSingular: "ورقةً بانتظار المزامنة",
    genitiveSingular: "ورقة بانتظار المزامنة",
  },
  criterion: {
    zero: "لا توجد معايير",
    one: "معيار واحد",
    singular: "معيار",
    dual: "معياران",
    plural: "معايير",
    accusativeSingular: "معيارًا",
    genitiveSingular: "معيار",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type OmrCountKey = keyof typeof OMR_ARABIC_COUNT_FORMS;

export function formatOmrCount(
  n: number,
  key: OmrCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, OMR_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatOmrNumber(value: number | string, numeralMode: NumeralMode): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatOmrDecimal(
  value: number,
  numeralMode: NumeralMode,
  digits = 2,
): string {
  const fixed = Number.isFinite(value) ? value.toFixed(digits) : "0.00";
  return formatNumeralString(fixed, numeralMode, { smartPreserve: false });
}

export function formatOmrText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function formatOmrPercent(
  ratioOrPercent: number,
  numeralMode: NumeralMode,
  isRatio = false,
): string {
  const pct = isRatio ? Math.round(ratioOrPercent * 100) : Math.round(ratioOrPercent);
  return `${formatOmrNumber(pct, numeralMode)}%`;
}

export function getArabicChoiceLetter(
  choiceIndex: number | null | undefined,
  choiceCount: OmrChoiceCount = 5,
): string {
  if (choiceIndex === null || choiceIndex === undefined || choiceIndex < 0) {
    return "—";
  }
  const labels = getOmrChoiceLabels(choiceCount);
  return labels[choiceIndex] ?? String(choiceIndex + 1);
}

export interface OmrAssessmentTypeOption {
  value: OmrAssessmentTypeInput;
  labelAr: string;
  descriptionAr: string;
  prohibitedBy2025Guide: boolean;
}

export const OMR_ASSESSMENT_TYPE_OPTIONS: readonly OmrAssessmentTypeOption[] = [
  {
    value: "diagnostic",
    labelAr: OMR_ASSESSMENT_TYPE_LABELS_AR.diagnostic,
    descriptionAr: "لقياس الفاقد التعليمي وربطه مباشرة بأزواج التشخيص (DIAG-PAIR).",
    prohibitedBy2025Guide: false,
  },
  {
    value: "formative_quiz",
    labelAr: OMR_ASSESSMENT_TYPE_LABELS_AR.formative_quiz,
    descriptionAr: "للتقويم الصفي المستمر ومتابعة فهم الدرس يوميًا.",
    prohibitedBy2025Guide: false,
  },
  {
    value: "nafs_drill",
    labelAr: OMR_ASSESSMENT_TYPE_LABELS_AR.nafs_drill,
    descriptionAr: "للتدريب الصفي وقياس نواتج التعلم (مفصول عن النتائج الرسمية).",
    prohibitedBy2025Guide: false,
  },
  {
    value: "remedial_check",
    labelAr: OMR_ASSESSMENT_TYPE_LABELS_AR.remedial_check,
    descriptionAr: "للتحقق من إتقان المهارات المفقودة بعد تنفيذ الخطة العلاجية (ACAD-06).",
    prohibitedBy2025Guide: false,
  },
  {
    value: "exit_ticket",
    labelAr: OMR_ASSESSMENT_TYPE_LABELS_AR.exit_ticket,
    descriptionAr: "قياس ختامي سريع في آخر 3 دقائق من الحصة.",
    prohibitedBy2025Guide: false,
  },
  {
    value: "official_final_exam",
    labelAr: OMR_ASSESSMENT_TYPE_LABELS_AR.official_final_exam,
    descriptionAr: OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR,
    prohibitedBy2025Guide: true,
  },
] as const;

export function isAssessmentTypeBlocked(value: OmrAssessmentTypeInput): boolean {
  return isOfficialFinalExamType(value);
}

export const OMR_BUBBLE_STATUS_META: Readonly<
  Record<OmrBubbleStatus, { labelAr: string; badgeClass: string }>
> = {
  selected: {
    labelAr: "مقبول تلقائيًا",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
  },
  blank: {
    labelAr: "فارغ",
    badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
  },
  double_mark: {
    labelAr: "تظليل مزدوج",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-900",
  },
  crossed_out: {
    labelAr: "شطب بعلامة X",
    badgeClass: "border-amber-300 bg-amber-50 text-amber-950",
  },
  low_confidence: {
    labelAr: "ثقة منخفضة / تظليل خفيف",
    badgeClass: "border-orange-300 bg-orange-50 text-orange-950",
  },
};

export function difficultyBandBadgeClass(band: OmrDifficultyBand): string {
  switch (band) {
    case "optimal":
      return "border-emerald-200 bg-emerald-50 text-emerald-900";
    case "easy":
    case "too_easy":
      return "border-sky-200 bg-sky-50 text-sky-900";
    case "hard":
      return "border-amber-200 bg-amber-50 text-amber-950";
    case "too_hard":
      return "border-rose-200 bg-rose-50 text-rose-900";
  }
}

export function discriminationBandBadgeClass(band: OmrDiscriminationBand): string {
  switch (band) {
    case "excellent":
      return "border-emerald-200 bg-emerald-50 text-emerald-900";
    case "good":
      return "border-teal-200 bg-teal-50 text-teal-900";
    case "fair":
      return "border-amber-200 bg-amber-50 text-amber-950";
    case "poor":
      return "border-orange-200 bg-orange-50 text-orange-950";
    case "negative":
      return "border-rose-300 bg-rose-50 text-rose-900";
  }
}

export function kr20BadgeClass(kr20: number | null | undefined): string {
  if (kr20 === null || kr20 === undefined || !Number.isFinite(kr20)) {
    return "border-slate-200 bg-slate-100 text-slate-700";
  }
  if (kr20 >= 0.8) return "border-emerald-200 bg-emerald-50 text-emerald-900";
  if (kr20 >= 0.7) return "border-teal-200 bg-teal-50 text-teal-900";
  if (kr20 >= 0.6) return "border-amber-200 bg-amber-50 text-amber-950";
  return "border-rose-200 bg-rose-50 text-rose-900";
}

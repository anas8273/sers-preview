/**
 * SERS v8.2-S11 — Saudi Arabic Formatting, Numeral Mode (`١٢٣ ⇄ 123`),
 * 5-Track Badge Styles, Fairness / Preservation Tiers, Error Extractors & PDF Download Helpers.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import { SAUDI_SCHOOL_DAYS } from "@shared/sch-timing-contracts";
import {
  ACTIVITY_SCHEDULE_MODE_LABELS_AR,
  CARE_CARD_PRIORITY_LABELS_AR,
  CARE_CARD_RULE_CODES,
  CARE_CARD_RULE_DESCRIPTIONS_AR,
  CARE_CARD_RULE_LABELS_AR,
  MIDTERM_CHANGE_KIND_LABELS_AR,
  SAUDI_HS_TRACKS_5,
  SAUDI_HS_TRACK_LABELS_AR,
  SOLVER_ROOM_KIND_LABELS_AR,
  type ActivityScheduleMode,
  type CareCardPriorityLevel,
  type CareCardRuleCode,
  type MidTermChangeKind,
  type SaudiHsTrackCode,
  type SolverRunKind,
} from "@shared/hs-tracks-solver-contracts";

export {
  ACTIVITY_SCHEDULE_MODE_LABELS_AR,
  CARE_CARD_PRIORITY_LABELS_AR,
  CARE_CARD_RULE_CODES,
  CARE_CARD_RULE_DESCRIPTIONS_AR,
  CARE_CARD_RULE_LABELS_AR,
  MIDTERM_CHANGE_KIND_LABELS_AR,
  SAUDI_HS_TRACKS_5,
  SAUDI_HS_TRACK_LABELS_AR,
  SAUDI_SCHOOL_DAYS,
  SOLVER_ROOM_KIND_LABELS_AR,
};

export const SOLVER_ARABIC_COUNT_FORMS = {
  slot: {
    zero: "لا توجد حصص",
    one: "حصة واحدة",
    singular: "حصة",
    dual: "حصتان",
    plural: "حصص",
    accusativeSingular: "حصةً",
    genitiveSingular: "حصة",
  },
  classroom: {
    zero: "لا توجد شعب",
    one: "شعبة واحدة",
    singular: "شعبة",
    dual: "شعبتان",
    plural: "شعب",
    accusativeSingular: "شعبةً",
    genitiveSingular: "شعبة",
  },
  teacher: {
    zero: "لا يوجد معلمون",
    one: "معلم واحد",
    singular: "معلم",
    dual: "معلمان",
    plural: "معلمين",
    accusativeSingular: "معلمًا",
    genitiveSingular: "معلم",
  },
  track: {
    zero: "لا توجد مسارات",
    one: "مسار واحد",
    singular: "مسار",
    dual: "مساران",
    plural: "مسارات",
    accusativeSingular: "مسارًا",
    genitiveSingular: "مسار",
  },
  floorSwitch: {
    zero: "٠ انتقالات أدوار",
    one: "انتقال دور واحد",
    singular: "انتقال دور",
    dual: "انتقالا أدوار",
    plural: "انتقالات أدوار",
    accusativeSingular: "انتقال دور",
    genitiveSingular: "انتقال دور",
  },
  careCard: {
    zero: "لا توجد بطاقات رعاية",
    one: "بطاقة رعاية واحدة",
    singular: "بطاقة رعاية",
    dual: "بطاقتا رعاية",
    plural: "بطاقات رعاية",
    accusativeSingular: "بطاقة رعاية",
    genitiveSingular: "بطاقة رعاية",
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
  run: {
    zero: "لا توجد تشغيلات سابقة",
    one: "تشغيل واحد",
    singular: "تشغيل",
    dual: "تشغيلان",
    plural: "تشغيلات",
    accusativeSingular: "تشغيلًا",
    genitiveSingular: "تشغيل",
  },
  conflict: {
    zero: "٠ تعارضات صلبة",
    one: "تعارض واحد",
    singular: "تعارض",
    dual: "تعارضان",
    plural: "تعارضات",
    accusativeSingular: "تعارضًا",
    genitiveSingular: "تعارض",
  },
  plcGroup: {
    zero: "لا توجد مجتمعات تعلم مهني",
    one: "مجتمع تعلم مهني واحد",
    singular: "مجتمع تعلم مهني",
    dual: "مجتمعا تعلم مهني",
    plural: "مجتمعات تعلم مهني",
    accusativeSingular: "مجتمع تعلم مهني",
    genitiveSingular: "مجتمع تعلم مهني",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type SolverCountKey = keyof typeof SOLVER_ARABIC_COUNT_FORMS;

export function formatSolverCount(
  n: number,
  key: SolverCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, SOLVER_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatSolverNumber(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatSolverText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function formatPercentAr(
  value: number,
  numeralMode: NumeralMode,
  fractionDigits = 1,
): string {
  const rounded = Number.isInteger(value) ? String(value) : value.toFixed(fractionDigits);
  return `${formatSolverNumber(rounded, numeralMode)}٪`;
}

export function getDayLabelAr(dayOfWeek: number): string {
  return SAUDI_SCHOOL_DAYS.find((d) => d.dayOfWeek === dayOfWeek)?.labelAr ?? `اليوم ${dayOfWeek + 1}`;
}

export function formatDayPeriodAr(
  dayOfWeek: number,
  periodIndex: number,
  numeralMode: NumeralMode,
): string {
  return `${getDayLabelAr(dayOfWeek)} · الحصة ${formatSolverNumber(periodIndex, numeralMode)}`;
}

export const TRACK_BADGE_STYLES: Readonly<
  Record<
    SaudiHsTrackCode,
    { borderActive: string; bgActive: string; pill: string; accent: string }
  >
> = Object.freeze({
  general: {
    borderActive: "border-[#0D5C46]",
    bgActive: "bg-emerald-50/80",
    pill: "border-emerald-300 bg-emerald-50 text-emerald-900",
    accent: "text-[#0D5C46]",
  },
  cs_engineering: {
    borderActive: "border-sky-600",
    bgActive: "bg-sky-50/80",
    pill: "border-sky-300 bg-sky-50 text-sky-900",
    accent: "text-sky-800",
  },
  health_life: {
    borderActive: "border-rose-600",
    bgActive: "bg-rose-50/80",
    pill: "border-rose-300 bg-rose-50 text-rose-900",
    accent: "text-rose-800",
  },
  business_admin: {
    borderActive: "border-amber-600",
    bgActive: "bg-amber-50/80",
    pill: "border-amber-300 bg-amber-50 text-amber-950",
    accent: "text-amber-800",
  },
  sharia: {
    borderActive: "border-violet-600",
    bgActive: "bg-violet-50/80",
    pill: "border-violet-300 bg-violet-50 text-violet-900",
    accent: "text-violet-800",
  },
});

export function getSolverFairnessTierStyle(score: number): {
  labelAr: string;
  badgeClass: string;
  barClass: string;
} {
  if (score >= 90) {
    return {
      labelAr: "عدالة ممتازة (فئة ذهبية)",
      badgeClass: "border-emerald-300 bg-emerald-50 text-emerald-900",
      barClass: "bg-[#0D5C46]",
    };
  }
  if (score >= 80) {
    return {
      labelAr: "عدالة مرتفعة ومستقرة",
      badgeClass: "border-teal-300 bg-teal-50 text-teal-900",
      barClass: "bg-teal-600",
    };
  }
  if (score >= 65) {
    return {
      labelAr: "عدالة جيدة قابلة للتحسين",
      badgeClass: "border-amber-300 bg-amber-50 text-amber-950",
      barClass: "bg-amber-500",
    };
  }
  return {
    labelAr: "يحتاج تحسينًا إضافيًا",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-900",
    barClass: "bg-rose-600",
  };
}

export function getPreserveRatioStyle(preserveRatioPct: number): {
  labelAr: string;
  badgeClass: string;
  meetsTarget: boolean;
} {
  if (preserveRatioPct >= 95) {
    return {
      labelAr: "ترميم محافظ ممتاز (≥ ٩٥٪ ثبات)",
      badgeClass: "border-emerald-300 bg-emerald-50 text-emerald-900",
      meetsTarget: true,
    };
  }
  if (preserveRatioPct >= 85) {
    return {
      labelAr: "ترميم مستقر (تعديل متوسط النطاق)",
      badgeClass: "border-amber-300 bg-amber-50 text-amber-950",
      meetsTarget: false,
    };
  }
  return {
    labelAr: "إعادة توزيع موسّعة",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-900",
    meetsTarget: false,
  };
}

export const SOLVER_RUN_KIND_LABELS_AR: Readonly<Record<SolverRunKind, string>> = Object.freeze({
  generate: "توليد شامل (CSP + LNS)",
  midterm_repair: "ترميم منتصف الفصل",
});

export function getCareCardPriorityBadgeClass(priority: CareCardPriorityLevel): string {
  return priority === "hard"
    ? "border-[#0D5C46]/40 bg-emerald-50 text-[#0D5C46]"
    : "border-[#C8A24B]/50 bg-amber-50 text-amber-950";
}

export function getActivityModeShortLabelAr(mode: ActivityScheduleMode): string {
  return mode === "with_activity" ? "مع حصة النشاط (KS-10)" : "بدون حصة النشاط";
}

export function getMidTermChangeShortLabelAr(kind: MidTermChangeKind): string {
  return MIDTERM_CHANGE_KIND_LABELS_AR[kind];
}

export function getCareCardRuleLabelAr(code: CareCardRuleCode): string {
  return CARE_CARD_RULE_LABELS_AR[code];
}

export function isSolverAdminForbiddenError(err: unknown): boolean {
  const e = err as { message?: string; data?: { code?: string; httpStatus?: number } } | null;
  const msg = String(e?.message ?? "");
  return (
    e?.data?.code === "FORBIDDEN" ||
    e?.data?.httpStatus === 403 ||
    msg.includes("FORBIDDEN") ||
    msg.includes("مدير المدرسة") ||
    msg.includes("الوكيل")
  );
}

export function isCareCardDiagnosisBlockedError(err: unknown): boolean {
  const e = err as { message?: string; data?: { code?: string } } | null;
  const msg = String(e?.message ?? "");
  return (
    msg.includes("PDPL") ||
    msg.includes("تشخيص") ||
    msg.includes("طبي") ||
    msg.includes("CARE_CARD_MEDICAL_LEAK_BLOCKED") ||
    msg.includes("CARE_CARD_MEDICAL_DIAGNOSIS_BLOCKED")
  );
}

export function triggerSolverBase64Download(
  base64: string,
  filename: string,
  mimeType = "application/pdf",
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

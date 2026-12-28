/**
 * SERS v8.1-S9 (`SCH-TIMING`) — Saudi Arabic Formatting, Numeral Mode (`١٢٣ ⇄ 123`),
 * 3-Tier Escalation Badges, Iqama Alert Badges, WhatsApp 0 SAR Links,
 * and 409 `WAITING_SLOT_ALREADY_ASSIGNED` / `MDB_FALLBACK_TO_EXCEL` Helpers.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  BELL_SCHEDULE_MODE_LABELS_AR,
  COMPLEX_STAGE_LABELS_AR,
  DUTY_KIND_LABELS_AR,
  IMPORT_SOURCE_LABELS_AR,
  IQAMA_ADMIN_FORBIDDEN_CODE,
  MDB_FALLBACK_TO_EXCEL_CODE,
  SAFE_DRILL_TYPE_LABELS_AR,
  SAUDI_CITIES_ADHAN,
  WAITING_ESCALATION_TIER_LABELS_AR,
  WAITING_REASON_LABELS_AR,
  WAITING_SLOT_ALREADY_ASSIGNED_CODE,
  buildWhatsAppShareUrl,
  computeSaudiCityPrayerTimes,
  type BellScheduleMode,
  type IqamaAlertLevel,
  type IqamaStatus,
  type StaffPollCategory,
  type WaitingEscalationTier,
} from "@shared/sch-timing-contracts";

export {
  BELL_SCHEDULE_MODE_LABELS_AR,
  COMPLEX_STAGE_LABELS_AR,
  DUTY_KIND_LABELS_AR,
  IMPORT_SOURCE_LABELS_AR,
  SAFE_DRILL_TYPE_LABELS_AR,
  SAUDI_CITIES_ADHAN,
  WAITING_ESCALATION_TIER_LABELS_AR,
  WAITING_REASON_LABELS_AR,
  buildWhatsAppShareUrl,
  computeSaudiCityPrayerTimes,
};

export const TIMING_ARABIC_COUNT_FORMS = {
  period: {
    zero: "لا توجد حصص",
    one: "حصة واحدة",
    singular: "حصة",
    dual: "حصتان",
    plural: "حصص",
    accusativeSingular: "حصةً",
    genitiveSingular: "حصة",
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
  classroom: {
    zero: "لا توجد فصول",
    one: "فصل واحد",
    singular: "فصل",
    dual: "فصلان",
    plural: "فصول",
    accusativeSingular: "فصلًا",
    genitiveSingular: "فصل",
  },
  waiting: {
    zero: "لا توجد حصص انتظار",
    one: "حصة انتظار واحدة",
    singular: "حصة انتظار",
    dual: "حصتا انتظار",
    plural: "حصص انتظار",
    accusativeSingular: "حصة انتظار",
    genitiveSingular: "حصة انتظار",
  },
  duty: {
    zero: "لا توجد مناوبات",
    one: "مناوبة واحدة",
    singular: "مناوبة",
    dual: "مناوبتان",
    plural: "مناوبات",
    accusativeSingular: "مناوبةً",
    genitiveSingular: "مناوبة",
  },
  drill: {
    zero: "لا توجد تجارب إخلاء",
    one: "تجربة إخلاء واحدة",
    singular: "تجربة إخلاء",
    dual: "تجربتا إخلاء",
    plural: "تجارب إخلاء",
    accusativeSingular: "تجربة إخلاء",
    genitiveSingular: "تجربة إخلاء",
  },
  iqama: {
    zero: "لا توجد إقامات مسجلة",
    one: "إقامة واحدة",
    singular: "إقامة",
    dual: "إقامتان",
    plural: "إقامات",
    accusativeSingular: "إقامةً",
    genitiveSingular: "إقامة",
  },
  vote: {
    zero: "لا توجد أصوات بعد",
    one: "صوت واحد",
    singular: "صوت",
    dual: "صوتان",
    plural: "أصوات",
    accusativeSingular: "صوتًا",
    genitiveSingular: "صوت",
  },
  poll: {
    zero: "لا توجد استطلاعات",
    one: "استطلاع واحد",
    singular: "استطلاع",
    dual: "استطلاعان",
    plural: "استطلاعات",
    accusativeSingular: "استطلاعًا",
    genitiveSingular: "استطلاع",
  },
  day: {
    zero: "٠ أيام",
    one: "يوم واحد",
    singular: "يوم",
    dual: "يومان",
    plural: "أيام",
    accusativeSingular: "يومًا",
    genitiveSingular: "يوم",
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
  second: {
    zero: "٠ ثوانٍ",
    one: "ثانية واحدة",
    singular: "ثانية",
    dual: "ثانيتان",
    plural: "ثوانٍ",
    accusativeSingular: "ثانيةً",
    genitiveSingular: "ثانية",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type TimingCountKey = keyof typeof TIMING_ARABIC_COUNT_FORMS;

export function formatTimingCount(
  n: number,
  key: TimingCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, TIMING_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatTimingNumber(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatTimingText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export const TIMING_BELL_MODE_STYLE: Record<
  BellScheduleMode,
  { summaryAr: string; badgeClass: string }
> = {
  winter: {
    summaryAr: "الاصطفاف 06:45 ص · الحصة الأولى 07:00 ص (45 دقيقة)",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-900",
  },
  summer: {
    summaryAr: "الاصطفاف 06:15 ص · الحصة الأولى 06:30 ص (45 دقيقة)",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-900",
  },
  ramadan: {
    summaryAr: "الاصطفاف 09:15 ص · 6 حصص × 35 دقيقة",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
  },
  exam: {
    summaryAr: "فترتان اختباريتان (07:30 – 12:00) مع استراحة 30 دقيقة",
    badgeClass: "border-purple-200 bg-purple-50 text-purple-900",
  },
};

export const TIMING_ESCALATION_TIER_STYLE: Record<
  WaitingEscalationTier,
  { shortAr: string; badgeClass: string; descriptionAr: string }
> = {
  tier1_free_teacher: {
    shortAr: "المستوى 1",
    badgeClass: "border-emerald-300 bg-emerald-50 text-emerald-900",
    descriptionAr: "توزيع تلقائي على أقل المعلمين نصابًا ومخاطر تتابع وتكليف إشراف.",
  },
  tier2_activity_admin_backup: {
    shortAr: "المستوى 2",
    badgeClass: "border-amber-300 bg-amber-50 text-amber-950",
    descriptionAr: "تفعيل رصيد رائد النشاط وأمين المصادر والإداريين عند ارتفاع ضغط الانتظار.",
  },
  tier3_class_merge_vp: {
    shortAr: "المستوى 3 (تصعيد)",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-900",
    descriptionAr: "دمج فصول آمن / إشراف الوكيل المباشر بعد استنفاد الشواغر.",
  },
};

export const TIMING_IQAMA_ALERT_STYLE: Record<
  IqamaAlertLevel,
  { shortAr: string; badgeClass: string; rowClass: string }
> = {
  expired: {
    shortAr: "منتهية — إجراء عاجل",
    badgeClass: "border-rose-300 bg-rose-100 text-rose-950",
    rowClass: "bg-rose-50/40",
  },
  urgent_30d: {
    shortAr: "تنبيه حرج (≤ 30 يومًا)",
    badgeClass: "border-orange-300 bg-orange-50 text-orange-950",
    rowClass: "bg-orange-50/25",
  },
  warn_60d: {
    shortAr: "تنبيه تجديد (≤ 60 يومًا)",
    badgeClass: "border-amber-300 bg-amber-50 text-amber-950",
    rowClass: "bg-amber-50/20",
  },
  warn_90d: {
    shortAr: "متابعة مبكرة (≤ 90 يومًا)",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-900",
    rowClass: "",
  },
  safe: {
    shortAr: "سارية ومطمئنة",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
    rowClass: "",
  },
};

export const IQAMA_STATUS_LABELS_AR: Record<IqamaStatus, string> = {
  active: "سارية / نشطة",
  renewal_in_progress: "قيد التجديد",
  renewed: "تم التجديد",
  archived: "مؤرشفة",
};

export const STAFF_POLL_CATEGORY_LABELS_AR: Record<StaffPollCategory, string> = {
  term_plan: "خطة الفصل الدراسي المجمّعة",
  timing_preference: "تفضيلات الدوام والتوقيت",
  activity_schedule: "جدول الأنشطة والمبادرات",
  committee_selection: "اللجان والفرق المدرسية",
  general: "استطلاع عام للمنسوبين",
};

/** All 21 newly live S9 Smart Document codes (`10 ADM + 5 SAF + 6 TIM` -> 114 live!). */
export const S9_NEW_SMART_DOC_CODES = [
  "SERS-ADM-15",
  "SERS-ADM-16",
  "SERS-ADM-17",
  "SERS-ADM-18",
  "SERS-ADM-19",
  "SERS-ADM-20",
  "SERS-ADM-21",
  "SERS-ADM-22",
  "SERS-ADM-23",
  "SERS-ADM-24",
  "SERS-SAF-06",
  "SERS-SAF-07",
  "SERS-SAF-08",
  "SERS-SAF-09",
  "SERS-SAF-10",
  "SERS-TIM-01",
  "SERS-TIM-02",
  "SERS-TIM-03",
  "SERS-TIM-04",
  "SERS-TIM-05",
  "SERS-TIM-06",
] as const;

export function extractWaitingSlotConflictMessage(err: unknown): string | null {
  const anyErr = err as { message?: string; data?: { code?: string; httpStatus?: number } } | null;
  const message = anyErr?.message ?? "";
  if (
    message.includes(WAITING_SLOT_ALREADY_ASSIGNED_CODE) ||
    anyErr?.data?.code === "CONFLICT" ||
    anyErr?.data?.httpStatus === 409
  ) {
    return `تعارض حجز انتظار (409 — ${WAITING_SLOT_ALREADY_ASSIGNED_CODE}): تم إسناد هذه الحصة بالفعل من وكيل آخر. تم تحديث لوحة الانتظار منعًا للازدواجية.`;
  }
  return null;
}

export function isMdbFallbackError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message ?? "");
  return msg.includes(MDB_FALLBACK_TO_EXCEL_CODE);
}

export function isIqamaAdminForbiddenError(err: unknown): boolean {
  const anyErr = err as { message?: string; data?: { code?: string; httpStatus?: number } } | null;
  const msg = anyErr?.message ?? "";
  return (
    msg.includes(IQAMA_ADMIN_FORBIDDEN_CODE) ||
    anyErr?.data?.code === "FORBIDDEN" ||
    anyErr?.data?.httpStatus === 403
  );
}

export function getFairnessTierStyle(score: number): {
  labelAr: string;
  badgeClass: string;
  barClass: string;
} {
  if (score >= 90) {
    return {
      labelAr: "ممتاز — عدالة نموذجية",
      badgeClass: "border-emerald-300 bg-emerald-50 text-emerald-900",
      barClass: "bg-[#0D5C46]",
    };
  }
  if (score >= 80) {
    return {
      labelAr: "جيد جدًا — عدالة عالية",
      badgeClass: "border-teal-300 bg-teal-50 text-teal-900",
      barClass: "bg-teal-600",
    };
  }
  if (score >= 70) {
    return {
      labelAr: "جيد — قابل للتحسين",
      badgeClass: "border-amber-300 bg-amber-50 text-amber-950",
      barClass: "bg-[#C8A24B]",
    };
  }
  return {
    labelAr: "يحتاج إعادة موازنة",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-900",
    barClass: "bg-rose-600",
  };
}

export function triggerTimingBase64Download(
  base64: string,
  filename: string,
  mimeType = "application/pdf",
): void {
  if (typeof window === "undefined") return;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("تعذر قراءة الملف المختار."));
    reader.readAsDataURL(file);
  });
}

export function buildPublicPathUrl(path: string): string {
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path.startsWith("/") ? path : `/${path}`}`;
}

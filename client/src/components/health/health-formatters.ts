/**
 * SERS v8.1-S7 (SCH-HEALTH) — Saudi Arabic Formatting, Numeral Mode (`١٢٣ ⇄ 123`),
 * Enum Labels, SLA Countdown, Expiry Classification, and PDF Download Helpers.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import type {
  CanteenEscalationStatus,
  ClinicVisitComplaint,
  ClinicVisitDisposition,
  ClinicVisitSeverity,
  ClinicVisitSourceModule,
  CommitteeMinuteStatus,
  HealthCaseSeverity,
  JointPlanProgramStatus,
  PeExemptionLevel,
  PhcReferralStatus,
  SafetyBadgeCategory,
  VaccinationConsentDecision,
} from "@shared/school-health-contracts";

export const HEALTH_ARABIC_COUNT_FORMS = {
  student: {
    zero: "لا يوجد طلاب",
    one: "طالب واحد",
    singular: "طالب",
    dual: "طالبان",
    plural: "طلاب",
    accusativeSingular: "طالبًا",
    genitiveSingular: "طالب",
  },
  caseRecord: {
    zero: "لا توجد حالات",
    one: "حالة واحدة",
    singular: "حالة",
    dual: "حالتان",
    plural: "حالات",
    accusativeSingular: "حالةً",
    genitiveSingular: "حالة",
  },
  badge: {
    zero: "لا توجد شارات",
    one: "شارة واحدة",
    singular: "شارة",
    dual: "شارتان",
    plural: "شارات",
    accusativeSingular: "شارةً",
    genitiveSingular: "شارة",
  },
  visit: {
    zero: "لا توجد زيارات",
    one: "زيارة واحدة",
    singular: "زيارة",
    dual: "زيارتان",
    plural: "زيارات",
    accusativeSingular: "زيارةً",
    genitiveSingular: "زيارة",
  },
  referral: {
    zero: "لا توجد إحالات",
    one: "إحالة واحدة",
    singular: "إحالة",
    dual: "إحالتان",
    plural: "إحالات",
    accusativeSingular: "إحالةً",
    genitiveSingular: "إحالة",
  },
  alert: {
    zero: "لا توجد تنبيهات",
    one: "تنبيه واحد",
    singular: "تنبيه",
    dual: "تنبيهان",
    plural: "تنبيهات",
    accusativeSingular: "تنبيهًا",
    genitiveSingular: "تنبيه",
  },
  program: {
    zero: "لا توجد برامج",
    one: "برنامج واحد",
    singular: "برنامج",
    dual: "برنامجان",
    plural: "برامج",
    accusativeSingular: "برنامجًا",
    genitiveSingular: "برنامج",
  },
  minute: {
    zero: "لا توجد محاضر",
    one: "محضر واحد",
    singular: "محضر",
    dual: "محضران",
    plural: "محاضر",
    accusativeSingular: "محضرًا",
    genitiveSingular: "محضر",
  },
  item: {
    zero: "لا توجد بنود",
    one: "بند واحد",
    singular: "بند",
    dual: "بندان",
    plural: "بنود",
    accusativeSingular: "بندًا",
    genitiveSingular: "بند",
  },
  batch: {
    zero: "لا توجد دفعات",
    one: "دفعة واحدة",
    singular: "دفعة",
    dual: "دفعتان",
    plural: "دفعات",
    accusativeSingular: "دفعةً",
    genitiveSingular: "دفعة",
  },
  standard: {
    zero: "لا توجد معايير",
    one: "معيار واحد",
    singular: "معيار",
    dual: "معياران",
    plural: "معايير",
    accusativeSingular: "معيارًا",
    genitiveSingular: "معيار",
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
  consent: {
    zero: "لا توجد موافقات",
    one: "موافقة واحدة",
    singular: "موافقة",
    dual: "موافقتان",
    plural: "موافقات",
    accusativeSingular: "موافقةً",
    genitiveSingular: "موافقة",
  },
  day: {
    zero: "اليوم",
    one: "يوم واحد",
    singular: "يوم",
    dual: "يومان",
    plural: "أيام",
    accusativeSingular: "يومًا",
    genitiveSingular: "يوم",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type HealthCountKey = keyof typeof HEALTH_ARABIC_COUNT_FORMS;

export function formatHealthCount(
  n: number,
  key: HealthCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, HEALTH_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatHealthNumber(value: number | string, numeralMode: NumeralMode): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatHealthPercent(value: number, numeralMode: NumeralMode): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return `${formatHealthNumber(safe, numeralMode)}%`;
}

export function formatHealthText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function formatHealthDateAr(
  value: string | Date | null | undefined,
  numeralMode: NumeralMode,
): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const iso = date.toISOString().slice(0, 10);
  return formatNumeralString(iso, numeralMode, { smartPreserve: false });
}

export const HEALTH_SEVERITY_LABELS_AR: Record<HealthCaseSeverity, string> = {
  low: "منخفضة",
  moderate: "متوسطة",
  high: "مرتفعة",
  critical: "حرجة جدًا",
};

export const SAFETY_BADGE_CATEGORY_LABELS_AR: Record<SafetyBadgeCategory, string> = {
  health_safety_alert: "تنبيه سلامة صحي",
  pe_medical_exemption: "إعفاء طبي بدني",
  pe_modified_activity: "تعديل نشاط بدني",
  classroom_accommodation: "تكييف صفي معتمد",
  emergency_action_card: "بطاقة استجابة طارئة",
};

export const PE_EXEMPTION_LEVEL_LABELS_AR: Record<PeExemptionLevel, string> = {
  none: "لا يوجد إعفاء بدني",
  modified: "نشاط بدني معدّل",
  full_exemption: "إعفاء بدني كامل",
};

export const CLINIC_SOURCE_LABELS_AR: Record<ClinicVisitSourceModule, string> = {
  "SCH-HEALTH": "العيادة المدرسية",
  "PE-SPORTS": "حصة التربية البدنية",
  CLASSROOM: "الفصل الدراسي",
};

export const CLINIC_COMPLAINT_LABELS_AR: Record<ClinicVisitComplaint, string> = {
  fainting_dizziness: "إغماء أو دوار",
  respiratory_distress: "ضيق تنفس أو إجهاد تنفسي",
  metabolic_fatigue: "إرهاق مفاجئ أو تعرق وهبوط",
  injury_yard: "إصابة في الفناء أو الملعب",
  injury_classroom: "إصابة داخل الفصل أو الممرات",
  fever_infectious: "ارتفاع حرارة أو اشتباه عدوى",
  abdominal_pain: "ألم بطن أو غثيان",
  headache_dehydration: "صداع أو إجهاد حراري وجفاف",
  allergic_reaction: "أعراض تحسس طارئ",
  other: "شكوى صحية أخرى",
};

export const CLINIC_SEVERITY_LABELS_AR: Record<ClinicVisitSeverity, string> = {
  mild: "بسيطة",
  moderate: "متوسطة",
  urgent_emergency: "طارئة وعاجلة",
};

export const CLINIC_DISPOSITION_LABELS_AR: Record<ClinicVisitDisposition, string> = {
  returned_to_class: "العودة للفصل الدراسي",
  clinic_rest: "راحة وملاحظة بالعيادة",
  guardian_pickup: "تسليم الطالب لولي الأمر",
  phc_referral: "إحالة لمركز الرعاية الصحية الأولية",
  ems_997: "استدعاء الإسعاف الطارئ (997)",
};

export const PHC_STATUS_LABELS_AR: Record<PhcReferralStatus, string> = {
  issued: "صادرة",
  guardian_received: "استلمها ولي الأمر",
  awaiting_phc_reply: "بانتظار رد المركز الصحي",
  overdue_followup: "متأخرة (تجاوزت 3 أيام عمل)",
  reply_received: "وصل الرد الطبي",
  closed: "مغلقة وموثّقة",
};

export const CANTEEN_ESCALATION_LABELS_AR: Record<CanteenEscalationStatus, string> = {
  none: "ملتزم — بلا تصعيد",
  operator_warning: "إنذار للمشغل",
  escalated_to_principal: "مُصعّد لمدير المدرسة وسجل SAFE-LOG",
  resolved_verified: "تمت المعالجة بشاهد",
};

export const JOINT_PLAN_STATUS_LABELS_AR: Record<JointPlanProgramStatus, string> = {
  planned: "مخطّط",
  in_progress: "قيد التنفيذ",
  completed: "مكتمل",
  completed_with_impact: "مكتمل بقياس أثر",
};

export const VACCINATION_DECISION_LABELS_AR: Record<VaccinationConsentDecision, string> = {
  consented: "موافق على التطعيم",
  declined: "غير موافق",
  already_vaccinated: "مُطعّم مسبقًا",
  medical_deferral: "تأجيل طبي",
};

export const COMMITTEE_MINUTE_STATUS_LABELS_AR: Record<CommitteeMinuteStatus, string> = {
  draft: "مسودة",
  approved: "معتمد",
  archived: "مؤرشف",
};

export interface SlaCountdownInfo {
  isOverdue: boolean;
  daysDiff: number;
  labelAr: string;
  tone: "emerald" | "amber" | "rose" | "slate";
}

export function computePhcSlaCountdown(
  dueFollowUpAt: string | Date | null | undefined,
  status: string,
  numeralMode: NumeralMode,
  now: Date = new Date(),
): SlaCountdownInfo {
  if (status === "closed" || status === "reply_received" || status === "completed") {
    return {
      isOverdue: false,
      daysDiff: 0,
      labelAr: "مكتمل — تم استلام الرد",
      tone: "emerald",
    };
  }
  if (!dueFollowUpAt) {
    return {
      isOverdue: false,
      daysDiff: 0,
      labelAr: "قيد المتابعة",
      tone: "slate",
    };
  }
  const due = dueFollowUpAt instanceof Date ? dueFollowUpAt : new Date(dueFollowUpAt);
  if (Number.isNaN(due.getTime())) {
    return {
      isOverdue: false,
      daysDiff: 0,
      labelAr: "قيد المتابعة",
      tone: "slate",
    };
  }
  const diffMs = due.getTime() - now.getTime();
  const daysDiff = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  if (daysDiff < 0 || status === "overdue_followup" || status === "overdue") {
    const overdueDays = Math.max(1, Math.abs(daysDiff));
    return {
      isOverdue: true,
      daysDiff: -overdueDays,
      labelAr: `متأخر منذ ${formatHealthCount(overdueDays, "day", numeralMode)}`,
      tone: "rose",
    };
  }
  if (daysDiff === 0) {
    return {
      isOverdue: false,
      daysDiff: 0,
      labelAr: "يستحق المتابعة اليوم",
      tone: "amber",
    };
  }
  return {
    isOverdue: false,
    daysDiff,
    labelAr: `متبقٍّ ${formatHealthCount(daysDiff, "day", numeralMode)} للمتابعة`,
    tone: daysDiff <= 1 ? "amber" : "emerald",
  };
}

export type BatchExpiryStatus = "expired" | "expiring_soon" | "valid";

export function classifyBatchExpiry(
  expiryDate: string | Date | null | undefined,
  now: Date = new Date(),
): { status: BatchExpiryStatus; daysRemaining: number | null } {
  if (!expiryDate) return { status: "valid", daysRemaining: null };
  const d = expiryDate instanceof Date ? expiryDate : new Date(expiryDate);
  if (Number.isNaN(d.getTime())) return { status: "valid", daysRemaining: null };
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const daysRemaining = Math.floor((targetDay - startOfToday) / (1000 * 60 * 60 * 24));
  if (daysRemaining <= 0) return { status: "expired", daysRemaining };
  if (daysRemaining <= 30) return { status: "expiring_soon", daysRemaining };
  return { status: "valid", daysRemaining };
}

export function downloadHealthPdfBase64(base64Pdf: string, filename: string): void {
  const bytes = Uint8Array.from(atob(base64Pdf), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function buildPublicHealthQrUrl(
  campaignType: "intake_16_conditions" | "vaccination_consent",
  token: string,
  origin?: string,
): string {
  const base =
    origin ??
    (typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://sers.edu.sa");
  const cleanBase = base.replace(/\/+$/, "");
  const routeSegment =
    campaignType === "vaccination_consent" ? "vaccination" : "health-intake";
  return `${cleanBase}/p/${routeSegment}/${encodeURIComponent(token)}`;
}

/**
 * SERS v8.2-S13 — Saudi Arabic Formatters, Numeral Toggle (`١٢٣ ⇄ 123`),
 * Error Classifiers (all 8 S13 `409` / `403` / `400` guards),
 * 22 Final Smart Documents (`136/136` 100% Milestone) & Base64 PDF Download Helper.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE,
  ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
  ACT_CLUB_DOMAIN_LABELS_AR,
  ACT_SCHEDULED_SLOT_LABELS_AR,
  BEH_EARLY_WARNING_LABELS_AR,
  BEH_PHENOMENA_CATEGORY_LABELS_AR,
  BEH_VIOLATION_DEGREES_5,
  COMPENSATION_EXCEEDS_DEDUCTION_CODE,
  GIFTED_AWARD_LEVEL_LABELS_AR,
  GIFTED_NATIONAL_OPPORTUNITIES,
  GIFTED_WINNER_NOT_ELIGIBLE_CODE,
  GIFTED_WORKFLOW_STATUS_LABELS_AR,
  KG_LEVEL_LABELS_AR,
  KG_OBSERVATION_REVISION_CONFLICT_CODE,
  KG_OBSERVATION_STATE_LABELS_AR,
  PARTNERSHIP_FORMS_13,
  PARTNERSHIP_PROGRAM_TRACK_LABELS_AR,
  RADIO_EPISODE_STATUS_LABELS_AR,
  RADIO_REVISION_CONFLICT_CODE,
  SELS_DOMAINS_7,
  SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE,
  SPED_IEP_GOAL_BANK,
  SPED_SUPPORT_CATEGORY_LABELS_AR,
  VOLUNTEER_CATEGORY_LABELS_AR,
  VOLUNTEER_DAY_TYPE_LABELS_AR,
  VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
  type BehAbsenceClassification,
  type BehCaseStatus,
  type BehEarlyWarningLevel,
  type GiftedWorkflowStatus,
  type PartnershipProgramTrack,
  type RadioEpisodeStatus,
  type SpedIepGoalStatus,
  type SpedIepPlanStatus,
  type VolunteerVerificationStatus,
} from "@shared/specialist-deepening-contracts";

export {
  ACT_CLUB_DOMAIN_LABELS_AR,
  ACT_SCHEDULED_SLOT_LABELS_AR,
  BEH_EARLY_WARNING_LABELS_AR,
  BEH_PHENOMENA_CATEGORY_LABELS_AR,
  BEH_VIOLATION_DEGREES_5,
  GIFTED_AWARD_LEVEL_LABELS_AR,
  GIFTED_NATIONAL_OPPORTUNITIES,
  GIFTED_WORKFLOW_STATUS_LABELS_AR,
  KG_LEVEL_LABELS_AR,
  KG_OBSERVATION_STATE_LABELS_AR,
  PARTNERSHIP_FORMS_13,
  PARTNERSHIP_PROGRAM_TRACK_LABELS_AR,
  RADIO_EPISODE_STATUS_LABELS_AR,
  SELS_DOMAINS_7,
  SPED_IEP_GOAL_BANK,
  SPED_SUPPORT_CATEGORY_LABELS_AR,
  VOLUNTEER_CATEGORY_LABELS_AR,
  VOLUNTEER_DAY_TYPE_LABELS_AR,
};

/**
 * Exact 22 newly live S13 Smart Document codes completing the 136/136 (100%) catalog:
 * 6 ACT (`SERS-ACT-01..06`) + 6 CNS (`SERS-CNS-07..12`) + 5 KG (`SERS-KG-01..05`) + 5 SPG (`SERS-SPG-01..05`).
 */
export const S13_FINAL_22_SMART_DOC_CODES = [
  "SERS-ACT-01",
  "SERS-ACT-02",
  "SERS-ACT-03",
  "SERS-ACT-04",
  "SERS-ACT-05",
  "SERS-ACT-06",
  "SERS-CNS-07",
  "SERS-CNS-08",
  "SERS-CNS-09",
  "SERS-CNS-10",
  "SERS-CNS-11",
  "SERS-CNS-12",
  "SERS-KG-01",
  "SERS-KG-02",
  "SERS-KG-03",
  "SERS-KG-04",
  "SERS-KG-05",
  "SERS-SPG-01",
  "SERS-SPG-02",
  "SERS-SPG-03",
  "SERS-SPG-04",
  "SERS-SPG-05",
] as const;

export type S13FinalDocCode = (typeof S13_FINAL_22_SMART_DOC_CODES)[number];
export type S13DocGroup = "ACT" | "CNS" | "KG" | "SPG";

export const S13_ARABIC_COUNT_FORMS = {
  caseRecord: {
    zero: "لا توجد حالات مسجلة",
    one: "حالة واحدة",
    singular: "حالة",
    dual: "حالتان",
    plural: "حالات",
    accusativeSingular: "حالةً",
    genitiveSingular: "حالة",
  },
  student: {
    zero: "لا يوجد طلاب",
    one: "طالب واحد",
    singular: "طالب",
    dual: "طالبان",
    plural: "طلاب",
    accusativeSingular: "طالبًا",
    genitiveSingular: "طالب",
  },
  goal: {
    zero: "لا توجد أهداف",
    one: "هدف واحد",
    singular: "هدف",
    dual: "هدفان",
    plural: "أهداف",
    accusativeSingular: "هدفًا",
    genitiveSingular: "هدف",
  },
  plan: {
    zero: "لا توجد خطط",
    one: "خطة واحدة",
    singular: "خطة",
    dual: "خطتان",
    plural: "خطط",
    accusativeSingular: "خطةً",
    genitiveSingular: "خطة",
  },
  handover: {
    zero: "لا توجد عمليات نقل",
    one: "عملية نقل واحدة",
    singular: "عملية نقل",
    dual: "عمليتا نقل",
    plural: "عمليات نقل",
    accusativeSingular: "عملية نقل",
    genitiveSingular: "عملية نقل",
  },
  observation: {
    zero: "لا توجد ملاحظات",
    one: "ملاحظة واحدة",
    singular: "ملاحظة",
    dual: "ملاحظتان",
    plural: "ملاحظات",
    accusativeSingular: "ملاحظةً",
    genitiveSingular: "ملاحظة",
  },
  domain: {
    zero: "لا توجد مجالات",
    one: "مجال واحد",
    singular: "مجال",
    dual: "مجالان",
    plural: "مجالات",
    accusativeSingular: "مجالًا",
    genitiveSingular: "مجال",
  },
  nomination: {
    zero: "لا توجد ترشيحات",
    one: "ترشيح واحد",
    singular: "ترشيح",
    dual: "ترشيحان",
    plural: "ترشيحات",
    accusativeSingular: "ترشيحًا",
    genitiveSingular: "ترشيح",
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
  period: {
    zero: "٠ حصص",
    one: "حصة واحدة",
    singular: "حصة",
    dual: "حصتان",
    plural: "حصص",
    accusativeSingular: "حصةً",
    genitiveSingular: "حصة",
  },
  hour: {
    zero: "٠ ساعات",
    one: "ساعة واحدة",
    singular: "ساعة",
    dual: "ساعتان",
    plural: "ساعات",
    accusativeSingular: "ساعةً",
    genitiveSingular: "ساعة",
  },
  episode: {
    zero: "لا توجد حلقات إذاعية",
    one: "حلقة إذاعية واحدة",
    singular: "حلقة إذاعية",
    dual: "حلقتان إذاعيتان",
    plural: "حلقات إذاعية",
    accusativeSingular: "حلقةً إذاعيةً",
    genitiveSingular: "حلقة إذاعية",
  },
  segment: {
    zero: "لا توجد فقرات",
    one: "فقرة واحدة",
    singular: "فقرة",
    dual: "فقرتان",
    plural: "فقرات",
    accusativeSingular: "فقرةً",
    genitiveSingular: "فقرة",
  },
  form: {
    zero: "لا توجد نماذج",
    one: "نموذج واحد",
    singular: "نموذج",
    dual: "نموذجان",
    plural: "نماذج",
    accusativeSingular: "نموذجًا",
    genitiveSingular: "نموذج",
  },
  record: {
    zero: "لا توجد سجلات",
    one: "سجل واحد",
    singular: "سجل",
    dual: "سجلان",
    plural: "سجلات",
    accusativeSingular: "سجلًا",
    genitiveSingular: "سجل",
  },
  point: {
    zero: "٠ درجات",
    one: "درجة واحدة",
    singular: "درجة",
    dual: "درجتان",
    plural: "درجات",
    accusativeSingular: "درجةً",
    genitiveSingular: "درجة",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type S13CountKey = keyof typeof S13_ARABIC_COUNT_FORMS;

export function formatS13Count(
  n: number,
  key: S13CountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, S13_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatS13Number(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatS13Text(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function formatMinutesToHHMM(
  totalMinutes: number,
  numeralMode: NumeralMode,
): string {
  const safe = Math.max(0, Math.min(1440, Math.round(totalMinutes)));
  const hh = String(Math.floor(safe / 60)).padStart(2, "0");
  const mm = String(safe % 60).padStart(2, "0");
  return formatS13Number(`${hh}:${mm}`, numeralMode);
}

export function parseHHMMToMinutes(hhmm: string): number {
  const parts = hhmm.trim().split(":");
  if (parts.length !== 2) return 0;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return Math.max(0, Math.min(1440, Math.round(h) * 60 + Math.round(m)));
}

export const BEH_CASE_STATUS_LABELS_AR: Readonly<Record<BehCaseStatus, string>> = {
  awaiting_absence_classification: "بانتظار تصنيف الغياب (مجمّد تأديبيًا)",
  open: "مفتوحة للمتابعة",
  compensated: "تم التعويض السلوكي",
  resolved: "مغلقة ومستقرة",
  escalated: "مصعّدة للجنة التوجيه",
};

export const BEH_ABSENCE_CLASSIFICATION_LABELS_AR: Readonly<
  Record<BehAbsenceClassification, string>
> = {
  unclassified: "غير مصنّف بعد",
  excused: "غياب بعذر مقبول",
  unexcused: "غياب بدون عذر",
};

export const EARLY_WARNING_TONES: Readonly<Record<BehEarlyWarningLevel, string>> = {
  normal: "border-emerald-200 bg-emerald-50 text-emerald-900",
  watch: "border-sky-200 bg-sky-50 text-sky-900",
  elevated: "border-amber-300 bg-amber-50 text-amber-950",
  critical: "border-rose-300 bg-rose-50 text-rose-900",
};

export const SPED_PLAN_STATUS_LABELS_AR: Readonly<Record<SpedIepPlanStatus, string>> = {
  draft: "مسودة",
  active: "نشطة ومعتمدة",
  under_review: "قيد المراجعة",
  handed_over: "تم نقلها لمعلم آخر",
  completed: "مكتملة",
};

export const SPED_GOAL_STATUS_LABELS_AR: Readonly<Record<SpedIepGoalStatus, string>> = {
  not_started: "لم يبدأ",
  in_progress: "قيد التدريب",
  mastered: "متقَن",
  revised: "معدّل",
  carried_over: "مرحّل للفصل القادم",
};

export const GIFTED_STATUS_TONES: Readonly<Record<GiftedWorkflowStatus, string>> = {
  nominated: "border-sky-200 bg-sky-50 text-sky-900",
  participated: "border-emerald-200 bg-emerald-50 text-emerald-900",
  withdrawn_no_show: "border-rose-300 bg-rose-50 text-rose-900",
  result_recorded: "border-amber-300 bg-amber-50 text-amber-950",
};

export const VOLUNTEER_STATUS_LABELS_AR: Readonly<
  Record<VolunteerVerificationStatus, string>
> = {
  registered: "مسجّلة بانتظار التوثيق",
  verified: "موثّقة ومعتمدة",
  rejected: "مرفوضة",
};

export const RADIO_STATUS_TONES: Readonly<Record<RadioEpisodeStatus, string>> = {
  draft: "border-slate-200 bg-slate-50 text-slate-800",
  ready: "border-emerald-200 bg-emerald-50 text-emerald-900",
  aired: "border-amber-300 bg-amber-50 text-amber-950",
  archived: "border-slate-300 bg-slate-100 text-slate-700",
};

export const PARTNERSHIP_TRACK_TONES: Readonly<Record<PartnershipProgramTrack, string>> = {
  hayyak: "border-emerald-300 bg-emerald-50 text-emerald-900",
  nahtam_bik: "border-amber-300 bg-amber-50 text-amber-950",
  family_partnership: "border-sky-300 bg-sky-50 text-sky-900",
  community_partnership: "border-teal-300 bg-teal-50 text-teal-900",
};

// ─── Structured Error Classifier for ALL 8 S13 Guard Codes ───────────────────

export type SpecialistS13ErrorKind =
  | "compensation_exceeds_409"
  | "absence_unclassified_409"
  | "kg_revision_conflict_409"
  | "gifted_winner_ineligible_409"
  | "sped_handover_inactive_409"
  | "activity_ceiling_10pct_409"
  | "volunteer_cap_or_overlap_409"
  | "radio_revision_conflict_409"
  | "forbidden_403"
  | "generic";

export interface ExtractedSpecialistS13Error {
  readonly kind: SpecialistS13ErrorKind;
  readonly httpStatus: number | null;
  readonly titleAr: string;
  readonly messageAr: string;
}

export function extractSpecialistS13Error(err: unknown): ExtractedSpecialistS13Error {
  const e = err as {
    message?: string;
    data?: { code?: string; httpStatus?: number };
  } | null;
  const rawMessage = typeof e?.message === "string" ? e.message : "";
  const trpcCode = typeof e?.data?.code === "string" ? e.data.code : "";
  const httpStatus = typeof e?.data?.httpStatus === "number" ? e.data.httpStatus : null;

  if (rawMessage.includes(COMPENSATION_EXCEEDS_DEDUCTION_CODE)) {
    return {
      kind: "compensation_exceeds_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — تجاوز سقف التعويض السلوكي للخصم الفعلي",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE)) {
    return {
      kind: "absence_unclassified_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — يُحظر الإجراء التأديبي قبل تصنيف الغياب",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(KG_OBSERVATION_REVISION_CONFLICT_CODE)) {
    return {
      kind: "kg_revision_conflict_409",
      httpStatus: 409,
      titleAr: "تعارض مراجعة الملاحظة النمائية (409) — تم تحديث السجل من جلسة أخرى",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(GIFTED_WINNER_NOT_ELIGIBLE_CODE)) {
    return {
      kind: "gifted_winner_ineligible_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — يُحظر اعتماد فوز لطالب منسحب أو غير مشارك",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE)) {
    return {
      kind: "sped_handover_inactive_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — المعلم المستلم غير مرتبط بعضوية نشطة في المدرسة",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(ACTIVITY_CEILING_10PCT_EXCEEDED_CODE)) {
    return {
      kind: "activity_ceiling_10pct_409",
      httpStatus: 409,
      titleAr: "تجاوز سقف الـ 10% المعتمد للأنشطة الصفية (409)",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE)) {
    return {
      kind: "volunteer_cap_or_overlap_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — تداخل زمني أو تجاوز الحد اليومي للتطوع (6 / 8 ساعات)",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(RADIO_REVISION_CONFLICT_CODE)) {
    return {
      kind: "radio_revision_conflict_409",
      httpStatus: 409,
      titleAr: "تعارض مراجعة الحلقة الإذاعية (409) — تم تعديل الحلقة من جلسة أخرى",
      messageAr: rawMessage,
    };
  }
  if (trpcCode === "FORBIDDEN" || httpStatus === 403) {
    return {
      kind: "forbidden_403",
      httpStatus: 403,
      titleAr: "تقييد الصلاحية والخصوصية (403)",
      messageAr:
        rawMessage ||
        "هذه العملية محصورة بأعضاء المدرسة النشطين ذوي الصلاحية التخصصية وفق ضوابط PDPL.",
    };
  }

  return {
    kind: "generic",
    httpStatus,
    titleAr: "تعذّر إتمام العملية",
    messageAr: rawMessage || "حدث خطأ غير متوقع؛ يُرجى المحاولة مجددًا.",
  };
}

export function resolveActivityCeiling409Alternatives(input: {
  termQuotaPeriods: number;
  consumedPeriodsBefore?: number | null;
  requestedPeriods: number;
}): readonly import("@shared/specialist-deepening-contracts").ActivityCeilingAlternative[] {
  const safeQuota = Math.max(10, Math.round(input.termQuotaPeriods || 420));
  const maxAllowed = Math.floor((safeQuota * 10) / 100);
  const clientConsumed = Math.max(0, Math.round(input.consumedPeriodsBefore ?? 0));
  const requested = Math.max(1, Math.round(input.requestedPeriods || 1));

  // If client ceiling summary is null or stale, project from the server-enforced ceiling
  // so the 2 canonical 1-click Arabic alternatives are ALWAYS rendered on 409 CONFLICT.
  const effectiveConsumed =
    clientConsumed + requested > maxAllowed ? clientConsumed : maxAllowed;

  const remaining = Math.max(0, maxAllowed - effectiveConsumed);
  return [
    {
      optionCode: "move_outside_class_hours",
      titleAr: "إعادة الجدولة خارج زمن الحصص الدراسية",
      descriptionAr:
        "نقل الفعالية إلى الطابور الصباحي أو الفسحة أو النشاط اللامنهجي بعد الدوام بحيث تستهلك 0 حصة صفية.",
    },
    {
      optionCode: "shift_to_next_term",
      titleAr: "ترحيل الفعالية إلى الفصل الدراسي القادم أو تقليص الحصص",
      descriptionAr: `ترحيل الفعالية للفصل القادم أو تقليص الحصص المطلوبة إلى المتاح حالياً (${remaining} حصة كحد أقصى).`,
    },
  ];
}

export function triggerS13Base64Download(
  base64: string,
  filename: string,
  mimeType = "application/pdf",
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

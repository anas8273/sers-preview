/**
 * SERS v8.1-S8 (`PE-SPORTS`) — Saudi Arabic Formatting, Numeral Mode (`١٢٣ ⇄ 123`),
 * PDPL Zero-Diagnosis Sanitizer, 409 Exemption Parser, and 403 BMI Guard Helpers.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  PE_BMI_LEADERBOARD_FORBIDDEN_CODE,
  PE_COURT_DOUBLE_BOOKED_CODE,
  PE_MEDICAL_EXEMPTION_BLOCKED_CODE,
  PE_REFEREE_DOUBLE_BOOKED_CODE,
  PE_SAFE_PARTICIPATORY_ROLES,
  buildNonDiagnosticPeExemptionGuidance,
  isBmiOrPrivateFitnessMetric,
  type PeEquipmentStatus,
  type PeFieldInjurySeverity,
  type PeFitnessExclusionReason,
  type PeMatchStatus,
  type PeMedicalExemptionBlockPayload,
  type PeTournamentStatus,
} from "@shared/pe-sports-contracts";
import { containsMedicalDiagnosisLeak } from "@shared/school-health-contracts";

export const PE_ARABIC_COUNT_FORMS = {
  tournament: {
    zero: "لا توجد بطولات",
    one: "بطولة واحدة",
    singular: "بطولة",
    dual: "بطولتان",
    plural: "بطولات",
    accusativeSingular: "بطولةً",
    genitiveSingular: "بطولة",
  },
  team: {
    zero: "لا توجد فرق",
    one: "فريق واحد",
    singular: "فريق",
    dual: "فريقان",
    plural: "فرق",
    accusativeSingular: "فريقًا",
    genitiveSingular: "فريق",
  },
  match: {
    zero: "لا توجد مباريات",
    one: "مباراة واحدة",
    singular: "مباراة",
    dual: "مباراتان",
    plural: "مباريات",
    accusativeSingular: "مباراةً",
    genitiveSingular: "مباراة",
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
  safeRole: {
    zero: "لا توجد أدوار آمنة",
    one: "دور آمن واحد",
    singular: "دور آمن",
    dual: "دوران آمنان",
    plural: "أدوار آمنة",
    accusativeSingular: "دورًا آمنًا",
    genitiveSingular: "دور آمن",
  },
  injury: {
    zero: "لا توجد إصابات",
    one: "إصابة واحدة",
    singular: "إصابة",
    dual: "إصابتان",
    plural: "إصابات",
    accusativeSingular: "إصابةً",
    genitiveSingular: "إصابة",
  },
  item: {
    zero: "لا توجد أصناف",
    one: "صنف واحد",
    singular: "صنف",
    dual: "صنفان",
    plural: "أصناف",
    accusativeSingular: "صنفًا",
    genitiveSingular: "صنف",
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
  point: {
    zero: "٠ نقاط",
    one: "نقطة واحدة",
    singular: "نقطة",
    dual: "نقطتان",
    plural: "نقاط",
    accusativeSingular: "نقطةً",
    genitiveSingular: "نقطة",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type PeCountKey = keyof typeof PE_ARABIC_COUNT_FORMS;

export function formatPeCount(
  n: number,
  key: PeCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, PE_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatPeNumber(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatPePercent(value: number, numeralMode: NumeralMode): string {
  const safe = Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
  return `${formatPeNumber(safe, numeralMode)}%`;
}

export function formatPeText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function formatPeDateAr(
  value: string | Date | null | undefined,
  numeralMode: NumeralMode,
): string {
  if (!value) return "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return formatPeNumber(value, numeralMode);
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return formatPeNumber(date.toISOString().slice(0, 10), numeralMode);
}

/**
 * Defense-in-depth UI sanitizer ensuring ZERO medical diagnosis leakage
 * can ever render inside PE exemption banners or safe-role cards (`LOG-09, 11`).
 */
export function sanitizePeNonDiagnosticText(
  text: string | null | undefined,
  fallback = "يوجد قيد سلامة بدنية معتمد — يُرجى إشراك الطالب في دور تشاركي آمن دون عرض أي تفاصيل صحية.",
): string {
  if (!text || !text.trim()) return fallback;
  if (containsMedicalDiagnosisLeak(text)) return fallback;
  return text.trim();
}

export function sanitizePeExemptionPayload(
  payload: PeMedicalExemptionBlockPayload,
): PeMedicalExemptionBlockPayload {
  return buildNonDiagnosticPeExemptionGuidance({
    studentAliasId: payload.studentAliasId,
    studentAliasCode: payload.studentAliasCode,
    peExemptionLevel: payload.peExemptionLevel,
    badgeLabelAr: payload.badgeLabelAr,
    safeActionGuidanceAr: payload.safeActionGuidanceAr,
  });
}

/**
 * Extracts a structured `PE_MEDICAL_EXEMPTION_BLOCKED` (409) payload from a tRPC error,
 * falling back to safe non-diagnostic allowlisted guidance if only a message string exists.
 */
export function extractPeExemptionBlockFromError(
  error: unknown,
  context: { studentAliasId: number; studentAliasCode: string },
): PeMedicalExemptionBlockPayload | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as {
    message?: unknown;
    data?: { code?: unknown; httpStatus?: unknown; peExemptionBlock?: unknown; cause?: unknown };
    shape?: { message?: unknown; data?: { code?: unknown; httpStatus?: unknown; peExemptionBlock?: unknown } };
  };

  const msg =
    typeof candidate.message === "string"
      ? candidate.message
      : typeof candidate.shape?.message === "string"
        ? candidate.shape.message
        : "";

  const isConflict =
    candidate.data?.code === "CONFLICT" ||
    candidate.shape?.data?.code === "CONFLICT" ||
    candidate.data?.httpStatus === 409 ||
    candidate.shape?.data?.httpStatus === 409;

  const hasExemptionCode =
    msg.includes(PE_MEDICAL_EXEMPTION_BLOCKED_CODE) ||
    msg.includes("إعفاء طبي") ||
    Boolean(candidate.data?.peExemptionBlock) ||
    Boolean(candidate.shape?.data?.peExemptionBlock);

  if (!isConflict && !hasExemptionCode) return null;
  if (!hasExemptionCode) return null;

  // Try parsing JSON payload if server serialized structured guidance
  const rawStructured =
    (candidate.data?.peExemptionBlock as Partial<PeMedicalExemptionBlockPayload> | undefined) ??
    (candidate.shape?.data?.peExemptionBlock as Partial<PeMedicalExemptionBlockPayload> | undefined);

  if (rawStructured && typeof rawStructured === "object") {
    return buildNonDiagnosticPeExemptionGuidance({
      studentAliasId: rawStructured.studentAliasId ?? context.studentAliasId,
      studentAliasCode: rawStructured.studentAliasCode ?? context.studentAliasCode,
      peExemptionLevel:
        rawStructured.peExemptionLevel === "modified" ? "modified" : "full_exemption",
      badgeLabelAr: rawStructured.badgeLabelAr,
      safeActionGuidanceAr: rawStructured.safeActionGuidanceAr,
    });
  }

  return buildNonDiagnosticPeExemptionGuidance({
    studentAliasId: context.studentAliasId,
    studentAliasCode: context.studentAliasCode,
    peExemptionLevel: msg.includes("تعديل نشاط") ? "modified" : "full_exemption",
    safeActionGuidanceAr: containsMedicalDiagnosisLeak(msg) ? undefined : msg.replace(`${PE_MEDICAL_EXEMPTION_BLOCKED_CODE}:`, "").trim() || undefined,
  });
}

export function extractPeScheduleConflictMessage(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as {
    message?: unknown;
    data?: { code?: unknown; httpStatus?: unknown };
    shape?: { message?: unknown; data?: { code?: unknown; httpStatus?: unknown } };
  };
  const msg =
    typeof candidate.message === "string"
      ? candidate.message
      : typeof candidate.shape?.message === "string"
        ? candidate.shape.message
        : "";
  const isConflict =
    candidate.data?.code === "CONFLICT" ||
    candidate.shape?.data?.code === "CONFLICT" ||
    candidate.data?.httpStatus === 409 ||
    candidate.shape?.data?.httpStatus === 409;

  if (!isConflict && !msg.includes(PE_COURT_DOUBLE_BOOKED_CODE) && !msg.includes(PE_REFEREE_DOUBLE_BOOKED_CODE)) {
    return null;
  }
  if (msg.includes(PE_COURT_DOUBLE_BOOKED_CODE)) {
    return "تعارض حجز ملعب (409): الملعب محجوز بالفعل في نفس التاريخ والحصة — اختر ملعبًا أو حصة أخرى.";
  }
  if (msg.includes(PE_REFEREE_DOUBLE_BOOKED_CODE)) {
    return "تعارض جدول حكم (409): الحكم مكلّف بمباراة أخرى في نفس التاريخ والحصة — اختر حكمًا أو وقتًا بديلًا.";
  }
  return msg || "تعارض في جدولة المباراة (409) — تحقق من الملعب والحكم والتوقيت.";
}

export function isPeBmiForbiddenError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    message?: unknown;
    data?: { code?: unknown; httpStatus?: unknown };
    shape?: { message?: unknown; data?: { code?: unknown; httpStatus?: unknown } };
  };
  const msg =
    typeof candidate.message === "string"
      ? candidate.message
      : typeof candidate.shape?.message === "string"
        ? candidate.shape.message
        : "";
  return (
    candidate.data?.code === "FORBIDDEN" ||
    candidate.shape?.data?.code === "FORBIDDEN" ||
    candidate.data?.httpStatus === 403 ||
    candidate.shape?.data?.httpStatus === 403 ||
    msg.includes(PE_BMI_LEADERBOARD_FORBIDDEN_CODE)
  );
}

/**
 * Ensures any fitness records passed to a class leaderboard/ranking table
 * strictly exclude BMI / private health metrics (`LOG-10`).
 */
export function filterLeaderboardSafeFitnessMetrics<T extends { metricKey: string }>(
  items: readonly T[],
): T[] {
  return items.filter((item) => !isBmiOrPrivateFitnessMetric(item.metricKey));
}

export const PE_FITNESS_EXCLUSION_LABELS_AR: Readonly<Record<PeFitnessExclusionReason, string>> = {
  none: "مشمول في التقييم",
  excluded_medical_exemption: "مستبعد تلقائيًا — إعفاء طبي (لا يُحسب صفرًا)",
  excluded_absent_pre: "مستبعد — غائب في القياس القبلي",
};

export const PE_TOURNAMENT_STATUS_TONES: Readonly<Record<PeTournamentStatus, string>> = {
  draft: "border-slate-200 bg-slate-100 text-slate-700",
  registration_open: "border-sky-200 bg-sky-50 text-sky-900",
  in_progress: "border-emerald-200 bg-emerald-50 text-emerald-900",
  completed: "border-[#C8A24B]/50 bg-amber-50 text-amber-950",
  archived: "border-slate-200 bg-slate-50 text-slate-600",
};

export const PE_MATCH_STATUS_TONES: Readonly<Record<PeMatchStatus, string>> = {
  scheduled: "border-sky-200 bg-sky-50 text-sky-900",
  completed: "border-emerald-200 bg-emerald-50 text-emerald-900",
  forfeited: "border-amber-200 bg-amber-50 text-amber-950",
  postponed_weather: "border-orange-200 bg-orange-50 text-orange-950",
  cancelled: "border-rose-200 bg-rose-50 text-rose-900",
};

export const PE_INJURY_SEVERITY_TONES: Readonly<Record<PeFieldInjurySeverity, string>> = {
  mild: "border-emerald-200 bg-emerald-50 text-emerald-900",
  moderate: "border-amber-300 bg-amber-50 text-amber-950",
  urgent_emergency: "border-rose-300 bg-rose-50 text-rose-950",
};

export const PE_EQUIPMENT_STATUS_TONES: Readonly<Record<PeEquipmentStatus, string>> = {
  good: "border-emerald-200 bg-emerald-50 text-emerald-900",
  damaged: "border-amber-300 bg-amber-50 text-amber-950",
  lost: "border-rose-300 bg-rose-50 text-rose-950",
  replaced: "border-sky-200 bg-sky-50 text-sky-900",
};

export const PE_DEFAULT_SAFE_ROLES = PE_SAFE_PARTICIPATORY_ROLES;

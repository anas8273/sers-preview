/**
 * SERS v8.2-S12 — Saudi Arabic Formatters, Numeral Toggle (`١٢٣ ⇄ 123`),
 * Error Classifiers (409 Subject/Kinship/Duplicate, 403 Admin, 400 PDPL Medical Leak),
 * Public Seat URL Builder & Base64 PDF Download Helper.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  CLASSROOM_SEATING_LAYOUT_LABELS_AR,
  CLASSROOM_SEATING_LAYOUT_MODES,
  EXAM_ADMIN_FORBIDDEN_CODE,
  EXAM_FORMS_PACK_23,
  EXAM_FORM_CATEGORIES,
  EXAM_FORM_CATEGORY_LABELS_AR,
  EXAM_KINSHIP_RELATIONS,
  EXAM_KINSHIP_RELATION_LABELS_AR,
  EXAM_PROCTOR_ROLES,
  EXAM_PROCTOR_ROLE_LABELS_AR,
  EXAM_PUBLIC_SEAT_RATE_LIMIT_CODE,
  EXAM_SESSION_STATUSES,
  EXAM_SESSION_STATUS_LABELS_AR,
  PROCTOR_DOUBLE_BOOKED_CODE,
  PROCTOR_KINSHIP_CONFLICT_2026_CODE,
  PROCTOR_SUBJECT_CONFLICT_CODE,
  SEATING_MEDICAL_LEAK_BLOCKED_CODE,
  YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE,
  YEAR_ROLLOVER_CONFIRM_MISMATCH_CODE,
  YEAR_ROLLOVER_CONFIRM_PHRASE,
  YEAR_ROLLOVER_DUPLICATE_CODE,
  type ExamFormCategory,
} from "@shared/exam-proctor-contracts";

export {
  CLASSROOM_SEATING_LAYOUT_LABELS_AR,
  CLASSROOM_SEATING_LAYOUT_MODES,
  EXAM_FORMS_PACK_23,
  EXAM_FORM_CATEGORIES,
  EXAM_FORM_CATEGORY_LABELS_AR,
  EXAM_KINSHIP_RELATIONS,
  EXAM_KINSHIP_RELATION_LABELS_AR,
  EXAM_PROCTOR_ROLES,
  EXAM_PROCTOR_ROLE_LABELS_AR,
  EXAM_SESSION_STATUSES,
  EXAM_SESSION_STATUS_LABELS_AR,
  YEAR_ROLLOVER_CONFIRM_PHRASE,
};

export const EXAM_S12_ARABIC_COUNT_FORMS = {
  session: {
    zero: "لا توجد دورات اختبارات",
    one: "دورة واحدة",
    singular: "دورة",
    dual: "دورتان",
    plural: "دورات",
    accusativeSingular: "دورةً",
    genitiveSingular: "دورة",
  },
  committee: {
    zero: "لا توجد لجان",
    one: "لجنة واحدة",
    singular: "لجنة",
    dual: "لجنتان",
    plural: "لجان",
    accusativeSingular: "لجنةً",
    genitiveSingular: "لجنة",
  },
  seat: {
    zero: "لا توجد مقاعد",
    one: "مقعد واحد",
    singular: "مقعد",
    dual: "مقعدان",
    plural: "مقاعد",
    accusativeSingular: "مقعدًا",
    genitiveSingular: "مقعد",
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
  proctor: {
    zero: "لا يوجد ملاحظون",
    one: "ملاحظ واحد",
    singular: "ملاحظ",
    dual: "ملاحظان",
    plural: "ملاحظين",
    accusativeSingular: "ملاحظًا",
    genitiveSingular: "ملاحظ",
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
  kinship: {
    zero: "لا توجد إقرارات قرابة",
    one: "إقرار قرابة واحد",
    singular: "إقرار قرابة",
    dual: "إقرارا قرابة",
    plural: "إقرارات قرابة",
    accusativeSingular: "إقرار قرابة",
    genitiveSingular: "إقرار قرابة",
  },
  pair: {
    zero: "لا توجد أزواج فصل",
    one: "زوج فصل واحد",
    singular: "زوج فصل",
    dual: "زوجا فصل",
    plural: "أزواج فصل",
    accusativeSingular: "زوج فصل",
    genitiveSingular: "زوج فصل",
  },
  row: {
    zero: "٠ صفوف",
    one: "صف واحد",
    singular: "صف",
    dual: "صفان",
    plural: "صفوف",
    accusativeSingular: "صفًا",
    genitiveSingular: "صف",
  },
  column: {
    zero: "٠ أعمدة",
    one: "عمود واحد",
    singular: "عمود",
    dual: "عمودان",
    plural: "أعمدة",
    accusativeSingular: "عمودًا",
    genitiveSingular: "عمود",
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
  rollover: {
    zero: "لا توجد عمليات ترحيل سابقة",
    one: "عملية ترحيل واحدة",
    singular: "عملية ترحيل",
    dual: "عمليتا ترحيل",
    plural: "عمليات ترحيل",
    accusativeSingular: "عملية ترحيل",
    genitiveSingular: "عملية ترحيل",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type ExamS12CountKey = keyof typeof EXAM_S12_ARABIC_COUNT_FORMS;

export function formatExamCount(
  n: number,
  key: ExamS12CountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, EXAM_S12_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatExamNumber(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatExamText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function formatFloorLabelAr(floorNumber: number, numeralMode: NumeralMode): string {
  if (floorNumber <= 0) return "الدور الأرضي";
  if (floorNumber === 1) return "الدور الأول";
  if (floorNumber === 2) return "الدور الثاني";
  if (floorNumber === 3) return "الدور الثالث";
  return `الدور ${formatExamNumber(floorNumber, numeralMode)}`;
}

export const EXAM_FORM_CATEGORY_BADGES: Readonly<Record<ExamFormCategory, string>> =
  Object.freeze({
    preparation: "border-emerald-300 bg-emerald-50 text-emerald-900",
    daily_ops: "border-sky-300 bg-sky-50 text-sky-900",
    control_grading: "border-amber-300 bg-amber-50 text-amber-950",
    governance_2026: "border-rose-300 bg-rose-50 text-rose-900",
  });

export type ExamS12ErrorKind =
  | "subject_conflict_409"
  | "kinship_conflict_2026_409"
  | "double_booked_409"
  | "rollover_duplicate_409"
  | "rollover_phrase_mismatch_400"
  | "medical_leak_400"
  | "admin_forbidden_403"
  | "rate_limit_429"
  | "generic";

export interface ExtractedExamS12Error {
  readonly kind: ExamS12ErrorKind;
  readonly httpStatus: number | null;
  readonly messageAr: string;
  readonly titleAr: string;
}

export function extractExamS12Error(err: unknown): ExtractedExamS12Error {
  const e = err as {
    message?: string;
    data?: { code?: string; httpStatus?: number };
  } | null;
  const rawMessage = typeof e?.message === "string" ? e.message : "";
  const trpcCode = typeof e?.data?.code === "string" ? e.data.code : "";
  const httpStatus = typeof e?.data?.httpStatus === "number" ? e.data.httpStatus : null;

  if (rawMessage.includes(PROCTOR_SUBJECT_CONFLICT_CODE)) {
    return {
      kind: "subject_conflict_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — قفل منع ملاحظة معلم المادة",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(PROCTOR_KINSHIP_CONFLICT_2026_CODE)) {
    return {
      kind: "kinship_conflict_2026_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — قفل منع صلة القرابة (ضوابط 2026)",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(PROCTOR_DOUBLE_BOOKED_CODE)) {
    return {
      kind: "double_booked_409",
      httpStatus: 409,
      titleAr: "رفض نظامي (409) — تعارض توقيت الملاحظ",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(YEAR_ROLLOVER_DUPLICATE_CODE)) {
    return {
      kind: "rollover_duplicate_409",
      httpStatus: 409,
      titleAr: "تم ترحيل هذا العام الدراسي مسبقًا (409)",
      messageAr: rawMessage,
    };
  }
  if (rawMessage.includes(YEAR_ROLLOVER_CONFIRM_MISMATCH_CODE)) {
    return {
      kind: "rollover_phrase_mismatch_400",
      httpStatus: 400,
      titleAr: "عبارة التأكيد غير مطابقة",
      messageAr: `يرجى كتابة العبارة المطابقة حرفيًا: ${YEAR_ROLLOVER_CONFIRM_PHRASE}`,
    };
  }
  if (
    rawMessage.includes(SEATING_MEDICAL_LEAK_BLOCKED_CODE) ||
    rawMessage.includes("MEDICAL_DIAGNOSIS")
  ) {
    return {
      kind: "medical_leak_400",
      httpStatus: 400,
      titleAr: "حماية الخصوصية (PDPL) — يُمنع إدراج التشخيصات الطبية",
      messageAr:
        rawMessage ||
        "يُمنع إدراج أي تشخيص طبي أو اسم دواء في مخطط مقاعد الفصل؛ اقتصر على الإشارة التشغيلية (مثال: الصف الأمامي).",
    };
  }
  if (
    rawMessage.includes(EXAM_ADMIN_FORBIDDEN_CODE) ||
    rawMessage.includes(YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE) ||
    trpcCode === "FORBIDDEN" ||
    httpStatus === 403
  ) {
    return {
      kind: "admin_forbidden_403",
      httpStatus: 403,
      titleAr: "صلاحية محصورة بلجنة الاختبارات وإدارة المدرسة (403)",
      messageAr:
        rawMessage ||
        "هذا الإجراء متاح حصريًا لمدير المدرسة أو الوكيل أو عضو لجنة الكنترول المعتمد.",
    };
  }
  if (
    rawMessage.includes(EXAM_PUBLIC_SEAT_RATE_LIMIT_CODE) ||
    trpcCode === "TOO_MANY_REQUESTS" ||
    httpStatus === 429
  ) {
    return {
      kind: "rate_limit_429",
      httpStatus: 429,
      titleAr: "تجاوز حد الاستعلام المؤقت (429)",
      messageAr: "تم إرسال عدة استعلامات متتالية؛ يُرجى الانتظار قليلًا ثم إعادة المحاولة.",
    };
  }
  return {
    kind: "generic",
    httpStatus,
    titleAr: "تعذر إكمال العملية",
    messageAr: rawMessage || "حدث خطأ غير متوقع؛ يُرجى التحقق من البيانات والمحاولة مجددًا.",
  };
}

export function buildPublicExamSeatUrl(token: string, origin?: string): string {
  const cleanToken = token.trim();
  const baseOrigin =
    origin?.trim() ||
    (typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://sers.edu.sa");
  return `${baseOrigin.replace(/\/+$/, "")}/p/exam-seat/${encodeURIComponent(cleanToken)}`;
}

export function triggerExamProctorBase64Download(
  base64: string,
  fileName: string,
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
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

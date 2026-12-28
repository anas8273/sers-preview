/**
 * SERS v8.1-S10a — Launch Operations Arabic Formatters, Plural Helpers (`shared/arabic-plural.ts`),
 * Numeral Mode (`١٢٣ ⇄ 123`), Public URLs, Base64 PDF Download, & Error Classifiers.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE,
  LEGACY_PDF_READINESS_TIER_LABELS_AR,
  PAPERLESS_ALREADY_SIGNED_CODE,
  PAPERLESS_DIAGNOSIS_LEAK_CODE,
  PAPERLESS_PACKET_UNAVAILABLE_CODE,
  PARENT_ABSENCE_EXCUSE_STATUS_LABELS_AR,
  PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR,
  type ClassroomVisitAppealStatus,
  type LegacyPdfAuditSeverity,
  type LegacyPdfReadinessTier,
  type ParentAbsenceExcuseStatus,
  type ParentDisclosurePacketStatus,
} from "@shared/launch-ops-contracts";

export const LAUNCH_OPS_COUNT_FORMS = {
  packet: {
    zero: "لا توجد حزم توقيع",
    one: "حزمة واحدة",
    singular: "حزمة",
    dual: "حزمتان",
    plural: "حزم",
    accusativeSingular: "حزمةً",
    genitiveSingular: "حزمة",
  },
  tool: {
    zero: "لا توجد أدوات",
    one: "أداة واحدة",
    singular: "أداة",
    dual: "أداتان",
    plural: "أدوات",
    accusativeSingular: "أداةً",
    genitiveSingular: "أداة",
  },
  excuse: {
    zero: "لا توجد أعذار غياب",
    one: "عذر واحد",
    singular: "عذر",
    dual: "عذران",
    plural: "أعذار",
    accusativeSingular: "عذرًا",
    genitiveSingular: "عذر",
  },
  booklet: {
    zero: "لا توجد كتيبات",
    one: "كتيب واحد",
    singular: "كتيب",
    dual: "كتيبان",
    plural: "كتيبات",
    accusativeSingular: "كتيبًا",
    genitiveSingular: "كتيب",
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
  domain: {
    zero: "لا توجد مجالات",
    one: "مجال واحد",
    singular: "مجال",
    dual: "مجالان",
    plural: "مجالات",
    accusativeSingular: "مجالًا",
    genitiveSingular: "مجال",
  },
  issue: {
    zero: "لا توجد ملاحظات",
    one: "ملاحظة واحدة",
    singular: "ملاحظة",
    dual: "ملاحظتان",
    plural: "ملاحظات",
    accusativeSingular: "ملاحظةً",
    genitiveSingular: "ملاحظة",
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
  visit: {
    zero: "لا توجد زيارات صفية",
    one: "زيارة صفية واحدة",
    singular: "زيارة صفية",
    dual: "زيارتان صفيتان",
    plural: "زيارات صفية",
    accusativeSingular: "زيارةً صفيةً",
    genitiveSingular: "زيارة صفية",
  },
  role: {
    zero: "لا توجد أدوار",
    one: "دور واحد",
    singular: "دور",
    dual: "دوران",
    plural: "أدوار",
    accusativeSingular: "دورًا",
    genitiveSingular: "دور",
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
} as const satisfies Record<string, ArabicCountForms>;

export type LaunchOpsCountKey = keyof typeof LAUNCH_OPS_COUNT_FORMS;

export function formatLaunchOpsCount(
  count: number,
  key: LaunchOpsCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(count, LAUNCH_OPS_COUNT_FORMS[key], numeralMode);
}

export function formatLaunchOpsNumber(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(value, numeralMode, { smartPreserve: false });
}

export function formatLaunchOpsText(
  text: string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function buildLaunchOpsPublicUrl(relativePath: string): string {
  const normalized = relativePath.startsWith("/") ? relativePath : `/${relativePath}`;
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}${normalized}`;
  }
  return `https://sers.sa${normalized}`;
}

export function buildSmartDocUpgradePath(docCode: string): string {
  return `/forms/${encodeURIComponent(docCode.trim().toLowerCase())}`;
}

export function triggerLaunchOpsBase64Download(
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
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("تعذّر قراءة الملف المحدد."));
    reader.readAsDataURL(file);
  });
}

export function extractLaunchOpsErrorInfo(err: unknown): {
  code: string;
  messageAr: string;
  isAlreadySigned: boolean;
  isDiagnosisLeak: boolean;
  isPacketUnavailable: boolean;
  isDuplicateAppeal: boolean;
} {
  const obj = err as {
    message?: string;
    data?: { code?: string; httpStatus?: number };
  } | null;
  const raw = obj?.message ?? (err instanceof Error ? err.message : "");
  const code = obj?.data?.code ?? "";
  const status = obj?.data?.httpStatus;

  const isAlreadySigned =
    raw.includes(PAPERLESS_ALREADY_SIGNED_CODE) ||
    (raw.includes("موقّع") && (code === "CONFLICT" || status === 409));
  const isDiagnosisLeak = raw.includes(PAPERLESS_DIAGNOSIS_LEAK_CODE);
  const isPacketUnavailable = raw.includes(PAPERLESS_PACKET_UNAVAILABLE_CODE);
  const isDuplicateAppeal =
    raw.includes(CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE) ||
    (raw.includes("تظلم") && (code === "CONFLICT" || status === 409));

  let messageAr = raw;
  if (isAlreadySigned) {
    messageAr = "تم توقيع هذه الحزمة مسبقًا ولا يمكن إعادة توقيعها (409 — PACKET_ALREADY_SIGNED).";
  } else if (isDiagnosisLeak) {
    messageAr =
      "تم حجب الإرسال حمايةً للخصوصية (PDPL): يُمنع إدراج تشخيصات طبية صريحة في ملخص ولي الأمر. يرجى استخدام صياغة تربوية عامة فقط.";
  } else if (isPacketUnavailable) {
    messageAr = "رابط الإجراء غير متاح حاليًا أو تم إلغاؤه أو انتهت صلاحيته.";
  } else if (isDuplicateAppeal) {
    messageAr = "يوجد طلب تظلّم مفتوح بالفعل لهذه الزيارة الصفية (409 — VISIT_APPEAL_ALREADY_ACTIVE).";
  } else if (!raw || !/[\u0600-\u06FF]/.test(raw)) {
    messageAr = "تعذّر تنفيذ العملية حاليًا. يُرجى التحقق من البيانات والمحاولة مجددًا.";
  }

  return {
    code,
    messageAr,
    isAlreadySigned,
    isDiagnosisLeak,
    isPacketUnavailable,
    isDuplicateAppeal,
  };
}

export function getPacketStatusBadgeClass(status: ParentDisclosurePacketStatus): string {
  switch (status) {
    case "signed":
      return "border-emerald-300 bg-emerald-50 text-[#0D5C46]";
    case "pending":
      return "border-amber-300 bg-amber-50 text-amber-900";
    case "revoked":
      return "border-rose-300 bg-rose-50 text-rose-800";
    case "expired":
      return "border-slate-300 bg-slate-100 text-slate-700";
  }
}

export function getPacketStatusLabelAr(status: ParentDisclosurePacketStatus): string {
  return PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR[status] ?? status;
}

export function getExcuseStatusBadgeClass(status: ParentAbsenceExcuseStatus): string {
  switch (status) {
    case "approved":
      return "border-emerald-300 bg-emerald-50 text-[#0D5C46]";
    case "rejected":
      return "border-rose-300 bg-rose-50 text-rose-800";
    case "pending":
      return "border-amber-300 bg-amber-50 text-amber-900";
  }
}

export function getExcuseStatusLabelAr(status: ParentAbsenceExcuseStatus): string {
  return PARENT_ABSENCE_EXCUSE_STATUS_LABELS_AR[status] ?? status;
}

export function getPdfReadinessTierBadgeClass(tier: LegacyPdfReadinessTier): string {
  switch (tier) {
    case "ready":
      return "border-emerald-300 bg-emerald-50 text-[#0D5C46]";
    case "minor_fixes":
      return "border-teal-300 bg-teal-50 text-teal-900";
    case "needs_upgrade":
      return "border-amber-300 bg-amber-50 text-amber-900";
    case "critical_pdpl_risk":
      return "border-rose-400 bg-rose-50 text-rose-900";
  }
}

export function getPdfReadinessTierLabelAr(tier: LegacyPdfReadinessTier): string {
  return LEGACY_PDF_READINESS_TIER_LABELS_AR[tier] ?? tier;
}

export function getAuditSeverityBadgeClass(severity: LegacyPdfAuditSeverity): string {
  switch (severity) {
    case "critical":
      return "border-rose-400 bg-rose-100 text-rose-950";
    case "high":
      return "border-orange-300 bg-orange-50 text-orange-950";
    case "medium":
      return "border-amber-300 bg-amber-50 text-amber-950";
    case "low":
      return "border-slate-300 bg-slate-100 text-slate-800";
  }
}

export function getAuditSeverityLabelAr(severity: LegacyPdfAuditSeverity): string {
  switch (severity) {
    case "critical":
      return "حرج (PDPL)";
    case "high":
      return "عالٍ";
    case "medium":
      return "متوسط";
    case "low":
      return "منخفض";
  }
}

export function getAppealStatusBadgeClass(status: ClassroomVisitAppealStatus): string {
  switch (status) {
    case "upheld":
    case "partially_upheld":
      return "border-emerald-300 bg-emerald-50 text-[#0D5C46]";
    case "dismissed":
      return "border-slate-300 bg-slate-100 text-slate-700";
    case "under_review":
      return "border-teal-300 bg-teal-50 text-teal-900";
    case "pending":
      return "border-amber-300 bg-amber-50 text-amber-900";
  }
}

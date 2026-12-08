export const SCOPE_BOUNDARY_IDS = [
  "ADJ-01",
  "ADJ-02",
  "ADJ-03",
  "ADJ-04",
  "ADJ-05",
  "ADJ-06",
  "ADJ-07",
] as const;

export type ScopeBoundaryId = (typeof SCOPE_BOUNDARY_IDS)[number];
export type ScopeBoundaryDecision = "excluded" | "deferred" | "restricted_import_only";

export type ScopeBoundaryDefinition = {
  id: ScopeBoundaryId;
  titleAr: string;
  decision: ScopeBoundaryDecision;
  boundaryRuleAr: string;
  reopenGateAr: string;
  affectedModuleCodes: readonly string[];
  affectedCatalogIds: readonly string[];
};

export const SCOPE_BOUNDARIES: Readonly<Record<ScopeBoundaryId, ScopeBoundaryDefinition>> = {
  "ADJ-01": {
    id: "ADJ-01",
    titleAr: "نظام إدارة التعلم وتسليم واجبات الطلاب (LMS)",
    decision: "excluded",
    boundaryRuleAr:
      "سيرس نظام توثيق وتخطيط تربوي ومهني ولا يوفر تسليم واجبات طلابية أو تقييمات صفية حية للطلبة.",
    reopenGateAr: "يبقى خارج النطاق حتى قرار منتج مستقل بعد المرحلة 9.",
    affectedModuleCodes: ["PLAN-CURR"],
    affectedCatalogIds: ["10-1", "10-2", "10-3", "10-4"],
  },
  "ADJ-02": {
    id: "ADJ-02",
    titleAr: "دفتر الدرجات اليومي البديل عن نظام نور",
    decision: "excluded",
    boundaryRuleAr:
      "تحليل الدرجات والقياس التشخيصي يعتمدان على كشوف مستوردة ومشفرة أو مرمزة فقط ولا يحلان محل رصد نور الرسمي.",
    reopenGateAr: "لا يُفتح إلا بواجهة تكامل معتمدة رسميًا.",
    affectedModuleCodes: ["GRADE-ANALYZE", "DIAG-PAIR"],
    affectedCatalogIds: ["8-1", "8-2", "8-3", "8-4"],
  },
  "ADJ-03": {
    id: "ADJ-03",
    titleAr: "حسابات الطلاب وأولياء الأمور وبوابة الرسائل النصية",
    decision: "excluded",
    boundaryRuleAr:
      "الدعوات والحسابات داخل المدرسة محصورة بمنسوبي المدرسة (owner, admin, reviewer, member) ولا تُنشأ حسابات للطلاب أو أولياء الأمور.",
    reopenGateAr: "خارج النطاق في الإصدار الحالي.",
    affectedModuleCodes: ["ORD-ASSIGN", "BEH-CASE"],
    affectedCatalogIds: [],
  },
  "ADJ-04": {
    id: "ADJ-04",
    titleAr: "محرك بناء جدول الحصص المدرسي الآلي",
    decision: "excluded",
    boundaryRuleAr:
      "سيرس يدير سجل الانتظار والمناوبات اليومية فقط ولا يولد جداول حصص مدرسية آليًا.",
    reopenGateAr: "خارج النطاق في الإصدار الحالي.",
    affectedModuleCodes: ["WAIT-DUTY", "SCH-CAL"],
    affectedCatalogIds: [],
  },
  "ADJ-05": {
    id: "ADJ-05",
    titleAr: "تطبيقات الهواتف الأصلية (iOS/Android Native)",
    decision: "deferred",
    boundaryRuleAr:
      "الأولوية لتجربة الويب المتجاوبة العربية (360/390/1440 بكسل) بدون تطبيقات أصلية منفصلة.",
    reopenGateAr: "مؤجل لما بعد استقرار الويب واختبارات القبول.",
    affectedModuleCodes: [],
    affectedCatalogIds: [],
  },
  "ADJ-06": {
    id: "ADJ-06",
    titleAr: "سوق متعدد البائعين ومحافظ وكوبونات ومدفوعات حية",
    decision: "deferred",
    boundaryRuleAr:
      "المتجر يعمل في وضع العرض/المحاكاة فقط ولا يسمح بمدفوعات حية أو محافظ أو تعدد بائعين.",
    reopenGateAr: "يتطلب قرار المالك الصريح وبوابة امتثال تجاري في المرحلة 9.",
    affectedModuleCodes: [],
    affectedCatalogIds: ["11-1"],
  },
  "ADJ-07": {
    id: "ADJ-07",
    titleAr: "سحب أو تكامل غير مصرح به مع نظام نور أو مدرستي",
    decision: "excluded",
    boundaryRuleAr:
      "البطاقة 12-6 (تصدير تقارير نظام نور) محجوبة بالكامل ولا يُسمح بأي سحب آلي أو طلب بيانات دخول نور/مدرستي.",
    reopenGateAr: "محجوب حتى توفر تكامل رسمي مرخص.",
    affectedModuleCodes: [],
    affectedCatalogIds: ["12-6"],
  },
};

export class ScopeBoundaryError extends Error {
  readonly boundaryId: ScopeBoundaryId;
  constructor(boundaryId: ScopeBoundaryId, message?: string) {
    super(message || `${boundaryId}: ${SCOPE_BOUNDARIES[boundaryId].boundaryRuleAr}`);
    this.name = "ScopeBoundaryError";
    this.boundaryId = boundaryId;
  }
}

const FORBIDDEN_INVITE_TOKENS = new Set([
  "student",
  "students",
  "parent",
  "parents",
  "guardian",
  "guardians",
  "pupil",
  "طالب",
  "طالبة",
  "طلاب",
  "طالبات",
  "ولي أمر",
  "ولي امر",
  "ولي الأمر",
  "ولي الامر",
  "أولياء الأمور",
  "اولياء الامور",
]);

export function isForbiddenInviteRole(roleValue: string): boolean {
  const normalized = roleValue.trim().toLowerCase().replace(/\s+/g, " ");
  return FORBIDDEN_INVITE_TOKENS.has(normalized);
}

export function assertWithinScopeBoundary(
  boundaryId: ScopeBoundaryId,
  conditionViolated: boolean,
  detailMessage?: string,
): void {
  if (conditionViolated) {
    throw new ScopeBoundaryError(
      boundaryId,
      detailMessage
        ? `${boundaryId}: ${detailMessage}`
        : `${boundaryId}: ${SCOPE_BOUNDARIES[boundaryId].boundaryRuleAr}`,
    );
  }
}

export function getScopeGuardsStatus() {
  return {
    excluded: [...SCOPE_BOUNDARY_IDS] as ScopeBoundaryId[],
    deferred: ["ADJ-05", "ADJ-06"] as ScopeBoundaryId[],
    card12_6: "blocked" as const,
    livePaymentsAllowed: false as const,
    boundaries: SCOPE_BOUNDARY_IDS.map(id => SCOPE_BOUNDARIES[id]),
  };
}

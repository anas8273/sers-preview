/**
 * Slice P2 — Performance Evidence Lifecycle, Stable IDs (X002), Historical Locks (A37),
 * Pinned Theme Snapshots (A50), Device-Only Guards (A07), Explicit Scope (X005),
 * AI Context Coupling (A52/A24), and 6 Coexisting Evidence Facts (P2 §3 / A06 / A59).
 */
import {
  evaluateModelPerformanceEstimate,
  MOE_GUIDE_ED2_VERSION,
  OFFICIAL_MOE_ED2_MODELS,
  resolveCanonicalCriterionForModel,
  resolveOfficialModelKeyFromRole,
  TEACHER_PERFORMANCE_MODEL,
  type OfficialPerformanceCriterion,
  type OfficialPerformanceModel,
} from "@shared/teacher-performance-model";
import {
  CANONICAL_EVIDENCE_STATE_META,
  convertHijriToGregorianIso,
  evaluateCriterionDisplayReadiness,
  evaluatePortfolioEvidenceEligibility,
  formatGregorianToHijriRiyadh,
  getEvidenceArtifactFingerprint,
  getRiyadhTodayIso,
  hasPortfolioEvidence,
  isCriterionTitleEchoText,
  isFilenameOnlyText,
  isFutureIntentOrPlanText,
  isFutureIsoDateString,
  isSubstantiveExecutionText,
  isSupportingOrUnappliedEvidence,
  isValidIsoCalendarDate,
  isWithdrawnOrBlockedEvidence,
  parseStrictIsoCalendarDate,
  validateEvidenceDate,
  validateEvidenceForExecution,
  validateEvidenceUrl,
  type CanonicalEvidenceState,
  type EvidenceDateValidationResult,
  type HijriDateConversion,
  type PortfolioEligibilityResult,
  type PortfolioEvidence,
} from "@shared/performance-evidence-coverage";
import { getEvidenceRemoteUrl } from "@/lib/evidence-upload-state";

export {
  convertHijriToGregorianIso,
  evaluatePortfolioEvidenceEligibility,
  formatGregorianToHijriRiyadh,
  getRiyadhTodayIso,
  isValidIsoCalendarDate,
  parseStrictIsoCalendarDate,
  validateEvidenceDate,
  type EvidenceDateValidationResult,
  type HijriDateConversion,
  type PortfolioEligibilityResult,
};

export type EvidenceLifecycleStatus =
  | "upload_pending"
  | "scanning"
  | "blocked"
  | "saved_locally"
  | "saved_to_server"
  | "linked"
  | "waiting_review"
  | "returned"
  | "accepted_internally"
  | "revoked"
  | "archived";

export const LIFECYCLE_STATUS_META: Readonly<
  Record<EvidenceLifecycleStatus, { labelAr: string; tone: "neutral" | "info" | "warn" | "danger" | "success" }>
> = {
  upload_pending: { labelAr: "بانتظار الرفع", tone: "warn" },
  scanning: { labelAr: "قيد الفحص الأمني", tone: "info" },
  blocked: { labelAr: "محجوب / مرفوض", tone: "danger" },
  saved_locally: { labelAr: "محفوظ على هذا الجهاز فقط", tone: "warn" },
  saved_to_server: { labelAr: "محفوظ في الخادم", tone: "info" },
  linked: { labelAr: "مرتبط بالبند", tone: "info" },
  waiting_review: { labelAr: "بانتظار المراجعة", tone: "warn" },
  returned: { labelAr: "أُعيد للتعديل", tone: "danger" },
  accepted_internally: { labelAr: "اعتماد داخلي", tone: "success" },
  revoked: { labelAr: "مسحوب / ملغى", tone: "danger" },
  archived: { labelAr: "مؤرشف", tone: "neutral" },
};

/**
 * 6 distinct, coexisting evidence maturity facts (P2 §3).
 * Multiple facts may be true simultaneously (e.g., supporting_material + documented_execution).
 */
export type EvidenceMaturityFact =
  | "idea"
  | "supporting_material"
  | "documented_execution"
  | "impact_measurement"
  | "ready_for_display"
  | "internal_approval";

export const MATURITY_FACT_META: Readonly<
  Record<EvidenceMaturityFact, { labelAr: string; descriptionAr: string; badgeClass: string }>
> = {
  idea: {
    labelAr: "فكرة",
    descriptionAr: "فكرة مبدئية أو خطة مقترحة قبل إعداد المادة أو تطبيقها.",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-300",
  },
  supporting_material: {
    labelAr: "مادة للتطبيق",
    descriptionAr: "ورقة عمل أو عرض أو خطة غير مطبّقة بعد — مساندة ولا تُحتسب تنفيذًا.",
    badgeClass: "bg-blue-50 text-blue-800 border-blue-200",
  },
  documented_execution: {
    labelAr: "تنفيذ موثّق",
    descriptionAr: "تطبيق فعلي مؤرخ وسياق واضح ومدعوم بمصدر قابل للتحقق.",
    badgeClass: "bg-teal-50 text-teal-800 border-teal-200",
  },
  impact_measurement: {
    labelAr: "قياس أثر",
    descriptionAr: "نتائج قياس قبلي وبعدي قابلة للمقارنة على نفس المهارة والمجموعة.",
    badgeClass: "bg-violet-50 text-violet-800 border-violet-200",
  },
  ready_for_display: {
    labelAr: "جاهز للعرض",
    descriptionAr: "مرتبط بأصل دائم ومنقّح وخالٍ من مؤشرات الجهاز المؤقتة.",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  internal_approval: {
    labelAr: "اعتماد داخلي",
    descriptionAr: "قرار مراجعة داخلي صادر عن مخوّل (لا يعني ضمان درجة 5/5).",
    badgeClass: "bg-amber-50 text-amber-900 border-amber-300",
  },
};

export type PracticePartKey = "resource" | "classroom_use" | "differentiation" | "peer_sharing";

export const PRACTICE_PART_LABELS: Readonly<Record<PracticePartKey, { titleAr: string; gapPromptAr: string }>> = {
  resource: {
    titleAr: "المادة أو المورد المُعدّ",
    gapPromptAr: "لم تُرفق مادة أو خطة مُعدّة لهذا الجزء بعد.",
  },
  classroom_use: {
    titleAr: "التطبيق الصفي المؤرخ",
    gapPromptAr: "ينقص توثيق التطبيق الفعلي بتاريخ محدد وسياق صفي.",
  },
  differentiation: {
    titleAr: "الاستجابة لاختلاف الاحتياجات",
    gapPromptAr: "ينقص ما يوضّح كيفية تكييف النشاط لمستويين أو حاجتين مختلفتين.",
  },
  peer_sharing: {
    titleAr: "المشاركة ونقل الأثر للزملاء",
    gapPromptAr: "ينقص توثيق مشاركة الممارسة أو الملاحظة بعد تطبيق الزملاء لها.",
  },
};

export interface MultiCriterionLink {
  criterionId: string;
  subEvidenceId: string;
  rationale: string;
  role: "execution_proof" | "supporting_material" | "impact_measurement";
  confirmedByUser: boolean;
}

export interface ExtendedEvidenceItem extends PortfolioEvidence {
  id: string;
  subEvidenceId: string;
  type: "text" | "image" | "link" | "file" | "video";
  text: string;
  link: string;
  fileData: string | null;
  fileName: string;
  displayAs: "image" | "qr";
  formData?: Record<string, string>;
  comment?: string;
  priority?: "essential" | "supporting" | "additional";
  keywords?: string[];
  showBarcode?: boolean;
  uploadedUrl?: string;
  /** P2 extended fields (all optional for backwards compatibility) */
  serverAssetId?: number;
  lifecycleStatus?: EvidenceLifecycleStatus;
  maturityFacts?: EvidenceMaturityFact[];
  practiceParts?: PracticePartKey[];
  executionDate?: string | null;
  subject?: string;
  grade?: string;
  eventTitle?: string;
  selfDescriptionOnly?: boolean;
  missingSourceNote?: string;
  hasRedactedDerivative?: boolean;
  originalPreserved?: boolean;
  impactMeasurementRef?: string;
  internalApprovalDecision?: "approved" | "returned" | "pending";
  multiCriterionLinks?: MultiCriterionLink[];
  /** R74-E08: Explicit asset version & reviewer decision binding */
  assetVersion?: number;
  approvedVersion?: number | null;
  reviewerNote?: string | null;
  reviewerName?: string | null;
  verifiedAt?: string | null;
  /** R74-E09: Optional future planned date (planning mode only — never execution date) */
  plannedDate?: string | null;
}

export interface CriterionLike {
  id: string;
  title: string;
  maxScore: number;
  description: string;
  subEvidences: Array<{
    id: string;
    title: string;
    description: string;
    isCustom?: boolean;
    formFields?: Array<{ id: string; label: string; type: string }>;
  }>;
}

export interface CriterionDataLike {
  score: number;
  notes: string;
  evidences: ExtendedEvidenceItem[];
  customSubEvidences?: CriterionLike["subEvidences"];
}

// ---------------------------------------------------------------------------
// 1. X002 — STABLE CRITERION ID MAPPING (NEVER ARRAY INDEX)
// ---------------------------------------------------------------------------

const JOB_TO_OFFICIAL_MODEL_KEY: Readonly<Record<string, keyof typeof OFFICIAL_MOE_ED2_MODELS>> = {
  teacher: "teacher",
  special_ed: "teacher", // A02 & REF01 p.14 footnote: Special Ed uses Model 1 with specialty guidance
  gifted: "teacher",
  activity_leader: "activity_leader",
  health_counselor: "health_counselor",
  kindergarten: "kindergarten",
  lab_technician: "lab_technician",
  counselor: "counselor",
  vice_principal: "vice_principal",
  principal: "principal",
};

export function resolveOfficialModelForJob(jobId: string | null | undefined): OfficialPerformanceModel | null {
  const key = resolveOfficialModelKeyFromRole(jobId);
  return key ? OFFICIAL_MOE_ED2_MODELS[key] : null;
}

/**
 * X002: Resolve official standard criterion strictly by stable `criterion.id` (or `key`),
 * NEVER by array position `criterionIdx`. Custom or unknown IDs return null cleanly.
 */
export function resolveOfficialCriterionById(
  jobId: string | null | undefined,
  criterionId: string | null | undefined,
): OfficialPerformanceCriterion | null {
  return resolveCanonicalCriterionForModel(jobId, criterionId);
}

// ---------------------------------------------------------------------------
// 2. 6 COEXISTING EVIDENCE FACTS & SEPARATE COVERAGE METRICS (A05/A06/A59)
// ---------------------------------------------------------------------------

export function isFutureIsoDate(dateStr: string | null | undefined, now: Date = new Date()): boolean {
  return isFutureIsoDateString(dateStr, now);
}

export function deriveEvidenceMaturityFacts(
  ev: ExtendedEvidenceItem,
  options: { isDuplicateExcluded?: boolean; now?: Date; criterionTitle?: string | null } = {},
): EvidenceMaturityFact[] {
  const facts = new Set<EvidenceMaturityFact>(ev.maturityFacts ?? []);
  const validation = validateEvidenceForExecution(ev, {
    now: options.now,
    criterionTitle: options.criterionTitle,
  });

  if (validation.isWithdrawn || validation.canonicalState === "returned") {
    facts.delete("documented_execution");
    facts.delete("ready_for_display");
    facts.delete("internal_approval");
    facts.delete("impact_measurement");
    return Array.from(facts);
  }

  if (validation.isFutureIntent || validation.canonicalState === "idea") {
    facts.add("idea");
    facts.add("supporting_material");
    facts.delete("documented_execution");
    facts.delete("ready_for_display");
    facts.delete("internal_approval");
    return Array.from(facts);
  }

  // R74-E04 / R74-E07: Excluded duplicate or invalid/lost-source item MUST NEVER carry
  // positive execution, ready-for-display, or internal-approval badges!
  if (!validation.eligibleForExecutionReadiness || options.isDuplicateExcluded) {
    facts.delete("documented_execution");
    facts.delete("ready_for_display");
    facts.delete("internal_approval");
    if (
      validation.canonicalState === "supporting_material" ||
      validation.canonicalState === "self_declaration"
    ) {
      facts.add("supporting_material");
    } else if (!options.isDuplicateExcluded && facts.size === 0) {
      facts.add("idea");
    }
    return Array.from(facts);
  }

  const dateValidation = ev.executionDate
    ? validateEvidenceDate(ev.executionDate, { mode: "execution", now: options.now })
    : null;
  const hasRealDate = Boolean(dateValidation?.valid);
  if (hasRealDate || ev.materialRole === "execution_proof" || ev.type !== "text") {
    facts.add("documented_execution");
  }
  if (!ev.fileData?.startsWith("idb://")) {
    facts.add("ready_for_display");
  }

  if (ev.impactMeasurementRef && ev.impactMeasurementRef.trim().length > 0) {
    facts.add("impact_measurement");
  }

  const versionMatches =
    ev.assetVersion == null ||
    ev.approvedVersion == null ||
    ev.assetVersion === ev.approvedVersion;
  if (
    versionMatches &&
    (ev.internalApprovalDecision === "approved" ||
      ev.lifecycleStatus === "accepted_internally" ||
      ev.verificationStatus === "verified")
  ) {
    facts.add("internal_approval");
  } else {
    facts.delete("internal_approval");
  }

  return Array.from(facts);
}

/**
 * R74-E08: Drops prior approval whenever substantive fields of an approved evidence item are edited,
 * incrementing `assetVersion` so an edited version can NEVER inherit approval from an older version.
 */
export function invalidateApprovalOnSubstantiveEdit(
  prev: ExtendedEvidenceItem,
  updates: Partial<ExtendedEvidenceItem>,
): { evidence: ExtendedEvidenceItem; approvalDropped: boolean } {
  const substantiveKeys: Array<keyof ExtendedEvidenceItem> = [
    "text",
    "link",
    "fileData",
    "fileName",
    "uploadedUrl",
    "executionDate",
    "formData",
  ];
  const hasSubstantiveChange = substantiveKeys.some(key => {
    if (!(key in updates)) return false;
    if (key === "formData") {
      return JSON.stringify(prev.formData ?? {}) !== JSON.stringify(updates.formData ?? {});
    }
    return prev[key] !== updates[key];
  });

  const wasApproved =
    prev.internalApprovalDecision === "approved" ||
    prev.lifecycleStatus === "accepted_internally" ||
    prev.verificationStatus === "verified";

  const merged: ExtendedEvidenceItem = { ...prev, ...updates };

  if (hasSubstantiveChange && wasApproved && updates.internalApprovalDecision !== "approved") {
    const nextVersion = (prev.assetVersion ?? 1) + 1;
    const invalidated: ExtendedEvidenceItem = {
      ...merged,
      assetVersion: nextVersion,
      approvedVersion: null,
      internalApprovalDecision: "pending",
      verificationStatus: undefined,
      lifecycleStatus: "saved_locally",
    };
    invalidated.maturityFacts = deriveEvidenceMaturityFacts(invalidated);
    return { evidence: invalidated, approvalDropped: true };
  }

  if (hasSubstantiveChange) {
    merged.maturityFacts = deriveEvidenceMaturityFacts(merged);
  }

  return { evidence: merged, approvalDropped: false };
}

/**
 * Creates a truthful self-description record when the teacher has no uploaded file yet.
 * Explicitly flags missing independent source so it NEVER silently counts as verified proof.
 */
export function createTruthfulSelfDescriptionEvidence(input: {
  id: string;
  subEvidenceId: string;
  summary: string;
  executionDate?: string | null;
  subject?: string;
  grade?: string;
  practiceParts?: PracticePartKey[];
}): ExtendedEvidenceItem {
  const cleanSummary = input.summary.trim();
  const dateCheck = input.executionDate
    ? validateEvidenceDate(input.executionDate, { mode: "execution" })
    : null;
  const validDate = dateCheck?.valid ? dateCheck.normalizedIso : null;
  return {
    id: input.id,
    subEvidenceId: input.subEvidenceId,
    type: "text",
    text: cleanSummary,
    link: "",
    fileData: null,
    fileName: "",
    displayAs: "image",
    priority: "supporting",
    materialRole: "supporting_material",
    countsAsExecutionProof: false,
    applied: Boolean(validDate),
    executionDate: validDate,
    subject: input.subject?.trim() || undefined,
    grade: input.grade?.trim() || undefined,
    selfDescriptionOnly: true,
    missingSourceNote:
      "وصف ذاتي مسجّل من المعلم دون مرفق مستقل بعد — يُنصح بإرفاق عينة عمل مجهّلة أو سجل ملاحظة أو نتيجة قياس لرفع الجاهزية.",
    lifecycleStatus: "saved_locally",
    maturityFacts: ["supporting_material"],
    practiceParts: input.practiceParts?.length ? input.practiceParts : ["classroom_use"],
    formData: {
      evidence_desc: cleanSummary,
      ...(validDate ? { date: validDate } : {}),
    },
    keywords: [],
    showBarcode: false,
  };
}

/**
 * Promotes a supporting material to a dated execution record AFTER real classroom use,
 * preserving the original material and optionally attaching a redacted derivative.
 */
export function confirmPostUseExecution(
  ev: ExtendedEvidenceItem,
  confirmation: {
    executionDate: string;
    contextNote: string;
    role?: string;
    group?: string;
    redactedDerivativeUrl?: string;
    practiceParts?: PracticePartKey[];
    multiCriterionLinks?: MultiCriterionLink[];
  },
): { ok: true; evidence: ExtendedEvidenceItem } | { ok: false; errorAr: string } {
  const dateStr = confirmation.executionDate.trim();
  const dateValidation = validateEvidenceDate(dateStr, { mode: "execution" });
  if (!dateValidation.valid) {
    return {
      ok: false,
      errorAr:
        dateValidation.reasonCode === "empty_date"
          ? "يلزم إدخال تاريخ التنفيذ الفعلي قبل توثيق التطبيق."
          : dateValidation.reasonAr,
    };
  }
  const normalizedDate = dateValidation.normalizedIso;
  const note = confirmation.contextNote.trim();
  if (!isSubstantiveExecutionText(note)) {
    return { ok: false, errorAr: "أضف وصفًا واضحًا ومفصلًا لما تم تطبيقه فعليًا وسياق المجموعة (لا يكفي رمز أو نص مختصر جدًا)." };
  }
  if (isFutureIntentOrPlanText(note)) {
    return { ok: false, errorAr: "الوصف يعبّر عن خطة مستقبلية؛ لا يمكن ترقيته إلى تنفيذ موثّق قبل التطبيق الفعلي." };
  }
  if (confirmation.redactedDerivativeUrl && confirmation.redactedDerivativeUrl.trim()) {
    const urlCheck = validateEvidenceUrl(confirmation.redactedDerivativeUrl);
    if (!urlCheck.valid) {
      return { ok: false, errorAr: urlCheck.reasonAr };
    }
  }

  // Filter multi-criterion links: only links with explicit confirmation & rationale count
  const validatedLinks = (confirmation.multiCriterionLinks ?? []).map(link => ({
    ...link,
    rationale: link.rationale.trim(),
    confirmedByUser: Boolean(link.confirmedByUser && link.rationale.trim().length > 0),
  }));

  const hasRedacted = Boolean(confirmation.redactedDerivativeUrl || ev.hasRedactedDerivative);
  const existingPriorText =
    ev.text?.trim() && !isFilenameOnlyText(ev.text, ev.fileName) ? ev.text.trim() : "";
  const wasApprovedOrReturned =
    ev.internalApprovalDecision === "approved" ||
    ev.internalApprovalDecision === "returned" ||
    ev.lifecycleStatus === "accepted_internally" ||
    ev.lifecycleStatus === "returned";
  const nextVersion = wasApprovedOrReturned ? (ev.assetVersion ?? 1) + 1 : (ev.assetVersion ?? 1);
  const updated: ExtendedEvidenceItem = {
    ...ev,
    status: "verified_execution",
    materialRole: "execution_proof",
    countsAsExecutionProof: true,
    applied: true,
    selfDescriptionOnly: false,
    missingSourceNote: undefined,
    executionDate: normalizedDate,
    text: [existingPriorText, note].filter(Boolean).join("\n"),
    uploadedUrl: confirmation.redactedDerivativeUrl || ev.uploadedUrl,
    hasRedactedDerivative: hasRedacted,
    ...(hasRedacted ? { artifactOrigin: "redacted_derivative" as const } : {}),
    originalPreserved: true,
    assetVersion: nextVersion,
    ...(wasApprovedOrReturned
      ? {
          approvedVersion: null,
          internalApprovalDecision: "pending" as const,
          verificationStatus: undefined,
          lifecycleStatus: "saved_locally" as const,
        }
      : {}),
    practiceParts: Array.from(new Set([...(ev.practiceParts ?? []), ...(confirmation.practiceParts ?? ["classroom_use"])])),
    multiCriterionLinks: validatedLinks.length > 0 ? validatedLinks : ev.multiCriterionLinks,
    formData: {
      ...(ev.formData ?? {}),
      date: normalizedDate,
      evidence_desc: note,
      ...(confirmation.group ? { group: confirmation.group } : {}),
      ...(confirmation.role ? { role: confirmation.role } : {}),
    },
  };
  updated.maturityFacts = deriveEvidenceMaturityFacts(updated);
  return { ok: true, evidence: updated };
}

export interface SeparateCoverageMetrics {
  totalCriteria: number;
  /** Criteria that have at least one linked item of any kind (supporting or execution) */
  linkedCriteriaCount: number;
  linkedCoveragePercent: number;
  /** Criteria that have at least one verified/substantive execution proof (excludes blank worksheets, unverified external links, bare notes & idb://) */
  executionReadyCriteriaCount: number;
  executionReadyPercent: number;
  /** Criteria that ONLY have supporting material / unapplied worksheets */
  supportingOnlyCriteriaCount: number;
  /** Criteria that have internal reviewer approval (excludes withdrawn/revoked items!) */
  internallyApprovedCriteriaCount: number;
  /** Independent optional self-estimate (NEVER guarantees 5/5) */
  selfEstimate: {
    available: boolean;
    value: number | null;
    rated: number;
    total: number;
    disclaimerAr: string;
  };
  denominatorsLabelAr: string;
}

export function computeSeparateCoverageMetrics(
  criteria: readonly CriterionLike[],
  criteriaData: Record<string, CriterionDataLike>,
  options: { jobId?: string | null; performanceModelVersion?: string | null; now?: Date } = {},
): SeparateCoverageMetrics {
  // R74-E01 / R74-E02 / R74-E04 / R74-E07: Delegate to the single unified explainable
  // eligibility engine so dashboard gapAnalysis, separateCoverageMetrics, and selective export
  // ALWAYS agree on numerator, denominator, approval, and duplicate exclusion.
  const eligibility = evaluatePortfolioEvidenceEligibility(criteria, criteriaData, {
    now: options.now,
  });

  const totalCriteria = eligibility.denominator;
  const linkedCriteriaCount = eligibility.linkedCriteriaCount;
  const executionReadyCriteriaCount = eligibility.executionReadyCriteriaCount;
  const supportingOnlyCriteriaCount = eligibility.supportingOnlyCriteriaCount;
  const internallyApprovedCriteriaCount = eligibility.internallyApprovedCriteriaCount;

  const pct = (n: number) => (totalCriteria > 0 ? Math.round((n / totalCriteria) * 100) : 0);

  // P1.3 / X002: Support ALL 8 official MoE Ed.2 models + Special Ed + Gifted deterministically!
  const officialModelKey = resolveOfficialModelKeyFromRole(options.jobId);
  const matchesEd2 =
    !options.performanceModelVersion ||
    options.performanceModelVersion === MOE_GUIDE_ED2_VERSION ||
    options.performanceModelVersion === TEACHER_PERFORMANCE_MODEL.version;
  const modelEst =
    officialModelKey && matchesEd2
      ? evaluateModelPerformanceEstimate(officialModelKey, criteriaData)
      : null;
  const est = modelEst && modelEst.officialScoringEnabled ? modelEst : null;

  return {
    totalCriteria,
    linkedCriteriaCount,
    linkedCoveragePercent: pct(linkedCriteriaCount),
    executionReadyCriteriaCount,
    executionReadyPercent: pct(executionReadyCriteriaCount),
    supportingOnlyCriteriaCount,
    internallyApprovedCriteriaCount,
    selfEstimate: {
      available: Boolean(est),
      value: est ? est.value : null,
      rated: est ? est.rated : 0,
      total: est ? est.total : totalCriteria,
      disclaimerAr:
        "التقدير الذاتي استرشادي مستقل عن التغطية والاعتماد، ولا يدخل في احتساب التقييم النهائي ولا يضمن 5/5.",
    },
    denominatorsLabelAr: `التنفيذ الموثق: ${executionReadyCriteriaCount}/${totalCriteria} · المواد المساندة فقط: ${supportingOnlyCriteriaCount}/${totalCriteria} · المربوط الكلي: ${linkedCriteriaCount}/${totalCriteria} · المعتمد داخليًا: ${internallyApprovedCriteriaCount}/${totalCriteria}`,
  };
}

// ---------------------------------------------------------------------------
// 3. 4 OBSERVABLE PRACTICE PARTS & UNLINK GAP DETECTION (P2 §2, §7)
// ---------------------------------------------------------------------------

export interface PracticePartStatus {
  part: PracticePartKey;
  titleAr: string;
  satisfied: boolean;
  supportingOnly: boolean;
  evidenceIds: string[];
  gapMessageAr: string | null;
}

export function evaluateCriterionPracticeParts(evidences: readonly ExtendedEvidenceItem[]): PracticePartStatus[] {
  const parts: PracticePartKey[] = ["resource", "classroom_use", "differentiation", "peer_sharing"];
  return parts.map(part => {
    const matched = evidences.filter(ev => {
      if (ev.practiceParts && ev.practiceParts.length > 0) {
        return ev.practiceParts.includes(part);
      }
      // Conservative inference when legacy items lack explicit practiceParts
      if (part === "resource") return isSupportingOrUnappliedEvidence(ev);
      if (part === "classroom_use") return !isSupportingOrUnappliedEvidence(ev) && hasPortfolioEvidence(ev);
      return false;
    });

    const hasExecution = matched.some(ev => !isSupportingOrUnappliedEvidence(ev) && hasPortfolioEvidence(ev));
    const hasSupporting = matched.some(ev => isSupportingOrUnappliedEvidence(ev));
    const satisfied = part === "resource" ? matched.length > 0 : hasExecution;
    const supportingOnly = !satisfied && hasSupporting;

    let gapMessageAr: string | null = null;
    if (!satisfied) {
      gapMessageAr = supportingOnly
        ? `توجد مادة مساندة فقط في «${PRACTICE_PART_LABELS[part].titleAr}» — ${PRACTICE_PART_LABELS[part].gapPromptAr}`
        : PRACTICE_PART_LABELS[part].gapPromptAr;
    }

    return {
      part,
      titleAr: PRACTICE_PART_LABELS[part].titleAr,
      satisfied,
      supportingOnly,
      evidenceIds: matched.map(ev => ev.id),
      gapMessageAr,
    };
  });
}

/**
 * Unlinks ONE evidence association from a criterion while preserving the underlying original asset
 * and returning an exact gap report showing what became undocumented.
 */
export function unlinkEvidenceAssociation(
  evidences: readonly ExtendedEvidenceItem[],
  evidenceId: string,
): {
  remaining: ExtendedEvidenceItem[];
  unlinkedItem: ExtendedEvidenceItem | null;
  preservedOriginalAssetId: number | null;
  updatedParts: PracticePartStatus[];
  newGapMessagesAr: string[];
} {
  const beforeParts = evaluateCriterionPracticeParts(evidences);
  const target = evidences.find(ev => ev.id === evidenceId) ?? null;
  const remaining = evidences.filter(ev => ev.id !== evidenceId);
  const updatedParts = evaluateCriterionPracticeParts(remaining);

  const newGapMessagesAr: string[] = [];
  for (let i = 0; i < updatedParts.length; i++) {
    if (beforeParts[i]!.satisfied && !updatedParts[i]!.satisfied && updatedParts[i]!.gapMessageAr) {
      newGapMessagesAr.push(updatedParts[i]!.gapMessageAr!);
    }
  }
  if (newGapMessagesAr.length === 0 && target && remaining.length === 0) {
    newGapMessagesAr.push("أصبح البند دون شواهد مرتبطة بعد فك هذا الرابط؛ بقي الأصل محفوظًا في مكتبة الشواهد.");
  }

  return {
    remaining,
    unlinkedItem: target,
    preservedOriginalAssetId: target?.serverAssetId ?? null,
    updatedParts,
    newGapMessagesAr,
  };
}

// ---------------------------------------------------------------------------
// 4. APPENDIX D — 11 TEACHER DOMAIN EXAMPLES (INTERNAL COACHING, NOT QUOTAS)
// ---------------------------------------------------------------------------

export interface DomainCoachingExample {
  criterionId: string;
  ordinal: number;
  topicAr: string;
  exampleAr: string;
  reflectionQuestionAr: string;
  differentiationIdeasBySubject?: Readonly<Record<string, string>>;
}

export const TEACHER_DOMAIN_COACHING_EXAMPLES: readonly DomainCoachingExample[] = [
  {
    criterionId: "std-1",
    ordinal: 1,
    topicAr: "الواجبات الوظيفية",
    exampleAr: "سجل متابعة واجب وإجراء لمعالجة تأخر",
    reflectionQuestionAr: "هل توجد متابعة مؤرخة توضح النتيجة؟",
  },
  {
    criterionId: "std-2",
    ordinal: 2,
    topicAr: "المجتمع المهني",
    exampleAr: "محضر لقاء ومورد شاركته المعلمة",
    reflectionQuestionAr: "من جرّب المورد؟ ما الملاحظة بعد التطبيق؟",
  },
  {
    criterionId: "std-3",
    ordinal: 3,
    topicAr: "أولياء الأمور",
    exampleAr: "ملخص تواصل منقح واتفاق دعم",
    reflectionQuestionAr: "هل وُثّقت الاستجابة والمتابعة دون أرقام خاصة؟",
  },
  {
    criterionId: "std-4",
    ordinal: 4,
    topicAr: "تنويع التدريس",
    exampleAr: "تحضير بطريقتين وعينة عمل مجهلة",
    reflectionQuestionAr: "كيف تغيّرت الطريقة لتناسب حاجتين مختلفتين؟",
    differentiationIdeasBySubject: {
      "القراءة — الصف الثالث الابتدائي": "بطاقات سياق قرائي متدرجة + بطاقة خروج قصيرة مع تكييف المفردات لمجموعتين.",
      "الرياضيات — الصف السادس الابتدائي": "تمثيلات الكسور (نماذج حسية + خط الأعداد) مع تمرين متدرج المستويات.",
      "العلوم — المرحلة المتوسطة": "محطات استقصاء عملي مقسمة حسب مستوى الدعم ومهمة تلخيص بصرية.",
    },
  },
  {
    criterionId: "std-5",
    ordinal: 5,
    topicAr: "تحسين النتائج",
    exampleAr: "قياس أولي وتدخل وقياس لاحق",
    reflectionQuestionAr: "هل المهارة والمقياس والمجموعة قابلة للمقارنة؟",
  },
  {
    criterionId: "std-6",
    ordinal: 6,
    topicAr: "خطة التعلم",
    exampleAr: "خطة أولى وسجل تنفيذ وخطة معدّلة",
    reflectionQuestionAr: "ما التعديل الذي نتج عن ملاحظة فعلية؟",
  },
  {
    criterionId: "std-7",
    ordinal: 7,
    topicAr: "تقنيات التعلم",
    exampleAr: "نشاط رقمي وعينة من استجابات فعلية",
    reflectionQuestionAr: "ما الذي مكّنته الأداة في التعلم أو المشاركة؟",
  },
  {
    criterionId: "std-8",
    ordinal: 8,
    topicAr: "البيئة التعليمية",
    exampleAr: "تعديل البيئة وملاحظة مشاركة منظمة",
    reflectionQuestionAr: "ماذا تغيّر في الوصول أو المشاركة؟",
  },
  {
    criterionId: "std-9",
    ordinal: 9,
    topicAr: "الإدارة الصفية",
    exampleAr: "روتين صفي وسجل وقت تعلم أو سلوك",
    reflectionQuestionAr: "كيف تابعتِ استمرار التغير؟",
  },
  {
    criterionId: "std-10",
    ordinal: 10,
    topicAr: "التحليل والتشخيص",
    exampleAr: "تحليل حسب المهارة وخطأ شائع وقرار",
    reflectionQuestionAr: "ما القرار الذي تغيّر نتيجة التشخيص؟",
  },
  {
    criterionId: "std-11",
    ordinal: 11,
    topicAr: "تنوع التقويم",
    exampleAr: "أداة ومعيار وحل قبل التغذية الراجعة وبعدها",
    reflectionQuestionAr: "كيف استفادت المتعلمة من الملاحظة؟",
  },
];

// ---------------------------------------------------------------------------
// 5. A07 — DEVICE-ONLY idb:// GUARD (NEVER EMIT <img src="">)
// ---------------------------------------------------------------------------

export type ExportableImageResolution =
  | { kind: "durable_url"; src: string }
  | { kind: "device_only_blocked"; idbKey: string; labelAr: string }
  | { kind: "missing"; labelAr: string };

export function resolveExportableImageState(ev: Pick<ExtendedEvidenceItem, "type" | "fileData" | "uploadedUrl" | "link" | "fileName">): ExportableImageResolution {
  const remote = getEvidenceRemoteUrl(ev);
  if (remote) {
    return { kind: "durable_url", src: remote };
  }
  const raw = ev.fileData?.trim() ?? "";
  if (/^idb:\/\//i.test(raw)) {
    return {
      kind: "device_only_blocked",
      idbKey: raw.slice(6),
      labelAr: `مسودة على هذا الجهاز فقط (${ev.fileName || "مرفق محلي"}) — يتطلب رفعًا دائمًا إلى الخادم قبل التصدير`,
    };
  }
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(raw)) {
    return { kind: "durable_url", src: raw };
  }
  return { kind: "missing", labelAr: "لم يُرفع المرفق إلى أصل دائم بعد" };
}

export interface DeviceOnlyExportBlocker {
  criterionId: string;
  criterionTitle: string;
  evidenceId: string;
  fileName: string;
  reasonAr: string;
}

export function findDeviceOnlyExportBlockers(
  criteria: readonly CriterionLike[],
  criteriaData: Record<string, CriterionDataLike>,
  selectedCriterionIds?: readonly string[],
): DeviceOnlyExportBlocker[] {
  const allowSet = selectedCriterionIds ? new Set(selectedCriterionIds) : null;
  const blockers: DeviceOnlyExportBlocker[] = [];
  for (const c of criteria) {
    if (allowSet && !allowSet.has(c.id)) continue;
    const evs = criteriaData[c.id]?.evidences ?? [];
    for (const ev of evs) {
      if (ev.type === "image" || ev.type === "file" || ev.type === "video") {
        const res = resolveExportableImageState(ev);
        if (res.kind === "device_only_blocked") {
          blockers.push({
            criterionId: c.id,
            criterionTitle: c.title,
            evidenceId: ev.id,
            fileName: ev.fileName || "مرفق محلي",
            reasonAr: res.labelAr,
          });
        }
      }
    }
  }
  return blockers;
}

const SAFE_LEGACY_DATA_IMAGE_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/i;
const MAX_SINGLE_CLOUD_IMAGE_CHARS = 2_500_000;
const MAX_TOTAL_CLOUD_PAYLOAD_BYTES = 3_800_000;

/**
 * Strict allow-list of fields accepted by `legacyEvidenceItemSchema.strict()` on the server.
 * Local-only fields (such as `_hadFile`) are NEVER forwarded to the server (R74-E06).
 */
const ALLOWED_SERVER_EVIDENCE_KEYS: ReadonlySet<string> = new Set([
  "id",
  "subEvidenceId",
  "type",
  "text",
  "link",
  "fileData",
  "fileName",
  "displayAs",
  "formData",
  "comment",
  "priority",
  "keywords",
  "showBarcode",
  "uploadedUrl",
  "status",
  "lifecycleStatus",
  "materialRole",
  "countsAsExecutionProof",
  "applied",
  "executionDate",
  "plannedDate",
  "maturityFacts",
  "practiceParts",
  "selfDescriptionOnly",
  "missingSourceNote",
  "hasRedactedDerivative",
  "originalPreserved",
  "artifactOrigin",
  "serverAssetId",
  "storageKey",
  "sourceWorkId",
  "criterionTitle",
  "verificationStatus",
  "internalApprovalDecision",
  "assetVersion",
  "approvedVersion",
  "reviewerNote",
  "reviewerName",
  "verifiedAt",
  "subject",
  "grade",
  "eventTitle",
  "impactMeasurementRef",
  "multiCriterionLinks",
]);

export interface CloudSaveSanitizationResult {
  criteriaData: Record<string, CriterionDataLike>;
  resolvedIdbCount: number;
  unresolvedLocalFiles: Array<{
    criterionId: string;
    evidenceId: string;
    fileName: string;
    reasonAr: string;
  }>;
  strippedLocalFieldsCount: number;
}

/**
 * R74-E05 / R74-E06: Prepares `criteriaData` for strict cloud persistence (`portfolio.savePortfolio`):
 * - Strictly strips ALL local-only keys (`_hadFile`, etc.) so `legacyEvidenceItemSchema.strict()` holds.
 * - NEVER sends raw `idb://` device pointers to the server.
 * - Resolves `idb://` references via optional server uploader OR IndexedDB PNG/JPEG data bytes
 *   (within strict size & payload budgets) so clean-device cloud restore brings back ALL images
 *   in their exact positions.
 * - Any `idb://` attachment whose local bytes are missing or non-portable stays explicitly flagged
 *   in `unresolvedLocalFiles` with `fileData: null` (never falsely promoted to a cloud asset).
 */
export async function prepareCriteriaDataForCloudSave(
  criteriaData: Record<string, CriterionDataLike>,
  options: {
    getIdbFile?: (id: string) => Promise<{ data: string; fileName?: string; fileType?: string } | null>;
    uploadFile?: (input: {
      id: string;
      dataUrl: string;
      fileName: string;
      fileType?: string;
    }) => Promise<{ uploadedUrl?: string; storageKey?: string; serverAssetId?: number } | null>;
    maxTotalBytes?: number;
  } = {},
): Promise<CloudSaveSanitizationResult> {
  const maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_CLOUD_PAYLOAD_BYTES;
  const unresolvedLocalFiles: CloudSaveSanitizationResult["unresolvedLocalFiles"] = [];
  let resolvedIdbCount = 0;
  let strippedLocalFieldsCount = 0;
  let runningBytes = 0;

  const sanitized: Record<string, CriterionDataLike> = {};

  for (const [criterionId, cData] of Object.entries(criteriaData)) {
    const cleanEvidences: ExtendedEvidenceItem[] = [];
    for (const rawEv of cData?.evidences ?? []) {
      const cleanEv: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(rawEv as unknown as Record<string, unknown>)) {
        if (!ALLOWED_SERVER_EVIDENCE_KEYS.has(key)) {
          strippedLocalFieldsCount += 1;
          continue;
        }
        if (value !== undefined) {
          cleanEv[key] = value;
        }
      }

      const rawFileData = typeof cleanEv.fileData === "string" ? cleanEv.fileData.trim() : null;
      if (rawFileData && /^idb:\/\//i.test(rawFileData)) {
        const idbKey = rawFileData.slice(6);
        let resolvedData: string | null = null;
        try {
          const stored = options.getIdbFile ? await options.getIdbFile(idbKey) : null;
          if (stored?.data) {
            if (options.uploadFile) {
              const uploaded = await options.uploadFile({
                id: idbKey,
                dataUrl: stored.data,
                fileName: stored.fileName || rawEv.fileName || "attachment",
                fileType: stored.fileType,
              });
              if (uploaded?.uploadedUrl || uploaded?.storageKey || uploaded?.serverAssetId) {
                if (uploaded.uploadedUrl) cleanEv.uploadedUrl = uploaded.uploadedUrl;
                if (uploaded.storageKey) cleanEv.storageKey = uploaded.storageKey;
                if (uploaded.serverAssetId) cleanEv.serverAssetId = uploaded.serverAssetId;
                cleanEv.fileData = uploaded.uploadedUrl ?? null;
                resolvedData = uploaded.uploadedUrl ?? "__uploaded__";
                resolvedIdbCount += 1;
              }
            }
            if (!resolvedData) {
              const candidate = stored.data.trim();
              if (
                SAFE_LEGACY_DATA_IMAGE_RE.test(candidate) &&
                candidate.length <= MAX_SINGLE_CLOUD_IMAGE_CHARS &&
                runningBytes + candidate.length <= maxTotalBytes
              ) {
                cleanEv.fileData = candidate;
                runningBytes += candidate.length;
                resolvedData = candidate;
                resolvedIdbCount += 1;
              } else {
                cleanEv.fileData = null;
                unresolvedLocalFiles.push({
                  criterionId,
                  evidenceId: rawEv.id,
                  fileName: rawEv.fileName || "مرفق محلي",
                  reasonAr:
                    candidate.length > MAX_SINGLE_CLOUD_IMAGE_CHARS || runningBytes + candidate.length > maxTotalBytes
                      ? "تجاوز حجم الصورة حد الحمولة السحابية؛ يلزم رفعها عبر مكتبة الشواهد."
                      : "صيغة المرفق المحلي غير مدعومة في الحفظ المباشر؛ ارفعه عبر مكتبة الشواهد.",
                });
              }
            }
          } else {
            cleanEv.fileData = null;
            unresolvedLocalFiles.push({
              criterionId,
              evidenceId: rawEv.id,
              fileName: rawEv.fileName || "مرفق محلي",
              reasonAr: "تعذر العثور على بيانات المرفق في التخزين المحلي على هذا الجهاز.",
            });
          }
        } catch {
          cleanEv.fileData = null;
          unresolvedLocalFiles.push({
            criterionId,
            evidenceId: rawEv.id,
            fileName: rawEv.fileName || "مرفق محلي",
            reasonAr: "تعذرت قراءة المرفق من التخزين المحلي أثناء الحفظ السحابي.",
          });
        }
      } else if (rawFileData && /^blob:/i.test(rawFileData)) {
        cleanEv.fileData = null;
        unresolvedLocalFiles.push({
          criterionId,
          evidenceId: rawEv.id,
          fileName: rawEv.fileName || "مرفق مؤقت",
          reasonAr: "الرابط المؤقت (blob:) خاص بالجلسة الحالية فقط ولا يُرفع للخادم.",
        });
      } else if (rawFileData) {
        runningBytes += rawFileData.length;
      }

      // Drop empty-string optional URLs or invalid legacy URLs cleanly without breaking strict schema
      if (typeof cleanEv.link === "string" && cleanEv.link.trim() === "") {
        cleanEv.link = "";
      }
      if (typeof cleanEv.uploadedUrl === "string" && cleanEv.uploadedUrl.trim() === "") {
        delete cleanEv.uploadedUrl;
      }

      cleanEvidences.push(cleanEv as unknown as ExtendedEvidenceItem);
    }

    sanitized[criterionId] = {
      score: typeof cData?.score === "number" ? cData.score : 0,
      notes: typeof cData?.notes === "string" ? cData.notes : "",
      evidences: cleanEvidences,
      customSubEvidences: cData?.customSubEvidences ?? [],
    };
  }

  return {
    criteriaData: sanitized,
    resolvedIdbCount,
    unresolvedLocalFiles,
    strippedLocalFieldsCount,
  };
}

// ---------------------------------------------------------------------------
// 6. A37 — FROZEN HISTORICAL MODEL RATINGS LOCK
// ---------------------------------------------------------------------------

export interface HistoricalModelLockState {
  isHistoricalLocked: boolean;
  effectiveVersion: string;
  isMissingVersion: boolean;
  bannerTitleAr: string | null;
  bannerDetailAr: string | null;
}

export function evaluateModelVersionLock(params: {
  jobId: string | null | undefined;
  savedModelVersion: string | null | undefined;
  currentModelVersion: string;
  criteriaData: Record<string, CriterionDataLike>;
}): HistoricalModelLockState {
  const model = resolveOfficialModelForJob(params.jobId);
  if (!model) {
    return {
      isHistoricalLocked: false,
      effectiveVersion: params.savedModelVersion ?? "",
      isMissingVersion: false,
      bannerTitleAr: null,
      bannerDetailAr: null,
    };
  }

  const hasAnyExistingScore = Object.values(params.criteriaData).some(
    d => typeof d?.score === "number" && d.score > 0,
  );
  const saved = (params.savedModelVersion ?? "").trim();

  if (!saved && hasAnyExistingScore) {
    return {
      isHistoricalLocked: true,
      effectiveVersion: "legacy-unversioned",
      isMissingVersion: true,
      bannerTitleAr: "تقديرات تاريخية مؤرشفة (بلا رقم إصدار مسجّل)",
      bannerDetailAr:
        "تم قفل التقديرات السابقة للقراءة فقط لحمايتها من إعادة الوسم التلقائي بالإصدار الثاني. يمكنك إنشاء مسودة جديدة بالإصدار الثاني دون المساس بالسجل التاريخي.",
    };
  }

  if (saved && saved !== params.currentModelVersion && hasAnyExistingScore) {
    return {
      isHistoricalLocked: true,
      effectiveVersion: saved,
      isMissingVersion: false,
      bannerTitleAr: `تقديرات تاريخية مجمدة على الإصدار (${saved})`,
      bannerDetailAr:
        "تبقى الدرجات السابقة مرتبطة بإصدار نموذجها الأصلي للقراءة فقط ولا تُستبدل تلقائيًا بالإصدار الأحدث.",
    };
  }

  return {
    isHistoricalLocked: false,
    effectiveVersion: saved || params.currentModelVersion,
    isMissingVersion: !saved,
    bannerTitleAr: null,
    bannerDetailAr: null,
  };
}

// ---------------------------------------------------------------------------
// 7. A50 — PINNED THEME SNAPSHOT RESOLUTION
// ---------------------------------------------------------------------------

export interface PinnedThemeSnapshot {
  id: string;
  name: string;
  layoutType: string;
  headerBg: string;
  headerText: string;
  accent: string;
  borderColor: string;
  titleBg: string;
  fieldLabelBg: string;
  footerBg: string;
  tableStyle: boolean;
  titleStyle?: string;
  showTopLine?: boolean;
  showBottomBar?: boolean;
  fieldStyle?: string;
  signatureStyle?: string;
  bodyBg?: string;
  sidebarBg?: string;
  headerSeparator?: boolean;
  coverStyle?: string;
  sectionCoverStyle?: string;
  coverAccent2?: string;
  headerVariant?: string;
  coverBackgroundUrl?: string;
  pinnedAt?: string;
}

export interface ThemeResolutionResult<T extends PinnedThemeSnapshot> {
  activeTheme: T;
  source: "pinned_snapshot" | "live_theme" | "fallback_default";
  fetchFailed: boolean;
  themeDeletedUpstream: boolean;
  upgradeAvailable: T | null;
  statusNoticeAr: string | null;
}

export function resolveThemeFromDraft<T extends PinnedThemeSnapshot>(params: {
  savedThemeSnapshot: T | null | undefined;
  savedThemeId: string | null | undefined;
  liveThemes: readonly T[];
  themesFetchFailed: boolean;
  fallbackTheme: T;
}): ThemeResolutionResult<T> {
  const liveMatch = params.savedThemeId
    ? params.liveThemes.find(t => t.id === params.savedThemeId) ?? null
    : null;

  if (params.savedThemeSnapshot) {
    if (params.themesFetchFailed) {
      return {
        activeTheme: params.savedThemeSnapshot,
        source: "pinned_snapshot",
        fetchFailed: true,
        themeDeletedUpstream: false,
        upgradeAvailable: null,
        statusNoticeAr:
          "تعذر جلب قائمة القوالب من الخادم حاليًا؛ يُعرض القالب المثبّت داخل المسودة دون تغيير (القالب لم يُحذف).",
      };
    }

    if (!liveMatch && params.savedThemeId && params.savedThemeId.startsWith("db-")) {
      return {
        activeTheme: params.savedThemeSnapshot,
        source: "pinned_snapshot",
        fetchFailed: false,
        themeDeletedUpstream: true,
        upgradeAvailable: null,
        statusNoticeAr:
          "تم حذف القالب الأصلي من المكتبة، لكن المسودة تحافظ على لقطة التصميم المثبّتة بالكامل.",
      };
    }

    const hasUpstreamDiff = Boolean(
      liveMatch &&
        (liveMatch.accent !== params.savedThemeSnapshot.accent ||
          liveMatch.headerBg !== params.savedThemeSnapshot.headerBg ||
          liveMatch.layoutType !== params.savedThemeSnapshot.layoutType ||
          liveMatch.name !== params.savedThemeSnapshot.name),
    );

    return {
      activeTheme: params.savedThemeSnapshot,
      source: "pinned_snapshot",
      fetchFailed: false,
      themeDeletedUpstream: false,
      upgradeAvailable: hasUpstreamDiff ? liveMatch : null,
      statusNoticeAr: hasUpstreamDiff
        ? "يتوفر تحديث جديد لهذا القالب؛ تبقى المسودة على تصميمها المثبّت حتى توافق على الترقية."
        : null,
    };
  }

  if (liveMatch) {
    return {
      activeTheme: liveMatch,
      source: "live_theme",
      fetchFailed: params.themesFetchFailed,
      themeDeletedUpstream: false,
      upgradeAvailable: null,
      statusNoticeAr: null,
    };
  }

  return {
    activeTheme: params.fallbackTheme,
    source: "fallback_default",
    fetchFailed: params.themesFetchFailed,
    themeDeletedUpstream: !params.themesFetchFailed && Boolean(params.savedThemeId && params.savedThemeId !== params.fallbackTheme.id),
    upgradeAvailable: null,
    statusNoticeAr: params.themesFetchFailed
      ? "تعذر تحميل القوالب من الخادم؛ تم استخدام القالب الافتراضي مؤقتًا."
      : params.savedThemeId && params.savedThemeId !== params.fallbackTheme.id
        ? "لم يعد القالب السابق متاحًا ولا توجد لقطة مثبتة؛ تم استخدام القالب الافتراضي."
        : null,
  };
}

// ---------------------------------------------------------------------------
// 8. X005 — EXPLICIT PERSONAL VS SCHOOL SCOPE (NO BLIND orgs[0])
// ---------------------------------------------------------------------------

export interface WorkspaceOrganizationOption {
  id: number;
  name: string;
  role?: string;
}

export interface WorkspaceScopeContext {
  mode: "personal" | "school";
  organizationId: number | null;
  organizationName: string;
  academicYear: string;
  academicTerm: string;
  assignmentLabel: string;
}

/**
 * X005: Never blindly populate school metadata from `orgs[0]`.
 * Only binds to a school organization when the user explicitly selects `mode === "school"`
 * with a valid membership ID.
 */
export function resolveExplicitWorkspaceScope(params: {
  requestedMode: "personal" | "school";
  requestedOrgId: number | null | undefined;
  organizations: readonly WorkspaceOrganizationOption[];
  academicYear?: string;
  academicTerm?: string;
  assignmentLabel?: string;
}): WorkspaceScopeContext {
  const year = (params.academicYear ?? "").trim();
  const term = (params.academicTerm ?? "").trim();
  const assignment = (params.assignmentLabel ?? "").trim();

  if (params.requestedMode === "school" && typeof params.requestedOrgId === "number") {
    const matched = params.organizations.find(o => o.id === params.requestedOrgId);
    if (matched) {
      return {
        mode: "school",
        organizationId: matched.id,
        organizationName: matched.name,
        academicYear: year,
        academicTerm: term,
        assignmentLabel: assignment,
      };
    }
  }

  return {
    mode: "personal",
    organizationId: null,
    organizationName: "",
    academicYear: year,
    academicTerm: term,
    assignmentLabel: assignment,
  };
}

// ---------------------------------------------------------------------------
// 9. A52 & A24 — COUPLED AI CONTEXT & STALE ASYNC RESPONSE GUARD
// ---------------------------------------------------------------------------

export interface CoupledAiContext {
  jobId: string;
  jobTitle: string;
  criterionId: string;
  criterionName: string;
  subEvidenceId: string | null;
  subEvidenceName: string;
  evidenceId: string | null;
  selectedAssetId: number | null;
  existingContent: string;
  signalDisclosureAr: string;
  selectionFingerprint: string;
}

/**
 * A52 & A24: Always couples AI requests to the ACTUALLY SELECTED subEvidenceId and evidenceId
 * (never `[0]` fallback when another sub-evidence or item is selected!) and discloses whether
 * content or filename-only metadata is being sent.
 */
export function buildCoupledAiContext(params: {
  jobId: string;
  jobTitle: string;
  criterion: CriterionLike | null | undefined;
  selectedSubEvidenceId: string | null | undefined;
  selectedEvidenceId: string | null | undefined;
  evidences: readonly ExtendedEvidenceItem[];
  customSubEvidences?: CriterionLike["subEvidences"];
  scopeKey?: string;
  modelVersion?: string;
}): CoupledAiContext {
  const criterionId = params.criterion?.id ?? "";
  const criterionName = params.criterion?.title ?? "البند العام";
  const allSubs = [...(params.criterion?.subEvidences ?? []), ...(params.customSubEvidences ?? [])];

  // Strictly match selected subEvidenceId — never hijack to index [0] when a specific sub is selected
  const selectedSub = params.selectedSubEvidenceId
    ? allSubs.find(s => s.id === params.selectedSubEvidenceId) ?? null
    : null;

  // Strictly match selected evidenceId, or filter strictly within selectedSub (NEVER unrelated evidence[0]!)
  const selectedEvidence = params.selectedEvidenceId
    ? params.evidences.find(e => e.id === params.selectedEvidenceId) ?? null
    : selectedSub
      ? params.evidences.find(e => e.subEvidenceId === selectedSub.id) ?? null
      : null;

  const formSnippet = selectedEvidence?.formData
    ? Object.entries(selectedEvidence.formData)
        .filter(([, v]) => v && v.trim())
        .map(([k, v]) => `${k}: ${v.trim()}`)
        .join(" | ")
    : "";

  const substantiveBody = [selectedEvidence?.text?.trim(), formSnippet].filter(Boolean).join("\n").trim();
  const hasRealContent = substantiveBody.length > 0;

  const existingContent = hasRealContent
    ? substantiveBody
    : selectedEvidence?.fileName
      ? `اسم الملف فقط (دون نص مستخرج): ${selectedEvidence.fileName}`
      : "";

  const signalDisclosureAr = hasRealContent
    ? `مرتبط بالشاهد المحدد (${selectedEvidence?.id ?? "نص"}) ومحتواه الفعلي.`
    : selectedEvidence?.fileName
      ? "تنبيه إشارة محدودة: يتوفر اسم الملف فقط دون نص مستخرج؛ راجع الاقتراح يدويًا."
      : "لا يوجد مرفق محدد بعد؛ الاقتراح استرشادي عام لهذا البند الفرعي فقط.";

  const selectionFingerprint = [
    params.scopeKey ?? "personal",
    params.jobId,
    params.modelVersion ?? "",
    criterionId,
    selectedSub?.id ?? "none",
    selectedEvidence?.id ?? "none",
    selectedEvidence?.serverAssetId ?? "local",
  ].join("::");

  return {
    jobId: params.jobId,
    jobTitle: params.jobTitle,
    criterionId,
    criterionName,
    subEvidenceId: selectedSub?.id ?? null,
    subEvidenceName: selectedSub?.title ?? "لم يُحدد بند فرعي",
    evidenceId: selectedEvidence?.id ?? null,
    selectedAssetId: selectedEvidence?.serverAssetId ?? null,
    existingContent,
    signalDisclosureAr,
    selectionFingerprint,
  };
}

export function createAsyncSelectionGuard() {
  let latestSeq = 0;
  let activeFingerprint = "";

  return {
    issueToken(fingerprint: string): { seq: number; fingerprint: string } {
      latestSeq += 1;
      activeFingerprint = fingerprint;
      return { seq: latestSeq, fingerprint };
    },
    updateCurrentSelection(fingerprint: string): void {
      activeFingerprint = fingerprint;
    },
    isStillCurrent(token: { seq: number; fingerprint: string }, currentFingerprint?: string): boolean {
      const target = currentFingerprint ?? activeFingerprint;
      return token.seq === latestSeq && token.fingerprint === target;
    },
  };
}

// ---------------------------------------------------------------------------
// 9. A04 & A38 — MULTI-DIMENSIONAL WORKSPACE SCOPE KEY (SCHOOL + YEAR + TERM + ROLE)
// ---------------------------------------------------------------------------

export function buildPerformanceWorkspaceScopeKey(params: {
  mode: "personal" | "school";
  organizationId: number | null;
  jobId: string | null | undefined;
  academicYear?: string | null;
  academicTerm?: string | null;
}): string {
  const orgPart = params.mode === "school" && params.organizationId ? `org:${params.organizationId}` : "personal";
  const jobPart = (params.jobId ?? "none").trim() || "none";
  const yearPart = (params.academicYear ?? "").trim() || "default-year";
  const termPart = (params.academicTerm ?? "").trim() || "default-term";
  return `${orgPart}:${jobPart}:${yearPart}:${termPart}`;
}

// ---------------------------------------------------------------------------
// 10. K01 — UNIFIED INBOX ROWS & STRICT SAVE-STATE VS READINESS-STATE COUNTERS
// ---------------------------------------------------------------------------

export type InboxSaveState = "local_only" | "synced" | "sync_failed" | "unassigned";

export type InboxFilterBucket =
  | "all"
  | "unassigned"
  | "failed"
  | "device_only"
  | "supporting_only"
  | "ready"
  | "withdrawn";

export interface InboxPendingItemLike {
  id: string;
  fileName: string;
  status: string;
  analyzing?: boolean;
  persisted?: boolean;
  serverAssetId?: number | null;
  reason?: string;
  criterionId?: string;
  subEvidenceId?: string;
  isDuplicate?: boolean;
  isInaccessible?: boolean;
}

export interface InboxOutboxEntryLike {
  outboxId: string;
  localId: string;
  fileName: string;
  criterionId: string;
  criterionTitle: string;
  subEvidenceId: string;
  action: string;
  status: "queued" | "syncing" | "failed" | "synced" | "blocked";
  lastError: string | null;
  observedAt: string | null;
  serverAssetId?: number;
}

export interface UnifiedInboxRowModel {
  rowKey: string;
  title: string;
  fileName: string;
  criterionId: string | null;
  criterionTitle: string;
  subEvidenceId: string | null;
  evidenceId: string | null;
  subject: string;
  date: string;
  eventTitle: string;
  lifecycleStatus: EvidenceLifecycleStatus;
  /** Orthogonal save-state dimension (local_only vs synced vs sync_failed vs unassigned) */
  saveState: InboxSaveState;
  /** True whenever this card currently lives only on this device without confirmed server backing */
  isLocalOnly: boolean;
  /** Orthogonal canonical readiness-state dimension (F01 / K01) */
  readinessState: CanonicalEvidenceState;
  /** Primary display bucket for icon/status */
  bucket: Exclude<InboxFilterBucket, "all">;
  maturityLabels: string[];
  nextActionAr: string;
  outboxId?: string;
  lastError?: string | null;
  isDeviceOnly?: boolean;
}

export interface InboxCountersSummary {
  all: number;
  unassigned: number;
  failed: number;
  /** K01 STRICT INVARIANT: ALWAYS equals rows.filter(r => r.isLocalOnly).length */
  device_only: number;
  supporting_only: number;
  ready: number;
  withdrawn: number;
  synced: number;
}

export function computeInboxRowsAndCounters(params: {
  allCriteria: readonly CriterionLike[];
  criteriaData: Record<string, CriterionDataLike>;
  pendingItems: readonly InboxPendingItemLike[];
  outboxEntries: readonly InboxOutboxEntryLike[];
}): { rows: UnifiedInboxRowModel[]; counts: InboxCountersSummary } {
  const criteriaById = new Map(params.allCriteria.map(c => [c.id, c]));
  const failedOrPendingOutboxByLocalId = new Map<string, InboxOutboxEntryLike>();
  for (const entry of params.outboxEntries) {
    if (entry.status === "failed" || entry.status === "queued" || entry.status === "syncing") {
      failedOrPendingOutboxByLocalId.set(entry.localId, entry);
    }
  }

  const rows: UnifiedInboxRowModel[] = [];

  // 1. Unassigned / pending intake items
  for (const p of params.pendingItems) {
    const crit = p.criterionId ? criteriaById.get(p.criterionId) : undefined;
    // K01: `persisted: true` on pendingItems means saved in local IndexedDB (idb://), NOT synced to server!
    // Unless a confirmed serverAssetId exists, any accessible pending intake item lives on this device only.
    const hasConfirmedServerAsset =
      typeof p.serverAssetId === "number" && p.serverAssetId > 0;
    const isLocalOnly = !p.isInaccessible && !hasConfirmedServerAsset;
    rows.push({
      rowKey: `pending:${p.id}`,
      title: p.fileName || "ملف بانتظار التصنيف",
      fileName: p.fileName,
      criterionId: p.criterionId ?? null,
      criterionTitle: crit?.title ?? "غير مصنّف بعد",
      subEvidenceId: p.subEvidenceId ?? null,
      evidenceId: p.id,
      subject: "",
      date: "",
      eventTitle: "",
      lifecycleStatus: p.isInaccessible
        ? "blocked"
        : p.analyzing
          ? "scanning"
          : isLocalOnly
            ? "saved_locally"
            : "upload_pending",
      saveState: p.isInaccessible ? "sync_failed" : isLocalOnly ? "local_only" : "unassigned",
      isLocalOnly,
      isDeviceOnly: isLocalOnly,
      readinessState: "draft",
      bucket: p.isInaccessible ? "failed" : "unassigned",
      maturityLabels: [p.isDuplicate ? "مكرر محتمل" : "بانتظار التأكيد"],
      nextActionAr:
        p.reason ||
        (p.isDuplicate
          ? "اختر إعادة استخدام الأصل السابق أو إضافته كشاهد مستقل."
          : "راجع الوجهة المقترحة ثم اعتمد الربط أو صنّفه يدويًا."),
    });
  }

  // 2. Failed unlink outbox entries (evidence already removed locally, pending server unlink)
  for (const entry of params.outboxEntries) {
    if (entry.status === "failed" && entry.action === "unlink") {
      rows.push({
        rowKey: `outbox:${entry.outboxId}`,
        title: `فك ربط معلق: ${entry.fileName}`,
        fileName: entry.fileName,
        criterionId: entry.criterionId,
        criterionTitle: entry.criterionTitle,
        subEvidenceId: entry.subEvidenceId,
        evidenceId: entry.localId,
        subject: "",
        date: entry.observedAt ?? "",
        eventTitle: "",
        lifecycleStatus: "saved_locally",
        saveState: "sync_failed",
        isLocalOnly: false,
        readinessState: "withdrawn",
        bucket: "failed",
        maturityLabels: ["فشلت المزامنة"],
        nextActionAr: "أعد محاولة مزامنة فك هذا الرابط فقط.",
        outboxId: entry.outboxId,
        lastError: entry.lastError,
      });
    }
  }

  // 3. Assigned evidences across criteria
  for (const c of params.allCriteria) {
    const evs: ExtendedEvidenceItem[] = params.criteriaData[c.id]?.evidences ?? [];
    for (const ev of evs) {
      const outbox = failedOrPendingOutboxByLocalId.get(ev.id);
      const imgState =
        ev.type === "image" || ev.type === "file" || ev.type === "video"
          ? resolveExportableImageState(ev)
          : null;
      const isIdbDeviceOnly = imgState?.kind === "device_only_blocked";
      const validation = validateEvidenceForExecution(ev, { criterionTitle: c.title });
      const facts = deriveEvidenceMaturityFacts(ev);

      const hasServerBacking = Boolean(
        typeof ev.serverAssetId === "number" &&
          ev.serverAssetId > 0 &&
          ev.lifecycleStatus !== "saved_locally" &&
          !isIdbDeviceOnly &&
          outbox?.status !== "failed",
      );

      // K01: ANY card without confirmed server backing (or idb:// or lifecycleStatus==='saved_locally')
      // is strictly counted as local-only — NEVER 0 when a local card exists!
      const isLocalOnly =
        isIdbDeviceOnly ||
        ev.lifecycleStatus === "saved_locally" ||
        ev.lifecycleStatus === "upload_pending" ||
        !hasServerBacking;

      const saveState: InboxSaveState =
        outbox?.status === "failed"
          ? "sync_failed"
          : isLocalOnly
            ? "local_only"
            : "synced";

      let lifecycleStatus: EvidenceLifecycleStatus =
        ev.lifecycleStatus ?? (hasServerBacking ? "saved_to_server" : "saved_locally");
      if (validation.isWithdrawn) {
        lifecycleStatus = "revoked";
      } else if (outbox?.status === "failed" || isIdbDeviceOnly) {
        lifecycleStatus = "saved_locally";
      }

      const isReady =
        validation.eligibleForExecutionReadiness &&
        facts.includes("ready_for_display") &&
        !isIdbDeviceOnly &&
        outbox?.status !== "failed";

      let bucket: UnifiedInboxRowModel["bucket"];
      let nextActionAr: string;

      if (outbox?.status === "failed") {
        bucket = "failed";
        nextActionAr = "أعد محاولة مزامنة هذا الشاهد فقط دون التأثير على بقية الشواهد.";
      } else if (validation.isWithdrawn) {
        bucket = "withdrawn";
        nextActionAr = "تم سحب هذا الشاهد ولا يُحتسب ضمن جاهزية التنفيذ.";
      } else if (isIdbDeviceOnly) {
        bucket = "device_only";
        nextActionAr = "مسودة على هذا الجهاز فقط — ارفع أصلًا دائمًا قبل التصدير أو الفتح من جهاز آخر.";
      } else if (!isReady) {
        bucket = "supporting_only";
        nextActionAr =
          validation.reasonsAr[0] ||
          (ev.selfDescriptionOnly
            ? "وصف ذاتي فقط — أرفق عينة عمل مجهّلة أو سجل ملاحظة لتوثيق التنفيذ."
            : "مادة مساندة غير مطبّقة بعد — وثّق تاريخ وسياق التطبيق الفعلي بعد التنفيذ.");
      } else {
        bucket = "ready";
        nextActionAr = isLocalOnly
          ? "مؤهل للعرض محليًا — يُنصح بالمزامنة مع السحابة لتثبيت الأصل الدائم."
          : "جاهز للعرض والتصدير.";
      }

      const canonicalLabel = CANONICAL_EVIDENCE_STATE_META[validation.canonicalState].labelAr;
      const maturityLabels = Array.from(
        new Set([canonicalLabel, ...facts.map(f => MATURITY_FACT_META[f].labelAr)]),
      );

      rows.push({
        rowKey: `ev:${c.id}:${ev.id}`,
        title: ev.eventTitle || ev.fileName || ev.text.slice(0, 60) || "شاهد بدون عنوان",
        fileName: ev.fileName || "",
        criterionId: c.id,
        criterionTitle: c.title,
        subEvidenceId: ev.subEvidenceId || null,
        evidenceId: ev.id,
        subject: ev.subject || "",
        date: ev.executionDate || ev.formData?.date || "",
        eventTitle: ev.eventTitle || ev.formData?.report_title || "",
        lifecycleStatus,
        saveState,
        isLocalOnly,
        readinessState: validation.canonicalState,
        bucket,
        maturityLabels,
        nextActionAr,
        outboxId: outbox?.status === "failed" ? outbox.outboxId : undefined,
        lastError: outbox?.lastError,
        isDeviceOnly: isLocalOnly,
      });
    }
  }

  // K01: Compute orthogonal counters without double-counting `all`
  const counts: InboxCountersSummary = {
    all: rows.length,
    unassigned: rows.filter(r => r.bucket === "unassigned").length,
    failed: rows.filter(r => r.bucket === "failed").length,
    device_only: rows.filter(r => r.isLocalOnly).length,
    supporting_only: rows.filter(
      r =>
        !r.readinessState.startsWith("verified") &&
        r.readinessState !== "ready_to_submit" &&
        r.readinessState !== "submitted" &&
        r.readinessState !== "accepted" &&
        r.readinessState !== "withdrawn" &&
        r.bucket !== "unassigned" &&
        r.bucket !== "failed",
    ).length,
    ready: rows.filter(r => r.bucket === "ready").length,
    withdrawn: rows.filter(r => r.readinessState === "withdrawn").length,
    synced: rows.filter(r => r.saveState === "synced").length,
  };

  return { rows, counts };
}

export function filterInboxRows(
  rows: readonly UnifiedInboxRowModel[],
  filter: InboxFilterBucket,
): UnifiedInboxRowModel[] {
  switch (filter) {
    case "all":
      return [...rows];
    case "device_only":
      // K01 STRICT MATCH: returns the EXACT set counted by counts.device_only
      return rows.filter(r => r.isLocalOnly);
    case "withdrawn":
      return rows.filter(r => r.readinessState === "withdrawn");
    case "supporting_only":
      return rows.filter(
        r =>
          !r.readinessState.startsWith("verified") &&
          r.readinessState !== "ready_to_submit" &&
          r.readinessState !== "submitted" &&
          r.readinessState !== "accepted" &&
          r.readinessState !== "withdrawn" &&
          r.bucket !== "unassigned" &&
          r.bucket !== "failed",
      );
    case "unassigned":
      return rows.filter(r => r.bucket === "unassigned");
    case "failed":
      return rows.filter(r => r.bucket === "failed");
    case "ready":
      return rows.filter(r => r.bucket === "ready");
    default:
      return [...rows];
  }
}

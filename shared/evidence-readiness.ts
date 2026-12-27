import { validateEvidenceForExecution } from "./performance-evidence-coverage";

export type WorkAssetRole = "execution_proof" | "supporting_material";
export type AssetScanStatus = "clean" | "pending" | "rejected" | "not_applicable";
export type AssetVerificationStatus = "pending_review" | "verified" | "rejected_relevance";

export function normalizeWorkAssetRole(role?: string | null): WorkAssetRole {
  return role === "execution_proof" ? "execution_proof" : "supporting_material";
}

export function isSupportingMaterialAssetMetadata(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object") return false;
  const record = metadata as Record<string, unknown>;
  return (
    record.materialRole === "supporting_material" ||
    record.countsAsExecutionProof === false
  );
}

export function formatWorkAssetRoleAr(role?: string | null): string {
  return normalizeWorkAssetRole(role) === "execution_proof" ? "دليل تنفيذ" : "مادة مساندة";
}

export function formatScanStatusAr(scanStatus?: AssetScanStatus | null, kind?: string | null): string {
  if (kind && kind !== "file") return "رابط/نص (لا ينطبق الفحص)";
  switch (scanStatus) {
    case "clean":
      return "فحص تقني سليم";
    case "rejected":
      return "مرفوض أمنيًا";
    case "not_applicable":
      return "لا ينطبق الفحص";
    case "pending":
    default:
      return "بانتظار الفحص التقني";
  }
}

export function formatVerificationStatusAr(
  status?: AssetVerificationStatus | null,
  verifiedByName?: string | null,
): string {
  switch (status) {
    case "verified":
      return verifiedByName ? `متحقق منه بواسطة ${verifiedByName}` : "متحقق منه بشريًا";
    case "rejected_relevance":
      return "مرفوض لعدم الصلة";
    case "pending_review":
    default:
      return "بانتظار التحقق البشري";
  }
}

export type EvidenceReadinessAssetInput = {
  id: number;
  kind: "file" | "link" | "text";
  title?: string | null;
  role?: string | null;
  externalUrl?: string | null;
  text?: string | null;
  status?: string | null;
  scanStatus?: AssetScanStatus | null;
  verificationStatus?: AssetVerificationStatus | null;
  verifiedByName?: string | null;
  verifiedAt?: string | null;
  observedAt?: string | null;
};

export type EvaluateWorkReadinessInput = {
  workType: "report" | "portfolio";
  linkedAssets: readonly EvidenceReadinessAssetInput[];
  hasAcademicContext: boolean;
  hasSubstantiveContent: boolean;
  versionCount?: number;
  linkedStandardsCount?: number;
};

export type ReadinessCheckKey =
  | "linkedAssets"
  | "humanVerification"
  | "academicContext"
  | "substantiveContent"
  | "standardsLinkage";

export type ReadinessCheckStatus = "pass" | "warn" | "missing" | "advisory";

export type ReadinessCheckItem = {
  key: ReadinessCheckKey;
  label: string;
  status: ReadinessCheckStatus;
  optional: boolean;
  detail: string;
};

export type ProofClassificationBadge =
  | "ملف مرتبط بالعمل"
  | "رابط أو نص مرتبط بالعمل"
  | "لا توجد أصول مرتبطة";

export type VerificationSummaryBadge =
  | "شواهد موثقة بشريًا"
  | "موثق جزئيًا (بانتظار بقية الشواهد)"
  | "يتضمن شاهدًا مرفوضًا لعدم الصلة"
  | "بانتظار التحقق البشري"
  | "لا توجد شواهد مرتبطة";

export type HumanVerificationSummary = {
  verifiedCount: number;
  pendingCount: number;
  rejectedCount: number;
  executionProofCount: number;
  supportingCount: number;
  hasExecutionProof: boolean;
  allFilesClean: boolean;
  hasSecurityRejection: boolean;
};

export type WorkReadinessResult = {
  status: "ready" | "needs_attention" | "incomplete";
  summaryLabel: string;
  proofBadge: ProofClassificationBadge;
  verificationBadge: VerificationSummaryBadge;
  humanVerificationSummary: HumanVerificationSummary;
  linkedAssetCount: number;
  linkedFileCount: number;
  supportingAssetCount: number;
  missingItems: string[];
  checks: ReadinessCheckItem[];
};

export function evaluateWorkReadiness(input: EvaluateWorkReadinessInput): WorkReadinessResult {
  const assets = Array.from(new Map(input.linkedAssets.map(asset => [asset.id, asset])).values());
  const linkedAssetCount = assets.length;
  const linkedFileCount = assets.filter(asset => asset.kind === "file").length;
  const supportingAssetCount = linkedAssetCount - linkedFileCount;

  const verifiedCount = assets.filter(a => a.verificationStatus === "verified").length;
  const rejectedCount = assets.filter(a => a.verificationStatus === "rejected_relevance").length;
  const pendingCount = linkedAssetCount - verifiedCount - rejectedCount;
  const executionProofCount = assets.filter(a => {
    if (normalizeWorkAssetRole(a.role) !== "execution_proof") return false;
    if (a.verificationStatus === "rejected_relevance") return false;
    if (a.kind === "file" && a.scanStatus === "rejected") return false;
    if (
      a.kind !== "file" ||
      a.status ||
      a.externalUrl !== undefined ||
      a.text !== undefined ||
      a.title !== undefined
    ) {
      const check = validateEvidenceForExecution({
        type: a.kind,
        link: a.externalUrl ?? undefined,
        uploadedUrl: a.externalUrl ?? undefined,
        text: a.text ?? a.title ?? undefined,
        fileName: a.kind === "file" ? (a.title ?? undefined) : undefined,
        status: a.status ?? undefined,
        verificationStatus: a.verificationStatus ?? undefined,
        materialRole: "execution_proof",
        countsAsExecutionProof: true,
        applied: true,
        executionDate: a.observedAt ?? undefined,
        ...(a.kind === "file"
          ? { artifactOrigin: "owned_upload" as const, serverAssetId: a.id }
          : {}),
      });
      if (!check.eligibleForExecutionReadiness) return false;
    }
    return true;
  }).length;
  const supportingCount = linkedAssetCount - executionProofCount;
  const hasSecurityRejection = assets.some(a => a.kind === "file" && a.scanStatus === "rejected");
  const allFilesClean = assets
    .filter(a => a.kind === "file")
    .every(a => a.scanStatus === "clean");

  const humanVerificationSummary: HumanVerificationSummary = {
    verifiedCount,
    pendingCount,
    rejectedCount,
    executionProofCount,
    supportingCount,
    hasExecutionProof: executionProofCount > 0,
    allFilesClean,
    hasSecurityRejection,
  };

  const proofBadge: ProofClassificationBadge =
    linkedFileCount > 0
      ? "ملف مرتبط بالعمل"
      : linkedAssetCount > 0
        ? "رابط أو نص مرتبط بالعمل"
        : "لا توجد أصول مرتبطة";

  const verificationBadge: VerificationSummaryBadge =
    linkedAssetCount === 0
      ? "لا توجد شواهد مرتبطة"
      : rejectedCount > 0
        ? "يتضمن شاهدًا مرفوضًا لعدم الصلة"
        : verifiedCount > 0 && pendingCount === 0
          ? "شواهد موثقة بشريًا"
          : verifiedCount > 0
            ? "موثق جزئيًا (بانتظار بقية الشواهد)"
            : "بانتظار التحقق البشري";

  const assetCheck: ReadinessCheckItem = {
    key: "linkedAssets",
    label: "الأصول المرتبطة بالعمل",
    status: hasSecurityRejection ? "warn" : linkedAssetCount ? "pass" : "advisory",
    optional: true,
    detail: hasSecurityRejection
      ? "يوجد ملف مرفوض في الفحص التقني؛ يجب استبداله قبل التثبيت."
      : linkedAssetCount
        ? `يرتبط بالعمل ${linkedFileCount} ملف و${supportingAssetCount} رابط أو نص (${executionProofCount} دليل تنفيذ · ${supportingCount} مادة مساندة).`
        : "يمكن ربط محضر أو ملف أو رابط أو نص بحسب حاجة العمل.",
  };

  const humanVerificationCheck: ReadinessCheckItem = {
    key: "humanVerification",
    label: "التحقق البشري من صلة الشواهد",
    status:
      rejectedCount > 0
        ? "warn"
        : verifiedCount > 0 && pendingCount === 0
          ? "pass"
          : "advisory",
    optional: true,
    detail:
      linkedAssetCount === 0
        ? "لا توجد شواهد مرتبطة للتحقق من صلتها بعد."
        : rejectedCount > 0
          ? `تم رفض ${rejectedCount} شاهد لعدم الصلة، ومتحقق من ${verifiedCount} من أصل ${linkedAssetCount}.`
          : verifiedCount > 0 && pendingCount === 0
            ? `تم التحقق البشري من جميع الشواهد (${verifiedCount}/${linkedAssetCount}).`
            : `شواهد مرتبطة بانتظار التحقق البشري (${verifiedCount} متحقق منه، ${pendingCount} بانتظار المراجعة)؛ سلامة الفحص التقني لا تعني إثبات الصلة التربوية.`,
  };

  const academicCheck: ReadinessCheckItem = input.hasAcademicContext
    ? {
        key: "academicContext",
        label: "السنة والفصل الدراسي",
        status: "pass",
        optional: false,
        detail: "العمل مربوط بسنة/فصل دراسي واضح في السجل.",
      }
    : {
        key: "academicContext",
        label: "السنة والفصل الدراسي",
        status: "warn",
        optional: false,
        detail: "لم يُحدد سياق السنة أو الفصل الدراسي بعد؛ يُنصح بربطه لتوثيق الفترة.",
      };

  const contentLabel = input.workType === "report" ? "محتوى التقرير" : "عناصر ملف الإنجاز";
  const contentCheck: ReadinessCheckItem = input.hasSubstantiveContent
    ? {
        key: "substantiveContent",
        label: contentLabel,
        status: "pass",
        optional: false,
        detail:
          (input.versionCount ?? 0) > 0
            ? `يتضمن محتوى فعليًا مع ${input.versionCount} نسخة ثابتة محفوظة.`
            : "يتضمن محتوى فعليًا جاهزًا للتثبيت في نسخة.",
      }
    : {
        key: "substantiveContent",
        label: contentLabel,
        status: "missing",
        optional: false,
        detail:
          input.workType === "report"
            ? "أضف حقول التقرير واحفظ نسخة ثابتة من المحرر قبل الإرسال."
            : "أضف عناصر ومقدمة في ملف الإنجاز المرجعي قبل تثبيت النسخة.",
      };

  const standardsCount = input.linkedStandardsCount ?? 0;
  const standardsCheck: ReadinessCheckItem = {
    key: "standardsLinkage",
    label: "الربط بالمعايير التربوية (استرشادي)",
    status: standardsCount > 0 ? "pass" : "advisory",
    optional: true,
    detail:
      standardsCount > 0
        ? `مرتبط بـ ${standardsCount} معيار في سجل المعايير.`
        : "اختياري: ربط الشواهد بالمعايير من مكتبة الشواهد يرفع وضوح التقييم.",
  };

  const checks = [assetCheck, humanVerificationCheck, academicCheck, contentCheck, standardsCheck];
  const missingItems = checks
    .filter(check => !check.optional && (check.status === "missing" || check.status === "warn"))
    .map(check => check.detail);

  let status: WorkReadinessResult["status"] = "ready";
  if (!input.hasSubstantiveContent) {
    status = "incomplete";
  } else if (!input.hasAcademicContext || hasSecurityRejection) {
    status = "needs_attention";
  }

  const summaryLabel =
    status === "ready"
      ? "تتوفر بيانات لعرضها على المراجع"
      : status === "needs_attention"
        ? "تتوفر بيانات وبعض معلومات السياق أو الفحص تحتاج معالجة"
        : "بيانات المسودة غير مكتملة";

  return {
    status,
    summaryLabel,
    proofBadge,
    verificationBadge,
    humanVerificationSummary,
    linkedAssetCount,
    linkedFileCount,
    supportingAssetCount,
    missingItems,
    checks,
  };
}

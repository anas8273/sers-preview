import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  assets,
  assetStandardLinks,
  memberships,
  organizations,
  standardVersions,
  workAssetLinks,
  workItems,
} from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import { schoolModuleRecords } from "../drizzle/school-modules";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../shared/saudi-standards-packs";
import {
  evaluateModelPerformanceEstimate,
  getOfficialPerformanceModel,
  MOE_GUIDE_ED2_VERSION,
  resolveCanonicalCriterionForModel,
  TEACHER_PERFORMANCE_MODEL,
  type OfficialPerformanceModelKey,
} from "../shared/teacher-performance-model";
import {
  getEvidenceArtifactFingerprint,
  isCriterionTitleEchoText,
  isSubstantiveExecutionText,
  validateEvidenceForExecution,
} from "../shared/performance-evidence-coverage";
import {
  resolveRoleEvaluationBinding,
  type RolePackId,
} from "../shared/role-pack-registry";
import { getDb } from "./db";
import { cancelContextualRemindersForTarget } from "./notification-db";
import {
  requireActiveOrgMemberInTx,
  SchoolModuleAccessError,
  SchoolModuleValidationError,
} from "./school-modules-db";

export type PerformanceEvidenceAssetRole =
  | "execution_proof"
  | "supporting_material"
  | "impact_measurement";

export type PerformanceEvidenceAssetLinkInput = {
  standardKey: string;
  assetId: number;
  caption?: string;
  role?: PerformanceEvidenceAssetRole;
};

export type PerformanceEvidenceScopeInput = {
  organizationId?: number | null;
  academicYearId?: number | null;
  academicTermId?: number | null;
  assignmentId?: number | null;
  rolePackId?: string | null;
  modelVersion?: string | null;
  allowHistoricalMigration?: boolean;
};

export type NormalizedPerformanceScope = {
  organizationId: number | null;
  academicYearId: number | null;
  academicTermId: number | null;
  assignmentId: number | null;
  rolePackId: RolePackId | string;
  modelKey: OfficialPerformanceModelKey | null;
  officialScoringEnabled: boolean;
  validationStatus: "verified_official" | "guidance_only";
  scopeKey: string;
};

export type PerformanceEvidenceMetricSummary = {
  count: number;
  denominator: number;
  percent: number;
};

export type PerformanceEvidenceReviewDecision = {
  assetId: number;
  standardKey: string;
  verificationStatus: "pending_review" | "verified" | "rejected_relevance";
  verificationNote: string | null;
  verifiedByUserId: number | null;
  verifiedByName: string | null;
  verifiedAt: string | null;
  assetVersion: number;
  scopeKey: string;
};

export type PerformanceEvidenceState = {
  packId: string;
  version: string;
  currentModelVersion: string;
  scopeKey: string;
  scope: {
    organizationId: number | null;
    academicYearId: number | null;
    academicTermId: number | null;
    assignmentId: number | null;
    rolePackId: string;
  };
  validationStatus: "verified_official" | "guidance_only";
  officialScoringEnabled: boolean;
  isHistoricalReadOnly: boolean;
  requiresExplicitMigration: boolean;
  archivedHistoricalRatings: Record<string, { score: number }> | null;
  estimate: number | null;
  rated: number;
  total: number;
  /** A05: Evidence coverage percent computed strictly from linked execution-proof assets (NEVER from self-ratings). */
  coveragePercent: number;
  selfRatingPercent: number;
  coveredCriteriaCount: number;
  supportingOnlyCount: number;
  verifiedCount: number;
  verifiedPercent: number;
  metricsSummary: {
    selfRating: PerformanceEvidenceMetricSummary & { estimate: number | null };
    linkedCoverage: PerformanceEvidenceMetricSummary;
    supportingOnly: PerformanceEvidenceMetricSummary;
    verified: PerformanceEvidenceMetricSummary;
  };
  ratings: Record<string, { score: number }>;
  assetLinks: PerformanceEvidenceAssetLinkInput[];
  reviewDecisions?: PerformanceEvidenceReviewDecision[];
  workItemId: number | null;
};

export function normalizePerformanceScope(
  organizationIdOrScope?: number | PerformanceEvidenceScopeInput,
): NormalizedPerformanceScope {
  const raw: PerformanceEvidenceScopeInput =
    typeof organizationIdOrScope === "number"
      ? { organizationId: organizationIdOrScope }
      : (organizationIdOrScope ?? {});

  const organizationId =
    typeof raw.organizationId === "number" && Number.isInteger(raw.organizationId) && raw.organizationId > 0
      ? raw.organizationId
      : null;
  const academicYearId =
    typeof raw.academicYearId === "number" && Number.isInteger(raw.academicYearId) && raw.academicYearId > 0
      ? raw.academicYearId
      : null;
  const academicTermId =
    typeof raw.academicTermId === "number" && Number.isInteger(raw.academicTermId) && raw.academicTermId > 0
      ? raw.academicTermId
      : null;
  const assignmentId =
    typeof raw.assignmentId === "number" && Number.isInteger(raw.assignmentId) && raw.assignmentId > 0
      ? raw.assignmentId
      : null;

  const rawRole = raw.rolePackId?.trim() || "teacher-general";
  const binding = resolveRoleEvaluationBinding(rawRole);
  const rolePackId = binding?.canonicalRolePackId ?? rawRole;
  const modelKey = binding?.assignedModelKey ?? (rawRole === "teacher-general" ? "teacher" : null);
  const validationStatus = binding?.validationStatus ?? "guidance_only";
  const officialScoringEnabled = Boolean(binding?.officialScoringEnabled && modelKey);

  const scopeKey = buildPerformanceScopeKey({
    organizationId,
    academicYearId,
    academicTermId,
    assignmentId,
    rolePackId,
  });

  return {
    organizationId,
    academicYearId,
    academicTermId,
    assignmentId,
    rolePackId,
    modelKey,
    officialScoringEnabled,
    validationStatus,
    scopeKey,
  };
}

/**
 * A04: Deterministic multi-dimensional scope key isolating personal performance evidence
 * across schools, academic years, terms, assignments, and role packs.
 */
export function buildPerformanceScopeKey(input: {
  organizationId?: number | null;
  academicYearId?: number | null;
  academicTermId?: number | null;
  assignmentId?: number | null;
  rolePackId?: string | null;
}): string {
  const org = input.organizationId ?? "personal";
  const year = input.academicYearId ?? "unassigned-year";
  const term = input.academicTermId ?? "unassigned-term";
  const asg = input.assignmentId ?? "unassigned-assignment";
  const role = input.rolePackId?.trim() || "teacher-general";
  return `org:${org}|yr:${year}|term:${term}|asg:${asg}|role:${role}`;
}

export function resolveCriterionIdForModel(
  rawKey: string,
  modelKey: OfficialPerformanceModelKey | string = "teacher",
): string | null {
  const official = resolveCanonicalCriterionForModel(modelKey, rawKey);
  if (!official) return null;
  const isTeacherLike =
    modelKey === "teacher" ||
    modelKey === "special_ed" ||
    modelKey === "special-ed-teacher" ||
    modelKey === "sped_teacher" ||
    modelKey === "gifted" ||
    modelKey === "gifted-teacher" ||
    modelKey === "gifted-coordinator" ||
    modelKey === "gifted_coord";
  return isTeacherLike ? `std-${official.ordinal}` : official.id;
}

export function resolveStandardKeyForModel(
  rawKey: string,
  modelKey: OfficialPerformanceModelKey | string = "teacher",
): string | null {
  const official = resolveCanonicalCriterionForModel(modelKey, rawKey);
  return official?.key ?? null;
}

function normalizeStoredRatings(
  raw: unknown,
  modelKey: OfficialPerformanceModelKey | null,
): Record<string, { score: number }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, { score: number }> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const score = (v as { score?: unknown }).score;
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) continue;
    if (modelKey) {
      const criterionId = resolveCriterionIdForModel(k, modelKey);
      if (criterionId) {
        result[criterionId] = { score };
      }
    } else {
      result[k.trim()] = { score };
    }
  }
  return result;
}

function normalizeRawHistoricalRatings(raw: unknown): Record<string, { score: number }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, { score: number }> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const score = (v as { score?: unknown }).score;
    if (typeof score === "number" && Number.isInteger(score) && score >= 1 && score <= 5) {
      result[k] = { score };
    }
  }
  return result;
}

function normalizeStoredAssetLinks(raw: unknown): PerformanceEvidenceAssetLinkInput[] {
  if (!Array.isArray(raw)) return [];
  const out: PerformanceEvidenceAssetLinkInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as {
      standardKey?: unknown;
      assetId?: unknown;
      caption?: unknown;
      role?: unknown;
    };
    if (
      typeof rec.standardKey === "string" &&
      typeof rec.assetId === "number" &&
      Number.isInteger(rec.assetId) &&
      rec.assetId > 0
    ) {
      const role: PerformanceEvidenceAssetRole | undefined =
        rec.role === "supporting_material" ||
        rec.role === "execution_proof" ||
        rec.role === "impact_measurement"
          ? rec.role
          : undefined;
      out.push({
        standardKey: rec.standardKey,
        assetId: rec.assetId,
        ...(typeof rec.caption === "string" ? { caption: rec.caption } : {}),
        ...(role ? { role } : {}),
      });
    }
  }
  return out;
}

/**
 * A37: Checks whether a persisted performance payload belongs to a missing/empty or historical
 * standards version. Historical records are ALWAYS preserved read-only and NEVER silently
 * restamped with the current edition version.
 */
export function resolveStoredPerformanceRecordVersion(
  payload: Record<string, unknown> | null | undefined,
  currentModelVersion: string = MOE_GUIDE_ED2_VERSION,
): {
  storedVersion: string;
  currentModelVersion: string;
  isHistoricalReadOnly: boolean;
  requiresExplicitMigration: boolean;
  archivedHistoricalRatings: Record<string, { score: number }> | null;
} {
  if (!payload || Object.keys(payload).length === 0) {
    return {
      storedVersion: currentModelVersion,
      currentModelVersion,
      isHistoricalReadOnly: false,
      requiresExplicitMigration: false,
      archivedHistoricalRatings: null,
    };
  }
  const rawVersion = typeof payload.version === "string" ? payload.version.trim() : "";
  const storedVersion = rawVersion || "unversioned-legacy";
  const isHistoricalReadOnly = !rawVersion || rawVersion !== currentModelVersion;
  return {
    storedVersion,
    currentModelVersion,
    isHistoricalReadOnly,
    requiresExplicitMigration: isHistoricalReadOnly,
    archivedHistoricalRatings: isHistoricalReadOnly
      ? normalizeRawHistoricalRatings(payload.ratings)
      : null,
  };
}

export type ServerAssetValidationSnapshot = {
  id: number;
  kind: string;
  title?: string | null;
  externalUrl?: string | null;
  storageKey?: string | null;
  metadata?: Record<string, unknown> | null;
  deletedAt?: Date | null;
};

/**
 * A05 / A59 / P1.1: Canonical server-side coverage computation enforcing the EXACT same
 * semantic `validateEvidenceForExecution` engine as the client, plus cross-criterion
 * duplicate artifact protection and `rejected_relevance`/withdrawn exclusion.
 * Ratings NEVER inflate evidence coverage, supporting_material NEVER counts as execution proof,
 * and unverified external links / bare notes / pending_review / unvalidated links NEVER count.
 */
export function computeSeparatedPerformanceCoverage(input: {
  modelKey: OfficialPerformanceModelKey | null;
  ratings: Readonly<Record<string, { score: number }>>;
  assetLinks: readonly PerformanceEvidenceAssetLinkInput[];
  supportingAssetIds?: ReadonlySet<number>;
  verifiedStandardKeys?: ReadonlySet<string>;
  assetById?: ReadonlyMap<number, ServerAssetValidationSnapshot>;
  linkVerificationByAssetStandard?: ReadonlyMap<
    string,
    "pending_review" | "verified" | "rejected_relevance"
  >;
  workLinkByAssetId?: ReadonlyMap<
    number,
    {
      role?: string | null;
      verificationStatus?: "pending_review" | "verified" | "rejected_relevance";
    }
  >;
  now?: Date;
}) {
  const est = evaluateModelPerformanceEstimate(input.modelKey, input.ratings);
  const denominator = est.total;
  const model = input.modelKey ? getOfficialPerformanceModel(input.modelKey) : null;
  const criterionTitleByStdKey = new Map<string, string>(
    (model?.criteria ?? []).map(c => [c.key, c.titleAr]),
  );

  const executionCoveredKeys = new Set<string>();
  const verifiedExecutionKeys = new Set<string>();
  const supportingCoveredKeys = new Set<string>();
  const usedArtifactFingerprints = new Map<string, { stdKey: string; primaryCaption: string }>();
  const hasPerAssetVerificationMap = input.linkVerificationByAssetStandard !== undefined;

  for (const link of input.assetLinks) {
    const stdKey = input.modelKey
      ? resolveStandardKeyForModel(link.standardKey, input.modelKey)
      : link.standardKey.trim();
    if (!stdKey) continue;

    const asset = input.assetById?.get(link.assetId);
    const workLink = input.workLinkByAssetId?.get(link.assetId);
    const meta =
      asset?.metadata && typeof asset.metadata === "object"
        ? (asset.metadata as Record<string, unknown>)
        : null;
    const isSupporting =
      link.role === "supporting_material" ||
      workLink?.role === "supporting_material" ||
      Boolean(input.supportingAssetIds?.has(link.assetId)) ||
      meta?.materialRole === "supporting_material" ||
      meta?.countsAsExecutionProof === false;

    if (isSupporting) {
      supportingCoveredKeys.add(stdKey);
      continue;
    }

    const linkVerifStatus = input.linkVerificationByAssetStandard?.get(
      `${link.assetId}:${stdKey}`,
    );
    const workVerifStatus = workLink?.verificationStatus;
    if (linkVerifStatus === "rejected_relevance" || workVerifStatus === "rejected_relevance") {
      continue;
    }

    // R74-E07: Strict per-asset approval binding — a pending or filename-only asset MUST NEVER
    // inherit verification from another (withdrawn/supporting/different) asset on the same standard!
    const isThisAssetVerified = hasPerAssetVerificationMap
      ? linkVerifStatus === "verified"
      : input.assetById === undefined
        ? Boolean(input.verifiedStandardKeys?.has(stdKey))
        : workVerifStatus === "verified";
    const criterionTitle = criterionTitleByStdKey.get(stdKey) ?? null;

    if (asset) {
      if (asset.deletedAt) continue;
      const assetText =
        (typeof meta?.text === "string" && meta.text.trim()) ||
        (typeof link.caption === "string" && link.caption.trim()) ||
        (typeof asset.title === "string" ? asset.title.trim() : "");
      const metaApplied = typeof meta?.applied === "boolean" ? meta.applied : undefined;
      const metaCountsAsProof =
        typeof meta?.countsAsExecutionProof === "boolean"
          ? meta.countsAsExecutionProof
          : undefined;
      const contentSha256 =
        typeof meta?.sha256 === "string" && meta.sha256.trim()
          ? meta.sha256.trim()
          : undefined;
      const validation = validateEvidenceForExecution(
        {
          type: asset.kind,
          link: asset.externalUrl ?? undefined,
          uploadedUrl: asset.externalUrl ?? undefined,
          storageKey: asset.storageKey ?? undefined,
          contentSha256,
          serverAssetId: asset.id,
          fileName:
            asset.kind === "file" || asset.kind === "image" || asset.kind === "video"
              ? (asset.title ?? undefined)
              : undefined,
          text: assetText,
          status: typeof meta?.status === "string" ? meta.status : undefined,
          executionDate:
            typeof meta?.executionDate === "string" ? meta.executionDate : undefined,
          artifactOrigin:
            asset.kind === "file" && asset.storageKey
              ? "owned_upload"
              : typeof meta?.artifactOrigin === "string"
                ? (meta.artifactOrigin as
                    | "owned_upload"
                    | "platform_work"
                    | "redacted_derivative"
                    | "external_link"
                    | "self_note")
                : undefined,
          sourceWorkId:
            typeof meta?.sourceWorkId === "number" ? meta.sourceWorkId : undefined,
          materialRole: link.role ?? "execution_proof",
          countsAsExecutionProof: metaCountsAsProof ?? true,
          applied: metaApplied ?? true,
          verificationStatus: isThisAssetVerified
            ? "verified"
            : typeof meta?.verificationStatus === "string"
              ? meta.verificationStatus
              : undefined,
        },
        { criterionTitle, now: input.now },
      );

      if (!validation.eligibleForExecutionReadiness) {
        if (
          validation.canonicalState === "supporting_material" ||
          validation.canonicalState === "self_declaration"
        ) {
          supportingCoveredKeys.add(stdKey);
        }
        continue;
      }

      const fp =
        getEvidenceArtifactFingerprint({
          contentSha256,
          serverAssetId: asset.id,
          storageKey: asset.storageKey,
          link: asset.externalUrl ?? undefined,
          uploadedUrl: asset.externalUrl ?? undefined,
        }) ?? `asset:${asset.id}`;
      const caption = link.caption?.trim() ?? "";
      const priorEntry = usedArtifactFingerprints.get(fp);
      if (priorEntry && priorEntry.stdKey !== stdKey) {
        // Repeating the same artifact across multiple criteria requires a distinct substantive justification
        const hasDistinctJustification =
          isSubstantiveExecutionText(caption) &&
          !isCriterionTitleEchoText(caption, criterionTitle) &&
          caption.toLowerCase() !== priorEntry.primaryCaption.toLowerCase();
        if (!hasDistinctJustification) {
          continue;
        }
      } else if (!priorEntry) {
        usedArtifactFingerprints.set(fp, { stdKey, primaryCaption: caption });
      }

      executionCoveredKeys.add(stdKey);
      if (isThisAssetVerified) {
        verifiedExecutionKeys.add(stdKey);
      }
    } else if (input.assetById !== undefined) {
      // R7.3 / R74-E07 Attachment loss parity: hydrated DB call where asset is missing/soft-deleted
      // MUST NEVER count toward execution coverage or verified totals!
      continue;
    } else if (isThisAssetVerified) {
      // Unhydrated legacy/unit call: only explicitly verified criteria count; unvalidated links never count.
      executionCoveredKeys.add(stdKey);
      verifiedExecutionKeys.add(stdKey);
    }
  }

  let supportingOnlyCount = 0;
  for (const key of Array.from(supportingCoveredKeys)) {
    if (!executionCoveredKeys.has(key)) {
      supportingOnlyCount += 1;
    }
  }

  const verifiedCount = verifiedExecutionKeys.size;
  const coveredCriteriaCount = executionCoveredKeys.size;
  const coveragePercent = denominator > 0 ? Math.round((coveredCriteriaCount / denominator) * 100) : 0;
  const selfRatingPercent = denominator > 0 ? Math.round((est.rated / denominator) * 100) : 0;
  const supportingOnlyPercent =
    denominator > 0 ? Math.round((supportingOnlyCount / denominator) * 100) : 0;
  const verifiedPercent = denominator > 0 ? Math.round((verifiedCount / denominator) * 100) : 0;

  return {
    estimate: est.value,
    rated: est.rated,
    total: denominator,
    officialScoringEnabled: est.officialScoringEnabled,
    validationStatus: est.validationStatus,
    coveredCriteriaCount,
    coveredStandardKeys: Array.from(executionCoveredKeys),
    coveragePercent,
    selfRatingPercent,
    supportingOnlyCount,
    verifiedCount,
    verifiedPercent,
    metricsSummary: {
      selfRating: {
        count: est.rated,
        denominator,
        percent: selfRatingPercent,
        estimate: est.value,
      },
      linkedCoverage: {
        count: coveredCriteriaCount,
        denominator,
        percent: coveragePercent,
      },
      supportingOnly: {
        count: supportingOnlyCount,
        denominator,
        percent: supportingOnlyPercent,
      },
      verified: {
        count: verifiedCount,
        denominator,
        percent: verifiedPercent,
      },
    },
  };
}

function recordMatchesScope(
  row: {
    academicYearId: number | null;
    academicTermId: number | null;
    assignmentId: number | null;
    payloadJson: unknown;
  },
  scope: NormalizedPerformanceScope,
): boolean {
  const payload =
    row.payloadJson && typeof row.payloadJson === "object" && !Array.isArray(row.payloadJson)
      ? (row.payloadJson as Record<string, unknown>)
      : {};

  if (typeof payload.scopeKey === "string" && payload.scopeKey.trim()) {
    return payload.scopeKey === scope.scopeKey;
  }

  // Legacy pre-P1 unscoped row compatibility: only matches default unscoped teacher context
  const legacyOrg =
    typeof payload.scopeOrganizationId === "number" ? payload.scopeOrganizationId : null;
  const legacyRole =
    typeof payload.rolePackId === "string" && payload.rolePackId.trim()
      ? payload.rolePackId.trim()
      : "teacher-general";

  return (
    legacyOrg === scope.organizationId &&
    (row.academicYearId ?? null) === scope.academicYearId &&
    (row.academicTermId ?? null) === scope.academicTermId &&
    (row.assignmentId ?? null) === scope.assignmentId &&
    legacyRole === scope.rolePackId
  );
}

export async function getPerformanceEvidenceForUser(
  userId: number,
  organizationIdOrScope?: number | PerformanceEvidenceScopeInput,
): Promise<PerformanceEvidenceState> {
  const scope = normalizePerformanceScope(organizationIdOrScope);
  const model = scope.modelKey ? getOfficialPerformanceModel(scope.modelKey) : null;
  const currentModelVersion = model?.version ?? "guidance-v1";
  const packId = model?.packId ?? `sers-guidance-${scope.rolePackId}`;

  const emptyCoverage = computeSeparatedPerformanceCoverage({
    modelKey: scope.modelKey,
    ratings: {},
    assetLinks: [],
  });

  const db = await getDb();
  if (!db) {
    return {
      packId,
      version: currentModelVersion,
      currentModelVersion,
      scopeKey: scope.scopeKey,
      scope: {
        organizationId: scope.organizationId,
        academicYearId: scope.academicYearId,
        academicTermId: scope.academicTermId,
        assignmentId: scope.assignmentId,
        rolePackId: scope.rolePackId,
      },
      validationStatus: scope.validationStatus,
      officialScoringEnabled: scope.officialScoringEnabled,
      isHistoricalReadOnly: false,
      requiresExplicitMigration: false,
      archivedHistoricalRatings: null,
      estimate: emptyCoverage.estimate,
      rated: emptyCoverage.rated,
      total: emptyCoverage.total,
      coveragePercent: emptyCoverage.coveragePercent,
      selfRatingPercent: emptyCoverage.selfRatingPercent,
      coveredCriteriaCount: emptyCoverage.coveredCriteriaCount,
      supportingOnlyCount: emptyCoverage.supportingOnlyCount,
      verifiedCount: emptyCoverage.verifiedCount,
      verifiedPercent: emptyCoverage.verifiedPercent,
      metricsSummary: emptyCoverage.metricsSummary,
      ratings: {},
      assetLinks: [],
      workItemId: null,
    };
  }

  if (scope.organizationId !== null) {
    const [member] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.organizationId, scope.organizationId),
          eq(memberships.userId, userId),
          eq(memberships.status, "active"),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);
    if (!member) {
      throw new SchoolModuleAccessError("أنت لست عضوًا نشطًا في هذه المدرسة");
    }
  }

  const candidateRecords = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.moduleCode, "TCH-EVID"),
        eq(schoolModuleRecords.ownerType, "personal"),
        eq(schoolModuleRecords.ownerUserId, userId),
        scope.academicYearId !== null
          ? eq(schoolModuleRecords.academicYearId, scope.academicYearId)
          : isNull(schoolModuleRecords.academicYearId),
        scope.academicTermId !== null
          ? eq(schoolModuleRecords.academicTermId, scope.academicTermId)
          : isNull(schoolModuleRecords.academicTermId),
        scope.assignmentId !== null
          ? eq(schoolModuleRecords.assignmentId, scope.assignmentId)
          : isNull(schoolModuleRecords.assignmentId),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  const record = candidateRecords.find(r => recordMatchesScope(r, scope));

  const payload =
    record?.payloadJson && typeof record.payloadJson === "object" && !Array.isArray(record.payloadJson)
      ? (record.payloadJson as Record<string, unknown>)
      : {};
  const versionInfo = resolveStoredPerformanceRecordVersion(
    record ? payload : null,
    currentModelVersion,
  );
  const ratings = versionInfo.isHistoricalReadOnly
    ? {}
    : normalizeStoredRatings(payload.ratings, scope.modelKey);
  const assetLinks = normalizeStoredAssetLinks(payload.assetLinks);

  // Inspect referenced assets, workAssetLinks & assetStandardLinks for full semantic validation (P1.1 / R74-E07 / R74-E08)
  const supportingAssetIds = new Set<number>();
  const verifiedStandardKeys = new Set<string>();
  const assetById = new Map<number, ServerAssetValidationSnapshot>();
  const linkVerificationByAssetStandard = new Map<
    string,
    "pending_review" | "verified" | "rejected_relevance"
  >();
  const workLinkByAssetId = new Map<
    number,
    { role?: string | null; verificationStatus?: "pending_review" | "verified" | "rejected_relevance" }
  >();
  const reviewDecisions: PerformanceEvidenceReviewDecision[] = [];

  if (assetLinks.length > 0) {
    const assetIds = Array.from(new Set(assetLinks.map(l => l.assetId)));
    const assetRows = await db
      .select({
        id: assets.id,
        kind: assets.kind,
        title: assets.title,
        externalUrl: assets.externalUrl,
        storageKey: assets.storageKey,
        metadata: assets.metadata,
        deletedAt: assets.deletedAt,
      })
      .from(assets)
      .where(and(inArray(assets.id, assetIds), isNull(assets.deletedAt)));
    for (const row of assetRows) {
      const meta =
        row.metadata && typeof row.metadata === "object"
          ? (row.metadata as Record<string, unknown>)
          : null;
      assetById.set(row.id, {
        id: row.id,
        kind: row.kind,
        title: row.title,
        externalUrl: row.externalUrl,
        storageKey: row.storageKey,
        metadata: meta,
        deletedAt: row.deletedAt,
      });
      if (meta?.materialRole === "supporting_material" || meta?.countsAsExecutionProof === false) {
        supportingAssetIds.add(row.id);
      }
    }

    if (record?.workItemId) {
      const workLinks = await db
        .select({
          assetId: workAssetLinks.assetId,
          role: workAssetLinks.role,
          verificationStatus: workAssetLinks.verificationStatus,
        })
        .from(workAssetLinks)
        .where(
          and(
            eq(workAssetLinks.workItemId, record.workItemId),
            inArray(workAssetLinks.assetId, assetIds),
          ),
        );
      for (const wl of workLinks) {
        workLinkByAssetId.set(wl.assetId, {
          role: wl.role,
          verificationStatus: wl.verificationStatus as
            | "pending_review"
            | "verified"
            | "rejected_relevance",
        });
      }
    }

    const linkStatusRows = await db
      .select({
        assetId: assetStandardLinks.assetId,
        standardKey: standardVersions.standardKey,
        verificationStatus: assetStandardLinks.verificationStatus,
        verificationNote: assetStandardLinks.verificationNote,
        verifiedByUserId: assetStandardLinks.verifiedByUserId,
        verifiedByName: users.name,
        verifiedAt: assetStandardLinks.verifiedAt,
      })
      .from(assetStandardLinks)
      .innerJoin(standardVersions, eq(standardVersions.id, assetStandardLinks.standardVersionId))
      .leftJoin(users, eq(users.id, assetStandardLinks.verifiedByUserId))
      .where(inArray(assetStandardLinks.assetId, assetIds));
    for (const lr of linkStatusRows) {
      const assetSnap = assetById.get(lr.assetId);
      if (!assetSnap) continue;
      const status = lr.verificationStatus as "pending_review" | "verified" | "rejected_relevance";
      linkVerificationByAssetStandard.set(`${lr.assetId}:${lr.standardKey}`, status);
      if (status === "verified") {
        verifiedStandardKeys.add(lr.standardKey);
      }
      const assetMeta =
        assetSnap.metadata && typeof assetSnap.metadata === "object"
          ? (assetSnap.metadata as Record<string, unknown>)
          : null;
      const assetVersion =
        typeof assetMeta?.assetVersion === "number" && assetMeta.assetVersion > 0
          ? assetMeta.assetVersion
          : 1;
      reviewDecisions.push({
        assetId: lr.assetId,
        standardKey: lr.standardKey,
        verificationStatus: status,
        verificationNote: lr.verificationNote ?? null,
        verifiedByUserId: lr.verifiedByUserId ?? null,
        verifiedByName: lr.verifiedByName ?? null,
        verifiedAt: lr.verifiedAt ? lr.verifiedAt.toISOString() : null,
        assetVersion,
        scopeKey: scope.scopeKey,
      });
    }
  }

  const coverage = computeSeparatedPerformanceCoverage({
    modelKey: scope.modelKey,
    ratings,
    assetLinks,
    supportingAssetIds,
    verifiedStandardKeys,
    assetById,
    linkVerificationByAssetStandard,
    workLinkByAssetId,
  });

  return {
    packId,
    version: versionInfo.storedVersion,
    currentModelVersion,
    scopeKey: scope.scopeKey,
    scope: {
      organizationId: scope.organizationId,
      academicYearId: scope.academicYearId,
      academicTermId: scope.academicTermId,
      assignmentId: scope.assignmentId,
      rolePackId: scope.rolePackId,
    },
    validationStatus: scope.validationStatus,
    officialScoringEnabled: scope.officialScoringEnabled,
    isHistoricalReadOnly: versionInfo.isHistoricalReadOnly,
    requiresExplicitMigration: versionInfo.requiresExplicitMigration,
    archivedHistoricalRatings: versionInfo.archivedHistoricalRatings,
    estimate: versionInfo.isHistoricalReadOnly ? null : coverage.estimate,
    rated: coverage.rated,
    total: coverage.total,
    coveragePercent: coverage.coveragePercent,
    selfRatingPercent: coverage.selfRatingPercent,
    coveredCriteriaCount: coverage.coveredCriteriaCount,
    supportingOnlyCount: coverage.supportingOnlyCount,
    verifiedCount: coverage.verifiedCount,
    verifiedPercent: coverage.verifiedPercent,
    metricsSummary: coverage.metricsSummary,
    ratings,
    assetLinks,
    reviewDecisions,
    workItemId: record?.workItemId ?? null,
  };
}

export async function savePerformanceEvidenceForUser(
  userId: number,
  input: {
    organizationId?: number | null;
    academicYearId?: number | null;
    academicTermId?: number | null;
    assignmentId?: number | null;
    rolePackId?: string | null;
    modelVersion?: string | null;
    allowHistoricalMigration?: boolean;
    ratings: Record<string, { score: number }>;
    assetLinks?: PerformanceEvidenceAssetLinkInput[];
  },
): Promise<PerformanceEvidenceState> {
  const scope = normalizePerformanceScope(input);
  const model = scope.modelKey ? getOfficialPerformanceModel(scope.modelKey) : null;
  const currentModelVersion = model?.version ?? "guidance-v1";
  const packId = model?.packId ?? `sers-guidance-${scope.rolePackId}`;

  if (
    input.modelVersion &&
    input.modelVersion.trim() !== currentModelVersion &&
    !input.allowHistoricalMigration
  ) {
    throw new SchoolModuleValidationError(
      `السجل ينتمي إلى إصدار معايير تاريخي (${input.modelVersion})؛ تبقى الدرجات التاريخية للقراءة فقط ولا تُستبدل تلقائيًا بالإصدار الحالي (${currentModelVersion}) دون تأكيد ترحيل صريح.`,
    );
  }

  // Validate every score is an integer 1..5 BEFORE touching DB
  const normalizedRatings: Record<string, { score: number }> = {};
  if (!scope.officialScoringEnabled && Object.keys(input.ratings).length > 0) {
    throw new SchoolModuleValidationError(
      `الدور "${scope.rolePackId}" استرشادي فقط (guidance_only) ولا يدعم حفظ درجات تقييم رسمية موزونة.`,
    );
  }
  for (const [key, entry] of Object.entries(input.ratings)) {
    const criterionId = scope.modelKey ? resolveCriterionIdForModel(key, scope.modelKey) : null;
    if (!criterionId) {
      throw new SchoolModuleValidationError(
        `عنصر الأداء "${key}" غير معرف في نموذج الأداء (${packId} · ${currentModelVersion})`,
      );
    }
    const score = entry?.score;
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) {
      throw new SchoolModuleValidationError(
        `يجب أن تكون درجة عنصر الأداء (${criterionId}) عددًا صحيحًا بين 1 و 5 فقط`,
      );
    }
    normalizedRatings[criterionId] = { score };
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // R74-E03: Deduplicate logical (standardKey, assetId) bindings before persisting so double-click/retries never create duplicates
  const dedupedLinkMap = new Map<string, PerformanceEvidenceAssetLinkInput>();
  for (const l of input.assetLinks ?? []) {
    const cleanStdKey = l.standardKey.trim();
    const bindingKey = `${cleanStdKey}::${l.assetId}`;
    dedupedLinkMap.set(bindingKey, {
      standardKey: cleanStdKey,
      assetId: l.assetId,
      ...(l.caption !== undefined ? { caption: l.caption.trim() } : {}),
      ...(l.role ? { role: l.role } : {}),
    });
  }
  const normalizedLinks: PerformanceEvidenceAssetLinkInput[] = Array.from(dedupedLinkMap.values());

  const txResult = await db.transaction(async tx => {
    if (scope.organizationId !== null) {
      await requireActiveOrgMemberInTx(tx, userId, scope.organizationId);
    }

    // Idempotently seed official model standard_versions if absent on fresh DB
    if (scope.modelKey === "teacher") {
      const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
        s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
      );
      for (const seed of teacherSeeds) {
        await tx
          .insert(standardVersions)
          .values({
            standardKey: seed.standardKey,
            version: seed.version,
            title: seed.title,
            data: {
              packId: seed.packId,
              packTitle: seed.packTitle,
              domainLabel: seed.domainLabel,
              ...(typeof seed.weightPercent === "number" ? { weightPercent: seed.weightPercent } : {}),
            },
            isActive: true,
          })
          .onDuplicateKeyUpdate({
            set: {
              title: seed.title,
              isActive: sql`isActive`,
            },
          });
      }
    } else if (model) {
      for (const crit of model.criteria) {
        await tx
          .insert(standardVersions)
          .values({
            standardKey: crit.key,
            version: model.version,
            title: crit.titleAr,
            data: {
              packId: model.packId,
              packTitle: model.roleAr,
              domainLabel: `${model.roleAr} · صفحة ${model.sourcePage}`,
              weightPercent: crit.weightPct,
            },
            isActive: true,
          })
          .onDuplicateKeyUpdate({
            set: {
              title: crit.titleAr,
              isActive: sql`isActive`,
            },
          });
      }
    }

    const candidateRecords = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.moduleCode, "TCH-EVID"),
          eq(schoolModuleRecords.ownerType, "personal"),
          eq(schoolModuleRecords.ownerUserId, userId),
          scope.academicYearId !== null
            ? eq(schoolModuleRecords.academicYearId, scope.academicYearId)
            : isNull(schoolModuleRecords.academicYearId),
          scope.academicTermId !== null
            ? eq(schoolModuleRecords.academicTermId, scope.academicTermId)
            : isNull(schoolModuleRecords.academicTermId),
          scope.assignmentId !== null
            ? eq(schoolModuleRecords.assignmentId, scope.assignmentId)
            : isNull(schoolModuleRecords.assignmentId),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .for("update");

    const existingRecord = candidateRecords.find(r => recordMatchesScope(r, scope));

    // A37: Never overwrite or silently restamp an existing historical-version record in place!
    const existingPayload =
      existingRecord?.payloadJson &&
      typeof existingRecord.payloadJson === "object" &&
      !Array.isArray(existingRecord.payloadJson)
        ? (existingRecord.payloadJson as Record<string, unknown>)
        : null;
    const existingVersionCheck = resolveStoredPerformanceRecordVersion(
      existingPayload,
      currentModelVersion,
    );
    const preserveExistingAsHistorical =
      Boolean(existingRecord) && existingVersionCheck.isHistoricalReadOnly && !input.allowHistoricalMigration;

    const supportingAssetIds = new Set<number>();
    const verifiedStandardKeys = new Set<string>();
    const assetById = new Map<number, ServerAssetValidationSnapshot>();
    const linkVerificationByAssetStandard = new Map<
      string,
      "pending_review" | "verified" | "rejected_relevance"
    >();

    // Link accessible assets to standardVersions if those asset IDs exist in DB
    if (normalizedLinks.length > 0) {
      const assetIds = Array.from(new Set(normalizedLinks.map(l => l.assetId)));
      const foundAssets = await tx
        .select({
          id: assets.id,
          kind: assets.kind,
          title: assets.title,
          externalUrl: assets.externalUrl,
          storageKey: assets.storageKey,
          ownerType: assets.ownerType,
          ownerUserId: assets.ownerUserId,
          ownerOrganizationId: assets.ownerOrganizationId,
          metadata: assets.metadata,
          deletedAt: assets.deletedAt,
        })
        .from(assets)
        .where(and(inArray(assets.id, assetIds), isNull(assets.deletedAt)))
        .for("update");

      for (const a of foundAssets) {
        const meta =
          a.metadata && typeof a.metadata === "object"
            ? (a.metadata as Record<string, unknown>)
            : null;
        assetById.set(a.id, {
          id: a.id,
          kind: a.kind,
          title: a.title,
          externalUrl: a.externalUrl,
          storageKey: a.storageKey,
          metadata: meta,
          deletedAt: a.deletedAt,
        });
        if (meta?.materialRole === "supporting_material" || meta?.countsAsExecutionProof === false) {
          supportingAssetIds.add(a.id);
        }
      }

      const modelStandards = await tx
        .select({
          id: standardVersions.id,
          standardKey: standardVersions.standardKey,
        })
        .from(standardVersions)
        .where(eq(standardVersions.version, currentModelVersion));
      const stdByKey = new Map(modelStandards.map(s => [s.standardKey, s.id]));

      for (const link of normalizedLinks) {
        const asset = foundAssets.find(a => a.id === link.assetId);
        if (!asset) continue;
        if (asset.ownerType === "personal") {
          if (asset.ownerUserId !== userId) continue;
        } else {
          if (!asset.ownerOrganizationId) continue;
          const [orgMember] = await tx
            .select({ id: memberships.id, role: memberships.role })
            .from(memberships)
            .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
            .where(
              and(
                eq(memberships.organizationId, asset.ownerOrganizationId),
                eq(memberships.userId, userId),
                eq(memberships.status, "active"),
                eq(organizations.status, "active"),
              ),
            )
            .limit(1);
          if (!orgMember) continue;
          const matchesSpecifiedOrg =
            scope.organizationId === null || asset.ownerOrganizationId === scope.organizationId;
          const canWriteRole =
            orgMember.role === "owner" ||
            orgMember.role === "admin" ||
            orgMember.role === "member";
          if (!matchesSpecifiedOrg || !canWriteRole) {
            continue;
          }
        }
        const stdKey = scope.modelKey
          ? resolveStandardKeyForModel(link.standardKey, scope.modelKey)
          : null;
        const stdId = stdKey ? stdByKey.get(stdKey) : undefined;
        if (!stdId) continue;

        const nextNote = link.caption ?? null;
        const [existingLink] = await tx
          .select()
          .from(assetStandardLinks)
          .where(
            and(
              eq(assetStandardLinks.assetId, asset.id),
              eq(assetStandardLinks.standardVersionId, stdId),
            ),
          )
          .limit(1)
          .for("update");

        if (existingLink) {
          const noteChanged = nextNote !== existingLink.note;
          await tx
            .update(assetStandardLinks)
            .set({
              note: nextNote,
              ...(noteChanged
                ? {
                    verificationStatus: "pending_review",
                    verifiedByUserId: null,
                    verifiedAt: null,
                    verificationNote: null,
                  }
                : {}),
            })
            .where(eq(assetStandardLinks.id, existingLink.id));
          if (!noteChanged && existingLink.verificationStatus === "verified" && stdKey) {
            verifiedStandardKeys.add(stdKey);
            linkVerificationByAssetStandard.set(`${asset.id}:${stdKey}`, "verified");
          } else if (stdKey) {
            const effectiveStatus = noteChanged
              ? "pending_review"
              : (existingLink.verificationStatus as
                  | "pending_review"
                  | "verified"
                  | "rejected_relevance");
            linkVerificationByAssetStandard.set(`${asset.id}:${stdKey}`, effectiveStatus);
          }
        } else {
          await tx.insert(assetStandardLinks).values({
            assetId: asset.id,
            standardVersionId: stdId,
            note: nextNote,
            verificationStatus: "pending_review",
          });
          if (stdKey) {
            linkVerificationByAssetStandard.set(`${asset.id}:${stdKey}`, "pending_review");
          }
        }
      }
    }

    const coverage = computeSeparatedPerformanceCoverage({
      modelKey: scope.modelKey,
      ratings: normalizedRatings,
      assetLinks: normalizedLinks,
      supportingAssetIds,
      verifiedStandardKeys,
      assetById,
      linkVerificationByAssetStandard,
    });

    let targetWorkItemId = preserveExistingAsHistorical
      ? null
      : (existingRecord?.workItemId ?? null);
    if (targetWorkItemId) {
      const [existingWork] = await tx
        .select({ id: workItems.id })
        .from(workItems)
        .where(and(eq(workItems.id, targetWorkItemId), isNull(workItems.deletedAt)))
        .limit(1);
      if (!existingWork) targetWorkItemId = null;
    }

    if (!targetWorkItemId) {
      const [insertedWork] = await tx.insert(workItems).values({
        creatorUserId: userId,
        ownerType: "personal",
        ownerUserId: userId,
        ownerOrganizationId: null,
        type: "report",
        title: model ? `ملف شواهد الأداء الوظيفي (${model.roleAr})` : "ملف شواهد الأداء الوظيفي",
        status: "draft",
        currentVersionNumber: 0,
        metadata: {
          module: "TCH-EVID",
          packId,
          version: currentModelVersion,
          scopeKey: scope.scopeKey,
          scopeOrganizationId: scope.organizationId,
          academicYearId: scope.academicYearId,
          academicTermId: scope.academicTermId,
          assignmentId: scope.assignmentId,
          rolePackId: scope.rolePackId,
        },
      });
      targetWorkItemId = Number(insertedWork.insertId);
    }

    const payloadJson = {
      packId,
      version: currentModelVersion,
      scopeKey: scope.scopeKey,
      scopeOrganizationId: scope.organizationId,
      academicYearId: scope.academicYearId,
      academicTermId: scope.academicTermId,
      assignmentId: scope.assignmentId,
      rolePackId: scope.rolePackId,
      modelKey: scope.modelKey,
      ratings: normalizedRatings,
      assetLinks: normalizedLinks,
      estimate: coverage.estimate,
      rated: coverage.rated,
      total: coverage.total,
      coveredCriteriaCount: coverage.coveredCriteriaCount,
      coveragePercent: coverage.coveragePercent,
      supportingOnlyCount: coverage.supportingOnlyCount,
      verifiedCount: coverage.verifiedCount,
    };

    if (existingRecord && !preserveExistingAsHistorical) {
      await tx
        .update(schoolModuleRecords)
        .set({
          workItemId: targetWorkItemId,
          status:
            coverage.estimate !== null && coverage.coveredCriteriaCount > 0
              ? "complete"
              : "draft",
          revision: existingRecord.revision + 1,
          payloadJson,
        })
        .where(eq(schoolModuleRecords.id, existingRecord.id));
    } else {
      // Preserves any historical-version row untouched in DB (A37) while inserting a fresh row for the current version
      await tx.insert(schoolModuleRecords).values({
        moduleCode: "TCH-EVID",
        ownerType: "personal",
        ownerUserId: userId,
        organizationId: null,
        academicYearId: scope.academicYearId,
        academicTermId: scope.academicTermId,
        assignmentId: scope.assignmentId,
        creatorUserId: userId,
        assigneeUserId: userId,
        workItemId: targetWorkItemId,
        title: model ? `ملف شواهد الأداء الوظيفي (${model.roleAr})` : "ملف شواهد الأداء الوظيفي",
        status:
          coverage.estimate !== null && coverage.coveredCriteriaCount > 0
            ? "complete"
            : "draft",
        revision: 1,
        payloadJson,
      });
    }

    return { workItemId: targetWorkItemId, coverage };
  });

  // R74-E10 / R74-E11: Automatically stop gap reminders for any criterion gap now closed with valid execution proof
  if (txResult.coverage.coveredStandardKeys.length > 0) {
    await Promise.all(
      txResult.coverage.coveredStandardKeys.map(stdKey =>
        cancelContextualRemindersForTarget({
          targetType: "evidence_gap",
          targetId: `${scope.scopeKey}:${stdKey}`,
          userId,
          reason: "completed",
        }).catch(() => undefined),
      ),
    );
  }

  return {
    packId,
    version: currentModelVersion,
    currentModelVersion,
    scopeKey: scope.scopeKey,
    scope: {
      organizationId: scope.organizationId,
      academicYearId: scope.academicYearId,
      academicTermId: scope.academicTermId,
      assignmentId: scope.assignmentId,
      rolePackId: scope.rolePackId,
    },
    validationStatus: scope.validationStatus,
    officialScoringEnabled: scope.officialScoringEnabled,
    isHistoricalReadOnly: false,
    requiresExplicitMigration: false,
    archivedHistoricalRatings: null,
    estimate: txResult.coverage.estimate,
    rated: txResult.coverage.rated,
    total: txResult.coverage.total,
    coveragePercent: txResult.coverage.coveragePercent,
    selfRatingPercent: txResult.coverage.selfRatingPercent,
    coveredCriteriaCount: txResult.coverage.coveredCriteriaCount,
    supportingOnlyCount: txResult.coverage.supportingOnlyCount,
    verifiedCount: txResult.coverage.verifiedCount,
    verifiedPercent: txResult.coverage.verifiedPercent,
    metricsSummary: txResult.coverage.metricsSummary,
    ratings: normalizedRatings,
    assetLinks: normalizedLinks,
    workItemId: txResult.workItemId,
  };
}

import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  assets,
  assetStandardLinks,
  contentBlocks,
  memberships,
  notifications,
  organizations,
  workAssetLinks,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { getDb } from "./db";
import { auditLogs, users } from "../drizzle/schema";
import { uploadIntents } from "../drizzle/upload-intents";
import { workAssignments } from "../drizzle/school-modules";
import { captureAcademicContext } from "./account-db";
import { normalizeReportDraft, REPORT_TEMPLATE_OPTIONS, getReportTemplate, ReportDocumentValidationError } from "../shared/report-projection";
import { normalizePortfolioDraft, PortfolioValidationError } from "../shared/portfolio-projection";
import {
  isSupportingMaterialAssetMetadata,
  normalizeWorkAssetRole,
  type AssetScanStatus,
  type AssetVerificationStatus,
} from "../shared/evidence-readiness";
import {
  validateEvidenceForExecution,
  validateEvidenceUrl,
} from "../shared/performance-evidence-coverage";
import { getRolePack } from "../shared/role-pack-registry";
import { REPORT_IDENTITY_TEXT_LIMIT } from "../shared/report-appearance";
import {
  sanitizeModuleReportIdentity,
  stripForbiddenMinistryClaims,
} from "../shared/school-modules-contracts";
import {
  assertActiveAssignmentInTx,
  effectiveAssignmentStatus,
  isAssignmentWritableNow,
} from "./assignment-db";
import { hasActiveShareGrantForAsset, resolveRedactedShareGrantTitle } from "./share-grant-db";
import {
  canAccessConfidentialMinorWork,
  isConfidentialMinorWork,
} from "./specialist-privacy";

export function deriveAssetScanStatus(
  kind: string,
  intentState: string | null | undefined,
  tombstonedAt: Date | null | undefined,
): AssetScanStatus {
  if (kind !== "file") return "not_applicable";
  if (intentState === "ready" && !tombstonedAt) return "clean";
  if (intentState === "rejected" || intentState === "quarantined") return "rejected";
  return "pending";
}

export class AssetVerificationError extends Error {
  constructor(message: string, public readonly code: "FORBIDDEN" | "NOT_FOUND" | "BAD_REQUEST" = "FORBIDDEN") {
    super(message);
    this.name = "AssetVerificationError";
  }
}

export type WorkAccessMode = "read" | "write";
export type NewWorkItem = typeof workItems.$inferInsert;
export type NewAsset = typeof assets.$inferInsert;

type WorkRow = typeof workItems.$inferSelect;
type AssetRow = typeof assets.$inferSelect;
type MembershipRow = typeof memberships.$inferSelect;
type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export class WorkCopyValidationError extends Error {
  constructor(message = "تعذر نسخ هذا العمل لأن مسودته بصيغة غير صالحة أو غير مدعومة") {
    super(message);
    this.name = "WorkCopyValidationError";
  }
}

export class DomainValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainValidationError";
  }
}

function isSelfEvaluationModuleWork(work: { metadata: Record<string, unknown> | null }) {
  return work.metadata?.module === "self_evaluation";
}

export class WorkVersionConflictError extends Error {
  constructor() {
    super("Work version conflict");
    this.name = "WorkVersionConflictError";
  }
}

export type EvidenceRole = "supporting_material" | "execution_proof" | "impact_measurement";

export function normalizeEvidenceRole(
  role?: string | null,
  metadata?: unknown,
): EvidenceRole {
  if (isSupportingMaterialAssetMetadata(metadata)) {
    return "supporting_material";
  }
  if (role === "impact_measurement") return "impact_measurement";
  if (role === "execution_proof") return "execution_proof";
  return "supporting_material";
}

export type DuplicateAssetMatchReason = "url" | "sha256";

export class DuplicateAssetError extends Error {
  public readonly options = ["reuse", "create_separate"] as const;
  constructor(
    message: string,
    public readonly existingAssetId: number,
    public readonly existingTitle: string,
    public readonly matchReason: DuplicateAssetMatchReason,
  ) {
    super(message);
    this.name = "DuplicateAssetError";
  }
}

export function normalizeExternalUrlForDedupe(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.host.toLowerCase();
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    const searchParams = Array.from(parsed.searchParams.entries()).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    const query = searchParams.length > 0 ? `?${new URLSearchParams(searchParams).toString()}` : "";
    return `${protocol}//${host}${pathname}${query}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, "");
  }
}

export type DuplicateAssetCandidateRecord = {
  id: number;
  title: string;
  kind: string;
  ownerType: "personal" | "organization";
  ownerUserId: number | null;
  ownerOrganizationId: number | null;
  externalUrl: string | null;
  metadata: Record<string, unknown> | null;
};

/**
 * A53: Detects duplicate link URL or file sha256 strictly within the SAME ownership scope.
 * Never reveals or matches assets belonging to another user or another organization.
 */
export function findDuplicateAssetCandidate(
  existingAssets: readonly DuplicateAssetCandidateRecord[],
  candidate: {
    kind: "file" | "link" | "text";
    ownerType: "personal" | "organization";
    ownerUserId: number | null;
    ownerOrganizationId: number | null;
    externalUrl?: string | null;
    sha256?: string | null;
  },
): { asset: DuplicateAssetCandidateRecord; matchReason: DuplicateAssetMatchReason } | null {
  const normalizedUrl =
    candidate.kind === "link" ? normalizeExternalUrlForDedupe(candidate.externalUrl) : null;
  const normalizedSha =
    candidate.kind === "file" && typeof candidate.sha256 === "string" && candidate.sha256.trim()
      ? candidate.sha256.trim().toLowerCase()
      : null;

  if (!normalizedUrl && !normalizedSha) return null;

  for (const existing of existingAssets) {
    if (existing.ownerType !== candidate.ownerType) continue;
    if (candidate.ownerType === "personal") {
      if (existing.ownerUserId !== candidate.ownerUserId) continue;
    } else {
      if (existing.ownerOrganizationId !== candidate.ownerOrganizationId) continue;
    }

    if (normalizedUrl && existing.kind === "link") {
      const existingUrl = normalizeExternalUrlForDedupe(existing.externalUrl);
      if (existingUrl && existingUrl === normalizedUrl) {
        return { asset: existing, matchReason: "url" };
      }
    }

    if (normalizedSha && existing.kind === "file") {
      const existingSha =
        existing.metadata && typeof existing.metadata.sha256 === "string"
          ? existing.metadata.sha256.trim().toLowerCase()
          : null;
      if (existingSha && existingSha === normalizedSha) {
        return { asset: existing, matchReason: "sha256" };
      }
    }
  }
  return null;
}

export type AssetDeleteConflictReason =
  | "active_links_require_confirm"
  | "locked_approved_or_archived"
  | "stale_impact_changed";

export type AssetDeleteImpactSnapshot = {
  activeLinkIds: number[];
  activeWorkIds: number[];
  selfEvalBlockIds: number[];
  totalImpactCount: number;
};

/**
 * A54: Pure concurrency check comparing live locked asset usages against the confirmation dialog snapshot.
 * If another session added/changed any link or self-evaluation reference after confirmation opened,
 * returns true so deletion aborts and prompts fresh confirmation.
 */
export function hasDeleteImpactChanged(
  live: AssetDeleteImpactSnapshot,
  expected?: {
    expectedActiveLinkIds?: readonly number[];
    expectedActiveWorkIds?: readonly number[];
    expectedSelfEvalBlockIds?: readonly number[];
    expectedImpactCount?: number;
  },
): boolean {
  if (!expected) return false;
  const sameIdSet = (actual: readonly number[], exp: readonly number[]) => {
    const a = Array.from(new Set(actual)).sort((x, y) => x - y);
    const b = Array.from(new Set(exp)).sort((x, y) => x - y);
    return a.length === b.length && a.every((v, i) => v === b[i]);
  };
  if (
    expected.expectedImpactCount !== undefined &&
    live.totalImpactCount !== expected.expectedImpactCount
  ) {
    return true;
  }
  if (
    expected.expectedActiveLinkIds !== undefined &&
    !sameIdSet(live.activeLinkIds, expected.expectedActiveLinkIds)
  ) {
    return true;
  }
  if (
    expected.expectedActiveWorkIds !== undefined &&
    !sameIdSet(live.activeWorkIds, expected.expectedActiveWorkIds)
  ) {
    return true;
  }
  if (
    expected.expectedSelfEvalBlockIds !== undefined &&
    !sameIdSet(live.selfEvalBlockIds, expected.expectedSelfEvalBlockIds)
  ) {
    return true;
  }
  return false;
}

export class AssetDeleteConflictError extends Error {
  constructor(
    message: string,
    public readonly conflictReason?: AssetDeleteConflictReason,
    public readonly currentImpact?: AssetDeleteImpactSnapshot,
  ) {
    super(message);
    this.name = "AssetDeleteConflictError";
  }
}

/** Bounded scan limit when counting historical work_versions referencing an asset. */
export const ASSET_USAGE_VERSION_SCAN_LIMIT = 500;

function getAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

async function activeMembership(userId: number, organizationId: number): Promise<MembershipRow | undefined> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [row] = await db
    .select({ membership: memberships })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(
      eq(organizations.status, "active"),
      eq(memberships.userId, userId),
      eq(memberships.organizationId, organizationId),
      eq(memberships.status, "active"),
    ))
    .limit(1);
  return row?.membership;
}

function canWriteOrganization(role: MembershipRow["role"]) {
  return role === "owner" || role === "admin" || role === "member";
}

function sameOwnershipScope(work: WorkRow, asset: AssetRow) {
  if (work.ownerType !== asset.ownerType) return false;
  if (work.ownerType === "personal") return work.ownerUserId === asset.ownerUserId;
  return Boolean(work.ownerOrganizationId && work.ownerOrganizationId === asset.ownerOrganizationId);
}

export async function assertWorkAccess(userId: number, workItemId: number, mode: WorkAccessMode = "read") {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [work] = await db.select().from(workItems).where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt))).limit(1);
  if (!work) return undefined;

  if (work.ownerType === "personal") {
    const allowed = work.ownerUserId === userId;
    return allowed ? work : undefined;
  }

  if (!work.ownerOrganizationId) return undefined;
  const membership = await activeMembership(userId, work.ownerOrganizationId);
  if (!membership) return undefined;
  if (isConfidentialMinorWork(work)) {
    const allowed = await canAccessConfidentialMinorWork(db, userId, work);
    if (!allowed) return undefined;
  }
  if (mode === "write") {
    if (isSelfEvaluationModuleWork(work)) {
      if (membership.role !== "owner" && membership.role !== "admin") return undefined;
    } else if (!canWriteOrganization(membership.role)) {
      return undefined;
    }
    if (work.assignmentId != null) {
      const [assignment] = await db
        .select()
        .from(workAssignments)
        .where(eq(workAssignments.id, work.assignmentId))
        .limit(1);
      if (
        !assignment ||
        assignment.organizationId !== work.ownerOrganizationId ||
        assignment.assigneeUserId !== userId ||
        !isAssignmentWritableNow(assignment)
      ) {
        return undefined;
      }
    }
  }
  return work;
}

export async function assertAssetAccess(userId: number, assetId: number, mode: WorkAccessMode = "read") {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [asset] = await db.select().from(assets).where(and(eq(assets.id, assetId), isNull(assets.deletedAt))).limit(1);
  if (!asset) return undefined;

  if (asset.ownerType === "personal") {
    const allowed = asset.ownerUserId === userId;
    return allowed ? asset : undefined;
  }

  if (!asset.ownerOrganizationId) return undefined;
  const membership = await activeMembership(userId, asset.ownerOrganizationId);
  if (membership) {
    if (mode === "write" && !canWriteOrganization(membership.role)) return undefined;
    return asset;
  }
  if (mode === "read") {
    const grant = await hasActiveShareGrantForAsset(db, userId, assetId, "personal_performance_reuse");
    if (grant) return asset;
  }
  return undefined;
}

export async function listWorkItemsForUser(userId: number, filter?: { academicYearId?: number; academicTermId?: number; unassigned?: boolean; assignmentId?: number }) {
  const db = await getDb();
  if (!db) return [];

  const memberOf = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(organizations.status, "active")));
  const organizationIds = memberOf.map(row => row.organizationId);

  const ownership = organizationIds.length > 0
    ? or(and(eq(workItems.ownerType, "personal"), eq(workItems.ownerUserId, userId)), and(eq(workItems.ownerType, "organization"), inArray(workItems.ownerOrganizationId, organizationIds)))
    : and(eq(workItems.ownerType, "personal"), eq(workItems.ownerUserId, userId));

  const rows = await db.select().from(workItems)
    .where(and(
      isNull(workItems.deletedAt),
      ownership,
      filter?.academicYearId ? eq(workItems.academicYearId, filter.academicYearId) : undefined,
      filter?.academicTermId ? eq(workItems.academicTermId, filter.academicTermId) : undefined,
      filter?.unassigned ? isNull(workItems.academicYearId) : undefined,
      filter?.assignmentId ? eq(workItems.assignmentId, filter.assignmentId) : undefined,
    ))
    .orderBy(desc(workItems.updatedAt));

  const visibleRows: WorkRow[] = [];
  for (const row of rows) {
    if (row.ownerType === "organization" && isConfidentialMinorWork(row)) {
      if (!(await canAccessConfidentialMinorWork(db, userId, row))) continue;
    }
    visibleRows.push(row);
  }
  return visibleRows;
}

/** Lock scope before a work/asset so revocation and writes serialize. */
async function lockWriteScope(
  tx: Transaction,
  userId: number,
  ownerType: "personal" | "organization",
  organizationId?: number | null,
  options?: { requireOrgAdmin?: boolean },
) {
  if (ownerType === "personal") {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    return Boolean(user);
  }
  if (!organizationId) return false;
  const [organization] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1).for("update");
  if (!organization || organization.status !== "active") return false;
  const [member] = await tx.select().from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.organizationId, organizationId), eq(memberships.status, "active"))).limit(1).for("update");
  if (!member) return false;
  if (options?.requireOrgAdmin) {
    return member.role === "owner" || member.role === "admin";
  }
  return canWriteOrganization(member.role);
}
async function assertWorkWriteInTx(tx: Transaction, userId: number, workItemId: number, preloadedHint?: WorkRow) {
  const hint = preloadedHint ?? (await tx.select().from(workItems).where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt))).limit(1))[0];
  if (!hint || (hint.ownerType === "personal" && hint.ownerUserId !== userId)) return undefined;
  const requireOrgAdmin = hint.ownerType === "organization" && isSelfEvaluationModuleWork(hint);
  if (!await lockWriteScope(tx, userId, hint.ownerType, hint.ownerOrganizationId, { requireOrgAdmin })) return undefined;
  const [work] = await tx.select().from(workItems).where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt))).limit(1).for("update");
  if (!work || work.ownerType !== hint.ownerType || work.ownerUserId !== hint.ownerUserId || work.ownerOrganizationId !== hint.ownerOrganizationId) return undefined;
  if (work.ownerType === "organization" && isSelfEvaluationModuleWork(work) && !requireOrgAdmin) return undefined;
  if (work.ownerType === "organization" && isConfidentialMinorWork(work)) {
    if (!(await canAccessConfidentialMinorWork(tx, userId, work))) return undefined;
  }
  if (work.assignmentId != null) {
    await assertActiveAssignmentInTx(tx, userId, {
      assignmentId: work.assignmentId,
      organizationId: work.ownerOrganizationId,
      ownerType: work.ownerType,
    });
  }
  return work;
}

async function withWorkWrite<T>(userId: number, workItemId: number, operation: (tx: Transaction, work: WorkRow) => Promise<T>) {
  const db = await getDb(); if (!db) throw new Error("Database not available");
  const [hint] = await db.select().from(workItems).where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt))).limit(1);
  if (!hint || (hint.ownerType === "personal" && hint.ownerUserId !== userId)) return undefined;
  return db.transaction(async tx => {
    const work = await assertWorkWriteInTx(tx, userId, workItemId, hint);
    if (!work) return undefined;
    return operation(tx, work);
  });
}

export async function createWorkItemForUser(userId: number, input: {
  title: string; type: "report" | "portfolio"; ownerType?: "personal" | "organization"; organizationId?: number;
  academicYearId?: number; academicTermId?: number; assignmentId?: number;
}) {
  const db = await getDb(); if (!db) throw new Error("Database not available");
  const ownerType = input.ownerType ?? "personal";
  const id = await db.transaction(async tx => {
    if (!await lockWriteScope(tx, userId, ownerType, input.organizationId)) throw new Error("Organization write access denied");
    if (input.assignmentId !== undefined) {
      await assertActiveAssignmentInTx(tx, userId, {
        assignmentId: input.assignmentId,
        organizationId: input.organizationId ?? null,
        ownerType,
      });
    }
    const scopeKey = ownerType === "personal" ? `personal:${userId}` : `organization:${input.organizationId}`;
    const academicContext = await captureAcademicContext(tx, scopeKey, input.academicYearId, input.academicTermId);
    const value: NewWorkItem = {
      creatorUserId: userId, ownerType, ownerUserId: ownerType === "personal" ? userId : null,
      ownerOrganizationId: ownerType === "organization" ? input.organizationId! : null,
      type: input.type, title: input.title, status: "draft", currentVersionNumber: 0,
      academicYearId: input.academicYearId ?? null, academicTermId: input.academicTermId ?? null,
      assignmentId: input.assignmentId ?? null,
      academicContext,
    };
    const [inserted] = await tx.insert(workItems).values(value); return Number(inserted.insertId);
  });
  return getWorkItemForUser(userId, id);
}

export async function getWorkItemForUser(userId: number, workItemId: number) {
  const work = await assertWorkAccess(userId, workItemId, "read");
  if (!work) return undefined;
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const linkedAssets = await db
    .select({
      id: assets.id,
      title: assets.title,
      kind: assets.kind,
      mimeType: assets.mimeType,
      ownerType: assets.ownerType,
      ownerUserId: assets.ownerUserId,
      ownerOrganizationId: assets.ownerOrganizationId,
      role: workAssetLinks.role,
      caption: workAssetLinks.caption,
      observedAt: workAssetLinks.observedAt,
      verificationStatus: workAssetLinks.verificationStatus,
      verifiedByUserId: workAssetLinks.verifiedByUserId,
      verifiedAt: workAssetLinks.verifiedAt,
      verificationNote: workAssetLinks.verificationNote,
    })
    .from(workAssetLinks)
    .innerJoin(assets, eq(workAssetLinks.assetId, assets.id))
    .where(and(eq(workAssetLinks.workItemId, workItemId), isNull(assets.deletedAt)));

  const linkedAssetIds = linkedAssets.map(a => a.id);
  const intentRows = linkedAssetIds.length > 0
    ? await db
        .select({
          assetId: uploadIntents.assetId,
          state: uploadIntents.state,
          tombstonedAt: uploadIntents.tombstonedAt,
        })
        .from(uploadIntents)
        .where(inArray(uploadIntents.assetId, linkedAssetIds))
    : [];
  const intentByAssetId = new Map<number, { state: string; tombstonedAt: Date | null }>();
  for (const intent of intentRows) {
    if (intent.assetId && !intentByAssetId.has(intent.assetId)) {
      intentByAssetId.set(intent.assetId, { state: intent.state, tombstonedAt: intent.tombstonedAt });
    }
  }

  const verifierIds = Array.from(
    new Set(
      linkedAssets
        .map(a => a.verifiedByUserId)
        .filter((id): id is number => typeof id === "number" && id > 0),
    ),
  );
  const verifierRows = verifierIds.length > 0
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, verifierIds))
    : [];
  const verifierNameById = new Map(verifierRows.map(u => [u.id, u.name]));

  const visibleAssets = [];
  for (const linkedAsset of linkedAssets) {
    const sameScope = sameOwnershipScope(work, linkedAsset as unknown as AssetRow);
    let shareGrant: Awaited<ReturnType<typeof hasActiveShareGrantForAsset>> | undefined;
    if (!sameScope && work.ownerType === "personal" && work.ownerUserId === userId && linkedAsset.ownerType === "organization") {
      shareGrant = await hasActiveShareGrantForAsset(db, userId, linkedAsset.id, "personal_performance_reuse");
    }
    if (sameScope || shareGrant) {
      const intent = intentByAssetId.get(linkedAsset.id);
      if (await assertAssetAccess(userId, linkedAsset.id, "read")) {
        visibleAssets.push({
          id: linkedAsset.id,
          title: shareGrant
            ? resolveRedactedShareGrantTitle(shareGrant.sanitizedTitle, "شاهد مدرسي مأذون")
            : linkedAsset.title,
          kind: linkedAsset.kind,
          mimeType: linkedAsset.mimeType,
          role: normalizeWorkAssetRole(linkedAsset.role),
          rawRole: linkedAsset.role,
          caption: linkedAsset.caption,
          observedAt: linkedAsset.observedAt ? linkedAsset.observedAt.toISOString() : null,
          scanStatus: deriveAssetScanStatus(linkedAsset.kind, intent?.state, intent?.tombstonedAt),
          verificationStatus: (linkedAsset.verificationStatus ?? "pending_review") as AssetVerificationStatus,
          verifiedByUserId: linkedAsset.verifiedByUserId ?? null,
          verifiedByName: linkedAsset.verifiedByUserId ? (verifierNameById.get(linkedAsset.verifiedByUserId) ?? null) : null,
          verifiedAt: linkedAsset.verifiedAt ? linkedAsset.verifiedAt.toISOString() : null,
          verificationNote: linkedAsset.verificationNote ?? null,
          viaShareGrant: Boolean(shareGrant),
          piiStripped: shareGrant ? true : undefined,
        });
      }
    }
  }
  const visibleIds = visibleAssets.map(asset => asset.id);
  const standards = visibleIds.length ? await db
    .selectDistinct({ id: assetStandardLinks.standardVersionId })
    .from(assetStandardLinks)
    .where(inArray(assetStandardLinks.assetId, visibleIds)) : [];

  let assignmentInfo: {
    id: number;
    rolePackId: string;
    rolePackTitleAr: string;
    title: string | null;
    decisionRef: string | null;
    assigneeUserId: number;
    startsAt: Date;
    endsAt: Date;
    status: string;
    effectiveStatus: string;
    writable: boolean;
  } | null = null;
  if (work.assignmentId != null) {
    const [assignmentRow] = await db
      .select()
      .from(workAssignments)
      .where(eq(workAssignments.id, work.assignmentId))
      .limit(1);
    if (assignmentRow) {
      const now = new Date();
      assignmentInfo = {
        id: assignmentRow.id,
        rolePackId: assignmentRow.rolePackId,
        rolePackTitleAr: getRolePack(assignmentRow.rolePackId)?.titleAr ?? assignmentRow.rolePackId,
        title: assignmentRow.title,
        decisionRef: assignmentRow.decisionRef,
        assigneeUserId: assignmentRow.assigneeUserId,
        startsAt: assignmentRow.startsAt,
        endsAt: assignmentRow.endsAt,
        status: assignmentRow.status,
        effectiveStatus: effectiveAssignmentStatus(assignmentRow, now),
        writable: assignmentRow.assigneeUserId === userId && isAssignmentWritableNow(assignmentRow, now),
      };
    }
  }

  // `viewerIsCreator` & `viewerCanWrite` let the UI match server-side authorization rules accurately.
  const viewerCanWrite = Boolean(await assertWorkAccess(userId, workItemId, "write"));
  return {
    ...work,
    assets: visibleAssets,
    linkedStandardsCount: standards.length,
    assignment: assignmentInfo,
    viewerIsCreator: work.creatorUserId === userId,
    viewerCanWrite,
  };
}

export async function updateWorkItemForUser(
  userId: number,
  workItemId: number,
  patch: { title?: string; academicYearId?: number | null; academicTermId?: number | null },
) {
  const updated = await withWorkWrite(userId, workItemId, async (tx, work) => {
    if (work.status === "archived") throw new WorkVersionConflictError();
    const updates: Partial<NewWorkItem> = {};
    if (patch.title !== undefined) updates.title = patch.title;
    if (patch.academicYearId !== undefined || patch.academicTermId !== undefined) {
      const scopeKey = work.ownerType === "personal"
        ? `personal:${work.ownerUserId}`
        : `organization:${work.ownerOrganizationId}`;
      const nextYearId = patch.academicYearId !== undefined ? patch.academicYearId : work.academicYearId;
      let nextTermId: number | null;
      if (patch.academicTermId !== undefined) {
        nextTermId = patch.academicTermId;
      } else if (patch.academicYearId === null || patch.academicYearId !== work.academicYearId) {
        nextTermId = null;
      } else {
        nextTermId = work.academicTermId;
      }
      const academicContext = await captureAcademicContext(
        tx,
        scopeKey,
        nextYearId ?? undefined,
        nextTermId ?? undefined,
      );
      updates.academicYearId = nextYearId ?? null;
      updates.academicTermId = nextTermId ?? null;
      updates.academicContext = academicContext;
    }
    if (Object.keys(updates).length > 0) {
      await tx.update(workItems).set(updates).where(eq(workItems.id, workItemId));
    }
    return true;
  });
  return updated ? getWorkItemForUser(userId, workItemId) : undefined;
}

export class WorkArchiveAccessError extends Error {
  constructor(message = "لا تملك صلاحية أرشفة هذا العمل") {
    super(message);
    this.name = "WorkArchiveAccessError";
  }
}

export class WorkArchiveConflictError extends Error {
  constructor(message = "لا يمكن أرشفة العمل في حالته الحالية") {
    super(message);
    this.name = "WorkArchiveConflictError";
  }
}

export async function archiveWorkItemForUser(
  actorUserId: number,
  workItemId: number,
  options?: { reason?: string },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const archived = await db.transaction(async tx => {
    const [work] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (!work) return false;

    if (work.ownerType === "personal") {
      const personalOwnerId = work.ownerUserId ?? work.creatorUserId;
      if (personalOwnerId !== actorUserId) {
        throw new WorkArchiveAccessError("فقط مالك العمل الشخصي يمكنه أرشفته");
      }
    } else if (work.ownerOrganizationId) {
      const [org] = await tx
        .select({ id: organizations.id, status: organizations.status })
        .from(organizations)
        .where(eq(organizations.id, work.ownerOrganizationId))
        .limit(1)
        .for("update");
      if (!org || org.status !== "active") {
        throw new WorkArchiveAccessError("المدرسة المالكة للعمل غير نشطة");
      }
      const [member] = await tx
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, actorUserId),
            eq(memberships.organizationId, work.ownerOrganizationId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1)
        .for("update");
      if (!member || (member.role !== "owner" && member.role !== "admin")) {
        throw new WorkArchiveAccessError("أرشفة الأعمال المدرسية مقتصرة على مدير المدرسة أو المالك المفوض");
      }
    } else {
      throw new WorkArchiveAccessError();
    }

    if (work.status === "archived") {
      throw new WorkArchiveConflictError("العمل مؤرشف مسبقًا");
    }
    if (work.status !== "approved") {
      throw new WorkArchiveConflictError("لا يمكن أرشفة العمل قبل اعتماده؛ اعتمد النسخة أولًا ثم أرشف العمل.");
    }

    const now = new Date();
    const cleanReason = options?.reason?.trim() || null;
    const nextMetadata: Record<string, unknown> = {
      ...(work.metadata && typeof work.metadata === "object" && !Array.isArray(work.metadata)
        ? work.metadata
        : {}),
      archivedAt: now.toISOString(),
      archivedByUserId: actorUserId,
      archiveReason: cleanReason,
    };

    // Preserve ALL immutable work_versions, reviews, outputs, and asset links untouched.
    await tx
      .update(workItems)
      .set({
        status: "archived",
        metadata: nextMetadata,
      })
      .where(and(eq(workItems.id, workItemId), eq(workItems.status, "approved")));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "work.archived",
      resourceType: "work_item",
      resourceId: String(workItemId),
      metadata: {
        ownerType: work.ownerType,
        organizationId: work.ownerOrganizationId ?? null,
        previousStatus: work.status,
        currentVersionNumber: work.currentVersionNumber,
        reason: cleanReason,
        archivedAt: now.toISOString(),
      },
    });

    return true;
  });

  if (!archived) return undefined;
  return getWorkItemForUser(actorUserId, workItemId);
}

export async function softDeleteWorkItemForUser(userId: number, workItemId: number) {
  return Boolean(await withWorkWrite(userId, workItemId, async (tx, work) => {
    // Approved/archived works cannot be soft-deleted casually, and plain school members
    // can only delete their own unapproved drafts (school owner/admin may manage org drafts).
    if (work.status === "approved" || work.status === "archived") return false;
    if (work.ownerType === "organization" && work.creatorUserId !== userId && work.ownerOrganizationId) {
      const [member] = await tx
        .select({ role: memberships.role })
        .from(memberships)
        .where(and(
          eq(memberships.userId, userId),
          eq(memberships.organizationId, work.ownerOrganizationId),
          eq(memberships.status, "active"),
        ))
        .limit(1);
      if (!member || (member.role !== "owner" && member.role !== "admin")) return false;
    }
    await tx.update(workItems).set({ deletedAt: new Date() }).where(eq(workItems.id, workItemId));
    return true;
  }));
}

// A cross-owner copy starts a new document from a template in the SERS catalogue.
// Frozen school field definitions, as well as their values, may contain personal information.
export function sanitizeCopiedDraftForPersonalScope(
  type: "report" | "portfolio",
  rawBlockData: Record<string, unknown> | undefined,
): { blockType: "report_document" | "portfolio_document"; data: Record<string, unknown> } | undefined {
  if (!rawBlockData) return undefined;
  const nowIso = new Date().toISOString();
  if (type === "report") {
    let normalized: ReturnType<typeof normalizeReportDraft>;
    try {
      normalized = normalizeReportDraft(rawBlockData);
    } catch (error) {
      if (error instanceof ReportDocumentValidationError) throw new WorkCopyValidationError();
      throw error;
    }
    const catalogueId = REPORT_TEMPLATE_OPTIONS.find(option => option.id === normalized.templateId)?.id ?? "custom";
    const template = getReportTemplate(catalogueId);
    return {
      blockType: "report_document",
      data: {
        schemaVersion: normalized.schemaVersion,
        templateId: template.id,
        templateVersionId: `${template.id}@${template.version}`,
        fieldDefinitions: template.fields,
        themeId: normalized.themeId,
        fontFamily: normalized.fontFamily,
        fields: {},
        evidenceAssetIds: [],
        revision: 1,
        updatedAt: nowIso,
      },
    };
  }
  let normalizedPortfolio: ReturnType<typeof normalizePortfolioDraft>;
  try {
    // Validate the old draft before creating a fresh personal portfolio.
    normalizedPortfolio = normalizePortfolioDraft({
      schemaVersion: 1,
      revision: 1,
      introduction: rawBlockData.introduction,
      entries: [],
    });
  } catch (error) {
    if (error instanceof PortfolioValidationError) throw new WorkCopyValidationError();
    throw error;
  }
  return {
    blockType: "portfolio_document",
    data: {
      schemaVersion: normalizedPortfolio.schemaVersion,
      revision: 1,
      introduction: "",
      entries: [],
      updatedAt: nowIso,
    },
  };
}

/**
 * Copies the caller's OWN work structure/draft into an independent personal draft
 * (`O003`, proposed policy), leaving school versions, approvals, outputs, and
 * organization-scoped evidence untouched in the original school workspace.
 *
 * Server-side rules (review finding M1/L8):
 * - Only the work's author (`creatorUserId`) may copy it; school members cannot
 *   harvest colleagues' work. For school works the author must still be an active
 *   writer (owner/admin/member) of that active school; `reviewer` role is excluded.
 * - Self-evaluation cycles are institutional and are never copied.
 * - The locked row must still match the scope that was authorized.
 * - Idempotent: a repeated request returns the existing live personal copy.
 */
export async function copyWorkToPersonalForUser(userId: number, sourceWorkItemId: number) {
  const readable = await assertWorkAccess(userId, sourceWorkItemId, "read");
  if (!readable) return undefined;
  if (
    readable.ownerType !== "organization" ||
    readable.creatorUserId !== userId ||
    isSelfEvaluationModuleWork(readable) ||
    isConfidentialMinorWork(readable)
  ) {
    return undefined;
  }
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const newWorkId = await db.transaction(async tx => {
    if (!await lockWriteScope(tx, userId, "personal", null)) return undefined;
    if (readable.ownerType === "organization") {
      if (!readable.ownerOrganizationId) return undefined;
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, readable.ownerOrganizationId))
        .limit(1)
        .for("update");
      if (!org || org.status !== "active") return undefined;
      const [member] = await tx
        .select()
        .from(memberships)
        .where(and(
          eq(memberships.userId, userId),
          eq(memberships.organizationId, readable.ownerOrganizationId),
          eq(memberships.status, "active"),
        ))
        .limit(1)
        .for("update");
      if (!member || !canWriteOrganization(member.role)) return undefined;
    }

    const [source] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, sourceWorkItemId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (
      !source ||
      source.ownerType !== readable.ownerType ||
      source.ownerUserId !== readable.ownerUserId ||
      source.ownerOrganizationId !== readable.ownerOrganizationId ||
      source.creatorUserId !== userId ||
      isSelfEvaluationModuleWork(source) ||
      isConfidentialMinorWork(source)
    ) {
      return undefined;
    }

    // Idempotency: the personal scope (user row) is locked above, so concurrent
    // double-submits serialize here and the second one reuses the first copy.
    const existingCopies = await tx
      .select({ id: workItems.id, metadata: workItems.metadata })
      .from(workItems)
      .where(and(
        eq(workItems.ownerType, "personal"),
        eq(workItems.ownerUserId, userId),
        eq(workItems.type, source.type),
        isNull(workItems.deletedAt),
      ));
    const existingCopy = existingCopies.find(row => row.metadata?.copiedFromWorkItemId === source.id);
    if (existingCopy) return existingCopy.id;

    const targetBlockType = source.type === "report" ? "report_document" : "portfolio_document";
    const [sourceBlock] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, source.id), eq(contentBlocks.blockType, targetBlockType)))
      .orderBy(asc(contentBlocks.id))
      .limit(1);

    const personalTitle = source.type === "report" ? "تقرير شخصي جديد" : "ملف إنجاز شخصي جديد";
    const [inserted] = await tx.insert(workItems).values({
      creatorUserId: userId,
      ownerType: "personal",
      ownerUserId: userId,
      ownerOrganizationId: null,
      type: source.type,
      title: personalTitle,
      status: "draft",
      currentVersionNumber: 0,
      academicYearId: null,
      academicTermId: null,
      academicContext: null,
      metadata: {
        copiedAsPersonalDraft: true,
        copiedFromWorkItemId: source.id,
        sourceOwnerType: source.ownerType,
      },
    });
    const createdId = Number(inserted.insertId);

    const sanitizedBlock = sanitizeCopiedDraftForPersonalScope(source.type, sourceBlock?.data);
    if (sanitizedBlock) {
      await tx.insert(contentBlocks).values({
        workItemId: createdId,
        blockType: sanitizedBlock.blockType,
        sortOrder: 0,
        data: sanitizedBlock.data,
      });
    }

    return createdId;
  });

  return newWorkId ? getWorkItemForUser(userId, newWorkId) : undefined;
}

export async function createWorkVersionForUser(userId: number, workItemId: number, snapshot: Record<string, unknown>, reason?: string) {
  return withWorkWrite(userId, workItemId, async (tx, work) => {
    // Self-evaluation cycles are not versioned/reviewed/shared through the generic
    // work pipeline (review finding L9); they are managed only by their own module.
    if (isSelfEvaluationModuleWork(work)) return undefined;
    if (work.status === "archived") throw new WorkVersionConflictError();
    const expectedVersion = work.currentVersionNumber;
    const nextVersion = expectedVersion + 1;
    // Approval belongs to the previous immutable version, never its successor.
    const updated = await tx.update(workItems).set({ currentVersionNumber: nextVersion, status: "draft" }).where(and(eq(workItems.id, workItemId), eq(workItems.currentVersionNumber, expectedVersion)));
    if (getAffectedRows(updated) !== 1) throw new WorkVersionConflictError();
    let assignmentSnapshot: Record<string, unknown> | undefined;
    if (work.assignmentId != null) {
      const [assignmentRow] = await tx
        .select()
        .from(workAssignments)
        .where(eq(workAssignments.id, work.assignmentId))
        .limit(1);
      if (assignmentRow) {
        assignmentSnapshot = {
          id: assignmentRow.id,
          rolePackId: assignmentRow.rolePackId,
          title: assignmentRow.title,
          decisionRef: assignmentRow.decisionRef,
          assigneeUserId: assignmentRow.assigneeUserId,
        };
      }
    }
    const inserted = await tx.insert(workVersions).values({ workItemId, versionNumber: nextVersion,
      createdByUserId: userId, snapshot: {
        ...snapshot,
        academicContext: work.academicContext,
        ...(assignmentSnapshot ? { assignment: assignmentSnapshot } : {}),
      }, reason: reason ?? null });
    return { id: Number(inserted[0].insertId), versionNumber: nextVersion };
  });
}

export async function listAssetsForUser(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const memberOf = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(organizations.status, "active")));
  const organizationIds = memberOf.map(row => row.organizationId);
  const ownership = organizationIds.length > 0
    ? or(and(eq(assets.ownerType, "personal"), eq(assets.ownerUserId, userId)), and(eq(assets.ownerType, "organization"), inArray(assets.ownerOrganizationId, organizationIds)))
    : and(eq(assets.ownerType, "personal"), eq(assets.ownerUserId, userId));
  const rows = await db
    .select({
      asset: assets,
      intentState: uploadIntents.state,
      intentTombstonedAt: uploadIntents.tombstonedAt,
      scanCompletedAt: uploadIntents.scanCompletedAt,
      scanEngineVersion: uploadIntents.scanEngineVersion,
    })
    .from(assets)
    .leftJoin(uploadIntents, eq(uploadIntents.assetId, assets.id))
    .where(and(isNull(assets.deletedAt), ownership))
    .orderBy(desc(assets.updatedAt));
  return rows.map(({ asset: row, intentState, intentTombstonedAt, scanCompletedAt, scanEngineVersion }) => ({
    id: row.id, title: row.title, kind: row.kind, ownerType: row.ownerType,
    ownerUserId: row.ownerUserId, ownerOrganizationId: row.ownerOrganizationId,
    mimeType: row.mimeType, fileSize: row.fileSize, createdAt: row.createdAt, updatedAt: row.updatedAt,
    externalUrl: row.kind === "link" && /^https?:\/\//i.test(row.externalUrl ?? "") ? row.externalUrl : null,
    metadata: row.kind === "text" && typeof row.metadata?.text === "string" ? { text: row.metadata.text } : null,
    ...(row.metadata?.materialRole === "supporting_material"
      ? { materialRole: "supporting_material" as const }
      : row.metadata?.materialRole === "impact_measurement"
        ? { materialRole: "impact_measurement" as const }
        : row.metadata?.materialRole === "execution_proof"
          ? { materialRole: "execution_proof" as const }
          : {}),
    ...(row.metadata?.countsAsExecutionProof === false ? { countsAsExecutionProof: false as const } : {}),
    scanStatus: deriveAssetScanStatus(row.kind, intentState, intentTombstonedAt),
    scanCompletedAt: scanCompletedAt ?? null,
    scanEngineVersion: scanEngineVersion ?? null,
  }));
}

export async function createAssetForUser(userId: number, input: {
  title: string;
  kind: "file" | "link" | "text";
  ownerType?: "personal" | "organization";
  organizationId?: number;
  storageKey?: string;
  externalUrl?: string;
  mimeType?: string;
  fileSize?: number;
  metadata?: Record<string, unknown>;
  duplicatePolicy?: "prompt" | "reuse" | "create_separate" | "allow";
  separateReason?: string;
  idempotencyKey?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const ownerType = input.ownerType ?? "personal";
  const duplicatePolicy = input.duplicatePolicy ?? "prompt";
  const cleanIdempotencyKey =
    typeof input.idempotencyKey === "string" && input.idempotencyKey.trim()
      ? input.idempotencyKey.trim().slice(0, 160)
      : null;
  const candidateSha =
    typeof input.metadata?.sha256 === "string" ? input.metadata.sha256.trim() : null;

  // F01 / K01: Enforce the EXACT same shared validation engine on server asset creation
  // so direct API calls or legacy sync cannot bypass UI URL/execution validation.
  if (input.kind === "link" && input.externalUrl) {
    const urlCheck = validateEvidenceUrl(input.externalUrl);
    if (!urlCheck.valid) {
      throw new DomainValidationError(urlCheck.reasonAr);
    }
  }
  if (
    input.kind === "text" &&
    input.metadata &&
    (input.metadata.materialRole === "execution_proof" || input.metadata.countsAsExecutionProof === true)
  ) {
    const textVal = typeof input.metadata.text === "string" ? input.metadata.text : input.title;
    const execCheck = validateEvidenceForExecution({
      type: "text",
      text: textVal,
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
      status: typeof input.metadata.status === "string" ? input.metadata.status : undefined,
    });
    if (!execCheck.eligibleForExecutionReadiness) {
      throw new DomainValidationError(execCheck.reasonsAr[0] || "محتوى الشاهد النصي لا يستوفي شروط دليل التنفيذ.");
    }
  }

  const id = await db.transaction(async tx => {
    if (!await lockWriteScope(tx, userId, ownerType, input.organizationId)) throw new Error("Organization write access denied");

    let nextMetadata: Record<string, unknown> | null = input.metadata ? { ...input.metadata } : null;
    if (cleanIdempotencyKey) {
      nextMetadata = { ...(nextMetadata ?? {}), idempotencyKey: cleanIdempotencyKey };
    }

    const sameScopeFilter =
      ownerType === "personal"
        ? and(eq(assets.ownerType, "personal"), eq(assets.ownerUserId, userId), isNull(assets.deletedAt))
        : and(
            eq(assets.ownerType, "organization"),
            eq(assets.ownerOrganizationId, input.organizationId!),
            isNull(assets.deletedAt),
          );

    // F08 / P2.2: Scoped server idempotency key — guarantees retry after mid-flight response drop returns
    // the exact existing asset ID in the same ownership scope with ZERO duplicate asset rows.
    if (cleanIdempotencyKey) {
      const scopedRows = await tx
        .select({ id: assets.id, metadata: assets.metadata })
        .from(assets)
        .where(and(sameScopeFilter, eq(assets.kind, input.kind)))
        .for("update");
      const existingIdempotent = scopedRows.find(row => {
        const meta =
          row.metadata && typeof row.metadata === "object"
            ? (row.metadata as Record<string, unknown>)
            : null;
        return meta?.idempotencyKey === cleanIdempotencyKey;
      });
      if (existingIdempotent) {
        return existingIdempotent.id;
      }
    }

    // A53: Same-scope duplicate detection for link URLs and file sha256 hashes (never crosses user/org boundaries)
    if (
      duplicatePolicy !== "allow" &&
      ((input.kind === "link" && input.externalUrl) || (input.kind === "file" && candidateSha))
    ) {
      const sameScopeRows = await tx
        .select({
          id: assets.id,
          title: assets.title,
          kind: assets.kind,
          ownerType: assets.ownerType,
          ownerUserId: assets.ownerUserId,
          ownerOrganizationId: assets.ownerOrganizationId,
          externalUrl: assets.externalUrl,
          metadata: assets.metadata,
        })
        .from(assets)
        .where(and(sameScopeFilter, eq(assets.kind, input.kind)))
        .for("update");

      const duplicate = findDuplicateAssetCandidate(sameScopeRows, {
        kind: input.kind,
        ownerType,
        ownerUserId: ownerType === "personal" ? userId : null,
        ownerOrganizationId: ownerType === "organization" ? input.organizationId! : null,
        externalUrl: input.externalUrl ?? null,
        sha256: candidateSha,
      });

      if (duplicate) {
        if (duplicatePolicy === "reuse") {
          return duplicate.asset.id;
        }
        if (duplicatePolicy === "create_separate") {
          const reason = input.separateReason?.trim() ?? "";
          if (!reason) {
            throw new DomainValidationError(
              "أدخل سبب إنشاء نسخة منفصلة من الشاهد الموجود أو اختر «إعادة استخدام الشاهد الموجود».",
            );
          }
          nextMetadata = {
            ...(nextMetadata ?? {}),
            separateDuplicateReason: reason,
            duplicateOfAssetId: duplicate.asset.id,
          };
        } else {
          throw new DuplicateAssetError(
            `هذا الشاهد موجود مسبقًا في نفس النطاق («${duplicate.asset.title}»). اختر «إعادة استخدام الشاهد الموجود» أو «إنشاء نسخة منفصلة بسبب».`,
            duplicate.asset.id,
            duplicate.asset.title,
            duplicate.matchReason,
          );
        }
      }
    }

    const value: NewAsset = { creatorUserId: userId, ownerType, ownerUserId: ownerType === "personal" ? userId : null,
      ownerOrganizationId: ownerType === "organization" ? input.organizationId! : null, title: input.title, kind: input.kind,
      storageKey: input.storageKey ?? null, externalUrl: input.externalUrl ?? null, mimeType: input.mimeType ?? null,
      fileSize: input.fileSize ?? null, metadata: nextMetadata };
    const [inserted] = await tx.insert(assets).values(value); return Number(inserted.insertId);
  });
  return assertAssetAccess(userId, id, "read");
}

export async function linkAssetToWorkInTx(
  tx: Transaction,
  userId: number,
  input: { workItemId: number; assetId: number; role?: string; caption?: string; observedAt?: Date | null },
) {
  const work = await assertWorkWriteInTx(tx, userId, input.workItemId);
  if (!work) return undefined;
  if (isSelfEvaluationModuleWork(work)) return undefined;
  const [asset] = await tx.select().from(assets).where(and(eq(assets.id, input.assetId), isNull(assets.deletedAt))).limit(1).for("update");
  if (!asset) return undefined;
  const sameScope = sameOwnershipScope(work, asset);
  const shareGrant =
    !sameScope &&
    work.ownerType === "personal" &&
    work.ownerUserId === userId &&
    asset.ownerType === "organization"
      ? await hasActiveShareGrantForAsset(tx, userId, asset.id, "personal_performance_reuse")
      : undefined;
  if (!sameScope && !shareGrant) return undefined;

  const isSupportingAsset = isSupportingMaterialAssetMetadata(asset.metadata);
  const role = isSupportingAsset
    ? "supporting_material"
    : input.role === "impact_measurement"
      ? "impact_measurement"
      : normalizeWorkAssetRole(input.role);
  const effectiveInputObservedAt = isSupportingAsset ? null : input.observedAt;
  if (effectiveInputObservedAt && Number.isNaN(effectiveInputObservedAt.getTime())) {
    throw new DomainValidationError("تاريخ الملاحظة أو التنفيذ غير صالح");
  }
  if (effectiveInputObservedAt && effectiveInputObservedAt.getTime() > Date.now()) {
    throw new DomainValidationError("لا يجوز أن يكون تاريخ الملاحظة أو التنفيذ في المستقبل");
  }
  const existingLinks = await tx
    .select()
    .from(workAssetLinks)
    .where(and(eq(workAssetLinks.workItemId, input.workItemId), eq(workAssetLinks.assetId, input.assetId)))
    .orderBy(asc(workAssetLinks.id))
    .for("update");
  const effectiveCaption =
    input.caption !== undefined
      ? (input.caption?.trim() ?? "")
      : (existingLinks[0]?.caption?.trim() ?? "");
  if ((role === "execution_proof" || role === "impact_measurement") && !effectiveCaption) {
    throw new DomainValidationError("أدخل وصفًا أو مسوغًا يوضح صلة شاهد التنفيذ بالعمل");
  }

  // F01 / K01 / A59: Enforce shared validation engine on server-side execution_proof linking
  if (role === "execution_proof" || role === "impact_measurement") {
    const assetMeta =
      asset.metadata && typeof asset.metadata === "object"
        ? (asset.metadata as Record<string, unknown>)
        : {};
    const assetText =
      typeof assetMeta.text === "string" && assetMeta.text.trim()
        ? assetMeta.text
        : effectiveCaption;
    const validation = validateEvidenceForExecution({
      type: asset.kind,
      link: asset.externalUrl ?? undefined,
      uploadedUrl: asset.externalUrl ?? undefined,
      storageKey: asset.storageKey ?? undefined,
      serverAssetId: asset.id,
      fileName: asset.kind === "file" ? asset.title : undefined,
      fileData: asset.kind === "file" && asset.storageKey ? `data:application/octet-stream;base64,ok` : null,
      artifactOrigin:
        asset.kind === "file" && asset.storageKey
          ? "owned_upload"
          : typeof assetMeta.artifactOrigin === "string"
            ? (assetMeta.artifactOrigin as
                | "owned_upload"
                | "platform_work"
                | "redacted_derivative"
                | "external_link"
                | "self_note")
            : undefined,
      text: assetText,
      materialRole: role,
      countsAsExecutionProof: true,
      applied: true,
      status: typeof assetMeta.status === "string" ? assetMeta.status : undefined,
      executionDate: effectiveInputObservedAt ? effectiveInputObservedAt.toISOString().slice(0, 10) : null,
    });
    if (!validation.eligibleForExecutionReadiness) {
      // P1.1: Allow valid external links & substantive notes to be SAVED as `pending_review`
      // (they remain 0 verified execution until verified or backed by an owned uploaded artifact),
      // while strictly blocking malformed URLs, future-intent plans, title-echo, withdrawn, or `?`.
      const softPendingReasons = new Set([
        "unverified_external_link",
        "self_declaration_only",
        "pending_human_verification",
      ]);
      const hasHardInvalidReason =
        validation.reasons.length === 0 ||
        validation.reasons.some(r => !softPendingReasons.has(r));
      if (hasHardInvalidReason) {
        throw new DomainValidationError(
          validation.reasonsAr[0] || "لا يمكن اعتماد هذا الأصل كدليل تنفيذ؛ أضف قرينة صالحة ومحتوى فعليًا.",
        );
      }
    }
  }

  if (existingLinks.length > 0) {
    const primary = existingLinks[0]!;
    const extraIds = existingLinks.slice(1).map(l => l.id);
    if (extraIds.length > 0) {
      await tx.delete(workAssetLinks).where(inArray(workAssetLinks.id, extraIds));
    }
    const nextObservedAt = isSupportingAsset
      ? null
      : (input.observedAt !== undefined ? input.observedAt : primary.observedAt);
    const nextCaption = input.caption !== undefined ? (input.caption ?? null) : primary.caption;
    const roleChanged = primary.role !== role;
    const captionChanged = nextCaption !== primary.caption;
    const observedChanged =
      (nextObservedAt?.getTime() ?? null) !== (primary.observedAt?.getTime() ?? null);
    await tx
      .update(workAssetLinks)
      .set({
        role,
        caption: nextCaption,
        observedAt: nextObservedAt ?? null,
        ...(roleChanged || observedChanged || captionChanged
          ? {
              verificationStatus: "pending_review",
              verifiedByUserId: null,
              verifiedAt: null,
              verificationNote: null,
            }
          : {}),
      })
      .where(eq(workAssetLinks.id, primary.id));
  } else {
    await tx.insert(workAssetLinks).values({
      workItemId: input.workItemId,
      assetId: input.assetId,
      role,
      caption: input.caption ?? null,
      observedAt: effectiveInputObservedAt ?? null,
      verificationStatus: "pending_review",
    });
  }
  return {
    success: true,
    workItemId: input.workItemId,
    assetId: input.assetId,
    role,
    viaShareGrant: Boolean(shareGrant),
  };
}

export async function linkAssetToWorkForUser(
  userId: number,
  input: { workItemId: number; assetId: number; role?: string; caption?: string; observedAt?: Date | null },
) {
  const db = await getDb(); if (!db) throw new Error("Database not available");
  return db.transaction(tx => linkAssetToWorkInTx(tx, userId, input));
}

export async function unlinkAssetFromWorkForUser(userId: number, input: { workItemId: number; assetId: number; role?: string }) {
  return Boolean(await withWorkWrite(userId, input.workItemId, async (tx, work) => {
    if (isSelfEvaluationModuleWork(work)) return false;
    if (input.role) {
      const normalized = normalizeWorkAssetRole(input.role);
      const roleCandidates = Array.from(new Set([input.role, normalized, ...(normalized === "supporting_material" ? ["evidence"] : [])]));
      await tx.delete(workAssetLinks).where(and(
        eq(workAssetLinks.workItemId, input.workItemId),
        eq(workAssetLinks.assetId, input.assetId),
        inArray(workAssetLinks.role, roleCandidates),
      ));
    } else {
      await tx.delete(workAssetLinks).where(and(
        eq(workAssetLinks.workItemId, input.workItemId),
        eq(workAssetLinks.assetId, input.assetId),
      ));
    }
    return true;
  }));
}

export async function verifyWorkAssetLinkForUser(
  actorUserId: number,
  input: {
    workItemId: number;
    assetId: number;
    decision: AssetVerificationStatus;
    note?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [work] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, input.workItemId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (!work) throw new AssetVerificationError("العمل غير موجود", "NOT_FOUND");
    if (work.ownerType !== "organization" || !work.ownerOrganizationId) {
      throw new AssetVerificationError(
        "التحقق البشري المؤسسي متاح لأعمال المدرسة فقط؛ الأعمال الشخصية تبقى تقييمًا ذاتيًا غير موثق مؤسسيًا",
        "FORBIDDEN",
      );
    }

    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, work.ownerOrganizationId))
      .limit(1)
      .for("update");
    if (!org || org.status !== "active") {
      throw new AssetVerificationError("المدرسة غير نشطة", "FORBIDDEN");
    }

    const [actorMembership] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, work.ownerOrganizationId),
          eq(memberships.userId, actorUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1)
      .for("update");
    if (
      !actorMembership ||
      !["owner", "admin", "reviewer"].includes(actorMembership.role)
    ) {
      throw new AssetVerificationError(
        "توثيق الشواهد متاح للمراجع أو مدير المدرسة أو مالكها فقط",
        "FORBIDDEN",
      );
    }

    const [asset] = await tx
      .select()
      .from(assets)
      .where(and(eq(assets.id, input.assetId), isNull(assets.deletedAt)))
      .limit(1)
      .for("update");
    if (!asset) throw new AssetVerificationError("الشاهد غير موجود", "NOT_FOUND");

    // BR01: prevent self-verification by work creator or asset uploader/creator.
    if (actorUserId === work.creatorUserId || actorUserId === asset.creatorUserId) {
      throw new AssetVerificationError(
        "لا يجوز للمعدّ أو منشئ الشاهد توثيق شاهده لنفسه (BR01)",
        "FORBIDDEN",
      );
    }

    const links = await tx
      .select()
      .from(workAssetLinks)
      .where(and(eq(workAssetLinks.workItemId, input.workItemId), eq(workAssetLinks.assetId, input.assetId)))
      .for("update");
    if (links.length === 0) {
      throw new AssetVerificationError("رابط الشاهد غير موجود لهذا العمل", "NOT_FOUND");
    }

    const now = new Date();
    const isReset = input.decision === "pending_review";
    await tx
      .update(workAssetLinks)
      .set({
        verificationStatus: input.decision,
        verifiedByUserId: isReset ? null : actorUserId,
        verifiedAt: isReset ? null : now,
        verificationNote: input.note?.trim() || null,
      })
      .where(and(eq(workAssetLinks.workItemId, input.workItemId), eq(workAssetLinks.assetId, input.assetId)));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "work_asset.verification_updated",
      resourceType: "work_asset_link",
      resourceId: `${input.workItemId}:${input.assetId}`,
      metadata: {
        workItemId: input.workItemId,
        assetId: input.assetId,
        decision: input.decision,
        note: input.note?.trim() || null,
      },
    });

    if (input.decision === "rejected_relevance" && work.creatorUserId !== actorUserId) {
      await tx
        .insert(notifications)
        .values({
          userId: work.creatorUserId,
          type: "asset_verification_rejected",
          dedupeKey: `work-asset:${input.workItemId}:${input.assetId}:rejected`,
          title: `تم رفض شاهد لعدم الصلة في: ${work.title}`,
          body: input.note?.trim() || asset.title,
          targetType: "work",
          targetId: String(work.id),
        })
        .onDuplicateKeyUpdate({ set: { readAt: null, createdAt: now } });
    }

    const [actorRow] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, actorUserId))
      .limit(1);

    return {
      workItemId: input.workItemId,
      assetId: input.assetId,
      verificationStatus: input.decision,
      verifiedByUserId: isReset ? null : actorUserId,
      verifiedByName: isReset ? null : (actorRow?.name ?? null),
      verifiedAt: isReset ? null : now.toISOString(),
      verificationNote: input.note?.trim() || null,
    };
  });
}

function snapshotReferencesAsset(snapshot: unknown, assetId: number): boolean {
  if (!snapshot || typeof snapshot !== "object") return false;
  const record = snapshot as Record<string, unknown>;
  if (Array.isArray(record.assets)) {
    for (const item of record.assets) {
      if (item && typeof item === "object" && (item as Record<string, unknown>).id === assetId) {
        return true;
      }
    }
  }
  const reportDraft = record.reportDraft;
  if (reportDraft && typeof reportDraft === "object") {
    const evidenceIds = (reportDraft as Record<string, unknown>).evidenceAssetIds;
    if (Array.isArray(evidenceIds) && evidenceIds.includes(assetId)) {
      return true;
    }
  }
  return false;
}

export type AssetUsageSummary = {
  assetId: number;
  activeLinks: Array<{
    linkId?: number;
    workItemId: number;
    workTitle: string;
    workType: string;
    workStatus: string;
    role: string;
  }>;
  historicalVersionCount: number;
  impactSnapshot: AssetDeleteImpactSnapshot;
};

export async function getAssetUsageForUser(userId: number, assetId: number): Promise<AssetUsageSummary | undefined> {
  const asset = await assertAssetAccess(userId, assetId, "read");
  if (!asset) return undefined;
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const memberOf = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(organizations.status, "active")));
  const organizationIds = memberOf.map(row => row.organizationId);
  const readableWorkScope = organizationIds.length > 0
    ? or(
      and(eq(workItems.ownerType, "personal"), eq(workItems.ownerUserId, userId)),
      and(eq(workItems.ownerType, "organization"), inArray(workItems.ownerOrganizationId, organizationIds)),
    )
    : and(eq(workItems.ownerType, "personal"), eq(workItems.ownerUserId, userId));

  const activeRows = await db
    .select({
      linkId: workAssetLinks.id,
      workItemId: workItems.id,
      workTitle: workItems.title,
      workType: workItems.type,
      workStatus: workItems.status,
      role: workAssetLinks.role,
    })
    .from(workAssetLinks)
    .innerJoin(workItems, eq(workAssetLinks.workItemId, workItems.id))
    .where(and(eq(workAssetLinks.assetId, assetId), isNull(workItems.deletedAt), readableWorkScope))
    .orderBy(desc(workItems.updatedAt));

  // Bounded scan (max ASSET_USAGE_VERSION_SCAN_LIMIT = 500 newest readable versions)
  const versionRows = await db
    .select({ snapshot: workVersions.snapshot })
    .from(workVersions)
    .innerJoin(workItems, eq(workVersions.workItemId, workItems.id))
    .where(and(isNull(workItems.deletedAt), readableWorkScope))
    .orderBy(desc(workVersions.id))
    .limit(ASSET_USAGE_VERSION_SCAN_LIMIT);

  let historicalVersionCount = 0;
  for (const row of versionRows) {
    if (snapshotReferencesAsset(row.snapshot, assetId)) {
      historicalVersionCount += 1;
    }
  }

  // Also include active Self-Evaluation cycles referencing `assetId` inside `self_evaluation_cycle` blocks
  const selfEvalRows = await db
    .select({
      blockId: contentBlocks.id,
      workItemId: workItems.id,
      workTitle: workItems.title,
      workType: workItems.type,
      workStatus: workItems.status,
      blockData: contentBlocks.data,
    })
    .from(contentBlocks)
    .innerJoin(workItems, eq(contentBlocks.workItemId, workItems.id))
    .where(and(
      eq(contentBlocks.blockType, "self_evaluation_cycle"),
      isNull(workItems.deletedAt),
      readableWorkScope,
    ));

  const selfEvalLinks: AssetUsageSummary["activeLinks"] = [];
  const selfEvalBlockIds: number[] = [];
  for (const row of selfEvalRows) {
    const assessments =
      row.blockData && typeof row.blockData === "object" && typeof (row.blockData as Record<string, unknown>).assessments === "object"
        ? ((row.blockData as Record<string, unknown>).assessments as Record<string, unknown>)
        : {};
    let referenced = false;
    for (const item of Object.values(assessments)) {
      const ids = item && typeof item === "object" ? (item as Record<string, unknown>).evidenceAssetIds : undefined;
      if (Array.isArray(ids) && ids.includes(assetId)) {
        referenced = true;
        break;
      }
    }
    if (referenced) {
      selfEvalBlockIds.push(row.blockId);
      selfEvalLinks.push({
        workItemId: row.workItemId,
        workTitle: row.workTitle,
        workType: row.workType,
        workStatus: row.workStatus,
        role: "self_evaluation_evidence",
      });
    }
  }

  const allActiveLinks = [...activeRows, ...selfEvalLinks];
  return {
    assetId,
    activeLinks: allActiveLinks,
    historicalVersionCount,
    impactSnapshot: {
      activeLinkIds: activeRows.map(r => r.linkId),
      activeWorkIds: Array.from(new Set(allActiveLinks.map(r => r.workItemId))),
      selfEvalBlockIds,
      totalImpactCount: activeRows.length + selfEvalBlockIds.length,
    },
  };
}

/**
 * Soft-delete an asset after checking active work links.
 * Never mutates immutable `work_versions` rows.
 * Only sets `assets.deletedAt`; upload-intent tombstones/legal-hold lifecycle
 * are intentionally left untouched so frozen references remain auditable.
 */
export async function deleteAssetForUser(
  userId: number,
  input: {
    id: number;
    unlinkActive?: boolean;
    expectedActiveLinkIds?: number[];
    expectedActiveWorkIds?: number[];
    expectedSelfEvalBlockIds?: number[];
    expectedImpactCount?: number;
  },
): Promise<{ deleted: true; unlinkedCount: number } | undefined> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [hint] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, input.id), isNull(assets.deletedAt)))
    .limit(1);
  if (!hint || (hint.ownerType === "personal" && hint.ownerUserId !== userId)) return undefined;

  return db.transaction(async tx => {
    if (!await lockWriteScope(tx, userId, hint.ownerType, hint.ownerOrganizationId)) return undefined;
    const [asset] = await tx
      .select()
      .from(assets)
      .where(and(eq(assets.id, input.id), isNull(assets.deletedAt)))
      .limit(1)
      .for("update");
    if (!asset || asset.ownerType !== hint.ownerType || asset.ownerUserId !== hint.ownerUserId || asset.ownerOrganizationId !== hint.ownerOrganizationId) {
      return undefined;
    }

    const activeLinks = await tx
      .select({
        linkId: workAssetLinks.id,
        workItemId: workItems.id,
        workStatus: workItems.status,
      })
      .from(workAssetLinks)
      .innerJoin(workItems, eq(workAssetLinks.workItemId, workItems.id))
      .where(and(eq(workAssetLinks.assetId, asset.id), isNull(workItems.deletedAt)))
      .for("update");

    const scopeWorkFilter =
      asset.ownerType === "personal"
        ? and(eq(workItems.ownerType, "personal"), eq(workItems.ownerUserId, userId))
        : and(eq(workItems.ownerType, "organization"), eq(workItems.ownerOrganizationId, asset.ownerOrganizationId!));

    const selfEvalCandidateRows = await tx
      .select({
        blockId: contentBlocks.id,
        blockData: contentBlocks.data,
        workItemId: workItems.id,
        workStatus: workItems.status,
      })
      .from(contentBlocks)
      .innerJoin(workItems, eq(contentBlocks.workItemId, workItems.id))
      .where(and(
        eq(contentBlocks.blockType, "self_evaluation_cycle"),
        isNull(workItems.deletedAt),
        scopeWorkFilter,
      ))
      .for("update");

    const matchingSelfEvalBlocks = selfEvalCandidateRows.filter(row => {
      const assessments =
        row.blockData && typeof row.blockData === "object" && typeof (row.blockData as Record<string, unknown>).assessments === "object"
          ? ((row.blockData as Record<string, unknown>).assessments as Record<string, unknown>)
          : {};
      return Object.values(assessments).some(item => {
        const ids = item && typeof item === "object" ? (item as Record<string, unknown>).evidenceAssetIds : undefined;
        return Array.isArray(ids) && ids.includes(asset.id);
      });
    });

    const currentImpact: AssetDeleteImpactSnapshot = {
      activeLinkIds: activeLinks.map(link => link.linkId),
      activeWorkIds: Array.from(
        new Set([
          ...activeLinks.map(link => link.workItemId),
          ...matchingSelfEvalBlocks.map(row => row.workItemId),
        ]),
      ),
      selfEvalBlockIds: matchingSelfEvalBlocks.map(row => row.blockId),
      totalImpactCount: activeLinks.length + matchingSelfEvalBlocks.length,
    };

    if ((activeLinks.length > 0 || matchingSelfEvalBlocks.length > 0) && !input.unlinkActive) {
      throw new AssetDeleteConflictError(
        "الشاهد مستخدم في أعمال أخرى. أكد فك الربط ثم الحذف.",
        "active_links_require_confirm",
        currentImpact,
      );
    }

    // A54: Concurrent link protection — if another session linked this asset after the delete confirmation opened, abort & demand re-confirmation.
    if (hasDeleteImpactChanged(currentImpact, input)) {
      throw new AssetDeleteConflictError(
        "تغيّرت الأعمال المرتبطة بهذا الشاهد أثناء الحذف؛ يُرجى مراجعة الأثر المحدّث وتأكيد الحذف مجددًا.",
        "stale_impact_changed",
        currentImpact,
      );
    }

    let unlinkedCount = 0;
    if ((activeLinks.length > 0 || matchingSelfEvalBlocks.length > 0) && input.unlinkActive) {
      const lockedLinks = activeLinks.filter(link => link.workStatus === "approved" || link.workStatus === "archived");
      const lockedSelfEval = matchingSelfEvalBlocks.filter(row => row.workStatus === "approved" || row.workStatus === "archived");
      if (lockedLinks.length > 0 || lockedSelfEval.length > 0) {
        throw new AssetDeleteConflictError(
          "لا يمكن حذف الشاهد لأنه مرتبط بعمل معتمد أو مؤرشف",
          "locked_approved_or_archived",
          currentImpact,
        );
      }
      if (activeLinks.length > 0) {
        const unlockedIds = activeLinks.map(link => link.linkId);
        await tx.delete(workAssetLinks).where(inArray(workAssetLinks.id, unlockedIds));
        unlinkedCount += unlockedIds.length;
      }
      for (const row of matchingSelfEvalBlocks) {
        const rawBlock = (row.blockData ?? {}) as Record<string, unknown>;
        const rawAssessments = (rawBlock.assessments ?? {}) as Record<string, Record<string, unknown>>;
        const nextAssessments: Record<string, Record<string, unknown>> = {};
        for (const [k, val] of Object.entries(rawAssessments)) {
          if (val && typeof val === "object" && Array.isArray(val.evidenceAssetIds)) {
            nextAssessments[k] = {
              ...val,
              evidenceAssetIds: val.evidenceAssetIds.filter((id: unknown) => id !== asset.id),
            };
          } else {
            nextAssessments[k] = val;
          }
        }
        const currentRev = typeof rawBlock.revision === "number" && Number.isInteger(rawBlock.revision) ? rawBlock.revision : 1;
        await tx
          .update(contentBlocks)
          .set({
            data: {
              ...rawBlock,
              revision: currentRev + 1,
              assessments: nextAssessments,
              updatedAt: new Date().toISOString(),
            },
          })
          .where(eq(contentBlocks.id, row.blockId));
        unlinkedCount += 1;
      }
    }

    await tx.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, asset.id));
    return { deleted: true as const, unlinkedCount };
  });
}

export async function listOrganizationsForUser(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      status: organizations.status,
      role: memberships.role,
      settings: organizations.settings,
    })
    .from(memberships)
    .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(organizations.status, "active")))
    .orderBy(organizations.name);

  return rows.map(row => {
    const settings =
      row.settings && typeof row.settings === "object" && !Array.isArray(row.settings)
        ? (row.settings as Record<string, unknown>)
        : null;
    const rawIdentity = settings?.reportIdentity;
    const reportIdentity =
      rawIdentity && typeof rawIdentity === "object" && !Array.isArray(rawIdentity)
        ? (sanitizeModuleReportIdentity(rawIdentity, row.name).reportIdentity ?? null)
        : null;
    const rawOffice =
      typeof settings?.educationOffice === "string"
        ? stripForbiddenMinistryClaims(settings.educationOffice).trim().slice(0, REPORT_IDENTITY_TEXT_LIMIT)
        : "";
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      role: row.role,
      reportIdentity,
      educationOffice: rawOffice || null,
    };
  });
}

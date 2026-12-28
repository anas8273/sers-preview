import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  assets,
  contentBlocks,
  memberships,
  organizations,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { uploadIntents } from "../drizzle/upload-intents";
import { diagnosticPairs, schoolModuleRecords, workAssignments } from "../drizzle/school-modules";
import { auditLogs, users } from "../drizzle/schema";
import { captureAcademicContext } from "./account-db";
import { getDb } from "./db";
import { REPORT_DOCUMENT_BLOCK } from "./work-report-draft-db";
import { normalizeReportDraft } from "../shared/report-projection";
import {
  computeAlternativeImprovementPlan,
  computeEtecDelta,
  computeEtecEstimatedScore100,
  computeSelfEvaluationSummary,
  ETEC_2026_ED2_FRAMEWORK_ID,
  ETEC_2026_ED2_TRACKS,
  ETEC_COMPLIANCE_8,
  ETEC_HISTORICAL_1447_V1_FRAMEWORK_ID,
  ETEC_HISTORICAL_1447_V1_PACK,
  ETEC_LEARNER_RIGHTS_5,
  evaluateEtecCompliance8,
  normalizeSelfEvaluationDraft,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  SelfEvaluationValidationError,
  type Etec2026TrackKey,
  type EtecCompliance8InputEntry,
  type ImprovementAction,
  type IndicatorAssessment,
  type SelfEvaluationCommitteeMember,
  type SelfEvaluationDraftData,
  type SelfEvaluationDomainKey,
  type SelfEvaluationFrozenSnapshot,
  type SelfEvaluationSchoolCategory,
  type SelfEvaluationSummary,
} from "../shared/self-evaluation";

export const SELF_EVALUATION_CYCLE_BLOCK = "self_evaluation_cycle";

export class SelfEvaluationAccessError extends Error {
  constructor(message = "لا تملك صلاحية الوصول إلى دورة التقويم الذاتي") {
    super(message);
    this.name = "SelfEvaluationAccessError";
  }
}

export class SelfEvaluationConflictError extends Error {
  constructor(message = "تغيرت دورة التقويم الذاتي في جلسة أخرى؛ حدّث الصفحة قبل الحفظ") {
    super(message);
    this.name = "SelfEvaluationConflictError";
  }
}

/**
 * School-owned self-evaluation cycles are institutional documents:
 * - Creating/deleting cycles, changing `schoolCategory`, and managing the official
 *   Self-Evaluation & Excellence Committee (`committeeMembers`) require school `owner`/`admin`.
 * - Active school members explicitly delegated onto `committeeMembers` (`userId`) by
 *   `owner`/`admin` can contribute indicator ratings, factual rationales, evidence links,
 *   and improvement actions (`R09` / `NEXT-19` / `O009`), while unassigned plain members have read-only access.
 */
function canManageSchoolSelfEvaluation(role: string) {
  return role === "owner" || role === "admin";
}

function getEditableDomain(draft: SelfEvaluationDraftData, userId: number, canManageCommittee: boolean) {
  if (canManageCommittee) return "all" as const;
  return draft.committeeMembers.find(member => member.userId === userId)?.assignedDomainKey ?? null;
}

function assertContributionInDomain(
  domain: SelfEvaluationDomainKey,
  current: SelfEvaluationDraftData,
  next: SelfEvaluationDraftData,
) {
  const outsideKeys = SELF_EVALUATION_INDICATORS.filter(ind => ind.domainKey !== domain).map(ind => ind.key);
  const outside = new Set(outsideKeys);
  const outsideActions = (draft: SelfEvaluationDraftData) =>
    draft.improvementActions.filter(action => outside.has(action.indicatorKey)).sort((a, b) => a.id.localeCompare(b.id));
  if (current.executiveSummary !== next.executiveSummary
      || outsideKeys.some(key => !isDeepStrictEqual(current.assessments[key], next.assessments[key]))
      || !isDeepStrictEqual(outsideActions(current), outsideActions(next))) {
    throw new SelfEvaluationAccessError("تقتصر مساهمتك على المؤشرات وإجراءات التحسين في المجال المسند إليك");
  }
}

function isSelfEvaluationWork(work: { type: string; metadata: Record<string, unknown> | null }) {
  return work.type === "portfolio" && work.metadata?.module === "self_evaluation";
}

function sameScope(
  cycleWork: { ownerType: string; ownerUserId: number | null; ownerOrganizationId: number | null },
  target: { ownerType: string; ownerUserId: number | null; ownerOrganizationId: number | null },
) {
  if (cycleWork.ownerType !== target.ownerType) return false;
  if (cycleWork.ownerType === "personal") return cycleWork.ownerUserId === target.ownerUserId;
  return Boolean(cycleWork.ownerOrganizationId && cycleWork.ownerOrganizationId === target.ownerOrganizationId);
}

async function lockWriteScope(
  tx: any,
  userId: number,
  ownerType: "personal" | "organization",
  organizationId?: number | null,
) {
  if (ownerType === "personal") {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    return Boolean(user);
  }
  if (!organizationId) return false;
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1).for("update");
  if (!org || org.status !== "active") return false;
  const [member] = await tx
    .select()
    .from(memberships)
    .where(and(
      eq(memberships.userId, userId),
      eq(memberships.organizationId, organizationId),
      eq(memberships.status, "active"),
    ))
    .limit(1)
    .for("update");
  return Boolean(member && canManageSchoolSelfEvaluation(member.role));
}

async function assertCycleReadAccess(userId: number, workItemId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [work] = await db
    .select()
    .from(workItems)
    .where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt)))
    .limit(1);
  if (!work || !isSelfEvaluationWork(work)) return undefined;
  if (work.ownerType === "personal") return work.ownerUserId === userId ? { ...work, viewerRole: "owner" as string } : undefined;
  if (!work.ownerOrganizationId) return undefined;
  const [member] = await db
    .select({ membership: memberships })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(
      eq(organizations.status, "active"),
      eq(memberships.userId, userId),
      eq(memberships.organizationId, work.ownerOrganizationId),
      eq(memberships.status, "active"),
    ))
    .limit(1);
  return member?.membership ? { ...work, viewerRole: member.membership.role } : undefined;
}

async function assertCycleWriteInTransaction(
  tx: any,
  userId: number,
  workItemId: number,
): Promise<{ work: typeof workItems.$inferSelect; canManageCommittee: boolean } | undefined> {
  const [hint] = await tx
    .select()
    .from(workItems)
    .where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt)))
    .limit(1);
  if (!hint || !isSelfEvaluationWork(hint)) return undefined;

  let canManageCommittee = false;
  if (hint.ownerType === "personal") {
    if (hint.ownerUserId !== userId) return undefined;
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    if (!user) return undefined;
    canManageCommittee = true;
  } else {
    if (!hint.ownerOrganizationId) return undefined;
    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, hint.ownerOrganizationId))
      .limit(1)
      .for("update");
    if (!org || org.status !== "active") return undefined;
    const [member] = await tx
      .select()
      .from(memberships)
      .where(and(
        eq(memberships.userId, userId),
        eq(memberships.organizationId, hint.ownerOrganizationId),
        eq(memberships.status, "active"),
      ))
      .limit(1)
      .for("update");
    if (!member) return undefined;
    canManageCommittee = canManageSchoolSelfEvaluation(member.role);
  }

  const [work] = await tx
    .select()
    .from(workItems)
    .where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt)))
    .limit(1)
    .for("update");
  if (
    !work ||
    !isSelfEvaluationWork(work) ||
    work.ownerType !== hint.ownerType ||
    work.ownerUserId !== hint.ownerUserId ||
    work.ownerOrganizationId !== hint.ownerOrganizationId
  ) {
    return undefined;
  }
  return { work, canManageCommittee };
}

/**
 * Verifies every referenced asset and linked action report belongs to the exact
 * same ownership scope. If a previously-linked same-scope asset or report was
 * later soft-deleted (`deletedAt !== null`), prunes the stale ID cleanly instead
 * of wedging future saves of the cycle (audit findings 1.2 & 1.3).
 */
async function sanitizeAndAssertReferencesSameScope(
  tx: any,
  cycleWork: { id: number; ownerType: string; ownerUserId: number | null; ownerOrganizationId: number | null },
  draft: SelfEvaluationDraftData,
): Promise<SelfEvaluationDraftData> {
  const allAssetIds = new Set<number>();
  for (const assessment of Object.values(draft.assessments)) {
    for (const assetId of assessment.evidenceAssetIds) allAssetIds.add(assetId);
  }
  for (const action of draft.improvementActions) {
    if (action.executionProofAssetId) allAssetIds.add(action.executionProofAssetId);
    if (action.postMeasureEvidenceAssetId) allAssetIds.add(action.postMeasureEvidenceAssetId);
  }
  const activeSameScopeAssets = new Set<number>();
  if (allAssetIds.size > 0) {
    const ids = Array.from(allAssetIds);
    const rows = await tx.select().from(assets).where(inArray(assets.id, ids));
    const map = new Map<number, any>(rows.map((r: any) => [r.id, r]));
    for (const id of ids) {
      const target = map.get(id);
      if (!target || !sameScope(cycleWork, target)) {
        throw new SelfEvaluationValidationError("أحد الشواهد المختارة غير متاح أو لا يتبع نفس مساحة الملكية");
      }
      if (!target.deletedAt) {
        activeSameScopeAssets.add(id);
      }
    }
  }

  const allWorkIds = Array.from(
    new Set(
      draft.improvementActions
        .map(a => a.linkedWorkItemId)
        .filter((id): id is number => typeof id === "number" && id > 0),
    ),
  );
  const activeSameScopeWorks = new Set<number>();
  if (allWorkIds.length > 0) {
    const rows = await tx.select().from(workItems).where(inArray(workItems.id, allWorkIds));
    const map = new Map<number, any>(rows.map((r: any) => [r.id, r]));
    for (const id of allWorkIds) {
      const target = map.get(id);
      if (!target || target.id === cycleWork.id || !sameScope(cycleWork, target)) {
        throw new SelfEvaluationValidationError("أحد أعمال التنفيذ المرتبطة غير متاح أو لا يتبع نفس مساحة الملكية");
      }
      if (!target.deletedAt) {
        activeSameScopeWorks.add(id);
      }
    }
  }

  const prunedAssessments: Record<string, IndicatorAssessment> = {};
  for (const [key, item] of Object.entries(draft.assessments)) {
    prunedAssessments[key] = {
      ...item,
      evidenceAssetIds: item.evidenceAssetIds.filter(id => activeSameScopeAssets.has(id)),
    };
  }
  const prunedActions = draft.improvementActions.map(item => ({
    ...item,
    linkedWorkItemId:
      item.linkedWorkItemId && activeSameScopeWorks.has(item.linkedWorkItemId) ? item.linkedWorkItemId : null,
    executionProofAssetId:
      item.executionProofAssetId && activeSameScopeAssets.has(item.executionProofAssetId) ? item.executionProofAssetId : null,
    postMeasureEvidenceAssetId:
      item.postMeasureEvidenceAssetId && activeSameScopeAssets.has(item.postMeasureEvidenceAssetId) ? item.postMeasureEvidenceAssetId : null,
  }));

  let sanitizedCommittee: SelfEvaluationCommitteeMember[] = draft.committeeMembers;
  if (cycleWork.ownerType === "personal") {
    if (prunedActions.some(a => a.assignmentId != null)) {
      throw new SelfEvaluationValidationError("لا يمكن ربط إجراء التحسين الشخصي بتكليف مدرسي");
    }
    sanitizedCommittee = draft.committeeMembers.map(m => ({ ...m, userId: null }));
  } else if (cycleWork.ownerOrganizationId) {
    const actionAssignmentIds = Array.from(
      new Set(prunedActions.map(a => a.assignmentId).filter((id): id is number => typeof id === "number" && id > 0)),
    );
    if (actionAssignmentIds.length > 0) {
      const assignmentRows = await tx
        .select({ id: workAssignments.id, organizationId: workAssignments.organizationId })
        .from(workAssignments)
        .where(inArray(workAssignments.id, actionAssignmentIds));
      const assignmentOrgById = new Map<number, number>(
        assignmentRows.map((r: any) => [r.id, r.organizationId]),
      );
      for (const aid of actionAssignmentIds) {
        if (assignmentOrgById.get(aid) !== cycleWork.ownerOrganizationId) {
          throw new SelfEvaluationValidationError(
            "التكليف المدرسي المحدد لإجراء التحسين غير موجود أو لا يتبع هذه المدرسة",
          );
        }
      }
    }
    const actionOwnerUserIds = Array.from(
      new Set(prunedActions.map(a => a.ownerUserId).filter((id): id is number => typeof id === "number" && id > 0)),
    );
    const committeeUserIds = Array.from(
      new Set(draft.committeeMembers.map(m => m.userId).filter((id): id is number => typeof id === "number" && id > 0)),
    );
    const allMemberCheckIds = Array.from(new Set([...committeeUserIds, ...actionOwnerUserIds]));
    if (allMemberCheckIds.length > 0) {
      const memberRows = await tx
        .select({ userId: memberships.userId, status: memberships.status })
        .from(memberships)
        .where(and(
          eq(memberships.organizationId, cycleWork.ownerOrganizationId),
          inArray(memberships.userId, allMemberCheckIds),
        ));
      const statusByUser = new Map<number, string>(memberRows.map((r: any) => [r.userId, r.status]));
      for (const uid of committeeUserIds) {
        if (!statusByUser.has(uid)) {
          throw new SelfEvaluationValidationError("أحد أعضاء لجنة التقويم المحددين لا ينتمي إلى هذه المدرسة");
        }
      }
      for (const uid of actionOwnerUserIds) {
        if (statusByUser.get(uid) !== "active") {
          throw new SelfEvaluationValidationError("مسؤول إجراء التحسين يجب أن يكون عضوًا نشطًا في المدرسة");
        }
      }
      sanitizedCommittee = draft.committeeMembers.map(m => ({
        ...m,
        userId: m.userId && statusByUser.get(m.userId) === "active" ? m.userId : null,
      }));
    }
  }

  return {
    ...draft,
    committeeMembers: sanitizedCommittee,
    assessments: prunedAssessments,
    improvementActions: prunedActions,
  };
}

export async function createSelfEvaluationCycleForUser(
  userId: number,
  input: {
    title: string;
    ownerType: "personal" | "organization";
    schoolCategory?: SelfEvaluationSchoolCategory;
    organizationId?: number;
    academicYearId?: number;
    academicTermId?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const workItemId = await db.transaction(async tx => {
    if (!await lockWriteScope(tx, userId, input.ownerType, input.organizationId)) {
      throw new SelfEvaluationAccessError("لا تملك صلاحية إنشاء دورة تقويم ذاتي في هذه المساحة");
    }
    const scopeKey = input.ownerType === "personal"
      ? `personal:${userId}`
      : `organization:${input.organizationId}`;
    const academicContext = await captureAcademicContext(tx, scopeKey, input.academicYearId, input.academicTermId);
    const initialDraft = normalizeSelfEvaluationDraft({
      schemaVersion: 2,
      frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
      schoolCategory: input.schoolCategory ?? "government",
      revision: 1,
      executiveSummary: "",
      assessments: {},
      improvementActions: [],
      updatedAt: new Date().toISOString(),
    });

    const [inserted] = await tx.insert(workItems).values({
      creatorUserId: userId,
      ownerType: input.ownerType,
      ownerUserId: input.ownerType === "personal" ? userId : null,
      ownerOrganizationId: input.ownerType === "organization" ? input.organizationId! : null,
      type: "portfolio",
      title: input.title.trim(),
      status: "draft",
      currentVersionNumber: 0,
      academicYearId: input.academicYearId ?? null,
      academicTermId: input.academicTermId ?? null,
      academicContext,
      metadata: {
        module: "self_evaluation",
        frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
      },
    });
    const id = Number(inserted.insertId);
    await tx.insert(contentBlocks).values({
      workItemId: id,
      blockType: SELF_EVALUATION_CYCLE_BLOCK,
      sortOrder: 0,
      data: initialDraft,
    });
    return id;
  });

  return getSelfEvaluationCycleForUser(userId, workItemId);
}

export async function listSelfEvaluationCyclesForUser(userId: number) {
  const db = await getDb();
  if (!db) return [];

  const memberOf = await db
    .select({ organizationId: memberships.organizationId, organizationName: organizations.name })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(
      eq(memberships.userId, userId),
      eq(memberships.status, "active"),
      eq(organizations.status, "active"),
    ));
  const orgNameMap = new Map<number, string>(memberOf.map(row => [row.organizationId, row.organizationName]));
  const organizationIds = memberOf.map(row => row.organizationId);

  const ownership = organizationIds.length > 0
    ? or(
      and(eq(workItems.ownerType, "personal"), eq(workItems.ownerUserId, userId)),
      and(eq(workItems.ownerType, "organization"), inArray(workItems.ownerOrganizationId, organizationIds)),
    )
    : and(eq(workItems.ownerType, "personal"), eq(workItems.ownerUserId, userId));

  const candidateWorks = await db
    .select()
    .from(workItems)
    .where(and(isNull(workItems.deletedAt), eq(workItems.type, "portfolio"), ownership))
    .orderBy(desc(workItems.updatedAt));

  const cycles = candidateWorks.filter(isSelfEvaluationWork);
  if (cycles.length === 0) return [];

  const blocks = await db
    .select()
    .from(contentBlocks)
    .where(and(
      inArray(contentBlocks.workItemId, cycles.map(c => c.id)),
      eq(contentBlocks.blockType, SELF_EVALUATION_CYCLE_BLOCK),
    ));
  const blockMap = new Map<number, Record<string, unknown>>(blocks.map(b => [b.workItemId, b.data]));

  return cycles.map(work => {
    const draft = normalizeSelfEvaluationDraft(blockMap.get(work.id));
    const summary = computeSelfEvaluationSummary(draft);
    return {
      id: work.id,
      title: work.title,
      ownerType: work.ownerType,
      ownerOrganizationId: work.ownerOrganizationId,
      organizationName: work.ownerOrganizationId ? (orgNameMap.get(work.ownerOrganizationId) ?? null) : null,
      academicContext: work.academicContext,
      updatedAt: work.updatedAt,
      summary,
    };
  });
}

export async function getSelfEvaluationCycleForUser(userId: number, workItemId: number) {
  const work = await assertCycleReadAccess(userId, workItemId);
  if (!work) return undefined;

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [block] = await db
    .select()
    .from(contentBlocks)
    .where(and(eq(contentBlocks.workItemId, workItemId), eq(contentBlocks.blockType, SELF_EVALUATION_CYCLE_BLOCK)))
    .orderBy(asc(contentBlocks.id))
    .limit(1);

  const rawDraft = normalizeSelfEvaluationDraft(block?.data);

  const referencedAssetIds = Array.from(
    new Set(
      Object.values(rawDraft.assessments).flatMap(item => item.evidenceAssetIds),
    ),
  );
  const liveAssetRows = referencedAssetIds.length > 0
    ? await db
      .select({
        id: assets.id,
        ownerType: assets.ownerType,
        ownerUserId: assets.ownerUserId,
        ownerOrganizationId: assets.ownerOrganizationId,
      })
      .from(assets)
      .where(and(inArray(assets.id, referencedAssetIds), isNull(assets.deletedAt)))
    : [];
  const liveAssetIds = new Set(
    liveAssetRows.filter(target => sameScope(work, target)).map(target => target.id),
  );

  const linkedWorkIds = Array.from(
    new Set(
      rawDraft.improvementActions
        .map(a => a.linkedWorkItemId)
        .filter((id): id is number => typeof id === "number" && id > 0),
    ),
  );
  const linkedWorkRows = linkedWorkIds.length > 0
    ? await db
      .select({ id: workItems.id, title: workItems.title, status: workItems.status, ownerType: workItems.ownerType, ownerUserId: workItems.ownerUserId, ownerOrganizationId: workItems.ownerOrganizationId })
      .from(workItems)
      .where(and(inArray(workItems.id, linkedWorkIds), isNull(workItems.deletedAt)))
    : [];
  const linkedWorks = linkedWorkRows
    .filter(target => sameScope(work, target))
    .map(target => ({ id: target.id, title: target.title, status: target.status }));
  const liveLinkedIds = new Set(linkedWorks.map(item => item.id));

  const sanitizedAssessments: Record<string, (typeof rawDraft.assessments)[string]> = {};
  for (const [k, item] of Object.entries(rawDraft.assessments)) {
    sanitizedAssessments[k] = {
      ...item,
      evidenceAssetIds: item.evidenceAssetIds.filter(id => liveAssetIds.has(id)),
    };
  }

  const draft: SelfEvaluationDraftData = {
    ...rawDraft,
    assessments: sanitizedAssessments,
    improvementActions: rawDraft.improvementActions.map(action => ({
      ...action,
      linkedWorkItemId: action.linkedWorkItemId && liveLinkedIds.has(action.linkedWorkItemId) ? action.linkedWorkItemId : null,
    })),
  };
  const summary = computeSelfEvaluationSummary(draft);
  const canManageCommittee =
    work.ownerType === "personal" || canManageSchoolSelfEvaluation(work.viewerRole);
  const editableDomain = getEditableDomain(draft, userId, canManageCommittee);
  const canEdit = editableDomain !== null && work.status !== "archived";

  const schoolMembers =
    canManageCommittee && work.ownerType === "organization" && work.ownerOrganizationId
      ? await db
          .select({
            userId: memberships.userId,
            name: users.name,
            role: memberships.role,
          })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(
            and(
              eq(memberships.organizationId, work.ownerOrganizationId),
              eq(memberships.status, "active"),
            ),
          )
          .orderBy(asc(users.name))
      : [];

  const schoolAssignments =
    work.ownerType === "organization" && work.ownerOrganizationId
      ? await db
          .select({
            id: workAssignments.id,
            title: workAssignments.title,
            rolePackId: workAssignments.rolePackId,
            assigneeUserId: workAssignments.assigneeUserId,
            assigneeName: users.name,
            status: workAssignments.status,
          })
          .from(workAssignments)
          .leftJoin(users, eq(users.id, workAssignments.assigneeUserId))
          .where(eq(workAssignments.organizationId, work.ownerOrganizationId))
          .orderBy(desc(workAssignments.createdAt))
      : [];

  return {
    work: {
      id: work.id,
      title: work.title,
      status: work.status,
      ownerType: work.ownerType,
      ownerOrganizationId: work.ownerOrganizationId,
      academicContext: work.academicContext,
      updatedAt: work.updatedAt,
    },
    canEdit,
    editableDomain,
    canManageCommittee,
    schoolMembers,
    schoolAssignments,
    draft,
    summary,
    linkedWorks,
  };
}

export async function saveSelfEvaluationCycleForUser(
  userId: number,
  input: {
    workItemId: number;
    expectedRevision: number;
    schoolCategory?: SelfEvaluationSchoolCategory;
    executiveSummary: string;
    committeeMembers?: SelfEvaluationCommitteeMember[];
    assessments: Record<string, IndicatorAssessment>;
    improvementActions: ImprovementAction[];
  },
): Promise<{ draft: SelfEvaluationDraftData; summary: SelfEvaluationSummary }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const access = await assertCycleWriteInTransaction(tx, userId, input.workItemId);
    if (!access) throw new SelfEvaluationAccessError();
    const { work, canManageCommittee } = access;
    if (work.status === "archived") throw new SelfEvaluationConflictError("لا يمكن تعديل دورة تقويم مؤرشفة");

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, SELF_EVALUATION_CYCLE_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const current = normalizeSelfEvaluationDraft(block?.data);
    const editableDomain = getEditableDomain(current, userId, canManageCommittee);
    if (editableDomain === null) {
      throw new SelfEvaluationAccessError();
    }
    if (current.revision !== input.expectedRevision) {
      throw new SelfEvaluationConflictError();
    }
    if (!canManageCommittee && input.schoolCategory && input.schoolCategory !== current.schoolCategory) {
      throw new SelfEvaluationAccessError("تغيير تصنيف المدرسة متاح لمالك المدرسة أو مديرها فقط");
    }

    const effectiveCommittee = canManageCommittee
      ? (input.committeeMembers ?? current.committeeMembers)
      : current.committeeMembers;

  const currentActionsById = new Map(current.improvementActions.map(a => [a.id, a]));
  const guardedActions = input.improvementActions.map(action => {
    const prev = currentActionsById.get(action.id);
    if (action.status === "closed") {
      const alreadyClosedWithProof =
        prev &&
        prev.status === "closed" &&
        prev.closureApproval &&
        prev.postMeasure !== null &&
        prev.postMeasure !== undefined &&
        prev.executionProofAssetId != null &&
        prev.postMeasureEvidenceAssetId != null &&
        prev.postMeasure === action.postMeasure &&
        prev.executionProofAssetId === action.executionProofAssetId &&
        prev.postMeasureEvidenceAssetId === action.postMeasureEvidenceAssetId;
      if (!alreadyClosedWithProof) {
        throw new SelfEvaluationValidationError(
          "لا يمكن إغلاق إجراء التحسين مباشرة عبر الحفظ؛ يلزم استيفاء القياس البعدي ودليليه ثم اعتماد الإغلاق من المراجع",
        );
      }
      return { ...action, closureApproval: prev.closureApproval };
    }
    return { ...action, closureApproval: null };
  });

    const validated = normalizeSelfEvaluationDraft(
      {
        schemaVersion: 2,
        frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
        schoolCategory: canManageCommittee ? (input.schoolCategory ?? current.schoolCategory) : current.schoolCategory,
        revision: current.revision + 1,
        executiveSummary: input.executiveSummary,
        committeeMembers: effectiveCommittee,
        assessments: input.assessments,
        improvementActions: guardedActions,
        updatedAt: new Date().toISOString(),
      },
      { strictValidation: true },
    );

    const normalized = await sanitizeAndAssertReferencesSameScope(tx, work, validated);
    if (editableDomain !== "all") {
      // getCycle omits references since deleted; compare the same live view under the write lock.
      const previous = await sanitizeAndAssertReferencesSameScope(tx, work, current);
      assertContributionInDomain(editableDomain, previous, normalized);
    }

    if (block) {
      await tx
        .update(contentBlocks)
        .set({ data: normalized, updatedAt: new Date() })
        .where(and(eq(contentBlocks.id, block.id), eq(contentBlocks.workItemId, input.workItemId)));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: SELF_EVALUATION_CYCLE_BLOCK,
        sortOrder: 0,
        data: normalized,
      });
    }
    await tx.update(workItems).set({ updatedAt: new Date() }).where(eq(workItems.id, input.workItemId));
    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "self_evaluation.saved",
      resourceType: "work_item",
      resourceId: String(input.workItemId),
      metadata: { revision: normalized.revision, ownerType: work.ownerType, organizationId: work.ownerOrganizationId ?? null },
    });

    return {
      draft: normalized,
      summary: computeSelfEvaluationSummary(normalized),
    };
  });
}

export function buildImprovementReportDraft(action: ImprovementAction) {
  const indicator = SELF_EVALUATION_INDICATORS.find(item => item.key === action.indicatorKey);
  const measureLines = [
    action.unit ? `وحدة القياس: ${action.unit}` : "",
    action.baseline !== null && action.baseline !== undefined ? `القياس القبلي (الأساس): ${action.baseline}${action.unit ? ` ${action.unit}` : ""}` : "",
    action.target !== null && action.target !== undefined ? `المستهدف: ${action.target}${action.unit ? ` ${action.unit}` : ""}` : "",
  ].filter(Boolean);
  return normalizeReportDraft({
    schemaVersion: 1,
    templateId: "program-report",
    themeId: "formal",
    fontFamily: "Cairo",
    fields: {
      subject: action.goal,
      field: indicator ? `${indicator.code} (${indicator.standardTitle}): ${indicator.title}` : "",
      objectives: [action.goal, ...measureLines].filter(Boolean).join("\n"),
      recommendations: [
        `الإجراء المخطط: ${action.action}`,
        action.ownerName && `مسؤول الخطة: ${action.ownerName}`,
        action.dueDate && `موعد الاستحقاق: ${action.dueDate}`,
        ...measureLines,
      ].filter(Boolean).join("\n"),
    },
    evidenceAssetIds: [],
  });
}

export async function createReportFromImprovementActionForUser(
  userId: number,
  input: {
    workItemId: number;
    expectedRevision?: number;
    actionId?: string;
    indicatorKey?: string;
    goal?: string;
    action?: string;
    unit?: string;
    baseline?: number | null;
    baselineTotal?: number | null;
    target?: number | null;
    targetTotal?: number | null;
    ownerUserId?: number | null;
    ownerName?: string;
    dueDate?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const access = await assertCycleWriteInTransaction(tx, userId, input.workItemId);
    if (!access) throw new SelfEvaluationAccessError();
    const { work, canManageCommittee } = access;
    if (work.status === "archived") throw new SelfEvaluationConflictError("لا يمكن تعديل دورة تقويم مؤرشفة");

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, SELF_EVALUATION_CYCLE_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    let current = normalizeSelfEvaluationDraft(block?.data);
    const editableDomain = getEditableDomain(current, userId, canManageCommittee);
    if (editableDomain === null) {
      throw new SelfEvaluationAccessError();
    }
    if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) {
      throw new SelfEvaluationConflictError();
    }

    let actionIndex = input.actionId
      ? current.improvementActions.findIndex(item => item.id === input.actionId)
      : -1;

    if (input.actionId && actionIndex === -1 && (!input.indicatorKey || !input.goal || !input.action)) {
      throw new SelfEvaluationValidationError("إجراء التحسين المطلوب غير موجود؛ احفظ الخطة أولًا");
    }

    if (actionIndex === -1) {
      if (!input.indicatorKey || !input.goal || !input.action) {
        throw new SelfEvaluationValidationError("أدخل بيانات إجراء التحسين كاملة");
      }
      if (input.ownerUserId != null) {
        if (work.ownerType !== "organization" || !work.ownerOrganizationId) {
          throw new SelfEvaluationValidationError("لا يمكن إسناد إجراء التحسين الشخصي لمستخدم آخر");
        }
        const [ownerMembership] = await tx
          .select({ status: memberships.status })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, work.ownerOrganizationId),
              eq(memberships.userId, input.ownerUserId),
              eq(memberships.status, "active"),
            ),
          )
          .limit(1);
        if (!ownerMembership) {
          throw new SelfEvaluationValidationError("مسؤول إجراء التحسين يجب أن يكون عضوًا نشطًا في المدرسة");
        }
      }
      let resolvedOwnerName = input.ownerName?.trim() || "";
      if (!resolvedOwnerName && input.ownerUserId) {
        const [ownerRow] = await tx
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, input.ownerUserId))
          .limit(1);
        resolvedOwnerName = ownerRow?.name || `مستخدم #${input.ownerUserId}`;
      }
      if (!resolvedOwnerName) resolvedOwnerName = "فريق التحسين";

      const baselineVal =
        input.baseline != null && input.baselineTotal && input.baselineTotal > 0
          ? Math.round((input.baseline / input.baselineTotal) * 1000) / 10
          : (input.baseline ?? null);
      const targetVal =
        input.target != null && input.targetTotal && input.targetTotal > 0
          ? Math.round((input.target / input.targetTotal) * 1000) / 10
          : (input.target ?? null);
      const dueDateClean =
        input.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.dueDate.trim())
          ? input.dueDate.trim()
          : new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

      const newId = input.actionId?.trim() || `act-${randomUUID().slice(0, 8)}`;
      const appended = normalizeSelfEvaluationDraft(
        {
          ...current,
          improvementActions: [
            ...current.improvementActions,
            {
              id: newId,
              indicatorKey: input.indicatorKey,
              goal: input.goal,
              action: input.action,
              ownerName: resolvedOwnerName,
              ownerUserId: input.ownerUserId ?? null,
              assignmentId: null,
              dueDate: dueDateClean,
              status: "planned",
              linkedWorkItemId: null,
              unit: input.unit?.trim() || (input.baselineTotal ? "٪" : ""),
              baseline: baselineVal,
              target: targetVal,
              postMeasure: null,
              executionProofAssetId: null,
              postMeasureEvidenceAssetId: null,
              closureApproval: null,
            },
          ],
        },
        { strictValidation: true },
      );
      current = appended;
      actionIndex = current.improvementActions.findIndex(item => item.id === newId);
    }

    const targetAction = current.improvementActions[actionIndex]!;
    if (editableDomain !== "all" && !SELF_EVALUATION_INDICATORS.some(
      indicator => indicator.key === targetAction.indicatorKey && indicator.domainKey === editableDomain,
    )) {
      throw new SelfEvaluationAccessError("يخص هذا الإجراء مجالًا مسندًا إلى عضو آخر");
    }
    if (targetAction.linkedWorkItemId) {
      const [existingReport] = await tx
        .select()
        .from(workItems)
        .where(and(eq(workItems.id, targetAction.linkedWorkItemId), isNull(workItems.deletedAt)))
        .limit(1);
      if (existingReport && sameScope(work, existingReport)) {
        return {
          id: targetAction.id,
          workItemId: existingReport.id,
          reportWorkItemId: existingReport.id,
          status: targetAction.status,
          draft: current,
          summary: computeSelfEvaluationSummary(current),
        };
      }
    }

    const reportTitle = `تقرير تحسين (${targetAction.indicatorKey}): ${targetAction.goal}`.slice(0, 255);

    const [insertedReport] = await tx.insert(workItems).values({
      creatorUserId: userId,
      ownerType: work.ownerType,
      ownerUserId: work.ownerUserId,
      ownerOrganizationId: work.ownerOrganizationId,
      type: "report",
      title: reportTitle,
      status: "draft",
      currentVersionNumber: 0,
      academicYearId: work.academicYearId,
      academicTermId: work.academicTermId,
      academicContext: work.academicContext,
      metadata: {
        sourceCycleWorkItemId: work.id,
        sourceImprovementActionId: targetAction.id,
        indicatorKey: targetAction.indicatorKey,
      },
    });
    const reportWorkItemId = Number(insertedReport.insertId);

    const initialReportDraft = buildImprovementReportDraft(targetAction);
    const { migratedFromSchemaVersion: _droppedMigration, ...cleanReportDraft } = initialReportDraft;

    await tx.insert(contentBlocks).values({
      workItemId: reportWorkItemId,
      blockType: REPORT_DOCUMENT_BLOCK,
      sortOrder: 0,
      data: {
        ...cleanReportDraft,
        revision: 1,
        updatedAt: new Date().toISOString(),
      },
    });

    const updatedActions = current.improvementActions.map((item, idx) =>
      idx === actionIndex
        ? { ...item, linkedWorkItemId: reportWorkItemId }
        : item,
    );

    const nextDraft = normalizeSelfEvaluationDraft({
      ...current,
      revision: current.revision + 1,
      improvementActions: updatedActions,
      updatedAt: new Date().toISOString(),
    });

    if (block) {
      await tx
        .update(contentBlocks)
        .set({ data: nextDraft, updatedAt: new Date() })
        .where(and(eq(contentBlocks.id, block.id), eq(contentBlocks.workItemId, input.workItemId)));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: SELF_EVALUATION_CYCLE_BLOCK,
        sortOrder: 0,
        data: nextDraft,
      });
    }
    await tx.update(workItems).set({ updatedAt: new Date() }).where(eq(workItems.id, input.workItemId));
    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "self_evaluation.action_report_created",
      resourceType: "work_item",
      resourceId: String(input.workItemId),
      metadata: {
        revision: nextDraft.revision,
        actionId: targetAction.id,
        reportWorkItemId,
        ownerType: work.ownerType,
        organizationId: work.ownerOrganizationId ?? null,
      },
    });

    return {
      id: targetAction.id,
      workItemId: reportWorkItemId,
      reportWorkItemId,
      status: targetAction.status,
      draft: nextDraft,
      summary: computeSelfEvaluationSummary(nextDraft),
    };
  });
}

function getAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

async function assertValidClosureEvidenceAsset(
  tx: any,
  cycleWork: { ownerType: string; ownerUserId: number | null; ownerOrganizationId: number | null },
  assetId: number | null | undefined,
  label: string,
) {
  if (!assetId) {
    throw new SelfEvaluationValidationError(`يلزم إرفاق ${label} قبل اعتماد إغلاق الإجراء`);
  }
  const [asset] = await tx
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), isNull(assets.deletedAt)))
    .limit(1)
    .for("update");
  if (!asset || !sameScope(cycleWork, asset)) {
    throw new SelfEvaluationValidationError(`${label} غير موجود أو لا يتبع نفس المدرسة`);
  }
  if (asset.kind === "file") {
    const [intent] = await tx
      .select({ state: uploadIntents.state, tombstonedAt: uploadIntents.tombstonedAt })
      .from(uploadIntents)
      .where(eq(uploadIntents.assetId, asset.id))
      .limit(1);
    if (!intent || intent.state !== "ready" || intent.tombstonedAt) {
      throw new SelfEvaluationValidationError(`${label} لم يجتز الفحص التقني أو غير جاهز`);
    }
  }
  return asset;
}

function parseBaselineAndTargetFromGoal(goal: string): { baselinePercent: number; targetPercent: number } | null {
  const matches = Array.from(goal.matchAll(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/g));
  if (matches.length < 2) return null;
  const bNum = Number(matches[0]![1]);
  const bDen = Number(matches[0]![2]);
  const tNum = Number(matches[1]![1]);
  const tDen = Number(matches[1]![2]);
  if (!Number.isFinite(bNum) || !Number.isFinite(bDen) || bDen <= 0 || !Number.isFinite(tNum) || !Number.isFinite(tDen) || tDen <= 0) {
    return null;
  }
  return {
    baselinePercent: (bNum / bDen) * 100,
    targetPercent: (tNum / tDen) * 100,
  };
}

export async function approveImprovementActionClosureForUser(
  actorUserId: number,
  input: {
    workItemId: number;
    expectedRevision?: number;
    actionId: string;
    note?: string;
    postMeasurePassed?: number;
    postMeasureTotal?: number;
  },
): Promise<{
  status: "closed";
  attainmentPercent: number;
  draft: SelfEvaluationDraftData;
  summary: SelfEvaluationSummary;
}> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [hint] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, input.workItemId), isNull(workItems.deletedAt)))
      .limit(1);
    if (!hint || !isSelfEvaluationWork(hint)) {
      throw new SelfEvaluationAccessError("دورة التقويم الذاتي غير موجودة");
    }
    if (hint.ownerType !== "organization" || !hint.ownerOrganizationId) {
      throw new SelfEvaluationAccessError(
        "اعتماد إغلاق إجراءات التحسين من المراجع متاح لدورات المدرسة فقط؛ في المساحة الشخصية يبقى الإجراء عند حالة منجز بانتظار القياس",
      );
    }

    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, hint.ownerOrganizationId))
      .limit(1)
      .for("update");
    if (!org || org.status !== "active") {
      throw new SelfEvaluationAccessError("المدرسة غير نشطة");
    }

    const [actorMember] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, hint.ownerOrganizationId),
          eq(memberships.userId, actorUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1)
      .for("update");
    if (!actorMember || !["owner", "admin", "reviewer"].includes(actorMember.role)) {
      throw new SelfEvaluationAccessError(
        "اعتماد إغلاق إجراءات التحسين متاح للمراجع أو مدير المدرسة أو مالكها فقط",
      );
    }

    const [work] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, input.workItemId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (!work || work.status === "archived") {
      throw new SelfEvaluationConflictError("لا يمكن تعديل دورة تقويم مؤرشفة");
    }

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, SELF_EVALUATION_CYCLE_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const current = normalizeSelfEvaluationDraft(block?.data);
    if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) {
      throw new SelfEvaluationConflictError();
    }

    const idx = current.improvementActions.findIndex(a => a.id === input.actionId);
    if (idx === -1) {
      throw new SelfEvaluationValidationError("إجراء التحسين المطلوب غير موجود");
    }
    const targetAction = current.improvementActions[idx]!;
    if (targetAction.status === "closed") {
      throw new SelfEvaluationConflictError(
        "تم اعتماد إغلاق إجراء التحسين مسبقًا ولا يمكن إعادة اعتماده",
      );
    }

    // BR01: executor cannot approve closure of their own improvement action.
    if (targetAction.ownerUserId != null && targetAction.ownerUserId === actorUserId) {
      throw new SelfEvaluationAccessError("لا يجوز لمنفذ إجراء التحسين اعتماد إغلاقه لنفسه (BR01)");
    }
    if (targetAction.ownerUserId == null && targetAction.linkedWorkItemId) {
      const [linkedReport] = await tx
        .select({ creatorUserId: workItems.creatorUserId })
        .from(workItems)
        .where(and(eq(workItems.id, targetAction.linkedWorkItemId), isNull(workItems.deletedAt)))
        .limit(1);
      if (linkedReport && linkedReport.creatorUserId === actorUserId) {
        throw new SelfEvaluationAccessError("لا يجوز لمعدّ تقرير التنفيذ اعتماد إغلاق الإجراء لنفسه (BR01)");
      }
    }

    const isMeasureOnlyMode =
      input.postMeasurePassed !== undefined && input.postMeasureTotal !== undefined;

    let effectivePostMeasure: number;
    let attainmentPercent: number;
    let resolvedBaseline = targetAction.baseline ?? null;
    let resolvedTarget = targetAction.target ?? null;

    if (isMeasureOnlyMode) {
      if (input.postMeasurePassed! > input.postMeasureTotal!) {
        throw new SelfEvaluationValidationError("عدد المجتازين في القياس البعدي لا يمكن أن يتجاوز الإجمالي");
      }
      const postPercent = (input.postMeasurePassed! / input.postMeasureTotal!) * 100;
      effectivePostMeasure = Math.round(postPercent * 10) / 10;

      let baselinePercent: number | null = resolvedBaseline;
      let targetPercent: number | null = resolvedTarget;

      if (baselinePercent === null || targetPercent === null) {
        const parsedGoal = parseBaselineAndTargetFromGoal(targetAction.goal);
        if (parsedGoal) {
          baselinePercent = Math.round(parsedGoal.baselinePercent * 10) / 10;
          targetPercent = Math.round(parsedGoal.targetPercent * 10) / 10;
        }
      }

      if (baselinePercent === null || targetPercent === null) {
        const resolvedFromDiag = await resolveDiagnosticPairBaselineInTx(
          tx,
          hint.ownerOrganizationId,
          targetAction.indicatorKey,
        );
        if (resolvedFromDiag) {
          if (baselinePercent === null && resolvedFromDiag.baselinePercent !== null) {
            baselinePercent = resolvedFromDiag.baselinePercent;
          }
          if (targetPercent === null && resolvedFromDiag.targetPercent !== null) {
            targetPercent = resolvedFromDiag.targetPercent;
          }
        }
      }

      if (baselinePercent !== null) resolvedBaseline = baselinePercent;
      if (targetPercent !== null) resolvedTarget = targetPercent;

      attainmentPercent =
        baselinePercent !== null &&
        targetPercent !== null &&
        targetPercent !== baselinePercent
          ? Math.round(((postPercent - baselinePercent) / (targetPercent - baselinePercent)) * 1000) / 10
          : Math.round(postPercent * 10) / 10;
    } else {
      if (targetAction.postMeasure === null || targetAction.postMeasure === undefined || !Number.isFinite(targetAction.postMeasure)) {
        throw new SelfEvaluationValidationError("يلزم إدخال نتيجة القياس البعدي قبل اعتماد إغلاق الإجراء");
      }
      await assertValidClosureEvidenceAsset(tx, work, targetAction.executionProofAssetId, "دليل التنفيذ");
      await assertValidClosureEvidenceAsset(tx, work, targetAction.postMeasureEvidenceAssetId, "دليل القياس البعدي");
      effectivePostMeasure = targetAction.postMeasure;
      attainmentPercent =
        resolvedBaseline !== null &&
        resolvedTarget !== null &&
        resolvedTarget !== resolvedBaseline
          ? Math.round(((effectivePostMeasure - resolvedBaseline) / (resolvedTarget - resolvedBaseline)) * 1000) / 10
          : 100;
    }

    const [actorUser] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, actorUserId))
      .limit(1);

    const nowIso = new Date().toISOString();
    const updatedActions = current.improvementActions.map((item, i) =>
      i === idx
        ? {
            ...item,
            baseline: resolvedBaseline,
            target: resolvedTarget,
            postMeasure: effectivePostMeasure,
            status: "closed" as const,
            closureApproval: {
              approvedByUserId: actorUserId,
              approvedByName: actorUser?.name || `مستخدم #${actorUserId}`,
              approvedAt: nowIso,
              note: input.note?.trim() || null,
            },
          }
        : item,
    );

    const nextDraft = normalizeSelfEvaluationDraft(
      {
        ...current,
        revision: current.revision + 1,
        improvementActions: updatedActions,
        updatedAt: nowIso,
      },
      { strictValidation: true, allowMeasureOnlyClosure: isMeasureOnlyMode },
    );

    if (block) {
      await tx
        .update(contentBlocks)
        .set({ data: nextDraft, updatedAt: new Date() })
        .where(and(eq(contentBlocks.id, block.id), eq(contentBlocks.workItemId, input.workItemId)));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: SELF_EVALUATION_CYCLE_BLOCK,
        sortOrder: 0,
        data: nextDraft,
      });
    }
    await tx.update(workItems).set({ updatedAt: new Date() }).where(eq(workItems.id, input.workItemId));
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "self_evaluation.action_closed",
      resourceType: "work_item",
      resourceId: String(input.workItemId),
      metadata: {
        actionId: targetAction.id,
        postMeasure: effectivePostMeasure,
        attainmentPercent,
        executionProofAssetId: targetAction.executionProofAssetId ?? null,
        postMeasureEvidenceAssetId: targetAction.postMeasureEvidenceAssetId ?? null,
      },
    });

    return {
      status: "closed" as const,
      attainmentPercent,
      draft: nextDraft,
      summary: computeSelfEvaluationSummary(nextDraft),
    };
  });
}

export async function freezeSelfEvaluationVersionForUser(
  userId: number,
  input: { workItemId: number; expectedRevision?: number; reason?: string },
): Promise<{
  id: number;
  workVersionId: number;
  versionNumber: number;
  version: number;
  cycleRevision: number;
  status: "frozen";
  referenceStatus: typeof SELF_EVALUATION_FRAMEWORK_META.status;
}> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const access = await assertCycleWriteInTransaction(tx, userId, input.workItemId);
    if (!access) throw new SelfEvaluationAccessError();
    const { work, canManageCommittee } = access;
    if (!canManageCommittee) {
      throw new SelfEvaluationAccessError("تجميد نسخة رسمية من دورة التقويم الذاتي متاح لمدير المدرسة أو مالكها فقط");
    }
    if (work.status === "archived") {
      throw new SelfEvaluationConflictError("لا يمكن تجميد نسخة لدورة تقويم مؤرشفة");
    }

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, SELF_EVALUATION_CYCLE_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const current = normalizeSelfEvaluationDraft(block?.data);
    if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) {
      throw new SelfEvaluationConflictError();
    }
    const sanitized = await sanitizeAndAssertReferencesSameScope(tx, work, current);
    const summary = computeSelfEvaluationSummary(sanitized);

    const allAssetIds = Array.from(
      new Set([
        ...Object.values(sanitized.assessments).flatMap(a => a.evidenceAssetIds),
        ...sanitized.improvementActions
          .flatMap(a => [a.executionProofAssetId, a.postMeasureEvidenceAssetId])
          .filter((id): id is number => typeof id === "number" && id > 0),
      ]),
    );
    const assetRows = allAssetIds.length > 0
      ? await tx
          .select({ id: assets.id, title: assets.title, kind: assets.kind })
          .from(assets)
          .where(and(inArray(assets.id, allAssetIds), isNull(assets.deletedAt)))
      : [];

    const expectedVersion = work.currentVersionNumber;
    const nextVersion = expectedVersion + 1;
    const updated = await tx
      .update(workItems)
      .set({ currentVersionNumber: nextVersion })
      .where(and(eq(workItems.id, work.id), eq(workItems.currentVersionNumber, expectedVersion)));
    if (getAffectedRows(updated) !== 1) {
      throw new SelfEvaluationConflictError();
    }

    const nextCycleRevision = sanitized.revision + 1;
    const bumpedDraft = normalizeSelfEvaluationDraft({
      ...sanitized,
      revision: nextCycleRevision,
      updatedAt: new Date().toISOString(),
    });
    if (block) {
      await tx
        .update(contentBlocks)
        .set({ data: bumpedDraft, updatedAt: new Date() })
        .where(and(eq(contentBlocks.id, block.id), eq(contentBlocks.workItemId, input.workItemId)));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: SELF_EVALUATION_CYCLE_BLOCK,
        sortOrder: 0,
        data: bumpedDraft,
      });
    }

    const snapshot: SelfEvaluationFrozenSnapshot = {
      schemaVersion: 2,
      kind: "self_evaluation",
      frameworkMeta: SELF_EVALUATION_FRAMEWORK_META,
      work: {
        id: work.id,
        title: work.title,
        ownerType: work.ownerType,
        ownerUserId: work.ownerUserId,
        ownerOrganizationId: work.ownerOrganizationId,
      },
      academicContext: work.academicContext ?? null,
      cycle: {
        schoolCategory: sanitized.schoolCategory,
        executiveSummary: sanitized.executiveSummary,
        committeeMembers: sanitized.committeeMembers,
        assessments: sanitized.assessments,
        improvementActions: sanitized.improvementActions,
        summary,
      },
      evidenceAssets: assetRows,
      capturedAt: new Date().toISOString(),
    };

    const [inserted] = await tx.insert(workVersions).values({
      workItemId: work.id,
      versionNumber: nextVersion,
      createdByUserId: userId,
      reason: input.reason?.trim() || null,
      snapshot: snapshot as unknown as Record<string, unknown>,
    });

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "self_evaluation.version_frozen",
      resourceType: "work_version",
      resourceId: String(inserted.insertId),
      metadata: {
        workItemId: work.id,
        versionNumber: nextVersion,
        ratedIndicators: summary.ratedIndicators,
        totalIndicators: summary.totalIndicators,
        frameworkStatus: SELF_EVALUATION_FRAMEWORK_META.status,
      },
    });

    const versionId = Number(inserted.insertId);
    return {
      id: versionId,
      workVersionId: versionId,
      versionNumber: nextVersion,
      version: nextVersion,
      cycleRevision: nextCycleRevision,
      status: "frozen",
      referenceStatus: SELF_EVALUATION_FRAMEWORK_META.status,
    };
  });
}

export function extractDiagnosticPairBaselineAndTarget(pair: {
  scaleMax?: number | null;
  preScaleMax?: number | null;
  postScaleMax?: number | null;
  summaryJson?: Record<string, unknown> | null;
}): { baselinePercent: number | null; targetPercent: number | null; source: "diagnostic_pairs" } | null {
  const summary = (pair.summaryJson ?? {}) as {
    baseline?: { passed?: number; total?: number };
    target?: { passed?: number; total?: number };
    baselinePercent?: number;
    targetPercent?: number;
    preMean?: number | null;
    postMean?: number | null;
  };

  if (
    typeof summary.baseline?.passed === "number" &&
    typeof summary.baseline?.total === "number" &&
    summary.baseline.total > 0
  ) {
    const baselinePercent =
      Math.round((summary.baseline.passed / summary.baseline.total) * 1000) / 10;
    const targetPercent =
      typeof summary.target?.passed === "number" &&
      typeof summary.target?.total === "number" &&
      summary.target.total > 0
        ? Math.round((summary.target.passed / summary.target.total) * 1000) / 10
        : null;
    return { baselinePercent, targetPercent, source: "diagnostic_pairs" };
  }

  if (typeof summary.baselinePercent === "number" && Number.isFinite(summary.baselinePercent)) {
    const targetPercent =
      typeof summary.targetPercent === "number" && Number.isFinite(summary.targetPercent)
        ? Math.round(summary.targetPercent * 10) / 10
        : null;
    return {
      baselinePercent: Math.round(summary.baselinePercent * 10) / 10,
      targetPercent,
      source: "diagnostic_pairs",
    };
  }

  const preScale = pair.preScaleMax ?? pair.scaleMax ?? 0;
  const postScale = pair.postScaleMax ?? pair.scaleMax ?? 0;
  if (
    typeof summary.preMean === "number" &&
    Number.isFinite(summary.preMean) &&
    preScale > 0
  ) {
    const baselinePercent = Math.round((summary.preMean / preScale) * 1000) / 10;
    const targetPercent =
      typeof summary.targetPercent === "number" && Number.isFinite(summary.targetPercent)
        ? Math.round(summary.targetPercent * 10) / 10
        : typeof summary.postMean === "number" && Number.isFinite(summary.postMean) && postScale > 0
          ? Math.round((summary.postMean / postScale) * 1000) / 10
          : null;
    return { baselinePercent, targetPercent, source: "diagnostic_pairs" };
  }

  return null;
}

/**
 * X-03 / Wave 2 Governance Fix (`server/self-evaluation-db.ts:1188`):
 * Resolves `DIAG-PAIR` baseline & target from the real `diagnostic_pairs` table FIRST,
 * falling back to legacy `school_module_records` only when no matching `diagnostic_pairs` row exists.
 */
export async function resolveDiagnosticPairBaselineInTx(
  tx: any,
  organizationId: number,
  indicatorKey: string,
): Promise<{
  baselinePercent: number | null;
  targetPercent: number | null;
  source: "diagnostic_pairs" | "school_module_records";
} | null> {
  const realDiagRows = await tx
    .select()
    .from(diagnosticPairs)
    .where(
      and(
        eq(diagnosticPairs.organizationId, organizationId),
        eq(diagnosticPairs.indicatorKey, indicatorKey),
      ),
    )
    .orderBy(desc(diagnosticPairs.id))
    .limit(5);

  for (const row of realDiagRows) {
    const extracted = extractDiagnosticPairBaselineAndTarget(row);
    if (extracted && (extracted.baselinePercent !== null || extracted.targetPercent !== null)) {
      return extracted;
    }
  }

  // Backward-compatible fallback for historical `school_module_records` DIAG-PAIR fixtures.
  const legacyDiagRecords = await tx
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, organizationId),
        eq(schoolModuleRecords.moduleCode, "DIAG-PAIR"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id))
    .limit(10);

  const matchingLegacy = legacyDiagRecords.find((r: any) => {
    const p = (r.payloadJson ?? {}) as { indicatorKey?: string };
    return p.indicatorKey === indicatorKey;
  });

  if (matchingLegacy) {
    const p = matchingLegacy.payloadJson as {
      baseline?: { passed: number; total: number };
      target?: { passed: number; total: number };
    };
    if (p.baseline?.total && p.target?.total) {
      return {
        baselinePercent: Math.round((p.baseline.passed / p.baseline.total) * 1000) / 10,
        targetPercent: Math.round((p.target.passed / p.target.total) * 1000) / 10,
        source: "school_module_records",
      };
    }
  }

  return null;
}

export function getEtec2026TracksCatalog() {
  return {
    frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
    historical1447V1: {
      frameworkVersionId: ETEC_HISTORICAL_1447_V1_FRAMEWORK_ID,
      historicalLocked: ETEC_HISTORICAL_1447_V1_PACK.historicalLocked,
      publicIndicatorCount: ETEC_HISTORICAL_1447_V1_PACK.publicIndicatorCount,
      privateIndicatorCount: ETEC_HISTORICAL_1447_V1_PACK.privateIndicatorCount,
    },
    tracks: ETEC_2026_ED2_TRACKS,
    learnerRights5: ETEC_LEARNER_RIGHTS_5,
    compliance8: ETEC_COMPLIANCE_8,
  };
}

export async function computeCycleEtec2026EvaluationForUser(
  userId: number,
  input: {
    workItemId: number;
    trackKey: Etec2026TrackKey;
    compliance8?: Record<string, EtecCompliance8InputEntry>;
    previousWorkItemId?: number;
  },
) {
  const currentCycle = await getSelfEvaluationCycleForUser(userId, input.workItemId);
  if (!currentCycle) {
    throw new SelfEvaluationAccessError("دورة التقويم الذاتي غير موجودة أو لا تملك صلاحية عرضها");
  }

  const score100 = computeEtecEstimatedScore100({
    trackKey: input.trackKey,
    assessments: currentCycle.draft.assessments,
    compliance8: input.compliance8,
  });

  let delta = null;
  if (input.previousWorkItemId) {
    const prevCycle = await getSelfEvaluationCycleForUser(userId, input.previousWorkItemId);
    if (!prevCycle) {
      throw new SelfEvaluationAccessError("دورة المقارنة السابقة غير موجودة أو لا تملك صلاحية عرضها");
    }
    delta = computeEtecDelta(
      {
        cycleLabel: prevCycle.work.title,
        frameworkVersionId: ETEC_HISTORICAL_1447_V1_FRAMEWORK_ID,
        schoolCategory: prevCycle.draft.schoolCategory,
        assessments: prevCycle.draft.assessments,
      },
      {
        cycleLabel: currentCycle.work.title,
        frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
        trackKey: input.trackKey,
        assessments: currentCycle.draft.assessments,
      },
    );
  }

  const alternativePlan = computeAlternativeImprovementPlan({
    trackKey: input.trackKey,
    assessments: currentCycle.draft.assessments,
    improvementActions: currentCycle.draft.improvementActions,
    delta,
    compliance8: input.compliance8,
  });

  return {
    workItemId: currentCycle.work.id,
    title: currentCycle.work.title,
    trackKey: input.trackKey,
    score100,
    compliance8: evaluateEtecCompliance8(input.compliance8),
    delta,
    alternativePlan,
  };
}


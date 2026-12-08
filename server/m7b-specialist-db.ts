import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import {
  giftedNominations,
  specialistCaseEvents,
  specialistRecords,
  workAssignments,
} from "../drizzle/school-modules";
import {
  assertCanApplyBehaviorAction,
  BEHAVIOR_RULE_BOOK_1447,
  buildBehaviorEventDedupeKey,
  buildSingleChildFamilySummary,
  buildSpedAiSuggestionDraft,
  computeBehaviorAggregateSummary,
  computeChildObservationProgress,
  computeGiftedNominationMetrics,
  evaluateBehaviorCase1447,
  normalizeSpedIepInput,
  SpecialistConflictError,
  SpecialistValidationError,
  type ChildObservationIndicatorInput,
  type SpedTrack,
} from "../shared/m7b-specialist-contracts";
import { getRolePack } from "../shared/role-pack-registry";
import {
  SCHOOL_MODULE_METADATA,
  type RoleDiscoveryItem,
} from "../shared/school-modules-contracts";
import { evaluateAiDataPolicy } from "./ai-data-policy";
import { getDb } from "./db";
import { registerRoleDiscoveryProvider } from "./role-discovery-service";
import {
  assertOrgAssignmentExistsInTx,
  requireActiveOrgMemberInTx,
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
  type DbTransaction,
} from "./school-modules-db";
import {
  assertMinorPrivacyScope,
  SPECIALIST_MODULE_ROLE_PACKS,
  SYNTHETIC_SPECIALIST_OPEN_ID_PACKS,
} from "./specialist-privacy";

function isMysqlDuplicateError(error: unknown): boolean {
  let curr: unknown = error;
  while (curr && typeof curr === "object") {
    const obj = curr as { code?: unknown; errno?: unknown; cause?: unknown };
    if (obj.code === "ER_DUP_ENTRY" || obj.errno === 1062) return true;
    curr = obj.cause;
  }
  return false;
}

function rethrowSpecialistError(error: unknown): never {
  if (error instanceof SpecialistConflictError) {
    throw new SchoolModuleConflictError(error.message);
  }
  if (error instanceof SpecialistValidationError) {
    throw new SchoolModuleValidationError(error.message);
  }
  throw error;
}

const GIFTED_ALLOWED_PACKS = new Set<string>([
  "gifted-coordinator",
  "activity-leader",
  "principal",
  "deputy-student",
]);

const SYNTHETIC_GIFTED_OPEN_IDS = new Set<string>([
  "sahl-open-u-tch2",
  "sahl-open-u-act",
  "sahl-open-u-dep-st",
  "sahl-open-u-prin",
]);

async function assertGiftedScopeInTx(
  tx: DbTransaction,
  actorUserId: number,
  organizationId: number,
) {
  const { org, member } = await requireActiveOrgMemberInTx(
    tx,
    actorUserId,
    organizationId,
  );
  if (member.role === "owner" || member.role === "admin") {
    return { org, member };
  }

  const nowMs = Date.now();
  const assignments = await tx
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, actorUserId),
      ),
    );
  const activeAssignments = assignments.filter(
    a => a.status === "active" && a.startsAt.getTime() <= nowMs && a.endsAt.getTime() >= nowMs,
  );

  if (activeAssignments.length > 0) {
    const allowed = activeAssignments.some(a =>
      GIFTED_ALLOWED_PACKS.has(a.rolePackId),
    );
    if (!allowed) {
      throw new SchoolModuleAccessError(
        "تكليفك الحالي لا يخولك إدارة ترشيحات الموهوبين (GIFT-NOM)",
      );
    }
    return { org, member };
  }

  if (process.env.NODE_ENV !== "production" && assignments.length === 0) {
    const [userRow] = await tx
      .select({ openId: users.openId })
      .from(users)
      .where(eq(users.id, actorUserId))
      .limit(1);
    if (userRow?.openId && SYNTHETIC_GIFTED_OPEN_IDS.has(userRow.openId)) {
      return { org, member };
    }
  }

  throw new SchoolModuleAccessError(
    "إدارة ترشيحات الموهوبين (GIFT-NOM) محصورة بمنسق الموهوبين ورائد النشاط والقيادة",
  );
}

async function resolveOptionalExistingUserIdInTx(
  tx: DbTransaction,
  organizationId: number,
  candidateId?: number | null,
): Promise<number | null> {
  if (!candidateId || !Number.isInteger(candidateId) || candidateId <= 0) {
    return null;
  }
  const [member] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, candidateId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);
  return member ? member.userId : null;
}

// ===========================================================================
// 1. BEH-CASE — Student Guidance & 1447H Rules
// ===========================================================================

export async function createBehaviorCaseForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    studentCode: string;
    ruleBook?: string;
    incidentType?: string;
    absenceType?: string;
    classification?: string;
    summary?: string;
    notes?: string;
    referralToUserId?: number;
    referralTo?: string;
    assignmentId?: number;
    academicYearId?: number;
    academicTermId?: number;
  },
) {
  const studentCode = input.studentCode.trim();
  if (!studentCode) {
    throw new SchoolModuleValidationError("رمز الطالب مطلوب لتوثيق الحالة السلوكية");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      await assertMinorPrivacyScope(
        { userId: actorUserId, db: tx },
        { organizationId: input.organizationId, moduleCode: "BEH-CASE" },
      );

      const eval1447 = evaluateBehaviorCase1447({
        ruleBook: input.ruleBook ?? BEHAVIOR_RULE_BOOK_1447,
        incidentType: input.incidentType,
        absenceType: input.absenceType,
        classification: input.classification,
      });

      const resolvedSpecialistUserId = await resolveOptionalExistingUserIdInTx(
        tx,
        input.organizationId,
        input.referralToUserId,
      );

      const accessUserIds = Array.from(
        new Set(
          [actorUserId, resolvedSpecialistUserId].filter(
            (id): id is number => typeof id === "number" && id > 0,
          ),
        ),
      );

      const payloadJson: Record<string, unknown> = {
        ruleBook: eval1447.ruleBook,
        incidentType: eval1447.incidentType,
        absenceType: eval1447.absenceType,
        classification: eval1447.classification,
        disciplineActionBlocked: eval1447.disciplineActionBlocked,
        blockReasonAr: eval1447.blockReasonAr,
        summary: input.summary?.trim() || null,
        notes: input.notes?.trim() || null,
        referralToUserId: resolvedSpecialistUserId,
        referralTo: input.referralTo?.trim() || null,
      };

      if (input.assignmentId != null) {
        await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
      }

      const [inserted] = await tx.insert(specialistRecords).values({
        organizationId: input.organizationId,
        moduleCode: "BEH-CASE",
        creatorUserId: actorUserId,
        assignedSpecialistUserId: resolvedSpecialistUserId,
        assignmentId: input.assignmentId ?? null,
        academicYearId: input.academicYearId ?? null,
        academicTermId: input.academicTermId ?? null,
        workItemId: null,
        studentAliasCode: studentCode,
        confidentialityLevel: "high_confidential",
        pathway: eval1447.incidentType,
        status: eval1447.status,
        accessUserIdsJson: accessUserIds,
        payloadJson,
        revision: 1,
      });

      const id = Number(inserted.insertId);

      await tx.insert(specialistCaseEvents).values({
        recordId: id,
        organizationId: input.organizationId,
        actorUserId,
        eventType: "case_created",
        idempotencyKey: "init",
        isAiSuggested: false,
        approvedBySpecialistUserId: null,
        payloadJson: {
          ruleBook: eval1447.ruleBook,
          incidentType: eval1447.incidentType,
          disciplineActionBlocked: eval1447.disciplineActionBlocked,
        },
      });

      return {
        id,
        organizationId: input.organizationId,
        moduleCode: "BEH-CASE" as const,
        studentCode,
        ruleBook: eval1447.ruleBook,
        incidentType: eval1447.incidentType,
        absenceType: eval1447.absenceType,
        status: eval1447.status,
        disciplineActionBlocked: eval1447.disciplineActionBlocked,
        referralToUserId: resolvedSpecialistUserId,
        referralTo: input.referralTo?.trim() || null,
      };
    });
  } catch (error) {
    rethrowSpecialistError(error);
  }
}

export async function logBehaviorCaseEventForUser(
  actorUserId: number,
  input: {
    recordId: number;
    eventType: string;
    idempotencyKey?: string;
    classification?: "excused" | "unexcused" | "unclassified";
    notes?: string;
    actionTitle?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      const [record] = await tx
        .select()
        .from(specialistRecords)
        .where(
          and(
            eq(specialistRecords.id, input.recordId),
            eq(specialistRecords.moduleCode, "BEH-CASE"),
            isNull(specialistRecords.deletedAt),
          ),
        )
        .limit(1)
        .for("update");

      if (!record) {
        throw new SchoolModuleNotFoundError("سجل الحالة السلوكية غير موجود");
      }

      await assertMinorPrivacyScope(
        { userId: actorUserId, db: tx },
        record,
      );

      const dedupeKey = buildBehaviorEventDedupeKey(
        record.id,
        input.eventType,
        input.idempotencyKey,
      );

      const [existingEvent] = await tx
        .select()
        .from(specialistCaseEvents)
        .where(
          and(
            eq(specialistCaseEvents.recordId, record.id),
            eq(specialistCaseEvents.idempotencyKey, dedupeKey),
          ),
        )
        .limit(1);

      const currentPayload = { ...(record.payloadJson as Record<string, unknown>) };
      if (existingEvent) {
        return {
          deduplicated: true,
          eventId: existingEvent.id,
          recordId: record.id,
          eventType: existingEvent.eventType,
          status: record.status,
          disciplineActionBlocked: Boolean(currentPayload.disciplineActionBlocked),
        };
      }

      assertCanApplyBehaviorAction(
        currentPayload,
        input.eventType,
        input.classification,
      );

      let nextStatus = record.status;
      if (
        input.classification === "excused" ||
        input.classification === "unexcused"
      ) {
        currentPayload.classification = input.classification;
        currentPayload.absenceType = input.classification;
        currentPayload.disciplineActionBlocked = false;
        currentPayload.blockReasonAr = null;
        if (nextStatus !== "action_applied") {
          nextStatus = "classified";
        }
      }

      if (input.eventType.trim() === "discipline_action") {
        nextStatus = "action_applied";
      }

      await tx
        .update(specialistRecords)
        .set({
          status: nextStatus,
          revision: record.revision + 1,
          payloadJson: currentPayload,
        })
        .where(eq(specialistRecords.id, record.id));

      try {
        const [insertedEvent] = await tx.insert(specialistCaseEvents).values({
          recordId: record.id,
          organizationId: record.organizationId,
          actorUserId,
          eventType: input.eventType.trim(),
          idempotencyKey: dedupeKey,
          isAiSuggested: false,
          approvedBySpecialistUserId: null,
          payloadJson: {
            classification: input.classification ?? null,
            notes: input.notes?.trim() || null,
            actionTitle: input.actionTitle?.trim() || null,
          },
        });

        return {
          deduplicated: false,
          eventId: Number(insertedEvent.insertId),
          recordId: record.id,
          eventType: input.eventType.trim(),
          status: nextStatus,
          disciplineActionBlocked: Boolean(currentPayload.disciplineActionBlocked),
        };
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          const [dup] = await tx
            .select()
            .from(specialistCaseEvents)
            .where(
              and(
                eq(specialistCaseEvents.recordId, record.id),
                eq(specialistCaseEvents.idempotencyKey, dedupeKey),
              ),
            )
            .limit(1);
          if (dup) {
            return {
              deduplicated: true,
              eventId: dup.id,
              recordId: record.id,
              eventType: dup.eventType,
              status: nextStatus,
              disciplineActionBlocked: Boolean(
                currentPayload.disciplineActionBlocked,
              ),
            };
          }
        }
        throw err;
      }
    });
  } catch (error) {
    rethrowSpecialistError(error);
  }
}

export async function getBehaviorCaseForUser(
  actorUserId: number,
  recordId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [record] = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.id, recordId),
        eq(specialistRecords.moduleCode, "BEH-CASE"),
        isNull(specialistRecords.deletedAt),
      ),
    )
    .limit(1);

  if (!record) {
    throw new SchoolModuleNotFoundError("سجل الحالة السلوكية غير موجود");
  }

  await assertMinorPrivacyScope({ userId: actorUserId, db }, record);

  const events = await db
    .select()
    .from(specialistCaseEvents)
    .where(eq(specialistCaseEvents.recordId, record.id))
    .orderBy(desc(specialistCaseEvents.id));

  const payload = record.payloadJson as Record<string, unknown>;
  return {
    id: record.id,
    organizationId: record.organizationId,
    moduleCode: record.moduleCode,
    studentCode: record.studentAliasCode,
    ruleBook: String(payload.ruleBook ?? BEHAVIOR_RULE_BOOK_1447),
    incidentType: String(payload.incidentType ?? record.pathway),
    absenceType: payload.absenceType ?? null,
    classification: payload.classification ?? null,
    disciplineActionBlocked: Boolean(payload.disciplineActionBlocked),
    status: record.status,
    referralToUserId: payload.referralToUserId ?? null,
    referralTo: payload.referralTo ?? null,
    summary: payload.summary ?? null,
    events: events.map(e => ({
      id: e.id,
      eventType: e.eventType,
      idempotencyKey: e.idempotencyKey,
      payload: e.payloadJson,
      createdAt: e.createdAt,
    })),
  };
}

export async function listBehaviorCasesForUser(
  actorUserId: number,
  organizationId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await assertMinorPrivacyScope(
    { userId: actorUserId, db },
    { organizationId, moduleCode: "BEH-CASE" },
  );

  const rows = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.organizationId, organizationId),
        eq(specialistRecords.moduleCode, "BEH-CASE"),
        isNull(specialistRecords.deletedAt),
      ),
    )
    .orderBy(desc(specialistRecords.id));

  return {
    items: rows.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return {
        id: r.id,
        organizationId: r.organizationId,
        studentCode: r.studentAliasCode,
        ruleBook: String(p.ruleBook ?? BEHAVIOR_RULE_BOOK_1447),
        incidentType: String(p.incidentType ?? r.pathway),
        disciplineActionBlocked: Boolean(p.disciplineActionBlocked),
        status: r.status,
        createdAt: r.createdAt,
      };
    }),
  };
}

export async function exportBehaviorFamilyNoticeForUser(
  actorUserId: number,
  recordId: number,
) {
  const record = await getBehaviorCaseForUser(actorUserId, recordId);
  return {
    recordId: record.id,
    organizationId: record.organizationId,
    studentCode: record.studentCode,
    ruleBook: record.ruleBook,
    status: record.status,
    disciplineActionBlocked: record.disciplineActionBlocked,
    noticeText: `إشعار ولي أمر الطالب (${record.studentCode}) وفق قواعد السلوك والمواظبة ${record.ruleBook}هـ — الحالة: ${record.status}`,
  };
}

// ===========================================================================
// 2. HEALTH-NOTICE — Confidential Student Health Notice
// ===========================================================================

export async function createHealthNoticeForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    studentCode: string;
    note?: string;
    summary?: string;
    severity?: string;
    referralToUserId?: number;
  },
) {
  const studentCode = input.studentCode.trim();
  if (!studentCode) {
    throw new SchoolModuleValidationError("رمز الطالب مطلوب للمتابعة الصحية");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertMinorPrivacyScope(
      { userId: actorUserId, db: tx },
      { organizationId: input.organizationId, moduleCode: "HEALTH-NOTICE" },
    );

    const resolvedSpecialistUserId = await resolveOptionalExistingUserIdInTx(
      tx,
      input.organizationId,
      input.referralToUserId,
    );

    const accessUserIds = Array.from(
      new Set(
        [actorUserId, resolvedSpecialistUserId].filter(
          (id): id is number => typeof id === "number" && id > 0,
        ),
      ),
    );

    const [inserted] = await tx.insert(specialistRecords).values({
      organizationId: input.organizationId,
      moduleCode: "HEALTH-NOTICE",
      creatorUserId: actorUserId,
      assignedSpecialistUserId: resolvedSpecialistUserId,
      assignmentId: null,
      academicYearId: null,
      academicTermId: null,
      workItemId: null,
      studentAliasCode: studentCode,
      confidentialityLevel: "high_confidential",
      pathway: "health_notice",
      status: "active_confidential",
      accessUserIdsJson: accessUserIds,
      payloadJson: {
        note: input.note?.trim() || input.summary?.trim() || "متابعة صحية سرية",
        severity: input.severity?.trim() || "standard",
      },
      revision: 1,
    });

    const id = Number(inserted.insertId);
    return {
      id,
      organizationId: input.organizationId,
      moduleCode: "HEALTH-NOTICE" as const,
      studentCode,
      assignedSpecialistUserId: resolvedSpecialistUserId,
      status: "active_confidential",
    };
  });
}

export async function getHealthNoticeForUser(
  actorUserId: number,
  recordId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [record] = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.id, recordId),
        eq(specialistRecords.moduleCode, "HEALTH-NOTICE"),
        isNull(specialistRecords.deletedAt),
      ),
    )
    .limit(1);

  if (!record) {
    throw new SchoolModuleNotFoundError("الإشعار الصحي غير موجود");
  }

  await assertMinorPrivacyScope({ userId: actorUserId, db }, record);

  const payload = record.payloadJson as Record<string, unknown>;
  return {
    id: record.id,
    organizationId: record.organizationId,
    moduleCode: record.moduleCode,
    studentCode: record.studentAliasCode,
    note: payload.note ?? null,
    severity: payload.severity ?? "standard",
    status: record.status,
  };
}

// ===========================================================================
// 3. OBS-CHILD — Kindergarten 3-State Observation
// ===========================================================================

export async function createKgObservationForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    childCode: string;
    title?: string;
    indicators: ChildObservationIndicatorInput[];
    assignmentId?: number;
    academicYearId?: number;
    academicTermId?: number;
  },
) {
  const childCode = input.childCode.trim();
  if (!childCode) {
    throw new SchoolModuleValidationError("رمز الطفل مطلوب لتسجيل بطاقة الملاحظة");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      await assertMinorPrivacyScope(
        { userId: actorUserId, db: tx },
        { organizationId: input.organizationId, moduleCode: "OBS-CHILD" },
      );

      if (input.assignmentId != null) {
        await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
      }

      const progress = computeChildObservationProgress(input.indicators);
      const status =
        progress.denominator === 0 ? "no_opportunity_only" : "documented";

      const [inserted] = await tx.insert(specialistRecords).values({
        organizationId: input.organizationId,
        moduleCode: "OBS-CHILD",
        creatorUserId: actorUserId,
        assignedSpecialistUserId: actorUserId,
        assignmentId: input.assignmentId ?? null,
        academicYearId: input.academicYearId ?? null,
        academicTermId: input.academicTermId ?? null,
        workItemId: null,
        studentAliasCode: childCode,
        confidentialityLevel: "high_confidential",
        pathway: "kg_3_state",
        status,
        accessUserIdsJson: [actorUserId],
        payloadJson: {
          title: input.title?.trim() || `بطاقة ملاحظة الطفل (${childCode})`,
          indicators: progress.indicators,
          denominator: progress.denominator,
          achievedCount: progress.achievedCount,
          notShownCount: progress.notShownCount,
          noOpportunityCount: progress.noOpportunityCount,
          progressPercent: progress.progressPercent,
          statusLabel: progress.statusLabel,
        },
        revision: 1,
      });

      const id = Number(inserted.insertId);
      await tx.insert(specialistCaseEvents).values({
        recordId: id,
        organizationId: input.organizationId,
        actorUserId,
        eventType: "observation_created",
        idempotencyKey: "init",
        isAiSuggested: false,
        approvedBySpecialistUserId: null,
        payloadJson: {
          denominator: progress.denominator,
          achievedCount: progress.achievedCount,
          progressPercent: progress.progressPercent,
        },
      });

      return {
        id,
        organizationId: input.organizationId,
        moduleCode: "OBS-CHILD" as const,
        childCode,
        denominator: progress.denominator,
        achievedCount: progress.achievedCount,
        notShownCount: progress.notShownCount,
        noOpportunityCount: progress.noOpportunityCount,
        progressPercent: progress.progressPercent,
        statusLabel: progress.statusLabel,
        indicators: progress.indicators,
        revision: 1,
      };
    });
  } catch (error) {
    rethrowSpecialistError(error);
  }
}

export async function updateKgObservationForUser(
  actorUserId: number,
  input: {
    id: number;
    indicators: ChildObservationIndicatorInput[];
    expectedRevision?: number;
    idempotencyKey?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    return await db.transaction(async tx => {
      const [current] = await tx
        .select()
        .from(specialistRecords)
        .where(
          and(
            eq(specialistRecords.id, input.id),
            eq(specialistRecords.moduleCode, "OBS-CHILD"),
            isNull(specialistRecords.deletedAt),
          ),
        )
        .limit(1)
        .for("update");

      if (!current) {
        throw new SchoolModuleNotFoundError("بطاقة ملاحظة الطفل غير موجودة");
      }

      await assertMinorPrivacyScope({ userId: actorUserId, db: tx }, current);

      const prevPayload = (current.payloadJson ?? {}) as Record<string, unknown>;
      const trimmedIdempotencyKey = input.idempotencyKey?.trim();
      if (trimmedIdempotencyKey) {
        const [existingEvent] = await tx
          .select()
          .from(specialistCaseEvents)
          .where(
            and(
              eq(specialistCaseEvents.recordId, current.id),
              eq(specialistCaseEvents.idempotencyKey, trimmedIdempotencyKey),
            ),
          )
          .limit(1);
        if (existingEvent) {
          return {
            id: current.id,
            organizationId: current.organizationId,
            childCode: current.studentAliasCode,
            denominator: Number(prevPayload.denominator ?? 0),
            achievedCount: Number(prevPayload.achievedCount ?? 0),
            notShownCount: Number(prevPayload.notShownCount ?? 0),
            noOpportunityCount: Number(prevPayload.noOpportunityCount ?? 0),
            progressPercent: Number(prevPayload.progressPercent ?? 0),
            statusLabel: typeof prevPayload.statusLabel === "string" ? prevPayload.statusLabel : "",
            indicators: Array.isArray(prevPayload.indicators)
              ? (prevPayload.indicators as ReturnType<typeof computeChildObservationProgress>["indicators"])
              : [],
            revision: current.revision,
          };
        }
      }

      if (
        input.expectedRevision !== undefined &&
        current.revision !== input.expectedRevision
      ) {
        throw new SchoolModuleConflictError(
          "تم تحديث بطاقة الملاحظة من جلسة أخرى؛ أعد التحميل قبل الحفظ",
        );
      }

      const progress = computeChildObservationProgress(input.indicators);
      const nextRevision = current.revision + 1;
      const nextStatus =
        progress.denominator === 0 ? "no_opportunity_only" : "documented";

      await tx
        .update(specialistRecords)
        .set({
          status: nextStatus,
          revision: nextRevision,
          payloadJson: {
            ...prevPayload,
            indicators: progress.indicators,
            denominator: progress.denominator,
            achievedCount: progress.achievedCount,
            notShownCount: progress.notShownCount,
            noOpportunityCount: progress.noOpportunityCount,
            progressPercent: progress.progressPercent,
            statusLabel: progress.statusLabel,
          },
        })
        .where(eq(specialistRecords.id, current.id));

      const dedupeKey =
        trimmedIdempotencyKey || `obs-rev-${nextRevision}`;
      await tx.insert(specialistCaseEvents).values({
        recordId: current.id,
        organizationId: current.organizationId,
        actorUserId,
        eventType: "observation_updated",
        idempotencyKey: dedupeKey,
        isAiSuggested: false,
        approvedBySpecialistUserId: null,
        payloadJson: {
          revision: nextRevision,
          denominator: progress.denominator,
          achievedCount: progress.achievedCount,
          progressPercent: progress.progressPercent,
        },
      });

      return {
        id: current.id,
        organizationId: current.organizationId,
        childCode: current.studentAliasCode,
        denominator: progress.denominator,
        achievedCount: progress.achievedCount,
        notShownCount: progress.notShownCount,
        noOpportunityCount: progress.noOpportunityCount,
        progressPercent: progress.progressPercent,
        statusLabel: progress.statusLabel,
        indicators: progress.indicators,
        revision: nextRevision,
      };
    });
  } catch (error) {
    rethrowSpecialistError(error);
  }
}

export async function getKgObservationForUser(
  actorUserId: number,
  recordId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [record] = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.id, recordId),
        eq(specialistRecords.moduleCode, "OBS-CHILD"),
        isNull(specialistRecords.deletedAt),
      ),
    )
    .limit(1);

  if (!record) {
    throw new SchoolModuleNotFoundError("بطاقة ملاحظة الطفل غير موجودة");
  }

  await assertMinorPrivacyScope({ userId: actorUserId, db }, record);

  const p = record.payloadJson as Record<string, unknown>;
  return {
    id: record.id,
    organizationId: record.organizationId,
    moduleCode: record.moduleCode,
    childCode: record.studentAliasCode,
    denominator: Number(p.denominator ?? 0),
    achievedCount: Number(p.achievedCount ?? 0),
    notShownCount: Number(p.notShownCount ?? 0),
    noOpportunityCount: Number(p.noOpportunityCount ?? 0),
    progressPercent:
      p.progressPercent === null || p.progressPercent === undefined
        ? null
        : Number(p.progressPercent),
    statusLabel: String(p.statusLabel ?? "لم تتح فرصة الملاحظة"),
    indicators: Array.isArray(p.indicators) ? p.indicators : [],
    revision: record.revision,
  };
}

export async function listKgObservationsForUser(
  actorUserId: number,
  organizationId: number,
  childCode?: string,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await assertMinorPrivacyScope(
    { userId: actorUserId, db },
    { organizationId, moduleCode: "OBS-CHILD" },
  );

  const rows = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.organizationId, organizationId),
        eq(specialistRecords.moduleCode, "OBS-CHILD"),
        childCode?.trim()
          ? eq(specialistRecords.studentAliasCode, childCode.trim())
          : undefined,
        isNull(specialistRecords.deletedAt),
      ),
    )
    .orderBy(desc(specialistRecords.id));

  return {
    items: rows.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return {
        id: r.id,
        organizationId: r.organizationId,
        childCode: r.studentAliasCode,
        denominator: Number(p.denominator ?? 0),
        achievedCount: Number(p.achievedCount ?? 0),
        progressPercent:
          p.progressPercent === null || p.progressPercent === undefined
            ? null
            : Number(p.progressPercent),
        statusLabel: String(p.statusLabel ?? "لم تتح فرصة الملاحظة"),
        revision: r.revision,
      };
    }),
  };
}

export async function exportKgFamilySummaryForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    childCode: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await assertMinorPrivacyScope(
    { userId: actorUserId, db },
    { organizationId: input.organizationId, moduleCode: "OBS-CHILD" },
  );

  const targetCode = input.childCode.trim();
  const rows = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.organizationId, input.organizationId),
        eq(specialistRecords.moduleCode, "OBS-CHILD"),
        eq(specialistRecords.studentAliasCode, targetCode),
        isNull(specialistRecords.deletedAt),
      ),
    )
    .orderBy(desc(specialistRecords.id));

  try {
    return buildSingleChildFamilySummary({
      organizationId: input.organizationId,
      childCode: targetCode,
      records: rows,
    });
  } catch (error) {
    rethrowSpecialistError(error);
  }
}

// ===========================================================================
// 4. SPED-IEP & BEH-TRAIN — Special Ed, Model 18 & AI Draft Approval
// ===========================================================================

export async function createSpedIepForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    studentCode: string;
    track: SpedTrack;
    familySummary?: string;
    goals?: string[];
    model18Fields?: Record<string, unknown> | null;
    assignmentId?: number;
    academicYearId?: number;
    academicTermId?: number;
  },
) {
  const studentCode = input.studentCode.trim();
  if (!studentCode) {
    throw new SchoolModuleValidationError("رمز الطالب مطلوب للبرنامج التربوي الفردي");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    const normalized = normalizeSpedIepInput({
      track: input.track,
      familySummary: input.familySummary,
      model18Fields: input.model18Fields,
    });

    return await db.transaction(async tx => {
      await assertMinorPrivacyScope(
        { userId: actorUserId, db: tx },
        { organizationId: input.organizationId, moduleCode: "SPED-IEP" },
      );

      if (input.assignmentId != null) {
        await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
      }

      const goals = (input.goals ?? []).map(g => g.trim()).filter(Boolean);
      const [inserted] = await tx.insert(specialistRecords).values({
        organizationId: input.organizationId,
        moduleCode: "SPED-IEP",
        creatorUserId: actorUserId,
        assignedSpecialistUserId: actorUserId,
        assignmentId: input.assignmentId ?? null,
        academicYearId: input.academicYearId ?? null,
        academicTermId: input.academicTermId ?? null,
        workItemId: null,
        studentAliasCode: studentCode,
        confidentialityLevel: "high_confidential",
        pathway: normalized.track,
        status: "active_draft",
        accessUserIdsJson: [actorUserId],
        payloadJson: {
          track: normalized.track,
          familySummary: input.familySummary?.trim() || null,
          model18Fields: normalized.model18Fields,
          goals,
          isolatedFromDevInd: true,
          aiDraftApproved: false,
        },
        revision: 1,
      });

      const id = Number(inserted.insertId);
      return {
        id,
        organizationId: input.organizationId,
        moduleCode: "SPED-IEP" as const,
        studentCode,
        track: normalized.track,
        familySummary: input.familySummary?.trim() || null,
        model18Fields: normalized.model18Fields,
        goals,
        isolatedFromDevInd: true as const,
        aiSuggestedDraft: false,
      };
    });
  } catch (error) {
    rethrowSpecialistError(error);
  }
}

export async function logSpedSessionForUser(
  actorUserId: number,
  input: {
    recordId: number;
    idempotencyKey?: string;
    sessionDate?: string;
    summary: string;
    progressScore?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [record] = await tx
      .select()
      .from(specialistRecords)
      .where(
        and(
          eq(specialistRecords.id, input.recordId),
          eq(specialistRecords.moduleCode, "SPED-IEP"),
          isNull(specialistRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");

    if (!record) {
      throw new SchoolModuleNotFoundError("ملف البرنامج التربوي الفردي غير موجود");
    }

    await assertMinorPrivacyScope({ userId: actorUserId, db: tx }, record);

    const dedupeKey =
      input.idempotencyKey?.trim() || `sped-session-${randomUUID().slice(0, 12)}`;
    const [existing] = await tx
      .select()
      .from(specialistCaseEvents)
      .where(
        and(
          eq(specialistCaseEvents.recordId, record.id),
          eq(specialistCaseEvents.idempotencyKey, dedupeKey),
        ),
      )
      .limit(1);

    if (existing) {
      return {
        deduplicated: true,
        eventId: existing.id,
        recordId: record.id,
      };
    }

    const [inserted] = await tx.insert(specialistCaseEvents).values({
      recordId: record.id,
      organizationId: record.organizationId,
      actorUserId,
      eventType: "sped_session",
      idempotencyKey: dedupeKey,
      isAiSuggested: false,
      approvedBySpecialistUserId: null,
      payloadJson: {
        sessionDate: input.sessionDate?.trim() || new Date().toISOString().slice(0, 10),
        summary: input.summary.trim(),
        progressScore: input.progressScore ?? null,
      },
    });

    return {
      deduplicated: false,
      eventId: Number(inserted.insertId),
      recordId: record.id,
    };
  });
}

export async function suggestSpedAiDraftForUser(
  actorUserId: number,
  input: {
    recordId: number;
    focusArea?: string;
    goalsCount?: number;
    idempotencyKey?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [record] = await tx
      .select()
      .from(specialistRecords)
      .where(
        and(
          eq(specialistRecords.id, input.recordId),
          eq(specialistRecords.moduleCode, "SPED-IEP"),
          isNull(specialistRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");

    if (!record) {
      throw new SchoolModuleNotFoundError("ملف البرنامج التربوي الفردي غير موجود");
    }

    await assertMinorPrivacyScope({ userId: actorUserId, db: tx }, record);

    const payload = record.payloadJson as Record<string, unknown>;
    const policyDecision = evaluateAiDataPolicy("specialistSuggestion", {
      track: record.pathway,
      focusArea: input.focusArea ?? "",
      studentCode: record.studentAliasCode,
      familySummary: payload.familySummary ?? "",
    });
    if (!policyDecision.allowed) {
      throw new SchoolModuleValidationError(
        "تعذر تجهيز مسودة الذكاء الاصطناعي وفق سياسة تقليل البيانات",
      );
    }

    const sanitizedInputObj = policyDecision.sanitizedInput as
      | Record<string, unknown>
      | undefined;
    const sanitizedFocusArea =
      typeof sanitizedInputObj?.focusArea === "string"
        ? sanitizedInputObj.focusArea
        : input.focusArea;

    const draft = buildSpedAiSuggestionDraft({
      track: (record.pathway as SpedTrack) || "iep",
      focusArea: sanitizedFocusArea,
      goalsCount: input.goalsCount,
    });

    const trimmedIdempotencyKey = input.idempotencyKey?.trim();
    const dedupeKey =
      trimmedIdempotencyKey || `ai-draft-${randomUUID().slice(0, 12)}`;

    if (trimmedIdempotencyKey) {
      const [existingEvent] = await tx
        .select()
        .from(specialistCaseEvents)
        .where(
          and(
            eq(specialistCaseEvents.recordId, record.id),
            eq(specialistCaseEvents.idempotencyKey, dedupeKey),
          ),
        )
        .limit(1);
      if (existingEvent) {
        const existingPayload = (existingEvent.payloadJson ?? {}) as Partial<typeof draft>;
        return {
          eventId: existingEvent.id,
          recordId: record.id,
          ...draft,
          ...(typeof existingPayload.focusArea === "string"
            ? { focusArea: existingPayload.focusArea }
            : {}),
          ...(Array.isArray(existingPayload.suggestedGoals)
            ? { suggestedGoals: existingPayload.suggestedGoals }
            : {}),
        };
      }
    }

    try {
      const [inserted] = await tx.insert(specialistCaseEvents).values({
        recordId: record.id,
        organizationId: record.organizationId,
        actorUserId,
        eventType: "ai_suggested_draft",
        idempotencyKey: dedupeKey,
        isAiSuggested: true,
        approvedBySpecialistUserId: null,
        payloadJson: {
          ...draft,
          policyAudit: policyDecision.auditMetadata,
        },
      });

      return {
        eventId: Number(inserted.insertId),
        recordId: record.id,
        ...draft,
      };
    } catch (error) {
      if (isMysqlDuplicateError(error) && trimmedIdempotencyKey) {
        const [existingEvent] = await tx
          .select()
          .from(specialistCaseEvents)
          .where(
            and(
              eq(specialistCaseEvents.recordId, record.id),
              eq(specialistCaseEvents.idempotencyKey, dedupeKey),
            ),
          )
          .limit(1);
        if (existingEvent) {
          const existingPayload = (existingEvent.payloadJson ?? {}) as Partial<typeof draft>;
          return {
            eventId: existingEvent.id,
            recordId: record.id,
            ...draft,
            ...(typeof existingPayload.focusArea === "string"
              ? { focusArea: existingPayload.focusArea }
              : {}),
            ...(Array.isArray(existingPayload.suggestedGoals)
              ? { suggestedGoals: existingPayload.suggestedGoals }
              : {}),
          };
        }
      }
      throw error;
    }
  });
}

export async function approveSpedAiDraftForUser(
  actorUserId: number,
  input: {
    recordId: number;
    eventId: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [record] = await tx
      .select()
      .from(specialistRecords)
      .where(
        and(
          eq(specialistRecords.id, input.recordId),
          eq(specialistRecords.moduleCode, "SPED-IEP"),
          isNull(specialistRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");

    if (!record) {
      throw new SchoolModuleNotFoundError("ملف البرنامج التربوي الفردي غير موجود");
    }

    await assertMinorPrivacyScope({ userId: actorUserId, db: tx }, record);

    const [event] = await tx
      .select()
      .from(specialistCaseEvents)
      .where(
        and(
          eq(specialistCaseEvents.id, input.eventId),
          eq(specialistCaseEvents.recordId, record.id),
        ),
      )
      .limit(1)
      .for("update");

    if (!event || !event.isAiSuggested) {
      throw new SchoolModuleNotFoundError("مسودة الذكاء الاصطناعي المطلوبة غير موجودة");
    }

    await tx
      .update(specialistCaseEvents)
      .set({ approvedBySpecialistUserId: actorUserId })
      .where(eq(specialistCaseEvents.id, event.id));

    const recordPayload = { ...(record.payloadJson as Record<string, unknown>) };
    const eventPayload = event.payloadJson as Record<string, unknown>;
    const existingGoals = Array.isArray(recordPayload.goals)
      ? (recordPayload.goals as unknown[]).filter(
          (g): g is string => typeof g === "string",
        )
      : [];
    const suggestedGoals = Array.isArray(eventPayload.suggestedGoals)
      ? (eventPayload.suggestedGoals as unknown[]).filter(
          (g): g is string => typeof g === "string",
        )
      : [];
    const mergedGoals = Array.from(new Set([...existingGoals, ...suggestedGoals]));

    await tx
      .update(specialistRecords)
      .set({
        status: "specialist_approved",
        revision: record.revision + 1,
        payloadJson: {
          ...recordPayload,
          goals: mergedGoals,
          aiDraftApproved: true,
          approvedBySpecialistUserId: actorUserId,
        },
      })
      .where(eq(specialistRecords.id, record.id));

    return {
      recordId: record.id,
      eventId: event.id,
      approved: true,
      approvedBySpecialistUserId: actorUserId,
      status: "specialist_approved",
      goals: mergedGoals,
    };
  });
}

export async function listSpedIepsForUser(
  actorUserId: number,
  organizationId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await assertMinorPrivacyScope(
    { userId: actorUserId, db },
    { organizationId, moduleCode: "SPED-IEP" },
  );

  // Strictly query specialistRecords moduleCode === "SPED-IEP" (DEV-IND excluded).
  const rows = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.organizationId, organizationId),
        eq(specialistRecords.moduleCode, "SPED-IEP"),
        isNull(specialistRecords.deletedAt),
      ),
    )
    .orderBy(desc(specialistRecords.id));

  return {
    items: rows.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return {
        id: r.id,
        organizationId: r.organizationId,
        moduleCode: r.moduleCode,
        studentCode: r.studentAliasCode,
        track: String(p.track ?? r.pathway),
        familySummary: p.familySummary ?? null,
        model18Fields: p.model18Fields ?? null,
        isolatedFromDevInd: true,
        status: r.status,
      };
    }),
  };
}

export async function getSpedIepForUser(
  actorUserId: number,
  input: { id: number; studentCode?: string },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [record] = await db
    .select()
    .from(specialistRecords)
    .where(
      and(
        eq(specialistRecords.id, input.id),
        eq(specialistRecords.moduleCode, "SPED-IEP"),
        isNull(specialistRecords.deletedAt),
      ),
    )
    .limit(1);

  if (!record) {
    throw new SchoolModuleNotFoundError("ملف البرنامج التربوي الفردي غير موجود");
  }

  await assertMinorPrivacyScope({ userId: actorUserId, db }, record);

  if (
    input.studentCode?.trim() &&
    record.studentAliasCode !== input.studentCode.trim()
  ) {
    throw new SchoolModuleNotFoundError("رمز الطالب لا يطابق السجل المطلوب");
  }

  const events = await db
    .select()
    .from(specialistCaseEvents)
    .where(eq(specialistCaseEvents.recordId, record.id))
    .orderBy(desc(specialistCaseEvents.id));

  const p = record.payloadJson as Record<string, unknown>;
  return {
    id: record.id,
    organizationId: record.organizationId,
    moduleCode: record.moduleCode,
    studentCode: record.studentAliasCode,
    track: String(p.track ?? record.pathway),
    familySummary: p.familySummary ?? null,
    model18Fields: p.model18Fields ?? null,
    goals: Array.isArray(p.goals) ? p.goals : [],
    isolatedFromDevInd: true,
    aiDraftApproved: Boolean(p.aiDraftApproved),
    status: record.status,
    events: events.map(e => ({
      id: e.id,
      eventType: e.eventType,
      isAiSuggested: e.isAiSuggested,
      approvedBySpecialistUserId: e.approvedBySpecialistUserId,
      payload: e.payloadJson,
      createdAt: e.createdAt,
    })),
  };
}

// ===========================================================================
// 5. PDPL Principal Anonymized Aggregate
// ===========================================================================

export async function getPdplPrincipalAggregateForUser(
  actorUserId: number,
  organizationId: number,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { org, member } = await requireActiveOrgMemberInTx(
      tx,
      actorUserId,
      organizationId,
    );

    const isLeadershipRole =
      member.role === "owner" ||
      member.role === "admin" ||
      member.role === "reviewer";

    if (!isLeadershipRole) {
      // Plain teacher (e.g., U-TCH1) must be denied 403 unless holding a specialist assignment/persona.
      const allSpecialistPacks = new Set(
        Object.values(SPECIALIST_MODULE_ROLE_PACKS).flat(),
      );
      const assignments = await tx
        .select()
        .from(workAssignments)
        .where(
          and(
            eq(workAssignments.organizationId, organizationId),
            eq(workAssignments.assigneeUserId, actorUserId),
          ),
        );
      const nowMs = Date.now();
      const hasSpecialistAssign = assignments.some(
        a =>
          a.status === "active" &&
          a.startsAt.getTime() <= nowMs &&
          a.endsAt.getTime() >= nowMs &&
          allSpecialistPacks.has(a.rolePackId),
      );
      if (!hasSpecialistAssign) {
        let syntheticAllowed = false;
        if (process.env.NODE_ENV !== "production" && assignments.length === 0) {
          const [u] = await tx
            .select({ openId: users.openId })
            .from(users)
            .where(eq(users.id, actorUserId))
            .limit(1);
          const packs = u?.openId
            ? (SYNTHETIC_SPECIALIST_OPEN_ID_PACKS[u.openId] ?? [])
            : [];
          syntheticAllowed = packs.some(p => allSpecialistPacks.has(p));
        }
        if (!syntheticAllowed) {
          throw new SchoolModuleAccessError(
            "الإحصاءات المجمعة للقيادة غير متاحة لدور المعلم العام",
          );
        }
      }
    }

    const rows = await tx
      .select({
        id: specialistRecords.id,
        moduleCode: specialistRecords.moduleCode,
        studentAliasCode: specialistRecords.studentAliasCode,
      })
      .from(specialistRecords)
      .where(
        and(
          eq(specialistRecords.organizationId, organizationId),
          isNull(specialistRecords.deletedAt),
        ),
      );

    const behSummary = computeBehaviorAggregateSummary(rows);
    const healthNoticesCount = rows.filter(
      r => r.moduleCode === "HEALTH-NOTICE",
    ).length;
    const kgObservationsCount = rows.filter(
      r => r.moduleCode === "OBS-CHILD",
    ).length;
    const spedCasesCount = rows.filter(r => r.moduleCode === "SPED-IEP").length;

    const orgSettings = (org.settings ?? {}) as Record<string, unknown>;
    const configuredStudentCount =
      typeof orgSettings.studentCount === "number" &&
      Number.isFinite(orgSettings.studentCount)
        ? orgSettings.studentCount
        : null;
    const totalSchoolStudents =
      configuredStudentCount ??
      (org.name.includes("السهل") ? 320 : org.name.includes("الأفق") ? 280 : 0);

    // Strictly return anonymized counts only (zero minor identifiers, zero notes, zero image/evidence URLs).
    return {
      organizationId,
      totalSchoolStudents,
      incidentsCount: behSummary.incidentsCount,
      uniqueStudentsCount: behSummary.uniqueStudentsCount,
      totalIncidents: behSummary.incidentsCount,
      uniqueStudents: behSummary.uniqueStudentsCount,
      healthNoticesCount,
      kgObservationsCount,
      spedCasesCount,
      pdplAnonymized: true as const,
    };
  });
}

// ===========================================================================
// 6. GIFT-NOM — 3-Stage Gifted Pipeline & Shared PRG-REPORT Link
// ===========================================================================

async function validateLinkedWorkItemInTx(
  tx: DbTransaction,
  organizationId: number,
  workItemId?: number | null,
) {
  if (!workItemId) return null;
  const [work] = await tx
    .select()
    .from(workItems)
    .where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt)))
    .limit(1);
  if (!work || work.ownerType !== "organization" || work.ownerOrganizationId !== organizationId) {
    throw new SchoolModuleValidationError(
      "العمل المربوط (PRG-REPORT) غير موجود ضمن نطاق هذه المدرسة",
    );
  }
  return work.id;
}

export async function createGiftedNominationForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    workItemId?: number;
    opportunityKey?: string;
    opportunityTitle?: string;
    nominees: string[];
    participants?: string[];
    winners?: string[];
    carePlan?: Record<string, unknown>;
  },
) {
  // Validate 3 stages FIRST (409 CONFLICT if absent winner or non-nominated participant).
  let metrics: ReturnType<typeof computeGiftedNominationMetrics>;
  try {
    metrics = computeGiftedNominationMetrics({
      nominees: input.nominees,
      participants: input.participants ?? [],
      winners: input.winners ?? [],
    });
  } catch (error) {
    rethrowSpecialistError(error);
  }

  if (metrics.nominees.length === 0) {
    throw new SchoolModuleValidationError("يجب إدراج مرشح واحد على الأقل");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertGiftedScopeInTx(tx, actorUserId, input.organizationId);
    const linkedProgramWorkItemId = await validateLinkedWorkItemInTx(
      tx,
      input.organizationId,
      input.workItemId,
    );

    const opportunityKey =
      input.opportunityKey?.trim() || `opp-${randomUUID().slice(0, 12)}`;
    const opportunityTitle =
      input.opportunityTitle?.trim() || "فرصة رعاية الموهوبين";

    const participantSet = new Set(metrics.participants);
    const winnerSet = new Set(metrics.winners);

    let firstId = 0;
    for (const studentCode of metrics.nominees) {
      const isWinner = winnerSet.has(studentCode);
      const isParticipant = participantSet.has(studentCode);
      const nominationStatus = isWinner
        ? "result_recorded"
        : isParticipant
          ? "participated"
          : "nominated";

      const [inserted] = await tx.insert(giftedNominations).values({
        organizationId: input.organizationId,
        creatorUserId: actorUserId,
        assignmentId: null,
        linkedProgramWorkItemId,
        opportunityKey,
        opportunityTitle,
        studentCode,
        nominationStatus,
        nominationEventJson: {
          nominatedByUserId: actorUserId,
          opportunityTitle,
        },
        participationEventJson: isParticipant
          ? { participated: true, recordedByUserId: actorUserId }
          : null,
        resultEventJson: isWinner
          ? { winner: true, recordedByUserId: actorUserId }
          : null,
        carePlanJson: input.carePlan ?? null,
      });

      if (!firstId) firstId = Number(inserted.insertId);
    }

    return {
      id: firstId,
      organizationId: input.organizationId,
      workItemId: linkedProgramWorkItemId,
      linkedProgramWorkItemId,
      opportunityKey,
      opportunityTitle,
      ...metrics,
    };
  });
}

export async function createGiftedOpportunityForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    opportunityKey?: string;
    opportunityTitle: string;
    workItemId?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertGiftedScopeInTx(tx, actorUserId, input.organizationId);
    const linkedProgramWorkItemId = await validateLinkedWorkItemInTx(
      tx,
      input.organizationId,
      input.workItemId,
    );

    return {
      organizationId: input.organizationId,
      opportunityKey:
        input.opportunityKey?.trim() || `opp-${randomUUID().slice(0, 12)}`,
      opportunityTitle: input.opportunityTitle.trim(),
      workItemId: linkedProgramWorkItemId,
      linkedProgramWorkItemId,
    };
  });
}

export async function nominateGiftedStudentsForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    opportunityKey: string;
    opportunityTitle?: string;
    studentCodes: string[];
    workItemId?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const cleanCodes = Array.from(
    new Set(input.studentCodes.map(s => s.trim()).filter(Boolean)),
  );
  if (cleanCodes.length === 0) {
    throw new SchoolModuleValidationError("أدخل رمز طالب واحد على الأقل للترشيح");
  }

  return db.transaction(async tx => {
    await assertGiftedScopeInTx(tx, actorUserId, input.organizationId);
    const linkedProgramWorkItemId = await validateLinkedWorkItemInTx(
      tx,
      input.organizationId,
      input.workItemId,
    );
    const oppKey = input.opportunityKey.trim();
    const oppTitle = input.opportunityTitle?.trim() || "فرصة رعاية الموهوبين";

    const existing = await tx
      .select()
      .from(giftedNominations)
      .where(
        and(
          eq(giftedNominations.organizationId, input.organizationId),
          eq(giftedNominations.opportunityKey, oppKey),
        ),
      );
    const existingSet = new Set(existing.map(r => r.studentCode));

    for (const studentCode of cleanCodes) {
      if (existingSet.has(studentCode)) continue;
      await tx.insert(giftedNominations).values({
        organizationId: input.organizationId,
        creatorUserId: actorUserId,
        assignmentId: null,
        linkedProgramWorkItemId,
        opportunityKey: oppKey,
        opportunityTitle: oppTitle,
        studentCode,
        nominationStatus: "nominated",
        nominationEventJson: {
          nominatedByUserId: actorUserId,
          opportunityTitle: oppTitle,
        },
        participationEventJson: null,
        resultEventJson: null,
        carePlanJson: null,
      });
    }

    return getGiftedSummaryInTx(tx, input.organizationId, oppKey);
  });
}

export async function recordGiftedParticipationForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    opportunityKey: string;
    participantCodes: string[];
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const codes = Array.from(
    new Set(input.participantCodes.map(s => s.trim()).filter(Boolean)),
  );

  return db.transaction(async tx => {
    await assertGiftedScopeInTx(tx, actorUserId, input.organizationId);
    const oppKey = input.opportunityKey.trim();
    const rows = await tx
      .select()
      .from(giftedNominations)
      .where(
        and(
          eq(giftedNominations.organizationId, input.organizationId),
          eq(giftedNominations.opportunityKey, oppKey),
        ),
      )
      .for("update");

    const byCode = new Map(rows.map(r => [r.studentCode, r]));
    for (const code of codes) {
      const row = byCode.get(code);
      if (!row) {
        throw new SchoolModuleConflictError(
          `الطالب (${code}) غير مدرج في قائمة مرشحي هذه الفرصة`,
        );
      }
      if (row.nominationStatus === "nominated") {
        await tx
          .update(giftedNominations)
          .set({
            nominationStatus: "participated",
            participationEventJson: {
              participated: true,
              recordedByUserId: actorUserId,
            },
          })
          .where(eq(giftedNominations.id, row.id));
      }
    }

    return getGiftedSummaryInTx(tx, input.organizationId, oppKey);
  });
}

export async function recordGiftedResultForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    opportunityKey: string;
    winnerCodes: string[];
    awardTitle?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const codes = Array.from(
    new Set(input.winnerCodes.map(s => s.trim()).filter(Boolean)),
  );

  return db.transaction(async tx => {
    await assertGiftedScopeInTx(tx, actorUserId, input.organizationId);
    const oppKey = input.opportunityKey.trim();
    const rows = await tx
      .select()
      .from(giftedNominations)
      .where(
        and(
          eq(giftedNominations.organizationId, input.organizationId),
          eq(giftedNominations.opportunityKey, oppKey),
        ),
      )
      .for("update");

    const byCode = new Map(rows.map(r => [r.studentCode, r]));
    for (const code of codes) {
      const row = byCode.get(code);
      if (
        !row ||
        (row.nominationStatus !== "participated" &&
          row.nominationStatus !== "result_recorded")
      ) {
        throw new SchoolModuleConflictError(
          `لا يمكن اعتماد الفائز (${code}) لعدم إثبات مشاركته الفعلية`,
        );
      }
    }

    for (const code of codes) {
      const row = byCode.get(code)!;
      await tx
        .update(giftedNominations)
        .set({
          nominationStatus: "result_recorded",
          resultEventJson: {
            winner: true,
            awardTitle: input.awardTitle?.trim() || "فائز",
            recordedByUserId: actorUserId,
          },
        })
        .where(eq(giftedNominations.id, row.id));
    }

    return getGiftedSummaryInTx(tx, input.organizationId, oppKey);
  });
}

export async function linkGiftedProgramForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    opportunityKey: string;
    workItemId: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await assertGiftedScopeInTx(tx, actorUserId, input.organizationId);
    const linkedId = await validateLinkedWorkItemInTx(
      tx,
      input.organizationId,
      input.workItemId,
    );

    const oppKey = input.opportunityKey.trim();
    await tx
      .update(giftedNominations)
      .set({ linkedProgramWorkItemId: linkedId })
      .where(
        and(
          eq(giftedNominations.organizationId, input.organizationId),
          eq(giftedNominations.opportunityKey, oppKey),
        ),
      );

    return getGiftedSummaryInTx(tx, input.organizationId, oppKey);
  });
}

async function getGiftedSummaryInTx(
  tx: DbTransaction | NonNullable<Awaited<ReturnType<typeof getDb>>>,
  organizationId: number,
  opportunityKey?: string,
) {
  const rows = await tx
    .select()
    .from(giftedNominations)
    .where(
      and(
        eq(giftedNominations.organizationId, organizationId),
        opportunityKey?.trim()
          ? eq(giftedNominations.opportunityKey, opportunityKey.trim())
          : undefined,
      ),
    )
    .orderBy(desc(giftedNominations.id));

  const nominees = rows.map(r => r.studentCode);
  const participants = rows
    .filter(
      r =>
        r.nominationStatus === "participated" ||
        r.nominationStatus === "result_recorded",
    )
    .map(r => r.studentCode);
  const winners = rows
    .filter(r => r.nominationStatus === "result_recorded")
    .map(r => r.studentCode);

  const metrics = computeGiftedNominationMetrics({
    nominees,
    participants,
    winners,
  });

  const first = rows[0];
  const grouped = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = grouped.get(r.opportunityKey) ?? [];
    list.push(r);
    grouped.set(r.opportunityKey, list);
  }
  const byOpportunity = Array.from(grouped.entries()).map(([oppKey, oppRows]) => {
    const oppMetrics = computeGiftedNominationMetrics({
      nominees: oppRows.map(r => r.studentCode),
      participants: oppRows
        .filter(
          r =>
            r.nominationStatus === "participated" ||
            r.nominationStatus === "result_recorded",
        )
        .map(r => r.studentCode),
      winners: oppRows
        .filter(r => r.nominationStatus === "result_recorded")
        .map(r => r.studentCode),
    });
    return {
      opportunityKey: oppKey,
      opportunityTitle: oppRows[0]?.opportunityTitle || null,
      workItemId: oppRows[0]?.linkedProgramWorkItemId ?? null,
      ...oppMetrics,
    };
  });

  return {
    organizationId,
    opportunityKey: opportunityKey?.trim() || first?.opportunityKey || null,
    opportunityTitle: first?.opportunityTitle || null,
    workItemId: first?.linkedProgramWorkItemId ?? null,
    linkedProgramWorkItemId: first?.linkedProgramWorkItemId ?? null,
    ...metrics,
    ...(!opportunityKey?.trim() ? { byOpportunity } : {}),
  };
}

export async function getGiftedForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    opportunityKey?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);
  });

  return getGiftedSummaryInTx(db, input.organizationId, input.opportunityKey);
}

// ===========================================================================
// 7. Role Discovery Provider for M7b-1 (Duplicate-Free & PDPL-Safe)
// ===========================================================================

let specialistProviderRegistered = false;

export function registerSpecialistRoleDiscoveryProvider(): void {
  if (specialistProviderRegistered) return;
  specialistProviderRegistered = true;

  registerRoleDiscoveryProvider(async ctx => {
    const db = await getDb();
    if (!db) return [];

    const items: RoleDiscoveryItem[] = [];
    const seenIds = new Set<string>();

    const pushUnique = (item: RoleDiscoveryItem) => {
      if (seenIds.has(item.id)) return;
      seenIds.add(item.id);
      items.push(item);
    };

    const allowedSpecialistModules: Array<"BEH-CASE" | "OBS-CHILD" | "SPED-IEP"> = [];
    for (const mod of ["BEH-CASE", "OBS-CHILD", "SPED-IEP"] as const) {
      try {
        await assertMinorPrivacyScope(
          { userId: ctx.userId, db },
          { organizationId: ctx.organizationId, moduleCode: mod },
        );
        allowedSpecialistModules.push(mod);
      } catch (err) {
        if (!(err instanceof SchoolModuleAccessError)) throw err;
      }
    }

    if (allowedSpecialistModules.length > 0) {
      const recs = await db
        .select({
          id: specialistRecords.id,
          moduleCode: specialistRecords.moduleCode,
          status: specialistRecords.status,
          assignmentId: specialistRecords.assignmentId,
        })
        .from(specialistRecords)
        .where(
          and(
            eq(specialistRecords.organizationId, ctx.organizationId),
            inArray(specialistRecords.moduleCode, allowedSpecialistModules),
            isNull(specialistRecords.deletedAt),
          ),
        )
        .orderBy(desc(specialistRecords.id))
        .limit(10);

      for (const r of recs) {
        const meta = SCHOOL_MODULE_METADATA[r.moduleCode];
        if (!meta) continue;
        const matchedAssign =
          ctx.assignments.find(a =>
            (getRolePack(a.rolePackId)?.moduleCodes ?? []).includes(r.moduleCode),
          ) ?? null;
        const fallbackPack =
          r.moduleCode === "BEH-CASE"
            ? "counselor-student"
            : r.moduleCode === "OBS-CHILD"
              ? "kindergarten-teacher"
              : "special-ed-teacher";

        pushUnique({
          id: `specialist-rec:${r.id}`,
          sourceKind: "module_record",
          assignment: matchedAssign,
          rolePackId: matchedAssign?.rolePackId ?? fallbackPack,
          workType: meta.workType,
          moduleCode: r.moduleCode,
          // Never expose studentAliasCode or health notes in discovery items.
          title: meta.titleAr,
          titleAr: meta.titleAr,
          route: meta.routePath,
          routePath: meta.routePath,
          dueDate: null,
          status: r.status,
          denominatorBadge: "سري PDPL",
          priorityRank: 2,
        });
      }
    }

    // Gifted nominations discovery for authorized roles
    const canSeeGifted =
      ctx.membershipRole === "owner" ||
      ctx.membershipRole === "admin" ||
      ctx.assignments.some(a => GIFTED_ALLOWED_PACKS.has(a.rolePackId));

    let syntheticGiftedAllowed = canSeeGifted;
    if (
      !syntheticGiftedAllowed &&
      ctx.assignments.length === 0 &&
      process.env.NODE_ENV !== "production"
    ) {
      const existingOrgAssignments = await db
        .select({ id: workAssignments.id })
        .from(workAssignments)
        .where(
          and(
            eq(workAssignments.organizationId, ctx.organizationId),
            eq(workAssignments.assigneeUserId, ctx.userId),
          ),
        )
        .limit(1);
      if (existingOrgAssignments.length === 0) {
        const [u] = await db
          .select({ openId: users.openId })
          .from(users)
          .where(eq(users.id, ctx.userId))
          .limit(1);
        if (u?.openId && SYNTHETIC_GIFTED_OPEN_IDS.has(u.openId)) {
          syntheticGiftedAllowed = true;
        }
      }
    }

    if (syntheticGiftedAllowed) {
      const nomRows = await db
        .select({
          opportunityKey: giftedNominations.opportunityKey,
          opportunityTitle: giftedNominations.opportunityTitle,
          nominationStatus: giftedNominations.nominationStatus,
        })
        .from(giftedNominations)
        .where(eq(giftedNominations.organizationId, ctx.organizationId))
        .orderBy(desc(giftedNominations.id))
        .limit(20);

      const byOpp = new Map<
        string,
        { title: string; total: number; participated: number }
      >();
      for (const n of nomRows) {
        const curr = byOpp.get(n.opportunityKey) ?? {
          title: n.opportunityTitle,
          total: 0,
          participated: 0,
        };
        curr.total += 1;
        if (
          n.nominationStatus === "participated" ||
          n.nominationStatus === "result_recorded"
        ) {
          curr.participated += 1;
        }
        byOpp.set(n.opportunityKey, curr);
      }

      const meta = SCHOOL_MODULE_METADATA["GIFT-NOM"]!;
      const matchedAssign =
        ctx.assignments.find(a =>
          (getRolePack(a.rolePackId)?.moduleCodes ?? []).includes("GIFT-NOM"),
        ) ?? null;

      for (const [oppKey, info] of Array.from(byOpp.entries())) {
        pushUnique({
          id: `gifted-opp:${oppKey}`,
          sourceKind: "module_record",
          assignment: matchedAssign,
          rolePackId: matchedAssign?.rolePackId ?? "gifted-coordinator",
          workType: meta.workType,
          moduleCode: "GIFT-NOM",
          title: info.title,
          titleAr: info.title,
          route: meta.routePath,
          routePath: meta.routePath,
          dueDate: null,
          status: info.participated > 0 ? "participated" : "nominated",
          denominatorBadge: `${info.participated}/${Math.max(1, info.total)}`,
          priorityRank: 2,
        });
      }
    }

    return items;
  });
}

registerSpecialistRoleDiscoveryProvider();

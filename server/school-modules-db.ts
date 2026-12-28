import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { isAssignmentWritableNow } from "./assignment-db";
import {
  assets,
  memberships,
  organizations,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import {
  inventoryItems,
  schoolModuleRecords,
  waitDutyExecutions,
  waitDutyRecords,
  workAssignments,
  type SchoolModuleRecord,
  type WaitDutyRecord,
} from "../drizzle/school-modules";
import {
  DEFAULT_OFFICIAL_HOLIDAYS,
  detectHolidayOverlaps,
  shiftOpenDraftWeeks,
  type CurriculumPlanWeek,
} from "../shared/hijri-school-triggers";
import {
  validateQuranQuotesInText,
  type QuranValidationResult,
} from "../shared/quran-guard";
import { isValidRolePackId } from "../shared/role-pack-registry";
import {
  getCurrentSaudiAcademicWeek,
  getOfficialHolidaysForRegion,
  parseRiyadhEndOfDay,
  resolveSaudiCalendarRegion,
  toRiyadhIsoDate,
  type SaudiCalendarRegion,
} from "../shared/saudi-calendar-2026";
import {
  computeMeetingAttendancePercent,
  computeOperationalPlanSummary,
  sanitizeModuleReportIdentity,
  SCHOOL_MODULE_METADATA,
  validateMeetingApproval,
  type CurriculumOpenDraft,
  type CurriculumPublishedVersion,
  type MeetingDecisionItem,
  type MeetingMinutesFrozenVersion,
  type ModuleRecordFrozenSnapshot,
  type OperationalPlanGoal,
  type OperationalPlanProgram,
  type SafetyReadinessSummary,
  type WaitDutyExecutionReceipt,
} from "../shared/school-modules-contracts";
import { captureAcademicContext } from "./account-db";
import { getDb } from "./db";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type OrgRole = "owner" | "admin" | "reviewer" | "member";

export class SchoolModuleAccessError extends Error {
  constructor(message = "لا تملك صلاحية الوصول إلى هذا السجل المدرسي") {
    super(message);
    this.name = "SchoolModuleAccessError";
  }
}

export class SchoolModuleValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchoolModuleValidationError";
  }
}

export class SchoolModuleConflictError extends Error {
  constructor(message = "تعارض في البيانات أو رقم المراجعة؛ أعد المحاولة بعد التحديث") {
    super(message);
    this.name = "SchoolModuleConflictError";
  }
}

export class SchoolModuleNotFoundError extends Error {
  constructor(message = "السجل المطلوب غير موجود") {
    super(message);
    this.name = "SchoolModuleNotFoundError";
  }
}

function getAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

function isMysqlDuplicateError(error: unknown): boolean {
  let curr: unknown = error;
  while (curr && typeof curr === "object") {
    const obj = curr as { code?: unknown; errno?: unknown; cause?: unknown };
    if (obj.code === "ER_DUP_ENTRY" || obj.errno === 1062) return true;
    curr = obj.cause;
  }
  return false;
}

export function sanitizeReportIdentity(rawIdentity: unknown, fallbackSchoolName?: string) {
  return sanitizeModuleReportIdentity(rawIdentity, fallbackSchoolName);
}

function collectTextFieldsForQuranGuard(
  value: unknown,
  out: string[],
  depth = 0,
): void {
  if (depth > 6 || out.length >= 250 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value.trim().length > 0) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectTextFieldsForQuranGuard(item, out, depth + 1);
      if (out.length >= 250) break;
    }
    return;
  }
  if (typeof value === "object") {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectTextFieldsForQuranGuard(val, out, depth + 1);
      if (out.length >= 250) break;
    }
  }
}

/**
 * M-09: Validates all Quranic quotes (﴿...﴾ or قال تعالى: "...") inside school content
 * (morning radio, plans, reports, minutes) against the verified canonical Mushaf corpus.
 */
export function validateSchoolContentQuranSafety(input: {
  title?: string | null;
  texts?: ReadonlyArray<string | null | undefined>;
  payloadJson?: Record<string, unknown> | null;
}): QuranValidationResult {
  const segments: string[] = [];
  if (input.title?.trim()) segments.push(input.title);
  if (input.texts) {
    for (const t of input.texts) {
      if (t?.trim()) segments.push(t);
    }
  }
  if (input.payloadJson) {
    collectTextFieldsForQuranGuard(input.payloadJson, segments);
  }
  if (segments.length === 0) {
    return validateQuranQuotesInText("");
  }
  return validateQuranQuotesInText(segments.join("\n"));
}

export function assertSchoolContentQuranSafety(input: {
  title?: string | null;
  texts?: ReadonlyArray<string | null | undefined>;
  payloadJson?: Record<string, unknown> | null;
}): QuranValidationResult {
  const result = validateSchoolContentQuranSafety(input);
  if (!result.ok) {
    throw new SchoolModuleValidationError(
      `QURAN_QUOTE_UNVERIFIED: ${result.blockingMessageAr ?? "اقتباس قرآني غير موثّق"}`,
    );
  }
  return result;
}

export async function requireActiveOrgMemberInTx(
  tx: DbTransaction,
  userId: number,
  organizationId: number,
  allowedRoles?: readonly OrgRole[],
) {
  const [org] = await tx
    .select()
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1)
    .for("update");
  if (!org || org.status !== "active") {
    throw new SchoolModuleAccessError("المدرسة غير موجودة أو غير نشطة");
  }

  const [member] = await tx
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1)
    .for("update");

  if (!member) {
    throw new SchoolModuleAccessError("أنت لست عضوًا نشطًا في هذه المدرسة");
  }
  if (allowedRoles && !allowedRoles.includes(member.role as OrgRole)) {
    throw new SchoolModuleAccessError("دورك في المدرسة لا يخولك تنفيذ هذه العملية");
  }
  return { org, member };
}

export async function assertOrgAssignmentExistsInTx(
  tx: DbTransaction,
  organizationId: number,
  assignmentId?: number | null,
  actorUserId?: number | null,
) {
  if (!assignmentId) return null;
  const [row] = await tx
    .select()
    .from(workAssignments)
    .where(eq(workAssignments.id, assignmentId))
    .limit(1)
    .for("update");
  if (!row || row.organizationId !== organizationId) {
    throw new SchoolModuleValidationError("التكليف المحدد غير موجود في هذه المدرسة");
  }
  const now = new Date();
  if (!isAssignmentWritableNow(row, now)) {
    throw new SchoolModuleAccessError("التكليف المحدد غير سارٍ حاليًا أو منتهٍ أو ملغى");
  }
  if (actorUserId != null && row.assigneeUserId !== actorUserId) {
    const [member] = await tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, actorUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1);
    if (!member || (member.role !== "owner" && member.role !== "admin")) {
      throw new SchoolModuleAccessError("التكليف المحدد مسند إلى موظف آخر");
    }
  }
  return row;
}

export async function createModuleRecord(input: {
  actorUserId: number;
  moduleCode: string;
  ownerType?: "personal" | "organization";
  organizationId?: number | null;
  assigneeUserId?: number | null;
  assignmentId?: number | null;
  academicYearId?: number | null;
  academicTermId?: number | null;
  workItemId?: number | null;
  title: string;
  status: string;
  dueDate?: Date | null;
  linkedSourceCode?: string | null;
  linkedSourceRef?: string | null;
  payloadJson: Record<string, unknown>;
  allowedRoles?: readonly OrgRole[];
}): Promise<SchoolModuleRecord> {
  assertSchoolContentQuranSafety({
    title: input.title,
    payloadJson: input.payloadJson,
  });

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const ownerType = input.ownerType ?? (input.organizationId ? "organization" : "personal");
  if (ownerType === "organization" && !input.organizationId) {
    throw new SchoolModuleValidationError("اختر المدرسة المالكة للسجل");
  }

  const recordId = await db.transaction(async tx => {
    if (ownerType === "organization") {
      await requireActiveOrgMemberInTx(
        tx,
        input.actorUserId,
        input.organizationId!,
        input.allowedRoles ?? ["owner", "admin", "member"],
      );
      if (input.academicYearId != null || input.academicTermId != null) {
        await captureAcademicContext(
          tx,
          `organization:${input.organizationId}`,
          input.academicYearId ?? undefined,
          input.academicTermId ?? undefined,
        );
      }
      if (input.assignmentId != null) {
        await assertOrgAssignmentExistsInTx(tx, input.organizationId!, input.assignmentId, input.actorUserId);
      }
    }

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: input.moduleCode,
      ownerType,
      ownerUserId: ownerType === "personal" ? input.actorUserId : null,
      organizationId: ownerType === "organization" ? input.organizationId! : null,
      creatorUserId: input.actorUserId,
      assigneeUserId: input.assigneeUserId ?? null,
      assignmentId: input.assignmentId ?? null,
      academicYearId: input.academicYearId ?? null,
      academicTermId: input.academicTermId ?? null,
      workItemId: input.workItemId ?? null,
      title: input.title.trim().slice(0, 255),
      status: input.status,
      dueDate: input.dueDate ?? null,
      linkedSourceCode: input.linkedSourceCode ?? null,
      linkedSourceRef: input.linkedSourceRef ?? null,
      revision: 1,
      payloadJson: input.payloadJson,
    });
    return Number(inserted.insertId);
  });

  const [row] = await db
    .select()
    .from(schoolModuleRecords)
    .where(eq(schoolModuleRecords.id, recordId))
    .limit(1);
  return row!;
}

export async function getModuleRecordForUser(
  userId: number,
  recordId: number,
  expectedModuleCode?: string,
): Promise<SchoolModuleRecord | undefined> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [row] = await db
    .select()
    .from(schoolModuleRecords)
    .where(and(eq(schoolModuleRecords.id, recordId), isNull(schoolModuleRecords.deletedAt)))
    .limit(1);
  if (!row) return undefined;
  if (expectedModuleCode && row.moduleCode !== expectedModuleCode) return undefined;

  if (row.ownerType === "personal") {
    return row.ownerUserId === userId ? row : undefined;
  }

  if (!row.organizationId) return undefined;
  const [member] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, row.organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    )
    .limit(1);
  return member ? row : undefined;
}

export async function listModuleRecordsForUser(
  userId: number,
  filter: {
    moduleCode?: string;
    organizationId?: number;
    assigneeUserId?: number;
  },
): Promise<SchoolModuleRecord[]> {
  const db = await getDb();
  if (!db) return [];

  if (filter.organizationId !== undefined) {
    const [member] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.organizationId, filter.organizationId),
          eq(memberships.userId, userId),
          eq(memberships.status, "active"),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);
    if (!member) {
      throw new SchoolModuleAccessError("لا تملك صلاحية عرض سجلات هذه المدرسة");
    }

    return db
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, filter.organizationId),
          isNull(schoolModuleRecords.deletedAt),
          filter.moduleCode ? eq(schoolModuleRecords.moduleCode, filter.moduleCode) : undefined,
          filter.assigneeUserId
            ? eq(schoolModuleRecords.assigneeUserId, filter.assigneeUserId)
            : undefined,
        ),
      )
      .orderBy(desc(schoolModuleRecords.id));
  }

  const memberOrgs = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    );
  const orgIds = memberOrgs.map(m => m.organizationId);

  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        isNull(schoolModuleRecords.deletedAt),
        filter.moduleCode ? eq(schoolModuleRecords.moduleCode, filter.moduleCode) : undefined,
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  return rows.filter(r => {
    if (r.ownerType === "personal") return r.ownerUserId === userId;
    return r.organizationId != null && orgIds.includes(r.organizationId);
  });
}

export async function updateModuleRecordWithCas(input: {
  actorUserId: number;
  recordId: number;
  expectedRevision?: number;
  expectedModuleCode?: string;
  allowedRoles?: readonly OrgRole[];
  mutate: (
    current: SchoolModuleRecord,
    tx: DbTransaction,
  ) => Promise<{
    title?: string;
    status?: string;
    dueDate?: Date | null;
    linkedSourceCode?: string | null;
    linkedSourceRef?: string | null;
    workItemId?: number | null;
    payloadJson: Record<string, unknown>;
  }>;
}): Promise<SchoolModuleRecord> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(and(eq(schoolModuleRecords.id, input.recordId), isNull(schoolModuleRecords.deletedAt)))
      .limit(1)
      .for("update");
    if (!current || (input.expectedModuleCode && current.moduleCode !== input.expectedModuleCode)) {
      throw new SchoolModuleNotFoundError();
    }
    if (current.ownerType === "personal") {
      if (current.ownerUserId !== input.actorUserId) {
        throw new SchoolModuleAccessError();
      }
    } else {
      await requireActiveOrgMemberInTx(
        tx,
        input.actorUserId,
        current.organizationId!,
        input.allowedRoles ?? ["owner", "admin", "member"],
      );
    }

    if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) {
      throw new SchoolModuleConflictError();
    }

    const next = await input.mutate(current, tx);
    const res = await tx
      .update(schoolModuleRecords)
      .set({
        title: next.title ?? current.title,
        status: next.status ?? current.status,
        dueDate: next.dueDate !== undefined ? next.dueDate : current.dueDate,
        linkedSourceCode:
          next.linkedSourceCode !== undefined ? next.linkedSourceCode : current.linkedSourceCode,
        linkedSourceRef:
          next.linkedSourceRef !== undefined ? next.linkedSourceRef : current.linkedSourceRef,
        workItemId: next.workItemId !== undefined ? next.workItemId : current.workItemId,
        payloadJson: next.payloadJson,
        revision: current.revision + 1,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );
    if (getAffectedRows(res) !== 1) {
      throw new SchoolModuleConflictError();
    }
  });

  const [updated] = await db
    .select()
    .from(schoolModuleRecords)
    .where(eq(schoolModuleRecords.id, input.recordId))
    .limit(1);
  return updated!;
}

async function ensureLinkedWorkItemInTx(
  tx: DbTransaction,
  actorUserId: number,
  record: {
    id: number;
    moduleCode: string;
    ownerType: "personal" | "organization";
    ownerUserId: number | null;
    organizationId: number | null;
    assignmentId: number | null;
    academicYearId: number | null;
    academicTermId: number | null;
    workItemId: number | null;
    title: string;
  },
) {
  if (record.workItemId) {
    const [existing] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, record.workItemId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (existing) return existing;
  }

  let academicContext = null;
  if (record.academicYearId) {
    const scopeKey =
      record.ownerType === "personal"
        ? `personal:${record.ownerUserId}`
        : `organization:${record.organizationId}`;
    academicContext = await captureAcademicContext(
      tx,
      scopeKey,
      record.academicYearId,
      record.academicTermId ?? undefined,
    );
  }

  const [inserted] = await tx.insert(workItems).values({
    creatorUserId: actorUserId,
    ownerType: record.ownerType,
    ownerUserId: record.ownerUserId,
    ownerOrganizationId: record.organizationId,
    type: "report",
    title: record.title,
    status: "draft",
    currentVersionNumber: 0,
    academicYearId: record.academicYearId,
    academicTermId: record.academicTermId,
    assignmentId: record.assignmentId,
    academicContext,
    metadata: {
      module: record.moduleCode,
      moduleRecordId: record.id,
    },
  });
  const workItemId = Number(inserted.insertId);
  await tx
    .update(schoolModuleRecords)
    .set({ workItemId })
    .where(eq(schoolModuleRecords.id, record.id));

  const [created] = await tx
    .select()
    .from(workItems)
    .where(eq(workItems.id, workItemId))
    .limit(1)
    .for("update");
  return created!;
}

export async function freezeModuleRecordVersionInTx(
  tx: DbTransaction,
  input: {
    actorUserId: number;
    record: SchoolModuleRecord;
    reason?: string;
    sections: ModuleRecordFrozenSnapshot["sections"];
    tables?: ModuleRecordFrozenSnapshot["tables"];
    denominatorSummary?: ModuleRecordFrozenSnapshot["denominatorSummary"];
    notices?: string[];
    reportIdentity?: ModuleRecordFrozenSnapshot["reportIdentity"];
  },
): Promise<{ workItemId: number; workVersionId: number; versionNumber: number }> {
  const work = await ensureLinkedWorkItemInTx(tx, input.actorUserId, input.record);
  if (work.status === "archived") {
    throw new SchoolModuleConflictError("لا يمكن تعديل عمل مؤرشف");
  }
  const expectedVersion = work.currentVersionNumber;
  const nextVersion = expectedVersion + 1;
  const updated = await tx
    .update(workItems)
    .set({ currentVersionNumber: nextVersion, status: "draft" })
    .where(
      and(
        eq(workItems.id, work.id),
        eq(workItems.currentVersionNumber, expectedVersion),
      ),
    );
  if (getAffectedRows(updated) !== 1) {
    throw new SchoolModuleConflictError();
  }

  let assignmentSnapshot: Record<string, unknown> | undefined;
  if (work.assignmentId != null) {
    const [a] = await tx
      .select()
      .from(workAssignments)
      .where(eq(workAssignments.id, work.assignmentId))
      .limit(1);
    if (a) {
      assignmentSnapshot = {
        id: a.id,
        rolePackId: a.rolePackId,
        title: a.title,
        decisionRef: a.decisionRef,
        assigneeUserId: a.assigneeUserId,
      };
    }
  }

  const meta = SCHOOL_MODULE_METADATA[input.record.moduleCode];
  const snapshot: ModuleRecordFrozenSnapshot = {
    schemaVersion: 1,
    kind: "module_record",
    moduleCode: input.record.moduleCode,
    moduleTitleAr: meta?.titleAr ?? input.record.moduleCode,
    work: {
      id: work.id,
      title: input.record.title,
      ownerType: work.ownerType,
      ownerUserId: work.ownerUserId,
      ownerOrganizationId: work.ownerOrganizationId,
      ...(assignmentSnapshot ? { assignment: assignmentSnapshot } : {}),
    },
    academicContext: work.academicContext ?? null,
    ...(input.reportIdentity ? { reportIdentity: input.reportIdentity } : {}),
    ...(input.denominatorSummary ? { denominatorSummary: input.denominatorSummary } : {}),
    sections: input.sections,
    ...(input.tables?.length ? { tables: input.tables } : {}),
    ...(input.notices?.length ? { notices: input.notices } : {}),
    capturedAt: new Date().toISOString(),
  };

  const [verInserted] = await tx.insert(workVersions).values({
    workItemId: work.id,
    versionNumber: nextVersion,
    createdByUserId: input.actorUserId,
    reason: input.reason ?? null,
    snapshot: snapshot as unknown as Record<string, unknown>,
  });

  return {
    workItemId: work.id,
    workVersionId: Number(verInserted.insertId),
    versionNumber: nextVersion,
  };
}

export async function freezeModuleRecordVersion(input: {
  actorUserId: number;
  recordId: number;
  reason?: string;
  sections: ModuleRecordFrozenSnapshot["sections"];
  tables?: ModuleRecordFrozenSnapshot["tables"];
  denominatorSummary?: ModuleRecordFrozenSnapshot["denominatorSummary"];
  notices?: string[];
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [record] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(and(eq(schoolModuleRecords.id, input.recordId), isNull(schoolModuleRecords.deletedAt)))
      .limit(1)
      .for("update");
    if (!record) throw new SchoolModuleNotFoundError();
    let reportIdentity: ModuleRecordFrozenSnapshot["reportIdentity"];
    if (record.ownerType === "personal") {
      if (record.ownerUserId !== input.actorUserId) throw new SchoolModuleAccessError();
    } else {
      const { org } = await requireActiveOrgMemberInTx(
        tx,
        input.actorUserId,
        record.organizationId!,
        ["owner", "admin", "member"],
      );
      reportIdentity = sanitizeModuleReportIdentity(
        (org.settings as Record<string, unknown> | null)?.reportIdentity,
        org.name,
      ).reportIdentity;
    }

    return freezeModuleRecordVersionInTx(tx, {
      actorUserId: input.actorUserId,
      record,
      reason: input.reason,
      sections: input.sections,
      tables: input.tables,
      denominatorSummary: input.denominatorSummary,
      notices: input.notices,
      reportIdentity,
    });
  });
}

// ===========================================================================
// 1. SCH-OPERATE — Annual Operational Plan
// ===========================================================================

async function computeOrgSafetyReadinessInTx(
  tx: DbTransaction,
  organizationId: number,
): Promise<SafetyReadinessSummary> {
  const safetyRows = await tx
    .select({ status: schoolModuleRecords.status })
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, organizationId),
        eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    );
  const totalCount = safetyRows.length;
  if (totalCount === 0) {
    return {
      openCount: 0,
      closedCount: 0,
      totalCount: 0,
      statusLabel: "لا توجد ملاحظات سلامة مفتوحة",
    };
  }
  const closedCount = safetyRows.filter(
    r => r.status === "closed" || r.status === "resolved" || r.status === "completed",
  ).length;
  const openCount = totalCount - closedCount;
  return {
    openCount,
    closedCount,
    totalCount,
    statusLabel:
      openCount > 0
        ? `${openCount} حالة سلامة قيد المتابعة من أصل ${totalCount}`
        : `مكتملة (${closedCount}/${totalCount})`,
  };
}

export async function createOperationalPlanForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    title: string;
    academicYearId?: number;
    academicTermId?: number;
    assignmentId?: number;
    goals: OperationalPlanGoal[];
    programs: OperationalPlanProgram[];
  },
) {
  assertSchoolContentQuranSafety({
    title: input.title,
    texts: [
      ...input.goals.map(g => g.title),
      ...input.programs.map(p => p.title),
    ],
  });

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId, [
      "owner",
      "admin",
      "member",
    ]);
    if (input.assignmentId) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, actorUserId);
    }

    const payload = {
      goals: input.goals,
      programs: input.programs,
    };
    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "SCH-OPERATE",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assignmentId: input.assignmentId ?? null,
      academicYearId: input.academicYearId ?? null,
      academicTermId: input.academicTermId ?? null,
      title: input.title.trim().slice(0, 255),
      status: "draft",
      revision: 1,
      payloadJson: payload,
    });
    const planId = Number(inserted.insertId);
    const safetyReadiness = await computeOrgSafetyReadinessInTx(tx, input.organizationId);
    const summary = computeOperationalPlanSummary(input.programs, { safetyReadiness });

    return {
      id: planId,
      organizationId: input.organizationId,
      title: input.title.trim(),
      status: "draft",
      ...summary,
      summary,
    };
  });

  return result;
}

export async function linkProgramToOperationalPlanForUser(
  actorUserId: number,
  input: {
    planId?: number;
    organizationId?: number;
    programId?: string;
    programTitle?: string;
    goalIds: string[];
    due?: boolean;
    executed?: boolean;
    week?: number;
    dueWeek?: number;
    assignmentId?: number;
    linkedImprovementActionId?: string;
  },
) {
  if (!input.planId && !input.organizationId) {
    throw new SchoolModuleValidationError("حدد الخطة التشغيلية أو المدرسة");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    let plan: SchoolModuleRecord | undefined;
    if (input.planId) {
      const [found] = await tx
        .select()
        .from(schoolModuleRecords)
        .where(
          and(
            eq(schoolModuleRecords.id, input.planId),
            eq(schoolModuleRecords.moduleCode, "SCH-OPERATE"),
            isNull(schoolModuleRecords.deletedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!found) throw new SchoolModuleNotFoundError("الخطة التشغيلية غير موجودة");
      await requireActiveOrgMemberInTx(tx, actorUserId, found.organizationId!, [
        "owner",
        "admin",
        "member",
      ]);
      plan = found;
    } else {
      await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId!, [
        "owner",
        "admin",
        "member",
      ]);
      const [latest] = await tx
        .select()
        .from(schoolModuleRecords)
        .where(
          and(
            eq(schoolModuleRecords.organizationId, input.organizationId!),
            eq(schoolModuleRecords.moduleCode, "SCH-OPERATE"),
            isNull(schoolModuleRecords.deletedAt),
          ),
        )
        .orderBy(desc(schoolModuleRecords.id))
        .limit(1)
        .for("update");

      if (latest) {
        plan = latest;
      } else {
        const [inserted] = await tx.insert(schoolModuleRecords).values({
          moduleCode: "SCH-OPERATE",
          ownerType: "organization",
          ownerUserId: null,
          organizationId: input.organizationId!,
          creatorUserId: actorUserId,
          title: "الخطة التشغيلية السنوية",
          status: "draft",
          revision: 1,
          payloadJson: {
            goals: input.goalIds.map(g => ({ id: g, title: g })),
            programs: [],
          },
        });
        const [created] = await tx
          .select()
          .from(schoolModuleRecords)
          .where(eq(schoolModuleRecords.id, Number(inserted.insertId)))
          .limit(1)
          .for("update");
        plan = created!;
      }
    }

    if (input.assignmentId) {
      await assertOrgAssignmentExistsInTx(tx, plan.organizationId!, input.assignmentId, actorUserId);
    }

    const payload = (plan.payloadJson ?? {}) as {
      goals?: OperationalPlanGoal[];
      programs?: OperationalPlanProgram[];
    };
    const existingGoals = Array.isArray(payload.goals) ? [...payload.goals] : [];
    for (const gid of input.goalIds) {
      if (!existingGoals.some(g => g.id === gid)) {
        existingGoals.push({ id: gid, title: gid });
      }
    }

    const programs = Array.isArray(payload.programs) ? [...payload.programs] : [];
    const targetKey = input.programId?.trim() || input.programTitle?.trim() || `PRG-${Date.now()}`;
    const existingIdx = programs.findIndex(
      p =>
        (input.programId && p.id === input.programId.trim()) ||
        (input.programTitle && p.title.trim() === input.programTitle.trim()),
    );

    if (existingIdx >= 0) {
      const existingProg = programs[existingIdx]!;
      programs[existingIdx] = {
        ...existingProg,
        goalIds: Array.from(new Set([...existingProg.goalIds, ...input.goalIds])),
        due: input.due ?? existingProg.due,
        executed: input.executed ?? existingProg.executed,
        week: input.week ?? existingProg.week,
        dueWeek: input.dueWeek ?? existingProg.dueWeek,
        assignmentId: input.assignmentId ?? existingProg.assignmentId,
        linkedImprovementActionId:
          input.linkedImprovementActionId ?? existingProg.linkedImprovementActionId,
      };
    } else {
      programs.push({
        id: targetKey,
        title: input.programTitle?.trim() || targetKey,
        goalIds: Array.from(new Set(input.goalIds)),
        due: input.due ?? true,
        executed: input.executed ?? false,
        week: input.week,
        dueWeek: input.dueWeek,
        assignmentId: input.assignmentId,
        linkedImprovementActionId: input.linkedImprovementActionId,
      });
    }

    const res = await tx
      .update(schoolModuleRecords)
      .set({
        payloadJson: { ...payload, goals: existingGoals, programs },
        revision: plan.revision + 1,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, plan.id),
          eq(schoolModuleRecords.revision, plan.revision),
        ),
      );
    if (getAffectedRows(res) !== 1) throw new SchoolModuleConflictError();

    const safetyReadiness = await computeOrgSafetyReadinessInTx(tx, plan.organizationId!);
    const summary = computeOperationalPlanSummary(programs, { safetyReadiness });

    return {
      id: plan.id,
      organizationId: plan.organizationId!,
      ...summary,
      summary,
    };
  });
}

async function computeOrgInventorySummaryInTx(
  tx: DbTransaction,
  organizationId: number,
) {
  const rows = await tx
    .select({
      id: inventoryItems.id,
      moduleCode: inventoryItems.moduleCode,
      itemCode: inventoryItems.itemCode,
      name: inventoryItems.name,
      availableBalance: inventoryItems.availableBalance,
      reservedQuantity: inventoryItems.reservedQuantity,
      issuedOutQuantity: inventoryItems.issuedOutQuantity,
      damagedQuantity: inventoryItems.damagedQuantity,
    })
    .from(inventoryItems)
    .where(eq(inventoryItems.organizationId, organizationId));

  let labItemsCount = 0;
  let lrcItemsCount = 0;
  let totalAvailableBalance = 0;
  for (const row of rows) {
    if (row.moduleCode === "LAB-INV") labItemsCount += 1;
    if (row.moduleCode === "LRC-INV") lrcItemsCount += 1;
    totalAvailableBalance += row.availableBalance;
  }

  return {
    totalItemsCount: rows.length,
    labItemsCount,
    lrcItemsCount,
    totalAvailableBalance,
    items: rows,
  };
}

export async function getOperationalPlanSummaryForUser(
  actorUserId: number,
  input: { organizationId: number; planId?: number; week?: number },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);

    const plan = input.planId
      ? (
          await tx
            .select()
            .from(schoolModuleRecords)
            .where(
              and(
                eq(schoolModuleRecords.id, input.planId),
                eq(schoolModuleRecords.organizationId, input.organizationId),
                eq(schoolModuleRecords.moduleCode, "SCH-OPERATE"),
                isNull(schoolModuleRecords.deletedAt),
              ),
            )
            .limit(1)
        )[0]
      : (
          await tx
            .select()
            .from(schoolModuleRecords)
            .where(
              and(
                eq(schoolModuleRecords.organizationId, input.organizationId),
                eq(schoolModuleRecords.moduleCode, "SCH-OPERATE"),
                isNull(schoolModuleRecords.deletedAt),
              ),
            )
            .orderBy(desc(schoolModuleRecords.id))
            .limit(1)
        )[0];

    const safetyReadiness = await computeOrgSafetyReadinessInTx(tx, input.organizationId);
    const inventorySummary = await computeOrgInventorySummaryInTx(tx, input.organizationId);
    const programs = Array.isArray((plan?.payloadJson as { programs?: unknown })?.programs)
      ? ((plan!.payloadJson as { programs: OperationalPlanProgram[] }).programs ?? [])
      : [];

    const summary = computeOperationalPlanSummary(programs, {
      week: input.week,
      safetyReadiness,
    });

    return {
      planId: plan?.id ?? null,
      title: plan?.title ?? "الخطة التشغيلية السنوية",
      ...summary,
      inventorySummary,
    };
  });
}

// ===========================================================================
// 2. MTG-MINUTES — Meeting Minutes & Decisions Linked to WorkAssignment
// ===========================================================================

/**
 * Resolves a committee decision deadline in explicit Asia/Riyadh (UTC+3) timezone
 * (`YYYY-MM-DDT23:59:59+03:00`), never UTC (`Z`), with a 90-day fallback if omitted or past.
 */
export function resolveMeetingDecisionEndsAtRiyadh(
  dueDate?: string | null,
  startsAt: Date = new Date(Math.floor(Date.now() / 1000) * 1000),
): Date {
  const baseStart = new Date(Math.floor(startsAt.getTime() / 1000) * 1000);
  const parsedDue = dueDate ? parseRiyadhEndOfDay(dueDate) : null;
  if (parsedDue && Number.isFinite(parsedDue.getTime()) && parsedDue.getTime() > baseStart.getTime()) {
    return new Date(Math.floor(parsedDue.getTime() / 1000) * 1000);
  }
  return new Date(baseStart.getTime() + 90 * 86_400_000);
}

/**
 * Dynamically resolves the assignee's effective `rolePackId` from:
 * 1) Explicit valid rolePackId on the decision (if supplied),
 * 2) Active writable work_assignments (via isAssignmentWritableNow), preferring
 *    specialist/leadership packs over generic teacher-general when holding multiple roles,
 * 3) Organization membership role fallback (`owner -> principal`, `admin -> deputy-school`,
 *    `reviewer -> reviewer-supervisor`, `member -> teacher-general`).
 */
export function resolveAssigneeRolePackId(input: {
  explicitRolePackId?: string | null;
  activeAssignments?: ReadonlyArray<{
    rolePackId: string;
    status: "draft" | "active" | "expired" | "revoked" | "reassigned" | string;
    startsAt: Date;
    endsAt: Date;
  }>;
  membershipRole?: string | null;
  now?: Date;
}): string {
  const explicit = input.explicitRolePackId?.trim();
  if (explicit && isValidRolePackId(explicit)) {
    return explicit;
  }

  const now = input.now ?? new Date();
  const writableAssignments = (input.activeAssignments ?? []).filter(
    a =>
      isValidRolePackId(a.rolePackId) &&
      a.status === "active" &&
      isAssignmentWritableNow(
        { status: "active", startsAt: a.startsAt, endsAt: a.endsAt },
        now,
      ),
  );

  if (writableAssignments.length > 0) {
    // Prefer a specific leadership/specialist role pack over teacher-general if the user holds multiple concurrent roles
    const specialized = writableAssignments.find(a => a.rolePackId !== "teacher-general");
    return (specialized ?? writableAssignments[0]!).rolePackId;
  }

  switch (input.membershipRole) {
    case "owner":
      return "principal";
    case "admin":
      return "deputy-school";
    case "reviewer":
      return "reviewer-supervisor";
    default:
      return "teacher-general";
  }
}

async function ensureMeetingDecisionAssignmentInTx(
  tx: any,
  params: {
    organizationId: number;
    actorUserId: number;
    canIssueAssignment: boolean;
    decision: MeetingDecisionItem & { rolePackId?: string };
  },
): Promise<MeetingDecisionItem> {
  const assigneeId = params.decision.assigneeUserId ?? params.decision.ownerUserId ?? null;
  if (assigneeId == null) return params.decision;

  const [assigneeMember] = await tx
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, params.organizationId),
        eq(memberships.userId, assigneeId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);
  if (!assigneeMember) {
    throw new SchoolModuleValidationError("المكلف بالقرار يجب أن يكون عضوًا نشطًا في المدرسة");
  }

  let assignmentId = params.decision.assignmentId ?? null;
  if (!assignmentId && params.canIssueAssignment) {
    const startsAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    const endsAt = resolveMeetingDecisionEndsAtRiyadh(params.decision.dueDate, startsAt);

    const existingAssignments = await tx
      .select({
        rolePackId: workAssignments.rolePackId,
        status: workAssignments.status,
        startsAt: workAssignments.startsAt,
        endsAt: workAssignments.endsAt,
      })
      .from(workAssignments)
      .where(
        and(
          eq(workAssignments.organizationId, params.organizationId),
          eq(workAssignments.assigneeUserId, assigneeId),
          eq(workAssignments.status, "active"),
        ),
      )
      .orderBy(desc(workAssignments.id));

    const resolvedRolePackId = resolveAssigneeRolePackId({
      explicitRolePackId: params.decision.rolePackId,
      activeAssignments: existingAssignments,
      membershipRole: assigneeMember.role,
      now: startsAt,
    });

    const [assignRes] = await tx.insert(workAssignments).values({
      organizationId: params.organizationId,
      assigneeUserId: assigneeId,
      issuerUserId: params.actorUserId,
      rolePackId: resolvedRolePackId,
      title: params.decision.text.trim().slice(0, 255) || `قرار اجتماع ${params.decision.code}`,
      decisionRef: params.decision.code,
      startsAt,
      endsAt,
      status: "active",
    });
    assignmentId = Number(assignRes.insertId);
  }

  return {
    ...params.decision,
    assigneeUserId: assigneeId,
    ownerUserId: assigneeId,
    assignmentId,
  };
}

export async function createMeetingMinutesForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    title: string;
    meetingDate?: string;
    committeeName?: string;
    invitedCount: number;
    actualAttendees?: string[];
    attendees?: string[];
    apologized?: string[];
    decisions?: Array<{
      code?: string;
      text: string;
      assigneeUserId?: number | null;
      ownerUserId?: number | null;
      dueDate?: string;
      rolePackId?: string;
    }>;
    decisionCode?: string;
  },
) {
  assertSchoolContentQuranSafety({
    title: input.title,
    texts: [
      input.committeeName,
      ...(input.decisions ?? []).map(d => d.text),
    ],
  });

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { org, member } = await requireActiveOrgMemberInTx(
      tx,
      actorUserId,
      input.organizationId,
      ["owner", "admin", "member"],
    );

    const actualAttendees = (input.actualAttendees ?? input.attendees ?? [])
      .map(s => s.trim())
      .filter(Boolean);
    const apologized = (input.apologized ?? []).map(s => s.trim()).filter(Boolean);
    const attendancePercent = computeMeetingAttendancePercent(
      actualAttendees.length,
      input.invitedCount,
    );

    const rawIdentity = (org.settings as Record<string, unknown> | null)?.reportIdentity;
    const { schoolName, reportIdentity } = sanitizeModuleReportIdentity(rawIdentity, org.name);

    const rawDecisions =
      input.decisions ??
      (input.decisionCode
        ? [{ code: input.decisionCode, text: input.decisionCode, assigneeUserId: null }]
        : []);

    const canIssueAssignment = member.role === "owner" || member.role === "admin";
    const normalizedDecisions: MeetingDecisionItem[] = [];
    for (let i = 0; i < rawDecisions.length; i++) {
      const dec = rawDecisions[i]!;
      const assigneeId = dec.assigneeUserId ?? dec.ownerUserId ?? null;
      const code = dec.code?.trim() || `DEC-${String(i + 1).padStart(2, "0")}`;
      const linked = await ensureMeetingDecisionAssignmentInTx(tx, {
        organizationId: input.organizationId,
        actorUserId,
        canIssueAssignment,
        decision: {
          code,
          text: dec.text.trim(),
          assigneeUserId: assigneeId,
          ownerUserId: assigneeId,
          assignmentId: null,
          dueDate: dec.dueDate,
          rolePackId: "rolePackId" in dec ? dec.rolePackId : undefined,
          status: "planned",
        },
      });
      normalizedDecisions.push(linked);
    }

    const payload = {
      committeeName: input.committeeName?.trim() || "لجنة مدرسية",
      meetingDate: input.meetingDate || toRiyadhIsoDate(),
      invitedCount: input.invitedCount,
      actualAttendees,
      apologized,
      attendancePercent,
      decisions: normalizedDecisions,
      schoolName,
      ...(reportIdentity ? { reportIdentity } : {}),
      frozenVersions: [] as MeetingMinutesFrozenVersion[],
    };

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "MTG-MINUTES",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      title: input.title.trim().slice(0, 255),
      status: "draft_minutes",
      revision: 1,
      payloadJson: payload,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      title: input.title.trim(),
      status: "draft_minutes",
      invitedCount: input.invitedCount,
      actualAttendees,
      apologized,
      attendancePercent,
      decisions: normalizedDecisions,
      schoolName,
    };
  });
}

export async function approveMeetingMinutesForUser(
  actorUserId: number,
  input: {
    id: number;
    invitees?: string[];
    actualAttendees?: string[];
    attendees?: string[];
    apologized?: string[];
    decisions?: Array<{
      code?: string;
      text: string;
      assigneeUserId?: number | null;
      ownerUserId?: number | null;
      dueDate?: string;
    }>;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [record] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.id),
          eq(schoolModuleRecords.moduleCode, "MTG-MINUTES"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!record) throw new SchoolModuleNotFoundError("محضر الاجتماع غير موجود");

    const { org, member } = await requireActiveOrgMemberInTx(
      tx,
      actorUserId,
      record.organizationId!,
      ["owner", "admin", "reviewer"],
    );

    const currentPayload = (record.payloadJson ?? {}) as {
      committeeName?: string;
      meetingDate?: string;
      invitedCount: number;
      actualAttendees: string[];
      apologized?: string[];
      decisions: MeetingDecisionItem[];
      schoolName?: string;
      reportIdentity?: ModuleRecordFrozenSnapshot["reportIdentity"];
      frozenVersions?: MeetingMinutesFrozenVersion[];
    };

    const actualAttendees = (
      input.actualAttendees ??
      input.attendees ??
      currentPayload.actualAttendees ??
      []
    )
      .map(s => s.trim())
      .filter(Boolean);
    const apologized = (input.apologized ?? currentPayload.apologized ?? [])
      .map(s => s.trim())
      .filter(Boolean);
    const invitedCount = input.invitees?.length
      ? Math.max(currentPayload.invitedCount ?? 0, input.invitees.length)
      : currentPayload.invitedCount ?? actualAttendees.length;

    const existingDecisions = Array.isArray(currentPayload.decisions)
      ? currentPayload.decisions
      : [];

    const draftDecisions: MeetingDecisionItem[] = input.decisions
      ? input.decisions.map((d, idx) => {
          const code = d.code?.trim() || `DEC-${String(idx + 1).padStart(2, "0")}`;
          const assigneeId = d.assigneeUserId ?? d.ownerUserId ?? null;
          const prev = existingDecisions.find(
            ed =>
              ed.code === code &&
              (ed.assigneeUserId ?? ed.ownerUserId ?? null) === assigneeId,
          );
          return {
            code,
            text: d.text.trim(),
            assigneeUserId: assigneeId,
            ownerUserId: d.ownerUserId ?? d.assigneeUserId ?? null,
            assignmentId: prev?.assignmentId ?? null,
            dueDate: d.dueDate ?? prev?.dueDate,
            status: prev?.status ?? "planned",
          };
        })
      : existingDecisions.map(d => ({ ...d }));

    // Guard quorum + decision owners BEFORE creating any work_assignments or mutating DB state.
    const check = validateMeetingApproval({
      actualAttendees,
      decisions: draftDecisions,
    });
    if (!check.ok) {
      throw new SchoolModuleValidationError(check.message);
    }

    const canIssueAssignment = member.role === "owner" || member.role === "admin";
    const mergedDecisions: MeetingDecisionItem[] = [];
    for (const dec of draftDecisions) {
      mergedDecisions.push(
        await ensureMeetingDecisionAssignmentInTx(tx, {
          organizationId: record.organizationId!,
          actorUserId,
          canIssueAssignment,
          decision: dec,
        }),
      );
    }

    const attendancePercent = computeMeetingAttendancePercent(actualAttendees.length, invitedCount);
    const { schoolName, reportIdentity } = sanitizeModuleReportIdentity(
      currentPayload.reportIdentity ??
        (org.settings as Record<string, unknown> | null)?.reportIdentity,
      currentPayload.schoolName ?? org.name,
    );

    const frozen = await freezeModuleRecordVersionInTx(tx, {
      actorUserId,
      record,
      reason: "اعتماد محضر الاجتماع",
      reportIdentity,
      denominatorSummary: {
        label: "نسبة الحضور الفعلي",
        numerator: actualAttendees.length,
        denominator: invitedCount,
        badge: `${actualAttendees.length}/${invitedCount}`,
        percent: attendancePercent,
      },
      sections: [
        {
          title: "بيانات الجلسة والنصاب",
          paragraphs: [
            `المدرسة: ${schoolName}`,
            `المدعوون: ${invitedCount} | الحاضرون فعليًا: ${actualAttendees.length} | المعتذرون: ${apologized.length}`,
            `نسبة الحضور الفعلي: ${attendancePercent}%`,
          ],
          items: actualAttendees,
        },
      ],
      tables: [
        {
          title: "القرارات التنفيذية",
          headers: ["الرمز", "نص القرار", "معرف المكلف", "حالة التنفيذ"],
          rows: mergedDecisions.map(d => [
            d.code,
            d.text,
            String(d.assigneeUserId ?? d.ownerUserId ?? "—"),
            d.status ?? "planned",
          ]),
        },
      ],
    });

    const existingFrozen = Array.isArray(currentPayload.frozenVersions)
      ? [...currentPayload.frozenVersions]
      : [];
    const snapshotEntry: MeetingMinutesFrozenVersion = {
      versionNumber: frozen.versionNumber,
      workVersionId: frozen.workVersionId,
      title: record.title,
      invitedCount,
      actualAttendees: [...actualAttendees],
      apologized: [...apologized],
      attendancePercent,
      decisions: mergedDecisions.map(d => ({ ...d })),
      approvedByUserId: actorUserId,
      approvedAt: new Date().toISOString(),
    };
    existingFrozen.push(snapshotEntry);

    const nextPayload = {
      ...currentPayload,
      invitedCount,
      actualAttendees,
      apologized,
      attendancePercent,
      decisions: mergedDecisions,
      schoolName,
      ...(reportIdentity ? { reportIdentity } : {}),
      frozenVersions: existingFrozen,
    };

    const res = await tx
      .update(schoolModuleRecords)
      .set({
        status: "approved",
        workItemId: frozen.workItemId,
        payloadJson: nextPayload,
        revision: record.revision + 1,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, record.id),
          eq(schoolModuleRecords.revision, record.revision),
        ),
      );
    if (getAffectedRows(res) !== 1) throw new SchoolModuleConflictError();

    return {
      id: record.id,
      versionNumber: frozen.versionNumber,
      workVersionId: frozen.workVersionId,
      status: "approved" as const,
      attendancePercent,
      title: record.title,
      decisions: mergedDecisions,
    };
  });
}

export async function getMeetingMinutesForUser(actorUserId: number, id: number) {
  const record = await getModuleRecordForUser(actorUserId, id, "MTG-MINUTES");
  if (!record) throw new SchoolModuleNotFoundError("محضر الاجتماع غير موجود أو لا تملك صلاحية عرضه");
  const payload = (record.payloadJson ?? {}) as {
    committeeName?: string;
    meetingDate?: string;
    invitedCount?: number;
    actualAttendees?: string[];
    apologized?: string[];
    attendancePercent?: number;
    decisions?: MeetingDecisionItem[];
    schoolName?: string;
    frozenVersions?: MeetingMinutesFrozenVersion[];
  };
  return {
    id: record.id,
    organizationId: record.organizationId!,
    title: record.title,
    status: record.status,
    committeeName: payload.committeeName ?? "لجنة مدرسية",
    meetingDate: payload.meetingDate ?? null,
    invitedCount: payload.invitedCount ?? 0,
    actualAttendees: payload.actualAttendees ?? [],
    apologized: payload.apologized ?? [],
    attendancePercent: payload.attendancePercent ?? 0,
    decisions: payload.decisions ?? [],
    schoolName: payload.schoolName ?? "المدرسة",
    frozenVersions: payload.frozenVersions ?? [],
  };
}

// ===========================================================================
// 3. SCH-CAL & PLAN-CURR — School Calendar & Curriculum Plans
// ===========================================================================

export const CALENDAR_SHIFT_ELIGIBLE_MODULE_CODES = [
  "PLAN-CURR",
  "SCH-CAL",
  "SCH-OPERATE",
  "WEEKLY-PLAN",
  "ACT-PLAN",
] as const;

export const PRESERVED_CALENDAR_HISTORICAL_STATUSES = new Set<string>([
  "completed",
  "archived",
  "closed",
  "evaluated",
  "applied",
  "cancelled",
  "revoked",
]);

export type CalendarShiftCandidateRecord = {
  id: number;
  moduleCode: string;
  status: string;
  revision: number;
  payloadJson: Record<string, unknown> | null;
};

export type CalendarShiftMutation = {
  recordId: number;
  nextPayloadJson: Record<string, unknown>;
  nextRevision?: number;
};

export type CalendarHolidayShiftPlan = {
  mutations: CalendarShiftMutation[];
  shiftedDraftCount: number;
  preservedPublishedVersionCount: number;
  shiftedCalendarCount: number;
  shiftedOperationalPlanCount: number;
  preservedHistoricalCount: number;
  shiftedRecordIds: number[];
  noticeText: string;
};

/**
 * Pure deterministic holiday-shift planner across ALL active/draft/published school calendars
 * and curriculum/operational plans, while preserving published snapshots and all completed/archived
 * historical records strictly untouched.
 */
export function computeCalendarHolidayShiftMutations(
  records: readonly CalendarShiftCandidateRecord[],
  shift: { week: number; oldDate?: string; newDate: string },
  nowIso: string = new Date().toISOString(),
): CalendarHolidayShiftPlan {
  const noticeText = `تم ترحيل موعد الأسبوع ${shift.week} إلى ${shift.newDate} في المسودة المفتوحة بسبب تعديل التقويم المدرسي، مع بقاء النسخة المنشورة ثابتة.`;
  const mutations: CalendarShiftMutation[] = [];
  const shiftedRecordIds: number[] = [];

  let shiftedDraftCount = 0;
  let preservedPublishedVersionCount = 0;
  let shiftedCalendarCount = 0;
  let shiftedOperationalPlanCount = 0;
  let preservedHistoricalCount = 0;

  // Identify child open_draft rows owned by published PLAN-CURR parents so they are never double-shifted
  const linkedOpenDraftIds = new Set<number>();
  for (const rec of records) {
    if (rec.moduleCode === "PLAN-CURR" && rec.status === "published") {
      const payload = (rec.payloadJson ?? {}) as { openDraft?: CurriculumOpenDraft };
      if (typeof payload.openDraft?.id === "number") {
        linkedOpenDraftIds.add(payload.openDraft.id);
      }
    }
  }

  for (const rec of records) {
    if (PRESERVED_CALENDAR_HISTORICAL_STATUSES.has(rec.status)) {
      preservedHistoricalCount += 1;
      continue;
    }

    const payload = (rec.payloadJson ?? {}) as Record<string, unknown>;

    // 1. Published PLAN-CURR: preserve publishedVersion immutably, shift openDraft + its child record
    if (rec.moduleCode === "PLAN-CURR" && rec.status === "published") {
      const typed = payload as {
        publishedVersion?: CurriculumPublishedVersion;
        openDraft?: CurriculumOpenDraft;
        holidayWarning?: boolean;
      };
      if (typed.publishedVersion) {
        preservedPublishedVersionCount += 1;
      }
      if (typed.openDraft && Array.isArray(typed.openDraft.weeks)) {
        const res = shiftOpenDraftWeeks(typed.openDraft.weeks, shift);
        if (res.shifted) {
          shiftedDraftCount += 1;
          shiftedRecordIds.push(rec.id);
          const nextOpenDraft: CurriculumOpenDraft = {
            ...typed.openDraft,
            weeks: res.weeks,
            calendarChangeNotice: noticeText,
            shiftNotice: noticeText,
            updatedAt: nowIso,
          };
          mutations.push({
            recordId: rec.id,
            nextPayloadJson: {
              ...payload,
              openDraft: nextOpenDraft,
            },
            nextRevision: rec.revision + 1,
          });
          if (typeof typed.openDraft.id === "number") {
            mutations.push({
              recordId: typed.openDraft.id,
              nextPayloadJson: {
                weeks: res.weeks,
                calendarChangeNotice: noticeText,
                shiftNotice: noticeText,
              },
            });
          }
        }
      }
      continue;
    }

    // Skip child open_draft rows already handled via their published parent
    if (linkedOpenDraftIds.has(rec.id)) {
      continue;
    }

    // 2. Standalone draft/open_draft/active PLAN-CURR
    if (rec.moduleCode === "PLAN-CURR") {
      const weeks = Array.isArray(payload.weeks) ? (payload.weeks as CurriculumPlanWeek[]) : null;
      const openDraft = payload.openDraft as CurriculumOpenDraft | undefined;
      let changed = false;
      const nextPayload: Record<string, unknown> = { ...payload };

      if (weeks) {
        const res = shiftOpenDraftWeeks(weeks, shift);
        if (res.shifted) {
          changed = true;
          nextPayload.weeks = res.weeks;
        }
      }
      if (openDraft && Array.isArray(openDraft.weeks)) {
        const res = shiftOpenDraftWeeks(openDraft.weeks, shift);
        if (res.shifted) {
          changed = true;
          nextPayload.openDraft = {
            ...openDraft,
            weeks: res.weeks,
            calendarChangeNotice: noticeText,
            shiftNotice: noticeText,
            updatedAt: nowIso,
          };
        }
      }
      if (changed) {
        shiftedDraftCount += 1;
        shiftedRecordIds.push(rec.id);
        nextPayload.calendarChangeNotice = noticeText;
        nextPayload.shiftNotice = noticeText;
        nextPayload.updatedAt = nowIso;
        mutations.push({
          recordId: rec.id,
          nextPayloadJson: nextPayload,
          nextRevision: rec.revision + 1,
        });
      }
      continue;
    }

    // 3. Active/draft SCH-CAL, WEEKLY-PLAN, ACT-PLAN (shift weeks & scheduled events)
    if (
      rec.moduleCode === "SCH-CAL" ||
      rec.moduleCode === "WEEKLY-PLAN" ||
      rec.moduleCode === "ACT-PLAN"
    ) {
      let changed = false;
      const nextPayload: Record<string, unknown> = { ...payload };

      if (Array.isArray(payload.weeks)) {
        const res = shiftOpenDraftWeeks(payload.weeks as CurriculumPlanWeek[], shift);
        if (res.shifted) {
          changed = true;
          nextPayload.weeks = res.weeks;
        }
      }

      if (Array.isArray(payload.events)) {
        const events = payload.events as Array<Record<string, unknown>>;
        const nextEvents = events.map(ev => {
          const matchesWeek = ev.week === shift.week;
          const matchesOldDate = !shift.oldDate || ev.date === shift.oldDate;
          if (matchesWeek && matchesOldDate && ev.status !== "completed" && ev.status !== "archived") {
            changed = true;
            return { ...ev, date: shift.newDate, calendarShiftNotice: noticeText };
          }
          return ev;
        });
        if (changed) {
          nextPayload.events = nextEvents;
        }
      }

      if (changed) {
        shiftedCalendarCount += 1;
        shiftedDraftCount += 1;
        shiftedRecordIds.push(rec.id);
        nextPayload.calendarChangeNotice = noticeText;
        nextPayload.shiftNotice = noticeText;
        nextPayload.updatedAt = nowIso;
        mutations.push({
          recordId: rec.id,
          nextPayloadJson: nextPayload,
          nextRevision: rec.revision + 1,
        });
      }
      continue;
    }

    // 4. Active/draft SCH-OPERATE: shift unexecuted programs scheduled in the shifted week (preserve executed ones!)
    if (rec.moduleCode === "SCH-OPERATE" && Array.isArray(payload.programs)) {
      let changed = false;
      const programs = payload.programs as Array<OperationalPlanProgram & { scheduledDate?: string; calendarShiftNotice?: string }>;
      const nextPrograms = programs.map(prog => {
        if (prog.executed) return prog;
        const matchesWeek = prog.week === shift.week || prog.dueWeek === shift.week;
        const matchesOldDate = Boolean(shift.oldDate && prog.scheduledDate === shift.oldDate);
        if (matchesWeek || matchesOldDate) {
          changed = true;
          return {
            ...prog,
            scheduledDate: shift.newDate,
            calendarShiftNotice: noticeText,
          };
        }
        return prog;
      });
      if (changed) {
        shiftedOperationalPlanCount += 1;
        shiftedDraftCount += 1;
        shiftedRecordIds.push(rec.id);
        mutations.push({
          recordId: rec.id,
          nextPayloadJson: {
            ...payload,
            programs: nextPrograms,
            calendarChangeNotice: noticeText,
            shiftNotice: noticeText,
            updatedAt: nowIso,
          },
          nextRevision: rec.revision + 1,
        });
      }
    }
  }

  return {
    mutations,
    shiftedDraftCount,
    preservedPublishedVersionCount,
    shiftedCalendarCount,
    shiftedOperationalPlanCount,
    preservedHistoricalCount,
    shiftedRecordIds,
    noticeText,
  };
}

export async function getSchoolAcademicWeekForUser(
  actorUserId: number,
  input?: {
    organizationId?: number;
    date?: Date | string;
    region?: SaudiCalendarRegion | string;
    hijriDayOffset?: number;
  },
) {
  let effectiveRegion = input?.region;
  let effectiveOffset = input?.hijriDayOffset;

  if (input?.organizationId !== undefined) {
    const db = await getDb();
    if (!db) throw new Error("Database not available");
    await db.transaction(async tx => {
      const { org } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId!);
      const settings = (org.settings ?? {}) as Record<string, unknown>;
      if (!effectiveRegion && typeof settings.calendarRegion === "string") {
        effectiveRegion = settings.calendarRegion;
      }
      if (effectiveOffset === undefined && typeof settings.hijriDayOffset === "number") {
        effectiveOffset = settings.hijriDayOffset;
      }
    });
  }

  return getCurrentSaudiAcademicWeek({
    date: input?.date,
    region: effectiveRegion,
    hijriDayOffset: effectiveOffset,
  });
}

export async function publishCurriculumPlanForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    title?: string;
    weeks?: CurriculumPlanWeek[];
    weekNumber?: number;
    overlapsHoliday?: boolean;
    calendarRegion?: SaudiCalendarRegion | string;
  },
) {
  assertSchoolContentQuranSafety({
    title: input.title,
    texts: (input.weeks ?? []).map(w => w.topic),
  });

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { org } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId, [
      "owner",
      "admin",
      "member",
    ]);

    const orgSettings = (org.settings ?? {}) as Record<string, unknown>;
    const calendarRegion = resolveSaudiCalendarRegion(
      input.calendarRegion ??
        (typeof orgSettings.calendarRegion === "string" ? orgSettings.calendarRegion : undefined),
    );
    const regionalHolidays = getOfficialHolidaysForRegion(calendarRegion);
    const mergedHolidays = [
      ...DEFAULT_OFFICIAL_HOLIDAYS,
      ...regionalHolidays.filter(h => !DEFAULT_OFFICIAL_HOLIDAYS.some(d => d.id === h.id)),
    ];

    const title = input.title?.trim() || "خطة توزيع المنهج الدراسي";
    const weeks: CurriculumPlanWeek[] = input.weeks?.length
      ? input.weeks.map(w => ({ week: w.week, date: w.date, ...(w.topic ? { topic: w.topic } : {}) }))
      : input.weekNumber
        ? [
            {
              week: input.weekNumber,
              date: DEFAULT_OFFICIAL_HOLIDAYS[1]?.startsOn ?? "2026-10-18",
              topic: title,
            },
          ]
        : [];

    const overlaps = detectHolidayOverlaps(weeks, mergedHolidays);
    const holidayWarning = Boolean(input.overlapsHoliday) || overlaps.length > 0;
    const academicWeekContext = getCurrentSaudiAcademicWeek({
      region: calendarRegion,
      hijriDayOffset:
        typeof orgSettings.hijriDayOffset === "number" ? orgSettings.hijriDayOffset : 0,
    });

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "PLAN-CURR",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      title,
      status: "published",
      revision: 1,
      payloadJson: {},
    });
    const recordId = Number(inserted.insertId);
    const [record] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(eq(schoolModuleRecords.id, recordId))
      .limit(1)
      .for("update");

    const { reportIdentity } = sanitizeModuleReportIdentity(
      orgSettings.reportIdentity,
      org.name,
    );

    const frozen = await freezeModuleRecordVersionInTx(tx, {
      actorUserId,
      record: record!,
      reason: "نشر خطة توزيع المنهج",
      reportIdentity,
      notices: holidayWarning
        ? ["تنبيه التقويم: يوجد تداخل محتمل مع إجازة مدرسية رسمية"]
        : undefined,
      sections: [
        {
          title: "توزيع الأسابيع الدراسية",
          paragraphs: [
            `عدد الأسابيع المنشورة: ${weeks.length}`,
            `مسار التقويم المعتمد: ${academicWeekContext.regionLabelAr}`,
          ],
        },
      ],
      tables: weeks.length
        ? [
            {
              title: "جدول الأسابيع",
              headers: ["الأسبوع", "التاريخ", "الموضوع"],
              rows: weeks.map(w => [String(w.week), w.date, w.topic ?? "—"]),
            },
          ]
        : undefined,
    });

    const [draftInserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "PLAN-CURR",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      title: `${title} (مسودة مفتوحة)`,
      status: "open_draft",
      linkedSourceCode: "PLAN-CURR",
      linkedSourceRef: String(recordId),
      revision: 1,
      payloadJson: {
        weeks: weeks.map(w => ({ ...w })),
        calendarRegion,
        calendarChangeNotice: null,
        shiftNotice: null,
      },
    });
    const openDraftId = Number(draftInserted.insertId);

    const publishedVersion: CurriculumPublishedVersion = {
      id: frozen.workVersionId,
      versionNumber: frozen.versionNumber,
      title,
      weeks: weeks.map(w => ({ ...w })),
      publishedAt: new Date().toISOString(),
    };
    const openDraft: CurriculumOpenDraft = {
      id: openDraftId,
      title,
      weeks: weeks.map(w => ({ ...w })),
      calendarChangeNotice: null,
      shiftNotice: null,
      updatedAt: new Date().toISOString(),
    };

    await tx
      .update(schoolModuleRecords)
      .set({
        workItemId: frozen.workItemId,
        payloadJson: {
          publishedVersion,
          openDraft,
          calendarRegion,
          holidayWarning,
          overlaps,
        },
      })
      .where(eq(schoolModuleRecords.id, recordId));

    return {
      id: recordId,
      versionId: frozen.workVersionId,
      publishedVersionId: frozen.workVersionId,
      openDraftId,
      holidayWarning,
      calendarRegion,
    };
  });
}

export async function shiftCalendarHolidayForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    week: number;
    oldDate?: string;
    newDate: string;
    reason?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { org } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId, [
      "owner",
      "admin",
      "member",
    ]);

    const orgSettings = (org.settings ?? {}) as Record<string, unknown>;
    const calendarRegion = resolveSaudiCalendarRegion(
      typeof orgSettings.calendarRegion === "string" ? orgSettings.calendarRegion : undefined,
    );

    const candidateRecords = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, input.organizationId),
          inArray(schoolModuleRecords.moduleCode, [...CALENDAR_SHIFT_ELIGIBLE_MODULE_CODES]),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .for("update");

    const shiftPlan = computeCalendarHolidayShiftMutations(
      candidateRecords.map(r => ({
        id: r.id,
        moduleCode: r.moduleCode,
        status: r.status,
        revision: r.revision,
        payloadJson: (r.payloadJson ?? {}) as Record<string, unknown>,
      })),
      {
        week: input.week,
        oldDate: input.oldDate,
        newDate: input.newDate,
      },
    );

    for (const mut of shiftPlan.mutations) {
      await tx
        .update(schoolModuleRecords)
        .set({
          payloadJson: mut.nextPayloadJson,
          ...(mut.nextRevision !== undefined ? { revision: mut.nextRevision } : {}),
        })
        .where(eq(schoolModuleRecords.id, mut.recordId));
    }

    await tx.insert(schoolModuleRecords).values({
      moduleCode: "SCH-CAL",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      title: `تعديل تقويم الأسبوع ${input.week}`,
      status: "applied",
      revision: 1,
      payloadJson: {
        week: input.week,
        oldDate: input.oldDate ?? null,
        newDate: input.newDate,
        reason: input.reason ?? null,
        calendarRegion,
        appliedOnRiyadhDate: toRiyadhIsoDate(),
        shiftedDraftCount: shiftPlan.shiftedDraftCount,
        preservedPublishedVersionCount: shiftPlan.preservedPublishedVersionCount,
        shiftedCalendarCount: shiftPlan.shiftedCalendarCount,
        shiftedOperationalPlanCount: shiftPlan.shiftedOperationalPlanCount,
        preservedHistoricalCount: shiftPlan.preservedHistoricalCount,
        shiftedRecordIds: shiftPlan.shiftedRecordIds,
      },
    });

    return {
      shiftedDraftCount: shiftPlan.shiftedDraftCount,
      preservedPublishedVersionCount: shiftPlan.preservedPublishedVersionCount,
      shiftedCalendarCount: shiftPlan.shiftedCalendarCount,
      shiftedOperationalPlanCount: shiftPlan.shiftedOperationalPlanCount,
      preservedHistoricalCount: shiftPlan.preservedHistoricalCount,
      shiftedRecordIds: shiftPlan.shiftedRecordIds,
      calendarRegion,
    };
  });
}

export async function getCurriculumPlanForUser(
  actorUserId: number,
  input: { id?: number; organizationId?: number },
) {
  if (!input.id && !input.organizationId) {
    throw new SchoolModuleValidationError("حدد معرف الخطة أو المدرسة");
  }
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  let plan: SchoolModuleRecord | undefined;
  if (input.id) {
    plan = await getModuleRecordForUser(actorUserId, input.id, "PLAN-CURR");
    if (!plan) throw new SchoolModuleNotFoundError("الخطة الدراسية غير موجودة");
  } else {
    const records = await listModuleRecordsForUser(actorUserId, {
      moduleCode: "PLAN-CURR",
      organizationId: input.organizationId,
    });
    plan = records.find(r => r.status === "published") ?? records[0];
    if (!plan) throw new SchoolModuleNotFoundError("لا توجد خطة دراسية منشورة لهذه المدرسة");
  }

  const payload = (plan.payloadJson ?? {}) as {
    publishedVersion?: CurriculumPublishedVersion;
    openDraft?: CurriculumOpenDraft;
    holidayWarning?: boolean;
  };
  return {
    id: plan.id,
    organizationId: plan.organizationId!,
    title: plan.title,
    publishedVersion: payload.publishedVersion ?? {
      id: 0,
      versionNumber: 1,
      title: plan.title,
      weeks: [],
      publishedAt: plan.createdAt.toISOString(),
    },
    openDraft: payload.openDraft ?? {
      id: plan.id,
      title: plan.title,
      weeks: [],
      calendarChangeNotice: null,
      shiftNotice: null,
      updatedAt: plan.updatedAt.toISOString(),
    },
    holidayWarning: Boolean(payload.holidayWarning),
  };
}

// ===========================================================================
// 4. WAIT-DUTY — Deputy -> Teacher Shared Coverage & Idempotent Execution
// ===========================================================================

export async function assignWaitDutyForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    period: number | string;
    day: string;
    classRoom: string;
    teacherUserId: number;
    absentTeacherLabel?: string;
    dutyType?: "wait_period" | "daily_supervision";
    idempotencyKey?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const dutyDate = input.day.trim();
  const periodSlot = String(input.period).trim();
  const classroom = input.classRoom.trim();
  const idempotencyKey = input.idempotencyKey?.trim() || `assign-${randomUUID()}`;

  try {
    return await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId, [
        "owner",
        "admin",
      ]);

      const [teacherMember] = await tx
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, input.organizationId),
            eq(memberships.userId, input.teacherUserId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1);
      if (!teacherMember) {
        throw new SchoolModuleValidationError("المعلم المكلّف بالانتظار يجب أن يكون عضوًا نشطًا في المدرسة");
      }

      if (input.idempotencyKey) {
        const [existingByKey] = await tx
          .select()
          .from(waitDutyRecords)
          .where(
            and(
              eq(waitDutyRecords.organizationId, input.organizationId),
              eq(waitDutyRecords.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1)
          .for("update");
        if (existingByKey) {
          return {
            id: existingByKey.id,
            organizationId: existingByKey.organizationId,
            period: Number(existingByKey.periodSlot) || existingByKey.periodSlot,
            day: existingByKey.dutyDate,
            classRoom: existingByKey.classroom,
            teacherUserId: existingByKey.teacherUserId,
            status: existingByKey.status,
          };
        }
      }

      const [conflictRow] = await tx
        .select()
        .from(waitDutyRecords)
        .where(
          and(
            eq(waitDutyRecords.organizationId, input.organizationId),
            eq(waitDutyRecords.dutyDate, dutyDate),
            eq(waitDutyRecords.periodSlot, periodSlot),
            or(
              eq(waitDutyRecords.teacherUserId, input.teacherUserId),
              eq(waitDutyRecords.classroom, classroom),
            ),
          ),
        )
        .limit(1)
        .for("update");
      if (conflictRow) {
        throw new SchoolModuleConflictError(
          "تعارض حصة الانتظار: المعلم أو الفصل مكلّف مسبقًا في نفس اليوم والحصة",
        );
      }

      const [inserted] = await tx.insert(waitDutyRecords).values({
        organizationId: input.organizationId,
        assignedByUserId: actorUserId,
        teacherUserId: input.teacherUserId,
        dutyType: input.dutyType ?? "wait_period",
        dutyDate,
        periodSlot,
        classroom,
        absentTeacherLabel: input.absentTeacherLabel?.trim() || null,
        status: "assigned",
        idempotencyKey,
      });

      const dutyId = Number(inserted.insertId);
      await tx.insert(auditLogs).values({
        actorUserId,
        action: "wait_duty.assigned",
        resourceType: "wait_duty",
        resourceId: String(dutyId),
        metadata: {
          organizationId: input.organizationId,
          teacherUserId: input.teacherUserId,
          day: dutyDate,
          period: periodSlot,
          classRoom: classroom,
        },
      });

      return {
        id: dutyId,
        organizationId: input.organizationId,
        period: Number(periodSlot) || periodSlot,
        day: dutyDate,
        classRoom: classroom,
        teacherUserId: input.teacherUserId,
        status: "assigned" as const,
      };
    });
  } catch (error) {
    if (isMysqlDuplicateError(error)) {
      throw new SchoolModuleConflictError(
        "تعارض حصة الانتظار: المعلم أو الفصل مكلّف مسبقًا في نفس اليوم والحصة",
      );
    }
    throw error;
  }
}

export async function submitWaitDutyExecutionForUser(
  actorUserId: number,
  input: {
    dutyId: number;
    idempotencyKey: string;
    activityTitle?: string;
    summary?: string;
    notes?: string;
    assetId?: number;
  },
): Promise<WaitDutyExecutionReceipt> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const key = input.idempotencyKey.trim();
  if (!key) {
    throw new SchoolModuleValidationError("مفتاح عدم التكرار (idempotencyKey) مطلوب");
  }

  try {
    return await db.transaction(async tx => {
      const [duty] = await tx
        .select()
        .from(waitDutyRecords)
        .where(eq(waitDutyRecords.id, input.dutyId))
        .limit(1)
        .for("update");
      if (!duty) throw new SchoolModuleNotFoundError("تكليف حصة الانتظار غير موجود");

      const { member } = await requireActiveOrgMemberInTx(
        tx,
        actorUserId,
        duty.organizationId,
      );
      if (
        duty.teacherUserId !== actorUserId &&
        member.role !== "owner" &&
        member.role !== "admin"
      ) {
        throw new SchoolModuleAccessError("تسجيل تنفيذ الانتظار متاح للمعلم المكلف أو القيادة فقط");
      }

      const [existingExec] = await tx
        .select()
        .from(waitDutyExecutions)
        .where(
          and(
            eq(waitDutyExecutions.dutyId, duty.id),
            eq(waitDutyExecutions.idempotencyKey, key),
          ),
        )
        .limit(1)
        .for("update");
      if (existingExec) {
        return existingExec.responseReceiptJson as unknown as WaitDutyExecutionReceipt;
      }

      if (input.assetId != null) {
        const [asset] = await tx
          .select()
          .from(assets)
          .where(and(eq(assets.id, input.assetId), isNull(assets.deletedAt)))
          .limit(1);
        if (
          !asset ||
          (asset.ownerType === "organization" &&
            asset.ownerOrganizationId !== duty.organizationId) ||
          (asset.ownerType === "personal" && asset.ownerUserId !== actorUserId)
        ) {
          throw new SchoolModuleValidationError("الشاهد المرفق غير موجود أو لا يتبع نفس النطاق");
        }
      }

      const activityTitle =
        input.activityTitle?.trim() || "تنفيذ حصة انتظار تربوية";
      const summary =
        input.summary?.trim() ||
        input.notes?.trim() ||
        `تغطية حصة ${duty.periodSlot} ليوم ${duty.dutyDate} — ${duty.classroom}`;

      let reportId = duty.workItemId;
      if (!reportId) {
        const [workInserted] = await tx.insert(workItems).values({
          creatorUserId: actorUserId,
          ownerType: "organization",
          ownerUserId: null,
          ownerOrganizationId: duty.organizationId,
          type: "report",
          title: `${activityTitle} — ${duty.classroom}`.slice(0, 255),
          status: "draft",
          currentVersionNumber: 0,
          metadata: {
            module: "WAIT-DUTY",
            dutyId: duty.id,
          },
        });
        reportId = Number(workInserted.insertId);
      }

      const [execInserted] = await tx.insert(waitDutyExecutions).values({
        dutyId: duty.id,
        organizationId: duty.organizationId,
        submittedByUserId: actorUserId,
        idempotencyKey: key,
        activityTitle,
        summary,
        notes: input.notes?.trim() || null,
        assetId: input.assetId ?? null,
        reportId,
        responseReceiptJson: {},
      });
      const execId = Number(execInserted.insertId);

      const receipt: WaitDutyExecutionReceipt = {
        id: execId,
        reportId,
        dutyId: duty.id,
        status: "submitted",
        executionCount: 1,
        activityTitle,
        summary,
      };

      await tx
        .update(waitDutyExecutions)
        .set({ responseReceiptJson: receipt as unknown as Record<string, unknown> })
        .where(eq(waitDutyExecutions.id, execId));

      await tx
        .update(waitDutyRecords)
        .set({
          status: "submitted",
          workItemId: reportId,
          evidenceAssetId: input.assetId ?? duty.evidenceAssetId,
          executionReportJson: {
            activityTitle,
            summary,
            notes: input.notes?.trim() || null,
            submittedByUserId: actorUserId,
            submittedAt: new Date().toISOString(),
          },
        })
        .where(eq(waitDutyRecords.id, duty.id));

      return receipt;
    });
  } catch (error) {
    if (isMysqlDuplicateError(error)) {
      const [existingExec] = await db
        .select()
        .from(waitDutyExecutions)
        .where(
          and(
            eq(waitDutyExecutions.dutyId, input.dutyId),
            eq(waitDutyExecutions.idempotencyKey, key),
          ),
        )
        .limit(1);
      if (existingExec) {
        return existingExec.responseReceiptJson as unknown as WaitDutyExecutionReceipt;
      }
    }
    throw error;
  }
}

function projectWaitDutyRecord(row: WaitDutyRecord) {
  const exec = (row.executionReportJson ?? {}) as {
    activityTitle?: string;
    summary?: string;
    notes?: string | null;
  };
  return {
    id: row.id,
    organizationId: row.organizationId,
    period: Number(row.periodSlot) || row.periodSlot,
    day: row.dutyDate,
    classRoom: row.classroom,
    teacherUserId: row.teacherUserId,
    assignedByUserId: row.assignedByUserId,
    status: row.status,
    activityTitle: exec.activityTitle ?? "",
    summary: exec.summary ?? "",
    notes: exec.notes ?? null,
    assetId: row.evidenceAssetId ?? null,
    reportId: row.workItemId ?? null,
  };
}

export async function getWaitDutyForUser(actorUserId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [row] = await db
    .select()
    .from(waitDutyRecords)
    .where(eq(waitDutyRecords.id, id))
    .limit(1);
  if (!row) throw new SchoolModuleNotFoundError("تكليف حصة الانتظار غير موجود");

  const [member] = await db
    .select({ id: memberships.id, role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, row.organizationId),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    )
    .limit(1);
  if (!member || (member.role !== "owner" && member.role !== "admin" && row.teacherUserId !== actorUserId)) {
    throw new SchoolModuleAccessError("لا تملك صلاحية الاطلاع على سجل انتظار لمدرسة أخرى أو لمعلم آخر");
  }

  return projectWaitDutyRecord(row);
}

export async function listWaitDutiesForUser(
  actorUserId: number,
  filter?: { organizationId?: number; dutyId?: number },
) {
  const db = await getDb();
  if (!db) return { items: [] };

  if (filter?.dutyId !== undefined) {
    const [duty] = await db
      .select()
      .from(waitDutyRecords)
      .where(eq(waitDutyRecords.id, filter.dutyId))
      .limit(1);
    if (!duty) return { items: [] };
    if (filter.organizationId !== undefined && duty.organizationId !== filter.organizationId) {
      throw new SchoolModuleAccessError("السجل لا يتبع المدرسة المحددة");
    }

    const [member] = await db
      .select({ id: memberships.id, role: memberships.role })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.organizationId, duty.organizationId),
          eq(memberships.userId, actorUserId),
          eq(memberships.status, "active"),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);
    if (!member || (member.role !== "owner" && member.role !== "admin" && duty.teacherUserId !== actorUserId)) {
      throw new SchoolModuleAccessError("لا تملك صلاحية عرض سجل انتظار لهذه المدرسة أو لمعلم آخر");
    }

    const executions = await db
      .select()
      .from(waitDutyExecutions)
      .where(eq(waitDutyExecutions.dutyId, duty.id))
      .orderBy(desc(waitDutyExecutions.id));

    return {
      items: executions.map(exec => ({
        id: exec.id,
        dutyId: exec.dutyId,
        organizationId: exec.organizationId,
        reportId: exec.reportId,
        activityTitle: exec.activityTitle,
        summary: exec.summary,
        notes: exec.notes,
        assetId: exec.assetId,
        status: "submitted" as const,
      })),
    };
  }

  const memberRows = await db
    .select({ organizationId: memberships.organizationId, role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    );
  const orgMap = new Map(memberRows.map(m => [m.organizationId, m.role]));

  if (filter?.organizationId !== undefined) {
    const role = orgMap.get(filter.organizationId);
    if (!role) {
      throw new SchoolModuleAccessError("لا تملك صلاحية عرض سجلات الانتظار لهذه المدرسة");
    }
    const rows = await db
      .select()
      .from(waitDutyRecords)
      .where(
        and(
          eq(waitDutyRecords.organizationId, filter.organizationId),
          role === "owner" || role === "admin"
            ? undefined
            : eq(waitDutyRecords.teacherUserId, actorUserId),
        ),
      )
      .orderBy(desc(waitDutyRecords.id));
    return { items: rows.map(projectWaitDutyRecord) };
  }

  const orgIds = Array.from(orgMap.keys());
  if (orgIds.length === 0) return { items: [] };

  const allRows = await db
    .select()
    .from(waitDutyRecords)
    .orderBy(desc(waitDutyRecords.id));

  const visible = allRows.filter(row => {
    const role = orgMap.get(row.organizationId);
    if (!role) return false;
    return role === "owner" || role === "admin" || row.teacherUserId === actorUserId;
  });

  return { items: visible.map(projectWaitDutyRecord) };
}

import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  memberships,
  notifications,
  organizations,
  outputs,
  reviews,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { workAssignments, type WorkAssignment } from "../drizzle/school-modules";
import { sanitizeModuleReportIdentity, type ModuleRecordFrozenSnapshot } from "../shared/school-modules-contracts";
import {
  getRolePack,
  isValidRolePackId,
  type AssignmentScope,
} from "../shared/role-pack-registry";
import { captureAcademicContext } from "./account-db";
import { getDb } from "./db";
import { renderHtmlToPdf } from "./pdf-renderer";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";

export class AssignmentAccessError extends Error {
  constructor(message = "لا تملك صلاحية الوصول أو الكتابة تحت هذا التكليف") {
    super(message);
    this.name = "AssignmentAccessError";
  }
}

export class AssignmentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssignmentValidationError";
  }
}

export class AssignmentConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssignmentConflictError";
  }
}

function floorToWholeSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

export function effectiveAssignmentStatus(
  row: Pick<WorkAssignment, "status" | "endsAt">,
  now: Date = new Date(),
): WorkAssignment["status"] {
  if (row.status === "active" && row.endsAt.getTime() < now.getTime()) {
    return "expired";
  }
  return row.status;
}

export function isAssignmentWritableNow(
  row: Pick<WorkAssignment, "status" | "startsAt" | "endsAt">,
  now: Date = new Date(),
): boolean {
  const ms = now.getTime();
  return (
    row.status === "active" &&
    ms >= row.startsAt.getTime() &&
    ms <= row.endsAt.getTime()
  );
}

export async function assertActiveAssignmentInTx(
  tx: any,
  userId: number,
  options: {
    assignmentId?: number | null;
    organizationId?: number | null;
    ownerType?: string | null;
    now?: Date;
  },
): Promise<WorkAssignment | null> {
  if (!options.assignmentId) return null;
  if (options.ownerType === "personal") {
    throw new AssignmentValidationError("التكليف المدرسي يرتبط بالأعمال المدرسية فقط");
  }

  const [assignment] = await tx
    .select()
    .from(workAssignments)
    .where(eq(workAssignments.id, options.assignmentId))
    .limit(1)
    .for("update");
  if (!assignment) {
    throw new AssignmentAccessError("التكليف المدرسي غير موجود");
  }
  if (options.organizationId != null && assignment.organizationId !== options.organizationId) {
    throw new AssignmentAccessError("التكليف المدرسي لا يتبع هذه المدرسة");
  }

  const [org] = await tx
    .select()
    .from(organizations)
    .where(eq(organizations.id, assignment.organizationId))
    .limit(1)
    .for("update");
  if (!org || org.status !== "active") {
    throw new AssignmentAccessError("المدرسة غير نشطة لهذا التكليف");
  }

  const [member] = await tx
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, assignment.organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1)
    .for("update");
  if (!member) {
    throw new AssignmentAccessError("عضوية المدرسة غير نشطة لهذا التكليف");
  }

  if (assignment.assigneeUserId !== userId) {
    throw new AssignmentAccessError("التكليف مسند إلى مستخدم آخر؛ لا يمكن التعديل أو تثبيت نسخة تحته");
  }

  if (assignment.status !== "active") {
    throw new AssignmentAccessError(
      "التكليف المدرسي منتهٍ أو ملغى أو معاد إسناده؛ الأعمال المعتمدة السابقة محفوظة ولا يمكن التعديل أو تثبيت نسخة جديدة",
    );
  }

  const nowMs = (options.now ?? new Date()).getTime();
  if (nowMs < assignment.startsAt.getTime()) {
    throw new AssignmentAccessError("لم يبدأ سريان التكليف المدرسي بعد");
  }
  if (nowMs > assignment.endsAt.getTime()) {
    throw new AssignmentAccessError(
      "انتهت مدة التكليف المدرسي؛ الأعمال المعتمدة السابقة محفوظة ولا يمكن التعديل أو تثبيت نسخة جديدة",
    );
  }

  return assignment;
}

export async function assertActiveAssignment(
  userId: number,
  input: {
    assignmentId: number;
    organizationId?: number;
    rolePackId?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const row = await assertActiveAssignmentInTx(tx, userId, {
      assignmentId: input.assignmentId,
      organizationId: input.organizationId ?? null,
    });
    if (!row) {
      throw new AssignmentAccessError("التكليف المدرسي غير موجود");
    }
    if (input.rolePackId && row.rolePackId !== input.rolePackId) {
      throw new AssignmentAccessError("نطاق الدور في التكليف لا يطابق المطلوب");
    }
    const rolePack = getRolePack(row.rolePackId);
    return {
      ...row,
      decisionNumber: row.decisionRef,
      effectiveStatus: effectiveAssignmentStatus(row),
      rolePackTitleAr: rolePack?.titleAr ?? row.rolePackId,
      writable: true as const,
    };
  });
}

async function lockOrgAdminInTx(tx: any, actorUserId: number, organizationId: number) {
  const [org] = await tx
    .select()
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1)
    .for("update");
  if (!org || org.status !== "active") {
    throw new AssignmentAccessError("المدرسة غير موجودة أو غير نشطة");
  }
  const [actorMember] = await tx
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1)
    .for("update");
  if (!actorMember || (actorMember.role !== "owner" && actorMember.role !== "admin")) {
    throw new AssignmentAccessError("إدارة التكليفات المدرسية متاحة لمدير المدرسة أو مالكها فقط");
  }
  return { org, actorMember };
}

export async function createWorkAssignmentForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    assigneeUserId: number;
    rolePackId: string;
    title?: string;
    scopeJson?: AssignmentScope;
    decisionRef?: string;
    decisionNumber?: string;
    academicYearId?: number;
    academicTermId?: number;
    startsAt: Date;
    endsAt: Date;
    status?: "draft" | "active";
  },
) {
  if (!isValidRolePackId(input.rolePackId)) {
    throw new AssignmentValidationError("حزمة الدور المختارة غير معرفة في سجل الأدوار");
  }
  if (!Number.isFinite(input.startsAt.getTime()) || !Number.isFinite(input.endsAt.getTime())) {
    throw new AssignmentValidationError("تاريخ بداية أو نهاية التكليف غير صالح");
  }
  if (input.startsAt.getTime() > input.endsAt.getTime()) {
    throw new AssignmentValidationError("تاريخ نهاية التكليف يجب أن يكون بعد تاريخ البداية أو مساويًا له");
  }
  // Floor to whole seconds so MySQL TIMESTAMP(0) never rounds .500-.999ms up into the next second.
  const startsAt = floorToWholeSecond(input.startsAt);
  const endsAt = floorToWholeSecond(input.endsAt);

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const createdId = await db.transaction(async tx => {
    await lockOrgAdminInTx(tx, actorUserId, input.organizationId);

    const [assigneeMember] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, input.organizationId),
          eq(memberships.userId, input.assigneeUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1)
      .for("update");
    if (!assigneeMember) {
      throw new AssignmentAccessError("الموظف المكلّف يجب أن يكون عضوًا نشطًا في المدرسة");
    }

    if (input.academicYearId !== undefined || input.academicTermId !== undefined) {
      await captureAcademicContext(
        tx,
        `organization:${input.organizationId}`,
        input.academicYearId,
        input.academicTermId,
      );
    }

    const rolePack = getRolePack(input.rolePackId)!;
    const [inserted] = await tx.insert(workAssignments).values({
      organizationId: input.organizationId,
      assigneeUserId: input.assigneeUserId,
      issuerUserId: actorUserId,
      academicYearId: input.academicYearId ?? null,
      academicTermId: input.academicTermId ?? null,
      rolePackId: input.rolePackId,
      title: input.title?.trim() || rolePack.titleAr,
      scopeJson: input.scopeJson ?? null,
      decisionRef: input.decisionRef?.trim() || input.decisionNumber?.trim() || null,
      startsAt,
      endsAt,
      status: input.status ?? "active",
    });
    const assignmentId = Number(inserted.insertId);

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.created",
      resourceType: "work_assignment",
      resourceId: String(assignmentId),
      metadata: {
        organizationId: input.organizationId,
        assigneeUserId: input.assigneeUserId,
        rolePackId: input.rolePackId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
    });

    await tx
      .insert(notifications)
      .values({
        userId: input.assigneeUserId,
        type: "assignment_issued",
        dedupeKey: `assignment:${assignmentId}:issued`,
        title: `أمر تكليف مدرسي جديد: ${rolePack.titleAr}`,
        body: input.title?.trim() || rolePack.titleAr,
        targetType: "work_assignment",
        targetId: String(assignmentId),
      })
      .onDuplicateKeyUpdate({ set: { readAt: null, createdAt: new Date() } });

    return assignmentId;
  });

  const [row] = await db.select().from(workAssignments).where(eq(workAssignments.id, createdId)).limit(1);
  return row
    ? {
        ...row,
        decisionNumber: row.decisionRef,
        effectiveStatus: effectiveAssignmentStatus(row),
        rolePackTitleAr: getRolePack(row.rolePackId)?.titleAr ?? row.rolePackId,
      }
    : undefined;
}

async function enrichAssignments(rows: WorkAssignment[]) {
  if (rows.length === 0) return [];
  const db = await getDb();
  if (!db) return [];

  const orgIds = Array.from(new Set(rows.map(r => r.organizationId)));
  const userIds = Array.from(
    new Set(rows.flatMap(r => [r.assigneeUserId, r.issuerUserId])),
  );

  const [orgRows, userRows] = await Promise.all([
    db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(inArray(organizations.id, orgIds)),
    db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)),
  ]);

  const orgNameMap = new Map(orgRows.map(o => [o.id, o.name]));
  const userNameMap = new Map(userRows.map(u => [u.id, u.name]));
  const now = new Date();

  return rows.map(row => {
    const effectiveStatus = effectiveAssignmentStatus(row, now);
    const rolePack = getRolePack(row.rolePackId);
    return {
      ...row,
      decisionNumber: row.decisionRef,
      effectiveStatus,
      writable: isAssignmentWritableNow(row, now),
      rolePackTitleAr: rolePack?.titleAr ?? row.rolePackId,
      organizationName: orgNameMap.get(row.organizationId) ?? null,
      assigneeName: userNameMap.get(row.assigneeUserId) ?? null,
      issuerName: userNameMap.get(row.issuerUserId) ?? null,
    };
  });
}

export async function listMyAssignmentsForUser(
  userId: number,
  filter?: { organizationId?: number; activeOnly?: boolean },
) {
  const db = await getDb();
  if (!db) return [];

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
  const activeOrgIds = memberOrgs.map(m => m.organizationId);
  if (activeOrgIds.length === 0) return [];

  const targetOrgIds = filter?.organizationId
    ? activeOrgIds.filter(id => id === filter.organizationId)
    : activeOrgIds;
  if (targetOrgIds.length === 0) return [];

  const rows = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.assigneeUserId, userId),
        inArray(workAssignments.organizationId, targetOrgIds),
      ),
    )
    .orderBy(desc(workAssignments.createdAt));

  const enriched = await enrichAssignments(rows);
  if (filter?.activeOnly) {
    return enriched.filter(item => item.writable);
  }
  return enriched;
}

export async function listOrgAssignmentsForUser(
  actorUserId: number,
  input: { organizationId: number; assigneeUserId?: number },
) {
  const db = await getDb();
  if (!db) return [];

  const [member] = await db
    .select({ membership: memberships })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(organizations.id, input.organizationId),
        eq(organizations.status, "active"),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);
  if (!member) {
    throw new AssignmentAccessError("لا تملك صلاحية عرض تكليفات هذه المدرسة");
  }

  const isAdmin = member.membership.role === "owner" || member.membership.role === "admin";
  const rows = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, input.organizationId),
        !isAdmin
          ? eq(workAssignments.assigneeUserId, actorUserId)
          : input.assigneeUserId
            ? eq(workAssignments.assigneeUserId, input.assigneeUserId)
            : undefined,
      ),
    )
    .orderBy(desc(workAssignments.createdAt));

  return enrichAssignments(rows);
}

export async function revokeWorkAssignmentForUser(
  actorUserId: number,
  input: { assignmentId: number; reason?: string },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const updatedId = await db.transaction(async tx => {
    const [hint] = await tx
      .select()
      .from(workAssignments)
      .where(eq(workAssignments.id, input.assignmentId))
      .limit(1);
    if (!hint) return undefined;

    await lockOrgAdminInTx(tx, actorUserId, hint.organizationId);
    const [row] = await tx
      .select()
      .from(workAssignments)
      .where(eq(workAssignments.id, input.assignmentId))
      .limit(1)
      .for("update");
    if (!row) return undefined;
    if (row.status === "revoked" || row.status === "reassigned") {
      throw new AssignmentConflictError("تم إغلاق أو إعادة إسناد هذا التكليف مسبقًا");
    }

    const now = new Date();
    await tx
      .update(workAssignments)
      .set({
        status: "revoked",
        revokedAt: now,
        revokedByUserId: actorUserId,
      })
      .where(eq(workAssignments.id, row.id));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.revoked",
      resourceType: "work_assignment",
      resourceId: String(row.id),
      metadata: {
        organizationId: row.organizationId,
        assigneeUserId: row.assigneeUserId,
        reason: input.reason ?? null,
      },
    });

    await tx
      .insert(notifications)
      .values({
        userId: row.assigneeUserId,
        type: "assignment_revoked",
        dedupeKey: `assignment:${row.id}:revoked`,
        title: `تم سحب التكليف المدرسي: ${row.title || row.rolePackId}`,
        body: input.reason?.trim() || "تبقى الأعمال المعتمدة السابقة محفوظة ومنسوبة إليك تاريخيًا.",
        targetType: "work_assignment",
        targetId: String(row.id),
      })
      .onDuplicateKeyUpdate({ set: { readAt: null, createdAt: new Date() } });

    return row.id;
  });

  if (!updatedId) return undefined;
  const [row] = await db.select().from(workAssignments).where(eq(workAssignments.id, updatedId)).limit(1);
  return row ? { ...row, effectiveStatus: effectiveAssignmentStatus(row) } : undefined;
}

export async function reassignWorkAssignmentForUser(
  actorUserId: number,
  input: {
    assignmentId: number;
    newAssigneeUserId: number;
    startsAt?: Date;
    endsAt?: Date;
    decisionRef?: string;
    decisionNumber?: string;
    reason?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.transaction(async tx => {
    const [hint] = await tx
      .select()
      .from(workAssignments)
      .where(eq(workAssignments.id, input.assignmentId))
      .limit(1);
    if (!hint) return undefined;

    await lockOrgAdminInTx(tx, actorUserId, hint.organizationId);
    const [oldRow] = await tx
      .select()
      .from(workAssignments)
      .where(eq(workAssignments.id, input.assignmentId))
      .limit(1)
      .for("update");
    if (!oldRow) return undefined;

    if (oldRow.status !== "active" && oldRow.status !== "draft") {
      throw new AssignmentConflictError("لا يمكن إعادة إسناد تكليف منتهٍ أو ملغى أو معاد إسناده");
    }
    if (input.newAssigneeUserId === oldRow.assigneeUserId) {
      throw new AssignmentValidationError("المكلف الجديد هو نفسه صاحب التكليف الحالي");
    }

    const [newMember] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, oldRow.organizationId),
          eq(memberships.userId, input.newAssigneeUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1)
      .for("update");
    if (!newMember) {
      throw new AssignmentValidationError("المكلف الجديد يجب أن يكون عضوًا نشطًا في نفس المدرسة");
    }

    const now = new Date();
    const rawStartsAt = input.startsAt ?? now;
    const rawEndsAt = input.endsAt ?? oldRow.endsAt;
    if (!Number.isFinite(rawStartsAt.getTime()) || !Number.isFinite(rawEndsAt.getTime())) {
      throw new AssignmentValidationError("تاريخ بداية أو نهاية التكليف غير صالح");
    }
    if (rawStartsAt.getTime() > rawEndsAt.getTime()) {
      throw new AssignmentValidationError("نهاية التكليف الجديد يجب أن تكون بعد بدايته");
    }
    const startsAt = floorToWholeSecond(rawStartsAt);
    const endsAt = floorToWholeSecond(rawEndsAt);

    const [inserted] = await tx.insert(workAssignments).values({
      organizationId: oldRow.organizationId,
      assigneeUserId: input.newAssigneeUserId,
      issuerUserId: actorUserId,
      academicYearId: oldRow.academicYearId,
      academicTermId: oldRow.academicTermId,
      rolePackId: oldRow.rolePackId,
      title: oldRow.title,
      scopeJson: oldRow.scopeJson,
      decisionRef: input.decisionRef?.trim() || input.decisionNumber?.trim() || oldRow.decisionRef,
      startsAt,
      endsAt,
      status: "active",
    });
    const newAssignmentId = Number(inserted.insertId);

    await tx
      .update(workAssignments)
      .set({
        status: "reassigned",
        reassignedToAssignmentId: newAssignmentId,
        revokedAt: now,
        revokedByUserId: actorUserId,
      })
      .where(eq(workAssignments.id, oldRow.id));

    // Transfer open/non-approved work items to the new assignment while preserving
    // historical attribution on approved/archived works and frozen work_versions.
    const openWorks = await tx
      .select({ id: workItems.id })
      .from(workItems)
      .where(
        and(
          eq(workItems.assignmentId, oldRow.id),
          isNull(workItems.deletedAt),
          inArray(workItems.status, ["draft", "in_review"]),
        ),
      )
      .for("update");

    if (openWorks.length > 0) {
      await tx
        .update(workItems)
        .set({ assignmentId: newAssignmentId })
        .where(
          inArray(
            workItems.id,
            openWorks.map(w => w.id),
          ),
        );
    }

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.reassigned",
      resourceType: "work_assignment",
      resourceId: String(oldRow.id),
      metadata: {
        organizationId: oldRow.organizationId,
        fromAssigneeUserId: oldRow.assigneeUserId,
        toAssigneeUserId: input.newAssigneeUserId,
        newAssignmentId,
        transferredWorkCount: openWorks.length,
        transferredWorkIds: openWorks.map(w => w.id).join(","),
        reason: input.reason ?? null,
      },
    });

    await tx
      .insert(notifications)
      .values({
        userId: input.newAssigneeUserId,
        type: "assignment_issued",
        dedupeKey: `assignment:${newAssignmentId}:issued`,
        title: `تم إسناد تكليف مدرسي إليك: ${oldRow.title || oldRow.rolePackId}`,
        body: `نُقل إليك التكليف مع ${openWorks.length} عمل مفتوح.`,
        targetType: "work_assignment",
        targetId: String(newAssignmentId),
      })
      .onDuplicateKeyUpdate({ set: { readAt: null, createdAt: new Date() } });

    return {
      previousAssignmentId: oldRow.id,
      newAssignmentId,
      transferredOpenWorkCount: openWorks.length,
    };
  });

  if (!result) return undefined;
  const [newRow] = await db
    .select()
    .from(workAssignments)
    .where(eq(workAssignments.id, result.newAssignmentId))
    .limit(1);
  return {
    ...result,
    newAssignment: newRow
      ? { ...newRow, decisionNumber: newRow.decisionRef, effectiveStatus: effectiveAssignmentStatus(newRow) }
      : undefined,
  };
}

export async function exportAssignmentLetterForUser(
  actorUserId: number,
  input: { assignmentId: number; format?: "pdf" | "docx" | "both" },
) {
  actorUserId = Number(actorUserId);
  const format = input.format ?? "both";
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [assignment] = await db
    .select()
    .from(workAssignments)
    .where(eq(workAssignments.id, input.assignmentId))
    .limit(1);
  if (!assignment) return undefined;

  const [actorMem] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, assignment.organizationId),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    )
    .limit(1);
  if (!actorMem) {
    throw new AssignmentAccessError("لا تملك صلاحية تصدير خطاب هذا التكليف");
  }
  const canExport =
    actorMem.role === "owner" ||
    actorMem.role === "admin" ||
    assignment.issuerUserId === actorUserId ||
    assignment.assigneeUserId === actorUserId;
  if (!canExport) {
    throw new AssignmentAccessError("لا تملك صلاحية تصدير خطاب هذا التكليف");
  }

  const [org] = await db
    .select({ name: organizations.name, settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, assignment.organizationId))
    .limit(1);
  const [assignee] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, assignment.assigneeUserId))
    .limit(1);
  const [issuer] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, assignment.issuerUserId))
    .limit(1);

  const rolePack = getRolePack(assignment.rolePackId);
  const startsDateStr = assignment.startsAt.toISOString().slice(0, 10);
  const endsDateStr = assignment.endsAt.toISOString().slice(0, 10);
  const decisionRef = assignment.decisionRef ?? `ORD-${assignment.id}`;
  const outputToken = randomBytes(24).toString("base64url");
  const qrUrl = `https://sers.local/output/${outputToken}`;

  const rawIdentity =
    org?.settings && typeof org.settings === "object" && !Array.isArray(org.settings)
      ? (org.settings as Record<string, unknown>).reportIdentity
      : undefined;
  const { reportIdentity: orgIdentity } = sanitizeModuleReportIdentity(
    rawIdentity,
    org?.name ?? "المدرسة",
  );
  const resolvedSchoolName = orgIdentity?.schoolName ?? org?.name ?? "المدرسة";
  const resolvedPreparer = orgIdentity?.reportPreparer ?? issuer?.name ?? "مدير المدرسة";
  const resolvedPrincipal = orgIdentity?.schoolPrincipal ?? issuer?.name ?? "مدير المدرسة";

  let letterWorkItemId = 0;
  let letterWorkVersionId = 0;

  await db.transaction(async tx => {
    const [insertedWork] = await tx.insert(workItems).values({
      creatorUserId: actorUserId,
      ownerType: "organization",
      ownerOrganizationId: assignment.organizationId,
      ownerUserId: null,
      type: "report",
      title: `خطاب تكليف رسمي — ${rolePack?.titleAr ?? assignment.title} (${decisionRef})`,
      status: "approved",
      currentVersionNumber: 1,
      academicYearId: assignment.academicYearId ?? null,
      academicTermId: assignment.academicTermId ?? null,
      assignmentId: assignment.id,
      metadata: { moduleCode: "ORD-ASSIGN", assignmentId: assignment.id },
    });
    letterWorkItemId = Number(insertedWork.insertId);

    const snapshot: ModuleRecordFrozenSnapshot = {
      schemaVersion: 1,
      kind: "module_record",
      moduleCode: "ORD-ASSIGN",
      moduleTitleAr: "أمر تكليف مدرسي رسمي",
      work: {
        id: letterWorkItemId,
        title: `قرار تكليف مدرسي رقم ${decisionRef}`,
        ownerType: "organization",
        ownerOrganizationId: assignment.organizationId,
        assignment: {
          id: assignment.id,
          rolePackId: assignment.rolePackId,
          decisionRef,
          startsAt: startsDateStr,
          endsAt: endsDateStr,
        },
      },
      reportIdentity: {
        version: "1",
        schoolName: resolvedSchoolName,
        reportPreparer: resolvedPreparer,
        schoolPrincipal: resolvedPrincipal,
        ...(orgIdentity?.ministryLogo ? { ministryLogo: true } : {}),
        ...(orgIdentity?.schoolLogoPng ? { schoolLogoPng: orgIdentity.schoolLogoPng } : {}),
      },
      sections: [
        {
          title: "قرار التكليف الإداري",
          paragraphs: [
            `استنادًا إلى الصلاحيات المخولة لإدارة المدرسة، تقرر تكليف المكلف/ة (${assignee?.name ?? "منسوب المدرسة"}) بمهام (${rolePack?.titleAr ?? assignment.title}) وفق رقم القرار (${decisionRef}).`,
            `يسري هذا التكليف اعتبارًا من تاريخ ${startsDateStr} وحتى تاريخ ${endsDateStr}.`,
          ],
        },
      ],
      tables: [
        {
          title: "بيانات التكليف المعتمدة",
          headers: ["البند", "القيمة"],
          rows: [
            ["رقم القرار", decisionRef],
            ["المكلف", assignee?.name ?? "—"],
            ["الدور الوظيفي", rolePack?.titleAr ?? assignment.rolePackId],
            ["بداية التكليف", startsDateStr],
            ["نهاية التكليف", endsDateStr],
            ["المدرسة", org?.name ?? "—"],
            ["مصدر القرار", issuer?.name ?? "—"],
          ],
        },
      ],
      capturedAt: new Date().toISOString(),
      shareReference: {
        url: qrUrl,
        label: "رمز التحقق من خطاب التكليف",
      },
    };

    const [insertedVersion] = await tx.insert(workVersions).values({
      workItemId: letterWorkItemId,
      versionNumber: 1,
      snapshot,
      reason: `تصدير خطاب التكليف ${decisionRef}`,
      createdByUserId: actorUserId,
    });
    letterWorkVersionId = Number(insertedVersion.insertId);

    await tx.insert(reviews).values({
      workVersionId: letterWorkVersionId,
      requestedByUserId: actorUserId,
      reviewerUserId: actorUserId,
      status: "approved",
      decidedAt: new Date(),
    });

    await tx.insert(outputs).values({
      createdByUserId: actorUserId,
      workVersionId: letterWorkVersionId,
      type: "qr",
      visibility: "public",
      token: outputToken,
    });

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.letter_exported",
      resourceType: "work_assignment",
      resourceId: String(assignment.id),
      metadata: {
        organizationId: assignment.organizationId,
        decisionRef,
        outputToken,
        format,
      },
    });
  });

  const [verRow] = await db
    .select({ snapshot: workVersions.snapshot })
    .from(workVersions)
    .where(eq(workVersions.id, letterWorkVersionId))
    .limit(1);

  const snapshot = verRow!.snapshot;
  let pdfBase64: string | undefined;
  let docxBase64: string | undefined;

  if (format === "pdf" || format === "both") {
    const html = renderReportWorkVersionHtml(snapshot, 1);
    const pdfBuffer = await renderHtmlToPdf(html, {
      format: "A4",
      printBackground: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
      embedOnlyFonts: true,
    });
    pdfBase64 = pdfBuffer.toString("base64");
  }

  if (format === "docx" || format === "both") {
    const docxBuffer = await renderReportWorkVersionDocx(snapshot, 1);
    docxBase64 = docxBuffer.toString("base64");
  }

  return {
    assignmentId: assignment.id,
    decisionRef,
    outputToken,
    qrUrl,
    ...(pdfBase64 ? { pdfBase64 } : {}),
    ...(docxBase64 ? { docxBase64 } : {}),
  };
}

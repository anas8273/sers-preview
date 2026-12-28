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
import { cancelContextualRemindersForTarget } from "./notification-db";
import { hashProtectedOutputPassword } from "./output-password";
import { renderHtmlToPdf } from "./pdf-renderer";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";

export const RIYADH_TIMEZONE = "Asia/Riyadh" as const;
// Saudi Arabia (Asia/Riyadh) observes UTC+3 year-round with no DST.
export const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const EXECUTION_CAPABLE_ORG_ROLES = ["owner", "admin", "member"] as const;
export const APPROVAL_CAPABLE_ORG_ROLES = ["owner", "admin", "reviewer"] as const;

export function isExecutionCapableOrgRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin" || role === "member";
}

export function isApprovalCapableOrgRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin" || role === "reviewer";
}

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

function getAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

function floorToWholeSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

/**
 * Formats an instant as a YYYY-MM-DD calendar date in Asia/Riyadh (UTC+3) (`A44`).
 * Never uses UTC `toISOString().slice(0, 10)` which drifts by 3 hours around midnight.
 */
export function formatRiyadhCalendarDate(date: Date): string {
  if (!Number.isFinite(date.getTime())) {
    throw new AssignmentValidationError("التاريخ غير صالح");
  }
  return new Date(date.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

function assertValidCalendarYmd(ymd: string): string {
  const trimmed = ymd.trim();
  const match = YMD_RE.exec(trimmed);
  if (!match) {
    throw new AssignmentValidationError("صيغة التاريخ يجب أن تكون YYYY-MM-DD");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new AssignmentValidationError(`التاريخ التقويمي غير صحيح: ${trimmed}`);
  }
  return trimmed;
}

/** Parses YYYY-MM-DD as 00:00:00+03:00 (Asia/Riyadh day start). */
export function parseRiyadhCalendarDateStart(ymd: string): Date {
  const valid = assertValidCalendarYmd(ymd);
  return new Date(`${valid}T00:00:00+03:00`);
}

/** Parses YYYY-MM-DD as 23:59:59+03:00 (Asia/Riyadh day end, whole-second MySQL TIMESTAMP safe). */
export function parseRiyadhCalendarDateEnd(ymd: string): Date {
  const valid = assertValidCalendarYmd(ymd);
  return new Date(`${valid}T23:59:59+03:00`);
}

function isUtcMidnight(date: Date): boolean {
  return (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  );
}

function isUtcEndOfDay(date: Date): boolean {
  return (
    date.getUTCHours() === 23 &&
    date.getUTCMinutes() === 59 &&
    date.getUTCSeconds() === 59 &&
    (date.getUTCMilliseconds() === 0 || date.getUTCMilliseconds() === 999)
  );
}

function isRiyadhEndOfDay(date: Date): boolean {
  // 23:59:59+03:00 === 20:59:59Z
  return (
    date.getUTCHours() === 20 &&
    date.getUTCMinutes() === 59 &&
    date.getUTCSeconds() === 59 &&
    (date.getUTCMilliseconds() === 0 || date.getUTCMilliseconds() === 999)
  );
}

/**
 * Normalizes assignment start/end bounds to Asia/Riyadh (`UTC+3`) calendar boundaries (`A44`).
 * - Date-only strings (`YYYY-MM-DD`) become `00:00:00+03:00` .. `23:59:59+03:00`.
 * - Legacy UTC date-picker values (`YYYY-MM-DDT00:00:00Z` / `YYYY-MM-DDT23:59:59Z`) are
 *   normalized to the exact same calendar day in `Asia/Riyadh` so 00:00–02:59 Riyadh
 *   never falls into the wrong day.
 * - Explicit intra-day timestamps preserve sub-day precision floored to whole seconds.
 */
export function normalizeAssignmentWindowToRiyadh(
  startsAtInput: Date | string,
  endsAtInput: Date | string,
): {
  startsAt: Date;
  endsAt: Date;
  startsOnRiyadh: string;
  endsOnRiyadh: string;
} {
  let startsAt: Date;
  let endsAt: Date;

  if (typeof startsAtInput === "string" && YMD_RE.test(startsAtInput.trim())) {
    startsAt = parseRiyadhCalendarDateStart(startsAtInput);
  } else {
    const parsed = startsAtInput instanceof Date ? startsAtInput : new Date(startsAtInput);
    if (!Number.isFinite(parsed.getTime())) {
      throw new AssignmentValidationError("تاريخ بداية التكليف غير صالح");
    }
    startsAt = parsed;
  }

  if (typeof endsAtInput === "string" && YMD_RE.test(endsAtInput.trim())) {
    endsAt = parseRiyadhCalendarDateEnd(endsAtInput);
  } else {
    const parsed = endsAtInput instanceof Date ? endsAtInput : new Date(endsAtInput);
    if (!Number.isFinite(parsed.getTime())) {
      throw new AssignmentValidationError("تاريخ نهاية التكليف غير صالح");
    }
    endsAt = parsed;
  }

  // Convert legacy UTC calendar-date inputs (e.g. HTML date picker `${ymd}T00:00:00Z`..`${ymd}T23:59:59Z`)
  // into Asia/Riyadh day boundaries independently so reassign (startsAt=now, endsAt=YYYY-MM-DD)
  // NEVER expires 21 hours early at 03:00 Riyadh (`A44`).
  const startWasUtcDateOnly =
    startsAtInput instanceof Date && isUtcMidnight(startsAt);
  const endWasUtcDateOnly =
    endsAtInput instanceof Date && (isUtcEndOfDay(endsAt) || isUtcMidnight(endsAt));

  startsAt = startWasUtcDateOnly
    ? parseRiyadhCalendarDateStart(startsAt.toISOString().slice(0, 10))
    : floorToWholeSecond(startsAt);
  endsAt = endWasUtcDateOnly
    ? parseRiyadhCalendarDateEnd(endsAt.toISOString().slice(0, 10))
    : floorToWholeSecond(endsAt);

  if (startsAt.getTime() > endsAt.getTime()) {
    throw new AssignmentValidationError("تاريخ نهاية التكليف يجب أن يكون بعد تاريخ البداية أو مساويًا له");
  }

  return {
    startsAt,
    endsAt,
    startsOnRiyadh: formatRiyadhCalendarDate(startsAt),
    endsOnRiyadh: formatRiyadhCalendarDate(endsAt),
  };
}

/**
 * Resolves effective inclusive millisecond bounds for a stored assignment in `Asia/Riyadh`.
 */
export function resolveAssignmentEffectiveBounds(
  row: Pick<WorkAssignment, "startsAt" | "endsAt">,
): {
  startMs: number;
  endInclusiveMs: number;
  startsOnRiyadh: string;
  endsOnRiyadh: string;
} {
  const startMs = isUtcMidnight(row.startsAt)
    ? parseRiyadhCalendarDateStart(row.startsAt.toISOString().slice(0, 10)).getTime()
    : row.startsAt.getTime();
  const endInclusiveMs =
    isUtcEndOfDay(row.endsAt) || isUtcMidnight(row.endsAt)
      ? parseRiyadhCalendarDateEnd(row.endsAt.toISOString().slice(0, 10)).getTime() + 999
      : isRiyadhEndOfDay(row.endsAt)
        ? Math.floor(row.endsAt.getTime() / 1000) * 1000 + 999
        : row.endsAt.getTime();

  return {
    startMs,
    endInclusiveMs,
    startsOnRiyadh: formatRiyadhCalendarDate(new Date(startMs)),
    endsOnRiyadh: formatRiyadhCalendarDate(new Date(endInclusiveMs)),
  };
}

/**
 * Resolves the canonical public origin from `APP_PUBLIC_ORIGIN` (`A13`, `X007`).
 * Strictly rejects unconfigured values and non-routable `.local` hostnames like `sers.local`.
 */
export function resolveCanonicalPublicOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.APP_PUBLIC_ORIGIN?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "sers.local" || hostname.endsWith(".local")) {
    return null;
  }
  const isProd = env.NODE_ENV === "production";
  const isLoopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback && !isProd)) {
    return null;
  }
  return parsed.origin;
}

export function buildCanonicalOutputUrl(
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const cleanToken = token.trim();
  if (!cleanToken) return null;
  const origin = resolveCanonicalPublicOrigin(env);
  if (!origin) return null;
  return `${origin}/output/${encodeURIComponent(cleanToken)}`;
}

export function isAssignmentArchivedMetadata(scopeJson: unknown): boolean {
  if (!scopeJson || typeof scopeJson !== "object" || Array.isArray(scopeJson)) return false;
  const archivedAt = (scopeJson as Record<string, unknown>).archivedAt;
  return typeof archivedAt === "string" && archivedAt.trim().length > 0;
}

export function effectiveAssignmentStatus(
  row: Pick<WorkAssignment, "status" | "endsAt"> & { startsAt?: Date; scopeJson?: unknown },
  now: Date = new Date(),
): WorkAssignment["status"] | "archived" {
  if (isAssignmentArchivedMetadata(row.scopeJson)) {
    return "archived";
  }
  if (row.status === "active") {
    let endInclusiveMs: number;
    if (row.startsAt) {
      endInclusiveMs = resolveAssignmentEffectiveBounds({
        startsAt: row.startsAt,
        endsAt: row.endsAt,
      }).endInclusiveMs;
    } else if (isRiyadhEndOfDay(row.endsAt)) {
      endInclusiveMs = Math.floor(row.endsAt.getTime() / 1000) * 1000 + 999;
    } else if (isUtcEndOfDay(row.endsAt)) {
      endInclusiveMs = parseRiyadhCalendarDateEnd(row.endsAt.toISOString().slice(0, 10)).getTime() + 999;
    } else {
      endInclusiveMs = row.endsAt.getTime();
    }
    if (now.getTime() > endInclusiveMs) {
      return "expired";
    }
  }
  return row.status;
}

export function isAssignmentWritableNow(
  row: Pick<WorkAssignment, "status" | "startsAt" | "endsAt"> & { scopeJson?: unknown },
  now: Date = new Date(),
): boolean {
  if (isAssignmentArchivedMetadata(row.scopeJson)) return false;
  if (row.status !== "active") return false;
  const ms = now.getTime();
  const { startMs, endInclusiveMs } = resolveAssignmentEffectiveBounds(row);
  return ms >= startMs && ms <= endInclusiveMs;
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
  if (!member || member.invitationAccepted === false) {
    throw new AssignmentAccessError("عضوية المدرسة غير نشطة لهذا التكليف");
  }
  if (!isExecutionCapableOrgRole(member.role)) {
    throw new AssignmentAccessError("دور المراجع فقط لا يتيح التنفيذ أو التعديل تحت التكليف المدرسي");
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
  const { startMs, endInclusiveMs } = resolveAssignmentEffectiveBounds(assignment);
  if (nowMs < startMs) {
    throw new AssignmentAccessError("لم يبدأ سريان التكليف المدرسي بعد بتوقيت الرياض");
  }
  if (nowMs > endInclusiveMs) {
    throw new AssignmentAccessError(
      "انتهت مدة التكليف المدرسي بتوقيت الرياض؛ الأعمال المعتمدة السابقة محفوظة ولا يمكن التعديل أو تثبيت نسخة جديدة",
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
    now?: Date;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const now = input.now ?? new Date();
    const row = await assertActiveAssignmentInTx(tx, userId, {
      assignmentId: input.assignmentId,
      organizationId: input.organizationId ?? null,
      now,
    });
    if (!row) {
      throw new AssignmentAccessError("التكليف المدرسي غير موجود");
    }
    if (input.rolePackId && row.rolePackId !== input.rolePackId) {
      throw new AssignmentAccessError("نطاق الدور في التكليف لا يطابق المطلوب");
    }
    const rolePack = getRolePack(row.rolePackId);
    const bounds = resolveAssignmentEffectiveBounds(row);
    return {
      ...row,
      decisionNumber: row.decisionRef,
      startsOnRiyadh: bounds.startsOnRiyadh,
      endsOnRiyadh: bounds.endsOnRiyadh,
      timezone: RIYADH_TIMEZONE,
      effectiveStatus: effectiveAssignmentStatus(row, now),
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

function assertExecutionCapableMember(
  member: { role: string; status: string; invitationAccepted?: boolean | null } | undefined,
  context: "create" | "reassign",
): void {
  const keepPriorSuffix =
    context === "reassign" ? "، ويبقى التكليف السابق قائمًا دون تغيير" : "";

  if (!member) {
    throw new AssignmentValidationError(
      `المكلّف يجب أن يكون عضوًا في نفس المدرسة${keepPriorSuffix}`,
    );
  }
  if (member.status === "invited" || member.invitationAccepted === false) {
    throw new AssignmentValidationError(
      `عضوية المكلّف معلّقة ولم تُقبل الدعوة بعد${keepPriorSuffix}`,
    );
  }
  if (member.status !== "active") {
    throw new AssignmentValidationError(
      `عضوية المكلّف غير نشطة أو موقوفة في المدرسة${keepPriorSuffix}`,
    );
  }
  if (!isExecutionCapableOrgRole(member.role)) {
    throw new AssignmentValidationError(
      `لا يمكن إسناد التكليف التنفيذي إلى مراجع فقط؛ يجب أن يملك المكلّف صلاحية تنفيذ (مالك أو مدير أو عضو نشط)${keepPriorSuffix}`,
    );
  }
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
    startsAt: Date | string;
    endsAt: Date | string;
    status?: "draft" | "active";
  },
) {
  if (!isValidRolePackId(input.rolePackId)) {
    throw new AssignmentValidationError("حزمة الدور المختارة غير معرفة في سجل الأدوار");
  }
  const { startsAt, endsAt, startsOnRiyadh, endsOnRiyadh } = normalizeAssignmentWindowToRiyadh(
    input.startsAt,
    input.endsAt,
  );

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
        ),
      )
      .limit(1)
      .for("update");
    assertExecutionCapableMember(assigneeMember, "create");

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
        startsOnRiyadh,
        endsOnRiyadh,
        timezone: RIYADH_TIMEZONE,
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
  if (!row) return undefined;
  const bounds = resolveAssignmentEffectiveBounds(row);
  return {
    ...row,
    decisionNumber: row.decisionRef,
    startsOnRiyadh: bounds.startsOnRiyadh,
    endsOnRiyadh: bounds.endsOnRiyadh,
    timezone: RIYADH_TIMEZONE,
    effectiveStatus: effectiveAssignmentStatus(row),
    rolePackTitleAr: getRolePack(row.rolePackId)?.titleAr ?? row.rolePackId,
  };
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
    const bounds = resolveAssignmentEffectiveBounds(row);
    return {
      ...row,
      decisionNumber: row.decisionRef,
      startsOnRiyadh: bounds.startsOnRiyadh,
      endsOnRiyadh: bounds.endsOnRiyadh,
      timezone: RIYADH_TIMEZONE,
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

    // Automatically stop active contextual reminders for the revoked assignment (A29).
    await cancelContextualRemindersForTarget({
      targetType: "work_assignment",
      targetId: String(row.id),
      userId: row.assigneeUserId,
      reason: "revoked",
      tx,
      now,
    });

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

/**
 * Archives a completed/closed/active school assignment (R7.3 Journey 6 / R73-NEW-01).
 * - Restricted to active school owner/admin (`lockOrgAdminInTx`).
 * - Preserves ALL linked approved/archived work items and immutable versions intact.
 * - Closes active write window, stops contextual reminders, and logs an immutable audit entry.
 */
export async function archiveWorkAssignmentForUser(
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

    if (isAssignmentArchivedMetadata(row.scopeJson)) {
      throw new AssignmentConflictError("تمت أرشفة هذا التكليف مسبقًا");
    }
    if (row.status === "draft") {
      throw new AssignmentConflictError("لا يمكن أرشفة تكليف مسودة لم يُفعّل بعد");
    }

    const now = new Date();
    const cleanReason = input.reason?.trim() || null;
    const nextScope = {
      ...(row.scopeJson && typeof row.scopeJson === "object" && !Array.isArray(row.scopeJson)
        ? row.scopeJson
        : {}),
      archivedAt: now.toISOString(),
      archivedByUserId: actorUserId,
      archiveReason: cleanReason,
    } as AssignmentScope & { archivedAt: string; archivedByUserId: number; archiveReason: string | null };

    await tx
      .update(workAssignments)
      .set({
        status: row.status === "active" ? "expired" : row.status,
        scopeJson: nextScope,
      })
      .where(eq(workAssignments.id, row.id));

    await cancelContextualRemindersForTarget({
      targetType: "work_assignment",
      targetId: String(row.id),
      userId: row.assigneeUserId,
      reason: "cancelled",
      tx,
      now,
    });

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.archived",
      resourceType: "work_assignment",
      resourceId: String(row.id),
      metadata: {
        organizationId: row.organizationId,
        assigneeUserId: row.assigneeUserId,
        previousStatus: row.status,
        reason: cleanReason,
        archivedAt: now.toISOString(),
      },
    });

    return row.id;
  });

  if (!updatedId) return undefined;
  const [row] = await db.select().from(workAssignments).where(eq(workAssignments.id, updatedId)).limit(1);
  if (!row) return undefined;
  const bounds = resolveAssignmentEffectiveBounds(row);
  return {
    ...row,
    startsOnRiyadh: bounds.startsOnRiyadh,
    endsOnRiyadh: bounds.endsOnRiyadh,
    timezone: RIYADH_TIMEZONE,
    effectiveStatus: effectiveAssignmentStatus(row),
    archivedAt: (row.scopeJson as Record<string, unknown> | null)?.archivedAt ?? null,
  };
}

export async function reassignWorkAssignmentForUser(
  actorUserId: number,
  input: {
    assignmentId: number;
    newAssigneeUserId: number;
    startsAt?: Date | string;
    endsAt?: Date | string;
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

    // A49: Verify target assignee holds an active, accepted, execution-capable role
    // (owner / admin / member — NEVER reviewer-only, pending, or suspended) BEFORE
    // mutating or closing the prior assignment.
    const [newMember] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, oldRow.organizationId),
          eq(memberships.userId, input.newAssigneeUserId),
        ),
      )
      .limit(1)
      .for("update");
    assertExecutionCapableMember(newMember, "reassign");

    const now = new Date();
    const rawStartsAt = input.startsAt ?? now;
    const rawEndsAt = input.endsAt ?? oldRow.endsAt;
    const { startsAt, endsAt, startsOnRiyadh, endsOnRiyadh } = normalizeAssignmentWindowToRiyadh(
      rawStartsAt,
      rawEndsAt,
    );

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
    if (!Number.isSafeInteger(newAssignmentId) || newAssignmentId < 1) {
      throw new AssignmentConflictError("تعذر إنشاء التكليف البديل؛ يبقى التكليف السابق قائمًا");
    }

    const updatedOld = await tx
      .update(workAssignments)
      .set({
        status: "reassigned",
        reassignedToAssignmentId: newAssignmentId,
        revokedAt: now,
        revokedByUserId: actorUserId,
      })
      .where(
        and(
          eq(workAssignments.id, oldRow.id),
          inArray(workAssignments.status, ["active", "draft"]),
        ),
      );
    if (getAffectedRows(updatedOld) !== 1) {
      throw new AssignmentConflictError("تغيّرت حالة التكليف أثناء إعادة الإسناد");
    }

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

    // Automatically stop active contextual reminders for the prior assignee (A29).
    await cancelContextualRemindersForTarget({
      targetType: "work_assignment",
      targetId: String(oldRow.id),
      userId: oldRow.assigneeUserId,
      reason: "reassigned",
      tx,
      now,
    });

    // Log each successful transfer exactly once (A49).
    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.reassigned",
      resourceType: "work_assignment",
      resourceId: String(oldRow.id),
      metadata: {
        organizationId: oldRow.organizationId,
        fromAssigneeUserId: oldRow.assigneeUserId,
        toAssigneeUserId: input.newAssigneeUserId,
        toAssigneeRole: newMember.role,
        newAssignmentId,
        startsOnRiyadh,
        endsOnRiyadh,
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
      ? {
          ...newRow,
          decisionNumber: newRow.decisionRef,
          ...(() => {
            const b = resolveAssignmentEffectiveBounds(newRow);
            return { startsOnRiyadh: b.startsOnRiyadh, endsOnRiyadh: b.endsOnRiyadh, timezone: RIYADH_TIMEZONE };
          })(),
          effectiveStatus: effectiveAssignmentStatus(newRow),
        }
      : undefined,
  };
}

export const reassignAssignmentForUser = reassignWorkAssignmentForUser;

/**
 * Exports a private draft assignment letter (`A13`, `A44`, `X007`).
 * IMPORTANT: Exporting a draft NEVER auto-approves the work item, NEVER inserts a
 * self-approval review row, NEVER creates a public output/disclosure, and NEVER
 * embeds a hardcoded `https://sers.local/output/...` URL.
 * Approval, signing, notifying, and publishing remain separate authorized actions.
 */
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
  const { startsOnRiyadh: startsDateStr, endsOnRiyadh: endsDateStr } =
    resolveAssignmentEffectiveBounds(assignment);
  const decisionRef = assignment.decisionRef ?? `ORD-${assignment.id}`;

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
    // A13: Keep exported assignment letter strictly as a private draft (never status="approved").
    const [insertedWork] = await tx.insert(workItems).values({
      creatorUserId: actorUserId,
      ownerType: "organization",
      ownerOrganizationId: assignment.organizationId,
      ownerUserId: null,
      type: "report",
      title: `مسودة خطاب تكليف مدرسي — ${rolePack?.titleAr ?? assignment.title} (${decisionRef})`,
      status: "draft",
      currentVersionNumber: 1,
      academicYearId: assignment.academicYearId ?? null,
      academicTermId: assignment.academicTermId ?? null,
      assignmentId: assignment.id,
      metadata: {
        moduleCode: "ORD-ASSIGN",
        assignmentId: assignment.id,
        exportKind: "private_draft",
        requiresSeparateApproval: true,
        published: false,
      },
    });
    letterWorkItemId = Number(insertedWork.insertId);

    const snapshot: ModuleRecordFrozenSnapshot = {
      schemaVersion: 1,
      kind: "module_record",
      moduleCode: "ORD-ASSIGN",
      moduleTitleAr: "مسودة خطاب تكليف مدرسي (بانتظار الاعتماد)",
      work: {
        id: letterWorkItemId,
        title: `مسودة قرار تكليف مدرسي رقم ${decisionRef}`,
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
          title: "مسودة قرار التكليف الإداري (غير معتمد بعد)",
          paragraphs: [
            `استنادًا إلى الصلاحيات المخولة لإدارة المدرسة، تُعرض مسودة تكليف المكلف/ة (${assignee?.name ?? "منسوب المدرسة"}) بمهام (${rolePack?.titleAr ?? assignment.title}) وفق رقم القرار (${decisionRef}).`,
            `يسري هذا التكليف اعتبارًا من تاريخ ${startsDateStr} وحتى تاريخ ${endsDateStr} (بتوقيت الرياض — Asia/Riyadh).`,
            "ملاحظة: هذه النسخة مسودة خاصة للتصدير والمراجعة، ولا تُعد اعتمادًا رسميًا أو نشرًا عامًا إلا بعد استكمال الاعتماد المخوّل والنشر الصريح.",
          ],
        },
      ],
      tables: [
        {
          title: "بيانات التكليف",
          headers: ["البند", "القيمة"],
          rows: [
            ["حالة الخطاب", "مسودة خاصة بانتظار الاعتماد"],
            ["رقم القرار", decisionRef],
            ["المكلف", assignee?.name ?? "—"],
            ["الدور الوظيفي", rolePack?.titleAr ?? assignment.rolePackId],
            ["بداية التكليف (الرياض)", startsDateStr],
            ["نهاية التكليف (الرياض)", endsDateStr],
            ["المدرسة", org?.name ?? "—"],
            ["مصدر القرار", issuer?.name ?? "—"],
          ],
        },
      ],
      capturedAt: new Date().toISOString(),
    };

    const [insertedVersion] = await tx.insert(workVersions).values({
      workItemId: letterWorkItemId,
      versionNumber: 1,
      snapshot,
      reason: `تصدير مسودة خطاب التكليف ${decisionRef}`,
      createdByUserId: actorUserId,
    });
    letterWorkVersionId = Number(insertedVersion.insertId);

    // A13: Do NOT insert a self-approval review row and do NOT insert a visibility="public" output.
    // Record only a private export receipt so disclosure stays strictly private.
    await tx.insert(outputs).values({
      createdByUserId: actorUserId,
      workVersionId: letterWorkVersionId,
      type: format === "docx" ? "docx" : "pdf",
      visibility: "private",
      token: null,
    });

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.letter_draft_exported",
      resourceType: "work_assignment",
      resourceId: String(assignment.id),
      metadata: {
        organizationId: assignment.organizationId,
        workItemId: letterWorkItemId,
        workVersionId: letterWorkVersionId,
        decisionRef,
        format,
        status: "draft",
        visibility: "private",
        selfApproved: false,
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
    workItemId: letterWorkItemId,
    workVersionId: letterWorkVersionId,
    status: "draft" as const,
    visibility: "private" as const,
    requiresApprovalBeforeSharing: true as const,
    startsOnRiyadh: startsDateStr,
    endsOnRiyadh: endsDateStr,
    outputToken: null as string | null,
    qrUrl: null as string | null,
    ...(pdfBase64 ? { pdfBase64 } : {}),
    ...(docxBase64 ? { docxBase64 } : {}),
  };
}

/**
 * Separate authorized approval for a frozen assignment-letter draft version (`A13`).
 * Strictly prohibits self-approval (BR01 / O008) and verifies active approval authority.
 */
export async function approveAssignmentLetterForUser(
  approverUserId: number,
  input: { workVersionId: number; decisionNote?: string },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [row] = await tx
      .select({ version: workVersions, work: workItems })
      .from(workVersions)
      .innerJoin(workItems, eq(workVersions.workItemId, workItems.id))
      .where(and(eq(workVersions.id, input.workVersionId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (!row || row.work.ownerType !== "organization" || !row.work.ownerOrganizationId) {
      throw new AssignmentAccessError("نسخة خطاب التكليف غير موجودة");
    }

    if (row.version.createdByUserId === approverUserId || row.work.creatorUserId === approverUserId) {
      throw new AssignmentAccessError("لا يجوز اعتماد خطاب التكليف ذاتيًا من نفس مُصدِر المسودة (BR01)");
    }

    const [org] = await tx
      .select({ status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, row.work.ownerOrganizationId))
      .limit(1)
      .for("update");
    if (!org || org.status !== "active") {
      throw new AssignmentAccessError("المدرسة غير نشطة");
    }

    const [member] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, row.work.ownerOrganizationId),
          eq(memberships.userId, approverUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1)
      .for("update");
    if (!member || !isApprovalCapableOrgRole(member.role)) {
      throw new AssignmentAccessError("اعتماد خطاب التكليف يتطلب مراجعًا أو مديرًا أو مالكًا مخوّلًا في المدرسة");
    }

    const decidedAt = new Date();
    const [insertedReview] = await tx.insert(reviews).values({
      workVersionId: row.version.id,
      requestedByUserId: row.version.createdByUserId,
      reviewerUserId: approverUserId,
      status: "approved",
      decisionNote: input.decisionNote?.trim() || null,
      decidedAt,
    });
    const reviewId = Number(insertedReview.insertId);

    await tx
      .update(workItems)
      .set({ status: "approved" })
      .where(eq(workItems.id, row.work.id));

    await tx.insert(auditLogs).values({
      actorUserId: approverUserId,
      action: "assignment.letter_approved",
      resourceType: "work_version",
      resourceId: String(row.version.id),
      metadata: {
        organizationId: row.work.ownerOrganizationId,
        workItemId: row.work.id,
        reviewId,
        requestedByUserId: row.version.createdByUserId,
      },
    });

    return {
      reviewId,
      workItemId: row.work.id,
      workVersionId: row.version.id,
      status: "approved" as const,
      approvedByUserId: approverUserId,
      decidedAt,
    };
  });
}

const PREHASHED_OUTPUT_PASSWORD_RE = /^(?:scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{64}|[a-f0-9]{64})$/i;

export function resolveProtectedAssignmentPasswordHash(input: {
  visibility: "protected" | "public";
  password?: string;
  passwordHash?: string;
}): string | null {
  if (input.visibility !== "protected") return null;
  const rawCandidate = (input.password ?? input.passwordHash ?? "").trim();
  if (!rawCandidate) {
    throw new AssignmentValidationError("المشاركة المحمية تتطلب رمز حماية صالحًا (6 أحرف على الأقل)");
  }
  if (!input.password && PREHASHED_OUTPUT_PASSWORD_RE.test(rawCandidate)) {
    return rawCandidate;
  }
  if (rawCandidate.length < 6 || rawCandidate.length > 128) {
    throw new AssignmentValidationError("رمز الحماية يجب أن يتكون من 6 إلى 128 حرفًا");
  }
  return hashProtectedOutputPassword(rawCandidate);
}

/**
 * Separate authorized publication/sharing for an already independently approved
 * assignment letter (`A13`, `X007`). Uses canonical `APP_PUBLIC_ORIGIN` (never `sers.local`).
 */
export async function publishAssignmentLetterShareForUser(
  actorUserId: number,
  input: {
    workVersionId: number;
    visibility: "protected" | "public";
    password?: string;
    passwordHash?: string;
    expiresAt?: Date;
  },
  env: NodeJS.ProcessEnv = process.env,
) {
  const resolvedPasswordHash = resolveProtectedAssignmentPasswordHash(input);
  const canonicalOrigin = resolveCanonicalPublicOrigin(env);
  if (!canonicalOrigin) {
    throw new AssignmentValidationError(
      "يجب ضبط النطاق العام المعتمد APP_PUBLIC_ORIGIN قبل إنشاء رابط أو رمز QR للمشاركة",
    );
  }
  if (input.expiresAt && (!Number.isFinite(input.expiresAt.getTime()) || input.expiresAt.getTime() <= Date.now())) {
    throw new AssignmentValidationError("تاريخ انتهاء المشاركة يجب أن يكون في المستقبل");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [row] = await tx
      .select({ version: workVersions, work: workItems })
      .from(workVersions)
      .innerJoin(workItems, eq(workVersions.workItemId, workItems.id))
      .where(and(eq(workVersions.id, input.workVersionId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (!row || row.work.ownerType !== "organization" || !row.work.ownerOrganizationId) {
      throw new AssignmentAccessError("نسخة خطاب التكليف غير موجودة");
    }

    await lockOrgAdminInTx(tx, actorUserId, row.work.ownerOrganizationId);

    const [approvedReview] = await tx
      .select()
      .from(reviews)
      .where(and(eq(reviews.workVersionId, row.version.id), eq(reviews.status, "approved")))
      .limit(1)
      .for("update");
    if (!approvedReview || approvedReview.reviewerUserId === row.version.createdByUserId) {
      throw new AssignmentAccessError("لا يمكن مشاركة خطاب التكليف قبل اعتماده من مراجع مستقل مخوّل");
    }

    const token = randomBytes(24).toString("base64url");
    const shareUrl = `${canonicalOrigin}/output/${encodeURIComponent(token)}`;

    const [inserted] = await tx.insert(outputs).values({
      createdByUserId: actorUserId,
      workVersionId: row.version.id,
      type: "qr",
      visibility: input.visibility,
      token,
      passwordHash: resolvedPasswordHash,
      expiresAt: input.expiresAt ?? null,
    });
    const outputId = Number(inserted.insertId);

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.letter_share_published",
      resourceType: "output",
      resourceId: String(outputId),
      metadata: {
        organizationId: row.work.ownerOrganizationId,
        workVersionId: row.version.id,
        visibility: input.visibility,
        expiresAt: input.expiresAt?.toISOString() ?? null,
      },
    });

    return {
      outputId,
      workVersionId: row.version.id,
      visibility: input.visibility,
      token,
      shareUrl,
      expiresAt: input.expiresAt ?? null,
    };
  });
}

/**
 * Revokes a published assignment-letter share output (`A13`).
 */
export async function revokeAssignmentLetterShareForUser(
  actorUserId: number,
  input: { outputId: number },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [row] = await tx
      .select({ output: outputs, version: workVersions, work: workItems })
      .from(outputs)
      .innerJoin(workVersions, eq(outputs.workVersionId, workVersions.id))
      .innerJoin(workItems, eq(workVersions.workItemId, workItems.id))
      .where(eq(outputs.id, input.outputId))
      .limit(1)
      .for("update");
    if (!row || row.work.ownerType !== "organization" || !row.work.ownerOrganizationId) {
      throw new AssignmentAccessError("مخرج خطاب التكليف غير موجود");
    }

    await lockOrgAdminInTx(tx, actorUserId, row.work.ownerOrganizationId);

    const revokedAt = new Date();
    await tx
      .update(outputs)
      .set({ revokedAt })
      .where(and(eq(outputs.id, row.output.id), isNull(outputs.revokedAt)));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "assignment.letter_share_revoked",
      resourceType: "output",
      resourceId: String(row.output.id),
      metadata: {
        organizationId: row.work.ownerOrganizationId,
        workVersionId: row.version.id,
      },
    });

    return {
      outputId: row.output.id,
      revoked: true as const,
      revokedAt,
    };
  });
}

import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import { schoolExecutiveHubStates } from "../drizzle/school-modules";
import { getDb } from "./db";

export const SCHOOL_HUB_LIMITS = {
  maxCirculars: 200,
  maxReceiptsPerCircular: 200,
  maxCommittees: 24,
  maxMembersPerCommittee: 50,
  maxPermissions: 300,
} as const;

export const SCHOOL_HUB_WRITE_ROLES = ["owner", "admin"] as const;

export function canWriteSchoolHubRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

export const schoolHubHeaderSchema = z.object({
  educationDepartment: z.string().max(160),
  schoolName: z.string().max(160),
  principalName: z.string().max(160),
  academicTerm: z.string().max(120),
  hijriDate: z.string().max(64),
});

export const circularStaffReceiptSchema = z.object({
  id: z.string().min(1).max(64),
  staffName: z.string().min(1).max(160),
  role: z.string().max(120),
  acknowledged: z.boolean(),
  acknowledgedAt: z.string().max(64).optional(),
});

export const internalCircularSchema = z.object({
  id: z.string().min(1).max(64),
  number: z.string().max(64),
  date: z.string().max(64),
  title: z.string().min(1).max(240),
  targetAudience: z.string().max(240),
  body: z.string().max(8000),
  receipts: z.array(circularStaffReceiptSchema).max(SCHOOL_HUB_LIMITS.maxReceiptsPerCircular),
});

export const schoolCommitteeRecordSchema = z.object({
  id: z.string().min(1).max(64),
  code: z.string().min(1).max(32),
  name: z.string().min(1).max(160),
  regulatoryRef: z.string().max(240),
  chairRole: z.string().max(120),
  defaultMembers: z.array(z.string().max(160)).max(30),
  mandate: z.string().max(1500),
  recommendedMeetingsPerTerm: z.number().int().min(0).max(50),
  chairName: z.string().max(160),
  members: z.array(z.string().max(160)).max(SCHOOL_HUB_LIMITS.maxMembersPerCommittee),
  meetingsCount: z.number().int().min(0).max(500),
  lastMeetingDate: z.string().max(64),
  active: z.boolean(),
});

export const staffPermissionRecordSchema = z.object({
  id: z.string().min(1).max(64),
  staffName: z.string().min(1).max(160),
  specialty: z.string().max(120),
  date: z.string().max(64),
  exitTime: z.string().max(48),
  returnTime: z.string().max(48),
  reason: z.string().max(500),
  substituteTeacher: z.string().max(160),
  waitingPeriod: z.string().max(160),
  status: z.enum(["معتمد", "قيد المراجعة"]),
});

export const schoolHubStateSchema = z.object({
  header: schoolHubHeaderSchema.optional(),
  circulars: z.array(internalCircularSchema).max(SCHOOL_HUB_LIMITS.maxCirculars),
  committees: z.array(schoolCommitteeRecordSchema).max(SCHOOL_HUB_LIMITS.maxCommittees),
  permissions: z.array(staffPermissionRecordSchema).max(SCHOOL_HUB_LIMITS.maxPermissions),
});

export type SchoolHubState = z.infer<typeof schoolHubStateSchema>;

export type SchoolHubActorRole = "owner" | "admin" | "reviewer" | "member" | "personal";

export interface SchoolHubScope {
  scopeKey: string;
  organizationId: number | null;
  scopeLabel: string;
  role: SchoolHubActorRole;
  canWrite: boolean;
}

export class SchoolHubAccessError extends Error {
  constructor(message = "لا تملك صلاحية الوصول إلى مساحة هذه المدرسة") {
    super(message);
    this.name = "SchoolHubAccessError";
  }
}

export class SchoolHubScopeRequiredError extends Error {
  readonly availableOrganizationIds: number[];

  constructor(
    message = "لديك عضوية نشطة في أكثر من مدرسة؛ يجب تحديد المدرسة المطلوبة صراحةً قبل العرض أو الحفظ",
    availableOrganizationIds: number[] = [],
  ) {
    super(message);
    this.name = "SchoolHubScopeRequiredError";
    this.availableOrganizationIds = availableOrganizationIds;
  }
}

export class SchoolHubConflictError extends Error {
  readonly currentVersion: number;
  readonly expectedVersion: number;
  readonly updatedAt: string | null;
  readonly updatedByUserId: number | null;

  constructor(
    message: string,
    details: {
      currentVersion: number;
      expectedVersion: number;
      updatedAt: string | null;
      updatedByUserId: number | null;
    },
  ) {
    super(message);
    this.name = "SchoolHubConflictError";
    this.currentVersion = details.currentVersion;
    this.expectedVersion = details.expectedVersion;
    this.updatedAt = details.updatedAt;
    this.updatedByUserId = details.updatedByUserId;
  }
}

export class SchoolHubUnavailableError extends Error {
  constructor(message = "قاعدة البيانات غير متاحة حاليًا لحفظ بيانات مركز المدرسة") {
    super(message);
    this.name = "SchoolHubUnavailableError";
  }
}

function toIsoTimestamp(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function getAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; errno?: unknown; cause?: { code?: unknown; errno?: unknown } };
  const code = err.code ?? err.cause?.code;
  const errno = err.errno ?? err.cause?.errno;
  return code === "ER_DUP_ENTRY" || errno === 1062;
}

async function resolveScopeWithHandle(
  dbHandle: any,
  userId: number,
  requestedOrgId?: number,
  mode: "read" | "write" = "read",
  lockRow = false,
): Promise<SchoolHubScope> {
  if (requestedOrgId !== undefined) {
    const query = dbHandle
      .select({
        organizationId: organizations.id,
        role: memberships.role,
      })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.organizationId, requestedOrgId),
          eq(memberships.userId, userId),
          eq(memberships.status, "active"),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);

    const rows = lockRow && typeof query.for === "function" ? await query.for("update") : await query;
    const member = rows[0] as { organizationId: number; role?: string } | undefined;

    if (!member) {
      throw new SchoolHubAccessError("لا تملك صلاحية الوصول إلى سحابة هذه المدرسة أو أن عضويتك غير نشطة");
    }

    const role = member.role as SchoolHubActorRole | undefined;
    const canWrite = canWriteSchoolHubRole(role);
    if (mode === "write" && !canWrite) {
      throw new SchoolHubAccessError(
        "حفظ بيانات مركز إدارة المدرسة التنفيذي متاح لمالك المدرسة أو مديرها فقط",
      );
    }

    return {
      scopeKey: `org:${member.organizationId}`,
      organizationId: member.organizationId,
      scopeLabel: "سحابة المدرسة المشتركة",
      role: (role ?? "member") as SchoolHubActorRole,
      canWrite,
    };
  }

  // A14: Fetch active memberships across all active schools — NEVER silently pick orgs[0]
  // when the user belongs to multiple schools.
  const activeOrgsQuery = dbHandle
    .select({
      organizationId: organizations.id,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
      ),
    )
    .orderBy(asc(organizations.name), asc(organizations.id))
    .limit(20);

  const activeOrgs = (
    lockRow && typeof activeOrgsQuery.for === "function"
      ? await activeOrgsQuery.for("update")
      : await activeOrgsQuery
  ) as Array<{ organizationId: number; role?: string }>;

  if (activeOrgs.length > 1) {
    throw new SchoolHubScopeRequiredError(
      "لديك عضوية نشطة في أكثر من مدرسة؛ يرجى اختيار المدرسة المطلوبة صراحةً قبل العرض أو الحفظ",
      activeOrgs.map(o => o.organizationId),
    );
  }

  if (activeOrgs.length === 1) {
    const primaryOrg = activeOrgs[0]!;
    const role = primaryOrg.role as SchoolHubActorRole | undefined;
    const canWrite = canWriteSchoolHubRole(role);
    if (mode === "write" && !canWrite) {
      throw new SchoolHubAccessError(
        "حفظ بيانات مركز إدارة المدرسة التنفيذي متاح لمالك المدرسة أو مديرها فقط",
      );
    }
    return {
      scopeKey: `org:${primaryOrg.organizationId}`,
      organizationId: primaryOrg.organizationId,
      scopeLabel: "سحابة المدرسة المشتركة",
      role: (role ?? "member") as SchoolHubActorRole,
      canWrite,
    };
  }

  return {
    scopeKey: `user:${userId}`,
    organizationId: null,
    scopeLabel: "سحابة حسابك الشخصية",
    role: "personal",
    canWrite: true,
  };
}

export async function resolveSchoolHubScope(
  userId: number,
  requestedOrgId?: number,
  options?: { mode?: "read" | "write" },
): Promise<SchoolHubScope> {
  const db = await getDb();
  if (!db) {
    throw new SchoolHubUnavailableError();
  }
  return resolveScopeWithHandle(db, userId, requestedOrgId, options?.mode ?? "read", false);
}

export async function getSchoolHubStateForUser(
  userId: number,
  requestedOrgId?: number,
) {
  const db = await getDb();
  if (!db) {
    throw new SchoolHubUnavailableError();
  }
  const scope = await resolveSchoolHubScope(userId, requestedOrgId, { mode: "read" });

  const [row] = await db
    .select()
    .from(schoolExecutiveHubStates)
    .where(eq(schoolExecutiveHubStates.scopeKey, scope.scopeKey))
    .limit(1);

  if (!row) {
    return {
      state: null as SchoolHubState | null,
      version: 0,
      updatedAt: null as string | null,
      updatedByUserId: null as number | null,
      scopeKey: scope.scopeKey,
      organizationId: scope.organizationId,
      scopeLabel: scope.scopeLabel,
      role: scope.role,
      canWrite: scope.canWrite,
    };
  }

  const parsed = schoolHubStateSchema.safeParse(row.stateJson);
  return {
    state: parsed.success ? parsed.data : null,
    version: row.version,
    updatedAt: toIsoTimestamp(row.updatedAt),
    updatedByUserId: row.updatedByUserId,
    scopeKey: scope.scopeKey,
    organizationId: scope.organizationId,
    scopeLabel: scope.scopeLabel,
    role: scope.role,
    canWrite: scope.canWrite,
  };
}

/**
 * Saves School Executive Hub state with:
 * - Explicit multi-school scoping (`A14`)
 * - Strict write role authorization (`owner` | `admin` for org scope, fixing `X003`)
 * - Optimistic concurrency (`expectedVersion` CAS inside a locked transaction, `A14`)
 */
export async function saveSchoolHubStateForUser(
  userId: number,
  payload: SchoolHubState,
  requestedOrgId?: number,
  expectedVersion?: number,
) {
  const validated = schoolHubStateSchema.parse(payload);
  if (expectedVersion !== undefined && (!Number.isInteger(expectedVersion) || expectedVersion < 0)) {
    throw new SchoolHubConflictError("رقم الإصدار المتوقع للحفظ غير صالح", {
      currentVersion: 0,
      expectedVersion: -1,
      updatedAt: null,
      updatedByUserId: null,
    });
  }

  const db = await getDb();
  if (!db) {
    throw new SchoolHubUnavailableError();
  }

  const runSave = async (tx: any) => {
    const scope = await resolveScopeWithHandle(tx, userId, requestedOrgId, "write", true);

    const existingQuery = tx
      .select()
      .from(schoolExecutiveHubStates)
      .where(eq(schoolExecutiveHubStates.scopeKey, scope.scopeKey))
      .limit(1);
    const existingRows =
      typeof existingQuery.for === "function" ? await existingQuery.for("update") : await existingQuery;
    const existing = existingRows[0] as
      | {
          version: number;
          updatedAt: Date | string | null;
          updatedByUserId: number | null;
        }
      | undefined;

    if (!existing) {
      if (expectedVersion !== undefined && expectedVersion !== 0) {
        throw new SchoolHubConflictError(
          `تغيّرت حالة مركز المدرسة على الخادم (الإصدار الحالي 0 بدلًا من ${expectedVersion}). أعد التحميل قبل الحفظ.`,
          {
            currentVersion: 0,
            expectedVersion,
            updatedAt: null,
            updatedByUserId: null,
          },
        );
      }

      try {
        await tx.insert(schoolExecutiveHubStates).values({
          scopeKey: scope.scopeKey,
          organizationId: scope.organizationId,
          updatedByUserId: userId,
          stateJson: validated as unknown as Record<string, unknown>,
          version: 1,
        });
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          const [raced] = await tx
            .select({
              version: schoolExecutiveHubStates.version,
              updatedAt: schoolExecutiveHubStates.updatedAt,
              updatedByUserId: schoolExecutiveHubStates.updatedByUserId,
            })
            .from(schoolExecutiveHubStates)
            .where(eq(schoolExecutiveHubStates.scopeKey, scope.scopeKey))
            .limit(1);
          const currentVersion = raced?.version ?? 1;
          throw new SchoolHubConflictError(
            `تم حفظ نسخة أخرى لمركز المدرسة في الوقت نفسه (الإصدار الحالي ${currentVersion}). أعد التحميل قبل إعادة الحفظ.`,
            {
              currentVersion,
              expectedVersion: expectedVersion ?? 0,
              updatedAt: toIsoTimestamp(raced?.updatedAt),
              updatedByUserId: raced?.updatedByUserId ?? null,
            },
          );
        }
        throw error;
      }

      const [saved] = await tx
        .select({
          version: schoolExecutiveHubStates.version,
          updatedAt: schoolExecutiveHubStates.updatedAt,
        })
        .from(schoolExecutiveHubStates)
        .where(eq(schoolExecutiveHubStates.scopeKey, scope.scopeKey))
        .limit(1);

      return {
        savedAt: toIsoTimestamp(saved?.updatedAt) ?? new Date().toISOString(),
        version: saved?.version ?? 1,
        scopeKey: scope.scopeKey,
        organizationId: scope.organizationId,
        scopeLabel: scope.scopeLabel,
        role: scope.role,
        canWrite: scope.canWrite,
      };
    }

    // Existing row: strictly require matching expectedVersion (CAS) so concurrent editors
    // can never silently overwrite each other's snapshot.
    if (expectedVersion === undefined || expectedVersion !== existing.version) {
      throw new SchoolHubConflictError(
        `تغيّرت بيانات مركز المدرسة من مستخدم آخر (الإصدار الحالي ${existing.version} بدلًا من ${expectedVersion ?? "غير محدد"}). أعد التحميل لمراجعة أحدث نسخة قبل الحفظ.`,
        {
          currentVersion: existing.version,
          expectedVersion: expectedVersion ?? -1,
          updatedAt: toIsoTimestamp(existing.updatedAt),
          updatedByUserId: existing.updatedByUserId,
        },
      );
    }

    const updateRes = await tx
      .update(schoolExecutiveHubStates)
      .set({
        organizationId: scope.organizationId,
        updatedByUserId: userId,
        stateJson: validated as unknown as Record<string, unknown>,
        version: sql`${schoolExecutiveHubStates.version} + 1`,
      })
      .where(
        and(
          eq(schoolExecutiveHubStates.scopeKey, scope.scopeKey),
          eq(schoolExecutiveHubStates.version, expectedVersion),
        ),
      );

    if (getAffectedRows(updateRes) !== 1) {
      const [latest] = await tx
        .select({
          version: schoolExecutiveHubStates.version,
          updatedAt: schoolExecutiveHubStates.updatedAt,
          updatedByUserId: schoolExecutiveHubStates.updatedByUserId,
        })
        .from(schoolExecutiveHubStates)
        .where(eq(schoolExecutiveHubStates.scopeKey, scope.scopeKey))
        .limit(1);
      const currentVersion = latest?.version ?? existing.version;
      throw new SchoolHubConflictError(
        `تعارض في حفظ بيانات مركز المدرسة (الإصدار الحالي ${currentVersion}). أعد التحميل قبل الحفظ.`,
        {
          currentVersion,
          expectedVersion,
          updatedAt: toIsoTimestamp(latest?.updatedAt),
          updatedByUserId: latest?.updatedByUserId ?? null,
        },
      );
    }

    const [saved] = await tx
      .select({
        version: schoolExecutiveHubStates.version,
        updatedAt: schoolExecutiveHubStates.updatedAt,
      })
      .from(schoolExecutiveHubStates)
      .where(eq(schoolExecutiveHubStates.scopeKey, scope.scopeKey))
      .limit(1);

    return {
      savedAt: toIsoTimestamp(saved?.updatedAt) ?? new Date().toISOString(),
      version: saved?.version ?? existing.version + 1,
      scopeKey: scope.scopeKey,
      organizationId: scope.organizationId,
      scopeLabel: scope.scopeLabel,
      role: scope.role,
      canWrite: scope.canWrite,
    };
  };

  if (typeof (db as { transaction?: unknown }).transaction === "function") {
    return db.transaction(async tx => runSave(tx));
  }
  return runSave(db);
}

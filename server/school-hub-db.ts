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

export interface SchoolHubScope {
  scopeKey: string;
  organizationId: number | null;
  scopeLabel: string;
}

export class SchoolHubAccessError extends Error {
  constructor(message = "لا تملك صلاحية الوصول إلى مساحة هذه المدرسة") {
    super(message);
    this.name = "SchoolHubAccessError";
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

export async function resolveSchoolHubScope(
  userId: number,
  requestedOrgId?: number,
): Promise<SchoolHubScope> {
  const db = await getDb();
  if (!db) {
    throw new SchoolHubUnavailableError();
  }

  if (requestedOrgId !== undefined) {
    const [member] = await db
      .select({ organizationId: organizations.id })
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

    if (!member) {
      throw new SchoolHubAccessError("لا تملك صلاحية الوصول إلى سحابة هذه المدرسة");
    }

    return {
      scopeKey: `org:${member.organizationId}`,
      organizationId: member.organizationId,
      scopeLabel: "سحابة المدرسة المشتركة",
    };
  }

  const [primaryOrg] = await db
    .select({ organizationId: organizations.id })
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
    .limit(1);

  if (primaryOrg) {
    return {
      scopeKey: `org:${primaryOrg.organizationId}`,
      organizationId: primaryOrg.organizationId,
      scopeLabel: "سحابة المدرسة المشتركة",
    };
  }

  return {
    scopeKey: `user:${userId}`,
    organizationId: null,
    scopeLabel: "سحابة حسابك الشخصية",
  };
}

export async function getSchoolHubStateForUser(
  userId: number,
  requestedOrgId?: number,
) {
  const db = await getDb();
  if (!db) {
    throw new SchoolHubUnavailableError();
  }
  const scope = await resolveSchoolHubScope(userId, requestedOrgId);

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
  };
}

export async function saveSchoolHubStateForUser(
  userId: number,
  payload: SchoolHubState,
  requestedOrgId?: number,
) {
  const validated = schoolHubStateSchema.parse(payload);
  const db = await getDb();
  if (!db) {
    throw new SchoolHubUnavailableError();
  }

  const scope = await resolveSchoolHubScope(userId, requestedOrgId);

  await db
    .insert(schoolExecutiveHubStates)
    .values({
      scopeKey: scope.scopeKey,
      organizationId: scope.organizationId,
      updatedByUserId: userId,
      stateJson: validated as unknown as Record<string, unknown>,
      version: 1,
    })
    .onDuplicateKeyUpdate({
      set: {
        organizationId: scope.organizationId,
        updatedByUserId: userId,
        stateJson: validated as unknown as Record<string, unknown>,
        version: sql`${schoolExecutiveHubStates.version} + 1`,
      },
    });

  const [saved] = await db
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
  };
}

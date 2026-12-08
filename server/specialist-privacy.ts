import { and, eq } from "drizzle-orm";
import { memberships, organizations } from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import { workAssignments } from "../drizzle/school-modules";
import { getDb } from "./db";
import { SchoolModuleAccessError } from "./school-modules-db";

export type SpecialistMinorModuleCode =
  | "BEH-CASE"
  | "HEALTH-NOTICE"
  | "OBS-CHILD"
  | "SPED-IEP";

export const SPECIALIST_MINOR_MODULE_CODES = new Set<string>([
  "BEH-CASE",
  "HEALTH-NOTICE",
  "OBS-CHILD",
  "SPED-IEP",
]);

export const SPECIALIST_MODULE_ROLE_PACKS: Readonly<
  Record<SpecialistMinorModuleCode, readonly string[]>
> = {
  "BEH-CASE": ["counselor-student", "counselor-health", "deputy-student"],
  "HEALTH-NOTICE": ["counselor-health", "counselor-student", "deputy-student"],
  "OBS-CHILD": ["kindergarten-teacher", "special-ed-teacher"],
  "SPED-IEP": ["special-ed-teacher"],
};

export const SYNTHETIC_SPECIALIST_OPEN_ID_PACKS: Readonly<
  Record<string, readonly string[]>
> = {
  "sahl-open-u-csl": ["counselor-student"],
  "sahl-open-u-hlt": ["counselor-health"],
  "sahl-open-u-dep-st": ["deputy-student"],
  "sahl-open-u-kg": ["kindergarten-teacher"],
  "sahl-open-u-sped": ["special-ed-teacher"],
};

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

export function isConfidentialMinorWork(
  work: { metadata?: Record<string, unknown> | null } | null | undefined,
): boolean {
  if (!work?.metadata || typeof work.metadata !== "object") return false;
  if (work.metadata.confidentialMinor === true) return true;
  if (work.metadata.pdplRestricted === true) return true;
  const mod = String(work.metadata.module ?? work.metadata.moduleCode ?? "");
  return SPECIALIST_MINOR_MODULE_CODES.has(mod);
}

export type MinorPrivacyContext = {
  userId?: number;
  user?: { id: number };
  db?: DbLike;
};

export type MinorPrivacyTarget = {
  organizationId: number;
  moduleCode?: string | null;
  creatorUserId?: number | null;
  assignedSpecialistUserId?: number | null;
  accessUserIds?: readonly number[] | null;
  accessUserIdsJson?: readonly number[] | null;
};

function resolveAllowedPacksForModule(moduleCode?: string | null): readonly string[] {
  if (moduleCode && SPECIALIST_MINOR_MODULE_CODES.has(moduleCode)) {
    return SPECIALIST_MODULE_ROLE_PACKS[moduleCode as SpecialistMinorModuleCode];
  }
  return Array.from(
    new Set(Object.values(SPECIALIST_MODULE_ROLE_PACKS).flat()),
  );
}

export async function assertMinorPrivacyScope(
  ctx: MinorPrivacyContext,
  recordOrTarget: MinorPrivacyTarget,
) {
  const actorUserId = ctx.userId ?? ctx.user?.id;
  if (!actorUserId || !Number.isInteger(actorUserId) || actorUserId <= 0) {
    throw new SchoolModuleAccessError(
      "PDPL: يتطلب الوصول إلى السجلات السرية للقاصرين هوية مستخدم موثقة",
    );
  }

  const db = ctx.db ?? (await getDb());
  if (!db) {
    throw new Error("Database not available");
  }

  const [org] = await db
    .select({ id: organizations.id, status: organizations.status })
    .from(organizations)
    .where(eq(organizations.id, recordOrTarget.organizationId))
    .limit(1);
  if (!org || org.status !== "active") {
    throw new SchoolModuleAccessError("PDPL: المدرسة غير موجودة أو غير نشطة");
  }

  const [membership] = await db
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, recordOrTarget.organizationId),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);
  if (!membership) {
    throw new SchoolModuleAccessError(
      "PDPL: لا تملك عضوية نشطة في هذه المدرسة للوصول إلى سجل القاصر",
    );
  }

  const explicitAccessIds = new Set<number>([
    ...(recordOrTarget.accessUserIds ?? []),
    ...(recordOrTarget.accessUserIdsJson ?? []),
  ]);

  if (
    recordOrTarget.creatorUserId === actorUserId ||
    recordOrTarget.assignedSpecialistUserId === actorUserId ||
    explicitAccessIds.has(actorUserId)
  ) {
    return { organizationId: org.id, membership, authorizedBy: "explicit_record_scope" as const };
  }

  const allowedPacks = resolveAllowedPacksForModule(recordOrTarget.moduleCode);
  const nowMs = Date.now();

  const allAssignmentsInOrg = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, recordOrTarget.organizationId),
        eq(workAssignments.assigneeUserId, actorUserId),
      ),
    );

  const activeAssignments = allAssignmentsInOrg.filter(
    a => a.status === "active" && a.startsAt.getTime() <= nowMs && a.endsAt.getTime() >= nowMs,
  );

  if (activeAssignments.length > 0) {
    const matchedAssignment = activeAssignments.find(a => {
      if (!allowedPacks.includes(a.rolePackId)) return false;
      const scope = a.scopeJson as Record<string, unknown> | null | undefined;
      const scopedModules = Array.isArray(scope?.moduleCodes)
        ? (scope.moduleCodes as unknown[]).filter(
            (m): m is string => typeof m === "string",
          )
        : null;
      if (
        scopedModules &&
        scopedModules.length > 0 &&
        recordOrTarget.moduleCode &&
        SPECIALIST_MINOR_MODULE_CODES.has(recordOrTarget.moduleCode)
      ) {
        return scopedModules.includes(recordOrTarget.moduleCode);
      }
      return true;
    });

    if (!matchedAssignment) {
      throw new SchoolModuleAccessError(
        "PDPL: نطاق التكليف المدرسي لا يخولك الاطلاع على هذا السجل السري للقاصر",
      );
    }

    return {
      organizationId: org.id,
      membership,
      assignment: matchedAssignment,
      authorizedBy: "work_assignment" as const,
    };
  }

  // Only outside production AND when the user has ZERO work_assignments rows in this org
  // (never after an assignment was revoked, reassigned, or expired): allow recognized synthetic personas.
  if (process.env.NODE_ENV !== "production" && allAssignmentsInOrg.length === 0) {
    const [userRow] = await db
      .select({ id: users.id, openId: users.openId })
      .from(users)
      .where(eq(users.id, actorUserId))
      .limit(1);

    const syntheticPacks = userRow?.openId
      ? (SYNTHETIC_SPECIALIST_OPEN_ID_PACKS[userRow.openId] ?? [])
      : [];

    if (syntheticPacks.some(packId => allowedPacks.includes(packId))) {
      return {
        organizationId: org.id,
        membership,
        authorizedBy: "synthetic_persona" as const,
      };
    }
  }

  throw new SchoolModuleAccessError(
    "PDPL: الاطلاع على السجلات السرية للقاصرين محصور بالمختصين المكلفين فقط",
  );
}

export async function canAccessConfidentialMinorWork(
  dbOrTx: DbLike,
  userId: number,
  work: {
    ownerType: "personal" | "organization";
    ownerUserId?: number | null;
    ownerOrganizationId?: number | null;
    creatorUserId?: number | null;
    metadata?: Record<string, unknown> | null;
  },
): Promise<boolean> {
  if (!isConfidentialMinorWork(work)) return true;
  if (work.ownerType === "personal") {
    return work.ownerUserId === userId;
  }
  if (!work.ownerOrganizationId) return false;

  const rawMod = String(
    work.metadata?.module ?? work.metadata?.moduleCode ?? "",
  );
  const moduleCode = SPECIALIST_MINOR_MODULE_CODES.has(rawMod)
    ? rawMod
    : null;
  const accessUserIds = Array.isArray(work.metadata?.accessUserIds)
    ? (work.metadata.accessUserIds as unknown[]).filter(
        (id): id is number => typeof id === "number" && Number.isInteger(id),
      )
    : undefined;
  const assignedSpecialistUserId =
    typeof work.metadata?.assignedSpecialistUserId === "number"
      ? work.metadata.assignedSpecialistUserId
      : undefined;

  try {
    await assertMinorPrivacyScope(
      { userId, db: dbOrTx },
      {
        organizationId: work.ownerOrganizationId,
        moduleCode,
        creatorUserId: work.creatorUserId ?? null,
        assignedSpecialistUserId: assignedSpecialistUserId ?? null,
        accessUserIds,
      },
    );
    return true;
  } catch (error) {
    if (error instanceof SchoolModuleAccessError) return false;
    throw error;
  }
}

export async function assertConfidentialWorkAccessInTx(
  tx: DbTransaction,
  userId: number,
  work: {
    ownerType: "personal" | "organization";
    ownerUserId?: number | null;
    ownerOrganizationId?: number | null;
    creatorUserId?: number | null;
    metadata?: Record<string, unknown> | null;
  },
): Promise<void> {
  const allowed = await canAccessConfidentialMinorWork(tx, userId, work);
  if (!allowed) {
    throw new SchoolModuleAccessError(
      "PDPL: لا تملك صلاحية الوصول إلى ملف القاصر السري",
    );
  }
}

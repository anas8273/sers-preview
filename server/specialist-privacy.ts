import { and, eq } from "drizzle-orm";
import { memberships, organizations } from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import { workAssignments } from "../drizzle/school-modules";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import { SchoolModuleAccessError } from "./school-modules-db";

export type SpecialistMinorModuleCode =
  | "BEH-CASE"
  | "HEALTH-NOTICE"
  | "SCH-HEALTH"
  | "SCH-HEALTH-CASE"
  | "OBS-CHILD"
  | "SPED-IEP";

export const SPECIALIST_MINOR_MODULE_CODES = new Set<string>([
  "BEH-CASE",
  "HEALTH-NOTICE",
  "SCH-HEALTH",
  "SCH-HEALTH-CASE",
  "OBS-CHILD",
  "SPED-IEP",
]);

export const SPECIALIST_MODULE_ROLE_PACKS: Readonly<
  Record<SpecialistMinorModuleCode, readonly string[]>
> = {
  "BEH-CASE": ["counselor-student", "counselor-health", "deputy-student"],
  "HEALTH-NOTICE": ["counselor-health", "counselor-student", "deputy-student"],
  "SCH-HEALTH": ["counselor-health", "counselor-student", "deputy-student"],
  "SCH-HEALTH-CASE": ["counselor-health", "counselor-student", "deputy-student"],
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

export class SpecialistPrivacyForbiddenError extends SchoolModuleAccessError {
  readonly statusCode = 403 as const;
  readonly code = "FORBIDDEN" as const;
  readonly moduleCode: string | null;

  constructor(message: string, moduleCode: string | null = null) {
    super(message);
    this.name = "SpecialistPrivacyForbiddenError";
    this.moduleCode = moduleCode;
  }
}

export type SpecialistRecordSensitivity = "standard" | "restricted" | "high_confidential";
export type SpecialistAccessRequestView = "detail" | "principal_audit" | "teacher_badge";
export type SpecialistAccessViewMode =
  | "full_specialist_detail"
  | "principal_deidentified_audit"
  | "teacher_non_diagnostic_badge"
  | "denied";

export type NonDiagnosticPdplBadgeKind =
  | "health_safety_alert"
  | "pe_medical_exemption"
  | "pe_modified_activity"
  | "classroom_accommodation"
  | "counselor_followup_flag";

export type NonDiagnosticPdplBadge = {
  kind: NonDiagnosticPdplBadgeKind;
  studentAliasCode: string;
  badgeTextAr: string;
  safeActionGuidanceAr: string;
  containsDiagnosis: false;
  pdplCompliant: true;
};

export const NON_DIAGNOSTIC_PDPL_BADGE_ALLOWLIST: Readonly<
  Record<NonDiagnosticPdplBadgeKind, { badgeTextAr: string; defaultGuidanceAr: string }>
> = {
  health_safety_alert: {
    badgeTextAr: "تنبيه سلامة صحي — راجع بطاقة الطوارئ لدى الموجه الصحي",
    defaultGuidanceAr:
      "يُراعى متابعة الطالب بصريًا أثناء الأنشطة وإرساله فورًا للعيادة المدرسية مع مرافق عند ظهور أي إرهاق.",
  },
  pe_medical_exemption: {
    badgeTextAr: "إعفاء طبي ساري من المجهود البدني",
    defaultGuidanceAr:
      "يُستثنى الطالب من التمارين والمنافسات البدنية المجهدة ويُشرك في دور تنظيمي أو تحكيمي آمن حتى صدور إخلاء من الموجه الصحي.",
  },
  pe_modified_activity: {
    badgeTextAr: "تعديل نشاط بدني مأذون — راجع الموجه الصحي",
    defaultGuidanceAr:
      "يُسمح بالمشاركة في الأنشطة البدنية الخفيفة فقط مع فترات راحة وتجنب الإجهاد العالي.",
  },
  classroom_accommodation: {
    badgeTextAr: "تكييف صفي معتمد — راجع خطة الدعم لدى المختص",
    defaultGuidanceAr:
      "تطبيق التكييفات الصفية المعتمدة (المقعد الأمامي / وقت إضافي / تعليمات مبسطة) دون الإفصاح عن أي تفاصيل تشخيصية.",
  },
  counselor_followup_flag: {
    badgeTextAr: "متابعة تربوية مأذونة — تواصل مع الموجه الطلابي عند الحاجة",
    defaultGuidanceAr:
      "مراعاة الدعم الإيجابي والهدوء الصفي والتنسيق المباشر مع الموجه الطلابي عند ملاحظة أي طارئ.",
  },
};

const FORBIDDEN_DIAGNOSIS_TERMS_RE =
  /(?:ربو|سكري|سكر\s*الدم|صرع|تشنج|فول\s*سوداني|أنيميا\s*الفول|انيميا\s*الفول|سيلياك|هيموفيليا|ثقب\s*(?:في|ب)?القلب|توحد|طيف\s*التوحد|فرط\s*حركة|اكتئاب|اضطراب\s*نفسي|سرطان|asthma|diabetes|epilepsy|seizure|peanut|anaphylaxis|celiac|hemophilia|autism|adhd|depression|bipolar|schizophrenia)/i;

export function assertNoMedicalDiagnosisLeak(text: string): void {
  if (FORBIDDEN_DIAGNOSIS_TERMS_RE.test(text)) {
    throw new SpecialistPrivacyForbiddenError(
      "PDPL: يُحظر تضمين أي لفظ طبي أو تشخيصي في شارة السلامة الموجهة للمعلمين",
    );
  }
}

export function buildNonDiagnosticPdplBadge(input: {
  kind: NonDiagnosticPdplBadgeKind;
  studentAliasCode: string;
  customSafeGuidanceAr?: string | null;
}): NonDiagnosticPdplBadge {
  const allowlisted = NON_DIAGNOSTIC_PDPL_BADGE_ALLOWLIST[input.kind];
  const alias = input.studentAliasCode.trim();
  const safeGuidance = input.customSafeGuidanceAr?.trim() || allowlisted.defaultGuidanceAr;
  assertNoMedicalDiagnosisLeak(allowlisted.badgeTextAr);
  assertNoMedicalDiagnosisLeak(safeGuidance);
  assertNoMedicalDiagnosisLeak(alias);
  return {
    kind: input.kind,
    studentAliasCode: alias,
    badgeTextAr: allowlisted.badgeTextAr,
    safeActionGuidanceAr: safeGuidance,
    containsDiagnosis: false,
    pdplCompliant: true,
  };
}

export type SpecialistPrivacyEvaluationInput = {
  orgRole: string | null | undefined;
  membershipActive: boolean;
  moduleCode: SpecialistMinorModuleCode;
  sensitivity?: SpecialistRecordSensitivity;
  requestedView: SpecialistAccessRequestView;
  activeRolePackIds: readonly string[];
  revokedOrExpiredRolePackIds?: readonly string[];
  isRecordCreator?: boolean;
  isAssignedSpecialist?: boolean;
  studentAliasCode?: string;
  teacherBadgeKind?: NonDiagnosticPdplBadgeKind;
};

export type SpecialistPrivacyEvaluationResult = {
  allowed: boolean;
  httpStatus: 200 | 403;
  code: "OK" | "FORBIDDEN";
  viewMode: SpecialistAccessViewMode;
  moduleCode: SpecialistMinorModuleCode;
  sensitivity: SpecialistRecordSensitivity;
  reason:
    | "authorized_active_specialist"
    | "authorized_principal_deidentified_audit"
    | "authorized_teacher_non_diagnostic_badge"
    | "inactive_membership"
    | "revoked_specialist_assignment"
    | "unauthorized_general_role"
    | "principal_cannot_read_clinical_detail";
  messageAr: string;
  redactedFields?: readonly string[];
  nonDiagnosticBadge?: NonDiagnosticPdplBadge;
};

const PRINCIPAL_AUDIT_PACKS = new Set([
  "principal",
  "vice-principal",
  "deputy-student",
  "deputy-educational",
  "deputy-school-affairs",
]);

/**
 * Pure strict PDPL / role-based & record-sensitivity guard (`LOG-08`):
 * - Confidential details (`BEH-CASE`, `SCH-HEALTH`, `HEALTH-NOTICE`, `SPED-IEP`, `OBS-CHILD`)
 *   require an ACTIVE matching specialist role pack.
 * - Revoked/expired specialists are DENIED (`403 FORBIDDEN`) EVEN IF `isRecordCreator === true`!
 * - General teachers/staff NEVER receive confidential details (`403 FORBIDDEN`), and receive
 *   ONLY allowlisted non-diagnostic PDPL badges via `requestedView: "teacher_badge"`.
 * - Principals (`owner`/`admin`) receive de-identified audit summaries via `principal_audit`
 *   without raw clinical notes/diagnoses.
 */
export function evaluateSpecialistRecordPrivacyAccess(
  input: SpecialistPrivacyEvaluationInput,
): SpecialistPrivacyEvaluationResult {
  const sensitivity: SpecialistRecordSensitivity = input.sensitivity ?? "high_confidential";
  if (!input.membershipActive) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "FORBIDDEN",
      viewMode: "denied",
      moduleCode: input.moduleCode,
      sensitivity,
      reason: "inactive_membership",
      messageAr: "PDPL: لا تملك عضوية نشطة في هذه المدرسة للوصول إلى السجل",
    };
  }

  const allowedPacks = SPECIALIST_MODULE_ROLE_PACKS[input.moduleCode] ?? [];
  const hasActiveSpecialistPack = input.activeRolePackIds.some(pack =>
    allowedPacks.includes(pack),
  );
  const hadRevokedSpecialistPack = (input.revokedOrExpiredRolePackIds ?? []).some(pack =>
    allowedPacks.includes(pack),
  );

  if (input.requestedView === "detail") {
    if (hasActiveSpecialistPack) {
      return {
        allowed: true,
        httpStatus: 200,
        code: "OK",
        viewMode: "full_specialist_detail",
        moduleCode: input.moduleCode,
        sensitivity,
        reason: "authorized_active_specialist",
        messageAr: "وصول مصرح به للمختص المكلف ساري الصلاحية",
      };
    }

    if (hadRevokedSpecialistPack || input.isRecordCreator || input.isAssignedSpecialist) {
      return {
        allowed: false,
        httpStatus: 403,
        code: "FORBIDDEN",
        viewMode: "denied",
        moduleCode: input.moduleCode,
        sensitivity,
        reason: "revoked_specialist_assignment",
        messageAr:
          "PDPL: انتهى أو أُلغي تكليفك التخصصي؛ يُحظر الاطلاع على تفاصيل سجل القاصر حتى لو كنت منشئ السجل سابقًا",
      };
    }

    if (input.orgRole === "owner" || input.orgRole === "admin") {
      return {
        allowed: false,
        httpStatus: 403,
        code: "FORBIDDEN",
        viewMode: "denied",
        moduleCode: input.moduleCode,
        sensitivity,
        reason: "principal_cannot_read_clinical_detail",
        messageAr:
          "PDPL: يقتصر وصول القيادة المدرسية على الملخص الإحصائي والتدقيقي المنزوع الهوية؛ التفاصيل السرية محصورة بالمختص المكلف",
      };
    }

    return {
      allowed: false,
      httpStatus: 403,
      code: "FORBIDDEN",
      viewMode: "denied",
      moduleCode: input.moduleCode,
      sensitivity,
      reason: "unauthorized_general_role",
      messageAr:
        "PDPL: الاطلاع على السجلات السرية للقاصرين محصور بالمختصين المكلفين فقط (403)",
    };
  }

  if (input.requestedView === "principal_audit") {
    const isPrincipalOrDeputy =
      input.orgRole === "owner" ||
      input.orgRole === "admin" ||
      input.activeRolePackIds.some(pack => PRINCIPAL_AUDIT_PACKS.has(pack));
    if (!isPrincipalOrDeputy) {
      return {
        allowed: false,
        httpStatus: 403,
        code: "FORBIDDEN",
        viewMode: "denied",
        moduleCode: input.moduleCode,
        sensitivity,
        reason: "unauthorized_general_role",
        messageAr: "PDPL: عرض الملخص التدقيقي المنزوع الهوية متاح لقيادة المدرسة فقط",
      };
    }
    return {
      allowed: true,
      httpStatus: 200,
      code: "OK",
      viewMode: "principal_deidentified_audit",
      moduleCode: input.moduleCode,
      sensitivity,
      reason: "authorized_principal_deidentified_audit",
      messageAr: "عرض تدقيقي إحصائي منزوع الهوية والتشخيص لقيادة المدرسة",
      redactedFields: [
        "studentLegalName",
        "nationalId",
        "diagnosis",
        "clinicalNotes",
        "sessionNotes",
        "medicationName",
        "guardianPhone",
        "iepMedicalDetails",
      ],
    };
  }

  // requestedView === "teacher_badge" — strictly non-diagnostic PDPL safety/accommodation badge
  const defaultKindByModule: Record<SpecialistMinorModuleCode, NonDiagnosticPdplBadgeKind> = {
    "SCH-HEALTH": "health_safety_alert",
    "SCH-HEALTH-CASE": "health_safety_alert",
    "HEALTH-NOTICE": "health_safety_alert",
    "SPED-IEP": "classroom_accommodation",
    "OBS-CHILD": "classroom_accommodation",
    "BEH-CASE": "counselor_followup_flag",
  };
  const badge = buildNonDiagnosticPdplBadge({
    kind: input.teacherBadgeKind ?? defaultKindByModule[input.moduleCode],
    studentAliasCode: input.studentAliasCode ?? "STU-ANON",
  });
  return {
    allowed: true,
    httpStatus: 200,
    code: "OK",
    viewMode: "teacher_non_diagnostic_badge",
    moduleCode: input.moduleCode,
    sensitivity,
    reason: "authorized_teacher_non_diagnostic_badge",
    messageAr: "شارة سلامة/تكييف غير تشخيصية مطابقة لنظام حماية البيانات الشخصية (PDPL)",
    nonDiagnosticBadge: badge,
  };
}

export function assertSpecialistRecordPrivacyAccess(
  input: SpecialistPrivacyEvaluationInput,
): SpecialistPrivacyEvaluationResult {
  const result = evaluateSpecialistRecordPrivacyAccess(input);
  if (!result.allowed) {
    throw new SpecialistPrivacyForbiddenError(result.messageAr, input.moduleCode);
  }
  return result;
}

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
    throw new SpecialistPrivacyForbiddenError(
      "PDPL: يتطلب الوصول إلى السجلات السرية للقاصرين هوية مستخدم موثقة",
      recordOrTarget.moduleCode ?? null,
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
    throw new SpecialistPrivacyForbiddenError(
      "PDPL: المدرسة غير موجودة أو غير نشطة",
      recordOrTarget.moduleCode ?? null,
    );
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
    throw new SpecialistPrivacyForbiddenError(
      "PDPL: لا تملك عضوية نشطة في هذه المدرسة للوصول إلى سجل القاصر",
      recordOrTarget.moduleCode ?? null,
    );
  }

  const explicitAccessIds = new Set<number>([
    ...(recordOrTarget.accessUserIds ?? []),
    ...(recordOrTarget.accessUserIdsJson ?? []),
  ]);
  const isExplicitRecordScope =
    recordOrTarget.creatorUserId === actorUserId ||
    recordOrTarget.assignedSpecialistUserId === actorUserId ||
    explicitAccessIds.has(actorUserId);

  const allowedPacks = resolveAllowedPacksForModule(recordOrTarget.moduleCode);
  const now = new Date();

  // LOG-08 FIX: ALWAYS check active specialist work_assignments FIRST before honoring
  // explicit_record_scope (`creatorUserId`/`assignedSpecialistUserId`/`accessUserIdsJson`).
  // A former specialist whose specialist assignment was revoked/expired MUST receive 403!
  const allAssignmentsInOrg = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, recordOrTarget.organizationId),
        eq(workAssignments.assigneeUserId, actorUserId),
      ),
    );

  const activeAssignments = allAssignmentsInOrg.filter(a => isAssignmentWritableNow(a, now));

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
      throw new SpecialistPrivacyForbiddenError(
        isExplicitRecordScope
          ? "PDPL: انتهى أو أُلغي تكليفك التخصصي؛ لا يمكنك الاطلاع على السجل السري للقاصر حتى لو كنت منشئه"
          : "PDPL: نطاق التكليف المدرسي لا يخولك الاطلاع على هذا السجل السري للقاصر",
        recordOrTarget.moduleCode ?? null,
      );
    }

    return {
      organizationId: org.id,
      membership,
      assignment: matchedAssignment,
      authorizedBy: isExplicitRecordScope
        ? ("explicit_record_scope" as const)
        : ("work_assignment" as const),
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

  throw new SpecialistPrivacyForbiddenError(
    isExplicitRecordScope
      ? "PDPL: انتهى أو أُلغي تكليفك التخصصي؛ يُحظر الوصول إلى السجلات السرية للقاصرين حتى لو كنت منشئ السجل"
      : "PDPL: الاطلاع على السجلات السرية للقاصرين محصور بالمختصين المكلفين فقط",
    recordOrTarget.moduleCode ?? null,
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

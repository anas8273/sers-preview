import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { schoolStudentAliases, studentIdentityVault } from "../drizzle/school-health";
import { workAssignments } from "../drizzle/school-modules";
import {
  containsMedicalDiagnosisLeak,
  findMedicalDiagnosisLeaks,
  NON_DIAGNOSTIC_BADGE_ALLOWLIST,
  sanitizeNonDiagnosticGuidanceAr,
  type SafetyBadgeCategory,
  type StudentIdentityVaultPayload,
} from "../shared/school-health-contracts";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import {
  SpecialistPrivacyForbiddenError,
  SYNTHETIC_SPECIALIST_OPEN_ID_PACKS,
} from "./specialist-privacy";

export const HEALTH_VAULT_CURRENT_KEY_VERSION = 1 as const;
const AES_256_GCM_ALGO = "aes-256-gcm" as const;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const HKDF_KEY_BYTES = 32;
const HKDF_INFO = Buffer.from("sers:v8:student-identity-vault:aes-256-gcm", "utf8");
const DEV_FALLBACK_MASTER_SECRET = "sers-dev-health-vault-master-key-do-not-use-in-prod-32b";

export const HEALTH_CLINICAL_ROLE_PACKS = [
  "counselor-health",
  "counselor-student",
  "deputy-student",
] as const;

export const HEALTH_VAULT_UNMASK_ROLE_PACKS = [
  "counselor-health",
  "counselor-student",
  "deputy-student",
  "principal",
] as const;

export class HealthVaultConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HealthVaultConfigurationError";
  }
}

export class HealthVaultTamperError extends Error {
  readonly code = "VAULT_TAMPER_OR_KEY_MISMATCH" as const;
  constructor(message = "فشل التحقق من سلامة بيانات الخزنة المشفرة أو تطابق مفتاح المدرسة") {
    super(message);
    this.name = "HealthVaultTamperError";
  }
}

export class HealthVaultForbiddenError extends SpecialistPrivacyForbiddenError {
  constructor(message: string) {
    super(message, "SCH-HEALTH");
    this.name = "HealthVaultForbiddenError";
  }
}

export interface EncryptedVaultEnvelope {
  readonly encryptedPayloadBlob: string;
  readonly iv: string;
  readonly authTag: string;
  readonly keyVersion: number;
}

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
export type HealthVaultDbLike = DbInstance | DbTransaction;

function resolveVaultMasterSecret(override?: string): Buffer {
  const candidate =
    override ??
    process.env.HEALTH_VAULT_MASTER_SECRET ??
    process.env.JWT_SECRET ??
    (process.env.NODE_ENV !== "production" ? DEV_FALLBACK_MASTER_SECRET : "");

  if (!candidate || Buffer.byteLength(candidate, "utf8") < 16) {
    throw new HealthVaultConfigurationError(
      "HEALTH_VAULT_MASTER_SECRET (or JWT_SECRET >= 16 bytes) is required for AES-256-GCM vault encryption",
    );
  }
  return Buffer.from(candidate, "utf8");
}

function buildVaultAad(
  organizationId: number,
  studentAliasId: number,
  keyVersion: number,
): Buffer {
  return Buffer.from(
    `sers:org:${organizationId}:alias:${studentAliasId}:kv:${keyVersion}`,
    "utf8",
  );
}

/**
 * Derives a unique 256-bit AES key per (organizationId, keyVersion) using HKDF-SHA256.
 * Guarantees cryptographic isolation between schools even when sharing one master secret.
 */
export function deriveOrgVaultKey(
  organizationId: number,
  keyVersion: number = HEALTH_VAULT_CURRENT_KEY_VERSION,
  masterSecretOverride?: string,
): Buffer {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new HealthVaultConfigurationError("Valid positive organizationId is required");
  }
  if (!Number.isInteger(keyVersion) || keyVersion <= 0) {
    throw new HealthVaultConfigurationError("Valid positive keyVersion is required");
  }
  const master = resolveVaultMasterSecret(masterSecretOverride);
  const salt = Buffer.from(
    `sers:v8:health-vault:org:${organizationId}:kv:${keyVersion}`,
    "utf8",
  );
  return Buffer.from(hkdfSync("sha256", master, salt, HKDF_INFO, HKDF_KEY_BYTES));
}

/**
 * Computes a per-organization HMAC-SHA256 fingerprint for student deduplication
 * without ever persisting a raw National ID or Noor ID.
 */
export function computeOrgStudentFingerprint(
  organizationId: number,
  rawIdentifier: string,
  masterSecretOverride?: string,
): string {
  const key = deriveOrgVaultKey(
    organizationId,
    HEALTH_VAULT_CURRENT_KEY_VERSION,
    masterSecretOverride,
  );
  const normalized = rawIdentifier.trim().toLowerCase();
  return createHmac("sha256", key)
    .update(`noor-fingerprint:${normalized}`, "utf8")
    .digest("hex");
}

/**
 * Encrypts student PII (full name + guardian phone) with AES-256-GCM using a
 * per-organization HKDF-derived key and AAD bound to (organizationId, studentAliasId, keyVersion).
 */
export function encryptStudentIdentityPayload(input: {
  organizationId: number;
  studentAliasId: number;
  payload: StudentIdentityVaultPayload;
  keyVersion?: number;
  masterSecretOverride?: string;
}): EncryptedVaultEnvelope {
  const keyVersion = input.keyVersion ?? HEALTH_VAULT_CURRENT_KEY_VERSION;
  const key = deriveOrgVaultKey(
    input.organizationId,
    keyVersion,
    input.masterSecretOverride,
  );
  const iv = randomBytes(GCM_IV_BYTES);
  const aad = buildVaultAad(input.organizationId, input.studentAliasId, keyVersion);

  const normalizedPayload: StudentIdentityVaultPayload = {
    studentFullName: input.payload.studentFullName.trim(),
    guardianPhone: input.payload.guardianPhone.trim(),
    ...(input.payload.guardianName?.trim()
      ? { guardianName: input.payload.guardianName.trim() }
      : {}),
    ...(input.payload.emergencyContactPhone?.trim()
      ? { emergencyContactPhone: input.payload.emergencyContactPhone.trim() }
      : {}),
  };

  const plaintext = Buffer.from(JSON.stringify(normalizedPayload), "utf8");
  const cipher = createCipheriv(AES_256_GCM_ALGO, key, iv, {
    authTagLength: GCM_TAG_BYTES,
  });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedPayloadBlob: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
  };
}

/**
 * Low-level authenticated AES-256-GCM decrypt. Fails closed with `HealthVaultTamperError`
 * if ciphertext, IV, authTag, organizationId, studentAliasId, or keyVersion was altered.
 */
export function decryptStudentIdentityPayloadRaw(input: {
  organizationId: number;
  studentAliasId: number;
  encryptedPayloadBlob: string;
  iv: string;
  authTag: string;
  keyVersion: number;
  masterSecretOverride?: string;
}): StudentIdentityVaultPayload {
  try {
    const key = deriveOrgVaultKey(
      input.organizationId,
      input.keyVersion,
      input.masterSecretOverride,
    );
    const iv = Buffer.from(input.iv, "base64");
    const authTag = Buffer.from(input.authTag, "base64");
    const ciphertext = Buffer.from(input.encryptedPayloadBlob, "base64");
    if (iv.length !== GCM_IV_BYTES || authTag.length !== GCM_TAG_BYTES) {
      throw new HealthVaultTamperError("طول متجه التشفير أو وسم المصادقة غير صالح");
    }

    const aad = buildVaultAad(
      input.organizationId,
      input.studentAliasId,
      input.keyVersion,
    );
    const decipher = createDecipheriv(AES_256_GCM_ALGO, key, iv, {
      authTagLength: GCM_TAG_BYTES,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");

    const parsed = JSON.parse(plaintext) as Partial<StudentIdentityVaultPayload>;
    if (
      typeof parsed?.studentFullName !== "string" ||
      typeof parsed?.guardianPhone !== "string"
    ) {
      throw new HealthVaultTamperError("بنية بيانات الهوية المفكوكة غير صالحة");
    }

    return {
      studentFullName: parsed.studentFullName,
      guardianPhone: parsed.guardianPhone,
      ...(typeof parsed.guardianName === "string"
        ? { guardianName: parsed.guardianName }
        : {}),
      ...(typeof parsed.emergencyContactPhone === "string"
        ? { emergencyContactPhone: parsed.emergencyContactPhone }
        : {}),
    };
  } catch (err) {
    if (err instanceof HealthVaultTamperError) throw err;
    throw new HealthVaultTamperError();
  }
}

// ─── Strict Authorization & Audit-Logged Vault Access ────────────────────────

export interface HealthVaultAccessCheckResult {
  readonly organizationId: number;
  readonly actorUserId: number;
  readonly authorizedRole: string;
  readonly isHealthCounselor: boolean;
}

/**
 * Enforces strict PDPL role authorization for clinical health records & identity vault unmasking.
 * - Active `counselor-health` / `counselor-student` / `deputy-student` assignment → ALLOWED.
 * - Active `principal` assignment or `owner`/`admin` membership → ALLOWED ONLY when
 *   `allowSchoolAdmin === true` (e.g., emergency identity reveal; denied for general teachers/PE/canteen
 *   and denied when `allowSchoolAdmin === false` for clinical-only counselor views).
 * - Revoked/expired specialists without another active qualifying assignment → FORBIDDEN (403).
 * - General teachers, PE teachers, canteen staff, or cross-tenant actors → FORBIDDEN (403).
 */
export async function assertHealthVaultAccess(
  input: {
    actorUserId: number;
    organizationId: number;
    allowSchoolAdmin?: boolean;
    db?: HealthVaultDbLike;
  },
): Promise<HealthVaultAccessCheckResult> {
  const { actorUserId, organizationId, allowSchoolAdmin = true } = input;
  if (!Number.isInteger(actorUserId) || actorUserId <= 0) {
    throw new HealthVaultForbiddenError(
      "PDPL: يتطلب الوصول إلى الخزنة الصحية هوية مستخدم موثقة",
    );
  }

  const db = input.db ?? (await getDb());
  if (!db) {
    throw new Error("Database not available");
  }

  const [org] = await db
    .select({ id: organizations.id, status: organizations.status })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org || org.status !== "active") {
    throw new HealthVaultForbiddenError("PDPL: المدرسة غير موجودة أو غير نشطة");
  }

  const [membership] = await db
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new HealthVaultForbiddenError(
      "PDPL: لا تملك عضوية نشطة في هذه المدرسة للوصول إلى خزنة الهوية الصحية",
    );
  }

  const now = new Date();
  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, actorUserId),
      ),
    );

  const activeAssignments = assignments.filter(row => isAssignmentWritableNow(row, now));

  const clinicalMatch = activeAssignments.find(row =>
    (HEALTH_CLINICAL_ROLE_PACKS as readonly string[]).includes(row.rolePackId),
  );
  if (clinicalMatch) {
    return {
      organizationId,
      actorUserId,
      authorizedRole: clinicalMatch.rolePackId,
      isHealthCounselor: clinicalMatch.rolePackId === "counselor-health",
    };
  }

  if (allowSchoolAdmin) {
    const principalMatch = activeAssignments.find(row => row.rolePackId === "principal");
    if (principalMatch) {
      return {
        organizationId,
        actorUserId,
        authorizedRole: "principal",
        isHealthCounselor: false,
      };
    }

    const hadRevokedClinicalAssignment = assignments.some(
      row =>
        (HEALTH_CLINICAL_ROLE_PACKS as readonly string[]).includes(row.rolePackId) &&
        !isAssignmentWritableNow(row, now),
    );

    if (
      (membership.role === "owner" || membership.role === "admin") &&
      !hadRevokedClinicalAssignment
    ) {
      return {
        organizationId,
        actorUserId,
        authorizedRole: `org_${membership.role}`,
        isHealthCounselor: false,
      };
    }
  }

  // Non-production synthetic persona support ONLY when the user has zero work_assignments in this org
  if (process.env.NODE_ENV !== "production" && assignments.length === 0) {
    const [userRow] = await db
      .select({ id: users.id, openId: users.openId })
      .from(users)
      .where(eq(users.id, actorUserId))
      .limit(1);

    const syntheticPacks = userRow?.openId
      ? (SYNTHETIC_SPECIALIST_OPEN_ID_PACKS[userRow.openId] ?? [])
      : [];
    const matchedSynthetic = syntheticPacks.find(pack =>
      (HEALTH_CLINICAL_ROLE_PACKS as readonly string[]).includes(pack),
    );
    if (matchedSynthetic) {
      return {
        organizationId,
        actorUserId,
        authorizedRole: `synthetic_${matchedSynthetic}`,
        isHealthCounselor: matchedSynthetic === "counselor-health",
      };
    }
  }

  throw new HealthVaultForbiddenError(
    "PDPL: يُحظر فك تشفير خزنة هوية الطالب إلا للموجه الصحي المكلف أو إدارة المدرسة المصرح لها",
  );
}

/**
 * Encrypts and stores/updates a student's identity payload in `student_identity_vault`.
 * Write-only helper safe to invoke from both public guardian QR intake and counselor flows.
 */
export async function upsertStudentIdentityVaultRecord(input: {
  organizationId: number;
  studentAliasId: number;
  payload: StudentIdentityVaultPayload;
  keyVersion?: number;
  masterSecretOverride?: string;
  db?: HealthVaultDbLike;
}): Promise<EncryptedVaultEnvelope> {
  const db = input.db ?? (await getDb());
  if (!db) {
    throw new Error("Database not available");
  }

  const envelope = encryptStudentIdentityPayload({
    organizationId: input.organizationId,
    studentAliasId: input.studentAliasId,
    payload: input.payload,
    keyVersion: input.keyVersion,
    masterSecretOverride: input.masterSecretOverride,
  });

  await db
    .insert(studentIdentityVault)
    .values({
      studentAliasId: input.studentAliasId,
      organizationId: input.organizationId,
      encryptedPayloadBlob: envelope.encryptedPayloadBlob,
      iv: envelope.iv,
      authTag: envelope.authTag,
      keyVersion: envelope.keyVersion,
    })
    .onDuplicateKeyUpdate({
      set: {
        encryptedPayloadBlob: envelope.encryptedPayloadBlob,
        iv: envelope.iv,
        authTag: envelope.authTag,
        keyVersion: envelope.keyVersion,
      },
    });

  return envelope;
}

/**
 * Strictly authorized + audit-logged decrypt of a student's identity from `student_identity_vault`.
 * Every single unmask writes an immutable `audit_logs` record (`action = "student_vault.unmask"`)
 * WITHOUT ever writing the decrypted name or phone into the audit log!
 */
export async function revealStudentIdentityFromVault(input: {
  actorUserId: number;
  organizationId: number;
  studentAliasId: number;
  reason: string;
  allowSchoolAdmin?: boolean;
  masterSecretOverride?: string;
  db?: HealthVaultDbLike;
}): Promise<{
  readonly studentAliasId: number;
  readonly aliasCode: string;
  readonly organizationId: number;
  readonly payload: StudentIdentityVaultPayload;
  readonly authorizedRole: string;
  readonly auditLogged: true;
}> {
  const db = input.db ?? (await getDb());
  if (!db) {
    throw new Error("Database not available");
  }

  const cleanReason = input.reason.trim().slice(0, 200);
  if (cleanReason.length < 3) {
    throw new HealthVaultForbiddenError(
      "PDPL: يجب تحديد سبب مهني واضح لتسجيله في سجل التدقيق قبل كشف الهوية",
    );
  }

  let auth: HealthVaultAccessCheckResult;
  try {
    auth = await assertHealthVaultAccess({
      actorUserId: input.actorUserId,
      organizationId: input.organizationId,
      allowSchoolAdmin: input.allowSchoolAdmin ?? true,
      db,
    });
  } catch (err) {
    // Best-effort immutable audit log for unauthorized unmask attempts
    if (Number.isInteger(input.actorUserId) && input.actorUserId > 0) {
      try {
        await db.insert(auditLogs).values({
          actorUserId: input.actorUserId,
          action: "student_vault.unmask_denied",
          resourceType: "student_identity_vault",
          resourceId: String(input.studentAliasId),
          metadata: {
            organizationId: input.organizationId,
            studentAliasId: input.studentAliasId,
            reason: cleanReason,
            denied: true,
          },
        });
      } catch {
        // Do not mask original 403 error
      }
    }
    throw err;
  }

  const [aliasRow] = await db
    .select({
      id: schoolStudentAliases.id,
      aliasCode: schoolStudentAliases.aliasCode,
      organizationId: schoolStudentAliases.organizationId,
    })
    .from(schoolStudentAliases)
    .where(
      and(
        eq(schoolStudentAliases.id, input.studentAliasId),
        eq(schoolStudentAliases.organizationId, input.organizationId),
      ),
    )
    .limit(1);

  if (!aliasRow) {
    throw new HealthVaultForbiddenError(
      "PDPL: رمز الطالب غير موجود ضمن نطاق هذه المدرسة",
    );
  }

  const [vaultRow] = await db
    .select()
    .from(studentIdentityVault)
    .where(
      and(
        eq(studentIdentityVault.studentAliasId, input.studentAliasId),
        eq(studentIdentityVault.organizationId, input.organizationId),
      ),
    )
    .limit(1);

  if (!vaultRow) {
    throw new Error("سجل خزنة الهوية غير موجود لهذا الطالب");
  }

  const payload = decryptStudentIdentityPayloadRaw({
    organizationId: vaultRow.organizationId,
    studentAliasId: vaultRow.studentAliasId,
    encryptedPayloadBlob: vaultRow.encryptedPayloadBlob,
    iv: vaultRow.iv,
    authTag: vaultRow.authTag,
    keyVersion: vaultRow.keyVersion,
    masterSecretOverride: input.masterSecretOverride,
  });

  // Immutable PDPL audit log (strictly ZERO raw name or phone in audit metadata!)
  await db.insert(auditLogs).values({
    actorUserId: auth.actorUserId,
    action: "student_vault.unmask",
    resourceType: "student_identity_vault",
    resourceId: String(aliasRow.id),
    metadata: {
      organizationId: input.organizationId,
      studentAliasId: aliasRow.id,
      aliasCode: aliasRow.aliasCode,
      authorizedRole: auth.authorizedRole,
      reason: cleanReason,
      keyVersion: vaultRow.keyVersion,
    },
  });

  return {
    studentAliasId: aliasRow.id,
    aliasCode: aliasRow.aliasCode,
    organizationId: input.organizationId,
    payload,
    authorizedRole: auth.authorizedRole,
    auditLogged: true,
  };
}

// ─── PDPL Zero-Diagnosis-Leak Server Guards (`LOG-09`, `LOG-11`) ─────────────

/**
 * Throws `HealthVaultForbiddenError` (HTTP 403) if any medical diagnosis term
 * is detected in a non-clinical text surface.
 */
export function assertPdplNoDiagnosisLeak(
  text: string | null | undefined,
  contextLabel = "non_clinical_surface",
): void {
  if (containsMedicalDiagnosisLeak(text)) {
    const leaked = findMedicalDiagnosisLeaks(text);
    throw new HealthVaultForbiddenError(
      `PDPL (${contextLabel}): يُحظر تضمين ألفاظ طبية أو تشخيصية في المخرجات غير السريرية (عدد المخالفات: ${leaked.length})`,
    );
  }
}

/**
 * Validates and builds a strictly non-diagnostic safety badge payload suitable
 * for storage in `student_safety_badges` and display to teachers/PE staff.
 */
export function buildPdplVerifiedSafetyBadge(input: {
  badgeCategory: SafetyBadgeCategory;
  customSafeGuidanceAr?: string | null;
  strictRejectOnLeak?: boolean;
}): {
  readonly badgeCategory: SafetyBadgeCategory;
  readonly badgeLabelAr: string;
  readonly safeActionGuidanceAr: string;
} {
  const allowlisted = NON_DIAGNOSTIC_BADGE_ALLOWLIST[input.badgeCategory];
  const rawGuidance = input.customSafeGuidanceAr?.trim();

  if (rawGuidance && input.strictRejectOnLeak && containsMedicalDiagnosisLeak(rawGuidance)) {
    assertPdplNoDiagnosisLeak(rawGuidance, "student_safety_badges");
  }

  const safeActionGuidanceAr = sanitizeNonDiagnosticGuidanceAr(
    rawGuidance,
    input.badgeCategory,
  );
  assertPdplNoDiagnosisLeak(allowlisted.badgeLabelAr, "student_safety_badges.label");
  assertPdplNoDiagnosisLeak(safeActionGuidanceAr, "student_safety_badges.guidance");

  return {
    badgeCategory: input.badgeCategory,
    badgeLabelAr: allowlisted.badgeLabelAr,
    safeActionGuidanceAr,
  };
}

const STUDENT_ALIAS_PATTERN = /\bSTU-\d+-\d+\b/i;

/**
 * Verifies an anonymous school-wide canteen food safety alert contains ZERO
 * medical diagnosis terms, ZERO student alias codes (`STU-*`), and ZERO student names.
 */
export function assertPdplAnonymousCanteenNotice(
  noticeAr: string,
  forbiddenIdentifiers: readonly string[] = [],
): void {
  assertPdplNoDiagnosisLeak(noticeAr, "canteen_anonymous_notice");
  if (STUDENT_ALIAS_PATTERN.test(noticeAr)) {
    throw new HealthVaultForbiddenError(
      "PDPL (canteen_anonymous_notice): يُحظر تضمين رمز الطالب في تنبيهات المقصف المجهولة",
    );
  }
  const normalizedNotice = noticeAr.trim().toLowerCase();
  for (const identifier of forbiddenIdentifiers) {
    const clean = identifier.trim().toLowerCase();
    if (clean.length >= 3 && normalizedNotice.includes(clean)) {
      throw new HealthVaultForbiddenError(
        "PDPL (canteen_anonymous_notice): يُحظر تضمين اسم الطالب أو أي معرف شخصي في تنبيهات المقصف",
      );
    }
  }
}

/**
 * Recursively asserts that an entire JSON response payload (e.g. teacher badges list,
 * principal PDPL overview, or executive PDF summary) has ZERO leaked medical diagnosis terms.
 */
export function assertPdplPayloadZeroDiagnosisLeak(
  payload: unknown,
  contextLabel = "pdpl_payload",
): void {
  const visit = (value: unknown, path: string): void => {
    if (typeof value === "string") {
      assertPdplNoDiagnosisLeak(value, path);
      return;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        visit(value[i], `${path}[${i}]`);
      }
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        visit(nested, `${path}.${key}`);
      }
    }
  };
  visit(payload, contextLabel);
}

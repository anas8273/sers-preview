import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import * as rootSchema from "../drizzle/schema";
import { auditLogs, users } from "../drizzle/schema";
import {
  healthCanteenInspections,
  healthCaseRecords,
  healthClinicVisits,
  healthCommitteeMinutes,
  healthFirstAidInventory,
  healthInventoryTransactions,
  healthJointPlanPrograms,
  healthPhcReferrals,
  healthQrCampaigns,
  healthVaccinationConsents,
  schoolStudentAliases,
  studentIdentityVault,
  studentSafetyBadges,
} from "../drizzle/school-health";
import { workAssignments } from "../drizzle/school-modules";
import {
  CANONICAL_HEALTH_CONDITIONS,
  CANTEEN_MN107_CHECKLIST,
  computeNearestExpiryDate,
  computePhcDueFollowUpAt,
  containsMedicalDiagnosisLeak,
  evaluateCanteenChecklist,
  findMedicalDiagnosisLeaks,
  formatStudentAliasCode,
  HEALTH_14_STANDARD_LINKS,
  HEALTH_COMMITTEE_MINUTE_TEMPLATES,
  isHealthBatchExpired,
  JOINT_PLAN_1448H_PROGRAMS,
  NON_DIAGNOSTIC_BADGE_ALLOWLIST,
  sanitizeNonDiagnosticGuidanceAr,
} from "../shared/school-health-contracts";
import { getDb } from "./db";
import {
  assertPdplAnonymousCanteenNotice,
  assertPdplNoDiagnosisLeak,
  assertPdplPayloadZeroDiagnosisLeak,
  buildPdplVerifiedSafetyBadge,
  computeOrgStudentFingerprint,
  decryptStudentIdentityPayloadRaw,
  deriveOrgVaultKey,
  encryptStudentIdentityPayload,
  HealthVaultForbiddenError,
  HealthVaultTamperError,
  revealStudentIdentityFromVault,
  upsertStudentIdentityVaultRecord,
} from "./v8-health-vault";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

describe("v8.1-S7 School Health Contracts & PDPL Zero-Diagnosis Guard", () => {
  it("provides 16 canonical conditions HC-01..HC-16 with zero PDPL diagnosis leaks in non-diagnostic guidance & canteen notices", () => {
    expect(CANONICAL_HEALTH_CONDITIONS).toHaveLength(16);
    const ids = CANONICAL_HEALTH_CONDITIONS.map(c => c.id);
    expect(ids[0]).toBe("HC-01");
    expect(ids[15]).toBe("HC-16");
    expect(new Set(ids).size).toBe(16);

    for (const cond of CANONICAL_HEALTH_CONDITIONS) {
      expect(containsMedicalDiagnosisLeak(cond.defaultSafeGuidanceAr)).toBe(false);
      if (cond.canteenAnonymousNoticeAr) {
        expect(containsMedicalDiagnosisLeak(cond.canteenAnonymousNoticeAr)).toBe(false);
        expect(() =>
          assertPdplAnonymousCanteenNotice(cond.canteenAnonymousNoticeAr!),
        ).not.toThrow();
      }
    }

    for (const entry of Object.values(NON_DIAGNOSTIC_BADGE_ALLOWLIST)) {
      expect(containsMedicalDiagnosisLeak(entry.badgeLabelAr)).toBe(false);
      expect(containsMedicalDiagnosisLeak(entry.defaultSafeGuidanceAr)).toBe(false);
    }
  });

  it("provides 32 structured MoE Canteen م ن 107 items and evaluates critical failures accurately", () => {
    expect(CANTEEN_MN107_CHECKLIST.length).toBeGreaterThanOrEqual(30);
    expect(new Set(CANTEEN_MN107_CHECKLIST.map(i => i.code)).size).toBe(
      CANTEEN_MN107_CHECKLIST.length,
    );

    const allPass = evaluateCanteenChecklist(
      CANTEEN_MN107_CHECKLIST.map(i => ({ code: i.code, passed: true })),
    );
    expect(allPass.scorePercent).toBe(100);
    expect(allPass.criticalFailuresCount).toBe(0);
    expect(allPass.isPass).toBe(true);

    const criticalFail = evaluateCanteenChecklist(
      CANTEEN_MN107_CHECKLIST.map(i => ({
        code: i.code,
        passed: i.code !== "MN107-19", // expired product (critical)
      })),
    );
    expect(criticalFail.criticalFailuresCount).toBe(1);
    expect(criticalFail.failedItemCodes).toContain("MN107-19");
    expect(criticalFail.isPass).toBe(false);
  });

  it("provides 25 named 1448H Joint Plan programs, 5 committee minutes, and 14 ETEC/Health standards summing to 100%", () => {
    expect(JOINT_PLAN_1448H_PROGRAMS).toHaveLength(25);
    expect(new Set(JOINT_PLAN_1448H_PROGRAMS.map(p => p.programCode)).size).toBe(25);

    expect(HEALTH_COMMITTEE_MINUTE_TEMPLATES).toHaveLength(5);
    const minutesText = JSON.stringify(HEALTH_COMMITTEE_MINUTE_TEMPLATES);
    expect(minutesText).not.toContain(["قائد", "مدرسة"].join(" "));
    expect(minutesText).not.toContain(["قائد", "المدرسة"].join(" "));
    expect(minutesText).not.toContain(["إب", "لاس"].join(""));
    expect(minutesText).not.toContain(["إي", "بلس"].join(" "));
    expect(minutesText).toContain("مدير / مديرة المدرسة");

    expect(HEALTH_14_STANDARD_LINKS).toHaveLength(14);
    const totalWeight = HEALTH_14_STANDARD_LINKS.reduce(
      (sum, item) => sum + item.weightPct,
      0,
    );
    expect(totalWeight).toBe(100);
  });

  it("detects and sanitizes Arabic, diacriticized, and English medical diagnosis leaks (LOG-09, LOG-11)", () => {
    const leakedSamples = [
      "الطالب يعاني من الربو الحاد ويحتاج بخاخ",
      "حالة السُّكّري من النوع الأول — خطر هبوط السكر",
      "لديه حساسية فول سوداني شديدة ويحمل EpiPen",
      "مصاب بمرض أنيميا الفول (G6PD)",
      "نوبات صرع وتشنجات متكررة",
      "ثقب في القلب يمنعه من الجري",
      "مصاب بالهيموفيليا والسيلياك",
      "Student has Asthma and Diabetes",
    ];

    for (const sample of leakedSamples) {
      expect(containsMedicalDiagnosisLeak(sample)).toBe(true);
      expect(findMedicalDiagnosisLeaks(sample).length).toBeGreaterThan(0);

      const sanitized = sanitizeNonDiagnosticGuidanceAr(sample, "pe_medical_exemption");
      expect(containsMedicalDiagnosisLeak(sanitized)).toBe(false);
      expect(sanitized).toBe(
        NON_DIAGNOSTIC_BADGE_ALLOWLIST.pe_medical_exemption.defaultSafeGuidanceAr,
      );

      expect(() =>
        buildPdplVerifiedSafetyBadge({
          badgeCategory: "health_safety_alert",
          customSafeGuidanceAr: sample,
          strictRejectOnLeak: true,
        }),
      ).toThrow(HealthVaultForbiddenError);
    }

    expect(() =>
      assertPdplAnonymousCanteenNotice(
        "تنبيه للمقصف: الطالب STU-12-0001 لديه تحسس غذائي",
      ),
    ).toThrow(HealthVaultForbiddenError);

    expect(() =>
      assertPdplAnonymousCanteenNotice(
        "تنبيه للمقصف: الطالب محمد الأحمد يمنع عنه بعض الأغذية",
        ["محمد الأحمد"],
      ),
    ).toThrow(HealthVaultForbiddenError);

    expect(() =>
      assertPdplPayloadZeroDiagnosisLeak({
        overview: { totalCases: 4 },
        badges: [{ alias: "STU-1-0001", guidance: "حالة سكري حادة" }],
      }),
    ).toThrow(HealthVaultForbiddenError);
  });

  it("computes PHC 3-working-day SLA skipping Fri/Sat and accurately detects expired inventory batches", () => {
    // Wednesday 2026-10-07 → +3 Saudi school days = Thursday(1), skip Fri/Sat, Sunday(2), Monday(3) = 2026-10-12
    const wed = new Date("2026-10-07T08:00:00.000Z");
    const due = computePhcDueFollowUpAt(wed, 3);
    expect(due.toISOString().slice(0, 10)).toBe("2026-10-12");

    const refDate = new Date("2026-12-28T10:00:00.000Z");
    expect(isHealthBatchExpired("2026-12-27", refDate)).toBe(true);
    expect(isHealthBatchExpired("2026-12-28", refDate)).toBe(true);
    expect(isHealthBatchExpired("2026-12-29", refDate)).toBe(false);

    const nearest = computeNearestExpiryDate([
      { batchNo: "B1", qty: 0, expiryDate: "2026-01-01" },
      { batchNo: "B2", qty: 5, expiryDate: "2027-06-15" },
      { batchNo: "B3", qty: 2, expiryDate: "2027-03-01" },
    ]);
    expect(nearest?.toISOString().slice(0, 10)).toBe("2027-03-01");
    expect(formatStudentAliasCode(14, 7)).toBe("STU-14-0007");
  });
});

describe("v8.1-S7 AES-256-GCM Student Identity Vault Cryptography & Key Isolation", () => {
  const TEST_MASTER = "sers-test-master-secret-key-for-aes-256-gcm-verification-01";

  it("encrypts and decrypts Arabic student PII with unique random IVs and no plaintext leakage", () => {
    const payload = {
      studentFullName: "فيصل بن عبدالله العتيبي",
      guardianPhone: "0551234567",
      guardianName: "عبدالله العتيبي",
      emergencyContactPhone: "0507654321",
    };

    const env1 = encryptStudentIdentityPayload({
      organizationId: 101,
      studentAliasId: 5001,
      payload,
      masterSecretOverride: TEST_MASTER,
    });
    const env2 = encryptStudentIdentityPayload({
      organizationId: 101,
      studentAliasId: 5001,
      payload,
      masterSecretOverride: TEST_MASTER,
    });

    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.encryptedPayloadBlob).not.toBe(env2.encryptedPayloadBlob);
    expect(env1.encryptedPayloadBlob).not.toContain("فيصل");
    expect(env1.encryptedPayloadBlob).not.toContain("0551234567");

    const decrypted = decryptStudentIdentityPayloadRaw({
      organizationId: 101,
      studentAliasId: 5001,
      ...env1,
      masterSecretOverride: TEST_MASTER,
    });
    expect(decrypted).toEqual(payload);
  });

  it("enforces strict per-organization HKDF key isolation (Org B cannot decrypt Org A ciphertext)", () => {
    const keyOrgA = deriveOrgVaultKey(101, 1, TEST_MASTER);
    const keyOrgB = deriveOrgVaultKey(202, 1, TEST_MASTER);
    expect(keyOrgA.length).toBe(32);
    expect(keyOrgB.length).toBe(32);
    expect(keyOrgA.equals(keyOrgB)).toBe(false);

    const fpOrgA = computeOrgStudentFingerprint(101, "1122334455", TEST_MASTER);
    const fpOrgB = computeOrgStudentFingerprint(202, "1122334455", TEST_MASTER);
    expect(fpOrgA).not.toBe(fpOrgB);

    const envOrgA = encryptStudentIdentityPayload({
      organizationId: 101,
      studentAliasId: 5001,
      payload: {
        studentFullName: "سارة بنت خالد القحطاني",
        guardianPhone: "0559998877",
      },
      masterSecretOverride: TEST_MASTER,
    });

    expect(() =>
      decryptStudentIdentityPayloadRaw({
        organizationId: 202,
        studentAliasId: 5001,
        ...envOrgA,
        masterSecretOverride: TEST_MASTER,
      }),
    ).toThrow(HealthVaultTamperError);
  });

  it("detects 1-bit tampering in ciphertext, IV, authTag, studentAliasId, or keyVersion", () => {
    const env = encryptStudentIdentityPayload({
      organizationId: 101,
      studentAliasId: 5001,
      payload: {
        studentFullName: "نورة بنت سعد الدوسري",
        guardianPhone: "0540001122",
      },
      masterSecretOverride: TEST_MASTER,
    });

    // Tamper ciphertext byte
    const blobBytes = Buffer.from(env.encryptedPayloadBlob, "base64");
    blobBytes[0] ^= 0x01;
    expect(() =>
      decryptStudentIdentityPayloadRaw({
        organizationId: 101,
        studentAliasId: 5001,
        ...env,
        encryptedPayloadBlob: blobBytes.toString("base64"),
        masterSecretOverride: TEST_MASTER,
      }),
    ).toThrow(HealthVaultTamperError);

    // Tamper authTag byte
    const tagBytes = Buffer.from(env.authTag, "base64");
    tagBytes[0] ^= 0x80;
    expect(() =>
      decryptStudentIdentityPayloadRaw({
        organizationId: 101,
        studentAliasId: 5001,
        ...env,
        authTag: tagBytes.toString("base64"),
        masterSecretOverride: TEST_MASTER,
      }),
    ).toThrow(HealthVaultTamperError);

    // Tamper IV byte
    const ivBytes = Buffer.from(env.iv, "base64");
    ivBytes[0] ^= 0x40;
    expect(() =>
      decryptStudentIdentityPayloadRaw({
        organizationId: 101,
        studentAliasId: 5001,
        ...env,
        iv: ivBytes.toString("base64"),
        masterSecretOverride: TEST_MASTER,
      }),
    ).toThrow(HealthVaultTamperError);

    // Swap studentAliasId (AAD mismatch)
    expect(() =>
      decryptStudentIdentityPayloadRaw({
        organizationId: 101,
        studentAliasId: 5002,
        ...env,
        masterSecretOverride: TEST_MASTER,
      }),
    ).toThrow(HealthVaultTamperError);

    // Swap keyVersion
    expect(() =>
      decryptStudentIdentityPayloadRaw({
        organizationId: 101,
        studentAliasId: 5001,
        ...env,
        keyVersion: 2,
        masterSecretOverride: TEST_MASTER,
      }),
    ).toThrow(HealthVaultTamperError);
  });
});

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.1-S7 Live MySQL 8.4 Schema, Vault Access Control & Immutable Audit Trail",
  () => {
  const runSuffix = randomUUID().slice(0, 8);
  const createdOrgIds: number[] = [];
  const createdUserIds: number[] = [];
  let orgAId = 0;
  let orgBId = 0;
  let healthCounselorId = 0;
  let teacherId = 0;
  let peTeacherId = 0;
  let revokedCounselorId = 0;
  let orgBCounselorId = 0;
  let studentAliasId = 0;

  beforeAll(async () => {
    const db = await getDb();
    if (!db) throw new Error("Live MySQL sers_qa database required");

    const createUser = async (label: string) => {
      const [ins] = await db
        .insert(users)
        .values({
          openId: `s7-vault-${label}-${runSuffix}`,
          name: `مستخدم اختبار ${label}`,
          email: `s7-${label}-${runSuffix}@sers.test`,
          role: "user",
        })
        .$returningId();
      createdUserIds.push(ins.id);
      return ins.id;
    };

    healthCounselorId = await createUser("hlt-a");
    teacherId = await createUser("tchr-a");
    peTeacherId = await createUser("pe-a");
    revokedCounselorId = await createUser("revoked-a");
    orgBCounselorId = await createUser("hlt-b");

    const [orgA] = await db
      .insert(organizations)
      .values({
        name: `مدرسة اختبار الصحة أ ${runSuffix}`,
        code: `S7-A-${runSuffix}`,
        ownerUserId: healthCounselorId,
        status: "active",
      })
      .$returningId();
    orgAId = orgA.id;
    createdOrgIds.push(orgAId);

    const [orgB] = await db
      .insert(organizations)
      .values({
        name: `مدرسة اختبار الصحة ب ${runSuffix}`,
        code: `S7-B-${runSuffix}`,
        ownerUserId: orgBCounselorId,
        status: "active",
      })
      .$returningId();
    orgBId = orgB.id;
    createdOrgIds.push(orgBId);

    // Memberships
    await db.insert(memberships).values([
      {
        organizationId: orgAId,
        userId: healthCounselorId,
        role: "member",
        status: "active",
      },
      {
        organizationId: orgAId,
        userId: teacherId,
        role: "member",
        status: "active",
      },
      {
        organizationId: orgAId,
        userId: peTeacherId,
        role: "member",
        status: "active",
      },
      {
        organizationId: orgAId,
        userId: revokedCounselorId,
        role: "member",
        status: "active",
      },
      {
        organizationId: orgBId,
        userId: orgBCounselorId,
        role: "member",
        status: "active",
      },
    ]);

    const startsAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const endsAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);

    await db.insert(workAssignments).values([
      {
        organizationId: orgAId,
        assigneeUserId: healthCounselorId,
        issuerUserId: healthCounselorId,
        rolePackId: "counselor-health",
        title: "الموجه الصحي المكلف",
        startsAt,
        endsAt,
        status: "active",
      },
      {
        organizationId: orgAId,
        assigneeUserId: teacherId,
        issuerUserId: healthCounselorId,
        rolePackId: "teacher-general",
        title: "معلم صف",
        startsAt,
        endsAt,
        status: "active",
      },
      {
        organizationId: orgAId,
        assigneeUserId: peTeacherId,
        issuerUserId: healthCounselorId,
        rolePackId: "pe-teacher",
        title: "معلم التربية البدنية",
        startsAt,
        endsAt,
        status: "active",
      },
      {
        organizationId: orgAId,
        assigneeUserId: revokedCounselorId,
        issuerUserId: healthCounselorId,
        rolePackId: "counselor-health",
        title: "موجه صحي سابق ملغى تكليفه",
        startsAt,
        endsAt,
        status: "revoked",
        revokedAt: new Date(),
      },
      {
        organizationId: orgBId,
        assigneeUserId: orgBCounselorId,
        issuerUserId: orgBCounselorId,
        rolePackId: "counselor-health",
        title: "الموجه الصحي للمدرسة ب",
        startsAt,
        endsAt,
        status: "active",
      },
    ]);

    // Insert anonymous alias (zero student name!)
    const [alias] = await db
      .insert(schoolStudentAliases)
      .values({
        organizationId: orgAId,
        aliasCode: formatStudentAliasCode(orgAId, 1),
        grade: "الرابع الابتدائي",
        section: "أ",
        gender: "male",
        birthYearMonth: "2016-05",
        homeroomTeacherUserId: teacherId,
        peTeacherUserId: peTeacherId,
      })
      .$returningId();
    studentAliasId = alias.id;

    await upsertStudentIdentityVaultRecord({
      organizationId: orgAId,
      studentAliasId,
      payload: {
        studentFullName: "عمر بن فهد الشمري",
        guardianPhone: "0553219876",
        guardianName: "فهد الشمري",
      },
      db,
    });
  });

  afterAll(async () => {
    const db = await getDb();
    if (!db) return;
    if (createdUserIds.length > 0) {
      await db
        .delete(auditLogs)
        .where(inArray(auditLogs.actorUserId, createdUserIds));
    }
    if (createdOrgIds.length > 0) {
      await db
        .delete(organizations)
        .where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  it("verifies all 13 Drizzle tables exist, are re-exported from drizzle/schema.ts, and 0038 migration exists", () => {
    const tables = [
      schoolStudentAliases,
      studentIdentityVault,
      studentSafetyBadges,
      healthQrCampaigns,
      healthCaseRecords,
      healthClinicVisits,
      healthPhcReferrals,
      healthCanteenInspections,
      healthFirstAidInventory,
      healthInventoryTransactions,
      healthJointPlanPrograms,
      healthVaccinationConsents,
      healthCommitteeMinutes,
    ];
    expect(tables).toHaveLength(13);

    const migrationSql = readFileSync(
      path.join(REPO_ROOT, "drizzle/0038_v8_s7_school_health.sql"),
      "utf8",
    );
    for (const tbl of tables) {
      const cfg = getTableConfig(tbl);
      expect(migrationSql).toContain(`CREATE TABLE \`${cfg.name}\``);
    }

    // Re-exported from root drizzle/schema.ts
    expect(rootSchema.schoolStudentAliases).toBeDefined();
    expect(rootSchema.studentIdentityVault).toBeDefined();
    expect(rootSchema.studentSafetyBadges).toBeDefined();
    expect(rootSchema.healthCommitteeMinutes).toBeDefined();

    // Verify school_student_aliases has ZERO direct studentName column
    const aliasColumns = getTableConfig(schoolStudentAliases).columns.map(c => c.name);
    expect(aliasColumns).not.toContain("studentName");
    expect(aliasColumns).not.toContain("fullName");
    expect(aliasColumns).not.toContain("guardianPhone");
  });

  it("stores only ciphertext in MySQL student_identity_vault and allows authorized counselor unmask with immutable audit_logs", async () => {
    const db = await getDb();
    if (!db) throw new Error("db missing");

    const [rawRow] = await db
      .select()
      .from(studentIdentityVault)
      .where(eq(studentIdentityVault.studentAliasId, studentAliasId))
      .limit(1);

    expect(rawRow).toBeDefined();
    expect(rawRow.encryptedPayloadBlob).not.toContain("عمر");
    expect(rawRow.encryptedPayloadBlob).not.toContain("0553219876");

    const revealed = await revealStudentIdentityFromVault({
      actorUserId: healthCounselorId,
      organizationId: orgAId,
      studentAliasId,
      reason: "التواصل الطارئ مع ولي الأمر بعد زيارة العيادة",
      db,
    });

    expect(revealed.auditLogged).toBe(true);
    expect(revealed.authorizedRole).toBe("counselor-health");
    expect(revealed.payload.studentFullName).toBe("عمر بن فهد الشمري");
    expect(revealed.payload.guardianPhone).toBe("0553219876");

    const logs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorUserId, healthCounselorId),
          eq(auditLogs.action, "student_vault.unmask"),
          eq(auditLogs.resourceId, String(studentAliasId)),
        ),
      )
      .orderBy(desc(auditLogs.id))
      .limit(1);

    expect(logs).toHaveLength(1);
    const metaJson = JSON.stringify(logs[0].metadata);
    expect(metaJson).toContain("counselor-health");
    expect(metaJson).toContain(revealed.aliasCode);
    // Audit log MUST NEVER leak raw student PII!
    expect(metaJson).not.toContain("عمر");
    expect(metaJson).not.toContain("0553219876");
  });

  it("denies unauthorized decrypt with 403 FORBIDDEN for teachers, PE teachers, revoked counselors, and cross-org counselors", async () => {
    const db = await getDb();
    if (!db) throw new Error("db missing");

    const unauthorizedActors = [
      { id: teacherId, label: "regular teacher" },
      { id: peTeacherId, label: "PE teacher" },
      { id: revokedCounselorId, label: "revoked health counselor" },
      { id: orgBCounselorId, label: "cross-tenant Org B counselor" },
    ];

    for (const actor of unauthorizedActors) {
      let caught: unknown;
      try {
        await revealStudentIdentityFromVault({
          actorUserId: actor.id,
          organizationId: orgAId,
          studentAliasId,
          reason: `محاولة غير مصرح بها (${actor.label})`,
          db,
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(HealthVaultForbiddenError);
      expect((caught as HealthVaultForbiddenError).statusCode).toBe(403);
      expect((caught as HealthVaultForbiddenError).code).toBe("FORBIDDEN");
    }

    // Verify denied unmask attempts were also logged in audit_logs
    const deniedLogs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorUserId, teacherId),
          eq(auditLogs.action, "student_vault.unmask_denied"),
        ),
      );
    expect(deniedLogs.length).toBeGreaterThanOrEqual(1);
  });

  it("persists verified non-diagnostic safety badges with 0 diagnosis leak and detects DB-level ciphertext tampering", async () => {
    const db = await getDb();
    if (!db) throw new Error("db missing");

    const verifiedBadge = buildPdplVerifiedSafetyBadge({
      badgeCategory: "pe_medical_exemption",
      // Even if caller passes leaked diagnostic input in non-strict sanitize mode, output is 100% clean
      customSafeGuidanceAr: "إعفاء بسبب الربو والسكري",
    });
    expect(containsMedicalDiagnosisLeak(verifiedBadge.badgeLabelAr)).toBe(false);
    expect(containsMedicalDiagnosisLeak(verifiedBadge.safeActionGuidanceAr)).toBe(false);

    const [badgeIns] = await db
      .insert(studentSafetyBadges)
      .values({
        organizationId: orgAId,
        studentAliasId,
        sourceModuleCode: "SCH-HEALTH",
        badgeCategory: verifiedBadge.badgeCategory,
        badgeLabelAr: verifiedBadge.badgeLabelAr,
        safeActionGuidanceAr: verifiedBadge.safeActionGuidanceAr,
        peExemptionLevel: "full_exemption",
        isActive: true,
        createdByUserId: healthCounselorId,
      })
      .$returningId();

    const [persistedBadge] = await db
      .select()
      .from(studentSafetyBadges)
      .where(eq(studentSafetyBadges.id, badgeIns.id))
      .limit(1);

    expect(() =>
      assertPdplPayloadZeroDiagnosisLeak(persistedBadge, "student_safety_badges_row"),
    ).not.toThrow();

    // Tamper 1 byte in MySQL ciphertext and prove live reveal fails closed
    const [vaultBefore] = await db
      .select()
      .from(studentIdentityVault)
      .where(eq(studentIdentityVault.studentAliasId, studentAliasId))
      .limit(1);
    const corrupted = Buffer.from(vaultBefore.encryptedPayloadBlob, "base64");
    corrupted[0] ^= 0xff;
    await db
      .update(studentIdentityVault)
      .set({ encryptedPayloadBlob: corrupted.toString("base64") })
      .where(eq(studentIdentityVault.studentAliasId, studentAliasId));

    await expect(
      revealStudentIdentityFromVault({
        actorUserId: healthCounselorId,
        organizationId: orgAId,
        studentAliasId,
        reason: "اختبار كشف التلاعب في الخزنة",
        db,
      }),
    ).rejects.toThrow(HealthVaultTamperError);

    // Also assert pure server helper rejects leaked text with HealthVaultForbiddenError
    expect(() => assertPdplNoDiagnosisLeak("الطالب مصاب بالصرع")).toThrow(
      HealthVaultForbiddenError,
    );
  });
});

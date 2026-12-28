import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { memberships, notifications, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import {
  healthCaseRecords,
  healthFirstAidInventory,
  healthPhcReferrals,
  schoolStudentAliases,
  studentIdentityVault,
  studentSafetyBadges,
} from "../drizzle/school-health";
import { schoolModuleRecords, workAssignments } from "../drizzle/school-modules";
import {
  CANTEEN_MN107_CHECKLIST,
  containsMedicalDiagnosisLeak,
  HEALTH_14_STANDARD_LINKS,
  HEALTH_COMMITTEE_MINUTE_CODES,
  JOINT_PLAN_1448H_PROGRAMS,
} from "../shared/school-health-contracts";
import {
  filterSmartDocumentsByDomainOrRole,
  getSmartDocumentByCode,
  SMART_DOCUMENTS_CATALOG_BATCH1,
} from "../shared/smart-documents-catalog";
import { getDb } from "./db";
import { closeBrowser } from "./pdf-renderer";
import { appRouter } from "./routers";
import {
  resetHealthPublicQrRateLimiterForTests,
  schoolHealthRouter,
  setHealthPdfRenderOptionsForTests,
} from "./v8-school-health-router";

function makeCtx(
  user: { id: number; name?: string; role?: "user" | "admin" } | null,
  ip = "10.77.0.1",
) {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s7-hlt-${user.id}`,
          name: user.name ?? `مستخدم ${user.id}`,
          email: null,
          role: user.role ?? "user",
        } as never)
      : null,
    req: {
      ip,
      protocol: "https",
      headers: { host: "sers.edu.sa" },
      socket: { remoteAddress: ip },
    } as never,
    res: { clearCookie: vi.fn(), cookie: vi.fn(), setHeader: vi.fn() } as never,
  };
}

function buildPassingCanteenChecklist() {
  return CANTEEN_MN107_CHECKLIST.map(item => ({
    code: item.code,
    passed: true,
    isCritical: item.isCritical,
  }));
}

function buildSoftFailCanteenChecklist() {
  // 0 critical failures, but enough non-critical failures so scorePercent < 80%
  const nonCriticalCodes = CANTEEN_MN107_CHECKLIST.filter(i => !i.isCritical).map(i => i.code);
  const failSet = new Set(nonCriticalCodes.slice(0, 12));
  return CANTEEN_MN107_CHECKLIST.map(item => ({
    code: item.code,
    passed: !failSet.has(item.code),
    isCritical: item.isCritical,
  }));
}

function buildCriticalFailCanteenChecklist() {
  const firstCritical = CANTEEN_MN107_CHECKLIST.find(i => i.isCritical)!;
  return CANTEEN_MN107_CHECKLIST.map(item => ({
    code: item.code,
    passed: item.code !== firstCritical.code,
    isCritical: item.isCritical,
    ...(item.code === firstCritical.code
      ? { noteAr: "رصد مخالفة حرجة في حفظ الأغذية أثناء الجولة اليومية" }
      : {}),
  }));
}

// ─── 1. Catalog Upgrade Verification (14/14 Live SERS-HLT Smart Docs) ───────

describe("v8.1-S7 Catalog — All 14 SERS-HLT-* Smart Documents Live", () => {
  it("exposes all 14 SERS-HLT-01..14 blueprints as status='live' with zero forbidden terms", () => {
    const healthDocs = filterSmartDocumentsByDomainOrRole({ domain: "health_core" });
    expect(healthDocs).toHaveLength(14);
    expect(SMART_DOCUMENTS_CATALOG_BATCH1).toHaveLength(114);

    for (let i = 1; i <= 14; i += 1) {
      const code = `SERS-HLT-${String(i).padStart(2, "0")}`;
      const doc = getSmartDocumentByCode(code);
      expect(doc, `${code} must exist`).toBeDefined();
      expect(doc!.status).toBe("live");
      expect(doc!.domain).toBe("health_core");
      expect(doc!.fields.length).toBeGreaterThanOrEqual(5);
      expect(doc!.truthSlots.length).toBeGreaterThanOrEqual(5);
    }

    const serialized = JSON.stringify(healthDocs);
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
  });
});

// ─── 2. Live MySQL 8.4 Integration Suite (`sers_qa`) ────────────────────────

const HAS_LIVE_MYSQL = Boolean(process.env.DATABASE_URL);

describe.skipIf(!HAS_LIVE_MYSQL)("v8.1-S7 SCH-HEALTH — Live MySQL 8.4 Integration & PDPL Gates", () => {
  let orgAId = 0;
  let orgBId = 0;

  let principalAId = 0;
  let counselorAId = 0;
  let teacherAId = 0;
  let peTeacherAId = 0;
  let adminBId = 0;

  let intakeCampaignToken = "";
  let intakeCampaignId = 0;
  let vaccCampaignToken = "";
  let studentAliasId1 = 0;
  let studentAliasCode1 = "";
  let studentAliasId2 = 0;
  let studentAliasId3 = 0;
  let canteenEscalatedInspectionId = 0;
  let savedMinuteId = 0;

  const STUDENT_LEGAL_NAME = "فيصل بن خالد الدوسري";
  const GUARDIAN_PHONE = "0559123456";
  const CLINICAL_DIAGNOSIS_NOTE = "ربو مزمن وحساسية فول سوداني شديدة مع قلم ابي بن وحالة سكري";

  const createdSafeLogIds: number[] = [];
  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];
  const tmpDirs: string[] = [];

  function callAs(user: { id: number; name: string } | null, ip = "10.77.1.10") {
    return appRouter.createCaller(makeCtx(user, ip)).schoolHealth;
  }

  beforeAll(async () => {
    resetHealthPublicQrRateLimiterForTests();
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

    const tag = randomUUID().slice(0, 8);

    const [uPrinA] = await db
      .insert(users)
      .values({
        openId: `s7-prin-a-${tag}`,
        name: "أ. سلطان العتيبي",
        email: `s7-prin-a-${tag}@sers.test`,
        role: "user",
      })
      .$returningId();
    const [uCslA] = await db
      .insert(users)
      .values({
        openId: `s7-hlt-a-${tag}`,
        name: "أ. فهد الحربي",
        email: `s7-hlt-a-${tag}@sers.test`,
        role: "user",
      })
      .$returningId();
    const [uTchA] = await db
      .insert(users)
      .values({
        openId: `s7-tch-a-${tag}`,
        name: "أ. سعيد الغامدي",
        email: `s7-tch-a-${tag}@sers.test`,
        role: "user",
      })
      .$returningId();
    const [uPeA] = await db
      .insert(users)
      .values({
        openId: `s7-pe-a-${tag}`,
        name: "أ. ماجد الشهري",
        email: `s7-pe-a-${tag}@sers.test`,
        role: "user",
      })
      .$returningId();
    const [uAdmB] = await db
      .insert(users)
      .values({
        openId: `s7-adm-b-${tag}`,
        name: "أ. تركي الشمري",
        email: `s7-adm-b-${tag}@sers.test`,
        role: "user",
      })
      .$returningId();

    principalAId = uPrinA!.id;
    counselorAId = uCslA!.id;
    teacherAId = uTchA!.id;
    peTeacherAId = uPeA!.id;
    adminBId = uAdmB!.id;
    createdUserIds.push(principalAId, counselorAId, teacherAId, peTeacherAId, adminBId);

    const [insOrgA] = await db
      .insert(organizations)
      .values({ name: `ابتدائية الدرعية النموذجية ${tag}`, status: "active" })
      .$returningId();
    const [insOrgB] = await db
      .insert(organizations)
      .values({ name: `متوسطة العلا الأهلية ${tag}`, status: "active" })
      .$returningId();

    orgAId = insOrgA!.id;
    orgBId = insOrgB!.id;
    createdOrgIds.push(orgAId, orgBId);

    await db.insert(memberships).values([
      { organizationId: orgAId, userId: principalAId, role: "owner", status: "active" },
      { organizationId: orgAId, userId: counselorAId, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacherAId, role: "member", status: "active" },
      { organizationId: orgAId, userId: peTeacherAId, role: "member", status: "active" },
      { organizationId: orgBId, userId: adminBId, role: "owner", status: "active" },
    ]);

    const startsAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const endsAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    await db.insert(workAssignments).values([
      {
        organizationId: orgAId,
        assigneeUserId: counselorAId,
        issuerUserId: principalAId,
        rolePackId: "counselor-health",
        title: "تكليف التوجيه الصحي",
        startsAt,
        endsAt,
        status: "active",
      },
      {
        organizationId: orgAId,
        assigneeUserId: teacherAId,
        issuerUserId: principalAId,
        rolePackId: "teacher-general",
        title: "تكليف معلم صف",
        startsAt,
        endsAt,
        status: "active",
      },
      {
        organizationId: orgAId,
        assigneeUserId: peTeacherAId,
        issuerUserId: principalAId,
        rolePackId: "pe-teacher",
        title: "تكليف معلم التربية البدنية",
        startsAt,
        endsAt,
        status: "active",
      },
    ]);
  });

  afterAll(async () => {
    setHealthPdfRenderOptionsForTests(undefined);
    await closeBrowser().catch(() => {});

    for (const dir of tmpDirs) {
      rmSync(dir, { recursive: true, force: true });
    }

    const db = await getDb();
    if (!db) return;

    if (createdSafeLogIds.length > 0) {
      await db
        .delete(schoolModuleRecords)
        .where(inArray(schoolModuleRecords.id, createdSafeLogIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(notifications).where(inArray(notifications.userId, createdUserIds));
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
    }
    if (createdOrgIds.length > 0) {
      await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  it("mounts schoolHealthRouter on root appRouter when registered", () => {
    expect((appRouter as unknown as Record<string, unknown>).schoolHealth).toBeDefined();
  });

  it("handles 16-condition QR intake -> alias + AES-256-GCM vault + non-diagnostic badge + anonymous canteen allergen alert with ZERO diagnosis leak (LOG-09, LOG-11)", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });
    const teacher = callAs({ id: teacherAId, name: "أ. سعيد الغامدي" });
    const peTeacher = callAs({ id: peTeacherAId, name: "أ. ماجد الشهري" });
    const principal = callAs({ id: principalAId, name: "أ. سلطان العتيبي" });
    const publicCaller = callAs(null, "10.77.2.1");

    const campaign = await counselor.createQrCampaign({
      organizationId: orgAId,
      campaignType: "intake_16_conditions",
      titleAr: "حملة الحصر الصحي السنوية للـ 16 حالة 1448هـ",
      academicYearLabel: "1448هـ",
      allowedGrades: ["الرابع الابتدائي", "الخامس الابتدائي"],
      expiresInDays: 30,
    });
    expect(campaign.publicToken.length).toBeGreaterThanOrEqual(20);
    expect(campaign.publicPath).toBe(`/p/health-intake/${campaign.publicToken}`);
    intakeCampaignToken = campaign.publicToken;
    intakeCampaignId = campaign.id;

    const pubMeta = await publicCaller.getPublicCampaign({ token: intakeCampaignToken });
    expect(pubMeta.conditions).toHaveLength(16);
    expect(pubMeta.pdplAssuranceAr).toContain("AES-256-GCM");

    // Submit QR with HC-04 (severe allergy) + HC-01 (asthma) + HC-02 (diabetes)
    const nonce = `nonce-${randomUUID()}`;
    const intakeRes = await publicCaller.submitHealthIntakeQr({
      token: intakeCampaignToken,
      submissionNonce: nonce,
      studentFullName: STUDENT_LEGAL_NAME,
      guardianName: "خالد الدوسري",
      guardianPhone: GUARDIAN_PHONE,
      grade: "الرابع الابتدائي",
      section: "أ",
      gender: "male",
      birthYearMonth: "2016-04",
      conditionCodes: ["HC-04", "HC-01", "HC-02"],
      clinicalNotesAr: CLINICAL_DIAGNOSIS_NOTE,
      emergencyProtocolAr: "استخدام قلم ابي بن والاتصال بولي الأمر والهلال الأحمر 997",
      hasMedicationAtSchool: true,
      medicationNameAr: "بخاخ طوارئ + قلم ابي بن",
      requestsPeExemption: true,
      guardianConsentAccepted: true,
    });

    expect(intakeRes.ok).toBe(true);
    expect(intakeRes.deduplicated).toBe(false);
    expect(intakeRes.aliasCode).toMatch(new RegExp(`^STU-${orgAId}-\\d{4}$`));
    expect(intakeRes.badgeCreated).toBe(true);
    expect(intakeRes.canteenAlertTriggered).toBe(true);
    expect(intakeRes.pdplEncrypted).toBe(true);
    // Public response NEVER echoes student name, phone, or diagnosis
    const intakeJson = JSON.stringify(intakeRes);
    expect(intakeJson).not.toContain(STUDENT_LEGAL_NAME);
    expect(intakeJson).not.toContain(GUARDIAN_PHONE);
    expect(containsMedicalDiagnosisLeak(intakeJson)).toBe(false);

    studentAliasId1 = intakeRes.studentAliasId;
    studentAliasCode1 = intakeRes.aliasCode;

    // Duplicate nonce is idempotent
    const replay = await publicCaller.submitHealthIntakeQr({
      token: intakeCampaignToken,
      submissionNonce: nonce,
      studentFullName: STUDENT_LEGAL_NAME,
      guardianPhone: GUARDIAN_PHONE,
      grade: "الرابع الابتدائي",
      section: "أ",
      gender: "male",
      conditionCodes: ["HC-04"],
      guardianConsentAccepted: true,
    });
    expect(replay.deduplicated).toBe(true);
    expect(replay.studentAliasId).toBe(studentAliasId1);

    // Verify DB storage: alias has ZERO raw name; vault ciphertext has ZERO plaintext name/phone
    const db = (await getDb())!;
    const [aliasRow] = await db
      .select()
      .from(schoolStudentAliases)
      .where(eq(schoolStudentAliases.id, studentAliasId1))
      .limit(1);
    expect(JSON.stringify(aliasRow)).not.toContain(STUDENT_LEGAL_NAME);
    expect(JSON.stringify(aliasRow)).not.toContain(GUARDIAN_PHONE);

    const [vaultRow] = await db
      .select()
      .from(studentIdentityVault)
      .where(eq(studentIdentityVault.studentAliasId, studentAliasId1))
      .limit(1);
    expect(vaultRow).toBeDefined();
    expect(vaultRow!.encryptedPayloadBlob).not.toContain(STUDENT_LEGAL_NAME);
    expect(vaultRow!.encryptedPayloadBlob).not.toContain(GUARDIAN_PHONE);

    // Verify anonymous canteen allergen notice & notification have ZERO student alias, name, or diagnosis!
    const [caseRow] = await db
      .select()
      .from(healthCaseRecords)
      .where(eq(healthCaseRecords.id, intakeRes.caseRecordId!))
      .limit(1);
    expect(caseRow!.canteenAlertTriggered).toBe(true);
    expect(caseRow!.canteenAnonymousNoticeAr).toBeTruthy();
    expect(caseRow!.canteenAnonymousNoticeAr!).not.toContain(STUDENT_LEGAL_NAME);
    expect(caseRow!.canteenAnonymousNoticeAr!).not.toContain(studentAliasCode1);
    expect(containsMedicalDiagnosisLeak(caseRow!.canteenAnonymousNoticeAr!)).toBe(false);

    const allergenNotifs = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, principalAId),
          eq(notifications.type, "canteen_anonymous_allergen_alert"),
        ),
      );
    expect(allergenNotifs.length).toBeGreaterThanOrEqual(1);
    const notifSerialized = JSON.stringify(allergenNotifs);
    expect(notifSerialized).not.toContain(STUDENT_LEGAL_NAME);
    expect(notifSerialized).not.toContain(studentAliasCode1);
    expect(containsMedicalDiagnosisLeak(notifSerialized)).toBe(false);

    // LOG-09 / LOG-11: Teacher & PE teacher safety badges have ZERO diagnosis fields or terms!
    const teacherBadges = await teacher.listSafetyBadges({ organizationId: orgAId });
    const peBadges = await peTeacher.listSafetyBadges({
      organizationId: orgAId,
      peExemptionOnly: true,
    });
    expect(teacherBadges.length).toBeGreaterThanOrEqual(1);
    expect(peBadges.length).toBeGreaterThanOrEqual(1);
    expect(peBadges[0]!.peExemptionLevel).toBe("full_exemption");
    expect(peBadges[0]!.containsDiagnosis).toBe(false);
    expect(peBadges[0]!.pdplCompliant).toBe(true);

    const badgesJson = JSON.stringify({ teacherBadges, peBadges });
    expect(badgesJson).not.toContain(STUDENT_LEGAL_NAME);
    expect(badgesJson).not.toContain(GUARDIAN_PHONE);
    expect(badgesJson).not.toContain("HC-04");
    expect(badgesJson).not.toContain("HC-01");
    expect(badgesJson).not.toContain("HC-02");
    expect(containsMedicalDiagnosisLeak(badgesJson)).toBe(false);

    // LOG-09 / LOG-11: Principal overview has ZERO diagnoses & ZERO student PII
    const overview = await principal.overview({ organizationId: orgAId });
    expect(overview.pdplAnonymized).toBe(true);
    expect(overview.summary.activeCasesCount).toBe(1);
    expect(overview.summary.activeSafetyBadgesCount).toBeGreaterThanOrEqual(1);
    expect(overview.summary.activeAnonymousCanteenAlertsCount).toBeGreaterThanOrEqual(1);
    expect(overview.liveSmartDocs).toHaveLength(14);
    expect(overview.standardsReadiness).toHaveLength(14);

    const overviewJson = JSON.stringify(overview);
    expect(overviewJson).not.toContain(STUDENT_LEGAL_NAME);
    expect(overviewJson).not.toContain(GUARDIAN_PHONE);
    expect(overviewJson).not.toContain(studentAliasCode1);
    expect(containsMedicalDiagnosisLeak(overviewJson)).toBe(false);

    // LOG-09 / LOG-11: Teacher & PE teacher are STRICTLY FORBIDDEN from clinical cases & vault reveal
    await expect(
      teacher.listClinicalCases({ organizationId: orgAId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      peTeacher.listClinicalCases({ organizationId: orgAId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      teacher.revealStudentIdentity({
        organizationId: orgAId,
        studentAliasId: studentAliasId1,
        reason: "محاولة وصول غير مصرح بها",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      peTeacher.revealStudentIdentity({
        organizationId: orgAId,
        studentAliasId: studentAliasId1,
        reason: "محاولة وصول غير مصرح بها من معلم البدنية",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Authorized health counselor CAN list clinical cases & reveal identity with audit log
    const cases = await counselor.listClinicalCases({ organizationId: orgAId });
    expect(cases).toHaveLength(1);
    expect(cases[0]!.conditionCodesJson).toEqual(expect.arrayContaining(["HC-04", "HC-01", "HC-02"]));
    expect(JSON.stringify(cases)).not.toContain(STUDENT_LEGAL_NAME);

    const revealed = await counselor.revealStudentIdentity({
      organizationId: orgAId,
      studentAliasId: studentAliasId1,
      reason: "التواصل الطارئ مع ولي الأمر لتأكيد خطة العيادة",
    });
    expect(revealed.payload.studentFullName).toBe(STUDENT_LEGAL_NAME);
    expect(revealed.payload.guardianPhone).toBe(GUARDIAN_PHONE);
    expect(revealed.auditLogged).toBe(true);

    // Confirm audit_logs recorded unmask WITHOUT raw name/phone
    const unmaskLogs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorUserId, counselorAId),
          eq(auditLogs.action, "student_vault.unmask"),
        ),
      );
    expect(unmaskLogs.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(unmaskLogs)).not.toContain(STUDENT_LEGAL_NAME);
    expect(JSON.stringify(unmaskLogs)).not.toContain(GUARDIAN_PHONE);

    // Create 2 more students in same grade/section ("الرابع الابتدائي" / "أ") for 72h communicable cluster test
    const s2 = await publicCaller.submitHealthIntakeQr({
      token: intakeCampaignToken,
      studentFullName: "عمر بن ناصر القحطاني",
      guardianPhone: "0551112233",
      grade: "الرابع الابتدائي",
      section: "أ",
      gender: "male",
      conditionCodes: [],
      guardianConsentAccepted: true,
    });
    const s3 = await publicCaller.submitHealthIntakeQr({
      token: intakeCampaignToken,
      studentFullName: "ريان بن سعد المطيري",
      guardianPhone: "0554445566",
      grade: "الرابع الابتدائي",
      section: "أ",
      gender: "male",
      conditionCodes: [],
      guardianConsentAccepted: true,
    });
    studentAliasId2 = s2.studentAliasId;
    studentAliasId3 = s3.studentAliasId;
  });

  it("detects 2-visits-in-7d pattern alert AND 3-communicable-in-72h cluster alert while tracking medicationConsentVerified", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });
    const teacher = callAs({ id: teacherAId, name: "أ. سعيد الغامدي" });

    // Teacher is forbidden from listing clinic visits
    await expect(
      teacher.listClinicVisits({ organizationId: orgAId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const now = Date.now();
    const v1 = await counselor.logClinicVisit({
      organizationId: orgAId,
      studentAliasId: studentAliasId1,
      visitedAt: new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(),
      complaintCategory: "fainting_dizziness",
      severity: "moderate",
      medicationDispensedAr: "مسكن خفيف",
      medicationConsentVerified: false,
      disposition: "clinic_rest",
    });
    expect(v1.medicationConsentVerified).toBe(false);
    expect(v1.medicationConsentWarning).toBe(true);
    expect(v1.triggeredAlerts).toHaveLength(0);

    // 2nd fainting visit within 7 days -> PATTERN_ALERT_MEDICAL!
    const v2 = await counselor.logClinicVisit({
      organizationId: orgAId,
      studentAliasId: studentAliasId1,
      visitedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      complaintCategory: "fainting_dizziness",
      severity: "urgent_emergency",
      medicationConsentVerified: true,
      disposition: "phc_referral",
      guardianNotified: true,
    });
    expect(v2.medicationConsentVerified).toBe(true);
    expect(v2.triggeredAlerts.some(a => a.alertType === "PATTERN_ALERT_MEDICAL")).toBe(true);

    // 3 communicable (fever_infectious) visits in same grade+section within 72h -> CLUSTER_ALERT_INFECTIOUS!
    await counselor.logClinicVisit({
      organizationId: orgAId,
      studentAliasId: studentAliasId1,
      visitedAt: new Date(now - 10 * 60 * 60 * 1000).toISOString(),
      complaintCategory: "fever_infectious",
      severity: "moderate",
    });
    await counselor.logClinicVisit({
      organizationId: orgAId,
      studentAliasId: studentAliasId2,
      visitedAt: new Date(now - 5 * 60 * 60 * 1000).toISOString(),
      complaintCategory: "fever_infectious",
      severity: "moderate",
    });
    const vCluster = await counselor.logClinicVisit({
      organizationId: orgAId,
      studentAliasId: studentAliasId3,
      visitedAt: new Date(now - 30 * 60 * 1000).toISOString(),
      complaintCategory: "fever_infectious",
      severity: "moderate",
    });

    const clusterAlert = vCluster.triggeredAlerts.find(
      a => a.alertType === "CLUSTER_ALERT_INFECTIOUS",
    );
    expect(clusterAlert).toBeDefined();
    expect(clusterAlert!.count).toBeGreaterThanOrEqual(3);
    expect(clusterAlert!.messageAr).toContain("الرابع الابتدائي");
    expect(clusterAlert!.messageAr).not.toContain(studentAliasCode1);
    expect(containsMedicalDiagnosisLeak(clusterAlert!.messageAr)).toBe(false);
  });

  it("tracks PHC referral 3-working-day SLA overdue status and auto-creates PE exemption badge on reply", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });

    // Backdated 8 days ago -> strictly past 3 Saudi working days SLA!
    const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const overdueRef = await counselor.createPhcReferral({
      organizationId: orgAId,
      studentAliasId: studentAliasId2,
      phcCenterNameAr: "مركز الرعاية الصحية الأولية بالدرعية",
      reasonSummaryAr: "متابعة فحص استكشافي وتكرار إعياء",
      issuedAt: oldDate,
    });
    expect(overdueRef.isOverdue).toBe(true);
    expect(overdueRef.effectiveStatus).toBe("overdue_followup");

    const overdueList = await counselor.listPhcReferrals({
      organizationId: orgAId,
      overdueOnly: true,
    });
    expect(overdueList.some(r => r.id === overdueRef.id && r.isOverdue)).toBe(true);

    // Update referral with PHC reply + resultedInPeExemption -> resolves overdue + adds PE badge
    const updated = await counselor.updatePhcReferralStatus({
      organizationId: orgAId,
      referralId: overdueRef.id,
      status: "reply_received",
      feedbackSummaryAr: "تم استلام توصية المركز الصحي بمنح إعفاء بدني مؤقت",
      resultedInPeExemption: true,
    });
    expect(updated.isOverdue).toBe(false);
    expect(updated.status).toBe("reply_received");

    const db = (await getDb())!;
    const badgesForS2 = await db
      .select()
      .from(studentSafetyBadges)
      .where(
        and(
          eq(studentSafetyBadges.organizationId, orgAId),
          eq(studentSafetyBadges.studentAliasId, studentAliasId2),
        ),
      );
    expect(badgesForS2.some(b => b.peExemptionLevel === "full_exemption")).toBe(true);
  });

  it("auto-escalates 2-day consecutive canteen م ن 107 failure into a REAL SAFE-LOG record + principal notifications and enforces UNIQUE(org, date)", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });

    // Day 1: Soft fail (score < 80%, 0 critical) -> operator_warning, consecutiveFailCount = 1, no SAFE-LOG yet
    const day1 = await counselor.submitCanteenInspection({
      organizationId: orgAId,
      inspectionDate: "2026-10-01",
      operatorNameAr: "شركة التغذية المدرسية",
      checklistItems: buildSoftFailCanteenChecklist(),
    });
    expect(day1.isPass).toBe(false);
    expect(day1.criticalFailuresCount).toBe(0);
    expect(day1.consecutiveFailCount).toBe(1);
    expect(day1.escalationStatus).toBe("operator_warning");
    expect(day1.linkedSafeLogRecordId).toBeNull();

    // Duplicate same date -> CONFLICT
    await expect(
      counselor.submitCanteenInspection({
        organizationId: orgAId,
        inspectionDate: "2026-10-01",
        checklistItems: buildPassingCanteenChecklist(),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Day 2: 2nd consecutive fail -> escalated_to_principal + REAL SAFE-LOG record + principal notification!
    const day2 = await counselor.submitCanteenInspection({
      organizationId: orgAId,
      inspectionDate: "2026-10-02",
      operatorNameAr: "شركة التغذية المدرسية",
      checklistItems: buildSoftFailCanteenChecklist(),
      notesAr: "تكرار قصور النظافة لليوم الثاني على التوالي",
    });
    expect(day2.consecutiveFailCount).toBe(2);
    expect(day2.escalationStatus).toBe("escalated_to_principal");
    expect(day2.linkedSafeLogRecordId).toBeTypeOf("number");
    expect(day2.notificationsSentCount).toBeGreaterThanOrEqual(1);
    createdSafeLogIds.push(day2.linkedSafeLogRecordId!);
    canteenEscalatedInspectionId = day2.id;

    // Verify REAL SAFE-LOG record in school_module_records!
    const db = (await getDb())!;
    const [safeLogRow] = await db
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, day2.linkedSafeLogRecordId!),
          eq(schoolModuleRecords.organizationId, orgAId),
          eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
        ),
      )
      .limit(1);
    expect(safeLogRow).toBeDefined();
    expect(safeLogRow!.status).toBe("open");
    expect(safeLogRow!.title).toContain("م ن 107");

    // Verify principal escalation notification in notifications table!
    const escNotifs = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, principalAId),
          eq(notifications.type, "canteen_safelog_escalation"),
          eq(notifications.targetId, String(day2.linkedSafeLogRecordId!)),
        ),
      );
    expect(escNotifs).toHaveLength(1);

    // Day 3: Single-day critical failure also escalates immediately to SAFE-LOG
    const day3 = await counselor.submitCanteenInspection({
      organizationId: orgAId,
      inspectionDate: "2026-10-05",
      operatorNameAr: "شركة التغذية المدرسية",
      checklistItems: buildCriticalFailCanteenChecklist(),
    });
    expect(day3.criticalFailuresCount).toBeGreaterThanOrEqual(1);
    expect(day3.escalationStatus).toBe("escalated_to_principal");
    expect(day3.linkedSafeLogRecordId).toBeTypeOf("number");
    createdSafeLogIds.push(day3.linkedSafeLogRecordId!);
  });

  it("enforces HARD 409 CONFLICT expiry lock on HLT-INV dispense until expired batch is safely disposed", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });

    // 1. Completely expired item -> HARD 409 CONFLICT
    const expiredItem = await counselor.addInventoryItem({
      organizationId: orgAId,
      itemCode: "HLT-EXP-001",
      itemNameAr: "محلول مطهر طبي (منتهي)",
      batches: [{ batchNo: "B-OLD-2022", qty: 10, expiryDate: "2022-05-01" }],
      minStockThreshold: 3,
    });
    expect(expiredItem.isExpired).toBe(true);

    await expect(
      counselor.dispenseInventory({
        organizationId: orgAId,
        inventoryItemId: expiredItem.id,
        batchNo: "B-OLD-2022",
        qty: 1,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Verify quantity was NOT decremented
    const db = (await getDb())!;
    const [afterBlocked] = await db
      .select()
      .from(healthFirstAidInventory)
      .where(eq(healthFirstAidInventory.id, expiredItem.id))
      .limit(1);
    expect(afterBlocked!.totalQty).toBe(10);

    // 2. Mixed item (expired batch + valid future batch -> nearestExpiryDate is expired -> still blocked 409!)
    const mixedItem = await counselor.addInventoryItem({
      organizationId: orgAId,
      itemCode: "HLT-MIX-002",
      itemNameAr: "شاش معقم متعدد الدفعات",
      batches: [
        { batchNo: "B-EXPIRED", qty: 4, expiryDate: "2023-01-15" },
        { batchNo: "B-VALID", qty: 20, expiryDate: "2029-12-31" },
      ],
      minStockThreshold: 5,
    });
    expect(mixedItem.isExpired).toBe(true);

    await expect(
      counselor.dispenseInventory({
        organizationId: orgAId,
        inventoryItemId: mixedItem.id,
        batchNo: "B-VALID",
        qty: 2,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Safe disposal of expired batch clears nearestExpiryDate -> dispensing valid batch now succeeds!
    const disposed = await counselor.restockInventory({
      organizationId: orgAId,
      inventoryItemId: mixedItem.id,
      batchNo: "B-EXPIRED",
      qty: 4,
      expiryDate: "2023-01-15",
      mode: "expired_disposal",
    });
    expect(disposed.totalQty).toBe(20);
    expect(disposed.nearestExpiryDate).toBe("2029-12-31");

    const dispensed = await counselor.dispenseInventory({
      organizationId: orgAId,
      inventoryItemId: mixedItem.id,
      batchNo: "B-VALID",
      qty: 3,
    });
    expect(dispensed.dispensedQty).toBe(3);
    expect(dispensed.totalQty).toBe(17);

    // Restocking with an already-expired batch is rejected
    await expect(
      counselor.restockInventory({
        organizationId: orgAId,
        inventoryItemId: mixedItem.id,
        batchNo: "B-BAD",
        qty: 5,
        expiryDate: "2021-01-01",
        mode: "restock",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("seeds 25 Joint-Plan 1448H programs, handles Vaccination QR, saves 5 committee minutes, and exports <11s KS-07 PDF with 0 diagnosis leaks", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });
    const principal = callAs({ id: principalAId, name: "أ. سلطان العتيبي" });
    const publicCaller = callAs(null, "10.77.3.1");

    // 1. Seed 25 named Joint-Plan 1448H programs
    const seeded = await counselor.seedJointPlan25({
      organizationId: orgAId,
      academicYearLabel: "1448هـ",
    });
    expect(seeded.seededCount).toBe(25);
    expect(seeded.programs).toHaveLength(JOINT_PLAN_1448H_PROGRAMS.length);

    // Update first 3 programs to completed_with_impact
    for (const prog of seeded.programs.slice(0, 3)) {
      const updated = await counselor.updateJointPlanProgram({
        organizationId: orgAId,
        programId: prog.id,
        status: "completed_with_impact",
        targetCount: 120,
        reachedCount: 118,
        preScorePercent: 62,
        postScorePercent: 94,
        impactSummaryAr: "تم تنفيذ البرنامج بنجاح وقياس الأثر الإيجابي على الوعي الصحي المدرسي.",
      });
      expect(updated.status).toBe("completed_with_impact");
    }

    // 2. Vaccination QR campaign + consent submission
    const vaccCamp = await counselor.createQrCampaign({
      organizationId: orgAId,
      campaignType: "vaccination_consent",
      titleAr: "حملة التطعيم الموسمي للإنفلونزا 1448هـ",
      vaccineNameAr: "لقاح الإنفلونزا الموسمية",
      expiresInDays: 20,
    });
    vaccCampaignToken = vaccCamp.publicToken;
    expect(vaccCamp.publicPath).toBe(`/p/vaccination/${vaccCampaignToken}`);

    const vaccSub = await publicCaller.submitVaccinationConsentQr({
      token: vaccCampaignToken,
      submissionNonce: `vacc-${randomUUID()}`,
      studentFullName: "زياد بن فهد العلي",
      guardianPhone: "0558889900",
      grade: "الخامس الابتدائي",
      section: "ب",
      decision: "consented",
      guardianAcknowledgedPdpl: true,
    });
    expect(vaccSub.ok).toBe(true);
    expect(vaccSub.decision).toBe("consented");
    expect(vaccSub.pdplEncrypted).toBe(true);

    const vaccList = await counselor.listVaccinationConsents({
      organizationId: orgAId,
      campaignId: vaccCamp.id,
    });
    expect(vaccList.counts.consented).toBe(1);
    expect(JSON.stringify(vaccList)).not.toContain("زياد بن فهد العلي");

    // 3. Save all 5 Health Committee Minutes (`HCM-01..HCM-05`)
    for (let i = 0; i < HEALTH_COMMITTEE_MINUTE_CODES.length; i += 1) {
      const code = HEALTH_COMMITTEE_MINUTE_CODES[i]!;
      const saved = await counselor.saveCommitteeMinute({
        organizationId: orgAId,
        academicYearLabel: "1448هـ",
        minuteCode: code,
        meetingDate: `2026-10-${String(10 + i).padStart(2, "0")}`,
        attendees: [
          { name: "أ. سلطان العتيبي", roleAr: "مدير المدرسة", attended: true },
          { name: "أ. فهد الحربي", roleAr: "الموجه الصحي", attended: true },
        ],
        agendaItems: ["مراجعة برامج الخطة المشتركة 1448هـ", "متابعة جاهزية العيادة والمقصف"],
        decisions: ["اعتماد الجدول الزمني للتنفيذ وتوثيق الشواهد وفق المعايير الـ 14"],
        status: "approved",
      });
      if (i === 0) savedMinuteId = saved.id;
    }

    const minutesRes = await principal.listCommitteeMinutes({
      organizationId: orgAId,
      academicYearLabel: "1448هـ",
    });
    expect(minutesRes.minutes).toHaveLength(5);

    // 4. Export KS-07 11-Second Executive Health PDF via REAL Puppeteer & verify <11s + 0 diagnosis leaks via pdftotext!
    const t0 = Date.now();
    const ks07Pdf = await principal.exportElevenSecondReportPdf({
      organizationId: orgAId,
      academicYearLabel: "1448هـ",
    });
    const wallMs = Date.now() - t0;
    expect(ks07Pdf.mimeType).toBe("application/pdf");
    expect(ks07Pdf.pdplVerified).toBe(true);
    expect(ks07Pdf.elapsedMs).toBeLessThan(11_000);
    expect(wallMs).toBeLessThan(11_000);

    const pdfBytes = Buffer.from(ks07Pdf.pdfBase64, "base64");
    expect(pdfBytes.subarray(0, 5).toString("utf8")).toBe("%PDF-");

    // Verify extracted text via pdftotext contains ZERO student names, phones, or diagnoses!
    const dir = mkdtempSync(path.join(tmpdir(), "s7-api-pdf-"));
    tmpDirs.push(dir);
    const pdfPath = path.join(dir, "ks07.pdf");
    writeFileSync(pdfPath, pdfBytes);
    const extractedText = execFileSync("pdftotext", [pdfPath, "-"], { encoding: "utf8" });
    expect(extractedText.length).toBeGreaterThan(100);
    expect(extractedText).not.toContain(STUDENT_LEGAL_NAME);
    expect(extractedText).not.toContain(GUARDIAN_PHONE);
    expect(extractedText).not.toContain(studentAliasCode1);
    expect(containsMedicalDiagnosisLeak(extractedText)).toBe(false);

    // 5. Export Canteen 107 PDF, Committee Minute PDF & QR Poster PDF
    const canteenPdf = await counselor.exportCanteen107Pdf({
      organizationId: orgAId,
      inspectionId: canteenEscalatedInspectionId,
    });
    expect(Buffer.from(canteenPdf.pdfBase64, "base64").subarray(0, 5).toString("utf8")).toBe(
      "%PDF-",
    );

    const minutePdf = await counselor.exportCommitteeMinutePdf({
      organizationId: orgAId,
      minuteId: savedMinuteId,
    });
    expect(Buffer.from(minutePdf.pdfBase64, "base64").subarray(0, 5).toString("utf8")).toBe(
      "%PDF-",
    );

    const posterPdf = await counselor.exportQrPosterPdf({
      organizationId: orgAId,
      campaignId: intakeCampaignId,
    });
    expect(posterPdf.qrUrl).toContain(`/p/health-intake/${intakeCampaignToken}`);
    expect(Buffer.from(posterPdf.pdfBase64, "base64").subarray(0, 5).toString("utf8")).toBe(
      "%PDF-",
    );
  }, 30_000);

  it("blocks all cross-tenant IDOR attempts from Org B against Org A resources", async () => {
    const adminB = callAs({ id: adminBId, name: "أ. تركي الشمري" });

    // Org B cannot read any Org A endpoints
    await expect(adminB.overview({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(adminB.listSafetyBadges({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(adminB.listClinicalCases({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(adminB.listClinicVisits({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(adminB.listPhcReferrals({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(adminB.listCanteenInspections({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(adminB.listInventory({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(adminB.listJointPlan({ organizationId: orgAId })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    // Org B passing its OWN organizationId with Org A's resource IDs -> NOT_FOUND / FORBIDDEN (no cross-tenant IDOR!)
    await expect(
      adminB.revealStudentIdentity({
        organizationId: orgBId,
        studentAliasId: studentAliasId1,
        reason: "محاولة اختراق عبر المدارس",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      adminB.logClinicVisit({
        organizationId: orgBId,
        studentAliasId: studentAliasId1,
        complaintCategory: "headache_dehydration",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      adminB.exportCanteen107Pdf({
        organizationId: orgBId,
        inspectionId: canteenEscalatedInspectionId,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      adminB.exportQrPosterPdf({
        organizationId: orgBId,
        campaignId: intakeCampaignId,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      adminB.exportCommitteeMinutePdf({
        organizationId: orgBId,
        minuteId: savedMinuteId,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("triggers anonymous canteen alerts for HC-07 & HC-10, detects 2-injury safeguarding pattern, blocks diagnosis leak in triage, and rate-limits public QR endpoints", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });
    const publicCaller = callAs(null, "10.77.9.99");

    // HC-07 & HC-10 anonymous canteen allergen notices with ZERO student alias/name/diagnosis
    const g6pdIntake = await publicCaller.submitHealthIntakeQr({
      token: intakeCampaignToken,
      studentFullName: "نايف بن سعود الزهراني",
      guardianPhone: "0553216549",
      grade: "الخامس الابتدائي",
      section: "أ",
      conditionCodes: ["HC-07", "HC-10"],
      guardianConsentAccepted: true,
    });
    expect(g6pdIntake.canteenAlertTriggered).toBe(true);

    const db = (await getDb())!;
    const [g6pdCase] = await db
      .select()
      .from(healthCaseRecords)
      .where(eq(healthCaseRecords.id, g6pdIntake.caseRecordId!))
      .limit(1);
    expect(g6pdCase!.canteenAnonymousNoticeAr).toBeTruthy();
    expect(g6pdCase!.canteenAnonymousNoticeAr!).not.toContain("نايف بن سعود الزهراني");
    expect(g6pdCase!.canteenAnonymousNoticeAr!).not.toContain(g6pdIntake.aliasCode);
    expect(g6pdCase!.canteenAnonymousNoticeAr!).toContain(" | ");
    expect(containsMedicalDiagnosisLeak(g6pdCase!.canteenAnonymousNoticeAr!)).toBe(false);

    // Triage rejects medical diagnosis leak in non-diagnostic badge guidance
    await expect(
      counselor.triageClinicalCase({
        organizationId: orgAId,
        caseId: g6pdIntake.caseRecordId!,
        triageStatus: "verified_active",
        badgeCategory: "health_safety_alert",
        safeActionGuidanceAr: "الطالب مصاب بأنيميا الفول والسيلياك",
      }),
    ).rejects.toThrow(/PDPL|FORBIDDEN/i);

    // Advisory 2: Transitioning triageStatus to resolved without badge fields deactivates linked badge
    await counselor.triageClinicalCase({
      organizationId: orgAId,
      caseId: g6pdIntake.caseRecordId!,
      triageStatus: "resolved",
    });
    const [deactivatedBadge] = await db
      .select()
      .from(studentSafetyBadges)
      .where(
        and(
          eq(studentSafetyBadges.organizationId, orgAId),
          eq(studentSafetyBadges.sourceRecordId, g6pdIntake.caseRecordId!),
        ),
      )
      .limit(1);
    expect(deactivatedBadge?.isActive).toBe(false);

    // 2 injury visits within 7 days -> PATTERN_ALERT_SAFEGUARDING
    const now = Date.now();
    await counselor.logClinicVisit({
      organizationId: orgAId,
      studentAliasId: g6pdIntake.studentAliasId,
      visitedAt: new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString(),
      complaintCategory: "injury_yard",
      severity: "mild",
    });
    const injury2 = await counselor.logClinicVisit({
      organizationId: orgAId,
      studentAliasId: g6pdIntake.studentAliasId,
      visitedAt: new Date(now - 60 * 60 * 1000).toISOString(),
      complaintCategory: "injury_classroom",
      severity: "moderate",
    });
    expect(
      injury2.triggeredAlerts.some(a => a.alertType === "PATTERN_ALERT_SAFEGUARDING"),
    ).toBe(true);

    // Public QR rate limiter enforces TOO_MANY_REQUESTS on burst
    const burstCaller = callAs(null, "10.77.250.250");
    let gotRateLimited = false;
    for (let i = 0; i < 45; i += 1) {
      try {
        await burstCaller.getPublicCampaign({ token: intakeCampaignToken });
      } catch (err) {
        if ((err as { code?: string })?.code === "TOO_MANY_REQUESTS") {
          gotRateLimited = true;
          break;
        }
        throw err;
      }
    }
    expect(gotRateLimited).toBe(true);
  });

  it("enforces VETO fixes B1 (no client date bypass), B2 (cross-org clinicVisitId NOT_FOUND), and B3 (PDPL inventory isolation & overview resilience with expiring insulin)", async () => {
    const counselor = callAs({ id: counselorAId, name: "أ. فهد الحربي" });
    const teacher = callAs({ id: teacherAId, name: "أ. سعيد الغامدي" });
    const principal = callAs({ id: principalAId, name: "أ. سلطان العتيبي" });
    const adminB = callAs({ id: adminBId, name: "أ. تركي الشمري" });

    // B3: Add student-specific expiring emergency medication ("إنسولين") AND general clinic item with clinical term ("بخاخ ربو")
    const insulinItem = await counselor.addInventoryItem({
      organizationId: orgAId,
      itemCode: "HLT-STU-INS-01",
      itemNameAr: "قلم إنسولين طارئ للطالب",
      batches: [{ batchNo: "INS-EXP-01", qty: 2, expiryDate: "2022-01-01" }],
      minStockThreshold: 1,
      studentAliasId: studentAliasId1,
    });
    const generalClinicalItem = await counselor.addInventoryItem({
      organizationId: orgAId,
      itemCode: "HLT-GEN-AST-02",
      itemNameAr: "بخاخ ربو احتياطي للعيادة",
      batches: [{ batchNo: "AST-VALID-01", qty: 5, expiryDate: "2029-06-01" }],
      minStockThreshold: 1,
    });

    // B1: Client-supplied referenceDateIso ("2000-01-01") CANNOT bypass 409 CONFLICT expiry lock!
    await expect(
      counselor.dispenseInventory({
        organizationId: orgAId,
        inventoryItemId: insulinItem.id,
        batchNo: "INS-EXP-01",
        qty: 1,
        referenceDateIso: "2000-01-01",
      } as never),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // B2: Cross-org clinicVisitId in dispenseInventory MUST return NOT_FOUND
    const orgAVisits = await counselor.listClinicVisits({ organizationId: orgAId, limit: 1 });
    expect(orgAVisits.length).toBeGreaterThanOrEqual(1);
    const orgAVisitId = orgAVisits[0]!.id;

    const orgBItem = await adminB.addInventoryItem({
      organizationId: orgBId,
      itemCode: "HLT-ORGB-01",
      itemNameAr: "شاش معقم للمدرسة ب",
      batches: [{ batchNo: "B-ORGB-01", qty: 10, expiryDate: "2029-12-31" }],
    });

    await expect(
      adminB.dispenseInventory({
        organizationId: orgBId,
        inventoryItemId: orgBItem.id,
        batchNo: "B-ORGB-01",
        qty: 1,
        clinicVisitId: orgAVisitId,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // B3 (listInventory): Non-clinical teacher NEVER sees studentAliasId rows or clinical drug names!
    const teacherInventory = await teacher.listInventory({ organizationId: orgAId });
    expect(teacherInventory.some(i => i.id === insulinItem.id)).toBe(false);
    expect(teacherInventory.every(i => i.studentAliasId === null)).toBe(true);
    const teacherGeneralRow = teacherInventory.find(i => i.id === generalClinicalItem.id);
    expect(teacherGeneralRow).toBeDefined();
    expect(teacherGeneralRow!.itemNameAr).toBe("مستلزم طوارئ طبي مقيد (عيادة المدرسة)");
    expect(containsMedicalDiagnosisLeak(JSON.stringify(teacherInventory))).toBe(false);

    // Clinical counselor DOES see student-specific items
    const counselorInventory = await counselor.listInventory({ organizationId: orgAId });
    expect(counselorInventory.some(i => i.id === insulinItem.id)).toBe(true);

    // B3 (overview + KS-07 PDF): Must succeed cleanly (NO 403 DoS!) even with expiring "إنسولين" item, with ZERO diagnosis leak!
    const overviewAfterInsulin = await principal.overview({ organizationId: orgAId });
    const expiringInsulinEntry = overviewAfterInsulin.expiringBatches.find(
      b => b.inventoryItemId === insulinItem.id,
    );
    expect(expiringInsulinEntry).toBeDefined();
    expect(expiringInsulinEntry!.itemNameAr).toBe("مستلزم طوارئ طبي مقيد (عيادة المدرسة)");
    expect(containsMedicalDiagnosisLeak(JSON.stringify(overviewAfterInsulin))).toBe(false);
  });
});

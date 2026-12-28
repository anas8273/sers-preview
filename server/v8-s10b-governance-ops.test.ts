import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import {
  orgCryptoShredEvents,
  orgGovernancePolicies,
  orgSetupWizardProgress,
} from "../drizzle/launch-commerce";
import {
  classroomVisitObservations,
  parentDisclosurePackets,
  visitSimulationRuns,
} from "../drizzle/launch-ops";
import {
  timingDutyRosters,
  timingSafeDrills,
  timingTimetables,
} from "../drizzle/sch-timing";
import { auditLogs, users } from "../drizzle/schema";
import {
  schoolStudentAliases,
  studentIdentityVault,
} from "../drizzle/school-health";
import { workAssignments } from "../drizzle/school-modules";
import {
  AI_OPT_OUT_SCOPES,
  CRYPTO_SHRED_CONFIRM_PHRASE,
  EXPORT_FORMATS,
  SETUP_WIZARD_STEP_IDS_6,
  SETUP_WIZARD_STEPS_6,
  SETUP_WIZARD_TOTAL_MINUTES,
  VACATION_MODES,
} from "../shared/launch-commerce-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  computeSetupWizardMetrics,
  deepRedactTenantExportValue,
  ENTERPRISE_OPS_AUDIT_ACTIONS,
  ENTERPRISE_OPS_OWNER_REQUIRED_CODE,
  ENTERPRISE_OPS_SHRED_PHRASE_MISMATCH_CODE,
  escapeExcelSafeCsvCell,
  evaluateSchoolVacationWindow,
  isExactCryptoShredConfirmPhrase,
  isOrgOrUserAiOptedOut,
  resetEnterpriseOpsRateLimitersForTests,
  serializeTenantPortabilityBundle,
  TENANT_EXPORT_EXCLUDED_DATASETS,
  TENANT_PORTABILITY_SCHEMA_VERSION,
  type TenantPortabilityBundleDocument,
} from "./v8-enterprise-ops-router";
import {
  computeOrgStudentFingerprint,
  decryptStudentIdentityPayloadRaw,
  HealthVaultTamperError,
  revealStudentIdentityFromVault,
  upsertStudentIdentityVaultRecord,
} from "./v8-health-vault";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.102.4.20",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s10b-gov-${user.id}`,
          name: user.name,
          email: `s10b-gov-${user.id}@sers.test`,
          loginMethod: "standalone",
          role: user.role ?? "user",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        } as TrpcContext["user"])
      : null,
    req: {
      ip,
      protocol: "https",
      headers: { host: "sers.edu.sa" },
      socket: { remoteAddress: ip },
    } as unknown as TrpcContext["req"],
    res: {
      clearCookie: () => undefined,
      setHeader: () => undefined,
    } as unknown as TrpcContext["res"],
  };
}

function callEnterpriseOps(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).enterpriseOps;
}

// ─── 1. Hermetic Unit Tests (Zero DB dependency) ─────────────────────────────

describe("v8.1-S10b GOVERNANCE-OPS — Hermetic Contracts, Vacation Window, Portability & Wizard Math", () => {
  it("enforces exact Arabic confirmation phrase and zero forbidden Saudi terminology", () => {
    expect(CRYPTO_SHRED_CONFIRM_PHRASE).toBe("إتلاف مفاتيح المدرسة نهائياً");
    expect(isExactCryptoShredConfirmPhrase("إتلاف مفاتيح المدرسة نهائياً")).toBe(true);
    expect(isExactCryptoShredConfirmPhrase("  إتلاف مفاتيح المدرسة نهائياً  ")).toBe(true);
    expect(isExactCryptoShredConfirmPhrase("إتلاف مفاتيح المدرسة")).toBe(false);
    expect(isExactCryptoShredConfirmPhrase("حذف حسابي")).toBe(false);
    expect(isExactCryptoShredConfirmPhrase("")).toBe(false);

    expect(AI_OPT_OUT_SCOPES).toEqual(["organization", "user"]);
    expect(VACATION_MODES).toEqual(["off", "scheduled", "active"]);
    expect(EXPORT_FORMATS).toEqual(["json", "csv"]);
    expect(SETUP_WIZARD_STEP_IDS_6).toHaveLength(6);
    expect(SETUP_WIZARD_STEPS_6).toHaveLength(6);
    expect(
      SETUP_WIZARD_STEPS_6.reduce((sum, s) => sum + s.estimatedMinutes, 0),
    ).toBe(SETUP_WIZARD_TOTAL_MINUTES);

    const serialized = JSON.stringify({
      SETUP_WIZARD_STEPS_6,
      CRYPTO_SHRED_CONFIRM_PHRASE,
    });
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
  });

  it("evaluates S-05 Saudi School Vacation Mode windows accurately in Asia/Riyadh (UTC+3)", () => {
    const offState = evaluateSchoolVacationWindow(
      { vacationModeEnabled: false },
      "2027-01-10",
    );
    expect(offState.mode).toBe("off");
    expect(offState.isActiveNow).toBe(false);
    expect(offState.remindersPaused).toBe(false);
    expect(offState.slaEscalationsPaused).toBe(false);
    expect(offState.emergencyAndReadOnlyAvailable).toBe(true);

    const holidayPolicy = {
      vacationModeEnabled: true,
      vacationStartDateIso: "2027-01-08",
      vacationEndDateIso: "2027-01-16",
      vacationLabelAr: "إجازة منتصف العام الدراسي",
      pauseNonCriticalReminders: true,
      pauseSlaEscalations: true,
    };

    // Scheduled before start
    const scheduled = evaluateSchoolVacationWindow(holidayPolicy, "2027-01-01");
    expect(scheduled.mode).toBe("scheduled");
    expect(scheduled.isScheduledUpcoming).toBe(true);
    expect(scheduled.daysUntilStart).toBe(7);
    expect(scheduled.remindersPaused).toBe(false);
    expect(scheduled.slaEscalationsPaused).toBe(false);

    // Active mid-window
    const activeMid = evaluateSchoolVacationWindow(holidayPolicy, "2027-01-10");
    expect(activeMid.mode).toBe("active");
    expect(activeMid.isActiveNow).toBe(true);
    expect(activeMid.daysRemaining).toBe(7);
    expect(activeMid.remindersPaused).toBe(true);
    expect(activeMid.slaEscalationsPaused).toBe(true);
    expect(activeMid.emergencyAndReadOnlyAvailable).toBe(true);

    // Active on final inclusive day
    const activeEnd = evaluateSchoolVacationWindow(holidayPolicy, "2027-01-16");
    expect(activeEnd.mode).toBe("active");
    expect(activeEnd.daysRemaining).toBe(1);

    // UTC+3 Asia/Riyadh midnight boundary: 2027-01-07T21:30:00Z === 2027-01-08T00:30:00+03:00
    const riyadhMidnight = evaluateSchoolVacationWindow(
      holidayPolicy,
      new Date("2027-01-07T21:30:00Z"),
    );
    expect(riyadhMidnight.todayRiyadhIso).toBe("2027-01-08");
    expect(riyadhMidnight.mode).toBe("active");
    expect(riyadhMidnight.remindersPaused).toBe(true);

    // Ended after end date
    const ended = evaluateSchoolVacationWindow(holidayPolicy, "2027-01-17");
    expect(ended.mode).toBe("off");
    expect(ended.hasEnded).toBe(true);
    expect(ended.remindersPaused).toBe(false);
    expect(ended.slaEscalationsPaused).toBe(false);
  });

  it("deep-redacts sensitive keys, PII, and diagnoses and generates UTF-8 BOM Excel-safe CSV + SHA-256", () => {
    const dirty = {
      id: 7,
      title: "تقرير 1023456789 جوال 0551234567 آيبان SA4420000001234567891234",
      clinicalNote: "تشخيص صرع حاد",
      notes: "ملاحظة تحتوي على السكري المزمن",
      passwordHash: "scrypt$secret",
      encryptedPayloadBlob: "ZmFrZQ==",
      authTag: "dGFn",
      iv: "aXY=",
      actionToken: "ppl_secret_token",
      signatureDataUrl: "data:image/png;base64,AAA",
    };

    const redacted = deepRedactTenantExportValue(dirty) as Record<string, unknown>;
    expect(redacted.passwordHash).toBeUndefined();
    expect(redacted.encryptedPayloadBlob).toBeUndefined();
    expect(redacted.authTag).toBeUndefined();
    expect(redacted.iv).toBeUndefined();
    expect(redacted.actionToken).toBeUndefined();
    expect(redacted.signatureDataUrl).toBeUndefined();
    expect(redacted.clinicalNote).toBeUndefined();
    expect(String(redacted.title)).not.toContain("1023456789");
    expect(String(redacted.title)).not.toContain("0551234567");
    expect(String(redacted.title)).not.toContain("SA4420000001234567891234");
    expect(String(redacted.notes)).toBe("[REDACTED_CLINICAL_TEXT]");

    // Formula-injection safety in Excel CSV cells
    expect(escapeExcelSafeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeExcelSafeCsvCell("+1+1")).toBe("'+1+1");
    expect(escapeExcelSafeCsvCell("@SUM(A1:A5)")).toBe("'@SUM(A1:A5)");

    const sampleBundle: TenantPortabilityBundleDocument = {
      schema: TENANT_PORTABILITY_SCHEMA_VERSION,
      generatedAt: "2026-12-28T12:00:00.000Z",
      organizationId: 99,
      organizationName: "مدرسة الدرعية الابتدائية",
      legalBasisAr: "تصدير PDPL",
      excludedDatasets: [...TENANT_EXPORT_EXCLUDED_DATASETS],
      totalRows: 1,
      sections: [
        {
          key: "work_items",
          titleAr: "الأعمال والتقارير المدرسية",
          rowCount: 1,
          truncated: false,
          rows: [{ id: 1, title: "خطة تشغيلية 1448", status: "approved" }],
        },
      ],
    };

    const csvArtifact = serializeTenantPortabilityBundle(sampleBundle, "csv");
    expect(csvArtifact.hasUtf8Bom).toBe(true);
    expect(csvArtifact.mimeType).toContain("text/csv");
    const decodedBytes = Buffer.from(csvArtifact.base64, "base64");
    expect(decodedBytes[0]).toBe(0xef);
    expect(decodedBytes[1]).toBe(0xbb);
    expect(decodedBytes[2]).toBe(0xbf);
    expect(csvArtifact.sha256).toBe(
      createHash("sha256").update(decodedBytes).digest("hex"),
    );
    expect(decodedBytes.toString("utf8")).toContain("خطة تشغيلية 1448");
  });

  it("computes 30-Minute School Setup Wizard completion %, remaining minutes & next step cleanly", () => {
    const initial = computeSetupWizardMetrics([]);
    expect(initial.completionPercent).toBe(0);
    expect(initial.estimatedMinutesRemaining).toBe(30);
    expect(initial.isCompleted).toBe(false);
    expect(initial.nextRecommendedStepId).toBe("school_profile");

    const partial = computeSetupWizardMetrics([
      "school_profile",
      "pdpl_ai_policy",
      "school_profile",
      "nonexistent_step",
    ]);
    expect(partial.completedCount).toBe(2);
    expect(partial.completionPercent).toBe(33);
    expect(partial.completedMinutes).toBe(10);
    expect(partial.estimatedMinutesRemaining).toBe(20);
    expect(partial.nextRecommendedStepId).toBe("roles_structure");

    const done = computeSetupWizardMetrics([...SETUP_WIZARD_STEP_IDS_6]);
    expect(done.completionPercent).toBe(100);
    expect(done.estimatedMinutesRemaining).toBe(0);
    expect(done.isCompleted).toBe(true);
    expect(done.nextRecommendedStepId).toBeNull();
  });
});

// ─── 2. Live MySQL 8.4 (`sers_qa`) Integration & Security Suite ──────────────

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.1-S10b GOVERNANCE-OPS — Live MySQL 8.4 Integration (S-03 Crypto-Shredding, S-04 AI Opt-Out, S-05 Vacation, S-06 Portability, Setup Wizard & IDOR)",
  () => {
    const runTag = randomUUID().slice(0, 8);
    let orgAId = 0;
    let orgBId = 0;
    let ownerA = { id: 0, name: "مالك مدرسة أ" };
    let principalA = { id: 0, name: "مدير مدرسة أ" };
    let teacherA = { id: 0, name: "معلم مدرسة أ" };
    let suspendedA = { id: 0, name: "عضو موقوف أ" };
    let ownerB = { id: 0, name: "مالك مدرسة ب" };
    let studentAliasAId = 0;
    let studentAliasBId = 0;

    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      const insertUser = async (suffix: string, name: string) => {
        const [res] = await db.insert(users).values({
          openId: `s10b-gov-${runTag}-${suffix}`,
          name,
          email: `s10b-gov-${runTag}-${suffix}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        const id = Number(res.insertId);
        createdUserIds.push(id);
        return { id, name };
      };

      ownerA = await insertUser("ownerA", "سعود مالك أ");
      principalA = await insertUser("principalA", "فهد مدير أ");
      teacherA = await insertUser("teacherA", "خالد معلم أ");
      suspendedA = await insertUser("suspendedA", "سالم موقوف أ");
      ownerB = await insertUser("ownerB", "ناصر مالك ب");

      const [resOrgA] = await db.insert(organizations).values({
        name: `مدرسة النخبة أ ${runTag}`,
        status: "active",
      });
      orgAId = Number(resOrgA.insertId);
      createdOrgIds.push(orgAId);

      const [resOrgB] = await db.insert(organizations).values({
        name: `مدرسة البيان ب ${runTag}`,
        status: "active",
      });
      orgBId = Number(resOrgB.insertId);
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: ownerA.id, role: "owner", status: "active" },
        { organizationId: orgAId, userId: principalA.id, role: "member", status: "active" },
        { organizationId: orgAId, userId: teacherA.id, role: "member", status: "active" },
        { organizationId: orgAId, userId: suspendedA.id, role: "owner", status: "suspended" },
        { organizationId: orgBId, userId: ownerB.id, role: "owner", status: "active" },
      ]);

      // Assign active `principal` role pack to principalA
      await db.insert(workAssignments).values({
        organizationId: orgAId,
        assigneeUserId: principalA.id,
        issuerUserId: ownerA.id,
        rolePackId: "principal",
        title: "مدير المدرسة",
        status: "active",
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 30 * 86_400_000),
      });

      // Seed real encrypted student identities in BOTH Org A and Org B
      const [aliasARes] = await db.insert(schoolStudentAliases).values({
        organizationId: orgAId,
        aliasCode: `STU-A-${runTag}`,
        grade: "الصف الخامس",
        section: "أ",
        gender: "male",
        noorHashFingerprint: computeOrgStudentFingerprint(orgAId, `1099001122-${runTag}`),
        status: "active",
      });
      studentAliasAId = Number(aliasARes.insertId);

      await upsertStudentIdentityVaultRecord({
        organizationId: orgAId,
        studentAliasId: studentAliasAId,
        payload: {
          studentFullName: "أحمد عبد الله العتيبي",
          guardianPhone: "0501234567",
          guardianName: "عبد الله العتيبي",
        },
        db,
      });

      const [aliasBRes] = await db.insert(schoolStudentAliases).values({
        organizationId: orgBId,
        aliasCode: `STU-B-${runTag}`,
        grade: "الصف السادس",
        section: "ب",
        gender: "female",
        noorHashFingerprint: computeOrgStudentFingerprint(orgBId, `1088776655-${runTag}`),
        status: "active",
      });
      studentAliasBId = Number(aliasBRes.insertId);

      await upsertStudentIdentityVaultRecord({
        organizationId: orgBId,
        studentAliasId: studentAliasBId,
        payload: {
          studentFullName: "سارة محمد القحطاني",
          guardianPhone: "0559876543",
          guardianName: "محمد القحطاني",
        },
        db,
      });

      // Seed operational datasets in Org A for S-06 Tenant Portability Export
      await db.insert(workItems).values({
        creatorUserId: ownerA.id,
        ownerType: "organization",
        ownerOrganizationId: orgAId,
        type: "report",
        title: `تقرير الخطة التشغيلية أ ${runTag}`,
        status: "approved",
      });

      await db.insert(timingTimetables).values({
        organizationId: orgAId,
        titleAr: `جدول الفصل الأول أ ${runTag}`,
        sourceKind: "excel_matrix",
        stageKey: "primary",
        daysPerWeek: 5,
        periodsPerDay: 7,
        teacherCount: 12,
        classCount: 10,
        slotCount: 35,
        fairnessScore: 94,
        fairnessGradeTier: "excellent",
        isActive: true,
        createdByUserId: ownerA.id,
      });

      await db.insert(timingDutyRosters).values({
        organizationId: orgAId,
        dayOfWeek: 0,
        dutyKind: "morning_arrival",
        staffKey: `teacher-khalid-${runTag}`,
        staffName: "أ. خالد العتيبي",
        zoneLabelAr: "الساحة الشرقية",
        stageKey: "primary",
        isActive: true,
        createdByUserId: ownerA.id,
      });

      await db.insert(timingSafeDrills).values({
        organizationId: orgAId,
        drillType: "fire_evacuation",
        status: "completed",
        assemblyPointAr: `نقطة التجمع الشمالية أ ${runTag}`,
        durationSeconds: 118,
        evacuatedCount: 320,
        triggeredByUserId: ownerA.id,
      });

      await db.insert(parentDisclosurePackets).values({
        organizationId: orgAId,
        studentAliasId: studentAliasAId,
        studentAliasLabel: `STU-A-${runTag}`,
        gradeSectionLabel: "الخامس / أ",
        toolKind: "school_trip_consent",
        titleAr: `موافقة رحلة علمية أ ${runTag}`,
        approvedParentSummaryAr: "موافقة ولي الأمر على المشاركة في الرحلة العلمية المدرسية.",
        actionDateIso: "2026-10-22",
        actionToken: `ppl_secret_${runTag}`,
        verifyCode12: `VRF${runTag.toUpperCase().slice(0, 9)}`,
        status: "pending",
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
        createdByUserId: ownerA.id,
      });

      await db.insert(classroomVisitObservations).values({
        organizationId: orgAId,
        teacherUserId: teacherA.id,
        observerUserId: principalA.id,
        teacherNameAr: teacherA.name,
        observerNameAr: principalA.name,
        subjectAr: "الرياضيات",
        gradeLabelAr: "الخامس أ",
        lessonTitleAr: `درس الكسور الاعتيادية ${runTag}`,
        visitDateIso: "2026-10-21",
        periodIndex: 2,
        visitType: "planned",
        criteriaScoresJson: { c1: 5 },
        domainAveragesJson: { d1: 5 },
        weightedScore100: 96,
        performanceTierAr: "متميز",
        status: "submitted",
        appealDeadlineIso: "2026-10-28",
        verifyCode12: `CLS${runTag.toUpperCase().slice(0, 9)}`,
      });

      await db.insert(visitSimulationRuns).values({
        organizationId: orgAId,
        trackKey: "public_49",
        overallScore100: 88,
        etecLevel: 4,
        etecLevelLabelAr: "التميز",
        compliance8Score: 8,
        readinessSnapshotJson: { domainCount: 4 },
        interviewQaJson: [],
        redFlagsJson: [],
        actionPlan7DaysJson: [],
        aiEngineMode: "deterministic_fallback",
        createdByUserId: ownerA.id,
      });
    });

    beforeEach(() => {
      resetEnterpriseOpsRateLimitersForTests();
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;

      if (createdOrgIds.length > 0) {
        await db
          .delete(workItems)
          .where(inArray(workItems.ownerOrganizationId, createdOrgIds))
          .catch(() => undefined);
        await db
          .delete(orgCryptoShredEvents)
          .where(inArray(orgCryptoShredEvents.organizationId, createdOrgIds))
          .catch(() => undefined);
        await db
          .delete(orgSetupWizardProgress)
          .where(inArray(orgSetupWizardProgress.organizationId, createdOrgIds))
          .catch(() => undefined);
        await db
          .delete(orgGovernancePolicies)
          .where(inArray(orgGovernancePolicies.organizationId, createdOrgIds))
          .catch(() => undefined);
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds))
          .catch(() => undefined);
      }

      if (createdUserIds.length > 0) {
        await db
          .delete(orgGovernancePolicies)
          .where(inArray(orgGovernancePolicies.userId, createdUserIds))
          .catch(() => undefined);
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, createdUserIds))
          .catch(() => undefined);
        await db
          .delete(users)
          .where(inArray(users.id, createdUserIds))
          .catch(() => undefined);
      }
    });

    it("S-04 AI Opt-Out: supports per-user and per-org opt-out via isOrgOrUserAiOptedOut and blocks non-leader & cross-org mutations", async () => {
      const db = (await getDb())!;

      // Initially false for both org A and users
      expect(
        await isOrgOrUserAiOptedOut(db, {
          userId: teacherA.id,
          organizationId: orgAId,
        }),
      ).toBe(false);

      // Regular teacher CANNOT mutate org-level policy
      await expect(
        callEnterpriseOps(makeCtx(teacherA)).updateGovernancePolicies({
          scopeType: "organization",
          organizationId: orgAId,
          aiProcessingOptOut: true,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Suspended owner CANNOT read or mutate org A
      await expect(
        callEnterpriseOps(makeCtx(suspendedA)).getGovernancePolicies({
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Cross-org owner B CANNOT read or mutate org A
      await expect(
        callEnterpriseOps(makeCtx(ownerB)).getGovernancePolicies({
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Teacher CAN toggle their own personal AI Opt-Out (`scopeType: "user"`)
      await callEnterpriseOps(makeCtx(teacherA)).updateGovernancePolicies({
        scopeType: "user",
        aiProcessingOptOut: true,
        aiOptOutReasonAr: "أفضّل المعالجة المحلية فقط",
      });

      expect(
        await isOrgOrUserAiOptedOut(db, {
          userId: teacherA.id,
          organizationId: orgAId,
        }),
      ).toBe(true);
      expect(
        await isOrgOrUserAiOptedOut(db, {
          userId: ownerA.id,
          organizationId: orgAId,
        }),
      ).toBe(false);

      // Owner A enables organization-wide AI Opt-Out
      await callEnterpriseOps(makeCtx(ownerA)).updateGovernancePolicies({
        scopeType: "organization",
        organizationId: orgAId,
        aiProcessingOptOut: true,
        aiOptOutReasonAr: "قرار إدارة المدرسة بتعطيل الاتصال الخارجي",
      });

      expect(
        await isOrgOrUserAiOptedOut(db, {
          userId: ownerA.id,
          organizationId: orgAId,
        }),
      ).toBe(true);
      expect(
        await isOrgOrUserAiOptedOut(db, {
          userId: principalA.id,
          organizationId: orgAId,
        }),
      ).toBe(true);
      // Org B stays completely unaffected!
      expect(
        await isOrgOrUserAiOptedOut(db, {
          userId: ownerB.id,
          organizationId: orgBId,
        }),
      ).toBe(false);
    });

    it("S-05 School Vacation Mode: persists Saudi holiday windows, evaluates active/scheduled states, and rejects reversed dates", async () => {
      // Reversed dates must fail cleanly with BAD_REQUEST
      await expect(
        callEnterpriseOps(makeCtx(ownerA)).updateGovernancePolicies({
          scopeType: "organization",
          organizationId: orgAId,
          vacationModeEnabled: true,
          vacationStartDateIso: "2027-01-16",
          vacationEndDateIso: "2027-01-08",
          vacationLabelAr: "إجازة معكوسة",
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      await callEnterpriseOps(makeCtx(ownerA)).updateGovernancePolicies({
        scopeType: "organization",
        organizationId: orgAId,
        vacationModeEnabled: true,
        vacationStartDateIso: "2027-01-08",
        vacationEndDateIso: "2027-01-16",
        vacationLabelAr: "إجازة منتصف العام الدراسي",
        pauseNonCriticalReminders: true,
        pauseSlaEscalations: true,
      });

      const duringHoliday = await callEnterpriseOps(
        makeCtx(teacherA),
      ).getGovernancePolicies({
        organizationId: orgAId,
        asOfDateIso: "2027-01-10",
      });
      expect(duringHoliday.vacationStatus.mode).toBe("active");
      expect(duringHoliday.vacationStatus.isActiveNow).toBe(true);
      expect(duringHoliday.vacationStatus.remindersPaused).toBe(true);
      expect(duringHoliday.vacationStatus.slaEscalationsPaused).toBe(true);
      expect(duringHoliday.vacationStatus.emergencyAndReadOnlyAvailable).toBe(true);
      expect(duringHoliday.canExecuteCryptoShred).toBe(false);
      expect(duringHoliday.canExportTenantBundle).toBe(false);

      const beforeHoliday = await callEnterpriseOps(
        makeCtx(ownerA),
      ).getGovernancePolicies({
        organizationId: orgAId,
        asOfDateIso: "2027-01-04",
      });
      expect(beforeHoliday.vacationStatus.mode).toBe("scheduled");
      expect(beforeHoliday.vacationStatus.remindersPaused).toBe(false);
      expect(beforeHoliday.canExecuteCryptoShred).toBe(true);
      expect(beforeHoliday.canExportTenantBundle).toBe(true);
      expect(beforeHoliday.officialHolidayPresets.length).toBeGreaterThan(0);
    });

    it("S-06 Full Tenant Portability Export: owner & principal export JSON + UTF-8 BOM CSV with 0 vault/secret/cross-org leaks; non-owners FORBIDDEN", async () => {
      // Non-owner teacher -> FORBIDDEN
      await expect(
        callEnterpriseOps(makeCtx(teacherA)).exportTenantPortabilityBundle({
          organizationId: orgAId,
          format: "json",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(ENTERPRISE_OPS_OWNER_REQUIRED_CODE),
      });

      // Cross-org owner B -> FORBIDDEN
      await expect(
        callEnterpriseOps(makeCtx(ownerB)).exportTenantPortabilityBundle({
          organizationId: orgAId,
          format: "json",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Owner A exports JSON
      const jsonExport = await callEnterpriseOps(
        makeCtx(ownerA),
      ).exportTenantPortabilityBundle({
        organizationId: orgAId,
        format: "json",
      });
      expect(jsonExport.format).toBe("json");
      expect(jsonExport.hasUtf8Bom).toBe(false);
      expect(jsonExport.excludedDatasets).toContain("student_identity_vault");
      expect(jsonExport.excludedDatasets).toContain("auth_local_credentials");

      const jsonBuf = Buffer.from(jsonExport.base64, "base64");
      expect(jsonExport.sha256).toBe(
        createHash("sha256").update(jsonBuf).digest("hex"),
      );
      const jsonText = jsonBuf.toString("utf8");
      const parsed = JSON.parse(jsonText) as TenantPortabilityBundleDocument;
      expect(parsed.organizationId).toBe(orgAId);
      expect(parsed.totalRows).toBeGreaterThanOrEqual(7);

      // Verify operational datasets are included
      expect(jsonText).toContain(`تقرير الخطة التشغيلية أ ${runTag}`);
      expect(jsonText).toContain(`جدول الفصل الأول أ ${runTag}`);
      expect(jsonText).toContain(`نقطة التجمع الشمالية أ ${runTag}`);
      expect(jsonText).toContain(`موافقة رحلة علمية أ ${runTag}`);
      expect(jsonText).toContain(`درس الكسور الاعتيادية ${runTag}`);

      // Verify ZERO vaulted student PII, raw action tokens, password hashes, or Org B data leaked!
      expect(jsonText).not.toContain("أحمد عبد الله العتيبي");
      expect(jsonText).not.toContain("0501234567");
      expect(jsonText).not.toContain("سارة محمد القحطاني");
      expect(jsonText).not.toContain("0559876543");
      expect(jsonText).not.toContain(`ppl_secret_${runTag}`);
      expect(jsonText).not.toContain("encryptedPayloadBlob");
      expect(jsonText).not.toContain("passwordHash");

      // Principal A (active principal assignment) exports UTF-8 BOM CSV
      const csvExport = await callEnterpriseOps(
        makeCtx(principalA),
      ).exportTenantPortabilityBundle({
        organizationId: orgAId,
        format: "csv",
      });
      expect(csvExport.format).toBe("csv");
      expect(csvExport.hasUtf8Bom).toBe(true);
      const csvBuf = Buffer.from(csvExport.base64, "base64");
      expect(csvBuf[0]).toBe(0xef);
      expect(csvBuf[1]).toBe(0xbb);
      expect(csvBuf[2]).toBe(0xbf);
      expect(csvExport.sha256).toBe(
        createHash("sha256").update(csvBuf).digest("hex"),
      );
      const csvText = csvBuf.toString("utf8");
      expect(csvText).toContain(`تقرير الخطة التشغيلية أ ${runTag}`);
      expect(csvText).not.toContain("أحمد عبد الله العتيبي");
      expect(csvText).not.toContain(`ppl_secret_${runTag}`);

      // Org B export (with live unshredded vault row) leaks ZERO vault PII or Org A rows!
      const orgBExport = await callEnterpriseOps(
        makeCtx(ownerB),
      ).exportTenantPortabilityBundle({
        organizationId: orgBId,
        format: "json",
      });
      const orgBText = Buffer.from(orgBExport.base64, "base64").toString("utf8");
      expect(orgBText).not.toContain("سارة محمد القحطاني");
      expect(orgBText).not.toContain("0559876543");
      expect(orgBText).not.toContain(`تقرير الخطة التشغيلية أ ${runTag}`);
    });

    it("S-03 Real Crypto-Shredding: rejects non-owners & wrong phrase, permanently destroys Org A vault decryption, logs SHA-256 certificate, and leaves Org B intact", async () => {
      const db = (await getDb())!;

      // Sanity check BEFORE shredding: BOTH Org A and Org B decrypt cleanly
      const beforeA = await revealStudentIdentityFromVault({
        actorUserId: ownerA.id,
        organizationId: orgAId,
        studentAliasId: studentAliasAId,
        reason: "تحقق قبل الإتلاف التشفيري",
        db,
      });
      expect(beforeA.payload.studentFullName).toBe("أحمد عبد الله العتيبي");

      const [originalVaultRowA] = await db
        .select()
        .from(studentIdentityVault)
        .where(eq(studentIdentityVault.studentAliasId, studentAliasAId))
        .limit(1);
      expect(originalVaultRowA?.keyVersion).toBe(1);

      // 1. Non-owner teacher -> FORBIDDEN
      await expect(
        callEnterpriseOps(makeCtx(teacherA)).executeOrgCryptoShred({
          organizationId: orgAId,
          confirmPhrase: CRYPTO_SHRED_CONFIRM_PHRASE,
          reasonAr: "محاولة غير مصرح بها",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(ENTERPRISE_OPS_OWNER_REQUIRED_CODE),
      });

      // 2. Cross-org owner B -> FORBIDDEN
      await expect(
        callEnterpriseOps(makeCtx(ownerB)).executeOrgCryptoShred({
          organizationId: orgAId,
          confirmPhrase: CRYPTO_SHRED_CONFIRM_PHRASE,
          reasonAr: "محاولة عبر مدرسة أخرى",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 3. Owner A with wrong confirmation phrase -> BAD_REQUEST (vault untouched!)
      await expect(
        callEnterpriseOps(makeCtx(ownerA)).executeOrgCryptoShred({
          organizationId: orgAId,
          confirmPhrase: "إتلاف مفاتيح المدرسة",
          reasonAr: "نهاية التعاقد المدرسي",
        }),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: expect.stringContaining(ENTERPRISE_OPS_SHRED_PHRASE_MISMATCH_CODE),
      });

      // Confirm Org A is still decryptable after rejected attempt
      const stillValidA = await revealStudentIdentityFromVault({
        actorUserId: ownerA.id,
        organizationId: orgAId,
        studentAliasId: studentAliasAId,
        reason: "تحقق بعد رفض العبارة الخاطئة",
        db,
      });
      expect(stillValidA.payload.studentFullName).toBe("أحمد عبد الله العتيبي");

      // 4. Owner A executes real Crypto-Shredding with exact Arabic phrase
      const shredResult = await callEnterpriseOps(
        makeCtx(ownerA),
      ).executeOrgCryptoShred({
        organizationId: orgAId,
        confirmPhrase: CRYPTO_SHRED_CONFIRM_PHRASE,
        reasonAr: "إغلاق المدرسة ونقل الأرشيف وفق متطلبات PDPL",
      });

      expect(shredResult.shredded).toBe(true);
      expect(shredResult.vaultKeyVersion).toBe(0);
      expect(shredResult.event.shreddedRowsCount).toBe(1);
      expect(shredResult.event.affectedAliasIdsCount).toBe(1);
      expect(shredResult.event.receiptCode).toMatch(/^SHRED-[0-9A-F]{12}$/);
      expect(shredResult.event.destructionCertificateHash).toMatch(/^[0-9a-f]{64}$/);

      // 5. Inspect DB directly: Org A ciphertext/IV/authTag overwritten & keyVersion = 0
      const [shreddedRowA] = await db
        .select()
        .from(studentIdentityVault)
        .where(eq(studentIdentityVault.studentAliasId, studentAliasAId))
        .limit(1);
      expect(shreddedRowA).toBeDefined();
      expect(shreddedRowA!.keyVersion).toBe(0);
      expect(shreddedRowA!.encryptedPayloadBlob).not.toBe(
        originalVaultRowA!.encryptedPayloadBlob,
      );
      expect(shreddedRowA!.iv).toBe(Buffer.alloc(12, 0).toString("base64"));
      expect(shreddedRowA!.authTag).toBe(Buffer.alloc(16, 0).toString("base64"));

      // HMAC dedup fingerprint wiped on Org A alias
      const [aliasARow] = await db
        .select({ noorHashFingerprint: schoolStudentAliases.noorHashFingerprint })
        .from(schoolStudentAliases)
        .where(eq(schoolStudentAliases.id, studentAliasAId))
        .limit(1);
      expect(aliasARow?.noorHashFingerprint).toBeNull();

      // 6. Attempt to decrypt Org A vault row -> PERMANENTLY UNRECOVERABLE!
      await expect(
        revealStudentIdentityFromVault({
          actorUserId: ownerA.id,
          organizationId: orgAId,
          studentAliasId: studentAliasAId,
          reason: "محاولة فك التشفير بعد الإتلاف",
          db,
        }),
      ).rejects.toBeInstanceOf(HealthVaultTamperError);

      // Even forcing keyVersion=1 raw decrypt mathematically fails GCM authentication!
      expect(() =>
        decryptStudentIdentityPayloadRaw({
          organizationId: orgAId,
          studentAliasId: studentAliasAId,
          encryptedPayloadBlob: shreddedRowA!.encryptedPayloadBlob,
          iv: shreddedRowA!.iv,
          authTag: shreddedRowA!.authTag,
          keyVersion: 1,
        }),
      ).toThrow(HealthVaultTamperError);

      // 7. Immutable audit log & event listing verified (with zero student PII)
      const shredEventsList = await callEnterpriseOps(
        makeCtx(principalA),
      ).listCryptoShredEvents({ organizationId: orgAId });
      expect(shredEventsList.events).toHaveLength(1);
      expect(shredEventsList.events[0]!.destructionCertificateHash).toBe(
        shredResult.event.destructionCertificateHash,
      );

      const [auditRow] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorUserId, ownerA.id),
            eq(auditLogs.action, ENTERPRISE_OPS_AUDIT_ACTIONS.cryptoShredExecuted),
            eq(auditLogs.resourceId, String(orgAId)),
          ),
        )
        .limit(1);
      expect(auditRow).toBeDefined();
      expect(JSON.stringify(auditRow)).toContain(
        shredResult.event.destructionCertificateHash,
      );
      expect(JSON.stringify(auditRow)).not.toContain("أحمد عبد الله العتيبي");

      // Teacher & cross-org owner cannot list Org A shred events
      await expect(
        callEnterpriseOps(makeCtx(teacherA)).listCryptoShredEvents({
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        callEnterpriseOps(makeCtx(ownerB)).listCryptoShredEvents({
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 8. Org B's vaulted student identity remains 100% intact and decryptable!
      const intactB = await revealStudentIdentityFromVault({
        actorUserId: ownerB.id,
        organizationId: orgBId,
        studentAliasId: studentAliasBId,
        reason: "التحقق من سلامة مدرسة أخرى بعد إتلاف المدرسة أ",
        db,
      });
      expect(intactB.payload.studentFullName).toBe("سارة محمد القحطاني");
      expect(intactB.payload.guardianPhone).toBe("0559876543");
    });

    it("30-Minute School Setup Wizard: tracks 6-step progression, quick-start bootstrap, live completion %, and blocks non-leaders & cross-org actors", async () => {
      // Cross-org owner B cannot view Org A wizard
      await expect(
        callEnterpriseOps(makeCtx(ownerB)).getSetupWizardState({
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Regular teacher can view read-only state (`canEdit: false`) but CANNOT mutate
      const teacherView = await callEnterpriseOps(
        makeCtx(teacherA),
      ).getSetupWizardState({ organizationId: orgAId });
      expect(teacherView.canEdit).toBe(false);
      expect(teacherView.completionPercent).toBe(0);
      expect(teacherView.estimatedMinutesRemaining).toBe(30);
      expect(teacherView.steps).toHaveLength(6);

      await expect(
        callEnterpriseOps(makeCtx(teacherA)).completeSetupWizardStep({
          organizationId: orgAId,
          stepId: "school_profile",
          completed: true,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Owner A runs Quick-Start bootstrap (completes steps 1 & 5 automatically!)
      const quickStart = await callEnterpriseOps(
        makeCtx(ownerA),
      ).bootstrapSchoolQuickStart({
        organizationId: orgAId,
        schoolStage: "primary",
        complexModeEnabled: true,
        schoolGenderMode: "boys",
        calendarRegion: "western_makkah_madinah_jeddah_taif",
        cityId: "jeddah",
        aiProcessingOptOut: true,
        vacationModeEnabled: false,
      });
      expect(quickStart.bootstrapped).toBe(true);
      expect(quickStart.wizard.completionPercent).toBe(33);
      expect(quickStart.wizard.estimatedMinutesRemaining).toBe(20);
      expect(quickStart.wizard.complexModeEnabled).toBe(true);
      expect(quickStart.wizard.calendarRegion).toBe("western_makkah_madinah_jeddah_taif");
      expect(quickStart.wizard.cityId).toBe("jeddah");
      expect(quickStart.wizard.nextRecommendedStepId).toBe("roles_structure");

      // Principal A completes the remaining 4 steps to reach 100% (0 min remaining)
      for (const stepId of [
        "roles_structure",
        "timing_adhan",
        "health_compliance",
        "etec_baseline",
      ] as const) {
        await callEnterpriseOps(makeCtx(principalA)).completeSetupWizardStep({
          organizationId: orgAId,
          stepId,
          completed: true,
          notes: { verifiedBy: "مدير المدرسة" },
        });
      }

      const finalState = await callEnterpriseOps(
        makeCtx(ownerA),
      ).getSetupWizardState({ organizationId: orgAId });
      expect(finalState.completionPercent).toBe(100);
      expect(finalState.estimatedMinutesRemaining).toBe(0);
      expect(finalState.isCompleted).toBe(true);
      expect(finalState.completedAt).not.toBeNull();
      expect(finalState.nextRecommendedStepId).toBeNull();
      expect(finalState.steps.every(s => s.completed)).toBe(true);
    });

    it("S-06 Tenant Portability Export enforces burst rate limiting with TOO_MANY_REQUESTS", async () => {
      resetEnterpriseOpsRateLimitersForTests({ maxIpAttempts: 10, maxOrgAttempts: 1 });

      const first = await callEnterpriseOps(
        makeCtx(ownerB, "10.102.99.1"),
      ).exportTenantPortabilityBundle({
        organizationId: orgBId,
        format: "json",
      });
      expect(first.organizationId).toBe(orgBId);

      await expect(
        callEnterpriseOps(
          makeCtx(ownerB, "10.102.99.2"),
        ).exportTenantPortabilityBundle({
          organizationId: orgBId,
          format: "json",
        }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    });
  },
);

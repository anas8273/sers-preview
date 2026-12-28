import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { giftedNominations } from "../drizzle/school-modules";
import {
  behCaseRecords,
  kgChildObservations,
  spedIepHandovers,
  spedIepPlans,
} from "../drizzle/specialist-deepening";
import {
  filterSmartDocumentsByDomainOrRole,
  getSmartDocumentByCode,
  listLiveSmartDocuments,
  SMART_DOCUMENTS_CATALOG_BATCH1,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
} from "../shared/smart-documents-catalog";
import {
  ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE,
  ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
  aggregateAnonymizedBehavioralPhenomenaMap,
  BEH_VIOLATION_DEGREES_5,
  COMPENSATION_EXCEEDS_DEDUCTION_CODE,
  computeBehavior100Plus100Score,
  computeIepOverallMastery,
  computeKgSelsProgress,
  computeStudentVolunteerProgress40h,
  evaluateActivityCeiling10Pct,
  evaluateEarlyWarningRiskKS13,
  GIFTED_WINNER_NOT_ELIGIBLE_CODE,
  KG_OBSERVATION_REVISION_CONFLICT_CODE,
  PARTNERSHIP_FORMS_13,
  searchSpedIepGoalBank,
  SELS_DOMAINS_7,
  SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE,
  SPED_IEP_GOAL_BANK,
  SPED_SUPPORT_CATEGORIES,
  validateBehaviorCompensation,
  validateGiftedStatusTransition,
  validateVolunteerHoursEntry,
  VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
} from "../shared/specialist-deepening-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";

function makeCtx(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s13-test-${user.id}`,
      name: user.name,
      email: `s13-${user.id}@sers.test`,
      role: user.role ?? "user",
      loginMethod: "standalone",
      signatureAssetId: null,
      signatureDataUrl: null,
      preferredVisualThemeId: null,
      preferredNumeralMode: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: {
      headers: {},
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function callSpecialistDeep(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}) {
  return appRouter.createCaller(makeCtx(user)).specialistDeep;
}

// ─── 1. Hermetic 136/136 Catalog Completeness & Pure Contract Tests ──────────

describe("v8.2-S13 — 136/136 (100%) Live Smart Documents & Specialist Deepening Contracts", () => {
  it("reaches exact 136 / 136 (100%) LIVE Smart Docs including final 22 ACT/CNS/KG/SPG blueprints with zero forbidden copy", () => {
    expect(SMART_DOCUMENTS_CATALOG_BATCH1).toHaveLength(136);
    expect(listLiveSmartDocuments()).toHaveLength(136);
    expect(SMART_DOCUMENTS_ROADMAP_COUNTS).toEqual({
      batch1Live: 136,
      batch2V81: 0,
      batch3V82: 0,
      totalTarget: 136,
    });

    const final22Codes = [
      "SERS-ACT-01",
      "SERS-ACT-02",
      "SERS-ACT-03",
      "SERS-ACT-04",
      "SERS-ACT-05",
      "SERS-ACT-06",
      "SERS-CNS-07",
      "SERS-CNS-08",
      "SERS-CNS-09",
      "SERS-CNS-10",
      "SERS-CNS-11",
      "SERS-CNS-12",
      "SERS-KG-01",
      "SERS-KG-02",
      "SERS-KG-03",
      "SERS-KG-04",
      "SERS-KG-05",
      "SERS-SPG-01",
      "SERS-SPG-02",
      "SERS-SPG-03",
      "SERS-SPG-04",
      "SERS-SPG-05",
    ];
    expect(final22Codes).toHaveLength(22);

    for (const code of final22Codes) {
      const doc = getSmartDocumentByCode(code);
      expect(doc, `${code} must exist in catalog`).toBeDefined();
      expect(doc!.status).toBe("live");
      expect(doc!.batch).toBe(3);
      expect(doc!.fields.length).toBeGreaterThanOrEqual(5);
      expect(doc!.truthSlots.length).toBeGreaterThanOrEqual(5);
    }

    // All 136 codes strictly unique
    const uniqueCodes = new Set(SMART_DOCUMENTS_CATALOG_BATCH1.map(d => d.code));
    expect(uniqueCodes.size).toBe(136);

    // Zero forbidden legacy terms across entire 136-doc catalog
    const serialized = JSON.stringify(SMART_DOCUMENTS_CATALOG_BATCH1);
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
    expect(serialized).not.toContain("وزارة التربية والتعليم");

    // Domain distribution sums cleanly to 136
    const cnsCount = filterSmartDocumentsByDomainOrRole({ domain: "counseling_guidance" }).length;
    const actSupCount = filterSmartDocumentsByDomainOrRole({ domain: "pe_sports_support" }).length;
    const tchKgCount = filterSmartDocumentsByDomainOrRole({ domain: "teacher_classroom" }).length;
    expect(cnsCount).toBe(17);
    expect(actSupCount).toBe(16);
    expect(tchKgCount).toBe(19);
  });

  it("computes BEH-CASE 100+100 scores, enforces compensation cap, scores Early Warning KS-13 & anonymizes phenomena map", () => {
    expect(BEH_VIOLATION_DEGREES_5).toHaveLength(5);

    const score = computeBehavior100Plus100Score([
      { track: "behavior", deductedPoints: 3, compensatedPoints: 2, excellenceBonusPoints: 5 },
      { track: "attendance", deductedPoints: 2, compensatedPoints: 1 },
    ]);
    expect(score.behaviorNet).toBe(99);
    expect(score.attendanceNet).toBe(99);
    expect(score.total200).toBe(198);
    expect(score.behaviorExcellenceBonus).toBe(5);

    // Compensation cap guard
    const invalidComp = validateBehaviorCompensation({
      deductedPoints: 3,
      alreadyCompensatedPoints: 2,
      requestedCompensationPoints: 2,
    });
    expect(invalidComp.allowed).toBe(false);
    expect(invalidComp.code).toBe(COMPENSATION_EXCEEDS_DEDUCTION_CODE);
    expect(invalidComp.remainingCompensable).toBe(1);

    // Early warning scorer
    const risk = evaluateEarlyWarningRiskKS13({
      behaviorNet: 82,
      attendanceNet: 92,
      unexcusedAbsencesCount: 3,
      highSeverityCount: 2,
      totalOpenCasesCount: 4,
    });
    expect(risk.riskLevel).toBe("critical");
    expect(risk.riskScore100).toBeGreaterThanOrEqual(65);
    expect(risk.triggersAr.length).toBeGreaterThanOrEqual(3);

    // PDPL anonymization on Behavioral Phenomena Map
    const secretAlias = "STU-SECRET-PDPL-991";
    const map = aggregateAnonymizedBehavioralPhenomenaMap([
      {
        studentAliasId: secretAlias,
        gradeCode: "G10",
        gradeLabelAr: "الأول الثانوي",
        phenomenonCategory: "tardiness",
        violationDegree: 1,
        weekdayIndex: 0,
        periodSlot: 1,
        incidentDateIso: "2026-10-12",
        deductedPoints: 1,
        compensatedPoints: 0,
        track: "behavior",
        absenceClassification: null,
        status: "open",
      },
      {
        studentAliasId: secretAlias,
        gradeCode: "G10",
        gradeLabelAr: "الأول الثانوي",
        phenomenonCategory: "tardiness",
        violationDegree: 3,
        weekdayIndex: 2,
        periodSlot: 3,
        incidentDateIso: "2026-10-14",
        deductedPoints: 3,
        compensatedPoints: 0,
        track: "behavior",
        absenceClassification: null,
        status: "open",
      },
    ]);
    expect(map.pdplAnonymized).toBe(true);
    expect(map.totalCases).toBe(2);
    expect(map.distinctStudentsCount).toBe(1);
    expect(JSON.stringify(map)).not.toContain(secretAlias);
  });

  it("verifies SELS 7 domains, 36-goal SPED IEP Goal Bank, Gifted eligibility guard, 10% ceiling, 40h volunteering & 13 KS-12 forms", () => {
    expect(SELS_DOMAINS_7).toHaveLength(7);
    const kgProgress = computeKgSelsProgress([
      { domainId: "sels_language_literacy", indicatorCode: "SELS-03-A", indicatorTitleAr: "استماع", state: "observed" },
      { domainId: "sels_language_literacy", indicatorCode: "SELS-03-B", indicatorTitleAr: "تحدث", state: "not_shown" },
      { domainId: "sels_health_physical", indicatorCode: "SELS-07-A", indicatorTitleAr: "توازن", state: "no_opportunity" },
    ]);
    expect(kgProgress.denominator).toBe(2);
    expect(kgProgress.progressPercent).toBe(50);

    // SPED IEP Goal Bank >= 30 goals across 6 categories
    expect(SPED_SUPPORT_CATEGORIES).toHaveLength(6);
    expect(SPED_IEP_GOAL_BANK.length).toBeGreaterThanOrEqual(30);
    expect(searchSpedIepGoalBank({ category: "autism_spectrum" }).length).toBeGreaterThanOrEqual(6);
    expect(
      computeIepOverallMastery([
        { currentProgressPct: 80, masteryCriterionPct: 80, status: "mastered" },
        { currentProgressPct: 60, masteryCriterionPct: 80, status: "in_progress" },
      ]),
    ).toEqual({ overallMasteryPercent: 70, masteredCount: 1, totalGoals: 2 });

    // Gifted guard blocks awarding withdrawn_no_show
    const blockedGift = validateGiftedStatusTransition({
      currentStatus: "withdrawn_no_show",
      nextStatus: "result_recorded",
      awardLevel: "national_winner",
    });
    expect(blockedGift.allowed).toBe(false);
    expect(blockedGift.code).toBe(GIFTED_WINNER_NOT_ELIGIBLE_CODE);

    // ACT-CLUB 10% ceiling
    const ceiling = evaluateActivityCeiling10Pct({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: 40,
      requestedPeriods: 4,
      scheduledSlot: "class_period",
    });
    expect(ceiling.exceeded).toBe(true);
    expect(ceiling.code).toBe(ACTIVITY_CEILING_10PCT_EXCEEDED_CODE);
    expect(ceiling.alternatives).toHaveLength(2);

    // Volunteering 6h/8h cap + overlap + 40h graduation progress
    const volOverlap = validateVolunteerHoursEntry({
      dayType: "school_day",
      startMinutes: 900,
      endMinutes: 1020,
      existingSameDayLogs: [{ startMinutes: 840, endMinutes: 960, hoursDecimal: 2, verificationStatus: "verified" }],
    });
    expect(volOverlap.allowed).toBe(false);
    expect(volOverlap.code).toBe(VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE);

    const volCap = validateVolunteerHoursEntry({
      dayType: "school_day",
      startMinutes: 960,
      endMinutes: 1260,
      existingSameDayLogs: [{ startMinutes: 720, endMinutes: 840, hoursDecimal: 2, verificationStatus: "verified" }],
    });
    expect(volCap.allowed).toBe(false);
    expect(volCap.code).toBe(VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE);

    const progress40 = computeStudentVolunteerProgress40h([
      { hoursDecimal: 25, verificationStatus: "verified" },
      { hoursDecimal: 15, verificationStatus: "verified" },
    ]);
    expect(progress40.graduationCompleted).toBe(true);
    expect(progress40.progressPercent).toBe(100);

    // 13 KS-12 Partnership Forms
    expect(PARTNERSHIP_FORMS_13).toHaveLength(13);
    expect(PARTNERSHIP_FORMS_13[0]!.code).toBe("PRT-01");
    expect(PARTNERSHIP_FORMS_13[12]!.code).toBe("PRT-13");
  });
});

// ─── 2. Live MySQL 8.4 (`sers_qa`) Integration Suite ─────────────────────────

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.2-S13 BEHAVIOR-IEP-API — Live MySQL 8.4 (sers_qa) End-to-End Guards & IDOR Suite",
  () => {
    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];

    let orgAId = 0;
    let orgBId = 0;
    let counselorA = { id: 0, name: "أ. فهد العتيبي" };
    let teacherA2 = { id: 0, name: "أ. سالم الغامدي" };
    let suspendedA = { id: 0, name: "أ. طارق الموقوف" };
    let counselorB = { id: 0, name: "أ. مشعل الشهري" };

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL required for live S13 tests");
      const tag = randomUUID().slice(0, 8);

      const createUser = async (name: string) => {
        const [ins] = await db.insert(users).values({
          openId: `s13-beh-${tag}-${randomUUID().slice(0, 6)}`,
          name,
          email: `s13-beh-${tag}-${randomUUID().slice(0, 6)}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        const id = Number(ins.insertId);
        createdUserIds.push(id);
        return { id, name };
      };

      counselorA = await createUser("أ. فهد العتيبي");
      teacherA2 = await createUser("أ. سالم الغامدي");
      suspendedA = await createUser("أ. طارق الموقوف");
      counselorB = await createUser("أ. مشعل الشهري");

      const [orgAIns] = await db.insert(organizations).values({
        name: `متوسطة التميز السلوكي ${tag}`,
        slug: `s13-beh-org-a-${tag}`,
        ownerUserId: counselorA.id,
      });
      orgAId = Number(orgAIns.insertId);
      createdOrgIds.push(orgAId);

      const [orgBIns] = await db.insert(organizations).values({
        name: `متوسطة الأفق الأخرى ${tag}`,
        slug: `s13-beh-org-b-${tag}`,
        ownerUserId: counselorB.id,
      });
      orgBId = Number(orgBIns.insertId);
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: counselorA.id, role: "owner", status: "active" },
        { organizationId: orgAId, userId: teacherA2.id, role: "member", status: "active" },
        { organizationId: orgAId, userId: suspendedA.id, role: "member", status: "suspended" },
        { organizationId: orgBId, userId: counselorB.id, role: "owner", status: "active" },
      ]);
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;
      if (createdOrgIds.length > 0) {
        await db.delete(spedIepHandovers).where(inArray(spedIepHandovers.organizationId, createdOrgIds));
        await db.delete(spedIepPlans).where(inArray(spedIepPlans.organizationId, createdOrgIds));
        await db.delete(kgChildObservations).where(inArray(kgChildObservations.organizationId, createdOrgIds));
        await db.delete(behCaseRecords).where(inArray(behCaseRecords.organizationId, createdOrgIds));
        await db.delete(giftedNominations).where(inArray(giftedNominations.organizationId, createdOrgIds));
        await db.delete(memberships).where(inArray(memberships.organizationId, createdOrgIds));
        await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    });

    it("1. BEH-CASE: enforces 100+100 math, 409 COMPENSATION_EXCEEDS_DEDUCTION, 409 ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED & PDPL anonymized phenomena map", async () => {
      const callerA = callSpecialistDeep(counselorA);
      const studentAlias = "STU-48-BEH-01";

      // Suspended member rejected
      await expect(
        callSpecialistDeep(suspendedA).behCase.list({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Create Degree 3 violation (-3 pts -> behaviorNet = 97)
      const created = await callerA.behCase.create({
        organizationId: orgAId,
        studentAliasId: studentAlias,
        gradeCode: "G8",
        gradeLabelAr: "الثاني المتوسط",
        track: "behavior",
        caseKind: "behavior_violation",
        violationDegree: 3,
        phenomenonCategory: "bullying_peer_conflict",
        incidentDateIso: "2026-10-15",
        weekdayIndex: 1,
        periodSlot: 3,
        summaryAr: "مخالفة سلوكية من الدرجة الثالثة تتطلب متابعة وتعديل سلوك.",
      });
      expect(created.caseRecord.deductedPoints).toBe(3);
      expect(created.studentScore100Plus100.behaviorNet).toBe(97);

      // Record valid partial compensation (+2 -> behaviorNet = 99)
      const comp1 = await callerA.behCase.recordCompensation({
        organizationId: orgAId,
        caseId: created.caseRecord.id,
        compensationPoints: 2,
        programTitleAr: "برنامج التطوع والانضباط الإيجابي",
      });
      expect(comp1.remainingCompensable).toBe(1);
      expect(comp1.studentScore100Plus100.behaviorNet).toBe(99);

      // Exceeding remaining deduction (+2 when only 1 left -> 409 COMPENSATION_EXCEEDS_DEDUCTION)
      await expect(
        callerA.behCase.recordCompensation({
          organizationId: orgAId,
          caseId: created.caseRecord.id,
          compensationPoints: 2,
          programTitleAr: "محاولة تعويض زائدة عن الخصم",
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(COMPENSATION_EXCEEDS_DEDUCTION_CODE),
      });

      // Concurrent race on final +1 point: SELECT ... FOR UPDATE must allow ONLY 1 to succeed and block the 2nd with 409!
      const raceResults = await Promise.allSettled([
        callerA.behCase.recordCompensation({
          organizationId: orgAId,
          caseId: created.caseRecord.id,
          compensationPoints: 1,
          programTitleAr: "جلسة التزام سلوكي ختامية (أ)",
        }),
        callerA.behCase.recordCompensation({
          organizationId: orgAId,
          caseId: created.caseRecord.id,
          compensationPoints: 1,
          programTitleAr: "جلسة التزام سلوكي ختامية (ب)",
        }),
      ]);
      const fulfilled = raceResults.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof callerA.behCase.recordCompensation>>> =>
          r.status === "fulfilled",
      );
      const rejected = raceResults.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.reason).toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(COMPENSATION_EXCEEDS_DEDUCTION_CODE),
      });
      const comp2 = fulfilled[0]!.value;
      expect(comp2.caseRecord.status).toBe("compensated");
      expect(comp2.caseRecord.compensatedPoints).toBe(3);
      expect(comp2.caseRecord.compensationHistoryJson).toHaveLength(2);
      expect(comp2.studentScore100Plus100.behaviorNet).toBe(100);

      // Hard 409 ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED on create with discipline attempt
      await expect(
        callerA.behCase.create({
          organizationId: orgAId,
          studentAliasId: studentAlias,
          gradeCode: "G8",
          gradeLabelAr: "الثاني المتوسط",
          track: "attendance",
          caseKind: "absence_unclassified",
          phenomenonCategory: "unexcused_absence",
          applyDisciplineNow: true,
          deductedPoints: 1,
          summaryAr: "محاولة خصم على غياب غير مصنف",
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE),
      });

      // Create unclassified absence cleanly (0 deduction, disciplineActionBlocked = true)
      const absenceCase = await callerA.behCase.create({
        organizationId: orgAId,
        studentAliasId: studentAlias,
        gradeCode: "G8",
        gradeLabelAr: "الثاني المتوسط",
        track: "attendance",
        caseKind: "absence_unclassified",
        phenomenonCategory: "unexcused_absence",
        summaryAr: "غياب بانتظار إحضار العذر الطبي خلال المهلة النظامية",
      });
      expect(absenceCase.caseRecord.disciplineActionBlocked).toBe(true);
      expect(absenceCase.caseRecord.deductedPoints).toBe(0);

      // Attempting discipline via classifyAbsence while still unclassified -> 409
      await expect(
        callerA.behCase.classifyAbsence({
          organizationId: orgAId,
          caseId: absenceCase.caseRecord.id,
          classification: "unclassified",
          applyDisciplineAction: true,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE),
      });

      // Classifying as unexcused lifts lock and applies attendance deduction (-2 -> 98/100)
      const classified = await callerA.behCase.classifyAbsence({
        organizationId: orgAId,
        caseId: absenceCase.caseRecord.id,
        classification: "unexcused",
        deductedPoints: 2,
        noteAr: "انتهت المهلة دون عذر مقبول",
      });
      expect(classified.caseRecord.disciplineActionBlocked).toBe(false);
      expect(classified.studentScore100Plus100.attendanceNet).toBe(98);

      // Early Warning & Strictly PDPL-Anonymized Phenomena Map
      const mapRes = await callerA.behCase.earlyWarningAndPhenomenaMap({
        organizationId: orgAId,
      });
      expect(mapRes.pdplAnonymized).toBe(true);
      expect(mapRes.phenomenaMap.totalCases).toBe(2);
      expect(mapRes.phenomenaMap.distinctStudentsCount).toBe(1);
      expect(mapRes.phenomenaMap.byGrade[0]?.gradeCode).toBe("G8");
      expect(JSON.stringify(mapRes)).not.toContain(studentAlias);
    });

    it("2. OBS-CHILD: persists SELS 7-domain observation, excludes no_opportunity, and enforces optimistic revision 409 conflict", async () => {
      const callerA = callSpecialistDeep(counselorA);

      const created = await callerA.kgObservation.create({
        organizationId: orgAId,
        childAliasId: "KG-48-011",
        kgLevel: "kg2",
        unitTitleAr: "وحدة وطني المملكة",
        observationDateIso: "2026-10-16",
        guardianPhotoConsentVerified: true,
        indicators: [
          {
            domainId: "sels_patriotism_social",
            indicatorCode: "SELS-05-A",
            indicatorTitleAr: "يتعرف على علم المملكة العربية السعودية",
            state: "observed",
          },
          {
            domainId: "sels_language_literacy",
            indicatorCode: "SELS-03-B",
            indicatorTitleAr: "يتحدث بجمل واضحة لوصف موقف يومي",
            state: "not_shown",
          },
          {
            domainId: "sels_health_physical",
            indicatorCode: "SELS-07-A",
            indicatorTitleAr: "يؤدي حركات التوازن والجري بتناسق آمن",
            state: "no_opportunity",
          },
        ],
      });

      expect(created.observation.revision).toBe(1);
      expect(created.progress.denominator).toBe(2);
      expect(created.progress.progressPercent).toBe(50);

      // Valid update with expectedRevision = 1 -> revision bumps to 2
      const updated = await callerA.kgObservation.updateWithRevision({
        organizationId: orgAId,
        observationId: created.observation.id,
        expectedRevision: 1,
        indicators: [
          {
            domainId: "sels_patriotism_social",
            indicatorCode: "SELS-05-A",
            indicatorTitleAr: "يتعرف على علم المملكة العربية السعودية",
            state: "observed",
          },
          {
            domainId: "sels_language_literacy",
            indicatorCode: "SELS-03-B",
            indicatorTitleAr: "يتحدث بجمل واضحة لوصف موقف يومي",
            state: "observed",
          },
          {
            domainId: "sels_health_physical",
            indicatorCode: "SELS-07-A",
            indicatorTitleAr: "يؤدي حركات التوازن والجري بتناسق آمن",
            state: "no_opportunity",
          },
        ],
      });
      expect(updated.observation.revision).toBe(2);
      expect(updated.progress.progressPercent).toBe(100);

      // Stale concurrent update with expectedRevision = 1 -> 409 KG_OBSERVATION_REVISION_CONFLICT
      await expect(
        callerA.kgObservation.updateWithRevision({
          organizationId: orgAId,
          observationId: created.observation.id,
          expectedRevision: 1,
          familySummaryNoteAr: "تعديل متأخر بإصدار قديم",
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(KG_OBSERVATION_REVISION_CONFLICT_CODE),
      });

      // List returns SELS 7 domains alongside saved observation
      const listed = await callerA.kgObservation.list({ organizationId: orgAId });
      expect(listed.selsDomains).toHaveLength(7);
      expect(listed.observations.some(o => o.id === created.observation.id)).toBe(true);
    });

    it("3. SPED-IEP: serves 36-goal SMART bank, updates mastery, enforces active org membership on handover & blocks cross-org IDOR", async () => {
      const callerA = callSpecialistDeep(counselorA);
      const callerB = callSpecialistDeep(counselorB);

      const bank = await callerA.spedIep.getGoalBank({ category: "learning_disabilities" });
      expect(bank.totalBankSize).toBe(36);
      expect(bank.goals.length).toBe(6);

      const firstGoal = bank.goals[0]!;
      const createdPlan = await callerA.spedIep.createPlan({
        organizationId: orgAId,
        studentAliasId: "SPED-48-007",
        gradeLabelAr: "الرابع الابتدائي",
        supportCategory: "learning_disabilities",
        planTitleAr: "البرنامج التربوي الفردي — دعم القراءة الفونولوجية",
        baselineSummaryAr: "يقرأ الكلمات الثنائية ويحتاج تعزيزاً منظماً للكلمات الثلاثية المشكّلة.",
        goals: [
          {
            goalCode: firstGoal.goalCode,
            domainAr: firstGoal.domainAr,
            smartGoalAr: firstGoal.smartGoalAr,
            masteryCriterionPct: firstGoal.defaultMasteryPct,
            currentProgressPct: 40,
            status: "in_progress",
          },
        ],
        accommodations: [...firstGoal.suggestedAccommodationsAr],
        mdtMembers: ["معلم التربية الخاصة", "معلم الصف", "ولي الأمر"],
        guardianConsentStatus: "signed_active",
      });
      expect(createdPlan.plan.overallMasteryPercent).toBe(40);

      // Update goal progress to 85% -> auto-mastered
      const progressed = await callerA.spedIep.updateGoalProgress({
        organizationId: orgAId,
        planId: createdPlan.plan.id,
        goalCode: firstGoal.goalCode,
        currentProgressPct: 85,
        sessionNoteAr: "أتم الطالب القراءة بدقة 85% في 3 جلسات متتالية",
      });
      expect(progressed.mastery.masteredCount).toBe(1);
      expect(progressed.plan.overallMasteryPercent).toBe(85);

      // Handover to SUSPENDED member in orgA -> FORBIDDEN
      await expect(
        callerA.spedIep.handoverPlanToTeacher({
          organizationId: orgAId,
          planId: createdPlan.plan.id,
          toTeacherUserId: suspendedA.id,
          reasonAr: "محاولة تسليم لعضو موقوف",
          handoverSummaryAr: "يجب رفضها لعدم نشاط العضوية",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE),
      });

      // Handover to cross-org teacherB (active in orgB only!) -> FORBIDDEN
      await expect(
        callerA.spedIep.handoverPlanToTeacher({
          organizationId: orgAId,
          planId: createdPlan.plan.id,
          toTeacherUserId: counselorB.id,
          reasonAr: "محاولة تسليم لمعلم خارج المدرسة",
          handoverSummaryAr: "يجب منعها عبر عزل المدارس",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE),
      });

      // Cross-org IDOR: counselorB trying to read or update orgA's plan -> FORBIDDEN / NOT_FOUND
      await expect(
        callerB.spedIep.listPlans({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        callerB.spedIep.updateGoalProgress({
          organizationId: orgBId,
          planId: createdPlan.plan.id,
          goalCode: firstGoal.goalCode,
          currentProgressPct: 100,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Valid handover to active colleague teacherA2 in orgA -> succeeds + audit trail!
      const handed = await callerA.spedIep.handoverPlanToTeacher({
        organizationId: orgAId,
        planId: createdPlan.plan.id,
        toTeacherUserId: teacherA2.id,
        reasonAr: "انتقال الطالب إلى الصف الخامس وتكليف معلم تربية خاصة جديد",
        handoverSummaryAr: "تم إتقان الهدف القرائي الأول بنسبة 85% ويُوصى بالانتقال للفهم القرائي.",
      });
      expect(handed.plan.assignedTeacherUserId).toBe(teacherA2.id);
      expect(handed.plan.status).toBe("handed_over");
      expect(handed.handover.masteryAtHandoverPercent).toBe(85);

      const handoversList = await callerA.spedIep.listHandovers({
        organizationId: orgAId,
        planId: createdPlan.plan.id,
      });
      expect(handoversList.handovers).toHaveLength(1);
      expect(handoversList.handovers[0]!.toTeacherName).toBe(teacherA2.name);
    });

    it("4. GIFT-NOM: supports carePlanJson, withdrawn_no_show, and enforces 409 GIFTED_WINNER_NOT_ELIGIBLE against absent/withdrawn winner", async () => {
      const callerA = callSpecialistDeep(counselorA);

      // Nomination 1: withdrawn_no_show -> awarding blocked with 409
      const nom1 = await callerA.giftedCare.createNomination({
        organizationId: orgAId,
        opportunityKey: `ibdaa-${randomUUID().slice(0, 6)}`,
        opportunityTitle: "الأولمبياد الوطني للإبداع العلمي (إبداع)",
        studentCode: "GIFT-48-01",
      });

      const carePlanRes = await callerA.giftedCare.createCarePlan({
        organizationId: orgAId,
        nominationId: nom1.nomination.id,
        talentDomainAr: "الذكاء الاصطناعي والروبوت",
        mentorNameAr: "أ. عبدالله المطيري",
        enrichmentProgramAr: "مسار البحث العلمي والابتكار المدرسي",
        projectTitleAr: "نظام استشعار ذكي لترشيد المياه المدرسية",
        milestonesAr: ["تحديد المشكلة البحثية", "بناء النموذج الأولي", "التحكيم المدرسي"],
      });
      expect(carePlanRes.carePlan.milestonesAr).toHaveLength(3);

      // Cannot award directly from nominated without participation
      await expect(
        callerA.giftedCare.transitionNominationStatus({
          organizationId: orgAId,
          nominationId: nom1.nomination.id,
          nextStatus: "result_recorded",
          awardLevel: "school_winner",
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(GIFTED_WINNER_NOT_ELIGIBLE_CODE),
      });

      // Transition to withdrawn_no_show succeeds
      const withdrawn = await callerA.giftedCare.transitionNominationStatus({
        organizationId: orgAId,
        nominationId: nom1.nomination.id,
        nextStatus: "withdrawn_no_show",
        reasonAr: "تغيّب الطالب عن يوم التحكيم الرسمي",
      });
      expect(withdrawn.nomination.nominationStatus).toBe("withdrawn_no_show");

      // Awarding a withdrawn_no_show student -> HARD 409 GIFTED_WINNER_NOT_ELIGIBLE
      await expect(
        callerA.giftedCare.transitionNominationStatus({
          organizationId: orgAId,
          nominationId: nom1.nomination.id,
          nextStatus: "result_recorded",
          awardLevel: "national_winner",
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(GIFTED_WINNER_NOT_ELIGIBLE_CODE),
      });

      // Nomination 2: nominated -> participated -> result_recorded succeeds cleanly
      const nom2 = await callerA.giftedCare.createNomination({
        organizationId: orgAId,
        opportunityKey: `kangaroo-${randomUUID().slice(0, 6)}`,
        opportunityTitle: "مسابقة كانجارو موهبة للرياضيات",
        studentCode: "GIFT-48-02",
      });
      await callerA.giftedCare.transitionNominationStatus({
        organizationId: orgAId,
        nominationId: nom2.nomination.id,
        nextStatus: "participated",
      });
      const awarded = await callerA.giftedCare.transitionNominationStatus({
        organizationId: orgAId,
        nominationId: nom2.nomination.id,
        nextStatus: "result_recorded",
        awardLevel: "national_winner",
        scoreOrRankAr: "الميدالية الذهبية",
      });
      expect(awarded.nomination.nominationStatus).toBe("result_recorded");
    });
  },
);

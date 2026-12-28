import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import { evidenceMultiStandardLinks } from "../drizzle/evidence-interlink";
import {
  classroomVisitAppeals,
  classroomVisitObservations,
  parentDisclosurePackets,
  reviewerPortalTokens,
  visitSimulationRuns,
} from "../drizzle/launch-ops";
import { timingSafeDrills, timingTimetables } from "../drizzle/sch-timing";
import { users } from "../drizzle/schema";
import {
  healthCanteenInspections,
  schoolStudentAliases,
  studentIdentityVault,
} from "../drizzle/school-health";
import { workAssignments } from "../drizzle/school-modules";
import {
  CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE,
  CLASSROOM_VISIT_CRITERIA_25,
  CLASSROOM_VISIT_DOMAINS_5,
  computeClassroomVisitScore,
  computeSaudiWorkingDaysDeadlineIso,
  ETEC_READINESS_BOOKLETS_11,
} from "../shared/launch-ops-contracts";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  buildClassroomVisitPdfHtml,
  buildReadinessBookletPdfHtml,
  computeEtecLevel5FromScore100,
  resetVisitReadinessRateLimitersForTests,
  REVIEWER_PORTAL_UNAVAILABLE_CODE,
  setVisitSimulationAiInvokerForTests,
  TEACHER_NOT_ACTIVE_IN_ORG_CODE,
  VISIT_LEADERSHIP_FORBIDDEN_CODE,
  VISIT_TEACHER_ONLY_CODE,
} from "./v8-visit-simulation-router";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.91.1.10",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s10a-visit-${user.id}`,
          name: user.name,
          email: `s10a-visit-${user.id}@sers.test`,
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

function callVisit(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).visitReadiness;
}

function buildCriteriaScoresByDomain(domainScores: {
  planning_preparation: number;
  teaching_strategies: number;
  classroom_management: number;
  assessment_feedback: number;
  learning_impact: number;
}): Record<string, number> {
  const result: Record<string, number> = {};
  for (const c of CLASSROOM_VISIT_CRITERIA_25) {
    result[c.id] = domainScores[c.domainId];
  }
  return result;
}

// ─── 1. Hermetic Math, ETEC 1–5 Scale & Commercial PDF HTML Checks ───────────

describe("v8.1-S10a VISIT-API — Hermetic 25-Criteria Math, ETEC 1–5 & Commercial PDF HTML", () => {
  it("maps scores 0..100 onto the ETEC 2026 Ed.2 1–5 level scale accurately", () => {
    expect(computeEtecLevel5FromScore100(95).level5).toBe(5);
    expect(computeEtecLevel5FromScore100(82).level5).toBe(4);
    expect(computeEtecLevel5FromScore100(70).level5).toBe(3);
    expect(computeEtecLevel5FromScore100(55).level5).toBe(2);
    expect(computeEtecLevel5FromScore100(30).level5).toBe(1);
  });

  it("computes exact 25-criteria weighted /100 score and 5 domain averages", () => {
    const scores = buildCriteriaScoresByDomain({
      planning_preparation: 5,
      teaching_strategies: 4,
      classroom_management: 4,
      assessment_feedback: 3,
      learning_impact: 4,
    });
    const res = computeClassroomVisitScore(scores);

    expect(res.weightedScore100).toBe(80);
    expect(res.averageScale5).toBe(4);
    expect(res.gradeTier).toBe("proficient");
    expect(res.domainAverages).toHaveLength(5);
    expect(res.domainAverages.map(d => d.average5)).toEqual([5, 4, 4, 3, 4]);
    expect(res.domainAverages.map(d => d.score20)).toEqual([20, 16, 16, 12, 16]);

    // Missing or out-of-range criterion throws cleanly
    const broken = { ...scores, "CV-01": 6 };
    expect(() => computeClassroomVisitScore(broken)).toThrow();
    const incomplete = { ...scores };
    delete incomplete["CV-25"];
    expect(() => computeClassroomVisitScore(incomplete)).toThrow();
  });

  it("adds 5 Saudi working days skipping Friday & Saturday for appeal SLA", () => {
    // 2026-10-18 is Sunday -> +5 working days (Mon, Tue, Wed, Thu, next Sun) = 2026-10-25
    expect(computeSaudiWorkingDaysDeadlineIso("2026-10-18", 5)).toBe("2026-10-25");
  });

  it("renders Readiness Booklet & Classroom Visit HTML with headerMode='commercial' & zero forbidden terms", () => {
    const bookletDef = ETEC_READINESS_BOOKLETS_11[0]!;
    const bookletHtml = buildReadinessBookletPdfHtml({
      schoolNameAr: "مدارس الدرعية النموذجية",
      booklet: {
        ...bookletDef,
        progressPercent: 84,
        statusAr: "تقدم جيد",
        liveEvidenceCount: 12,
        checklistReadiness: bookletDef.checklistItemsAr.map((itemAr, i) => ({
          itemAr,
          completed: i < 3,
        })),
      },
      trackLabelAr: "التعليم العام الحكومي (49 مؤشرًا)",
      overallScore100: 82,
      etecLevelLabelAr: "التقدم المتسارع (المستوى 4)",
      compliance8Percent: 87.5,
      issuedDateIso: "2026-10-18",
    });

    expect(bookletHtml).toContain('data-sers-header-mode="commercial"');
    expect(bookletHtml).toContain("SERS-RDY-01");
    expect(bookletHtml).toContain("84%");
    expect(bookletHtml).not.toContain("قائد مدرسة");
    expect(bookletHtml).not.toContain("قائدة مدرسة");
    expect(bookletHtml).not.toContain("إبلاس");
    expect(bookletHtml).not.toContain("إي بلس");

    const scores = buildCriteriaScoresByDomain({
      planning_preparation: 5,
      teaching_strategies: 4,
      classroom_management: 5,
      assessment_feedback: 4,
      learning_impact: 5,
    });
    const scoreRes = computeClassroomVisitScore(scores);
    const visitHtml = buildClassroomVisitPdfHtml({
      schoolNameAr: "مدارس الدرعية النموذجية",
      observation: {
        id: 77,
        organizationId: 1,
        teacherUserId: 10,
        observerUserId: 2,
        teacherNameAr: "أ. سالم الحربي",
        observerNameAr: "أ. خالد العتيبي",
        subjectAr: "الرياضيات",
        gradeLabelAr: "السادس الابتدائي",
        lessonTitleAr: "الكسور العشرية والعمليات عليها",
        visitDateIso: "2026-10-18",
        periodIndex: 2,
        visitType: "planned",
        criteriaScoresJson: scores,
        domainAveragesJson: {
          planning_preparation: 5,
          teaching_strategies: 4,
          classroom_management: 5,
          assessment_feedback: 4,
          learning_impact: 5,
        },
        weightedScore100: 92,
        performanceTierAr: "متميز",
        strengthsAr: "تفعيل التعلم النشط والتقويم التكويني",
        improvementAreasAr: "تعزيز أسئلة نافس الإثرائية",
        recommendationsAr: "مشاركة التجربة في مجتمع التعلم المهني",
        status: "submitted",
        acknowledgedByTeacherAt: null,
        teacherAckNoteAr: null,
        appealDeadlineIso: "2026-10-25",
        verifyCode12: "ABCD2345EFGH",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      scoreResult: scoreRes,
      issuedDateIso: "2026-10-18",
    });

    expect(visitHtml).toContain('data-sers-header-mode="commercial"');
    expect(visitHtml).toContain("ABCD2345EFGH");
    expect(visitHtml).toContain("92 / 100");
    expect(visitHtml).toContain("CV-25");
    expect(visitHtml).not.toContain("قائد مدرسة");
    expect(visitHtml).not.toContain("إبلاس");
  });
});

// ─── 2. Live MySQL 8.4 `sers_qa` End-to-End Integration Suite ────────────────

const liveSuite = describe.skipIf(!process.env.DATABASE_URL);

liveSuite("v8.1-S10a VISIT-API — Live MySQL 8.4 (AI Simulation, 11 Booklets, Reviewer Portals, 25-Criteria Visits & Appeals)", () => {
  const runSuffix = randomUUID().slice(0, 8);
  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];

  let orgAId = 0;
  let orgBId = 0;
  let principalAId = 0;
  let vpAId = 0;
  let teacherA1Id = 0;
  let teacherA2Id = 0;
  let suspendedTeacherAId = 0;
  let principalBId = 0;
  let teacherBId = 0;

  const SECRET_STUDENT_ALIAS_CODE = `STU-SECRET-${runSuffix}`;
  const SECRET_DIAGNOSIS_TEXT = "تشخيص طبي سري: ربو حاد والصرع والسكري النوع الأول";

  beforeAll(async () => {
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

    const seedUser = async (tag: string, name: string) => {
      const [ins] = await db.insert(users).values({
        openId: `s10a-visit-${tag}-${runSuffix}`,
        name,
        email: `s10a-visit-${tag}-${runSuffix}@sers.test`,
        loginMethod: "standalone",
        role: "user",
      });
      const id = Number(ins.insertId);
      createdUserIds.push(id);
      return id;
    };

    principalAId = await seedUser("principalA", "أ. فهد الدوسري");
    vpAId = await seedUser("vpA", "أ. نايف القحطاني");
    teacherA1Id = await seedUser("teacherA1", "أ. عبدالله الغامدي");
    teacherA2Id = await seedUser("teacherA2", "أ. طارق الزهراني");
    suspendedTeacherAId = await seedUser("suspendedA", "أ. معلم موقوف");
    principalBId = await seedUser("principalB", "أ. سلطان الشمري");
    teacherBId = await seedUser("teacherB", "أ. ماجد الحربي");

    const seedOrg = async (tag: string, name: string, ownerId: number) => {
      const [ins] = await db.insert(organizations).values({
        slug: `s10a-visit-${tag}-${runSuffix}`,
        name,
        ownerUserId: ownerId,
        status: "active",
      });
      const id = Number(ins.insertId);
      createdOrgIds.push(id);
      return id;
    };

    orgAId = await seedOrg("orgA", `مدرسة الدرعية المتميزة ${runSuffix}`, principalAId);
    orgBId = await seedOrg("orgB", `مدرسة جدة المستقلة ${runSuffix}`, principalBId);

    // Memberships
    await db.insert(memberships).values([
      { organizationId: orgAId, userId: principalAId, role: "owner", status: "active" },
      { organizationId: orgAId, userId: vpAId, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacherA1Id, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacherA2Id, role: "member", status: "active" },
      { organizationId: orgAId, userId: suspendedTeacherAId, role: "member", status: "suspended" },
      { organizationId: orgBId, userId: principalBId, role: "owner", status: "active" },
      { organizationId: orgBId, userId: teacherBId, role: "member", status: "active" },
    ]);

    // Active writable Vice-Principal assignment for vpA
    await db.insert(workAssignments).values({
      organizationId: orgAId,
      assigneeUserId: vpAId,
      issuerUserId: principalAId,
      rolePackId: "deputy-educational",
      title: "وكيل الشؤون التعليمية",
      startsAt: new Date(Date.now() - 86_400_000),
      endsAt: new Date(Date.now() + 30 * 86_400_000),
      status: "active",
    });

    // Seed real operational records in Org A to feed live aggregation
    const [workIns] = await db.insert(workItems).values({
      creatorUserId: principalAId,
      ownerType: "organization",
      ownerOrganizationId: orgAId,
      type: "report",
      title: "الخطة التشغيلية المعتمدة 1448هـ",
      status: "approved",
    });
    const workItemId = Number(workIns.insertId);

    await db.insert(evidenceMultiStandardLinks).values([
      {
        organizationId: orgAId,
        workItemId,
        sourceModuleCode: "LEAD-OPS",
        sourceRecordId: `ops-${runSuffix}`,
        framework: "etec_2026_v2",
        standardCode: "1-1",
        indicatorCode: "1-1-1-1",
        weightContribution: 10,
      },
      {
        organizationId: orgAId,
        workItemId,
        sourceModuleCode: "LEAD-OPS",
        sourceRecordId: `comp-${runSuffix}`,
        framework: "compliance_8",
        standardCode: "COMP-08",
        indicatorCode: "COMP-08",
        weightContribution: 15,
      },
    ]);

    await db.insert(healthCanteenInspections).values({
      organizationId: orgAId,
      inspectionDate: "2026-10-15",
      inspectorUserId: principalAId,
      operatorNameAr: "مشغل المقصف المعتمد",
      checklistItemsJson: [],
      scorePercent: 95,
      criticalFailuresCount: 0,
      failedItemCodesJson: [],
      photoAssetIdsJson: [],
    });

    await db.insert(timingTimetables).values({
      organizationId: orgAId,
      titleAr: "الجدول المدرسي العام 1448هـ",
      fairnessScore: 88,
      isActive: true,
      createdByUserId: principalAId,
    });

    await db.insert(timingSafeDrills).values({
      organizationId: orgAId,
      drillType: "fire_evacuation",
      status: "completed",
      assemblyPointAr: "الساحة الشرقية",
      durationSeconds: 115,
      evacuatedCount: 420,
      triggeredByUserId: principalAId,
      completedByUserId: principalAId,
      completedAt: new Date(),
    });

    await db.insert(parentDisclosurePackets).values({
      organizationId: orgAId,
      studentAliasLabel: "طالب تجريبي مجهول",
      toolKind: "parent_pledge",
      titleAr: "تعهد شراكة أسرية 1448هـ",
      approvedParentSummaryAr: "ملخص معتمد للتعاون الأسري والمتابعة الدراسية.",
      actionDateIso: "2026-10-16",
      actionToken: `act_visit_test_${runSuffix}`,
      verifyCode12: `V${runSuffix.toUpperCase()}123`,
      status: "signed",
      expiresAt: new Date(Date.now() + 86_400_000),
      signedByName: "ولي أمر",
      signedAt: new Date(),
      createdByUserId: principalAId,
    });

    // Seed sensitive clinical Vault record in Org A to PROVE zero PII/clinical leak on public portals!
    const [aliasIns] = await db.insert(schoolStudentAliases).values({
      organizationId: orgAId,
      aliasCode: SECRET_STUDENT_ALIAS_CODE,
      grade: "الرابع الابتدائي",
      section: "أ",
      gender: "male",
      status: "active",
    });
    const aliasId = Number(aliasIns.insertId);
    await db.insert(studentIdentityVault).values({
      studentAliasId: aliasId,
      organizationId: orgAId,
      encryptedPayloadBlob: Buffer.from(SECRET_DIAGNOSIS_TEXT, "utf8").toString("base64"),
      iv: "AAAAAAAAAAAAAAAA",
      authTag: "BBBBBBBBBBBBBBBBBBBBBB==",
      keyVersion: 1,
    });
  });

  beforeEach(() => {
    resetVisitReadinessRateLimitersForTests();
    setVisitSimulationAiInvokerForTests(null);
  });

  afterEach(() => {
    setVisitSimulationAiInvokerForTests(null);
  });

  afterAll(async () => {
    const db = await getDb();
    if (!db) return;
    if (createdOrgIds.length > 0) {
      await db.delete(classroomVisitAppeals).where(inArray(classroomVisitAppeals.organizationId, createdOrgIds));
      await db.delete(classroomVisitObservations).where(inArray(classroomVisitObservations.organizationId, createdOrgIds));
      await db.delete(reviewerPortalTokens).where(inArray(reviewerPortalTokens.organizationId, createdOrgIds));
      await db.delete(visitSimulationRuns).where(inArray(visitSimulationRuns.organizationId, createdOrgIds));
      await db.delete(parentDisclosurePackets).where(inArray(parentDisclosurePackets.organizationId, createdOrgIds));
      await db.delete(timingSafeDrills).where(inArray(timingSafeDrills.organizationId, createdOrgIds));
      await db.delete(timingTimetables).where(inArray(timingTimetables.organizationId, createdOrgIds));
      await db.delete(healthCanteenInspections).where(inArray(healthCanteenInspections.organizationId, createdOrgIds));
      await db.delete(studentIdentityVault).where(inArray(studentIdentityVault.organizationId, createdOrgIds));
      await db.delete(schoolStudentAliases).where(inArray(schoolStudentAliases.organizationId, createdOrgIds));
      await db.delete(evidenceMultiStandardLinks).where(inArray(evidenceMultiStandardLinks.organizationId, createdOrgIds));
      await db.delete(workItems).where(inArray(workItems.ownerOrganizationId, createdOrgIds));
      await db.delete(workAssignments).where(inArray(workAssignments.organizationId, createdOrgIds));
      await db.delete(memberships).where(inArray(memberships.organizationId, createdOrgIds));
      await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  it("runs AI ETEC Visit Day Simulation across 49/50/52 tracks with Gemini mock + deterministic Arabic fallback", async () => {
    const principalCaller = callVisit(makeCtx({ id: principalAId, name: "أ. فهد الدوسري" }));

    // 1) Deterministic Arabic fallback when AI throws or is unavailable
    setVisitSimulationAiInvokerForTests(async () => {
      throw new Error("Simulated Gemini unavailable");
    });

    const fallbackRes = await principalCaller.runVisitSimulation({
      organizationId: orgAId,
      trackKey: "public_49",
      useAi: true,
    });

    expect(fallbackRes.aiEngineMode).toBe("deterministic_fallback");
    expect(fallbackRes.run.organizationId).toBe(orgAId);
    expect(fallbackRes.run.trackKey).toBe("public_49");
    expect(fallbackRes.run.etecLevel).toBeGreaterThanOrEqual(1);
    expect(fallbackRes.run.etecLevel).toBeLessThanOrEqual(5);
    expect(fallbackRes.domainScores.reduce((acc, d) => acc + d.indicatorCount, 0)).toBe(49);
    expect(fallbackRes.interviewQa.length).toBeGreaterThanOrEqual(6);
    expect(fallbackRes.redFlags.length).toBeGreaterThanOrEqual(1);
    expect(fallbackRes.actionPlan7Days).toHaveLength(7);
    expect(fallbackRes.booklets).toHaveLength(11);

    // 2) Live AI router invocation path (`gemini_2026`) on private_international_52 track
    setVisitSimulationAiInvokerForTests(async () => ({
      id: "mock-sim-1",
      created: Math.floor(Date.now() / 1000),
      model: "gemini-helium",
      storeDisabled: true as const,
      taskClass: "structured_form" as const,
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant" as const,
            content: JSON.stringify({
              interviewQa: [
                {
                  targetRoleAr: "مدير المدرسة",
                  questionAr: "كيف تتابع المدرسة مؤشرات التعليم الأهلي الـ 52؟",
                  modelAnswerAr: "عبر مصفوفة الشواهد المربوطة بإطار 2026.",
                  evidenceHintAr: "كتيب BK-02",
                },
                {
                  targetRoleAr: "وكيل الشؤون التعليمية",
                  questionAr: "كيف تتحقق من جودة الزيارات الصفية؟",
                  modelAnswerAr: "عبر استمارة الـ 25 معيارًا وقناة التظلم.",
                  evidenceHintAr: "كتيب BK-03",
                },
                {
                  targetRoleAr: "منسق الأمن والسلامة",
                  questionAr: "ما زمن آخر تجربة إخلاء فرضي منفذة؟",
                  modelAnswerAr: "115 ثانية موثقة في سجل SAFE-DRILL.",
                  evidenceHintAr: "كتيب BK-07",
                },
              ],
              redFlags: [
                {
                  code: "AI-FLAG-01",
                  severity: "high",
                  domainAr: "التعليم والتعلم",
                  issueAr: "الحاجة لزيادة تغطية الزيارات الصفية قبل موعد الزيارة.",
                  actionAr: "جدولة 5 زيارات صفية جديدة خلال 72 ساعة.",
                },
              ],
              actionPlan7Days: Array.from({ length: 7 }, (_, i) => ({
                dayNumber: i + 1,
                titleAr: `اليوم ${i + 1}: مراجعة جاهزية المحور ${i + 1}`,
                ownerRoleAr: "مدير المدرسة",
                tasksAr: [`استكمال شواهد اليوم ${i + 1}`],
              })),
            }),
          },
        },
      ],
    }));

    const aiRes = await principalCaller.runVisitSimulation({
      organizationId: orgAId,
      trackKey: "private_international_52",
      useAi: true,
    });

    expect(aiRes.aiEngineMode).toBe("gemini_2026");
    expect(aiRes.aiModelUsed).toBe("gemini-helium");
    expect(aiRes.domainScores.reduce((acc, d) => acc + d.indicatorCount, 0)).toBe(52);
    expect(aiRes.redFlags[0]?.code).toBe("AI-FLAG-01");

    // 3) Early childhood 50 indicators check + history listing
    const ecRes = await principalCaller.runVisitSimulation({
      organizationId: orgAId,
      trackKey: "early_childhood_50",
      useAi: false,
    });
    expect(ecRes.domainScores.reduce((acc, d) => acc + d.indicatorCount, 0)).toBe(50);

    const history = await principalCaller.listVisitSimulations({ organizationId: orgAId });
    expect(history.runs.length).toBeGreaterThanOrEqual(3);

    // 4) Cross-org principal B cannot run simulations on Org A
    const principalBCaller = callVisit(makeCtx({ id: principalBId, name: "أ. سلطان الشمري" }));
    await expect(
      principalBCaller.runVisitSimulation({ organizationId: orgAId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns all 11 readiness booklets with live progress % and exports real commercial PDF bytes", async () => {
    const principalCaller = callVisit(makeCtx({ id: principalAId, name: "أ. فهد الدوسري" }));

    const bookletsRes = await principalCaller.getReadinessBooklets({
      organizationId: orgAId,
      trackKey: "public_49",
    });

    expect(bookletsRes.totalBooklets).toBe(11);
    expect(bookletsRes.booklets).toHaveLength(11);
    expect(bookletsRes.booklets.map(b => b.id)).toEqual(
      ETEC_READINESS_BOOKLETS_11.map(b => b.id),
    );
    // BK-06 (Health) & BK-07 (Safety) & BK-11 (Timing) must reflect live seeded MySQL records (> 0%)
    expect(bookletsRes.booklets.find(b => b.id === "BK-06")!.progressPercent).toBeGreaterThan(0);
    expect(bookletsRes.booklets.find(b => b.id === "BK-07")!.progressPercent).toBeGreaterThan(0);
    expect(bookletsRes.booklets.find(b => b.id === "BK-11")!.progressPercent).toBeGreaterThan(0);

    const exported = await principalCaller.exportReadinessBookletPdf({
      organizationId: orgAId,
      bookletId: "BK-06",
      trackKey: "public_49",
    });

    const pdfBuf = Buffer.from(exported.pdfBase64, "base64");
    expect(exported.mimeType).toBe("application/pdf");
    expect(pdfBuf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(exported.bytes).toBeGreaterThan(4000);
    expect(exported.html).toContain('data-sers-header-mode="commercial"');
    expect(exported.html).not.toContain(SECRET_STUDENT_ALIAS_CODE);
    expect(exported.html).not.toContain(SECRET_DIAGNOSIS_TEXT);
    expect(exported.html).not.toContain("قائد مدرسة");
    expect(exported.html).not.toContain("إبلاس");
  }, 30_000);

  it("enforces Evaluator QR & Free Supervisor read-only tokens, atomic accessCount + 1, ZERO PII, revocation, expiry & rate limit", async () => {
    const principalCaller = callVisit(makeCtx({ id: principalAId, name: "أ. فهد الدوسري" }));
    const teacherCaller = callVisit(makeCtx({ id: teacherA1Id, name: "أ. عبدالله الغامدي" }));
    const principalBCaller = callVisit(makeCtx({ id: principalBId, name: "أ. سلطان الشمري" }));
    const publicCaller = callVisit(makeCtx(null, "10.91.5.55"));

    // Regular teacher cannot mint reviewer portal tokens
    await expect(
      teacherCaller.createReviewerPortalToken({
        organizationId: orgAId,
        portalKind: "etec_evaluator",
        titleAr: "محاولة غير مصرح بها",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Create Evaluator token (scoped to 3 booklets) & Free Supervisor token (all 11 booklets)
    const evalCreated = await principalCaller.createReviewerPortalToken({
      organizationId: orgAId,
      portalKind: "etec_evaluator",
      titleAr: "بوابة مقوّم هيئة تقويم التعليم — زيارة 1448هـ",
      reviewerNameAr: "د. عبدالرحمن المقوّم",
      reviewerAffiliationAr: "هيئة تقويم التعليم والتدريب",
      allowedBookletCodes: ["BK-01", "BK-02", "BK-05"],
      expiresInHours: 48,
    });
    expect(evalCreated.portalPath).toBe(`/p/evaluator/${evalCreated.tokenRecord.token}`);

    const supCreated = await principalCaller.createReviewerPortalToken({
      organizationId: orgAId,
      portalKind: "moe_supervisor",
      titleAr: "بوابة المشرف التربوي المجانية",
      reviewerNameAr: "أ. سعد المشرف",
      expiresInHours: 72,
    });
    expect(supCreated.portalPath).toBe(`/p/supervisor/${supCreated.tokenRecord.token}`);

    const listed = await principalCaller.listReviewerPortalTokens({ organizationId: orgAId });
    expect(listed.tokens.length).toBeGreaterThanOrEqual(2);

    // Public read-only access: atomic accessCount 1 -> 2, strict booklet scoping, ZERO clinical/Vault PII!
    const firstRead = await publicCaller.getPublicReviewerPortal({
      token: evalCreated.tokenRecord.token,
      expectedPortalKind: "etec_evaluator",
    });
    expect(firstRead.readOnly).toBe(true);
    expect(firstRead.accessCount).toBe(1);
    expect(firstRead.booklets).toHaveLength(3);
    expect(firstRead.healthAndSafetyOperationalSummary.paperlessSignedCount).toBe(1);
    expect(firstRead.healthAndSafetyOperationalSummary.safeLogRecordsCount).toBe(0);

    const secondRead = await publicCaller.getPublicReviewerPortal({
      token: evalCreated.tokenRecord.token,
      expectedPortalKind: "etec_evaluator",
    });
    expect(secondRead.accessCount).toBe(2);

    const serializedEval = JSON.stringify(secondRead);
    expect(serializedEval).not.toContain(SECRET_STUDENT_ALIAS_CODE);
    expect(serializedEval).not.toContain(SECRET_DIAGNOSIS_TEXT);
    expect(serializedEval).not.toContain("أ. عبدالله الغامدي");
    expect(containsMedicalDiagnosisLeak(serializedEval)).toBe(false);

    // Supervisor portal returns all 11 booklets & rejects mismatched expectedPortalKind
    const supRead = await publicCaller.getPublicReviewerPortal({
      token: supCreated.tokenRecord.token,
      expectedPortalKind: "moe_supervisor",
    });
    expect(supRead.readOnly).toBe(true);
    expect(supRead.booklets).toHaveLength(11);
    expect(supRead.accessCount).toBe(1);

    await expect(
      publicCaller.getPublicReviewerPortal({
        token: supCreated.tokenRecord.token,
        expectedPortalKind: "etec_evaluator",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Cross-org admin cannot revoke Org A's token
    await expect(
      principalBCaller.revokeReviewerPortalToken({
        organizationId: orgBId,
        tokenId: evalCreated.tokenRecord.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Revoking immediately causes NOT_FOUND on public portal
    await principalCaller.revokeReviewerPortalToken({
      organizationId: orgAId,
      tokenId: evalCreated.tokenRecord.id,
    });
    await expect(
      publicCaller.getPublicReviewerPortal({ token: evalCreated.tokenRecord.token }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringContaining(REVIEWER_PORTAL_UNAVAILABLE_CODE),
    });

    // Expired token causes NOT_FOUND and marks expired in DB
    const db = (await getDb())!;
    await db
      .update(reviewerPortalTokens)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(reviewerPortalTokens.id, supCreated.tokenRecord.id));

    await expect(
      publicCaller.getPublicReviewerPortal({ token: supCreated.tokenRecord.token }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const [expiredRow] = await db
      .select({ status: reviewerPortalTokens.status })
      .from(reviewerPortalTokens)
      .where(eq(reviewerPortalTokens.id, supCreated.tokenRecord.id))
      .limit(1);
    expect(expiredRow?.status).toBe("expired");

    // Rate-limit enforcement (`TOO_MANY_REQUESTS`)
    const freshToken = await principalCaller.createReviewerPortalToken({
      organizationId: orgAId,
      portalKind: "moe_supervisor",
      titleAr: "اختبار حد الطلبات",
    });
    resetVisitReadinessRateLimitersForTests({ maxIp: 5, maxToken: 2 });
    const rlCaller = callVisit(makeCtx(null, "10.91.9.99"));
    await rlCaller.getPublicReviewerPortal({ token: freshToken.tokenRecord.token });
    await rlCaller.getPublicReviewerPortal({ token: freshToken.tokenRecord.token });
    await expect(
      rlCaller.getPublicReviewerPortal({ token: freshToken.tokenRecord.token }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("enforces 25-criteria classroom visits, cross-org teacherUserId IDOR block, visibility scoping, teacher-only appeal + 409 duplicate lock, admin-only resolution & commercial PDF", async () => {
    const principalCaller = callVisit(makeCtx({ id: principalAId, name: "أ. فهد الدوسري" }));
    const vpCaller = callVisit(makeCtx({ id: vpAId, name: "أ. نايف القحطاني" }));
    const teacher1Caller = callVisit(makeCtx({ id: teacherA1Id, name: "أ. عبدالله الغامدي" }));
    const teacher2Caller = callVisit(makeCtx({ id: teacherA2Id, name: "أ. طارق الزهراني" }));
    const principalBCaller = callVisit(makeCtx({ id: principalBId, name: "أ. سلطان الشمري" }));

    const baseScores = buildCriteriaScoresByDomain({
      planning_preparation: 5,
      teaching_strategies: 4,
      classroom_management: 4,
      assessment_feedback: 3,
      learning_impact: 4,
    });

    // 1) Cross-org `teacherUserId` IDOR negative -> FORBIDDEN
    await expect(
      principalCaller.createClassroomVisit({
        organizationId: orgAId,
        teacherUserId: teacherBId, // belongs ONLY to Org B!
        subjectAr: "العلوم",
        gradeLabelAr: "الخامس الابتدائي",
        lessonTitleAr: "دورة الماء في الطبيعة",
        criteriaScores: baseScores,
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining(TEACHER_NOT_ACTIVE_IN_ORG_CODE),
    });

    // 2) Suspended/inactive teacher in Org A -> FORBIDDEN
    await expect(
      principalCaller.createClassroomVisit({
        organizationId: orgAId,
        teacherUserId: suspendedTeacherAId,
        subjectAr: "العلوم",
        gradeLabelAr: "الخامس الابتدائي",
        lessonTitleAr: "اختبار عضوية غير نشطة",
        criteriaScores: baseScores,
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining(TEACHER_NOT_ACTIVE_IN_ORG_CODE),
    });

    // 3) Plain teacher cannot create formal planned visit -> FORBIDDEN
    await expect(
      teacher1Caller.createClassroomVisit({
        organizationId: orgAId,
        teacherUserId: teacherA2Id,
        subjectAr: "لغتي",
        gradeLabelAr: "الرابع الابتدائي",
        lessonTitleAr: "الجملة الاسمية",
        visitType: "planned",
        criteriaScores: baseScores,
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining(VISIT_LEADERSHIP_FORBIDDEN_CODE),
    });

    // 4) Principal creates 25-criteria visits for teacherA1 & teacherA2
    const visit1 = await principalCaller.createClassroomVisit({
      organizationId: orgAId,
      teacherUserId: teacherA1Id,
      subjectAr: "الرياضيات",
      gradeLabelAr: "السادس الابتدائي",
      lessonTitleAr: "النسبة والتناسب",
      visitDateIso: "2026-10-18",
      periodIndex: 3,
      visitType: "planned",
      criteriaScores: baseScores,
      strengthsAr: "تخطيط منظم وتهيئة حافزة",
      improvementAreasAr: "تنويع أدوات التقويم الصفي",
      recommendationsAr: "استخدام تذاكر الخروج في ختام الحصة",
    });

    expect(visit1.observation.weightedScore100).toBe(80);
    expect(visit1.scoreResult.domainAverages).toHaveLength(CLASSROOM_VISIT_DOMAINS_5.length);
    expect(visit1.observation.appealDeadlineIso).toBe("2026-10-25");
    expect(visit1.observation.verifyCode12).toHaveLength(12);

    const visit2 = await principalCaller.createClassroomVisit({
      organizationId: orgAId,
      teacherUserId: teacherA2Id,
      subjectAr: "لغتي الجميلة",
      gradeLabelAr: "الخامس الابتدائي",
      lessonTitleAr: "أنواع الجموع",
      visitDateIso: "2026-10-18",
      periodIndex: 4,
      criteriaScores: buildCriteriaScoresByDomain({
        planning_preparation: 5,
        teaching_strategies: 5,
        classroom_management: 5,
        assessment_feedback: 5,
        learning_impact: 5,
      }),
    });
    expect(visit2.observation.weightedScore100).toBe(100);

    // 5) Visibility scoping: admin sees BOTH; teacherA1 sees ONLY their own!
    const adminList = await principalCaller.listClassroomVisits({ organizationId: orgAId });
    expect(adminList.viewerScope).toBe("organization");
    expect(adminList.visits.map(v => v.id)).toEqual(
      expect.arrayContaining([visit1.observation.id, visit2.observation.id]),
    );

    const teacher1List = await teacher1Caller.listClassroomVisits({
      organizationId: orgAId,
      teacherUserId: teacherA2Id, // attempting to peek at teacherA2 must be ignored!
    });
    expect(teacher1List.viewerScope).toBe("self_or_observer");
    expect(teacher1List.visits.every(v => v.teacherUserId === teacherA1Id)).toBe(true);
    expect(teacher1List.visits.some(v => v.id === visit2.observation.id)).toBe(false);

    // 6) Acknowledgment: ONLY observed teacherA1 can acknowledge
    await expect(
      teacher2Caller.acknowledgeClassroomVisit({
        organizationId: orgAId,
        observationId: visit1.observation.id,
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining(VISIT_TEACHER_ONLY_CODE),
    });

    const acked = await teacher1Caller.acknowledgeClassroomVisit({
      organizationId: orgAId,
      observationId: visit1.observation.id,
      teacherAckNoteAr: "تم الاطلاع على الملاحظات وسأرفع تظلمًا على معيار التقويم.",
    });
    expect(acked.observation.status).toBe("acknowledged");

    // 7) Appeal channel: ONLY observed teacherA1 can submit; duplicate active appeal -> 409 CONFLICT
    await expect(
      principalCaller.submitVisitAppeal({
        organizationId: orgAId,
        observationId: visit1.observation.id,
        disputedCriteriaCodes: ["CV-16"],
        reasonAr: "محاولة رفع تظلم من غير المعلم المعني",
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining(VISIT_TEACHER_ONLY_CODE),
    });

    await expect(
      teacher2Caller.submitVisitAppeal({
        organizationId: orgAId,
        observationId: visit1.observation.id,
        disputedCriteriaCodes: ["CV-16"],
        reasonAr: "محاولة رفع تظلم من معلم آخر غير معني بالزيارة",
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining(VISIT_TEACHER_ONLY_CODE),
    });

    const appealRes = await teacher1Caller.submitVisitAppeal({
      organizationId: orgAId,
      observationId: visit1.observation.id,
      disputedCriteriaCodes: ["CV-16", "CV-18"],
      reasonAr: "تم تنفيذ التقويم التكويني وتذاكر الخروج في الدقائق العشر الأخيرة بشواهد موثقة.",
      supportingEvidenceNoteAr: "مرفق سجل تذاكر الخروج وأوراق العمل الصفية.",
    });
    expect(appealRes.appeal.status).toBe("pending");
    expect(appealRes.appeal.activeLockKey).toBe(`active:${visit1.observation.id}`);

    // Duplicate active appeal MUST be blocked with 409 CONFLICT
    await expect(
      teacher1Caller.submitVisitAppeal({
        organizationId: orgAId,
        observationId: visit1.observation.id,
        disputedCriteriaCodes: ["CV-17"],
        reasonAr: "محاولة رفع تظلم ثانٍ نشط قبل البت في الأول.",
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining(CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE),
    });

    // 8) Resolution: strictly active school admin / principal / VP ONLY!
    await expect(
      teacher1Caller.resolveVisitAppeal({
        organizationId: orgAId,
        appealId: appealRes.appeal.id,
        decision: "upheld",
        resolutionNoteAr: "محاولة معلم البت في تظلمه بنفسه.",
        adjustedWeightedScore100: 95,
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining(VISIT_LEADERSHIP_FORBIDDEN_CODE),
    });

    await expect(
      principalBCaller.resolveVisitAppeal({
        organizationId: orgAId,
        appealId: appealRes.appeal.id,
        decision: "dismissed",
        resolutionNoteAr: "محاولة مدير مدرسة أخرى البت في التظلم.",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Active VP (`deputy-educational`) resolves the appeal cleanly
    const resolved = await vpCaller.resolveVisitAppeal({
      organizationId: orgAId,
      appealId: appealRes.appeal.id,
      decision: "partially_upheld",
      resolutionNoteAr: "بعد مراجعة شواهد تذاكر الخروج تم تعديل درجة مجال التقويم الصفي.",
      adjustedWeightedScore100: 86,
    });
    expect(resolved.appeal.status).toBe("partially_upheld");
    expect(resolved.appeal.activeLockKey).toBeNull();
    expect(resolved.observation.status).toBe("finalized");
    expect(resolved.observation.weightedScore100).toBe(86);

    // 8b) Regression test (Medium #3): Finalized visit MUST NOT allow re-appeal or revert to "appealed"
    await expect(
      teacher1Caller.submitVisitAppeal({
        organizationId: orgAId,
        observationId: visit1.observation.id,
        disputedCriteriaCodes: ["CV-19"],
        reasonAr: "محاولة رفع تظلم جديد بعد اعتماد الاستمارة نهائيًا.",
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("VISIT_OBSERVATION_FINALIZED"),
    });

    const dbCheck = (await getDb())!;
    const [finalizedRow] = await dbCheck
      .select({ status: classroomVisitObservations.status })
      .from(classroomVisitObservations)
      .where(eq(classroomVisitObservations.id, visit1.observation.id))
      .limit(1);
    expect(finalizedRow?.status).toBe("finalized");

    // 9) Commercial PDF export: blocked for other teacher, succeeds with real %PDF- for observed teacher
    await expect(
      teacher2Caller.exportClassroomVisitPdf({
        organizationId: orgAId,
        observationId: visit1.observation.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const visitPdf = await teacher1Caller.exportClassroomVisitPdf({
      organizationId: orgAId,
      observationId: visit1.observation.id,
    });
    const visitPdfBuf = Buffer.from(visitPdf.pdfBase64, "base64");
    expect(visitPdf.mimeType).toBe("application/pdf");
    expect(visitPdfBuf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(visitPdf.bytes).toBeGreaterThan(4000);
    expect(visitPdf.html).toContain('data-sers-header-mode="commercial"');
    expect(visitPdf.html).toContain("86 / 100");
    expect(visitPdf.html).toContain(visit1.observation.verifyCode12);
    expect(visitPdf.html).not.toContain("قائد مدرسة");
    expect(visitPdf.html).not.toContain("إبلاس");
  }, 30_000);
});

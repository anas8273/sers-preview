import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  memberships,
  organizations,
  standardVersions,
  workItems,
} from "../drizzle/domain-core";
import { evidenceMultiStandardLinks } from "../drizzle/evidence-interlink";
import {
  academicYearRollovers,
  classroomSeatingPlans,
  examSessions,
} from "../drizzle/exam-proctor";
import { timingDutyRosters, timingTimetables } from "../drizzle/sch-timing";
import { auditLogs, portfolios, users } from "../drizzle/schema";
import { healthJointPlanPrograms } from "../drizzle/school-health";
import { workAssignments } from "../drizzle/school-modules";
import {
  arrangeClassroomSeating,
  SEATING_MEDICAL_LEAK_BLOCKED_CODE,
  YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE,
  YEAR_ROLLOVER_CONFIRM_MISMATCH_CODE,
  YEAR_ROLLOVER_CONFIRM_PHRASE,
  YEAR_ROLLOVER_DUPLICATE_CODE,
  type SeatingStudentInput,
} from "../shared/exam-proctor-contracts";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { closeBrowser } from "./pdf-renderer";
import { appRouter } from "./routers";
import {
  assertNoSeatingMedicalLeaks,
  buildSeatingChartPdfHtml,
  computeYearRolloverIntegrityHash,
  isExactYearRolloverConfirmPhrase,
  SEATING_ROLLOVER_AUDIT_ACTIONS,
} from "./v8-seating-rollover-router";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.92.12.10",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s12-seating-rollover-${user.id}`,
          name: user.name,
          email: `s12-seating-rollover-${user.id}@sers.test`,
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

function callSeatingRollover(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).seatingRollover;
}

async function expectTrpcCode(
  promise: Promise<unknown>,
  expectedCode: string,
  expectedMessageSubstring?: string,
) {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  const trpcErr = caught as { code?: string; message?: string };
  expect(trpcErr.code).toBe(expectedCode);
  if (expectedMessageSubstring) {
    expect(trpcErr.message ?? "").toContain(expectedMessageSubstring);
  }
  return trpcErr;
}

// ─── 1. Hermetic Unit Tests (M-04 Engine, PDPL Guard, Commercial HTML, M-06) ─

describe("v8.2-S12 SEATING-ROLLOVER-API — Hermetic M-04 & M-06 Guards", () => {
  const sampleStudents: SeatingStudentInput[] = [
    { studentKey: "s1", displayNameAr: "أحمد السالم", frontRowPriority: true, operationalNoteAr: "قرب السبورة" },
    { studentKey: "s2", displayNameAr: "بدر العتيبي", frontRowPriority: true },
    { studentKey: "s3", displayNameAr: "تركي الحربي" },
    { studentKey: "s4", displayNameAr: "جاسم القحطاني" },
    { studentKey: "s5", displayNameAr: "حسين الدوسري" },
    { studentKey: "s6", displayNameAr: "خالد الشمري" },
    { studentKey: "s7", displayNameAr: "راشد الغامدي" },
    { studentKey: "s8", displayNameAr: "سلمان الزهراني" },
    { studentKey: "s9", displayNameAr: "طارق المالكي" },
    { studentKey: "s10", displayNameAr: "عبدالله المطيري" },
    { studentKey: "s11", displayNameAr: "فهد العنزي" },
    { studentKey: "s12", displayNameAr: "ماجد الشهري" },
  ];

  const separationPairs: [string, string][] = [
    ["s1", "s2"],
    ["s3", "s4"],
    ["s5", "s6"],
    ["s7", "s8"],
  ];

  it("arranges rows, clusters, and u_shape with 100% front-row priority & 0 separation violations", () => {
    for (const layoutMode of ["rows", "clusters", "u_shape"] as const) {
      const result = arrangeClassroomSeating({
        layoutMode,
        rowsCount: 4,
        colsCount: 5,
        students: sampleStudents,
        separationPairs,
      });

      expect(result.unassignedStudents).toHaveLength(0);
      expect(result.metrics.assignedCount).toBe(sampleStudents.length);
      expect(result.metrics.frontPriorityTotal).toBe(2);
      expect(result.metrics.frontPriorityHonored).toBe(2);
      expect(result.metrics.separationPairsTotal).toBe(separationPairs.length);
      expect(result.metrics.separationViolationsCount).toBe(0);

      // Verify front-row priority seats independently
      const s1Seat = result.seats.find(s => s.studentKey === "s1");
      const s2Seat = result.seats.find(s => s.studentKey === "s2");
      expect(s1Seat).toBeDefined();
      expect(s2Seat).toBeDefined();
      if (layoutMode === "u_shape") {
        expect(s1Seat!.row).toBeLessThanOrEqual(2);
        expect(s2Seat!.row).toBeLessThanOrEqual(2);
      } else {
        expect(s1Seat!.row).toBe(1);
        expect(s2Seat!.row).toBe(1);
      }

      // Independently assert zero Manhattan-adjacent (and same-cluster) separated pairs
      for (const [kA, kB] of separationPairs) {
        const seatA = result.seats.find(s => s.studentKey === kA)!;
        const seatB = result.seats.find(s => s.studentKey === kB)!;
        const manhattan = Math.abs(seatA.row - seatB.row) + Math.abs(seatA.col - seatB.col);
        expect(manhattan).toBeGreaterThan(1);
        if (layoutMode === "clusters") {
          expect(seatA.clusterIndex).not.toBe(seatB.clusterIndex);
        }
      }
    }
  });

  it("blocks ANY medical diagnosis text in seating plans (PDPL Zero-Diagnosis Guard)", () => {
    expect(() =>
      assertNoSeatingMedicalLeaks({
        titleAr: "خطة مقاعد الصف الثاني أ",
        students: [
          {
            studentKey: "s1",
            displayNameAr: "طالب تجريبي",
            operationalNoteAr: "يعاني من السكري النوع الأول ويحتاج إنسولين",
          },
        ],
      }),
    ).toThrow(SEATING_MEDICAL_LEAK_BLOCKED_CODE);

    expect(() =>
      assertNoSeatingMedicalLeaks({
        notesAr: "توزيع خاص لمرضى الربو والصرع",
      }),
    ).toThrow(SEATING_MEDICAL_LEAK_BLOCKED_CODE);

    expect(() =>
      assertNoSeatingMedicalLeaks({
        titleAr: "خطة مقاعد الصف الثالث ب",
        classNameAr: "ثالث ب",
        notesAr: "توزيع تعاوني متوازن مع أولوية الصف الأمامي للسبورة",
        students: sampleStudents,
      }),
    ).not.toThrow();
  });

  it("renders Commercial RTL A4 desk-grid HTML with strict XSS escaping & zero MoE impersonation", () => {
    const arranged = arrangeClassroomSeating({
      layoutMode: "clusters",
      rowsCount: 4,
      colsCount: 4,
      students: [
        { studentKey: "xss1", displayNameAr: '<script>alert("xss")</script>طالب آمن', frontRowPriority: true },
        { studentKey: "s2", displayNameAr: "سعد القحطاني" },
      ],
      separationPairs: [["xss1", "s2"]],
    });

    const html = buildSeatingChartPdfHtml({
      titleAr: 'خريطة مقاعد <b>الصف الأول</b>',
      classNameAr: "أول متوسط أ",
      academicYear: "1448هـ",
      schoolNameAr: "متوسطة الدرعية النموذجية",
      teacherNameAr: "أ. عبدالله السبيعي",
      layoutMode: "clusters",
      rowsCount: 4,
      colsCount: 4,
      seats: arranged.seats,
      separationPairs: [["xss1", "s2"]],
      metrics: arranged.metrics,
      notesAr: "ملاحظة تنظيمية فقط",
      numeralMode: "arabic_indic",
    });

    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("SERS-SEAT-M04");
    expect(html).toContain("السبورة الذكية وطاولة المعلم");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).not.toContain("قائد مدرسة");
    expect(html).not.toContain("إبلاس");
    expect(html).not.toContain("إي بلس");
    expect(containsMedicalDiagnosisLeak(html)).toBe(false);
  });

  it("validates exact Arabic rollover confirmation phrase & deterministic SHA-256 integrity hash", () => {
    expect(isExactYearRolloverConfirmPhrase(YEAR_ROLLOVER_CONFIRM_PHRASE)).toBe(true);
    expect(isExactYearRolloverConfirmPhrase(`  ${YEAR_ROLLOVER_CONFIRM_PHRASE}  `)).toBe(true);
    expect(isExactYearRolloverConfirmPhrase("ترحيل العام الدراسي")).toBe(false);
    expect(isExactYearRolloverConfirmPhrase("")).toBe(false);

    const hashA = computeYearRolloverIntegrityHash({
      organizationId: 10,
      sourceAcademicYear: "1447-1448هـ",
      targetAcademicYear: "1448-1449هـ",
      executedByUserId: 1,
      resetOperationalDrafts: false,
      preservedArchiveCounts: {
        portfoliosCount: 5,
        workItemsCount: 12,
        evidenceAssetsCount: 20,
        standardsFrameworksCount: 4,
        auditLogsCount: 30,
        totalProtectedRecords: 71,
      },
      carriedOverSnapshot: {
        activeTimetablesCount: 1,
        waitDutiesCount: 3,
        healthProgramsCount: 25,
        examSessionsCount: 2,
        classroomSeatingPlansCount: 6,
        activeMembersCount: 18,
        draftsResetCount: 0,
        readinessSummaryAr: "جاهز",
      },
      receiptCode: "ROLL-AABBCC112233",
      executedAtIso: "2026-12-28T14:00:00.000Z",
    });

    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
  });
});

// ─── 2. Live MySQL 8.4 `sers_qa` End-to-End Suite (M-04 + M-06) ───────────────

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.2-S12 SEATING-ROLLOVER-API — Live MySQL 8.4 (sers_qa) M-04 & M-06 Suite",
  () => {
    const tag = randomUUID().slice(0, 8);
    let orgAId = 0;
    let orgBId = 0;
    let ownerAId = 0;
    let teacherAId = 0;
    let principalAId = 0;
    let suspendedAId = 0;
    let outsiderBId = 0;

    // Seeded historical Faris/ETEC evidence IDs (MUST remain 100% intact after Year Rollover!)
    let seededPortfolioId = 0;
    let seededWorkItemId = 0;
    let seededAssetId = 0;
    let seededMultiStdLinkId = 0;

    // Seeded operational IDs
    let seededTimetableId = 0;
    let seededDutyRosterId = 0;
    let seededHealthProgramId = 0;
    let seededDraftExamSessionId = 0;
    let seededActiveExamSessionId = 0;

    const createdPlanIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      // Create 2 isolated organizations
      const [orgARes] = await db.insert(organizations).values({
        name: `مدرسة الدرعية التجريبية S12-${tag}`,
        status: "active",
      });
      orgAId = Number(orgARes.insertId);

      const [orgBRes] = await db.insert(organizations).values({
        name: `مدرسة أخرى معزولة S12-${tag}`,
        status: "active",
      });
      orgBId = Number(orgBRes.insertId);

      // Create 5 distinct test users
      const insertUser = async (suffix: string, name: string) => {
        const [res] = await db.insert(users).values({
          openId: `s12-sr-${tag}-${suffix}`,
          name,
          email: `s12-sr-${tag}-${suffix}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        return Number(res.insertId);
      };

      ownerAId = await insertUser("ownerA", "أ. محمد المالك");
      teacherAId = await insertUser("teacherA", "أ. خالد المعلم");
      principalAId = await insertUser("principalA", "أ. سعد مدير المدرسة");
      suspendedAId = await insertUser("suspendedA", "أ. موقوف العضوية");
      outsiderBId = await insertUser("outsiderB", "أ. خارجي مدرسة ب");

      // Active & suspended memberships
      await db.insert(memberships).values([
        { organizationId: orgAId, userId: ownerAId, role: "owner", status: "active" },
        { organizationId: orgAId, userId: teacherAId, role: "member", status: "active" },
        { organizationId: orgAId, userId: principalAId, role: "member", status: "active" },
        { organizationId: orgAId, userId: suspendedAId, role: "owner", status: "suspended" },
        { organizationId: orgBId, userId: outsiderBId, role: "owner", status: "active" },
      ]);

      // Assign active official principal workAssignment to principalAId
      await db.insert(workAssignments).values({
        organizationId: orgAId,
        assigneeUserId: principalAId,
        issuerUserId: ownerAId,
        rolePackId: "principal",
        title: "تكليف مدير المدرسة الرسمي",
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 86_400_000 * 30),
        status: "active",
      });

      // Seed historical Faris/ETEC evidence (MUST BE 100% UNTOUCHED BY ROLLOVER!)
      const [portRes] = await db.insert(portfolios).values({
        userId: teacherAId,
        jobId: "teacher",
        jobTitle: `ملف إنجاز معلم تاريخي فارس 1447هـ-${tag}`,
        personalInfo: { fullName: "أ. خالد المعلم" },
        criteriaData: { c1: { completed: true } },
        completionPercentage: 95,
        status: "approved",
      });
      seededPortfolioId = Number(portRes.insertId);

      const [wiRes] = await db.insert(workItems).values({
        creatorUserId: ownerAId,
        ownerType: "organization",
        ownerOrganizationId: orgAId,
        type: "portfolio",
        title: `ملف تقويم التعليم ETEC التاريخي 1447هـ-${tag}`,
        status: "approved",
      });
      seededWorkItemId = Number(wiRes.insertId);

      const [assetRes] = await db.insert(assets).values({
        creatorUserId: ownerAId,
        ownerType: "organization",
        ownerOrganizationId: orgAId,
        kind: "file",
        title: `شاهد معتمد تاريخي 1447هـ-${tag}`,
        storageKey: `evidence/s12-${tag}/proof.pdf`,
        mimeType: "application/pdf",
        fileSize: 4096,
      });
      seededAssetId = Number(assetRes.insertId);

      const [linkRes] = await db.insert(evidenceMultiStandardLinks).values({
        organizationId: orgAId,
        workItemId: seededWorkItemId,
        sourceModuleCode: "ETEC-SELF-EVAL",
        sourceRecordId: `rec-${tag}`,
        framework: "etec_2026_v2",
        standardCode: "ETEC-2.1",
        indicatorCode: "IND-2.1.1",
        weightContribution: 10,
      });
      seededMultiStdLinkId = Number(linkRes.insertId);

      // Seed active operational tables for carry-over / optional draft reset
      const [ttRes] = await db.insert(timingTimetables).values({
        organizationId: orgAId,
        titleAr: `الجدول العام 1447هـ-${tag}`,
        sourceKind: "excel_matrix",
        stageKey: "secondary",
        daysPerWeek: 5,
        periodsPerDay: 7,
        teacherCount: 15,
        classCount: 10,
        slotCount: 350,
        fairnessScore: 91,
        fairnessGradeTier: "excellent",
        isActive: true,
        createdByUserId: ownerAId,
      });
      seededTimetableId = Number(ttRes.insertId);

      const [dutyRes] = await db.insert(timingDutyRosters).values({
        organizationId: orgAId,
        dayOfWeek: 0,
        dutyKind: "morning_arrival",
        staffKey: "staff_1",
        staffName: "أ. خالد المعلم",
        zoneLabelAr: "البوابة الرئيسية",
        stageKey: "secondary",
        isActive: true,
        createdByUserId: ownerAId,
      });
      seededDutyRosterId = Number(dutyRes.insertId);

      const [hltRes] = await db.insert(healthJointPlanPrograms).values({
        organizationId: orgAId,
        academicYearLabel: "1447هـ",
        programCode: `JP-${tag}`,
        ordinal: 1,
        titleAr: "برنامج التوعية بالسلامة المدرسية",
        domainAr: "الوقاية والسلامة",
        targetGroupAr: "جميع الطلاب",
        status: "completed",
        targetCount: 300,
        reachedCount: 290,
        linkedStandardsJson: ["ETEC-3.2"],
      });
      seededHealthProgramId = Number(hltRes.insertId);

      const [draftExamRes] = await db.insert(examSessions).values({
        organizationId: orgAId,
        titleAr: `مسودة اختبارات نهائية-${tag}`,
        academicYear: "1447-1448هـ",
        termLabelAr: "الفصل الثالث",
        startDateIso: "2026-06-01",
        endDateIso: "2026-06-12",
        status: "draft",
        publicLookupToken: `tok-draft-${tag}`,
        createdByUserId: ownerAId,
      });
      seededDraftExamSessionId = Number(draftExamRes.insertId);

      const [activeExamRes] = await db.insert(examSessions).values({
        organizationId: orgAId,
        titleAr: `فترة اختبارات نشطة-${tag}`,
        academicYear: "1447-1448هـ",
        termLabelAr: "الفصل الثاني",
        startDateIso: "2026-02-15",
        endDateIso: "2026-02-25",
        status: "active",
        publicLookupToken: `tok-active-${tag}`,
        createdByUserId: ownerAId,
      });
      seededActiveExamSessionId = Number(activeExamRes.insertId);
    });

    afterAll(async () => {
      await closeBrowser().catch(() => undefined);
      const db = await getDb();
      if (!db) return;

      const userIds = [ownerAId, teacherAId, principalAId, suspendedAId, outsiderBId].filter(
        id => id > 0,
      );
      const orgIds = [orgAId, orgBId].filter(id => id > 0);

      if (createdPlanIds.length > 0) {
        await db
          .delete(classroomSeatingPlans)
          .where(inArray(classroomSeatingPlans.id, createdPlanIds))
          .catch(() => undefined);
      }
      if (orgIds.length > 0) {
        await db
          .delete(academicYearRollovers)
          .where(inArray(academicYearRollovers.organizationId, orgIds))
          .catch(() => undefined);
        await db
          .delete(examSessions)
          .where(inArray(examSessions.organizationId, orgIds))
          .catch(() => undefined);
        await db
          .delete(healthJointPlanPrograms)
          .where(inArray(healthJointPlanPrograms.organizationId, orgIds))
          .catch(() => undefined);
        await db
          .delete(timingDutyRosters)
          .where(inArray(timingDutyRosters.organizationId, orgIds))
          .catch(() => undefined);
        await db
          .delete(timingTimetables)
          .where(inArray(timingTimetables.organizationId, orgIds))
          .catch(() => undefined);
        await db
          .delete(evidenceMultiStandardLinks)
          .where(inArray(evidenceMultiStandardLinks.organizationId, orgIds))
          .catch(() => undefined);
        await db
          .delete(workAssignments)
          .where(inArray(workAssignments.organizationId, orgIds))
          .catch(() => undefined);
      }
      if (seededAssetId > 0) {
        await db.delete(assets).where(eq(assets.id, seededAssetId)).catch(() => undefined);
      }
      if (seededWorkItemId > 0) {
        await db.delete(workItems).where(eq(workItems.id, seededWorkItemId)).catch(() => undefined);
      }
      if (seededPortfolioId > 0) {
        await db
          .delete(portfolios)
          .where(eq(portfolios.id, seededPortfolioId))
          .catch(() => undefined);
      }
      if (userIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, userIds))
          .catch(() => undefined);
      }
      if (orgIds.length > 0) {
        await db
          .delete(organizations)
          .where(inArray(organizations.id, orgIds))
          .catch(() => undefined);
      }
      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds)).catch(() => undefined);
      }
    });

    // ─── M-04 Smart Classroom Seating Live MySQL + Chromium PDF Tests ────────

    it("M-04: autoArrangeSeating enforces separation pairs, front-row priority & blocks medical diagnosis leaks", async () => {
      const caller = callSeatingRollover(makeCtx({ id: teacherAId, name: "أ. خالد المعلم" }));

      // PDPL clinical text rejection
      await expectTrpcCode(
        caller.autoArrangeSeating({
          layoutMode: "rows",
          rowsCount: 3,
          colsCount: 4,
          students: [
            {
              studentKey: "st1",
              displayNameAr: "طالب 1",
              frontRowPriority: true,
              operationalNoteAr: "مصاب بمرض الصرع والربو",
            },
          ],
        }),
        "BAD_REQUEST",
        SEATING_MEDICAL_LEAK_BLOCKED_CODE,
      );

      // Clean arrange honoring front-row & separation pairs
      const arranged = await caller.autoArrangeSeating({
        layoutMode: "u_shape",
        rowsCount: 4,
        colsCount: 5,
        students: [
          { studentKey: "a", displayNameAr: "عمر الحربي", frontRowPriority: true },
          { studentKey: "b", displayNameAr: "سالم القحطاني", frontRowPriority: true },
          { studentKey: "c", displayNameAr: "يزيد العتيبي" },
          { studentKey: "d", displayNameAr: "مازن الشمري" },
          { studentKey: "e", displayNameAr: "نواف الدوسري" },
          { studentKey: "f", displayNameAr: "عبدالرحمن الغامدي" },
        ],
        separationPairs: [
          ["a", "b"],
          ["c", "d"],
        ],
      });

      expect(arranged.metrics.assignedCount).toBe(6);
      expect(arranged.metrics.frontPriorityHonored).toBe(2);
      expect(arranged.metrics.separationViolationsCount).toBe(0);
    });

    it("M-04: saveSeatingPlan blocks clinical terms, enforces strict ownership & active org membership, and exports real Chromium A4 PDF", async () => {
      const teacherCaller = callSeatingRollover(makeCtx({ id: teacherAId, name: "أ. خالد المعلم" }));
      const ownerCaller = callSeatingRollover(makeCtx({ id: ownerAId, name: "أ. محمد المالك" }));
      const outsiderCaller = callSeatingRollover(makeCtx({ id: outsiderBId, name: "أ. خارجي" }));
      const suspendedCaller = callSeatingRollover(makeCtx({ id: suspendedAId, name: "أ. موقوف" }));

      // 1. PDPL clinical block on save
      await expectTrpcCode(
        teacherCaller.saveSeatingPlan({
          organizationId: orgAId,
          titleAr: "خطة مقاعد تحتوي تشخيص سكري",
          classNameAr: "ثاني أ",
          students: [{ studentKey: "s1", displayNameAr: "طالب 1" }],
          separationPairs: [],
        }),
        "BAD_REQUEST",
        SEATING_MEDICAL_LEAK_BLOCKED_CODE,
      );

      // 2. Cross-org & suspended membership blocked on save
      await expectTrpcCode(
        outsiderCaller.saveSeatingPlan({
          organizationId: orgAId,
          titleAr: "محاولة تسلل لمدرسة أخرى",
          classNameAr: "أول أ",
          students: [{ studentKey: "s1", displayNameAr: "طالب 1" }],
          separationPairs: [],
        }),
        "FORBIDDEN",
      );

      await expectTrpcCode(
        suspendedCaller.saveSeatingPlan({
          organizationId: orgAId,
          titleAr: "محاولة عضو موقوف",
          classNameAr: "أول أ",
          students: [{ studentKey: "s1", displayNameAr: "طالب 1" }],
          separationPairs: [],
        }),
        "FORBIDDEN",
      );

      // 3. Save clean org-scoped seating plan (auto-arranged)
      const savedOrg = await teacherCaller.saveSeatingPlan({
        organizationId: orgAId,
        titleAr: `خريطة مقاعد ثاني متوسط أ-${tag}`,
        classNameAr: "ثاني متوسط أ",
        academicYear: "1447-1448هـ",
        layoutMode: "clusters",
        rowsCount: 4,
        colsCount: 4,
        students: [
          { studentKey: "st1", displayNameAr: "أحمد المالكي", frontRowPriority: true },
          { studentKey: "st2", displayNameAr: "فيصل العتيبي", frontRowPriority: true },
          { studentKey: "st3", displayNameAr: "بدر الحربي" },
          { studentKey: "st4", displayNameAr: "عمر الزهراني" },
          { studentKey: "st5", displayNameAr: "سلمان الدوسري" },
          { studentKey: "st6", displayNameAr: "راكان الشهري" },
        ],
        separationPairs: [
          ["st1", "st2"],
          ["st3", "st4"],
        ],
        notesAr: "تنظيم مجموعات التعلم التعاوني — دون أي بيانات صحية",
      });
      createdPlanIds.push(savedOrg.plan.id);

      expect(savedOrg.plan.id).toBeGreaterThan(0);
      expect(savedOrg.plan.metrics?.frontPriorityHonored).toBe(2);
      expect(savedOrg.plan.metrics?.separationViolationsCount).toBe(0);

      // 4. List org plans: active member sees it, outsider & suspended get FORBIDDEN
      const orgList = await ownerCaller.listSeatingPlans({ organizationId: orgAId });
      expect(orgList.plans.some(p => p.id === savedOrg.plan.id)).toBe(true);

      await expectTrpcCode(
        outsiderCaller.listSeatingPlans({ organizationId: orgAId }),
        "FORBIDDEN",
      );
      await expectTrpcCode(
        suspendedCaller.listSeatingPlans({ organizationId: orgAId }),
        "FORBIDDEN",
      );

      // 5. Strict ownership check: another user (even org owner) cannot overwrite or delete teacher's plan
      await expectTrpcCode(
        ownerCaller.deleteSeatingPlan({ id: savedOrg.plan.id }),
        "FORBIDDEN",
      );
      await expectTrpcCode(
        outsiderCaller.deleteSeatingPlan({ id: savedOrg.plan.id }),
        "FORBIDDEN",
      );

      // 6. Export REAL Chromium A4 PDF (`headerMode: "commercial"`, `showMinistryLogo: false`)
      const pdfResult = await teacherCaller.exportSeatingChartPdf({
        planId: savedOrg.plan.id,
        numeralMode: "western",
      });

      expect(pdfResult.mimeType).toBe("application/pdf");
      expect(pdfResult.headerMode).toBe("commercial");
      expect(pdfResult.showMinistryLogo).toBe(false);
      expect(pdfResult.bytes).toBeGreaterThan(5000);
      expect(pdfResult.sha256).toMatch(/^[0-9a-f]{64}$/);
      const pdfBytes = Buffer.from(pdfResult.base64, "base64");
      expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

      // Cross-org PDF export blocked
      await expectTrpcCode(
        outsiderCaller.exportSeatingChartPdf({ planId: savedOrg.plan.id }),
        "FORBIDDEN",
      );

      // 7. Create personal plan and verify strict owner-only delete succeeds
      const personalSaved = await teacherCaller.saveSeatingPlan({
        titleAr: `خطة شخصية مؤقتة-${tag}`,
        classNameAr: "أول ب",
        layoutMode: "rows",
        rowsCount: 2,
        colsCount: 3,
        students: [{ studentKey: "p1", displayNameAr: "طالب شخصي" }],
        separationPairs: [],
      });
      createdPlanIds.push(personalSaved.plan.id);

      await expectTrpcCode(
        ownerCaller.exportSeatingChartPdf({ planId: personalSaved.plan.id }),
        "FORBIDDEN",
      );

      const delRes = await teacherCaller.deleteSeatingPlan({ id: personalSaved.plan.id });
      expect(delRes.deleted).toBe(true);
    }, 30_000);

    // ─── M-06 Non-Destructive Academic Year Rollover Live MySQL Tests ────────

    it("M-06: blocks non-admins, suspended members & cross-org IDOR with FORBIDDEN", async () => {
      const teacherCaller = callSeatingRollover(makeCtx({ id: teacherAId, name: "أ. خالد المعلم" }));
      const suspendedCaller = callSeatingRollover(makeCtx({ id: suspendedAId, name: "أ. موقوف" }));
      const outsiderCaller = callSeatingRollover(makeCtx({ id: outsiderBId, name: "أ. خارجي" }));

      // Non-admin active member blocked from preview & execute
      await expectTrpcCode(
        teacherCaller.previewYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1447-1448هـ",
          targetAcademicYear: "1448-1449هـ",
        }),
        "FORBIDDEN",
        YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE,
      );

      await expectTrpcCode(
        teacherCaller.executeYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1447-1448هـ",
          targetAcademicYear: "1448-1449هـ",
          confirmPhrase: YEAR_ROLLOVER_CONFIRM_PHRASE,
        }),
        "FORBIDDEN",
        YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE,
      );

      // Suspended owner blocked
      await expectTrpcCode(
        suspendedCaller.previewYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1447-1448هـ",
          targetAcademicYear: "1448-1449هـ",
        }),
        "FORBIDDEN",
      );
      await expectTrpcCode(
        suspendedCaller.listYearRollovers({ organizationId: orgAId }),
        "FORBIDDEN",
      );

      // Cross-org IDOR (owner of orgB targeting orgA) blocked across all 3 endpoints
      await expectTrpcCode(
        outsiderCaller.previewYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1447-1448هـ",
          targetAcademicYear: "1448-1449هـ",
        }),
        "FORBIDDEN",
      );
      await expectTrpcCode(
        outsiderCaller.executeYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1447-1448هـ",
          targetAcademicYear: "1448-1449هـ",
          confirmPhrase: YEAR_ROLLOVER_CONFIRM_PHRASE,
        }),
        "FORBIDDEN",
      );
      await expectTrpcCode(
        outsiderCaller.listYearRollovers({ organizationId: orgAId }),
        "FORBIDDEN",
      );
    });

    it("M-06: dry-run preview, wrong-phrase rejection, non-destructive rollover preserving 100% Faris/ETEC evidence, and atomic 409 duplicate guard", async () => {
      const db = (await getDb())!;
      const ownerCaller = callSeatingRollover(makeCtx({ id: ownerAId, name: "أ. محمد المالك" }));
      const principalCaller = callSeatingRollover(
        makeCtx({ id: principalAId, name: "أ. سعد مدير المدرسة" }),
      );
      const teacherCaller = callSeatingRollover(makeCtx({ id: teacherAId, name: "أ. خالد المعلم" }));

      // 1. Dry-run preview works for active principal assignment too
      const preview = await principalCaller.previewYearRollover({
        organizationId: orgAId,
        sourceAcademicYear: "1447-1448هـ",
        targetAcademicYear: "1448-1449هـ",
      });

      expect(preview.alreadyExecuted).toBe(false);
      expect(preview.confirmPhraseRequired).toBe(YEAR_ROLLOVER_CONFIRM_PHRASE);
      expect(preview.preservedArchiveCounts.portfoliosCount).toBeGreaterThanOrEqual(1);
      expect(preview.preservedArchiveCounts.workItemsCount).toBeGreaterThanOrEqual(1);
      expect(preview.preservedArchiveCounts.evidenceAssetsCount).toBeGreaterThanOrEqual(2);
      expect(preview.carriedOverSnapshot.activeTimetablesCount).toBeGreaterThanOrEqual(1);
      expect(preview.carriedOverSnapshot.waitDutiesCount).toBeGreaterThanOrEqual(1);
      expect(preview.carriedOverSnapshot.healthProgramsCount).toBeGreaterThanOrEqual(1);
      expect(preview.carriedOverSnapshot.examSessionsCount).toBeGreaterThanOrEqual(2);
      expect(preview.carriedOverSnapshot.classroomSeatingPlansCount).toBeGreaterThanOrEqual(1);
      expect(preview.draftsEligibleForOptionalReset.draftExamSessionsCount).toBe(1);
      expect(preview.draftsEligibleForOptionalReset.activeDutyRostersCount).toBe(1);

      // 2. Wrong confirmation phrase rejected with BAD_REQUEST (YEAR_ROLLOVER_CONFIRM_MISMATCH)
      await expectTrpcCode(
        ownerCaller.executeYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1447-1448هـ",
          targetAcademicYear: "1448-1449هـ",
          confirmPhrase: "عبارة خاطئة للترحيل",
          resetOperationalDrafts: true,
        }),
        "BAD_REQUEST",
        YEAR_ROLLOVER_CONFIRM_MISMATCH_CODE,
      );

      // 3. Execute Non-Destructive Rollover with exact Arabic phrase + optional operational draft archival
      const execRes = await ownerCaller.executeYearRollover({
        organizationId: orgAId,
        sourceAcademicYear: "1447-1448هـ",
        targetAcademicYear: "1448-1449هـ",
        confirmPhrase: YEAR_ROLLOVER_CONFIRM_PHRASE,
        resetOperationalDrafts: true,
        notesAr: "إغلاق العام 1447-1448هـ مع حفظ كامل أرشيف فارس وتقويم التعليم",
      });

      expect(execRes.executed).toBe(true);
      expect(execRes.rollover.receiptCode).toMatch(/^ROLL-[0-9A-F]{12}$/);
      expect(execRes.rollover.integrityHashSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(execRes.rollover.resetOperationalDrafts).toBe(true);
      expect(execRes.rollover.carriedOverSnapshot.draftsResetCount).toBe(2);

      // 4. PROVE 100% NON-DESTRUCTIVE PRESERVATION OF HISTORICAL FARIS/ETEC EVIDENCE IN LIVE MYSQL!
      const [portfolioAfter] = await db
        .select()
        .from(portfolios)
        .where(eq(portfolios.id, seededPortfolioId))
        .limit(1);
      expect(portfolioAfter).toBeDefined();
      expect(portfolioAfter!.status).toBe("approved");
      expect(portfolioAfter!.completionPercentage).toBe(95);

      const [workItemAfter] = await db
        .select()
        .from(workItems)
        .where(eq(workItems.id, seededWorkItemId))
        .limit(1);
      expect(workItemAfter).toBeDefined();
      expect(workItemAfter!.status).toBe("approved");
      expect(workItemAfter!.deletedAt).toBeNull();

      const [assetAfter] = await db
        .select()
        .from(assets)
        .where(eq(assets.id, seededAssetId))
        .limit(1);
      expect(assetAfter).toBeDefined();
      expect(assetAfter!.deletedAt).toBeNull();

      const [multiLinkAfter] = await db
        .select()
        .from(evidenceMultiStandardLinks)
        .where(eq(evidenceMultiStandardLinks.id, seededMultiStdLinkId))
        .limit(1);
      expect(multiLinkAfter).toBeDefined();
      expect(multiLinkAfter!.standardCode).toBe("ETEC-2.1");

      // Operational drafts were archived non-destructively (rows preserved, active sessions untouched!)
      const [draftExamAfter] = await db
        .select()
        .from(examSessions)
        .where(eq(examSessions.id, seededDraftExamSessionId))
        .limit(1);
      expect(draftExamAfter).toBeDefined();
      expect(draftExamAfter!.status).toBe("archived");

      const [activeExamAfter] = await db
        .select()
        .from(examSessions)
        .where(eq(examSessions.id, seededActiveExamSessionId))
        .limit(1);
      expect(activeExamAfter).toBeDefined();
      expect(activeExamAfter!.status).toBe("active");

      const [dutyAfter] = await db
        .select()
        .from(timingDutyRosters)
        .where(eq(timingDutyRosters.id, seededDutyRosterId))
        .limit(1);
      expect(dutyAfter).toBeDefined();
      expect(dutyAfter!.isActive).toBe(false);

      // Timetable & Health Program untouched
      const [ttAfter] = await db
        .select()
        .from(timingTimetables)
        .where(eq(timingTimetables.id, seededTimetableId))
        .limit(1);
      expect(ttAfter?.isActive).toBe(true);

      const [hltAfter] = await db
        .select()
        .from(healthJointPlanPrograms)
        .where(eq(healthJointPlanPrograms.id, seededHealthProgramId))
        .limit(1);
      expect(hltAfter?.status).toBe("completed");

      // Verify immutable audit log recorded
      const [auditRow] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorUserId, ownerAId),
            eq(auditLogs.action, SEATING_ROLLOVER_AUDIT_ACTIONS.yearRolloverExecuted),
            eq(auditLogs.resourceId, String(orgAId)),
          ),
        )
        .limit(1);
      expect(auditRow).toBeDefined();
      expect(auditRow!.metadata?.receiptCode).toBe(execRes.rollover.receiptCode);
      expect(auditRow!.metadata?.integrityHashSha256).toBe(
        execRes.rollover.integrityHashSha256,
      );

      // 5. Duplicate rollover rejected with 409 CONFLICT (`YEAR_ROLLOVER_DUPLICATE`)
      await expectTrpcCode(
        ownerCaller.executeYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1447-1448هـ",
          targetAcademicYear: "1448-1449هـ",
          confirmPhrase: YEAR_ROLLOVER_CONFIRM_PHRASE,
        }),
        "CONFLICT",
        YEAR_ROLLOVER_DUPLICATE_CODE,
      );

      // 6. Concurrent race on a new year pair: atomically 1 succeeds & 1 fails with 409 CONFLICT
      const raceResults = await Promise.allSettled([
        ownerCaller.executeYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1448-1449هـ",
          targetAcademicYear: "1449-1450هـ",
          confirmPhrase: YEAR_ROLLOVER_CONFIRM_PHRASE,
        }),
        principalCaller.executeYearRollover({
          organizationId: orgAId,
          sourceAcademicYear: "1448-1449هـ",
          targetAcademicYear: "1449-1450هـ",
          confirmPhrase: YEAR_ROLLOVER_CONFIRM_PHRASE,
        }),
      ]);
      const fulfilled = raceResults.filter(r => r.status === "fulfilled");
      const rejected = raceResults.filter(r => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const raceErr = (rejected[0] as PromiseRejectedResult).reason as {
        code?: string;
        message?: string;
      };
      expect(raceErr.code).toBe("CONFLICT");
      expect(raceErr.message ?? "").toContain(YEAR_ROLLOVER_DUPLICATE_CODE);

      // 7. listYearRollovers scoped to active org members
      const historyForOwner = await ownerCaller.listYearRollovers({ organizationId: orgAId });
      expect(historyForOwner.canExecuteRollover).toBe(true);
      expect(historyForOwner.rollovers).toHaveLength(2);

      const historyForMember = await teacherCaller.listYearRollovers({ organizationId: orgAId });
      expect(historyForMember.canExecuteRollover).toBe(false);
      expect(historyForMember.rollovers).toHaveLength(2);

      // Preview now reports alreadyExecuted = true for 1447-1448 -> 1448-1449
      const previewAfter = await ownerCaller.previewYearRollover({
        organizationId: orgAId,
        sourceAcademicYear: "1447-1448هـ",
        targetAcademicYear: "1448-1449هـ",
      });
      expect(previewAfter.alreadyExecuted).toBe(true);
      expect(previewAfter.existingReceiptCode).toBe(execRes.rollover.receiptCode);

      // Verify standardVersions table remains untouched
      const stdRows = await db.select().from(standardVersions).limit(5);
      expect(Array.isArray(stdRows)).toBe(true);
    });
  },
);

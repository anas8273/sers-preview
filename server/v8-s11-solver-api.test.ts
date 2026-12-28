import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import { timingTimetables, timingTimetableSlots } from "../drizzle/sch-timing";
import { auditLogs, users } from "../drizzle/schema";
import { workAssignments } from "../drizzle/school-modules";
import { timingCareCards, timingSolverRuns } from "../drizzle/timetable-solver";
import {
  buildSample5TrackHighSchoolProblem,
  SAUDI_HS_TRACK_CODES,
} from "../shared/hs-tracks-solver-contracts";
import { computeTimetableFairnessScore } from "../shared/sch-timing-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  buildSolvedSchedulePdfHtml,
  CARE_CARD_MEDICAL_LEAK_BLOCKED_CODE,
  resetTimetableSolverRateLimitersForTests,
  SOLVER_ADMIN_FORBIDDEN_CODE,
  SOLVER_RATE_LIMIT_EXCEEDED_CODE,
} from "./v8-timetable-solver-router";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.91.11.10",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s11-solver-${user.id}`,
          name: user.name,
          email: `s11-solver-${user.id}@sers.test`,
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

function callSolver(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).timetableSolver;
}

function callSchTiming(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).schTiming;
}

// ─── 1. Hermetic Presets & Independent Commercial PDF HTML Checks ────────────

describe("v8.2-S11 SOLVER-API — Public Presets & Commercial RTL PDF HTML", () => {
  it("returns all 5 Saudi HS tracks, Care Card rules, activity modes & sample generator via getTrackPresets", async () => {
    const presets = await callSolver(makeCtx(null)).getTrackPresets({
      classesPerTrack: 1,
      activityMode: "with_activity",
    });

    expect(presets.tracks).toHaveLength(5);
    expect(presets.tracks.map(t => t.code)).toEqual([...SAUDI_HS_TRACK_CODES]);
    expect(presets.activityModes.map(m => m.code)).toEqual([
      "with_activity",
      "without_activity",
    ]);
    expect(presets.careCardRules.length).toBeGreaterThanOrEqual(6);
    expect(presets.sampleProblem.classes).toHaveLength(5);
    expect(presets.sampleProblem.teachers.length).toBeGreaterThanOrEqual(5);
    expect(presets.sampleProblem.lessons.length).toBeGreaterThanOrEqual(30);
  });

  it("renders Commercial RTL PDF HTML with headerMode='commercial', Justice Certificate & zero forbidden copy", () => {
    const sampleSlots = [
      {
        slotId: "s1",
        dayOfWeek: 0,
        periodIndex: 1,
        teacherKey: "t_math_1",
        teacherName: "أ. خالد العنزي",
        classKey: "cls_general_1",
        classLabel: "ثاني ثانوي أ — العام",
        subjectName: "الرياضيات",
        roomLabel: "قاعة أرضي-1",
        floorNumber: 0,
        trackCode: "general" as const,
        stageKey: "secondary" as const,
        durationPeriods: 1,
        isLocked: false,
        isWaitingReserve: false,
        isActivitySlot: false,
      },
      {
        slotId: "s2",
        dayOfWeek: 1,
        periodIndex: 2,
        teacherKey: "t_cs_1",
        teacherName: "أ. فهد العتيبي",
        classKey: "cls_cs_engineering_1",
        classLabel: "ثاني ثانوي أ — الحاسب والهندسة",
        subjectName: "علم البيانات والذكاء الاصطناعي",
        roomLabel: "معمل الحاسب 1",
        floorNumber: 1,
        trackCode: "cs_engineering" as const,
        stageKey: "secondary" as const,
        durationPeriods: 1,
        isLocked: false,
        isWaitingReserve: false,
        isActivitySlot: false,
      },
    ];

    const fairnessReport = computeTimetableFairnessScore({
      slots: sampleSlots.map(s => ({
        dayOfWeek: s.dayOfWeek,
        periodIndex: s.periodIndex,
        teacherKey: s.teacherKey,
        teacherName: s.teacherName,
        classLabel: s.classLabel,
        subjectName: s.subjectName,
        roomLabel: s.roomLabel,
        stageKey: s.stageKey,
      })),
    });

    const html = buildSolvedSchedulePdfHtml({
      schoolNameAr: "ثانوية الدرعية النموذجية للمسارات",
      runTitleAr: "جدول الثانوية المطورة — 5 مسارات",
      runId: 77,
      runKind: "midterm_repair",
      activityMode: "with_activity",
      tracks: [...SAUDI_HS_TRACK_CODES],
      fairnessReport,
      floorSwitchesCount: 4,
      hardConflictsCount: 0,
      preserveRatioPct: 97.4,
      elapsedMs: 420,
      slots: sampleSlots,
      viewMode: "master",
      issuedDateIso: "2026-12-28",
      numeralMode: "western",
    });

    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("الجدول المدرسي الخوارزمي وشهادة العدالة");
    expect(html).toContain(`${fairnessReport.totalScore} / 100`);
    expect(html).toContain("97.4%");
    expect(html).toContain("مسار علوم الحاسب والهندسة");
    expect(html).toContain("مدير المدرسة");
    expect(html).not.toContain("قائد مدرسة");
    expect(html).not.toContain("قائدة مدرسة");
    expect(html).not.toContain("إبلاس");
    expect(html).not.toContain("إي بلس");
  });
});

// ─── 2. Live MySQL 8.4 (`sers_qa`) End-to-End Integration & Security Suite ───

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.2-S11 SOLVER-API — Live MySQL 8.4 End-to-End Integration, PDPL & IDOR Security",
  () => {
    const createdOrgIds: number[] = [];
    const createdUserIds: number[] = [];

    let orgAId = 0;
    let orgBId = 0;
    let principalAId = 0;
    let vpAId = 0;
    let teacherAId = 0;
    let inactiveUserAId = 0;
    let principalBId = 0;

    let solvedRunId = 0;
    let solvedTeacherKeys: string[] = [];
    let publishedTimetableId = 0;

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");
      const suffix = randomUUID().slice(0, 8);

      const insertUser = async (tag: string, name: string) => {
        const [ins] = await db.insert(users).values({
          openId: `s11-${tag}-${suffix}`,
          name,
          email: `s11-${tag}-${suffix}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        const id = Number(ins.insertId);
        createdUserIds.push(id);
        return id;
      };

      principalAId = await insertUser("prinA", "مدير ثانوية الدرعية أ");
      vpAId = await insertUser("vpA", "وكيل الشؤون التعليمية أ");
      teacherAId = await insertUser("tchrA", "معلم مسار عام أ");
      inactiveUserAId = await insertUser("inactA", "عضو موقوف أ");
      principalBId = await insertUser("prinB", "مدير ثانوية الرياض ب");

      const [insOrgA] = await db.insert(organizations).values({
        name: `ثانوية الدرعية للمسارات ${suffix}`,
        slug: `s11-org-a-${suffix}`,
        type: "school",
        ownerUserId: principalAId,
      });
      orgAId = Number(insOrgA.insertId);
      createdOrgIds.push(orgAId);

      const [insOrgB] = await db.insert(organizations).values({
        name: `ثانوية الرياض الحديثة ${suffix}`,
        slug: `s11-org-b-${suffix}`,
        type: "school",
        ownerUserId: principalBId,
      });
      orgBId = Number(insOrgB.insertId);
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        {
          organizationId: orgAId,
          userId: principalAId,
          role: "owner",
          status: "active",
        },
        {
          organizationId: orgAId,
          userId: vpAId,
          role: "member",
          status: "active",
        },
        {
          organizationId: orgAId,
          userId: teacherAId,
          role: "member",
          status: "active",
        },
        {
          organizationId: orgAId,
          userId: inactiveUserAId,
          role: "admin",
          status: "suspended",
        },
        {
          organizationId: orgBId,
          userId: principalBId,
          role: "owner",
          status: "active",
        },
      ]);

      // Grant vpA active writable `deputy-educational` workAssignment
      await db.insert(workAssignments).values({
        organizationId: orgAId,
        assigneeUserId: vpAId,
        issuerUserId: principalAId,
        rolePackId: "deputy-educational",
        title: "وكيل الشؤون التعليمية",
        status: "active",
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 30 * 86_400_000),
      });
    });

    beforeEach(() => {
      resetTimetableSolverRateLimitersForTests();
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;
      if (createdOrgIds.length > 0) {
        await db
          .delete(timingSolverRuns)
          .where(inArray(timingSolverRuns.organizationId, createdOrgIds));
        await db
          .delete(timingCareCards)
          .where(inArray(timingCareCards.organizationId, createdOrgIds));
        await db
          .delete(timingTimetableSlots)
          .where(inArray(timingTimetableSlots.organizationId, createdOrgIds));
        await db
          .delete(timingTimetables)
          .where(inArray(timingTimetables.organizationId, createdOrgIds));
        await db
          .delete(workAssignments)
          .where(inArray(workAssignments.organizationId, createdOrgIds));
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, createdOrgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds));
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    });

    it("enforces strict admin/VP-only RBAC and PDPL zero-diagnosis leak blocking on Care Cards", async () => {
      const teacherCaller = callSolver(makeCtx({ id: teacherAId, name: "معلم" }));
      const inactiveCaller = callSolver(
        makeCtx({ id: inactiveUserAId, name: "عضو موقوف" }),
      );
      const principalCaller = callSolver(
        makeCtx({ id: principalAId, name: "مدير أ" }),
      );
      const vpCaller = callSolver(makeCtx({ id: vpAId, name: "وكيل أ" }));
      const principalBCaller = callSolver(
        makeCtx({ id: principalBId, name: "مدير ب" }),
      );

      // Non-admin teacher gets FORBIDDEN on list/save/delete
      await expect(
        teacherCaller.listCareCards({ organizationId: orgAId }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(SOLVER_ADMIN_FORBIDDEN_CODE),
      });

      await expect(
        teacherCaller.saveCareCard({
          organizationId: orgAId,
          teacherNameAr: "أ. خالد العنزي",
          ruleCode: "no_period_1",
          priorityLevel: "hard",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringContaining(SOLVER_ADMIN_FORBIDDEN_CODE),
      });

      // Suspended membership gets FORBIDDEN
      await expect(
        inactiveCaller.listCareCards({ organizationId: orgAId }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      // PDPL zero-diagnosis blocks Arabic & English clinical diagnoses
      for (const clinicalNote of [
        "يعاني من مرض السكري ويحتاج حقن أنسولين صباحاً",
        "حالة ربو مزمنة وحساسية صدر",
        "diagnosed with epilepsy and asthma",
      ]) {
        await expect(
          principalCaller.saveCareCard({
            organizationId: orgAId,
            teacherKey: "t_care_test_1",
            teacherNameAr: "أ. عبدالله السبيعي",
            ruleCode: "no_period_1",
            priorityLevel: "hard",
            operationalNoteAr: clinicalNote,
          }),
        ).rejects.toMatchObject({
          code: "BAD_REQUEST",
          message: expect.stringContaining(CARE_CARD_MEDICAL_LEAK_BLOCKED_CODE),
        });
      }

      // Valid non-medical Care Card succeeds for principal & is readable by active VP
      const sample = buildSample5TrackHighSchoolProblem({
        classesPerTrack: 1,
        includeCareCards: false,
      });
      const targetTeacher = sample.teachers[0]!;

      const saved = await principalCaller.saveCareCard({
        organizationId: orgAId,
        teacherKey: targetTeacher.key,
        teacherNameAr: targetTeacher.nameAr,
        ruleCode: "no_period_1",
        priorityLevel: "hard",
        operationalNoteAr:
          "تنظيم تشغيلي معتمد للإعفاء من الحصة الأولى طوال الأسبوع دون أي بيانات صحية.",
      });
      expect(saved.card.id).toBeGreaterThan(0);
      expect(saved.card.ruleCode).toBe("no_period_1");

      const vpList = await vpCaller.listCareCards({ organizationId: orgAId });
      expect(vpList.cards.some(c => c.id === saved.card.id)).toBe(true);

      // Cross-org principalB cannot update or delete orgA's Care Card
      await expect(
        principalBCaller.saveCareCard({
          organizationId: orgBId,
          id: saved.card.id,
          teacherNameAr: targetTeacher.nameAr,
          ruleCode: "no_last_period",
          priorityLevel: "soft",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        principalBCaller.deleteCareCard({
          organizationId: orgBId,
          careCardId: saved.card.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Create & delete a throwaway card cleanly
      const tempCard = await vpCaller.saveCareCard({
        organizationId: orgAId,
        teacherKey: "t_temp_delete",
        teacherNameAr: "أ. سعد القحطاني",
        ruleCode: "max_3_consecutive",
        priorityLevel: "soft",
        operationalNoteAr: "تنسيق جدولي لعدم تتابع أكثر من ثلاث حصص.",
      });
      const delRes = await vpCaller.deleteCareCard({
        organizationId: orgAId,
        careCardId: tempCard.card.id,
      });
      expect(delRes.deleted).toBe(true);
    });

    it(
      "solves a 5-track HS timetable in worker_threads applying persisted org Care Cards & blocks non-admin teachers",
      async () => {
        const teacherCaller = callSolver(
          makeCtx({ id: teacherAId, name: "معلم" }),
        );
        const principalCaller = callSolver(
          makeCtx({ id: principalAId, name: "مدير أ" }),
        );

        const sampleProblem = buildSample5TrackHighSchoolProblem({
          classesPerTrack: 1,
          activityMode: "with_activity",
          includeCareCards: false,
          includePlcGroups: true,
          includeMakmalTeacher: true,
          optimizationBudgetMs: 900,
          seed: 1448,
        });

        // Regular teacher cannot invoke solveSchoolTimetable
        await expect(
          teacherCaller.solveSchoolTimetable({
            organizationId: orgAId,
            problem: sampleProblem,
          }),
        ).rejects.toMatchObject({
          code: "FORBIDDEN",
          message: expect.stringContaining(SOLVER_ADMIN_FORBIDDEN_CODE),
        });

        // Inline Care Card with medical leak is rejected before worker execution
        await expect(
          principalCaller.solveSchoolTimetable({
            organizationId: orgAId,
            problem: {
              ...sampleProblem,
              careCards: [
                {
                  teacherKey: sampleProblem.teachers[0]!.key,
                  teacherNameAr: sampleProblem.teachers[0]!.nameAr,
                  ruleCode: "no_period_1",
                  priorityLevel: "hard",
                  operationalNoteAr: "حالة صرع وتشنجات",
                  isActive: true,
                },
              ],
            },
          }),
        ).rejects.toMatchObject({
          code: "BAD_REQUEST",
          message: expect.stringContaining(CARE_CARD_MEDICAL_LEAK_BLOCKED_CODE),
        });

        const solved = await principalCaller.solveSchoolTimetable({
          organizationId: orgAId,
          problem: sampleProblem,
          includeOrgCareCards: true,
        });

        expect(solved.run.id).toBeGreaterThan(0);
        expect(solved.run.runKind).toBe("generate");
        expect(solved.run.activityMode).toBe("with_activity");
        expect(solved.result.hardConflictsCount).toBe(0);
        expect(solved.fairnessScore100).toBeGreaterThanOrEqual(70);
        expect(solved.careCardsAppliedCount).toBeGreaterThanOrEqual(1);
        expect(solved.slots.length).toBeGreaterThan(100);
        expect(solved.result.stats.executedInWorker).toBe(true);

        // Verify persisted org Care Card (`no_period_1` on teacher[0]) was strictly enforced!
        const caredTeacherKey = sampleProblem.teachers[0]!.key;
        const p1Violations = solved.slots.filter(
          s =>
            !s.isActivitySlot &&
            s.teacherKey === caredTeacherKey &&
            s.periodIndex === 1,
        );
        expect(p1Violations).toHaveLength(0);

        solvedRunId = solved.run.id;
        solvedTeacherKeys = Array.from(
          new Set(
            solved.slots
              .filter(s => !s.isActivitySlot)
              .map(s => s.teacherKey),
          ),
        );

        // Active teacher CAN read org-scoped run list/details
        const listRes = await teacherCaller.listSolverRuns({
          organizationId: orgAId,
        });
        expect(listRes.runs.some(r => r.id === solvedRunId)).toBe(true);

        const detailRes = await teacherCaller.getSolverRun({
          organizationId: orgAId,
          runId: solvedRunId,
        });
        expect(detailRes.run.id).toBe(solvedRunId);
        expect(detailRes.slots.length).toBe(solved.slots.length);
      },
      25_000,
    );

    it("previews and commits a 6×1 Kempe-Chain swap cleanly on the solved run", async () => {
      expect(solvedRunId).toBeGreaterThan(0);
      const principalCaller = callSolver(
        makeCtx({ id: principalAId, name: "مدير أ" }),
      );

      const beforeRun = await principalCaller.getSolverRun({
        organizationId: orgAId,
        runId: solvedRunId,
      });

      const academicSlots = beforeRun.slots.filter(
        s => !s.isActivitySlot && !s.isLocked,
      );
      expect(academicSlots.length).toBeGreaterThan(0);

      // Find a feasible target coordinate via preview (`commit: false`)
      let chosenSource = academicSlots[0]!;
      let chosenTargetDay = 0;
      let chosenTargetPeriod = 2;
      let previewResult: Awaited<
        ReturnType<typeof principalCaller.applyKempeSwap>
      > | null = null;

      outer: for (const candidate of academicSlots.slice(0, 15)) {
        for (let d = 0; d < 5; d++) {
          for (let p = 2; p <= 6; p++) {
            if (d === candidate.dayOfWeek && p === candidate.periodIndex) {
              continue;
            }
            const res = await principalCaller.applyKempeSwap({
              organizationId: orgAId,
              runId: solvedRunId,
              sourceSlotId: candidate.slotId,
              targetDayOfWeek: d,
              targetPeriodIndex: p,
              commit: false,
            });
            if (res.ok && res.steps.length >= 1) {
              chosenSource = candidate;
              chosenTargetDay = d;
              chosenTargetPeriod = p;
              previewResult = res;
              break outer;
            }
          }
        }
      }

      expect(previewResult).not.toBeNull();
      expect(previewResult!.ok).toBe(true);
      expect(previewResult!.committed).toBe(false);
      expect(previewResult!.steps.length).toBeGreaterThanOrEqual(1);

      // Verify preview did NOT mutate DB
      const afterPreview = await principalCaller.getSolverRun({
        organizationId: orgAId,
        runId: solvedRunId,
      });
      const unchangedSlot = afterPreview.slots.find(
        s => s.slotId === chosenSource.slotId,
      );
      expect(unchangedSlot?.dayOfWeek).toBe(chosenSource.dayOfWeek);
      expect(unchangedSlot?.periodIndex).toBe(chosenSource.periodIndex);

      // Now commit the Kempe swap (`commit: true`)
      const committed = await principalCaller.applyKempeSwap({
        organizationId: orgAId,
        runId: solvedRunId,
        sourceSlotId: chosenSource.slotId,
        targetDayOfWeek: chosenTargetDay,
        targetPeriodIndex: chosenTargetPeriod,
        commit: true,
      });
      expect(committed.ok).toBe(true);
      expect(committed.committed).toBe(true);
      expect(committed.result.hardConflictsCount).toBe(0);

      // Verify DB persisted the swap
      const afterCommit = await principalCaller.getSolverRun({
        organizationId: orgAId,
        runId: solvedRunId,
      });
      const movedSlot = afterCommit.slots.find(
        s => s.slotId === chosenSource.slotId,
      );
      expect(movedSlot?.dayOfWeek).toBe(chosenTargetDay);
      expect(movedSlot?.periodIndex).toBe(chosenTargetPeriod);
    });

    it(
      "executes non-destructive mid-term repair (>=95% preservation) from baseRunId & publishes atomically into timing_timetables",
      async () => {
        expect(solvedRunId).toBeGreaterThan(0);
        const principalCaller = callSolver(
          makeCtx({ id: principalAId, name: "مدير أ" }),
        );
        const timingCaller = callSchTiming(
          makeCtx({ id: principalAId, name: "مدير أ" }),
        );

        const baseDetail = await principalCaller.getSolverRun({
          organizationId: orgAId,
          runId: solvedRunId,
        });
        const sampleSlot = baseDetail.slots.find(
          s => !s.isActivitySlot && s.periodIndex >= 2 && s.periodIndex <= 5,
        )!;
        expect(sampleSlot).toBeDefined();

        // Mid-term repair: block 1 slot for 1 teacher -> >=95% of school timetable preserved!
        const repaired = await principalCaller.repairMidTermTimetable({
          organizationId: orgAId,
          baseRunId: solvedRunId,
          changeKind: "teacher_blocked_slots",
          blockedTeacherSlots: [
            {
              teacherKey: sampleSlot.teacherKey,
              dayOfWeek: sampleSlot.dayOfWeek,
              periodIndex: sampleSlot.periodIndex,
            },
          ],
          optimizationBudgetMs: 900,
        });

        expect(repaired.run.runKind).toBe("midterm_repair");
        expect(repaired.result.hardConflictsCount).toBe(0);
        expect(repaired.preserveRatioPct).toBeGreaterThanOrEqual(95);
        expect(repaired.diffSummary.baseRunId).toBe(solvedRunId);
        expect(repaired.changedSlots.length).toBeGreaterThanOrEqual(1);

        // Publish repaired run atomically into `timing_timetables` + `timing_timetable_slots`
        const published = await principalCaller.publishSolverRun({
          organizationId: orgAId,
          runId: repaired.run.id,
          titleAr: "جدول الثانوية المعتمد بعد الترميم",
          stageKey: "secondary",
          activate: true,
        });

        expect(published.published).toBe(true);
        expect(published.isActive).toBe(true);
        expect(published.timetableId).toBeGreaterThan(0);
        expect(published.slotCount).toBe(repaired.slots.length);
        publishedTimetableId = published.timetableId;

        // Verify `timing_solver_runs.publishedTimetableId` linkage in MySQL
        const db = (await getDb())!;
        const [runRow] = await db
          .select({ publishedTimetableId: timingSolverRuns.publishedTimetableId })
          .from(timingSolverRuns)
          .where(eq(timingSolverRuns.id, repaired.run.id))
          .limit(1);
        expect(runRow?.publishedTimetableId).toBe(publishedTimetableId);

        // Verify `SCH-TIMING` immediately sees the published active timetable!
        const schOverview = await timingCaller.overview({
          organizationId: orgAId,
        });
        expect(schOverview.kpis.activeFairnessScore).toBe(
          published.fairnessScore,
        );
        const ttList = await timingCaller.listTimetables({
          organizationId: orgAId,
        });
        expect(ttList[0]?.id).toBe(publishedTimetableId);
        expect(ttList[0]?.isActive).toBe(true);

        // Also verify mid-term repair works directly from `baseTimetableId` (active published timetable)
        const transferFromKey = solvedTeacherKeys[0]!;
        const repairedFromTt = await principalCaller.repairMidTermTimetable({
          organizationId: orgAId,
          baseTimetableId: publishedTimetableId,
          changeKind: "teacher_transfer",
          teacherTransfer: {
            fromTeacherKey: transferFromKey,
            toTeacherKey: "t_replacement_new_1448",
            toTeacherName: "أ. بدر الدوسري (بديل)",
          },
          optimizationBudgetMs: 800,
        });
        expect(repairedFromTt.run.runKind).toBe("midterm_repair");
        expect(repairedFromTt.result.hardConflictsCount).toBe(0);
        expect(repairedFromTt.diffSummary.baseTimetableId).toBe(
          publishedTimetableId,
        );
      },
      30_000,
    );

    it(
      "exports a real Chromium RTL A4 Schedule + Justice Certificate PDF with headerMode='commercial'",
      async () => {
        expect(solvedRunId).toBeGreaterThan(0);
        const principalCaller = callSolver(
          makeCtx({ id: principalAId, name: "مدير أ" }),
        );

        const exported = await principalCaller.exportSolvedSchedulePdf({
          organizationId: orgAId,
          runId: solvedRunId,
          viewMode: "master",
          numeralMode: "western",
        });

        expect(exported.mimeType).toBe("application/pdf");
        expect(exported.bytes).toBeGreaterThan(5_000);
        const pdfBuf = Buffer.from(exported.pdfBase64, "base64");
        expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
        expect(exported.html).toContain('data-sers-header-mode="commercial"');
        expect(exported.html).not.toContain("قائد مدرسة");
        expect(exported.html).not.toContain("إبلاس");
        expect(exported.html).not.toContain("إي بلس");
      },
      30_000,
    );

    it("blocks cross-org IDOR on runs/swaps/repairs/publish/PDF and enforces solver rate limits", async () => {
      expect(solvedRunId).toBeGreaterThan(0);
      const principalBCaller = callSolver(
        makeCtx({ id: principalBId, name: "مدير ب" }, "10.91.11.99"),
      );

      // Passing orgBId with orgA's runId -> NOT_FOUND
      await expect(
        principalBCaller.getSolverRun({
          organizationId: orgBId,
          runId: solvedRunId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        principalBCaller.publishSolverRun({
          organizationId: orgBId,
          runId: solvedRunId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        principalBCaller.applyKempeSwap({
          organizationId: orgBId,
          runId: solvedRunId,
          sourceSlotId: "any_slot",
          targetDayOfWeek: 1,
          targetPeriodIndex: 2,
          commit: false,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        principalBCaller.repairMidTermTimetable({
          organizationId: orgBId,
          baseRunId: solvedRunId,
          changeKind: "custom",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        principalBCaller.exportSolvedSchedulePdf({
          organizationId: orgBId,
          runId: solvedRunId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Passing orgAId directly as principalB -> FORBIDDEN (no active membership in orgA)
      await expect(
        principalBCaller.getSolverRun({
          organizationId: orgAId,
          runId: solvedRunId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Rate limit enforcement on solveSchoolTimetable
      resetTimetableSolverRateLimitersForTests({
        maxIpAttempts: 1,
        maxTokenAttempts: 1,
      });
      const tinyProblem = buildSample5TrackHighSchoolProblem({
        classesPerTrack: 1,
        tracks: ["general"],
        includeCareCards: false,
        includePlcGroups: false,
        includeMakmalTeacher: false,
        optimizationBudgetMs: 250,
      });
      const principalCaller = callSolver(
        makeCtx({ id: principalAId, name: "مدير أ" }, "10.91.11.55"),
      );
      await principalCaller.solveSchoolTimetable({
        organizationId: orgAId,
        problem: tinyProblem,
        includeOrgCareCards: false,
      });
      await expect(
        principalCaller.solveSchoolTimetable({
          organizationId: orgAId,
          problem: tinyProblem,
          includeOrgCareCards: false,
        }),
      ).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
        message: expect.stringContaining(SOLVER_RATE_LIMIT_EXCEEDED_CODE),
      });
    }, 25_000);
  },
);

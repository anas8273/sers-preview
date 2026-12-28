import { describe, expect, it } from "vitest";
import {
  ACTIVITY_SCHEDULE_MODES,
  CARE_CARD_RULE_CODES,
  MAX_SOLVER_CLASSES,
  MAX_SOLVER_SLOTS,
  MAX_SOLVER_TEACHERS,
  MAX_SOLVER_TIME_MS,
  SAUDI_HS_TRACKS_5,
  SAUDI_HS_TRACK_CODES,
  buildSample5TrackHighSchoolProblem,
  computeFloorSwitchMetrics,
  type SolveTimetableInput,
} from "../shared/hs-tracks-solver-contracts";
import {
  applyKempeChainSwap,
  repairTimetableMidTerm,
  solveTimetableCspLns,
  validateSolvedTimetableHardConstraints,
} from "./v8-timetable-solver-core";
import {
  runKempeSwapInWorker,
  runMidTermRepairInWorker,
  runSolveTimetableInWorker,
  runTimetableSolverInWorker,
} from "./v8-timetable-solver.worker";

describe("SERS v8.2-S11 — 5-Track Saudi High School Timetable Solver Benchmark & Gates", () => {
  it("exposes all 5 official Saudi High School tracks, Care Card enums, KS-10 modes, and hard bounds cleanly", () => {
    expect(SAUDI_HS_TRACKS_5).toHaveLength(5);
    expect(SAUDI_HS_TRACKS_5.map(t => t.code)).toEqual([
      "general",
      "cs_engineering",
      "health_life",
      "business_admin",
      "sharia",
    ]);
    expect(SAUDI_HS_TRACK_CODES).toHaveLength(5);
    expect(ACTIVITY_SCHEDULE_MODES).toEqual(["with_activity", "without_activity"]);
    expect(CARE_CARD_RULE_CODES).toEqual([
      "no_period_1",
      "no_last_period",
      "max_3_consecutive",
      "ground_floor_only",
      "max_daily_4",
      "preferred_golden_day",
    ]);
    expect(MAX_SOLVER_CLASSES).toBe(40);
    expect(MAX_SOLVER_TEACHERS).toBe(120);
    expect(MAX_SOLVER_SLOTS).toBe(2_000);
    expect(MAX_SOLVER_TIME_MS).toBe(10_000);

    // Terminology hygiene check: zero deprecated titles or fictional competitor names
    const serialized = JSON.stringify(SAUDI_HS_TRACKS_5);
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
  });

  it("solves all 5 Saudi High School tracks deterministically with 0 hard conflicts and Fairness Score >= 85/100", () => {
    const problem = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 2, // 10 classes across all 5 tracks (310 academic + 10 activity = 320 slots)
      activityMode: "with_activity",
      includeCareCards: true,
      includePlcGroups: true,
      includeMakmalTeacher: true,
      seed: 1448,
      optimizationBudgetMs: 4_000,
    });

    const resultA = solveTimetableCspLns(problem);
    const resultB = solveTimetableCspLns(problem);

    expect(resultA.ok).toBe(true);
    expect(resultA.hardConflictsCount).toBe(0);
    expect(resultA.hardConflicts).toEqual([]);
    expect(resultA.fairnessScore100).toBeGreaterThanOrEqual(85);
    expect(resultA.fairnessReport.totalScore).toBe(resultA.fairnessScore100);

    // Deterministic output for identical seed (same slots & exact same fairness score)
    expect(resultB.fairnessScore100).toBe(resultA.fairnessScore100);
    expect(resultB.slots.length).toBe(resultA.slots.length);

    // All 5 tracks present in solved output
    const solvedTracks = new Set(resultA.slots.map(s => s.trackCode).filter(Boolean));
    for (const track of SAUDI_HS_TRACK_CODES) {
      expect(solvedTracks.has(track)).toBe(true);
    }

    // Independent hard-constraint verifier confirms 0 violations
    const independentAudit = validateSolvedTimetableHardConstraints({
      slots: resultA.slots,
      daysPerWeek: resultA.daysPerWeek,
      periodsPerDay: resultA.periodsPerDay,
      activityMode: resultA.activityMode,
      activitySlot: resultA.activitySlot,
      teachers: problem.teachers,
      rooms: problem.rooms ?? [],
      careCards: problem.careCards ?? [],
      plcSlots: resultA.plcSlots,
    });
    expect(independentAudit).toEqual([]);
  });

  it("honors PLC common-slot carving, all 6 Care Card rules, Makmal visiting days, and double-period break guard 100%", () => {
    const problem = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 2,
      activityMode: "with_activity",
      includeCareCards: true,
      includePlcGroups: true,
      includeMakmalTeacher: true,
      seed: 2026,
      optimizationBudgetMs: 1_500,
    });

    // Add explicit max_daily_4 and preferred_golden_day Care Cards on two additional light teachers
    const usedCareTeachers = new Set((problem.careCards ?? []).map(c => c.teacherKey));
    const loadByTeacher = new Map<string, number>();
    for (const l of problem.lessons) {
      loadByTeacher.set(l.teacherKey, (loadByTeacher.get(l.teacherKey) ?? 0) + l.weeklyPeriods);
    }
    const maxDailyCandidate = problem.teachers.find(
      t => !t.isMakmalVisiting && !usedCareTeachers.has(t.key) && (loadByTeacher.get(t.key) ?? 0) <= 18,
    );
    expect(maxDailyCandidate).toBeDefined();
    usedCareTeachers.add(maxDailyCandidate!.key);

    const goldenCandidate = problem.teachers.find(
      t => !t.isMakmalVisiting && !usedCareTeachers.has(t.key) && (loadByTeacher.get(t.key) ?? 0) <= 18,
    );
    expect(goldenCandidate).toBeDefined();

    problem.careCards = [
      ...(problem.careCards ?? []),
      {
        id: "cc_max_daily_4",
        teacherKey: maxDailyCandidate!.key,
        teacherNameAr: maxDailyCandidate!.nameAr,
        ruleCode: "max_daily_4",
        priorityLevel: "hard",
        operationalNoteAr: "ضبط الحد الأقصى اليومي إلى أربع حصص.",
        isActive: true,
      },
      {
        id: "cc_golden_thu",
        teacherKey: goldenCandidate!.key,
        teacherNameAr: goldenCandidate!.nameAr,
        ruleCode: "preferred_golden_day",
        priorityLevel: "hard",
        preferredDayOfWeek: 4, // الخميس
        operationalNoteAr: "تخصيص يوم الخميس يوماً ذهنياً للانصراف المبكر.",
        isActive: true,
      },
    ];

    // Convert one 2-period lab lesson into a mandatory double period to test break straddling guard
    const doubleLesson = problem.lessons.find(l => l.weeklyPeriods === 2);
    expect(doubleLesson).toBeDefined();
    doubleLesson!.durationPeriods = 2;

    const result = solveTimetableCspLns(problem);
    expect(result.ok).toBe(true);
    expect(result.hardConflictsCount).toBe(0);

    const academicSlots = result.slots.filter(s => !s.isActivitySlot);

    // 1. Verify PLC common-slot carving: zero member teachers scheduled during their PLC slot
    expect(result.plcSlots.length).toBeGreaterThanOrEqual(2);
    for (const plc of result.plcSlots) {
      const conflicts = academicSlots.filter(
        s =>
          s.dayOfWeek === plc.dayOfWeek &&
          s.periodIndex === plc.periodIndex &&
          plc.teacherKeys.includes(s.teacherKey),
      );
      expect(conflicts).toHaveLength(0);
    }

    // 2. Verify every hard Care Card 100%
    for (const card of problem.careCards) {
      const tSlots = academicSlots.filter(s => s.teacherKey === card.teacherKey);
      expect(tSlots.length).toBeGreaterThan(0);

      if (card.ruleCode === "no_period_1") {
        expect(tSlots.every(s => s.periodIndex !== 1)).toBe(true);
      } else if (card.ruleCode === "no_last_period") {
        expect(tSlots.every(s => s.periodIndex !== result.periodsPerDay)).toBe(true);
      } else if (card.ruleCode === "ground_floor_only") {
        expect(tSlots.every(s => s.floorNumber === 0)).toBe(true);
      } else if (card.ruleCode === "max_daily_4") {
        for (let d = 0; d < result.daysPerWeek; d++) {
          const dayCount = tSlots.filter(s => s.dayOfWeek === d).length;
          expect(dayCount).toBeLessThanOrEqual(4);
        }
      } else if (card.ruleCode === "max_3_consecutive") {
        for (let d = 0; d < result.daysPerWeek; d++) {
          const ps = tSlots
            .filter(s => s.dayOfWeek === d)
            .map(s => s.periodIndex)
            .sort((a, b) => a - b);
          let streak = 1;
          for (let i = 1; i < ps.length; i++) {
            streak = ps[i] === ps[i - 1]! + 1 ? streak + 1 : 1;
            expect(streak).toBeLessThanOrEqual(3);
          }
        }
      } else if (card.ruleCode === "preferred_golden_day" && card.preferredDayOfWeek !== undefined) {
        const daySlots = tSlots.filter(s => s.dayOfWeek === card.preferredDayOfWeek);
        const maxP = daySlots.reduce((m, s) => Math.max(m, s.periodIndex), 0);
        expect(maxP).toBeLessThanOrEqual(result.periodsPerDay - 2);
      }
    }

    // 3. Verify visiting teacher (`معلم مكمّل`) only placed on allowedDays
    const makmalTeachers = problem.teachers.filter(t => t.isMakmalVisiting && t.allowedDays?.length);
    for (const mt of makmalTeachers) {
      const mSlots = academicSlots.filter(s => s.teacherKey === mt.key);
      expect(mSlots.length).toBeGreaterThan(0);
      expect(mSlots.every(s => mt.allowedDays!.includes(s.dayOfWeek))).toBe(true);
    }

    // 4. Verify double-period lesson does NOT straddle `breakAfterPeriod` (period 3 -> 4)
    const placedDouble = academicSlots.find(s => s.lessonId === doubleLesson!.id);
    expect(placedDouble).toBeDefined();
    expect(placedDouble!.durationPeriods).toBe(2);
    expect(placedDouble!.periodIndex).not.toBe(problem.breakAfterPeriod ?? 3);
  });

  it("deterministically reserves vs releases the KS-10 activity slot (`with_activity` vs `without_activity`)", () => {
    const targetActivitySlot = { dayOfWeek: 2, periodIndex: 4 }; // الثلاثاء ح4
    const withProblem = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 2,
      activityMode: "with_activity",
      activitySlot: targetActivitySlot,
      seed: 1448,
      optimizationBudgetMs: 1_200,
    });
    const withoutProblem = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 2,
      activityMode: "without_activity",
      activitySlot: targetActivitySlot,
      seed: 1448,
      optimizationBudgetMs: 1_200,
    });

    const withRes = solveTimetableCspLns(withProblem);
    const withoutRes = solveTimetableCspLns(withoutProblem);

    expect(withRes.ok).toBe(true);
    expect(withoutRes.ok).toBe(true);
    expect(withRes.hardConflictsCount).toBe(0);
    expect(withoutRes.hardConflictsCount).toBe(0);

    // With activity: every class has an activity slot at (2,4) and ZERO academic lessons sit at (2,4)
    const activityRows = withRes.slots.filter(s => s.isActivitySlot);
    expect(activityRows).toHaveLength(withProblem.classes.length);
    expect(
      activityRows.every(
        s => s.dayOfWeek === targetActivitySlot.dayOfWeek && s.periodIndex === targetActivitySlot.periodIndex,
      ),
    ).toBe(true);
    const academicAtActivity = withRes.slots.filter(
      s =>
        !s.isActivitySlot &&
        s.dayOfWeek === targetActivitySlot.dayOfWeek &&
        s.periodIndex === targetActivitySlot.periodIndex,
    );
    expect(academicAtActivity).toHaveLength(0);

    // Without activity: zero activity slots and academic lessons use (2,4)
    expect(withoutRes.activitySlot).toBeNull();
    expect(withoutRes.slots.filter(s => s.isActivitySlot)).toHaveLength(0);
    const releasedAcademic = withoutRes.slots.filter(
      s =>
        !s.isActivitySlot &&
        s.dayOfWeek === targetActivitySlot.dayOfWeek &&
        s.periodIndex === targetActivitySlot.periodIndex,
    );
    expect(releasedAcademic.length).toBeGreaterThan(0);
  });

  it("resolves locked/contended multi-step swaps via Kempe-Chain with 0 hard conflicts and Arabic trace", () => {
    // Construct a deterministic locked contention graph where a direct 1-slot move is blocked
    // and requires a >= 2-step Kempe Chain swap across two classes/teachers
    const slots = [
      {
        slotId: "s_c1_sun_p1",
        dayOfWeek: 0,
        periodIndex: 1,
        teacherKey: "t_math",
        teacherName: "أ. خالد العتيبي",
        classKey: "c1",
        classLabel: "ثاني ثانوي أ — العام",
        subjectName: "الرياضيات",
        roomKey: "r1",
        roomLabel: "قاعة 1",
        floorNumber: 0,
        trackCode: "general" as const,
        stageKey: "secondary" as const,
        durationPeriods: 1,
        isLocked: false,
        isWaitingReserve: false,
        isActivitySlot: false,
      },
      {
        slotId: "s_c1_mon_p2",
        dayOfWeek: 1,
        periodIndex: 2,
        teacherKey: "t_phys",
        teacherName: "أ. فهد القحطاني",
        classKey: "c1",
        classLabel: "ثاني ثانوي أ — العام",
        subjectName: "الفيزياء",
        roomKey: "r1",
        roomLabel: "قاعة 1",
        floorNumber: 0,
        trackCode: "general" as const,
        stageKey: "secondary" as const,
        durationPeriods: 1,
        isLocked: false,
        isWaitingReserve: false,
        isActivitySlot: false,
      },
      {
        // Teacher t_math is ALSO busy on Mon P2 in class c2 -> forces a 3-step Kempe chain!
        slotId: "s_c2_mon_p2",
        dayOfWeek: 1,
        periodIndex: 2,
        teacherKey: "t_math",
        teacherName: "أ. خالد العتيبي",
        classKey: "c2",
        classLabel: "ثاني ثانوي ب — الحاسب والهندسة",
        subjectName: "الرياضيات المتقدمة",
        roomKey: "r2",
        roomLabel: "قاعة 2",
        floorNumber: 1,
        trackCode: "cs_engineering" as const,
        stageKey: "secondary" as const,
        durationPeriods: 1,
        isLocked: false,
        isWaitingReserve: false,
        isActivitySlot: false,
      },
      {
        slotId: "s_c2_sun_p1",
        dayOfWeek: 0,
        periodIndex: 1,
        teacherKey: "t_phys",
        teacherName: "أ. فهد القحطاني",
        classKey: "c2",
        classLabel: "ثاني ثانوي ب — الحاسب والهندسة",
        subjectName: "الفيزياء الهندسية",
        roomKey: "r2",
        roomLabel: "قاعة 2",
        floorNumber: 1,
        trackCode: "cs_engineering" as const,
        stageKey: "secondary" as const,
        durationPeriods: 1,
        isLocked: false,
        isWaitingReserve: false,
        isActivitySlot: false,
      },
    ];

    const swapRes = applyKempeChainSwap({
      slots,
      sourceSlotId: "s_c1_sun_p1",
      targetDayOfWeek: 1,
      targetPeriodIndex: 2,
      daysPerWeek: 5,
      periodsPerDay: 7,
      maxDepth: 6,
    });

    expect(swapRes.ok).toBe(true);
    expect(swapRes.hardConflictsCount).toBe(0);
    expect(swapRes.chainLength).toBeGreaterThanOrEqual(3);
    expect(swapRes.steps.length).toBe(swapRes.chainLength);
    expect(swapRes.steps.every(st => st.reasonAr.length > 10)).toBe(true);

    // Source slot landed cleanly at (Mon, P2)
    const movedSource = swapRes.updatedSlots.find(s => s.slotId === "s_c1_sun_p1");
    expect(movedSource?.dayOfWeek).toBe(1);
    expect(movedSource?.periodIndex).toBe(2);

    // Locked source slot must be rejected safely without mutation
    const lockedAttempt = applyKempeChainSwap({
      slots: slots.map((s, idx) => (idx === 0 ? { ...s, isLocked: true } : s)),
      sourceSlotId: "s_c1_sun_p1",
      targetDayOfWeek: 1,
      targetPeriodIndex: 2,
    });
    expect(lockedAttempt.ok).toBe(false);
    expect(lockedAttempt.failureReasonAr).toBeTruthy();
  });

  it("achieves >= 95% preservation on Mid-Term Repair across a 20-class / 600+ slot 5-track high school", () => {
    const bigProblem = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 4, // 20 classes across all 5 tracks => 620 academic + 20 activity = 640 slots!
      activityMode: "with_activity",
      includeCareCards: true,
      includePlcGroups: true,
      includeMakmalTeacher: true,
      seed: 1448,
      optimizationBudgetMs: 6_000,
    });

    expect(bigProblem.classes).toHaveLength(20);
    const totalAcademicDemand = bigProblem.lessons.reduce((s, l) => s + l.weeklyPeriods, 0);
    expect(totalAcademicDemand).toBeGreaterThanOrEqual(600);

    const solved = solveTimetableCspLns(bigProblem);
    expect(solved.ok).toBe(true);
    expect(solved.hardConflictsCount).toBe(0);
    expect(solved.fairnessScore100).toBeGreaterThanOrEqual(85);
    expect(solved.slots.length).toBeGreaterThanOrEqual(620);

    // Mid-Term Scenario 1: Transfer 1 teacher's classes (or 2 classes) to a substitute teacher
    const academic = solved.slots.filter(s => !s.isActivitySlot);
    const teacherLoads = new Map<string, number>();
    for (const s of academic) {
      teacherLoads.set(s.teacherKey, (teacherLoads.get(s.teacherKey) ?? 0) + 1);
    }
    const transferredTeacher = Array.from(teacherLoads.entries()).find(
      ([, count]) => count >= 8 && count <= 18,
    );
    expect(transferredTeacher).toBeDefined();

    const transferRepair = repairTimetableMidTerm({
      baseSlots: [...solved.slots],
      problem: bigProblem,
      changeKind: "teacher_transfer",
      teacherTransfer: {
        fromTeacherKey: transferredTeacher![0],
        toTeacherKey: "t_midterm_substitute_1",
        toTeacherName: "أ. مشعل الدوسري (معلم بديل)",
      },
      optimizationBudgetMs: 1_500,
    });

    expect(transferRepair.ok).toBe(true);
    expect(transferRepair.hardConflictsCount).toBe(0);
    expect(transferRepair.totalBaseSlots).toBeGreaterThanOrEqual(600);
    expect(transferRepair.preserveRatio).toBeGreaterThanOrEqual(0.95);
    expect(transferRepair.preserveRatioPct).toBeGreaterThanOrEqual(95);
    expect(transferRepair.changedSlots.length).toBeGreaterThan(0);

    // Mid-Term Scenario 2: Add a new hard Care Card (`no_period_1`) mid-term for an active teacher
    const teacherWithP1 = academic.find(
      s =>
        s.periodIndex === 1 &&
        !(bigProblem.careCards ?? []).some(c => c.teacherKey === s.teacherKey),
    );
    expect(teacherWithP1).toBeDefined();

    const careCardRepair = repairTimetableMidTerm({
      baseSlots: [...solved.slots],
      problem: bigProblem,
      changeKind: "care_card_added",
      addedCareCards: [
        {
          id: "cc_midterm_no_p1",
          teacherKey: teacherWithP1!.teacherKey,
          teacherNameAr: teacherWithP1!.teacherName,
          ruleCode: "no_period_1",
          priorityLevel: "hard",
          operationalNoteAr: "بطاقة رعاية تشغيلية مستجدة في منتصف الفصل للإعفاء من الحصة الأولى.",
          isActive: true,
        },
      ],
      optimizationBudgetMs: 1_500,
    });

    expect(careCardRepair.ok).toBe(true);
    expect(careCardRepair.hardConflictsCount).toBe(0);
    expect(careCardRepair.preserveRatio).toBeGreaterThanOrEqual(0.95);
    // Verify the newly protected teacher now has ZERO period-1 lessons
    const updatedTeacherSlots = careCardRepair.slots.filter(
      s => !s.isActivitySlot && s.teacherKey === teacherWithP1!.teacherKey,
    );
    expect(updatedTeacherSlots.every(s => s.periodIndex !== 1)).toBe(true);

    // Mid-Term Scenario 3: Toggle activity mode (`with_activity` -> `without_activity` -> `with_activity`)
    const releaseActivityRepair = repairTimetableMidTerm({
      baseSlots: [...solved.slots],
      problem: bigProblem,
      changeKind: "activity_mode_toggle",
      newActivityMode: "without_activity",
    });
    expect(releaseActivityRepair.ok).toBe(true);
    expect(releaseActivityRepair.hardConflictsCount).toBe(0);
    expect(releaseActivityRepair.preserveRatio).toBe(1); // 100% of academic slots untouched!
    expect(releaseActivityRepair.slots.filter(s => s.isActivitySlot)).toHaveLength(0);

    const reenableActivityRepair = repairTimetableMidTerm({
      baseSlots: [...releaseActivityRepair.slots],
      problem: { ...bigProblem, activityMode: "without_activity" },
      changeKind: "activity_mode_toggle",
      newActivityMode: "with_activity",
      newActivitySlot: { dayOfWeek: 2, periodIndex: 4 },
    });
    expect(reenableActivityRepair.ok).toBe(true);
    expect(reenableActivityRepair.hardConflictsCount).toBe(0);
    expect(reenableActivityRepair.preserveRatio).toBeGreaterThanOrEqual(0.95);
    expect(reenableActivityRepair.slots.filter(s => s.isActivitySlot)).toHaveLength(20);

    // Mid-Term Scenario 4 (Hard Carve): Start from a natively `without_activity` solved 20-class schedule
    // where Tue P4 is heavily occupied, then carve KS-10 activity mid-term with >=95% preservation!
    const noActProblem = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 4,
      activityMode: "without_activity",
      seed: 1448,
      optimizationBudgetMs: 1_500,
    });
    const noActSolved = solveTimetableCspLns(noActProblem);
    expect(noActSolved.ok).toBe(true);
    const occupiedBefore = noActSolved.slots.filter(
      s => !s.isActivitySlot && s.dayOfWeek === 2 && s.periodIndex === 4,
    ).length;
    expect(occupiedBefore).toBeGreaterThanOrEqual(10);

    const carveActivityRepair = repairTimetableMidTerm({
      baseSlots: [...noActSolved.slots],
      problem: noActProblem,
      changeKind: "activity_mode_toggle",
      newActivityMode: "with_activity",
      newActivitySlot: { dayOfWeek: 2, periodIndex: 4 },
    });
    expect(carveActivityRepair.ok).toBe(true);
    expect(carveActivityRepair.hardConflictsCount).toBe(0);
    expect(carveActivityRepair.preserveRatio).toBeGreaterThanOrEqual(0.95);
    expect(carveActivityRepair.slots.filter(s => s.isActivitySlot)).toHaveLength(20);
    expect(
      carveActivityRepair.slots.filter(
        s => !s.isActivitySlot && s.dayOfWeek === 2 && s.periodIndex === 4,
      ),
    ).toHaveLength(0);
  });

  it("reduces building-floor switches via LNS optimization across a multi-floor school", () => {
    // Build a multi-floor school where each teacher teaches classes on Floor 0, Floor 1, and Floor 2
    const classes: SolveTimetableInput["classes"] = [
      { key: "c_f0", labelAr: "ثاني أ (أرضي)", trackCode: "general", gradeLevel: 11, floorNumber: 0, homeroomKey: "r_f0", homeroomLabel: "قاعة أرضي 1" },
      { key: "c_f1", labelAr: "ثاني ب (دور 1)", trackCode: "cs_engineering", gradeLevel: 11, floorNumber: 1, homeroomKey: "r_f1", homeroomLabel: "قاعة دور 1" },
      { key: "c_f2", labelAr: "ثاني ج (دور 2)", trackCode: "health_life", gradeLevel: 11, floorNumber: 2, homeroomKey: "r_f2", homeroomLabel: "قاعة دور 2" },
    ];
    const rooms: SolveTimetableInput["rooms"] = [
      { key: "r_f0", labelAr: "قاعة أرضي 1", roomKind: "homeroom", floorNumber: 0, concurrentCapacity: 1 },
      { key: "r_f1", labelAr: "قاعة دور 1", roomKind: "homeroom", floorNumber: 1, concurrentCapacity: 1 },
      { key: "r_f2", labelAr: "قاعة دور 2", roomKind: "homeroom", floorNumber: 2, concurrentCapacity: 1 },
    ];
    const teachers: SolveTimetableInput["teachers"] = [
      { key: "t1", nameAr: "أ. عبدالله الحربي", weeklyQuota: 24, blockedSlots: [] },
      { key: "t2", nameAr: "أ. سعد القحطاني", weeklyQuota: 24, blockedSlots: [] },
      { key: "t3", nameAr: "أ. بدر الشهري", weeklyQuota: 24, blockedSlots: [] },
      { key: "t4", nameAr: "أ. فهد العنزي", weeklyQuota: 24, blockedSlots: [] },
      { key: "t5", nameAr: "أ. نايف الدوسري", weeklyQuota: 24, blockedSlots: [] },
    ];
    const subjects = ["الرياضيات", "الفيزياء", "اللغة الإنجليزية", "الكيمياء", "الأحياء"];
    const lessons: SolveTimetableInput["lessons"] = [];
    for (let t = 0; t < teachers.length; t++) {
      for (const cls of classes) {
        lessons.push({
          id: `lsn_${cls.key}_t${t + 1}`,
          classKey: cls.key,
          classLabel: cls.labelAr,
          subjectName: subjects[t]!,
          teacherKey: teachers[t]!.key,
          teacherName: teachers[t]!.nameAr,
          weeklyPeriods: 6,
          durationPeriods: 1,
          requiredRoomKind: "homeroom",
          roomKey: cls.homeroomKey,
          allowSameDayRepeat: true,
        });
      }
    }

    const res = solveTimetableCspLns({
      titleAr: "اختبار تقليل التنقل بين الأدوار",
      daysPerWeek: 5,
      periodsPerDay: 7,
      activityMode: "without_activity",
      tracksEnabled: ["general", "cs_engineering", "health_life"],
      classes,
      teachers,
      rooms,
      lessons,
      optimizationBudgetMs: 1_500,
      seed: 777,
    });

    expect(res.ok).toBe(true);
    expect(res.hardConflictsCount).toBe(0);
    expect(res.floorMetrics.totalFloorSwitches).toBeLessThanOrEqual(
      res.floorMetrics.initialFloorSwitches,
    );
    const recomputed = computeFloorSwitchMetrics(res.slots);
    expect(recomputed.totalFloorSwitches).toBe(res.floorMetrics.totalFloorSwitches);
    expect(res.fairnessScore100).toBeGreaterThanOrEqual(85);
  });

  it("executes real Node.js `worker_threads` for solve, Kempe swap, and mid-term repair without blocking the event loop", async () => {
    const problem = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 2,
      activityMode: "with_activity",
      seed: 1448,
      optimizationBudgetMs: 1_000,
    });

    // Track main-thread event loop responsiveness while worker solves
    let mainLoopTicks = 0;
    const ticker = setInterval(() => {
      mainLoopTicks += 1;
    }, 15);

    try {
      const workerResp = await runTimetableSolverInWorker(
        { kind: "solve", payload: problem },
        { timeoutMs: 8_000 },
      );

      expect(workerResp.ok).toBe(true);
      expect(workerResp.executedInWorker).toBe(true);
      expect(workerResp.workerThreadId).toBeGreaterThanOrEqual(1);
      expect(mainLoopTicks).toBeGreaterThan(0);

      if (workerResp.ok && workerResp.kind === "solve") {
        expect(workerResp.result.ok).toBe(true);
        expect(workerResp.result.hardConflictsCount).toBe(0);
        expect(workerResp.result.fairnessScore100).toBeGreaterThanOrEqual(85);
        expect(workerResp.result.stats.executedInWorker).toBe(true);

        // Also test convenience wrappers for solve, repair, and Kempe swap in worker threads
        const targetTeacher = workerResp.result.slots.find(s => !s.isActivitySlot)!;
        const repairedInWorker = await runMidTermRepairInWorker(
          {
            baseSlots: [...workerResp.result.slots],
            problem,
            changeKind: "teacher_transfer",
            teacherTransfer: {
              fromTeacherKey: targetTeacher.teacherKey,
              toTeacherKey: "t_worker_sub",
              toTeacherName: "أ. سلطان البديل",
              classKeys: [targetTeacher.classKey],
            },
          },
          { timeoutMs: 8_000 },
        );
        expect(repairedInWorker.ok).toBe(true);
        expect(repairedInWorker.hardConflictsCount).toBe(0);
        expect(repairedInWorker.preserveRatio).toBeGreaterThanOrEqual(0.95);
        expect(repairedInWorker.executedInWorker).toBe(true);

        // Kempe swap via worker wrapper
        const movableSlot = workerResp.result.slots.find(
          s => !s.isActivitySlot && !s.isLocked && s.dayOfWeek !== 4,
        )!;
        const swapInWorker = await runKempeSwapInWorker(
          {
            slots: [...workerResp.result.slots],
            sourceSlotId: movableSlot.slotId,
            targetDayOfWeek: 4,
            targetPeriodIndex: 2,
            activityMode: "with_activity",
            activitySlot: problem.activitySlot,
            teachers: problem.teachers,
            classes: problem.classes,
            rooms: problem.rooms,
            careCards: problem.careCards,
            plcSlots: [...workerResp.result.plcSlots],
          },
          { timeoutMs: 8_000 },
        );
        expect(swapInWorker.hardConflictsCount).toBe(0);
        expect(swapInWorker.summaryAr.length).toBeGreaterThan(5);
      }
    } finally {
      clearInterval(ticker);
    }

    // Verify typed solve wrapper directly
    const directWorkerResult = await runSolveTimetableInWorker(
      buildSample5TrackHighSchoolProblem({
        classesPerTrack: 1,
        activityMode: "without_activity",
        seed: 99,
        optimizationBudgetMs: 600,
      }),
      { timeoutMs: 8_000 },
    );
    expect(directWorkerResult.ok).toBe(true);
    expect(directWorkerResult.hardConflictsCount).toBe(0);
    expect(directWorkerResult.stats.executedInWorker).toBe(true);
  }, 25_000);

  it("reports clean Arabic pre-flight diagnostics when an instance violates teacher quota or capacity", () => {
    const infeasible = buildSample5TrackHighSchoolProblem({
      classesPerTrack: 1,
      activityMode: "with_activity",
      seed: 1448,
      optimizationBudgetMs: 500,
    });
    // Artificially lower first teacher's statutory quota below assigned demand
    infeasible.teachers[0]!.weeklyQuota = 1;

    const res = solveTimetableCspLns(infeasible);
    expect(res.ok).toBe(false);
    expect(res.status).toBe("infeasible");
    expect(res.diagnosticsAr.length).toBeGreaterThan(0);
    expect(res.diagnosticsAr[0]).toContain("النصاب النظامي");
  });
});

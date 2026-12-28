import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARABIC_MCQ_LABELS,
  ARABIC_MCQ_STANDARD_LABELS,
  SAUDI_NAT_RATE_LABEL_AR,
  SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE,
  aggregateExamPoints,
  findUnansweredQuestions,
  getArabicMcqLabel,
  labelArabicMcqOptions,
  normalizeDecimalPoints,
  validateExamQuestionAnswerKeys,
  validateSaudiNatExamPolicy,
} from "../shared/exam-logic";
import {
  QuranGuardValidationError,
  VERIFIED_QURAN_CORPUS,
  assertValidQuranQuotesInText,
  extractQuranQuotesFromText,
  lookupVerifiedQuranVerse,
  validateQuranQuotesInText,
} from "../shared/quran-guard";
import {
  SAUDI_MOE_CALENDARS_1447_1449,
  calculateSaudiTeacherRetirement1441M27,
  formatArabicWeeksCount,
  formatSaudiHijriDate,
  getCurrentSaudiAcademicWeek,
  parseRiyadhEndOfDay,
  resolveSaudiCalendarRegion,
  toRiyadhIsoDate,
} from "../shared/saudi-calendar-2026";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import {
  analyzeDiagnosticPairEnhanced,
  closeDiagnosticPlanForUser,
  computeDiagPlanTracksV2,
  computeProgram40Attainment,
  createDiagnosticPlanForUser,
  createSupVisitForUser,
  deleteDiagnosticPlanForUser,
  getDiagnosticPlanForUser,
  listDiagnosticPlansForUser,
  logDiagnosticPlanSessionForUser,
  parseOptionalRiyadhDueDate,
  updateDiagnosticPlanForUser,
} from "./m7a-diagnostics-db";
import {
  assertSchoolContentQuranSafety,
  computeCalendarHolidayShiftMutations,
  resolveAssigneeRolePackId,
  resolveMeetingDecisionEndsAtRiyadh,
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleValidationError,
  validateSchoolContentQuranSafety,
} from "./school-modules-db";

afterEach(() => {
  mockGetDb.mockReset();
});

// ============================================================================
// 1. server/school-modules-db.ts Forensic Fixes (LOG-04, LOG-14, LOG-18)
// ============================================================================

describe("S2 Track C — school-modules-db.ts: Riyadh TZ deadlines, dynamic rolePackId & holiday shift", () => {
  it("parses committee decision dueDate in Asia/Riyadh (+03:00) instead of UTC (Z)", () => {
    const startsAt = new Date("2026-12-01T08:00:00Z");
    const endsAt = resolveMeetingDecisionEndsAtRiyadh("2026-12-20", startsAt);

    // 2026-12-20T23:59:59+03:00 === 2026-12-20T20:59:59.000Z (NOT 23:59:59.000Z!)
    expect(endsAt.toISOString()).toBe("2026-12-20T20:59:59.000Z");

    // Past or missing dueDate falls back to startsAt + 90 days
    const fallback = resolveMeetingDecisionEndsAtRiyadh("2026-11-01", startsAt);
    expect(fallback.getTime() - startsAt.getTime()).toBe(90 * 86_400_000);
  });

  it("dynamically resolves assignee rolePackId from active writable assignments & membership role", () => {
    const now = new Date("2026-12-15T09:00:00+03:00");
    const past = new Date("2026-09-01T00:00:00+03:00");
    const future = new Date("2027-06-30T23:59:59+03:00");
    const expiredEnd = new Date("2026-12-01T23:59:59+03:00");

    // Prefers active specialist rolePackId over generic teacher-general
    expect(
      resolveAssigneeRolePackId({
        activeAssignments: [
          { rolePackId: "teacher-general", status: "active", startsAt: past, endsAt: future },
          { rolePackId: "counselor-health", status: "active", startsAt: past, endsAt: future },
        ],
        membershipRole: "member",
        now,
      }),
    ).toBe("counselor-health");

    // Ignores expired specialist assignment and falls back to membership role
    expect(
      resolveAssigneeRolePackId({
        activeAssignments: [
          { rolePackId: "deputy-academic", status: "active", startsAt: past, endsAt: expiredEnd },
        ],
        membershipRole: "admin",
        now,
      }),
    ).toBe("deputy-school");

    expect(resolveAssigneeRolePackId({ membershipRole: "owner", now })).toBe("principal");
    expect(resolveAssigneeRolePackId({ membershipRole: "reviewer", now })).toBe("reviewer-supervisor");
    expect(resolveAssigneeRolePackId({ membershipRole: "member", now })).toBe("teacher-general");

    // Explicit valid rolePackId wins
    expect(
      resolveAssigneeRolePackId({
        explicitRolePackId: "activity-leader",
        membershipRole: "member",
        now,
      }),
    ).toBe("activity-leader");
  });

  it("shifts ALL active/draft/published plans & calendars while preserving published snapshots and completed/archived historical items", () => {
    const records = [
      // 1. Published PLAN-CURR with linked openDraft (#102)
      {
        id: 101,
        moduleCode: "PLAN-CURR",
        status: "published",
        revision: 1,
        payloadJson: {
          publishedVersion: {
            id: 501,
            versionNumber: 1,
            title: "منهج الرياضيات",
            weeks: [{ week: 5, date: "2026-10-18", topic: "الكسور" }],
            publishedAt: "2026-09-01T00:00:00Z",
          },
          openDraft: {
            id: 102,
            title: "منهج الرياضيات",
            weeks: [{ week: 5, date: "2026-10-18", topic: "الكسور" }],
            calendarChangeNotice: null,
            shiftNotice: null,
            updatedAt: "2026-09-01T00:00:00Z",
          },
        },
      },
      // 2. Child open_draft linked to #101 (must NOT be double-counted!)
      {
        id: 102,
        moduleCode: "PLAN-CURR",
        status: "open_draft",
        revision: 1,
        payloadJson: {
          weeks: [{ week: 5, date: "2026-10-18", topic: "الكسور" }],
        },
      },
      // 3. Standalone draft PLAN-CURR (previously skipped by R7.5!)
      {
        id: 103,
        moduleCode: "PLAN-CURR",
        status: "draft",
        revision: 1,
        payloadJson: {
          weeks: [{ week: 5, date: "2026-10-18", topic: "مسودة لغتي" }],
        },
      },
      // 4. Active SCH-CAL calendar with events (previously skipped by R7.5!)
      {
        id: 104,
        moduleCode: "SCH-CAL",
        status: "active",
        revision: 2,
        payloadJson: {
          events: [
            { id: "ev-1", week: 5, date: "2026-10-18", title: "اختبار تشخيصي", status: "planned" },
            { id: "ev-done", week: 5, date: "2026-10-18", title: "فعالية منجزة", status: "completed" },
          ],
        },
      },
      // 5. Active SCH-OPERATE plan with 1 unexecuted & 1 executed program in week 5
      {
        id: 105,
        moduleCode: "SCH-OPERATE",
        status: "draft",
        revision: 1,
        payloadJson: {
          programs: [
            { id: "P1", title: "مبادرة لم تُنفذ", goalIds: ["G1"], week: 5, executed: false },
            { id: "P2", title: "مبادرة منفّذة تاريخياً", goalIds: ["G1"], week: 5, executed: true, scheduledDate: "2026-10-18" },
          ],
        },
      },
      // 6. Completed historical PLAN-CURR — MUST stay 100% untouched!
      {
        id: 106,
        moduleCode: "PLAN-CURR",
        status: "completed",
        revision: 4,
        payloadJson: {
          weeks: [{ week: 5, date: "2026-10-18", topic: "خطة عام 1447 المنتهي" }],
        },
      },
      // 7. Archived historical SCH-CAL — MUST stay 100% untouched!
      {
        id: 107,
        moduleCode: "SCH-CAL",
        status: "archived",
        revision: 3,
        payloadJson: {
          weeks: [{ week: 5, date: "2026-10-18", topic: "تقويم مؤرشف" }],
        },
      },
    ];

    const plan = computeCalendarHolidayShiftMutations(
      records,
      { week: 5, oldDate: "2026-10-18", newDate: "2026-10-25" },
      "2026-10-10T09:00:00Z",
    );

    expect(plan.preservedPublishedVersionCount).toBe(1);
    expect(plan.preservedHistoricalCount).toBe(2); // #106 completed + #107 archived
    expect(plan.shiftedDraftCount).toBe(4); // #101(openDraft), #103(draft), #104(SCH-CAL), #105(SCH-OPERATE)
    expect(plan.shiftedCalendarCount).toBe(1);
    expect(plan.shiftedOperationalPlanCount).toBe(1);
    expect(plan.shiftedRecordIds).toEqual([101, 103, 104, 105]);

    // Historical records #106 and #107 MUST have ZERO mutations
    expect(plan.mutations.find(m => m.recordId === 106)).toBeUndefined();
    expect(plan.mutations.find(m => m.recordId === 107)).toBeUndefined();

    // Published snapshot inside #101 MUST stay frozen on 2026-10-18 while openDraft shifts to 2026-10-25
    const mut101 = plan.mutations.find(m => m.recordId === 101)!;
    expect((mut101.nextPayloadJson.publishedVersion as { weeks: Array<{ date: string }> }).weeks[0]?.date).toBe("2026-10-18");
    expect((mut101.nextPayloadJson.openDraft as { weeks: Array<{ date: string }> }).weeks[0]?.date).toBe("2026-10-25");

    // Standalone draft #103 shifted cleanly
    const mut103 = plan.mutations.find(m => m.recordId === 103)!;
    expect((mut103.nextPayloadJson.weeks as Array<{ date: string }>)[0]?.date).toBe("2026-10-25");

    // SCH-CAL #104 shifts planned event only; completed event stays on 2026-10-18
    const mut104 = plan.mutations.find(m => m.recordId === 104)!;
    const events104 = mut104.nextPayloadJson.events as Array<{ id: string; date: string }>;
    expect(events104.find(e => e.id === "ev-1")?.date).toBe("2026-10-25");
    expect(events104.find(e => e.id === "ev-done")?.date).toBe("2026-10-18");

    // SCH-OPERATE #105 shifts unexecuted P1 only; executed P2 stays untouched
    const mut105 = plan.mutations.find(m => m.recordId === 105)!;
    const progs105 = mut105.nextPayloadJson.programs as Array<{ id: string; scheduledDate?: string }>;
    expect(progs105.find(p => p.id === "P1")?.scheduledDate).toBe("2026-10-25");
    expect(progs105.find(p => p.id === "P2")?.scheduledDate).toBe("2026-10-18");
  });

  it("blocks corrupted Quranic quotes inside school radio/plan payloads via wired quran-guard (LOG-04)", () => {
    const safe = validateSchoolContentQuranSafety({
      title: "إذاعة صباحية عن طلب العلم",
      payloadJson: {
        openingVerse: "قال تعالى: ﴿اقرأ باسم ربك الذي خلق﴾",
      },
    });
    expect(safe.ok).toBe(true);
    expect(safe.verifiedCount).toBe(1);

    expect(() =>
      assertSchoolContentQuranSafety({
        title: "إذاعة صباحية",
        payloadJson: {
          openingVerse: "﴿اقرأ باسم ربك الذي صنع﴾",
        },
      }),
    ).toThrow(SchoolModuleValidationError);
  });
});

// ============================================================================
// 2. server/m7a-diagnostics-db.ts Diagnostics, Program40 & DIAG-PLAN CRUD (LOG-20)
// ============================================================================

describe("S2 Track C — m7a-diagnostics-db.ts: Girls' tokens, program40, <60% remedial & DIAG-PLAN CRUD", () => {
  it("excludes غائبة, منسحبة, معفاة from DIAG-PAIR denominator averages and flags <60% students without distorting mastery", () => {
    const csv = [
      "الطالبة;القبلي;البعدي",
      "نورة;12;16",       // 80% post -> mastered
      "سارة;8;11",        // 55% post -> <60% -> FLAGGED REMEDIAL!
      "ريم;10;12",        // 60% post -> exact threshold -> mastered (NOT remedial)
      "هند;غائبة;18",     // excluded absent (feminine)
      "لمى;14;منسحبة",    // excluded withdrawn (feminine)
      "جود;معفاة;15",     // excluded exempt (feminine)
      "مها;٥،٥;٩،٥",      // 47.5% post -> Arabic comma decimal -> FLAGGED REMEDIAL!
    ].join("\n");

    const res = analyzeDiagnosticPairEnhanced({
      scaleMax: 20,
      csvContent: csv,
    });

    // Only 4 paired students (نورة, سارة, ريم, مها); 3 excluded (غائبة, منسحبة, معفاة)
    expect(res.pairedCount).toBe(4);
    expect(res.excludedCount).toBe(3);
    expect(res.excludedBreakdown).toEqual({
      absentCount: 1,
      withdrawnCount: 1,
      exemptCount: 1,
      missingCount: 0,
    });

    // Means strictly over paired 4: pre=(12+8+10+5.5)/4 = 8.875 -> 8.88, post=(16+11+12+9.5)/4 = 12.125 -> 12.13
    expect(res.preMean).toBe(8.88);
    expect(res.postMean).toBe(12.13);
    expect(res.delta).toBe(3.25);
    expect(res.comparisonStatus).toBe("تحسّن");

    // Post mastery: 2 of 4 paired >= 60% (نورة 80%, ريم 60%) = 50% (NOT diluted by 3 excluded -> 2/7 = 28.6%!)
    expect(res.postMasteryPercent).toBe(50);

    // Automatic <60% remedial flagging catches BOTH 55% (سارة) and 47.5% (مها), NEVER excluded students!
    expect(res.remedialRecommended).toBe(true);
    expect(res.remedialFlaggedStudents.map(s => s.studentCode)).toEqual(["سارة", "مها"]);
    expect(res.remedialFlaggedStudents[0]?.postPercent).toBe(55);
  });

  it("supports program40 scoring mode and fixes zero-gap regression (18/18 -> 12 NEVER returns 100%)", () => {
    // 1. Zero-gap regression bug fix: baseline=18, target=18, post=12 (delta = -6)
    const regressed = computeProgram40Attainment({
      baseline: { passed: 18, total: 20 },
      target: { passed: 18, total: 20 },
      postMeasure: { passed: 12, total: 20 },
    });
    expect(regressed.delta).toBe(-6);
    expect(regressed.comparisonStatus).toBe("تراجع");
    expect(regressed.goalAttained).toBe(false);
    expect(regressed.regressedFromBaseline).toBe(true);
    expect(regressed.attainmentPercent).toBeLessThan(0);
    expect(regressed.attainmentPercent).not.toBe(100);
    expect(regressed.attainmentPercent).toBe(-33.3);

    // 2. Zero-gap maintained: baseline=18, target=18, post=18 -> 100%
    const maintained = computeProgram40Attainment({
      baseline: { passed: 18, total: 20 },
      target: { passed: 18, total: 20 },
      postMeasure: { passed: 18, total: 20 },
    });
    expect(maintained.attainmentPercent).toBe(100);
    expect(maintained.goalAttained).toBe(true);

    // 3. Rejects target < baseline on upward KPI
    expect(() =>
      computeProgram40Attainment({
        baseline: { passed: 15, total: 20 },
        target: { passed: 10, total: 20 },
        postMeasure: { passed: 12, total: 20 },
      }),
    ).toThrow(/TARGET_BELOW_BASELINE/);

    // 4. program40 row scoring mode defaults scaleMax to 40 (<24/40 is <60% remedial)
    const p40 = analyzeDiagnosticPairEnhanced({
      scoringMode: "program40",
      rows: [
        { studentCode: "P1", preScore: 18, postScore: 22 }, // 55% of 40 -> remedial!
        { studentCode: "P2", preScore: 24, postScore: 34 }, // 85% of 40 -> mastered
        { studentCode: "P3", preScore: "معفاة", postScore: 30 }, // excluded
      ],
    });
    expect(p40.scaleMax).toBe(40);
    expect(p40.scoringMode).toBe("program40");
    expect(p40.pairedCount).toBe(2);
    expect(p40.remedialFlaggedStudents.map(s => s.studentCode)).toEqual(["P1"]);
  });

  it("closes the 50%-59.9% dead zone in computeDiagPlanTracksV2 (<60% remedial)", () => {
    const tracks = computeDiagPlanTracksV2({
      scaleMax: 20,
      students: [
        { studentCode: "S1", score: 8 },  // 40% -> remedial
        { studentCode: "S2", score: 11 }, // 55% -> remedial (previously dead zone!)
        { studentCode: "S3", score: 12 }, // 60% -> maintain
        { studentCode: "S4", score: 19 }, // 95% -> enrichment
      ],
    });
    expect(tracks.remedialStudents).toEqual(["S1", "S2"]);
    expect(tracks.enrichmentActivities.map(e => e.studentCode)).toEqual(["S4"]);
  });

  it("executes full DIAG-PLAN CRUD lifecycle (create/get/list/update/logSession/close/delete) with auth & session guards", async () => {
    // In-memory mock DB simulating schoolModuleRecords, memberships, orgs, workAssignments, diagnosticPairs, diagnosticPairEntries
    type PlanRow = {
      id: number;
      moduleCode: string;
      organizationId: number;
      creatorUserId: number;
      title: string;
      status: string;
      revision: number;
      payloadJson: Record<string, unknown>;
      deletedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    };
    const plansStore = new Map<number, PlanRow>();
    let nextPlanId = 900;

    const orgsStore = new Map<number, { id: number; name: string; status: string; settings: Record<string, unknown> }>([
      [1, { id: 1, name: "مدرسة الرياض الابتدائية", status: "active", settings: {} }],
      [2, { id: 2, name: "مدرسة أخرى", status: "active", settings: {} }],
    ]);
    const membershipsStore = [
      { id: 1, organizationId: 1, userId: 10, role: "member", status: "active" }, // Creator teacher
      { id: 2, organizationId: 1, userId: 11, role: "member", status: "active" }, // Peer teacher (no edit/delete rights on user 10's plan)
      { id: 3, organizationId: 1, userId: 12, role: "owner", status: "active" },  // Principal
      { id: 4, organizationId: 2, userId: 20, role: "owner", status: "active" },  // Cross-org outsider
    ];
    const pairsStore = new Map<number, Record<string, unknown>>([
      [
        501,
        {
          id: 501,
          organizationId: 1,
          scaleMax: 20,
          preScaleMax: 20,
          postScaleMax: 20,
          pairedCount: 2,
          summaryJson: { preMean: 9, postMean: 15, delta: 6 },
        },
      ],
      [
        502,
        {
          id: 502,
          organizationId: 1,
          scaleMax: 20,
          preScaleMax: 20,
          postScaleMax: 20,
          pairedCount: 2,
          summaryJson: { preMean: 9, postMean: 15, delta: 6 },
        },
      ],
    ]);
    const pairEntriesStore = new Map<number, Array<{ studentCode: string }>>([
      [501, [{ studentCode: "S1" }, { studentCode: "S2" }]],
      [502, [{ studentCode: "OTHER-1" }, { studentCode: "OTHER-2" }]], // Mismatched cohort!
    ]);

    function makeMockDb(activeActor: { userId: number; orgId: number; planId?: number; pairId?: number }) {
      const makeSelect = () => ({
        from: (table: unknown) => {
          const tableName = String((table as Record<symbol, string> | undefined)?.[Symbol.for("drizzle:Name")] ?? "");
          const resolveRows = () => {
            if (tableName === "organizations") {
              const o = orgsStore.get(activeActor.orgId);
              return o ? [o] : [];
            }
            if (tableName === "memberships") {
              const m = membershipsStore.find(
                x => x.organizationId === activeActor.orgId && x.userId === activeActor.userId,
              );
              return m ? [m] : [];
            }
            if (tableName === "work_assignments") {
              return [];
            }
            if (tableName === "diagnostic_pairs") {
              const p = activeActor.pairId ? pairsStore.get(activeActor.pairId) : undefined;
              return p ? [p] : [];
            }
            if (tableName === "diagnostic_pair_entries") {
              return activeActor.pairId ? (pairEntriesStore.get(activeActor.pairId) ?? []) : [];
            }
            if (tableName === "school_module_records") {
              if (activeActor.planId !== undefined) {
                const found = plansStore.get(activeActor.planId);
                return found && !found.deletedAt ? [found] : [];
              }
              return Array.from(plansStore.values()).filter(
                p => p.organizationId === activeActor.orgId && !p.deletedAt,
              );
            }
            return [];
          };
          const rows = resolveRows();
          const makeChain = () => {
            const p = Promise.resolve(rows) as Promise<typeof rows> & {
              limit: () => typeof p;
              orderBy: () => typeof p;
              for: () => Promise<typeof rows>;
            };
            p.limit = () => p;
            p.orderBy = () => p;
            p.for = () => Promise.resolve(rows);
            return p;
          };
          return { where: () => makeChain() };
        },
      });

      const tx = {
        select: makeSelect,
        insert: () => ({
          values: async (val: Record<string, unknown>) => {
            const id = ++nextPlanId;
            plansStore.set(id, {
              id,
              moduleCode: String(val.moduleCode),
              organizationId: Number(val.organizationId),
              creatorUserId: Number(val.creatorUserId),
              title: String(val.title),
              status: String(val.status),
              revision: Number(val.revision ?? 1),
              payloadJson: val.payloadJson as Record<string, unknown>,
              deletedAt: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
            return [{ insertId: id }];
          },
        }),
        update: () => ({
          set: (patch: Record<string, unknown>) => ({
            where: async () => {
              const target = activeActor.planId ? plansStore.get(activeActor.planId) : undefined;
              if (!target) return [{ affectedRows: 0 }];
              Object.assign(target, patch, { updatedAt: new Date() });
              return [{ affectedRows: 1 }];
            },
          }),
        }),
      };

      return {
        select: makeSelect,
        transaction: async <T>(fn: (txArg: typeof tx) => Promise<T>) => fn(tx),
      };
    }

    // 1. CREATE plan with a 55% student (S2)
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1 }));
    const created = await createDiagnosticPlanForUser(10, {
      organizationId: 1,
      title: "خطة علاجية للكسور",
      subject: "الرياضيات",
      grade: "رابع ابتدائي",
      scaleMax: 20,
      students: [
        { studentCode: "S1", score: 8 },
        { studentCode: "S2", score: 11 }, // 55% -> flagged remedial!
      ],
    });
    expect(created.remedialStudents).toEqual(["S1", "S2"]);
    expect(created.status).toBe("planned");

    // 2. READ (get + list) authorized member succeeds; cross-org outsider rejected (403)
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1, planId: created.id }));
    const fetched = await getDiagnosticPlanForUser(10, created.id);
    expect(fetched.title).toBe("خطة علاجية للكسور");
    expect(fetched.subject).toBe("الرياضيات");

    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 20, orgId: 1, planId: created.id }));
    await expect(getDiagnosticPlanForUser(20, created.id)).rejects.toThrow(SchoolModuleAccessError);

    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1 }));
    const listed = await listDiagnosticPlansForUser(10, { organizationId: 1 });
    expect(listed.items).toHaveLength(1);

    // 3. UPDATE authorization: unrelated peer teacher (user 11) blocked (403)
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 11, orgId: 1, planId: created.id }));
    await expect(
      updateDiagnosticPlanForUser(11, { id: created.id, title: "محاولة تعديل غير مصرح" }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // 4. CLOSE with 0 logged sessions MUST fail (SESSIONS_REQUIRED)
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1, planId: created.id, pairId: 501 }));
    await expect(
      closeDiagnosticPlanForUser(10, { planId: created.id, diagPairId: 501 }),
    ).rejects.toThrow(/SESSIONS_REQUIRED/);

    // 5. LOG SESSION transitions status to sessions_logged
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1, planId: created.id }));
    const withSession = await logDiagnosticPlanSessionForUser(10, {
      planId: created.id,
      title: "جلسة علاجية 1 — تبسيط الكسور",
      notes: "تحسن ملحوظ في التمارين التطبيقية",
    });
    expect(withSession.status).toBe("sessions_logged");
    expect(withSession.executedSessionCount).toBe(1);

    // 6. CLOSE with mismatched cohort pair (#502) MUST fail (COHORT_STUDENT_MISMATCH)
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1, planId: created.id, pairId: 502 }));
    await expect(
      closeDiagnosticPlanForUser(10, { planId: created.id, diagPairId: 502 }),
    ).rejects.toThrow(/COHORT_STUDENT_MISMATCH/);

    // 7. CLOSE with >=1 session & matching pair (#501) SUCCEEDS & emits non-mutating D007 receipt
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1, planId: created.id, pairId: 501 }));
    const closed = await closeDiagnosticPlanForUser(10, { planId: created.id, diagPairId: 501 });
    expect(closed.status).toBe("closed_improved");
    expect(closed.verifiedPostMeasure?.delta).toBe(6);
    expect(closed.d007EvidenceCaptureSuggestion?.requiresEducatorConfirmation).toBe(true);
    expect(closed.d007EvidenceCaptureSuggestion?.autoMutatesOfficialStandards).toBe(false);

    // 8. DELETE on closed plan MUST be blocked (PLAN_CLOSED_PROTECTED)
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 12, orgId: 1, planId: created.id }));
    await expect(deleteDiagnosticPlanForUser(12, { id: created.id })).rejects.toThrow(
      SchoolModuleConflictError,
    );

    // 9. DELETE on open draft plan: peer blocked (403), creator succeeds (soft-delete)
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1 }));
    const openPlan = await createDiagnosticPlanForUser(10, {
      organizationId: 1,
      title: "خطة قابلة للحذف",
      scaleMax: 20,
      students: [{ studentCode: "S9", score: 6 }],
    });
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 11, orgId: 1, planId: openPlan.id }));
    await expect(deleteDiagnosticPlanForUser(11, { id: openPlan.id })).rejects.toThrow(
      SchoolModuleAccessError,
    );
    mockGetDb.mockResolvedValueOnce(makeMockDb({ userId: 10, orgId: 1, planId: openPlan.id }));
    const deleted = await deleteDiagnosticPlanForUser(10, { id: openPlan.id, reason: "خطة تجريبية" });
    expect(deleted.deleted).toBe(true);
  });

  it("blocks cross-user personal diagnostic_pairs attachment (organizationId === null) in DIAG-PLAN create, update & close (Major 1)", async () => {
    const personalPairOtherUser = {
      id: 601,
      organizationId: null,
      creatorUserId: 99, // Another user's personal diagnostic pair!
      scaleMax: 20,
      preScaleMax: 20,
      postScaleMax: 20,
      pairedCount: 2,
      summaryJson: { preMean: 8, postMean: 16, delta: 8 },
    };
    const personalPairOwnUser = {
      id: 602,
      organizationId: null,
      creatorUserId: 10, // Same actor's personal diagnostic pair!
      scaleMax: 20,
      preScaleMax: 20,
      postScaleMax: 20,
      pairedCount: 2,
      summaryJson: { preMean: 8, postMean: 16, delta: 8 },
    };
    const existingPlan = {
      id: 950,
      moduleCode: "DIAG-PLAN",
      organizationId: 1,
      creatorUserId: 10,
      title: "خطة علاجية للتحقق من ملكية القياس",
      status: "sessions_logged",
      revision: 2,
      payloadJson: {
        scaleMax: 20,
        students: [{ studentCode: "S1", score: 8 }],
        executedSessions: [{ title: "جلسة 1", date: "2026-12-10" }],
        plannedSessions: 2,
      },
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    function makePersonalPairMockDb(pairRow: Record<string, unknown>) {
      const makeSelect = () => ({
        from: (table: unknown) => {
          const tableName = String(
            (table as Record<symbol, string> | undefined)?.[Symbol.for("drizzle:Name")] ?? "",
          );
          const rows =
            tableName === "organizations"
              ? [{ id: 1, name: "مدرسة الاختبار", status: "active", settings: {} }]
              : tableName === "memberships"
                ? [{ id: 1, organizationId: 1, userId: 10, role: "member", status: "active" }]
                : tableName === "diagnostic_pairs"
                  ? [pairRow]
                  : tableName === "diagnostic_pair_entries"
                    ? [{ studentCode: "S1" }]
                    : tableName === "school_module_records"
                      ? [existingPlan]
                      : [];
          const makeChain = () => {
            const p = Promise.resolve(rows) as Promise<typeof rows> & {
              limit: () => typeof p;
              orderBy: () => typeof p;
              for: () => Promise<typeof rows>;
            };
            p.limit = () => p;
            p.orderBy = () => p;
            p.for = () => Promise.resolve(rows);
            return p;
          };
          return { where: () => makeChain() };
        },
      });
      const tx = {
        select: makeSelect,
        insert: () => ({ values: async () => [{ insertId: 951 }] }),
        update: () => ({
          set: () => ({ where: async () => [{ affectedRows: 1 }] }),
        }),
      };
      return {
        select: makeSelect,
        transaction: async <T>(fn: (txArg: typeof tx) => Promise<T>) => fn(tx),
      };
    }

    // 1. Create with another user's personal diagnostic_pairs -> FORBIDDEN
    mockGetDb.mockResolvedValueOnce(makePersonalPairMockDb(personalPairOtherUser));
    await expect(
      createDiagnosticPlanForUser(10, {
        organizationId: 1,
        diagPairId: 601,
        scaleMax: 20,
        students: [{ studentCode: "S1", score: 8 }],
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // 2. Non-closing update linking another user's personal diagnostic_pairs -> FORBIDDEN
    mockGetDb.mockResolvedValueOnce(makePersonalPairMockDb(personalPairOtherUser));
    await expect(
      updateDiagnosticPlanForUser(10, {
        id: 950,
        diagPairId: 601,
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // 3. Close with another user's personal diagnostic_pairs -> FORBIDDEN
    mockGetDb.mockResolvedValueOnce(makePersonalPairMockDb(personalPairOtherUser));
    await expect(
      closeDiagnosticPlanForUser(10, {
        planId: 950,
        diagPairId: 601,
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // 4. Create & close with actor's OWN personal diagnostic_pairs -> ALLOWED
    mockGetDb.mockResolvedValueOnce(makePersonalPairMockDb(personalPairOwnUser));
    const createdOwn = await createDiagnosticPlanForUser(10, {
      organizationId: 1,
      diagPairId: 602,
      scaleMax: 20,
      students: [{ studentCode: "S1", score: 8 }],
    });
    expect(createdOwn.diagPairId).toBe(602);

    mockGetDb.mockResolvedValueOnce(makePersonalPairMockDb(personalPairOwnUser));
    const closedOwn = await closeDiagnosticPlanForUser(10, {
      planId: 950,
      diagPairId: 602,
    });
    expect(closedOwn.status).toBe("closed_improved");
  });

  it("fixes L1895 SUP-VISIT edge bugs: validates recommendation/dueDate in Asia/Riyadh & keeps official performance uncontaminated", async () => {
    expect(parseOptionalRiyadhDueDate("2026-12-20")?.toISOString()).toBe("2026-12-20T20:59:59.000Z");
    expect(parseOptionalRiyadhDueDate("")).toBeNull();
    expect(() => parseOptionalRiyadhDueDate("not-a-date")).toThrow(/INVALID_DUE_DATE/);

    await expect(
      createSupVisitForUser(1, {
        organizationId: 1,
        teacherUserId: 2,
        toolScore: 15,
        toolMax: 20,
        recommendation: "   ",
      }),
    ).rejects.toThrow(SchoolModuleValidationError);

    await expect(
      createSupVisitForUser(1, {
        organizationId: 1,
        teacherUserId: 2,
        toolScore: 15,
        toolMax: 20,
        recommendation: "تطوير استراتيجيات التعلم النشط",
        dueDate: "2026-02-31",
      }),
    ).rejects.toThrow(/INVALID_DUE_DATE/);
  });
});

// ============================================================================
// 3. shared/saudi-calendar-2026.ts (M-10 2-Track Regional Calendar + 1441H M/27)
// ============================================================================

describe("S2 Track C — shared/saudi-calendar-2026.ts: 2-Track Calendar, Hijri Offset & 1441H M/27 Retirement", () => {
  it("distinguishes Western Region (Makkah/Madinah/Jeddah/Taif) vs General Kingdom on identical dates", () => {
    expect(SAUDI_MOE_CALENDARS_1447_1449.every(c => c.semesterCount === 2)).toBe(true);
    expect(resolveSaudiCalendarRegion("مكة المكرمة")).toBe("western_makkah_madinah_jeddah_taif");
    expect(resolveSaudiCalendarRegion("جدة")).toBe("western_makkah_madinah_jeddah_taif");
    expect(resolveSaudiCalendarRegion("المدينة المنورة")).toBe("western_makkah_madinah_jeddah_taif");
    expect(resolveSaudiCalendarRegion("الطائف")).toBe("western_makkah_madinah_jeddah_taif");
    expect(resolveSaudiCalendarRegion("الرياض")).toBe("general_kingdom");

    // 2026-08-25: General Kingdom already in Term 1 Week 1 (started Aug 23); Western Region still in summer break (starts Aug 30)!
    const genAug25 = getCurrentSaudiAcademicWeek({ date: "2026-08-25", region: "general_kingdom" });
    const westAug25 = getCurrentSaudiAcademicWeek({
      date: "2026-08-25",
      region: "western_makkah_madinah_jeddah_taif",
    });
    expect(genAug25.status).toBe("in_term");
    expect(genAug25.termNumber).toBe(1);
    expect(genAug25.weekNumber).toBe(1);
    expect(westAug25.status).toBe("summer_break");
    expect(westAug25.weekNumber).toBeNull();

    // 2026-09-01: General Kingdom is Week 2; Western Region is Week 1!
    const genSep1 = getCurrentSaudiAcademicWeek({ date: "2026-09-01", region: "الرياض" });
    const westSep1 = getCurrentSaudiAcademicWeek({ date: "2026-09-01", region: "مكة المكرمة" });
    expect(genSep1.weekNumber).toBe(2);
    expect(westSep1.weekNumber).toBe(1);

    // 2027-05-03: Western Region already on early Eid al-Adha/Hajj holiday (Apr 30–May 22); General Kingdom still in_term!
    const genMay3 = getCurrentSaudiAcademicWeek({ date: "2027-05-03", region: "general_kingdom" });
    const westMay3 = getCurrentSaudiAcademicWeek({
      date: "2027-05-03",
      region: "western_makkah_madinah_jeddah_taif",
    });
    expect(genMay3.status).toBe("in_term");
    expect(westMay3.status).toBe("holiday");
    expect(westMay3.activeHoliday?.kind).toBe("eid_adha");
  });

  it("applies hijriDayOffset (-1 / 0 / +1) and Asia/Riyadh timezone accurately", () => {
    // 2026-08-23T22:30:00Z is already 2026-08-24 01:30:00 in Asia/Riyadh!
    expect(toRiyadhIsoDate(new Date("2026-08-23T22:30:00Z"))).toBe("2026-08-24");
    expect(parseRiyadhEndOfDay("2026-08-24")?.toISOString()).toBe("2026-08-24T20:59:59.000Z");

    const minus1 = formatSaudiHijriDate("2026-10-15", -1);
    const zero = formatSaudiHijriDate("2026-10-15", 0);
    const plus1 = formatSaudiHijriDate("2026-10-15", 1);
    expect(minus1).not.toBe(zero);
    expect(plus1).not.toBe(zero);
    expect(minus1).not.toBe(plus1);

    const weekWithOffset = getCurrentSaudiAcademicWeek({
      date: "2026-10-15",
      region: "general_kingdom",
      hijriDayOffset: -1,
    });
    expect(weekWithOffset.hijriDayOffset).toBe(-1);
    expect(weekWithOffset.hijriDateAr).toBe(minus1);

    expect(formatArabicWeeksCount(1)).toBe("أسبوع واحد");
    expect(formatArabicWeeksCount(2)).toBe("أسبوعان");
    expect(formatArabicWeeksCount(5)).toBe("5 أسابيع");
    expect(formatArabicWeeksCount(14)).toBe("14 أسبوعاً");
  });

  it("computes Saudi teacher retirement accurately per 1441H M/27 Article 27 & 2024 reform (no pre-1441 flat tiers)", () => {
    // Practitioner (معلم ممارس), 30 years service -> Art. 27 rate = 2,200 SAR/yr -> 66,000 SAR (NOT legacy 90,000 SAR!)
    const practitioner30 = calculateSaudiTeacherRetirement1441M27({
      basicSalarySar: 16_000,
      serviceYears: 30,
      rank: "practitioner",
      retirementType: "early",
      regime: "transitional_2024_reform",
    });
    expect(practitioner30.regulationReference).toBe("1441H_M27_ART27");
    expect(practitioner30.gratuityRatePerYearSar).toBe(2_200);
    expect(practitioner30.endOfServiceGratuitySar).toBe(66_000);
    expect(practitioner30.earlyRetirementMinYears).toBe(25);
    expect(practitioner30.eligibleForEarlyRetirement).toBe(true);
    expect(practitioner30.eligibleForMonthlyPension).toBe(true);
    expect(practitioner30.estimatedMonthlyPensionSar).toBe(12_000); // 16000 * 360 / 480

    // Expert (معلم خبير), 32 years -> Art. 27 rate = 3,500 SAR/yr -> 112,000 SAR
    const expert32 = calculateSaudiTeacherRetirement1441M27({
      basicSalarySar: 22_000,
      serviceYears: 32,
      rank: "expert",
      retirementType: "early",
      regime: "legacy_civil_60h",
    });
    expect(expert32.gratuityRatePerYearSar).toBe(3_500);
    expect(expert32.endOfServiceGratuitySar).toBe(112_000);
    expect(expert32.earlyRetirementMinYears).toBe(20);
    expect(expert32.statutoryRetirementAgeLabelAr).toContain("60");

    // Transitional 2024 reform: 22 years is NOT eligible for early retirement (needs >= 25y!) -> 0 monthly pension, lump-sum refund instead!
    const early22Transitional = calculateSaudiTeacherRetirement1441M27({
      basicSalarySar: 13_500,
      serviceYears: 22,
      rank: "practitioner",
      retirementType: "early",
      regime: "transitional_2024_reform",
    });
    expect(early22Transitional.eligibleForEarlyRetirement).toBe(false);
    expect(early22Transitional.eligibleForMonthlyPension).toBe(false);
    expect(early22Transitional.estimatedMonthlyPensionSar).toBe(0);
    expect(early22Transitional.lumpSumRefundSar).toBeGreaterThan(0);

    // Unified GOSI 2024 (new entrants after 3 July 2024): 65G statutory age, early >= 30y, 2.25%/yr accrual
    const unified30 = calculateSaudiTeacherRetirement1441M27({
      basicSalarySar: 12_000,
      serviceYears: 30,
      rank: "advanced",
      retirementType: "early",
      hiredOnOrAfterJuly2024: true,
    });
    expect(unified30.regime).toBe("unified_gosi_2024");
    expect(unified30.earlyRetirementMinYears).toBe(30);
    expect(unified30.statutoryRetirementAgeLabelAr).toContain("65");
    expect(unified30.estimatedMonthlyPensionSar).toBe(8_100); // 12000 * 0.0225 * 30

    // Rank/step limit warning when exceeding expert's 3 levels
    const overRankLimit = calculateSaudiTeacherRetirement1441M27({
      basicSalarySar: 20_000,
      serviceYears: 26,
      rank: "expert",
      currentLevel: 5, // Expert only has 3 levels!
    });
    expect(overRankLimit.isWithinRankLimits).toBe(false);
  });
});

// ============================================================================
// 4. shared/quran-guard.ts (M-09 Zero Quranic Hallucination Guard)
// ============================================================================

describe("S2 Track C — shared/quran-guard.ts: M-09 Zero Quranic Hallucination Guard", () => {
  it("passes authentic canonical Quranic verses (Uthmani, Simple, ranges, verbatim excerpts)", () => {
    expect(VERIFIED_QURAN_CORPUS.length).toBeGreaterThanOrEqual(30);
    expect(lookupVerifiedQuranVerse(96, 1)?.surahNameAr).toBe("العلق");

    const script = [
      "افتتاح الإذاعة المدرسية: ﴿بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ﴾",
      "قال تعالى: \"اقرأ باسم ربك الذي خلق\"",
      "﴿يرفع الله الذين آمنوا منكم والذين أوتوا العلم درجات﴾",
      "وقوله تعالى: «وقل رب زدني علما»",
      "﴿فإن مع العسر يسرا إن مع العسر يسرا﴾",
    ].join("\n");

    const res = validateQuranQuotesInText(script);
    expect(res.ok).toBe(true);
    expect(res.hasQuranQuotes).toBe(true);
    expect(res.totalQuotes).toBe(5);
    expect(res.verifiedCount).toBe(5);
    expect(res.flaggedCount).toBe(0);
  });

  it("detects and blocks altered/corrupted/fabricated Quranic quotes with canonical correction suggestions", () => {
    const misquoted = validateQuranQuotesInText("افتتاح البرنامج: ﴿اقرأ باسم ربك الذي صنع﴾");
    expect(misquoted.ok).toBe(false);
    expect(misquoted.flaggedCount).toBe(1);
    expect(misquoted.flaggedFindings[0]?.status).toBe("misquoted");
    expect(misquoted.flaggedFindings[0]?.suggestion?.surahNumber).toBe(96);
    expect(misquoted.flaggedFindings[0]?.suggestion?.ayahNumber).toBe(1);
    expect(misquoted.flaggedFindings[0]?.suggestion?.canonicalText).toContain("خَلَقَ");

    const fabricated = validateQuranQuotesInText('قال تعالى: "إن الاجتهاد نصف النجاح المدرسي"');
    expect(fabricated.ok).toBe(false);
    expect(fabricated.flaggedFindings[0]?.status).toBe("unverified");

    expect(() => assertValidQuranQuotesInText("﴿هل جزاء الإحسان إلا الكسل﴾")).toThrow(
      QuranGuardValidationError,
    );

    // Non-Quranic Arabic text passes cleanly without false positives
    const normal = validateQuranQuotesInText("خطة تحسين مهارات القراءة للصف السادس الابتدائي");
    expect(normal.ok).toBe(true);
    expect(normal.hasQuranQuotes).toBe(false);
    expect(extractQuranQuotesFromText("نص عادي بدون اقتباسات")).toHaveLength(0);
  });
});

// ============================================================================
// 5. shared/exam-logic.ts (MCQ أ ب ج د, NAT 100/د, Decimal Essay Points, Review Guard)
// ============================================================================

describe("S2 Track C — shared/exam-logic.ts: Arabic MCQ labels, NAT 100/د, decimal essay points & unanswered guard", () => {
  it("emits canonical Arabic MCQ labels (أ، ب، ج، د) with zero Unicode corruption (أ، ؤ، إ، ئ)", () => {
    expect([...ARABIC_MCQ_STANDARD_LABELS]).toEqual(["أ", "ب", "ج", "د"]);
    expect([...ARABIC_MCQ_LABELS]).toEqual(["أ", "ب", "ج", "د", "هـ", "و"]);
    expect([0, 1, 2, 3].map(getArabicMcqLabel)).toEqual(["أ", "ب", "ج", "د"]);

    const labeled = labelArabicMcqOptions(["الرياض", "جدة", "الدمام", "أبها"]);
    expect(labeled.map(o => o.label)).toEqual(["أ", "ب", "ج", "د"]);
    expect(labeled.map(o => o.label)).not.toContain("ؤ");
    expect(labeled.map(o => o.label)).not.toContain("ئ");
  });

  it("aggregates objective & essay decimal points (0.25, 0.5, ٢٫٥) with zero floating-point drift", () => {
    expect(normalizeDecimalPoints("٢٫٥")).toBe(2.5);
    expect(normalizeDecimalPoints("0.25")).toBe(0.25);

    const agg = aggregateExamPoints([
      { id: "q1", type: "multiple-choice", text: "س1", points: 0.25, options: ["1", "2"], correctIndex: 0 },
      { id: "q2", type: "true-false", text: "س2", points: 0.5, correctAnswer: "صح" },
      { id: "q3", type: "fill-blank", text: "س3", points: "١٫٢٥", correctAnswer: "مكة" },
      { id: "q4", type: "essay", text: "س4", points: 2.5 },
      { id: "q5", type: "essay", text: "س5", points: 0.5 },
    ]);

    expect(agg.objectivePoints).toBe(2); // 0.25 + 0.5 + 1.25 = 2.00 exact!
    expect(agg.essayPoints).toBe(3);     // 2.5 + 0.5 = 3.00 exact!
    expect(agg.totalPoints).toBe(5);
    expect(agg.hasDecimalPoints).toBe(true);
    expect(agg.requiresManualReview).toBe(true);
    expect(agg.essayCount).toBe(2);
  });

  it("enforces Saudi NAT 100/د lab throughput, 100-mark target, time-per-mark, and 100% weight rules", () => {
    const questions = [
      { id: "q1", type: "multiple-choice" as const, text: "س1", points: 40, options: ["أ", "ب"], correctIndex: 0 },
      { id: "q2", type: "true-false" as const, text: "س2", points: 20.5, correctAnswer: "صح" },
      { id: "q3", type: "essay" as const, text: "س3", points: 39.5 },
    ];

    const valid = validateSaudiNatExamPolicy({
      questions,
      targetMaxScore: 100,
      durationMinutes: 90,
      natRateLimitPerMinute: SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE,
      skillWeights: [
        { name: "الفهم", weightPercent: 40 },
        { name: "التطبيق", weightPercent: 35 },
        { name: "التحليل", weightPercent: 25 },
      ],
    });
    expect(valid.isValid).toBe(true);
    expect(valid.natCapacityLabel).toBe(SAUDI_NAT_RATE_LABEL_AR);
    expect(valid.marksMatchTarget).toBe(true);
    expect(valid.weightsValid).toBe(true);
    expect(valid.minutesPerMark).toBe(0.9);

    const invalidNatAndWeight = validateSaudiNatExamPolicy({
      questions,
      targetMaxScore: 100,
      natRateLimitPerMinute: 20, // Legacy lab-breaking rate limit!
      skillWeights: [{ name: "مهارة", weightPercent: 80 }],
    });
    expect(invalidNatAndWeight.isValid).toBe(false);
    expect(invalidNatAndWeight.natLabCapacitySufficient).toBe(false);
    expect(invalidNatAndWeight.weightsValid).toBe(false);
  });

  it("flags unanswered questions accurately via findUnansweredQuestions and catches missing answer keys", () => {
    const questions = [
      { id: "q1", type: "multiple-choice" as const, text: "س1", points: 2, options: ["أ", "ب", "ج", "د"], correctIndex: 1 },
      { id: "q2", type: "true-false" as const, text: "س2", points: 1, correctAnswer: "" }, // missing key!
      { id: "q3", type: "essay" as const, text: "س3", points: 3 },
      { id: "q4", type: "fill-blank" as const, text: "س4", points: 1, correctAnswer: "الرياض" },
    ];

    const review = findUnansweredQuestions(questions, {
      q1: { selectedIndex: 1 },
      q2: "",
      q3: "\u200B   ", // invisible/whitespace only -> unanswered!
      q4: "الرياض",
    });
    expect(review.allAnswered).toBe(false);
    expect(review.unansweredIds).toEqual(["q2", "q3"]);
    expect(review.unansweredNumbers).toEqual([2, 3]);
    expect(review.answeredCount).toBe(2);
    expect(review.warningMessageAr).toContain("سؤالان");

    const allDone = findUnansweredQuestions(questions, [
      { questionId: "q1", selectedIndex: 0 },
      { questionId: "q2", answer: "صح" },
      { questionId: "q3", answer: "إجابة مقالية مكتملة" },
      { questionId: "q4", answer: "الرياض" },
    ]);
    expect(allDone.allAnswered).toBe(true);
    expect(allDone.warningMessageAr).toBeNull();

    const keyCheck = validateExamQuestionAnswerKeys(questions);
    expect(keyCheck.valid).toBe(false);
    expect(keyCheck.issues[0]?.questionId).toBe("q2");
  });
});

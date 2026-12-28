import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import { computeTimetableFairnessScore } from "@shared/sch-timing-contracts";
import {
  CARE_CARD_RULE_CODES,
  SAUDI_HS_TRACKS_5,
  buildSample5TrackHighSchoolProblem,
  computeFloorSwitchMetrics,
  solvedSlotsToImportedSlots,
  type SolvedTimetableSlot,
} from "@shared/hs-tracks-solver-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import {
  formatDayPeriodAr,
  formatPercentAr,
  formatSolverCount,
  formatSolverNumber,
  getPreserveRatioStyle,
  isCareCardDiagnosisBlockedError,
  isSolverAdminForbiddenError,
} from "./solver-formatters";
import { SolverGeneratorTab } from "./SolverGeneratorTab";
import { SolverKempeGridTab } from "./SolverKempeGridTab";
import { SolverMidTermRepairTab } from "./SolverMidTermRepairTab";
import { SolverCareCardsTab } from "./SolverCareCardsTab";
import { SolverHistoryPdfTab } from "./SolverHistoryPdfTab";
import type { SolverRunDetailView, SolverRunSummaryView } from "./solver-ui-types";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S11_SOLVER_UI_FILES = [
  "client/src/pages/TimetableSolverPage.tsx",
  "client/src/components/solver/solver-ui-types.ts",
  "client/src/components/solver/solver-formatters.ts",
  "client/src/components/solver/SolverGeneratorTab.tsx",
  "client/src/components/solver/SolverKempeGridTab.tsx",
  "client/src/components/solver/SolverMidTermRepairTab.tsx",
  "client/src/components/solver/SolverCareCardsTab.tsx",
  "client/src/components/solver/SolverHistoryPdfTab.tsx",
] as const;

function makeSampleSolvedSlots(): SolvedTimetableSlot[] {
  return [
    {
      slotId: "s_1",
      dayOfWeek: 0,
      periodIndex: 1,
      teacherKey: "t_math_1",
      teacherName: "أ. خالد العنزي",
      classKey: "cls_general_1",
      classLabel: "ثاني ثانوي أ — العام",
      subjectName: "الرياضيات",
      roomKey: "room_home_1",
      roomLabel: "قاعة أرضي-1",
      floorNumber: 0,
      trackCode: "general",
      stageKey: "secondary",
      durationPeriods: 1,
      isLocked: false,
      isWaitingReserve: false,
      isActivitySlot: false,
    },
    {
      slotId: "s_2",
      dayOfWeek: 0,
      periodIndex: 2,
      teacherKey: "t_cs_1",
      teacherName: "أ. فهد العتيبي",
      classKey: "cls_general_1",
      classLabel: "ثاني ثانوي أ — العام",
      subjectName: "علم البيانات والذكاء الاصطناعي",
      roomKey: "room_cs_lab_1",
      roomLabel: "معمل الحاسب 1",
      floorNumber: 1,
      trackCode: "cs_engineering",
      stageKey: "secondary",
      durationPeriods: 1,
      isLocked: false,
      isWaitingReserve: false,
      isActivitySlot: false,
    },
    {
      slotId: "s_activity",
      dayOfWeek: 2,
      periodIndex: 4,
      teacherKey: "activity",
      teacherName: "رائد النشاط المدرسي",
      classKey: "cls_general_1",
      classLabel: "ثاني ثانوي أ — العام",
      subjectName: "حصة النشاط الموحدة (KS-10)",
      roomKey: "room_activity",
      roomLabel: "قاعة النشاط المدرسي",
      floorNumber: 0,
      trackCode: "general",
      stageKey: "secondary",
      durationPeriods: 1,
      isLocked: true,
      isWaitingReserve: false,
      isActivitySlot: true,
    },
  ];
}

function makeSampleRunDetail(): SolverRunDetailView {
  const slots = makeSampleSolvedSlots();
  const fairnessReport = computeTimetableFairnessScore({
    slots: solvedSlotsToImportedSlots(slots),
  });
  const floorMetrics = computeFloorSwitchMetrics(slots, 12);

  return {
    id: 42,
    titleAr: "جدول الثانوية المطورة (٥ مسارات) — ١٤٤٨هـ",
    runKind: "generate",
    activityMode: "with_activity",
    activitySlot: { dayOfWeek: 2, periodIndex: 4 },
    tracksEnabled: ["general", "cs_engineering", "health_life", "business_admin", "sharia"],
    fairnessScore100: Math.max(91, fairnessReport.totalScore),
    initialFairnessScore100: 82,
    hardConflictsCount: 0,
    preserveRatioPct: null,
    floorSwitchesCount: floorMetrics.totalFloorSwitches,
    elapsedMs: 412,
    publishedTimetableId: 7,
    createdAtIso: "2026-12-28T09:00:00.000Z",
    slotCount: slots.length,
    classCount: 10,
    teacherCount: 28,
    slots,
    fairnessReport,
    floorMetrics,
    plcSlots: [
      {
        groupId: "plc_math",
        nameAr: "مجتمع التعلم المهني للرياضيات (PLC)",
        dayOfWeek: 1,
        periodIndex: 4,
        teacherKeys: ["t_math_1", "t_math_2"],
      },
    ],
    constraintAudit: [
      {
        code: "zero_hard_conflicts",
        labelAr: "صفر تعارضات صلبة (معلم / شعبة / معمل)",
        status: "satisfied",
        detailAr: "جميع الحصص موزعة دون أي تعارض.",
      },
    ],
  };
}

describe("v8.2-S11 SOLVER-UI — Arabic Formatters, Numeral Toggle & Error Guards", () => {
  it("formats Saudi Arabic counts and percentages accurately in ١٢٣ and 123 modes", () => {
    expect(formatSolverCount(1, "slot", "arabic_indic")).toBe("حصة واحدة");
    expect(formatSolverCount(2, "track", "arabic_indic")).toBe("مساران");
    expect(formatSolverCount(5, "track", "arabic_indic")).toBe("٥ مسارات");
    expect(formatSolverCount(20, "classroom", "western")).toBe("20 شعبةً");
    expect(formatSolverNumber(100, "arabic_indic")).toBe("١٠٠");
    expect(formatPercentAr(96.5, "arabic_indic")).toBe("٩٦.٥٪");
    expect(formatDayPeriodAr(2, 4, "arabic_indic")).toBe("الثلاثاء · الحصة ٤");
  });

  it("classifies >= 95% preservation tier and detects 403 / PDPL medical leak errors", () => {
    expect(getPreserveRatioStyle(96.8).meetsTarget).toBe(true);
    expect(getPreserveRatioStyle(91.0).meetsTarget).toBe(false);
    expect(
      isSolverAdminForbiddenError({
        message: "FORBIDDEN: مدير المدرسة أو الوكيل فقط",
        data: { code: "FORBIDDEN", httpStatus: 403 },
      }),
    ).toBe(true);
    expect(
      isCareCardDiagnosisBlockedError({
        message: "CARE_CARD_MEDICAL_DIAGNOSIS_BLOCKED: يمنع ذكر تشخيص طبي وفق PDPL",
      }),
    ).toBe(true);
  });
});

describe("v8.2-S11 SOLVER-UI — SSR Rendering Across All 5 Tabs", () => {
  const sampleRun = makeSampleRunDetail();
  const sampleRunsSummary: SolverRunSummaryView[] = [
    sampleRun,
    {
      ...sampleRun,
      id: 43,
      titleAr: "ترميم منتصف الفصل — نقل معلم الرياضيات",
      runKind: "midterm_repair",
      activityMode: "without_activity",
      fairnessScore100: 93,
      preserveRatioPct: 97.4,
      floorSwitchesCount: 3,
      publishedTimetableId: null,
    },
  ];

  it("Tab 1 (SolverGeneratorTab): renders all 5 Saudi HS tracks, KS-10 activity toggle, Justice Certificate /100, floor-switch KPIs & 1-click Publish", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/support/timetable-solver" },
        createElement(SolverGeneratorTab, {
          activeRun: sampleRun,
          activeCareCardsCount: 3,
          numeralMode: "arabic_indic",
          onRunSolver: () => {},
          onPublishRun: () => {},
        }),
      ),
    );

    expect(html).toContain('data-testid="solver-generator-tab"');
    expect(html).toContain('data-testid="ks10-activity-mode-panel"');
    expect(html).toContain('data-testid="activity-mode-with_activity"');
    expect(html).toContain('data-testid="activity-mode-without_activity"');
    expect(html).toContain('data-testid="justice-certificate-score-card"');
    expect(html).toContain('data-testid="floor-switch-kpi-card"');
    expect(html).toContain('data-testid="publish-solver-run-btn"');
    expect(html).toContain("اعتماد ونشر في جدول المدرسة النشط");
    expect(SAUDI_HS_TRACKS_5).toHaveLength(5);
    for (const track of SAUDI_HS_TRACKS_5) {
      expect(html).toContain(`data-testid="track-toggle-${track.code}"`);
      expect(html).toContain(track.nameAr);
    }
  });

  it("Tab 2 (SolverKempeGridTab): renders interactive RTL Sun–Thu × P1–P7 grid and live Kempe-chain resolution trace", () => {
    const html = renderToStaticMarkup(
      createElement(SolverKempeGridTab, {
        runs: sampleRunsSummary,
        activeRun: sampleRun,
        kempePreview: {
          runId: sampleRun.id,
          sourceSlotId: "s_1",
          targetDayOfWeek: 1,
          targetPeriodIndex: 3,
          committed: false,
          output: {
            ok: true,
            chainLength: 2,
            steps: [
              {
                stepIndex: 1,
                slotId: "s_1",
                classKey: "cls_general_1",
                classLabel: "ثاني ثانوي أ — العام",
                teacherKey: "t_math_1",
                teacherName: "أ. خالد العنزي",
                subjectName: "الرياضيات",
                fromDay: 0,
                fromPeriod: 1,
                toDay: 1,
                toPeriod: 3,
                reasonAr: "نقل الحصة المطلوبة إلى الخانة الهدف",
              },
              {
                stepIndex: 2,
                slotId: "s_2",
                classKey: "cls_general_1",
                classLabel: "ثاني ثانوي أ — العام",
                teacherKey: "t_cs_1",
                teacherName: "أ. فهد العتيبي",
                subjectName: "علم البيانات والذكاء الاصطناعي",
                fromDay: 1,
                fromPeriod: 3,
                toDay: 0,
                toPeriod: 1,
                reasonAr: "إزاحة متبادلة ضمن سلسلة Kempe بلا تعارض",
              },
            ],
            updatedSlots: sampleRun.slots,
            hardConflictsCount: 0,
            beforeFairnessScore100: 91,
            afterFairnessScore100: 93,
            fairnessReport: sampleRun.fairnessReport!,
            summaryAr: "نجحت سلسلة Kempe من خطوتين مع صفر تعارضات صلبة.",
          },
        },
        numeralMode: "arabic_indic",
        onSelectRun: () => {},
        onRunKempeSwap: () => {},
      }),
    );

    expect(html).toContain('data-testid="solver-kempe-tab"');
    expect(html).toContain('data-testid="kempe-timetable-grid"');
    expect(html).toContain('data-testid="kempe-cell-0-1"');
    expect(html).toContain('data-testid="kempe-cell-4-7"');
    expect(html).toContain('data-testid="kempe-trace-panel"');
    expect(html).toContain('data-testid="kempe-steps-list"');
    expect(html).toContain("الخميس");
    expect(html).toContain("الحصة ٧");
  });

  it("Tab 3 (SolverMidTermRepairTab): renders >= 95% preservation ratio badge and changed-slots diff table", () => {
    const html = renderToStaticMarkup(
      createElement(SolverMidTermRepairTab, {
        runs: sampleRunsSummary,
        activeRun: sampleRun,
        repairResult: {
          runId: 43,
          baseRunId: 42,
          output: {
            ok: true,
            totalBaseSlots: 620,
            unchangedSlotsCount: 604,
            changedSlotsCount: 16,
            preserveRatio: 604 / 620,
            preserveRatioPct: 97.4,
            hardConflictsCount: 0,
            hardConflicts: [],
            slots: sampleRun.slots,
            changedSlots: [
              {
                slotId: "s_1",
                classKey: "cls_general_1",
                classLabel: "ثاني ثانوي أ — العام",
                subjectName: "الرياضيات",
                changeType: "reassigned_teacher",
                before: {
                  dayOfWeek: 0,
                  periodIndex: 1,
                  teacherKey: "t_math_1",
                  teacherName: "أ. خالد العنزي",
                },
                after: {
                  dayOfWeek: 0,
                  periodIndex: 1,
                  teacherKey: "t_math_new",
                  teacherName: "أ. ماجد الشهري",
                },
                reasonAr: "نقل معلم منتصف الفصل مع تثبيت موعد الحصة",
              },
            ],
            affectedTeacherKeys: ["t_math_1", "t_math_new"],
            affectedClassKeys: ["cls_general_1"],
            beforeFairnessScore100: 91,
            afterFairnessScore100: 92,
            fairnessReport: sampleRun.fairnessReport!,
            floorMetrics: sampleRun.floorMetrics!,
            summaryAr: "تم ترميم الجدول بثبات 97.4% وتغيير 16 حصة فقط.",
            elapsedMs: 148,
          },
        },
        numeralMode: "arabic_indic",
        onSelectBaseRun: () => {},
        onRunMidTermRepair: () => {},
        onPublishRun: () => {},
      }),
    );

    expect(html).toContain('data-testid="solver-midterm-tab"');
    expect(html).toContain('data-testid="midterm-repair-result-panel"');
    expect(html).toContain('data-testid="preserve-ratio-badge"');
    expect(html).toContain('data-testid="midterm-diff-table"');
    expect(html).toContain("٩٧.٤٪");
    expect(html).toContain("أ. ماجد الشهري");
  });

  it("Tab 4 (SolverCareCardsTab): renders PDPL zero-diagnosis assurance and all 6 non-medical operational rules", () => {
    const sampleProblem = buildSample5TrackHighSchoolProblem({ classesPerTrack: 1 });
    const html = renderToStaticMarkup(
      createElement(SolverCareCardsTab, {
        cards: [
          {
            id: 1,
            teacherKey: "t_1",
            teacherNameAr: "أ. عبدالله الدوسري",
            ruleCode: "ground_floor_only",
            ruleLabelAr: "قاعات الدور الأرضي فقط",
            priorityLevel: "hard",
            operationalNoteAr: "تنسيق جدولي تشغيلي معتمد دون أي تفاصيل طبية.",
            isActive: true,
            createdAtIso: "2026-12-28T08:00:00.000Z",
          },
        ],
        teacherSuggestions: sampleProblem.teachers.slice(0, 5).map((t) => ({
          key: t.key,
          nameAr: t.nameAr,
        })),
        numeralMode: "arabic_indic",
        onSaveCareCard: () => {},
        onToggleCardActive: () => {},
        onDeleteCareCard: () => {},
      }),
    );

    expect(html).toContain('data-testid="solver-care-cards-tab"');
    expect(html).toContain('data-testid="care-cards-pdpl-assurance"');
    expect(html).toContain("صفر بيانات طبية أو تشخيصات");
    expect(html).toContain("إعفاء من الحصة الأولى");
    expect(html).toContain("إعفاء من الحصة الأخيرة");
    expect(html).toContain("قاعات الدور الأرضي فقط");
    expect(html).toContain("حد أقصى 3 حصص متتالية");
    expect(CARE_CARD_RULE_CODES).toHaveLength(6);
  });

  it("Tab 5 (SolverHistoryPdfTab): renders side-by-side comparator, past runs table & A4 RTL PDF export buttons", () => {
    const html = renderToStaticMarkup(
      createElement(SolverHistoryPdfTab, {
        runs: sampleRunsSummary,
        selectedRunId: 42,
        numeralMode: "arabic_indic",
        onSelectRunForKempe: () => {},
        onPublishRun: () => {},
        onExportRunPdf: () => {},
      }),
    );

    expect(html).toContain('data-testid="solver-history-tab"');
    expect(html).toContain('data-testid="solver-runs-comparator"');
    expect(html).toContain('data-testid="solver-history-table"');
    expect(html).toContain('data-testid="export-solver-pdf-btn-42"');
    expect(html).toContain('data-testid="export-solver-pdf-btn-43"');
    expect(html).toContain("تصدير PDF");
  });
});

describe("v8.2-S11 SOLVER-ROUTES — Strictly Private Boundary, 7+3 Nav, CTA Wiring & Mobile-Safe Hygiene", () => {
  it("preserves exact 7+3 WorkspaceShell nav and enforces strictly private /support/timetable-solver", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);
    expect(resolveActiveWorkspaceNavId("/support/timetable-solver")).toBe("school-hub");
    expect(shouldHideWorkspaceShell("/support/timetable-solver")).toBe(false);
    expect(isPrivateWorkspacePath("/support/timetable-solver")).toBe(true);
  });

  it("registers /support/timetable-solver in App.tsx, manus-routes.json & SchoolTimingPage.tsx CTA", () => {
    const appSrc = readRepo("client/src/App.tsx");
    expect(appSrc).toContain('const TimetableSolverPage = lazy(() => import("./pages/TimetableSolverPage"));');
    expect(appSrc).toContain('<Route path={"/support/timetable-solver"} component={TimetableSolverPage} />');

    const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
      routes: Array<{ path: string; title?: string }>;
    };
    const entry = manifest.routes.find((r) => r.path === "/support/timetable-solver");
    expect(entry, "manus-routes.json missing /support/timetable-solver").toBeDefined();
    expect(entry?.title).toMatch(/[\u0600-\u06FF]/);

    const timingSrc = readRepo("client/src/pages/SchoolTimingPage.tsx");
    expect(timingSrc).toContain('href="/support/timetable-solver"');
    expect(timingSrc).toContain('data-testid="timing-open-solver-cta"');
    expect(timingSrc).toContain("المولد الخوارزمي للمسارات الـ");
  });

  it("enforces mobile-safe hero layout & strict SERS hygiene across all S11 Solver UI files", () => {
    const pageSrc = readRepo("client/src/pages/TimetableSolverPage.tsx");
    expect(pageSrc).toContain("pt-16");
    expect(pageSrc).toContain("lg:pt-6");
    expect(pageSrc).toContain("flex-col");
    expect(pageSrc).toContain("md:flex-row");
    expect(pageSrc).toContain("min-w-0");
    expect(pageSrc).toContain("overflow-x-hidden");
    expect(pageSrc).toContain("trpc.timetableSolver");

    for (const relPath of S11_SOLVER_UI_FILES) {
      const content = readRepo(relPath);
      expect(content, `${relPath} must not contain deprecated title`).not.toMatch(/قائد(?:ة)?\s+مدرسة/);
      expect(content, `${relPath} must not contain banned brand`).not.toMatch(/إبلاس|إي بلس/);
      expect(content, `${relPath} must not access raw localStorage`).not.toMatch(/\blocalStorage\b/);
      expect(content, `${relPath} must not access raw sessionStorage`).not.toMatch(/\bsessionStorage\b/);
      expect(content, `${relPath} must not use window.alert/confirm/prompt`).not.toMatch(
        /\bwindow\.(alert|confirm|prompt)\b/,
      );
      expect(content, `${relPath} must not contain dead href="#"`).not.toContain('href="#"');
    }
  });
});

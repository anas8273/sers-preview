import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  EXAM_FORMS_PACK_23,
  PROCTOR_KINSHIP_CONFLICT_2026_CODE,
  PROCTOR_SUBJECT_CONFLICT_CODE,
  SEATING_MEDICAL_LEAK_BLOCKED_CODE,
  YEAR_ROLLOVER_CONFIRM_PHRASE,
  YEAR_ROLLOVER_DUPLICATE_CODE,
  arrangeClassroomSeating,
} from "@shared/exam-proctor-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import {
  buildPublicExamSeatUrl,
  extractExamS12Error,
  formatExamCount,
  formatExamNumber,
  formatFloorLabelAr,
} from "./exam-proctor-formatters";
import { ExamCommitteesSeatsTab } from "./ExamCommitteesSeatsTab";
import { ExamProctorScheduleTab } from "./ExamProctorScheduleTab";
import { ExamFormsPack23Tab } from "./ExamFormsPack23Tab";
import { ExamPublicPortalTab } from "./ExamPublicPortalTab";
import { ExamKinship2026Tab } from "./ExamKinship2026Tab";
import { PublicExamSeatLookupView } from "./PublicExamSeatLookupView";
import {
  ClassroomSeatingView,
  SAMPLE_CLASSROOM_STUDENTS,
  type SeatingDraftState,
} from "./ClassroomSeatingView";
import { YearRolloverView } from "./YearRolloverView";
import type {
  ExamCommitteeView,
  ExamKinshipDeclarationView,
  ExamProctorAssignmentView,
  ExamSeatAssignmentView,
  ExamSessionView,
  YearRolloverPreviewView,
  YearRolloverRecordView,
} from "./exam-proctor-ui-types";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S12_UI_FILES = [
  "client/src/pages/ExamProctorPage.tsx",
  "client/src/pages/PublicExamSeatLookupPage.tsx",
  "client/src/pages/ClassroomSeatingPage.tsx",
  "client/src/pages/YearRolloverPage.tsx",
  "client/src/components/exam-proctor/exam-proctor-ui-types.ts",
  "client/src/components/exam-proctor/exam-proctor-formatters.ts",
  "client/src/components/exam-proctor/ExamCommitteesSeatsTab.tsx",
  "client/src/components/exam-proctor/ExamProctorScheduleTab.tsx",
  "client/src/components/exam-proctor/ExamFormsPack23Tab.tsx",
  "client/src/components/exam-proctor/ExamPublicPortalTab.tsx",
  "client/src/components/exam-proctor/ExamKinship2026Tab.tsx",
  "client/src/components/exam-proctor/PublicExamSeatLookupView.tsx",
  "client/src/components/exam-proctor/ClassroomSeatingView.tsx",
  "client/src/components/exam-proctor/YearRolloverView.tsx",
] as const;

const SAMPLE_SESSION: ExamSessionView = {
  id: 10,
  organizationId: 1,
  titleAr: "اختبارات نهاية الفصل الدراسي الثاني — 1448هـ",
  academicYear: "1448هـ",
  termLabelAr: "الفصل الدراسي الثاني",
  startDateIso: "2026-12-28",
  endDateIso: "2027-01-07",
  status: "active",
  publicSeatLookupToken: "exam_seat_tok_2026_abc",
  publicSeatLookupEnabled: true,
  notesAr: null,
  committeesCount: 2,
  seatsCount: 4,
  proctorsCount: 2,
  createdAtIso: "2026-12-28T08:00:00.000Z",
};

const SAMPLE_COMMITTEES: ExamCommitteeView[] = [
  {
    id: 101,
    sessionId: 10,
    committeeNumber: 1,
    nameAr: "اللجنة الأولى",
    roomLabelAr: "قاعة ١٠١",
    floorNumber: 1,
    maxSeats: 18,
    columnsCount: 3,
  },
  {
    id: 102,
    sessionId: 10,
    committeeNumber: 2,
    nameAr: "اللجنة الثانية",
    roomLabelAr: "قاعة ١٠٢",
    floorNumber: 2,
    maxSeats: 18,
    columnsCount: 3,
  },
];

const SAMPLE_SEATS: ExamSeatAssignmentView[] = [
  {
    id: 1,
    committeeId: 101,
    committeeNumber: 1,
    committeeNameAr: "اللجنة الأولى",
    studentCode: "STD-101",
    studentNameAr: "عبدالله محمد العتيبي",
    gradeCode: "G1",
    gradeLabelAr: "أول ثانوي",
    sectionLabelAr: "أ",
    seatNumber: "1001",
    rowIndex: 1,
    columnIndex: 1,
  },
  {
    id: 2,
    committeeId: 101,
    committeeNumber: 1,
    committeeNameAr: "اللجنة الأولى",
    studentCode: "STD-201",
    studentNameAr: "راشد عبدالعزيز الغامدي",
    gradeCode: "G2",
    gradeLabelAr: "ثاني ثانوي",
    sectionLabelAr: "أ",
    seatNumber: "2001",
    rowIndex: 1,
    columnIndex: 2,
  },
];

const SAMPLE_PROCTORS: ExamProctorAssignmentView[] = [
  {
    id: 501,
    sessionId: 10,
    committeeId: 101,
    committeeNumber: 1,
    committeeNameAr: "اللجنة الأولى",
    examDateIso: "2026-12-28",
    periodIndex: 1,
    subjectNameAr: "الرياضيات",
    proctorKey: "t_arab_1",
    proctorNameAr: "أ. سعد القحطاني",
    proctorSubjects: ["اللغة العربية"],
    role: "proctor",
  },
];

const SAMPLE_KINSHIPS: ExamKinshipDeclarationView[] = [
  {
    id: 701,
    organizationId: 1,
    sessionId: 10,
    proctorKey: "t_phys_1",
    proctorNameAr: "أ. فهد الشمري",
    studentCode: "STD-101",
    studentNameAr: "عبدالله محمد العتيبي",
    relationCode: "uncle_aunt",
    notesAr: "إقرار مسبق قبل الدورة",
    isActive: true,
    createdAtIso: "2026-12-28T08:00:00.000Z",
  },
];

describe("v8.2-S12 EXAM-SEATING-UI — Arabic Formatters, Numeral Toggle & Structured Error Guards", () => {
  it("formats Saudi Arabic counts, numerals, floors, and public seat URL accurately", () => {
    expect(formatExamCount(1, "committee", "arabic_indic")).toBe("لجنة واحدة");
    expect(formatExamCount(2, "committee", "arabic_indic")).toBe("لجنتان");
    expect(formatExamCount(23, "form", "arabic_indic")).toBe("٢٣ نموذجًا");
    expect(formatExamCount(23, "form", "western")).toBe("23 نموذجًا");
    expect(formatExamNumber(1001, "arabic_indic")).toBe("١٠٠١");
    expect(formatFloorLabelAr(0, "arabic_indic")).toBe("الدور الأرضي");
    expect(formatFloorLabelAr(2, "arabic_indic")).toBe("الدور الثاني");
    expect(buildPublicExamSeatUrl("tok-abc", "https://sers.edu.sa")).toBe(
      "https://sers.edu.sa/p/exam-seat/tok-abc",
    );
  });

  it("classifies 409 Subject/Kinship/Rollover conflicts, 400 PDPL medical leak, and 403 Admin Forbidden", () => {
    expect(
      extractExamS12Error({
        message: `${PROCTOR_SUBJECT_CONFLICT_CODE}: معلم المادة`,
        data: { code: "CONFLICT", httpStatus: 409 },
      }).kind,
    ).toBe("subject_conflict_409");

    expect(
      extractExamS12Error({
        message: `${PROCTOR_KINSHIP_CONFLICT_2026_CODE}: صلة قرابة 2026`,
        data: { code: "CONFLICT", httpStatus: 409 },
      }).kind,
    ).toBe("kinship_conflict_2026_409");

    expect(
      extractExamS12Error({
        message: `${YEAR_ROLLOVER_DUPLICATE_CODE}: مكرر`,
        data: { code: "CONFLICT", httpStatus: 409 },
      }).kind,
    ).toBe("rollover_duplicate_409");

    expect(
      extractExamS12Error({
        message: `${SEATING_MEDICAL_LEAK_BLOCKED_CODE}: تشخيص طبي`,
        data: { code: "BAD_REQUEST", httpStatus: 400 },
      }).kind,
    ).toBe("medical_leak_400");

    expect(
      extractExamS12Error({
        message: "FORBIDDEN",
        data: { code: "FORBIDDEN", httpStatus: 403 },
      }).kind,
    ).toBe("admin_forbidden_403");
  });
});

describe("v8.2-S12 EXAM-SEATING-UI — SSR Rendering Across All 4 Pages & 5 Exam Proctor Tabs", () => {
  it("ExamProctor Tab 1 (ExamCommitteesSeatsTab): renders session/committee creation and interleaved seat grid", () => {
    const html = renderToStaticMarkup(
      createElement(ExamCommitteesSeatsTab, {
        sessions: [SAMPLE_SESSION],
        activeSession: SAMPLE_SESSION,
        committees: SAMPLE_COMMITTEES,
        seats: SAMPLE_SEATS,
        adjacentSameGradeCount: 0,
        numeralMode: "arabic_indic",
        onSelectSession: () => {},
        onCreateSession: () => {},
        onSaveCommittee: () => {},
        onRunInterleavedAllocation: () => {},
      }),
    );

    expect(html).toContain('data-testid="exam-committees-seats-tab"');
    expect(html).toContain('data-testid="create-exam-session-btn"');
    expect(html).toContain('data-testid="save-exam-committee-btn"');
    expect(html).toContain('data-testid="run-interleaved-allocation-btn"');
    expect(html).toContain('data-testid="interleaved-allocation-summary"');
    expect(html).toContain("عبدالله محمد العتيبي");
    expect(html).toContain("١٠٠١");
  });

  it("ExamProctor Tab 2 (ExamProctorScheduleTab): renders 409 Subject/Kinship alerts, auto-assign button, and schedule table", () => {
    const html = renderToStaticMarkup(
      createElement(ExamProctorScheduleTab, {
        sessionId: 10,
        committees: SAMPLE_COMMITTEES,
        assignments: SAMPLE_PROCTORS,
        kinshipDeclarationsCount: 1,
        conflictAlert: extractExamS12Error({
          message: `${PROCTOR_KINSHIP_CONFLICT_2026_CODE}: تعارض صلة قرابة 2026`,
        }),
        autoAssignSummary: { assignedCount: 4, unfilledCount: 0, maxLoadSpread: 1 },
        numeralMode: "arabic_indic",
        onAssignProctor: () => {},
        onAutoAssignProctors: () => {},
        onDismissAlert: () => {},
      }),
    );

    expect(html).toContain('data-testid="exam-proctor-schedule-tab"');
    expect(html).toContain('data-testid="proctor-conflict-alert-kinship_conflict_2026_409"');
    expect(html).toContain('data-testid="proctor-auto-assign-summary"');
    expect(html).toContain('data-testid="auto-assign-proctors-btn"');
    expect(html).toContain("أ. سعد القحطاني");
  });

  it("ExamProctor Tab 3 (ExamFormsPack23Tab): renders all 23 official Saudi exam forms (EXM-01..EXM-23)", () => {
    const html = renderToStaticMarkup(
      createElement(ExamFormsPack23Tab, {
        sessionId: 10,
        committees: SAMPLE_COMMITTEES,
        numeralMode: "arabic_indic",
        downloadingFormCode: null,
        onDownloadFormPdf: () => {},
      }),
    );

    expect(html).toContain('data-testid="exam-forms-pack-23-tab"');
    expect(html).toContain('data-testid="exam-forms-search-input"');
    expect(EXAM_FORMS_PACK_23).toHaveLength(23);
    for (const form of EXAM_FORMS_PACK_23) {
      expect(html).toContain(`data-testid="exam-form-card-${form.code}"`);
      expect(html).toContain(`data-testid="download-exam-form-${form.code}"`);
    }
  });

  it("ExamProctor Tab 4 (ExamPublicPortalTab): renders KS-14 shareable /p/exam-seat/:token link & inline QR preview", () => {
    const html = renderToStaticMarkup(
      createElement(ExamPublicPortalTab, {
        activeSession: SAMPLE_SESSION,
        seatsCount: 24,
        committeesCount: 2,
        numeralMode: "arabic_indic",
      }),
    );

    expect(html).toContain('data-testid="exam-public-portal-tab"');
    expect(html).toContain('data-testid="public-seat-portal-url"');
    expect(html).toContain("/p/exam-seat/exam_seat_tok_2026_abc");
    expect(html).toContain('data-testid="public-seat-qr-preview"');
    expect(html).toContain("data:image/gif;base64,");
  });

  it("ExamProctor Tab 5 (ExamKinship2026Tab): renders 2026 kinship declaration table and committee-only alert", () => {
    const html = renderToStaticMarkup(
      createElement(ExamKinship2026Tab, {
        declarations: SAMPLE_KINSHIPS,
        adminForbiddenMessage: null,
        numeralMode: "arabic_indic",
        onSaveDeclaration: () => {},
        onDeleteDeclaration: () => {},
      }),
    );

    expect(html).toContain('data-testid="exam-kinship-2026-tab"');
    expect(html).toContain('data-testid="kinship-row-701"');
    expect(html).toContain("أ. فهد الشمري");
    expect(html).toContain("EXM-21");
  });

  it("PublicExamSeatLookupView (KS-14): renders zero-chrome mobile-first lookup card and matched seat details", () => {
    const html = renderToStaticMarkup(
      createElement(PublicExamSeatLookupView, {
        meta: {
          schoolNameAr: "ثانوية الدرعية النموذجية",
          sessionTitleAr: SAMPLE_SESSION.titleAr,
          academicYear: "1448هـ",
          termLabelAr: "الفصل الدراسي الثاني",
          status: "active",
          committeesCount: 4,
          totalSeats: 72,
        },
        match: {
          studentCode: "STD-101",
          studentNameAr: "عبدالله محمد العتيبي",
          seatNumber: "1001",
          gradeLabelAr: "أول ثانوي",
          sectionLabelAr: "أ",
          committeeNumber: 1,
          committeeNameAr: "اللجنة الأولى",
          roomLabelAr: "قاعة ١٠١",
          floorNumber: 1,
          rowIndex: 2,
          columnIndex: 1,
        },
        notFoundMessage: null,
        errorMessage: null,
        numeralMode: "arabic_indic",
        onNumeralModeChange: () => {},
        onLookup: () => {},
      }),
    );

    expect(html).toContain('data-testid="public-exam-seat-page"');
    expect(html).toContain('data-testid="public-seat-result-card"');
    expect(html).toContain("ثانوية الدرعية النموذجية");
    expect(html).toContain("١٠٠١");
    expect(html).toContain("اللجنة الأولى");

    const redactedHtml = renderToStaticMarkup(
      createElement(PublicExamSeatLookupView, {
        meta: {
          schoolNameAr: "ثانوية الدرعية النموذجية",
          sessionTitleAr: SAMPLE_SESSION.titleAr,
          academicYear: "1448هـ",
          termLabelAr: "الفصل الدراسي الثاني",
          status: "active",
          committeesCount: 0,
          totalSeats: 0,
        },
        match: null,
        notFoundMessage: null,
        errorMessage: null,
        numeralMode: "arabic_indic",
        onNumeralModeChange: () => {},
        onLookup: () => {},
      }),
    );
    expect(redactedHtml).not.toContain("لا توجد لجان");
    expect(redactedHtml).not.toContain("لا توجد مقاعد");
  });

  it("ClassroomSeatingView (M-04): renders rows/clusters/u_shape buttons, desk grid, front-row badge & separation pairs", () => {
    const arranged = arrangeClassroomSeating({
      layoutMode: "clusters",
      rowsCount: 3,
      colsCount: 4,
      students: SAMPLE_CLASSROOM_STUDENTS,
      separationPairs: [["s3", "s4"]],
    });
    const draft: SeatingDraftState = {
      titleAr: "مخطط مقاعد الصف الأول ثانوي",
      classNameAr: "أول ثانوي — أ",
      academicYear: "1448هـ",
      layoutMode: "clusters",
      rowsCount: 3,
      colsCount: 4,
      students: [...SAMPLE_CLASSROOM_STUDENTS],
      separationPairs: [["s3", "s4"]],
      seats: arranged.seats,
      metrics: arranged.metrics,
      notesAr: "",
    };

    const html = renderToStaticMarkup(
      createElement(ClassroomSeatingView, {
        draft,
        savedPlans: [],
        numeralMode: "arabic_indic",
        serverErrorMessage: null,
        onChangeDraft: () => {},
        onAutoArrange: () => {},
        onSavePlan: () => {},
        onLoadPlan: () => {},
        onDeletePlan: () => {},
        onExportPdf: () => {},
      }),
    );

    expect(html).toContain('data-testid="classroom-seating-view"');
    expect(html).toContain('data-testid="seating-layout-rows"');
    expect(html).toContain('data-testid="seating-layout-clusters"');
    expect(html).toContain('data-testid="seating-layout-u_shape"');
    expect(html).toContain('data-testid="classroom-desk-grid"');
    expect(html).toContain('data-testid="smart-arrange-seating-btn"');
    expect(html).toContain('data-testid="export-seating-pdf-btn"');
    expect(html).toContain("عبدالله العتيبي");
    expect(html).toContain("أمامي");
  });

  it("YearRolloverView (M-06): renders Dry-Run KPIs, 100% Non-Destructive Faris/ETEC guarantee, native <dialog> confirmation & history", () => {
    const preview: YearRolloverPreviewView = {
      organizationId: 1,
      organizationNameAr: "ثانوية الدرعية النموذجية",
      sourceAcademicYear: "1448هـ",
      targetAcademicYear: "1449هـ",
      alreadyRolledOver: false,
      existingReceiptCode: null,
      preservedArchive: {
        portfoliosCount: 48,
        workItemsCount: 312,
        evidenceAssetsCount: 640,
        standardsFrameworksCount: 4,
        auditLogsCount: 1200,
        totalProtectedRecords: 2204,
      },
      carriedOver: {
        activeTimetablesCount: 2,
        waitDutiesCount: 14,
        healthProgramsCount: 25,
        examSessionsCount: 3,
        classroomSeatingPlansCount: 9,
        activeMembersCount: 36,
        draftsResetCount: 0,
        readinessSummaryAr: "المدرسة جاهزة للترحيل الآمن للعام الجديد.",
      },
      nonDestructiveGuaranteeAr: "حفظ ١٠٠٪ دون حذف.",
    };
    const history: YearRolloverRecordView[] = [
      {
        id: 1,
        organizationId: 1,
        sourceAcademicYear: "1447هـ",
        targetAcademicYear: "1448هـ",
        status: "completed",
        resetOperationalDrafts: false,
        preservedArchive: preview.preservedArchive,
        carriedOver: preview.carriedOver,
        integrityHashSha256: "a".repeat(64),
        receiptCode: "SERS-ROLL-1447-1448",
        notesAr: null,
        executedAtIso: "2026-08-20T09:00:00.000Z",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(YearRolloverView, {
        sourceAcademicYear: "1448هـ",
        targetAcademicYear: "1449هـ",
        preview,
        history,
        errorAlert: null,
        latestReceipt: null,
        numeralMode: "arabic_indic",
        onChangeYears: () => {},
        onRefreshPreview: () => {},
        onExecuteRollover: () => {},
      }),
    );

    expect(html).toContain('data-testid="year-rollover-view"');
    expect(html).toContain('data-testid="faris-etec-archive-guarantee"');
    expect(html).toContain('data-testid="rollover-dry-run-kpis"');
    expect(html).toContain('data-testid="year-rollover-confirm-dialog"');
    expect(html).toContain("<dialog");
    // Native modal <dialog> must NOT redundantly set role="dialog" or aria-modal
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
    expect(html).toContain(YEAR_ROLLOVER_CONFIRM_PHRASE);
    expect(html).toContain("SERS-ROLL-1447-1448");
  });
});

describe("v8.2-S12 EXAM-SEATING-UI — Route Wiring, Exact 7+3 Nav, Mobile-Safe Hero & Hygiene Gates", () => {
  it("preserves exact 7+3 WorkspaceShell nav counts and marks /p/exam-seat/* PUBLIC + zero chrome", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);

    expect(isPrivateWorkspacePath("/p/exam-seat/tok-123")).toBe(false);
    expect(shouldHideWorkspaceShell("/p/exam-seat/tok-123")).toBe(true);

    expect(isPrivateWorkspacePath("/support/exam-proctor")).toBe(true);
    expect(shouldHideWorkspaceShell("/support/exam-proctor")).toBe(false);
    expect(resolveActiveWorkspaceNavId("/support/exam-proctor")).toBe("school-hub");

    expect(isPrivateWorkspacePath("/support/year-rollover")).toBe(true);
    expect(shouldHideWorkspaceShell("/support/year-rollover")).toBe(false);
    expect(resolveActiveWorkspaceNavId("/support/year-rollover")).toBe("school-hub");

    expect(isPrivateWorkspacePath("/teaching/seating")).toBe(true);
    expect(shouldHideWorkspaceShell("/teaching/seating")).toBe(false);
    expect(resolveActiveWorkspaceNavId("/teaching/seating")).toBe("official-forms");
  });

  it("wires all 4 S12 routes in App.tsx, manus-routes.json, TeacherStudioPage & SchoolTimingPage", () => {
    const appSrc = readRepo("client/src/App.tsx");
    expect(appSrc).toContain("/support/exam-proctor");
    expect(appSrc).toContain("/p/exam-seat/:token");
    expect(appSrc).toContain("/teaching/seating");
    expect(appSrc).toContain("/support/year-rollover");

    const routesJson = readRepo("client/public/manus-routes.json");
    expect(routesJson).toContain("/support/exam-proctor");
    expect(routesJson).toContain("/p/exam-seat/:token");
    expect(routesJson).toContain("/teaching/seating");
    expect(routesJson).toContain("/support/year-rollover");

    const studioSrc = readRepo("client/src/pages/TeacherStudioPage.tsx");
    expect(studioSrc).toContain("/teaching/seating");

    const timingSrc = readRepo("client/src/pages/SchoolTimingPage.tsx");
    expect(timingSrc).toContain("/support/exam-proctor");
    expect(timingSrc).toContain("/support/year-rollover");
  });

  it("enforces mobile-safe hero stacking (pt-16 lg:pt-6, flex-col md:flex-row, overflow-x-hidden) and zero forbidden copy/storage", () => {
    const mobileHeroPages = [
      "client/src/pages/ExamProctorPage.tsx",
      "client/src/pages/ClassroomSeatingPage.tsx",
      "client/src/pages/YearRolloverPage.tsx",
    ] as const;

    for (const pagePath of mobileHeroPages) {
      const src = readRepo(pagePath);
      expect(src, `${pagePath} must include pt-16 lg:pt-6`).toContain("pt-16");
      expect(src, `${pagePath} must include lg:pt-6`).toContain("lg:pt-6");
      expect(src, `${pagePath} must include flex-col and md:flex-row`).toContain("md:flex-row");
      expect(src, `${pagePath} must include overflow-x-hidden`).toContain("overflow-x-hidden");
    }

    for (const relPath of S12_UI_FILES) {
      const src = readRepo(relPath);
      expect(src, `${relPath} must not contain deprecated title قائد مدرسة`).not.toMatch(
        /قائد(?:ة)?\s+مدرسة/,
      );
      expect(src, `${relPath} must not contain forbidden brand copy`).not.toMatch(
        /إبلاس|إي\s*بلس/,
      );
      expect(src, `${relPath} must not use raw localStorage/sessionStorage`).not.toMatch(
        /\b(localStorage|sessionStorage)\./,
      );
      expect(src, `${relPath} must not use window.alert/confirm/prompt`).not.toMatch(
        /\bwindow\.(alert|confirm|prompt)\b/,
      );
      expect(src, `${relPath} must not use dead href="#"`).not.toContain('href="#"');
    }
  });

  it("enforces strongly typed tRPC DTO consumption (zero unknown-as-Record casts, exact DTO fields aligned with server routers)", () => {
    const yearRolloverSrc = readRepo("client/src/pages/YearRolloverPage.tsx");
    const seatingSrc = readRepo("client/src/pages/ClassroomSeatingPage.tsx");
    const examProctorSrc = readRepo("client/src/pages/ExamProctorPage.tsx");
    const seatingRouterSrc = readRepo("server/v8-seating-rollover-router.ts");
    const examRouterSrc = readRepo("server/v8-exam-proctor-router.ts");

    for (const [name, src] of [
      ["YearRolloverPage.tsx", yearRolloverSrc],
      ["ClassroomSeatingPage.tsx", seatingSrc],
      ["ExamProctorPage.tsx", examProctorSrc],
    ] as const) {
      expect(src, `${name} must not cast tRPC DTOs via unknown as Record`).not.toMatch(
        /as\s+unknown\s+as\s+(Array<)?Record<string,\s*unknown>/,
      );
    }

    // YearRolloverPage must read formatYearRolloverDto keys (preservedArchiveCounts, carriedOverSnapshot), NOT *Json
    expect(seatingRouterSrc).toContain("preservedArchiveCounts: row.preservedArchiveCountsJson");
    expect(seatingRouterSrc).toContain("carriedOverSnapshot: row.carriedOverSnapshotJson");
    expect(yearRolloverSrc).toContain("r.preservedArchiveCounts");
    expect(yearRolloverSrc).toContain("r.carriedOverSnapshot");
    expect(yearRolloverSrc).toContain("rec.preservedArchiveCounts");
    expect(yearRolloverSrc).toContain("rec.carriedOverSnapshot");
    expect(yearRolloverSrc).not.toContain("preservedArchiveCountsJson");
    expect(yearRolloverSrc).not.toContain("carriedOverSnapshotJson");

    // ClassroomSeatingPage must read formatSeatingPlanDto keys (students, separationPairs, seats, metrics), NOT *Json
    expect(seatingRouterSrc).toContain("students: row.studentsJson");
    expect(seatingRouterSrc).toContain("separationPairs: row.separationPairsJson");
    expect(seatingRouterSrc).toContain("seats: row.seatsJson");
    expect(seatingRouterSrc).toContain("metrics: row.metricsJson");
    expect(seatingSrc).toContain("students: p.students");
    expect(seatingSrc).toContain("separationPairs: p.separationPairs");
    expect(seatingSrc).toContain("seats: p.seats");
    expect(seatingSrc).toContain("metrics: p.metrics");
    expect(seatingSrc).not.toContain("studentsJson");
    expect(seatingSrc).not.toContain("separationPairsJson");
    expect(seatingSrc).not.toContain("seatsJson");
    expect(seatingSrc).not.toContain("metricsJson");

    // ExamProctorPage must read formatProctorAssignmentView/formatSessionView/formatKinshipDeclarationView keys directly
    expect(examRouterSrc).toContain("proctorSubjects:");
    expect(examRouterSrc).toContain("createdAtIso: row.createdAt.toISOString()");
    expect(examProctorSrc).toContain("proctorSubjects: a.proctorSubjects");
    expect(examProctorSrc).toContain("createdAtIso: s.createdAtIso");
    expect(examProctorSrc).toContain("createdAtIso: d.createdAtIso");
    expect(examProctorSrc).not.toContain("proctorSubjectsJson");
  });
});

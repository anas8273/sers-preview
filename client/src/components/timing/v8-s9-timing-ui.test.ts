import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import {
  SAUDI_CITIES_ADHAN,
  WAITING_SLOT_ALREADY_ASSIGNED_CODE,
  buildDefaultBellPeriods,
  buildWhatsAppShareUrl,
  classifyIqamaExpiry,
  computeSaudiCityPrayerTimes,
  computeTimetableFairnessScore,
  formatWaitingWhatsAppSlip,
} from "@shared/sch-timing-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import {
  S9_NEW_SMART_DOC_CODES,
  extractWaitingSlotConflictMessage,
  formatTimingCount,
  formatTimingNumber,
  isIqamaAdminForbiddenError,
  isMdbFallbackError,
} from "./timing-formatters";
import { TimingFairnessTab } from "./TimingFairnessTab";
import { TimingWaitingTab } from "./TimingWaitingTab";
import { TimingBellKioskTab } from "./TimingBellKioskTab";
import { TimingDutiesDrillTab } from "./TimingDutiesDrillTab";
import { TimingIqamaTab } from "./TimingIqamaTab";
import { TimingTermPlanVoteTab } from "./TimingTermPlanVoteTab";
import { TimingSmartDocsTab } from "./TimingSmartDocsTab";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S9_TIMING_UI_FILES = [
  "client/src/pages/SchoolTimingPage.tsx",
  "client/src/components/timing/timing-ui-types.ts",
  "client/src/components/timing/timing-formatters.ts",
  "client/src/components/timing/TimingFairnessTab.tsx",
  "client/src/components/timing/TimingWaitingTab.tsx",
  "client/src/components/timing/TimingBellKioskTab.tsx",
  "client/src/components/timing/TimingDutiesDrillTab.tsx",
  "client/src/components/timing/TimingIqamaTab.tsx",
  "client/src/components/timing/TimingTermPlanVoteTab.tsx",
  "client/src/components/timing/TimingSmartDocsTab.tsx",
] as const;

describe("v8.1-S9 TIMING-UI — Arabic Formatters, Conflict Parsers & Numeral Modes", () => {
  it("formats timing counts and numbers accurately in ١٢٣ and 123 modes", () => {
    expect(formatTimingCount(1, "period", "arabic_indic")).toBe("حصة واحدة");
    expect(formatTimingCount(2, "teacher", "arabic_indic")).toBe("معلمان");
    expect(formatTimingCount(5, "duty", "arabic_indic")).toBe("٥ مناوبات");
    expect(formatTimingCount(25, "waiting", "western")).toBe("25 حصة انتظار");
    expect(formatTimingCount(114, "document", "arabic_indic")).toBe("١١٤ وثيقةً");
    expect(formatTimingNumber(100, "arabic_indic")).toBe("١٠٠");
  });

  it("extracts 409 WAITING_SLOT_ALREADY_ASSIGNED, MDB_FALLBACK_TO_EXCEL, and 403 Iqama errors cleanly", () => {
    const conflictMsg = extractWaitingSlotConflictMessage({
      message: WAITING_SLOT_ALREADY_ASSIGNED_CODE,
      data: { code: "CONFLICT", httpStatus: 409 },
    });
    expect(conflictMsg).toContain("409");
    expect(conflictMsg).toContain(WAITING_SLOT_ALREADY_ASSIGNED_CODE);

    expect(isMdbFallbackError(new Error("MDB_FALLBACK_TO_EXCEL: ملف محمي"))).toBe(true);
    expect(
      isIqamaAdminForbiddenError({
        message: "IQAMA_ADMIN_FORBIDDEN",
        data: { code: "FORBIDDEN", httpStatus: 403 },
      }),
    ).toBe(true);
  });
});

describe("v8.1-S9 TIMING-UI — SSR Rendering Across All 7 Tabs", () => {
  it("Tab 1 (TimingFairnessTab): renders import controls, 3-stage Complex Mode (KS-09), Fairness /100 5 dimensions, and PDF export", () => {
    const report = computeTimetableFairnessScore({
      slots: [
        { dayOfWeek: 0, periodIndex: 1, teacherName: "أ. سالم العتيبي", classLabel: "1/أ", subjectName: "رياضيات" },
        { dayOfWeek: 0, periodIndex: 2, teacherName: "أ. سالم العتيبي", classLabel: "1/ب", subjectName: "رياضيات" },
        { dayOfWeek: 1, periodIndex: 1, teacherName: "أ. فهد الحربي", classLabel: "1/أ", subjectName: "علوم" },
        { dayOfWeek: 1, periodIndex: 2, teacherName: "أ. فهد الحربي", classLabel: "1/ب", subjectName: "علوم" },
      ],
    });

    const html = renderToStaticMarkup(
      createElement(TimingFairnessTab, {
        timetables: [
          {
            id: 1,
            titleAr: "الجدول المدرسي ١٤٤٨هـ",
            sourceKind: "asc_oman_xml",
            stageKey: "primary",
            complexStagesEnabled: ["primary", "intermediate", "secondary"],
            isActive: true,
            fairnessScore: report.totalScore,
            fairnessGradeAr: report.gradeLabelAr,
            teacherCount: report.teacherCount,
            classCount: 2,
            slotCount: report.totalSlots,
            createdAtIso: "2026-12-28T07:00:00.000Z",
            fairnessReport: {
              totalScore: report.totalScore,
              gradeTier: report.gradeTier,
              gradeLabelAr: report.gradeLabelAr,
              dimensions: report.dimensions,
              recommendationsAr: report.recommendationsAr,
              teacherCount: report.teacherCount,
              totalSlots: report.totalSlots,
            },
          },
        ],
        selectedTimetableId: 1,
        numeralMode: "arabic_indic",
        mdbFallbackMessage: "الملف مشفر بكلمة مرور — يمكنك تصديره إلى إكسل واستيراده فورًا.",
        onSelectTimetable: () => {},
        onImportTimetable: () => {},
        onExportFairnessPdf: () => {},
      }),
    );

    expect(html).toContain('data-testid="timing-fairness-tab"');
    expect(html).toContain('data-testid="complex-mode-selector"');
    expect(html).toContain('data-testid="fairness-certificate-card"');
    expect(html).toContain('data-testid="fairness-dimensions-grid"');
    expect(html).toContain('data-testid="export-fairness-pdf-btn"');
    expect(html).toContain('data-testid="mdb-fallback-alert"');
    expect(html).toContain("عدالة الفراغات الوسطية");
    expect(html).toContain("عدالة اليوم الذهبي للخروج المبكر");
  });

  it("Tab 2 (TimingWaitingTab): renders 3-tier escalation badges, 9:00 AM early-exit auto-cascade, 409 conflict banner, and 0 SAR WhatsApp wa.me slips", () => {
    const slip = formatWaitingWhatsAppSlip({
      schoolNameAr: "مدرسة الدرعية الابتدائية",
      dateIso: "2026-12-28",
      periodIndex: 3,
      classLabel: "4/أ",
      subjectName: "رياضيات",
      absentTeacherName: "أ. سعد القحطاني",
      assignedTeacherName: "أ. خالد الدوسري",
      waitingReasonCode: "sick_leave",
      escalationTier: "tier2_activity_admin_backup",
      includeFarisLeaveReminder: true,
    });

    const html = renderToStaticMarkup(
      createElement(TimingWaitingTab, {
        dateIso: "2026-12-28",
        assignments: [
          {
            id: 10,
            dateIso: "2026-12-28",
            periodIndex: 3,
            classLabel: "4/أ",
            subjectName: "رياضيات",
            absentTeacherName: "أ. سعد القحطاني",
            assignedTeacherName: "أ. خالد الدوسري",
            escalationTier: "tier2_activity_admin_backup",
            status: "reassigned_after_exit",
            waitingReasonCode: "sick_leave",
            waitingReasonAr: "إجازة مرضية",
            fairnessCost: 22.5,
            whatsappSlipText: slip,
            whatsappShareUrl: buildWhatsAppShareUrl(slip, "966500000001"),
          },
          {
            id: 11,
            dateIso: "2026-12-28",
            periodIndex: 4,
            classLabel: "5/ب",
            subjectName: "علوم",
            absentTeacherName: "أ. سعد القحطاني",
            assignedTeacherName: "وكيل الشؤون التعليمية",
            escalationTier: "tier3_class_merge_vp",
            status: "assigned",
            waitingReasonCode: "early_exit",
            waitingReasonAr: "استئذان خروج مبكر",
            fairnessCost: 60,
            whatsappSlipText: slip,
            whatsappShareUrl: buildWhatsAppShareUrl(slip),
          },
        ],
        absences: [],
        numeralMode: "arabic_indic",
        conflictMessage: "تعارض حجز انتظار (409 — WAITING_SLOT_ALREADY_ASSIGNED)",
        onChangeDateIso: () => {},
        onReportAbsenceAndSolve: () => {},
        onImportHuduriCsv: () => {},
        onTriggerEarlyExitCascade: () => {},
      }),
    );

    expect(html).toContain('data-testid="timing-waiting-tab"');
    expect(html).toContain('data-testid="waiting-409-conflict-alert"');
    expect(html).toContain('data-testid="early-exit-cascade-btn"');
    expect(html).toContain('data-testid="escalation-badge-tier2_activity_admin_backup"');
    expect(html).toContain('data-testid="escalation-badge-tier3_class_merge_vp"');
    expect(html).toContain('data-testid="wa-me-link-10"');
    expect(html).toContain("https://wa.me/966500000001");
    expect(html).toContain("أُعيد إسنادها بعد الاستئذان");
  });

  it("Tab 3 (TimingBellKioskTab): renders 4 bell modes, 15 Saudi cities Adhan selector, and /kiosk/:token preview link", () => {
    const adhan = computeSaudiCityPrayerTimes("riyadh", "2026-12-28");
    const html = renderToStaticMarkup(
      createElement(TimingBellKioskTab, {
        bellProfiles: [
          {
            id: 1,
            nameAr: "التوقيت الشتوي — الرياض",
            mode: "winter",
            stageKey: "primary",
            complexStagesEnabled: ["primary"],
            cityId: "riyadh",
            cityNameAr: adhan.cityNameAr,
            dhuhrTime: adhan.dhuhrTime,
            asrTime: adhan.asrTime,
            isActive: true,
            periods: buildDefaultBellPeriods("winter", "primary"),
          },
        ],
        kiosks: [
          {
            id: 5,
            displayNameAr: "شاشة غرفة المعلمين الرئيسية",
            token: "kiosk-tok-demo-99",
            isActive: true,
            tickerMessagesAr: ["أهلاً بالمعلمين"],
            complexStagesEnabled: ["primary"],
          },
        ],
        dateIso: "2026-12-28",
        numeralMode: "western",
        onSaveBellProfile: () => {},
        onActivateBellProfile: () => {},
        onCreateOrRotateKiosk: () => {},
      }),
    );

    expect(html).toContain('data-testid="timing-bell-kiosk-tab"');
    expect(html).toContain('data-testid="bell-mode-winter"');
    expect(html).toContain('data-testid="bell-mode-ramadan"');
    expect(html).toContain('data-testid="saudi-city-adhan-select"');
    expect(SAUDI_CITIES_ADHAN).toHaveLength(15);
    for (const city of SAUDI_CITIES_ADHAN) {
      expect(html).toContain(city.nameAr);
    }
    expect(html).toContain("/kiosk/kiosk-tok-demo-99");
  });

  it("Tab 4 (TimingDutiesDrillTab): renders MySQL duty rosters and live SAFE-DRILL emergency banner with SAFE-LOG linkage", () => {
    const html = renderToStaticMarkup(
      createElement(TimingDutiesDrillTab, {
        duties: [
          {
            id: 1,
            dayOfWeek: 0,
            dayLabelAr: "الأحد",
            dutyKind: "morning_arrival",
            dutyKindLabelAr: "المناوبة الصباحية (الاصطفاف)",
            staffName: "أ. محمد الدوسري",
            zoneLabelAr: "البوابة الرئيسية",
            stageKey: "primary",
          },
        ],
        drills: [
          {
            id: 2,
            drillType: "fire_evacuation",
            drillTypeLabelAr: "إخلاء حريق فرضي",
            status: "active",
            assemblyPointAr: "الساحة الشمالية (نقطة أ)",
            instructionsAr: "إخلاء هادئ ومنظم",
            startedAtIso: "2026-12-28T08:15:00.000Z",
          },
          {
            id: 1,
            drillType: "fire_evacuation",
            drillTypeLabelAr: "إخلاء حريق فرضي",
            status: "completed",
            assemblyPointAr: "الساحة الشمالية (نقطة أ)",
            instructionsAr: "إخلاء هادئ",
            startedAtIso: "2026-12-20T08:15:00.000Z",
            durationSeconds: 92,
            participantsCount: 415,
            linkedSafeLogRecordId: 304,
          },
        ],
        numeralMode: "western",
        onSaveDuty: () => {},
        onDeleteDuty: () => {},
        onTriggerSafeDrill: () => {},
        onCompleteSafeDrill: () => {},
      }),
    );

    expect(html).toContain('data-testid="timing-duties-drill-tab"');
    expect(html).toContain('data-testid="active-safe-drill-banner"');
    expect(html).toContain('data-testid="complete-safe-drill-btn"');
    expect(html).toContain("SAFE-LOG #304");
    expect(html).toContain("أ. محمد الدوسري");
  });

  it("Tab 5 (TimingIqamaTab): renders KS-09 non-Saudi Iqama dashboard with 90/60/30d & expired badges and masked last-4 digits only", () => {
    const cExpired = classifyIqamaExpiry("2026-12-01", "2026-12-28");
    const c30 = classifyIqamaExpiry("2027-01-15", "2026-12-28");
    const c60 = classifyIqamaExpiry("2027-02-15", "2026-12-28");
    const c90 = classifyIqamaExpiry("2027-03-15", "2026-12-28");

    const html = renderToStaticMarkup(
      createElement(TimingIqamaTab, {
        iqamas: [
          {
            id: 1,
            staffNameAr: "أ. طارق محمود",
            jobTitleAr: "معلم رياضيات",
            nationalityAr: "مصري",
            iqamaLast4: "4821",
            expiryDateIso: "2026-12-01",
            daysRemaining: cExpired.daysRemaining,
            alertLevel: cExpired.alertLevel,
            alertLabelAr: cExpired.labelAr,
            status: "active",
          },
          {
            id: 2,
            staffNameAr: "أ. يوسف علي",
            jobTitleAr: "معلم فيزياء",
            nationalityAr: "أردني",
            iqamaLast4: "9102",
            expiryDateIso: "2027-01-15",
            daysRemaining: c30.daysRemaining,
            alertLevel: c30.alertLevel,
            alertLabelAr: c30.labelAr,
            status: "renewal_in_progress",
          },
          {
            id: 3,
            staffNameAr: "أ. كريم حسن",
            jobTitleAr: "معلم لغة إنجليزية",
            nationalityAr: "سوداني",
            iqamaLast4: "3310",
            expiryDateIso: "2027-02-15",
            daysRemaining: c60.daysRemaining,
            alertLevel: c60.alertLevel,
            alertLabelAr: c60.labelAr,
            status: "active",
          },
          {
            id: 4,
            staffNameAr: "أ. عمر ناصر",
            jobTitleAr: "معلم حاسب",
            nationalityAr: "يمني",
            iqamaLast4: "7745",
            expiryDateIso: "2027-03-15",
            daysRemaining: c90.daysRemaining,
            alertLevel: c90.alertLevel,
            alertLabelAr: c90.labelAr,
            status: "active",
          },
        ],
        numeralMode: "arabic_indic",
        onSaveIqama: () => {},
        onUpdateIqamaStatus: () => {},
      }),
    );

    expect(html).toContain('data-testid="timing-iqama-tab"');
    expect(html).toContain('data-testid="iqama-alert-expired"');
    expect(html).toContain('data-testid="iqama-alert-urgent_30d"');
    expect(html).toContain('data-testid="iqama-alert-warn_60d"');
    expect(html).toContain('data-testid="iqama-alert-warn_90d"');
    expect(html).toContain("••••••4821");
  });

  it("Tab 6 (TimingTermPlanVoteTab): renders C-06 staff QR poll builder, /p/staff-vote/:token link, live tally, and term plan PDF export", () => {
    const html = renderToStaticMarkup(
      createElement(TimingTermPlanVoteTab, {
        polls: [
          {
            id: 9,
            titleAr: "تصويت اعتماد خطة الفصل الأول",
            descriptionAr: "اختيار يوم الأنشطة",
            category: "term_plan",
            token: "vote-tok-abc-123",
            status: "open",
            totalVotes: 20,
            closesAtIso: null,
            createdAtIso: "2026-12-28T07:00:00.000Z",
            options: [
              { id: "opt-1", labelAr: "الثلاثاء الحصة السادسة", voteCount: 14, percent: 70 },
              { id: "opt-2", labelAr: "الخميس الصباحي", voteCount: 6, percent: 30 },
            ],
          },
        ],
        numeralMode: "arabic_indic",
        onCreatePoll: () => {},
        onClosePoll: () => {},
        onExportConsolidatedTermPlanPdf: () => {},
      }),
    );

    expect(html).toContain('data-testid="timing-term-vote-tab"');
    expect(html).toContain('data-testid="export-term-plan-pdf-btn"');
    expect(html).toContain("/p/staff-vote/vote-tok-abc-123");
    expect(html).toContain("الثلاثاء الحصة السادسة");
  });

  it("Tab 7 (TimingSmartDocsTab): renders 114 live smart docs milestone panel and all 21 newly live ADM/SAF/TIM doc launch links", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/support/timing" },
        createElement(TimingSmartDocsTab, {
          numeralMode: "arabic_indic",
        }),
      ),
    );

    expect(html).toContain('data-testid="milestone-114-panel"');
    expect(html).toContain("١١٤ وثيقة ذكية حية");
    expect(S9_NEW_SMART_DOC_CODES).toHaveLength(21);
    for (const code of S9_NEW_SMART_DOC_CODES) {
      expect(html).toContain(`data-testid="launch-s9-doc-${code}"`);
      expect(html).toContain(`/forms/${code.toLowerCase()}`);
    }
  });
});

describe("v8.1-S9 S9-ROUTES — Public/Private Boundaries, 7+3 Nav Preservation, Mobile-Safe Hero & Hygiene", () => {
  it("preserves exact 7+3 WorkspaceShell nav counts and hides chrome on /kiosk/* and /p/staff-vote/*", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);
    expect(resolveActiveWorkspaceNavId("/support/timing")).toBe("school-hub");
    expect(shouldHideWorkspaceShell("/support/timing")).toBe(false);
    expect(shouldHideWorkspaceShell("/kiosk/tok-123")).toBe(true);
    expect(shouldHideWorkspaceShell("/p/staff-vote/tok-456")).toBe(true);
  });

  it("marks /kiosk/* and /p/staff-vote/* PUBLIC (false) while keeping /support/timing PRIVATE (true)", () => {
    expect(isPrivateWorkspacePath("/kiosk/tok-123")).toBe(false);
    expect(isPrivateWorkspacePath("/p/staff-vote/tok-456")).toBe(false);
    expect(isPrivateWorkspacePath("/support/timing")).toBe(true);
  });

  it("registers /support/timing, /kiosk/:token, /p/staff-vote/:token in App.tsx & manus-routes.json and links /support/timing on Home.tsx", () => {
    const appSrc = readRepo("client/src/App.tsx");
    const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
      routes: Array<{ path: string; title?: string }>;
    };

    for (const path of ["/support/timing", "/kiosk/:token", "/p/staff-vote/:token"]) {
      expect(appSrc, `App.tsx missing route ${path}`).toContain(`<Route path={"${path}"}`);
      const entry = manifest.routes.find((r) => r.path === path);
      expect(entry, `manus-routes.json missing ${path}`).toBeDefined();
      expect(entry?.title, `manus-routes.json missing Arabic title for ${path}`).toMatch(/[\u0600-\u06FF]/);
    }

    const homeSrc = readRepo("client/src/pages/Home.tsx");
    expect(homeSrc).toContain('data-testid="home-s9-timing-strip"');
    expect(homeSrc).toContain('href="/support/timing"');
    expect(homeSrc).toContain("HOME_SMART_DOCS_LIVE_COUNT");
  });

  it("replaces fake local evacDrills useState in SupportModulesPage.tsx with live trpc.schTiming wiring", () => {
    const supportSrc = readRepo("client/src/pages/Modules/SupportModulesPage.tsx");
    expect(supportSrc).not.toMatch(/const\s+\[evacDrills,\s*setEvacDrills\]\s*=\s*useState/);
    expect(supportSrc).toContain("trpc.schTiming");
    expect(supportSrc).toContain("/support/timing");
  });

  it("enforces mobile-safe hero layout & strict SERS hygiene across all S9 Timing UI files", () => {
    const pageSrc = readRepo("client/src/pages/SchoolTimingPage.tsx");
    expect(pageSrc).toContain("pt-16");
    expect(pageSrc).toContain("lg:pt-6");
    expect(pageSrc).toContain("flex-col");
    expect(pageSrc).toContain("md:flex-row");
    expect(pageSrc).toContain("min-w-0");
    expect(pageSrc).toContain("overflow-x-hidden");

    for (const relPath of S9_TIMING_UI_FILES) {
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

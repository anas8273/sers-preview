import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import {
  PE_MEDICAL_EXEMPTION_BLOCKED_CODE,
  PE_SAFE_PARTICIPATORY_ROLES,
  PE_SMART_DOC_CODES,
  buildNonDiagnosticPeExemptionGuidance,
  computeClassFitnessSummary,
  computeLeagueStandings,
} from "@shared/pe-sports-contracts";
import { containsMedicalDiagnosisLeak } from "@shared/school-health-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import {
  extractPeExemptionBlockFromError,
  extractPeScheduleConflictMessage,
  filterLeaderboardSafeFitnessMetrics,
  formatPeCount,
  formatPeNumber,
  formatPePercent,
  isPeBmiForbiddenError,
  sanitizePeNonDiagnosticText,
} from "./pe-formatters";
import { PeTournamentsTab } from "./PeTournamentsTab";
import { PeFitnessTab } from "./PeFitnessTab";
import { PeInjuriesTab } from "./PeInjuriesTab";
import { PeEquipmentTab } from "./PeEquipmentTab";
import { PeDocsStandardsTab } from "./PeDocsStandardsTab";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S8_PE_UI_FILES = [
  "client/src/pages/PeSportsPage.tsx",
  "client/src/components/pe/pe-ui-types.ts",
  "client/src/components/pe/pe-formatters.ts",
  "client/src/components/pe/PeTournamentsTab.tsx",
  "client/src/components/pe/PeFitnessTab.tsx",
  "client/src/components/pe/PeInjuriesTab.tsx",
  "client/src/components/pe/PeEquipmentTab.tsx",
  "client/src/components/pe/PeDocsStandardsTab.tsx",
] as const;

describe("v8.1-S8 PE-SPORTS-UI — Formatters, PDPL Zero-Diagnosis, 409/403 Guards", () => {
  it("formats PE Arabic counts and numerals accurately in ١٢٣ and 123 modes", () => {
    expect(formatPeCount(1, "tournament", "arabic_indic")).toBe("بطولة واحدة");
    expect(formatPeCount(2, "team", "arabic_indic")).toBe("فريقان");
    expect(formatPeCount(5, "match", "arabic_indic")).toBe("٥ مباريات");
    expect(formatPeCount(10, "document", "western")).toBe("10 وثائق");
    expect(formatPeNumber(409, "arabic_indic")).toBe("٤٠٩");
    expect(formatPePercent(18.5, "arabic_indic")).toBe("١٨.٥%");
  });

  it("blocks medical diagnosis strings in PE exemption guidance and extracts 409 PE_MEDICAL_EXEMPTION_BLOCKED safely", () => {
    const poisoned = "الطالب يعاني من الربو والسكري وحساسية الفول السوداني والصرع";
    const sanitized = sanitizePeNonDiagnosticText(poisoned);
    expect(containsMedicalDiagnosisLeak(sanitized)).toBe(false);

    const parsed = extractPeExemptionBlockFromError(
      {
        message: `${PE_MEDICAL_EXEMPTION_BLOCKED_CODE}: ${poisoned}`,
        data: { code: "CONFLICT", httpStatus: 409 },
      },
      { studentAliasId: 42, studentAliasCode: "STU-1-0042" },
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.code).toBe(PE_MEDICAL_EXEMPTION_BLOCKED_CODE);
    expect(containsMedicalDiagnosisLeak(parsed?.safeActionGuidanceAr ?? "")).toBe(false);
    expect(parsed?.suggestedSafeRoles.map((r) => r.labelAr)).toEqual(
      expect.arrayContaining(["حكم مساعد", "مسجل نتائج", "مصوّر/إعلامي البطولة"]),
    );
  });

  it("extracts court/referee 409 conflicts and identifies 403 BMI leaderboard bans cleanly", () => {
    const courtMsg = extractPeScheduleConflictMessage({
      message: "PE_COURT_DOUBLE_BOOKED",
      data: { code: "CONFLICT", httpStatus: 409 },
    });
    expect(courtMsg).toContain("409");
    expect(courtMsg).toContain("الملعب");

    const refMsg = extractPeScheduleConflictMessage({
      message: "PE_REFEREE_DOUBLE_BOOKED",
      data: { code: "CONFLICT", httpStatus: 409 },
    });
    expect(refMsg).toContain("409");
    expect(refMsg).toContain("الحكم");

    expect(
      isPeBmiForbiddenError({
        message: "PE_BMI_LEADERBOARD_FORBIDDEN",
        data: { code: "FORBIDDEN", httpStatus: 403 },
      }),
    ).toBe(true);

    const filtered = filterLeaderboardSafeFitnessMetrics([
      { id: 1, metricKey: "sprint_50m" },
      { id: 2, metricKey: "bmi_private_health" },
      { id: 3, metricKey: "weight_kg" },
      { id: 4, metricKey: "beep_test" },
    ]);
    expect(filtered.map((x) => x.metricKey)).toEqual(["sprint_50m", "beep_test"]);
  });
});

describe("v8.1-S8 PE-SPORTS-UI — SSR Rendering Across All 5 Tabs", () => {
  it("Tab 1 (PeTournamentsTab): renders 409 PE_MEDICAL_EXEMPTION_BLOCKED card with 1-click Safe Participatory Role buttons and ZERO medical diagnosis leak", () => {
    const standings = computeLeagueStandings(
      [
        { id: 1, teamNameAr: "صقور السادس أ", gradeSection: "السادس - أ", status: "active", fairPlayDeductions: 0 },
        { id: 2, teamNameAr: "نسور السادس ب", gradeSection: "السادس - ب", status: "active", fairPlayDeductions: 1 },
      ],
      [
        { id: 10, homeTeamId: 1, awayTeamId: 2, status: "completed", homeScore: 2, awayScore: 2 },
      ],
    );

    const poisonedPayload = {
      ...buildNonDiagnosticPeExemptionGuidance({
        studentAliasId: 77,
        studentAliasCode: "STU-1-0077",
        peExemptionLevel: "full_exemption",
      }),
      // Inject poisoned diagnosis into payload to prove UI defense-in-depth strips it!
      safeActionGuidanceAr: "يعاني من ربو حاد وسكري نوع أول وصرع",
    };

    const html = renderToStaticMarkup(
      createElement(PeTournamentsTab, {
        tournaments: [
          {
            id: 1,
            titleAr: "دوري المدرسة ١٤٤٨هـ",
            sportType: "football",
            format: "round_robin",
            status: "in_progress",
            academicYearLabel: "1448هـ",
            startDateIso: "2026-12-28",
            teamsCount: 2,
            matchesCount: 1,
            safeRoleMembersCount: 1,
          },
        ],
        selectedTournamentId: 1,
        teams: [
          {
            id: 1,
            tournamentId: 1,
            teamNameAr: "صقور السادس أ",
            gradeSection: "السادس - أ",
            groupLabel: "أ",
            status: "active",
            fairPlayDeductions: 0,
            rosterCount: 7,
            safeRoleCount: 1,
          },
        ],
        roster: [
          {
            id: 100,
            tournamentId: 1,
            teamId: 1,
            studentAliasId: 77,
            studentAliasCode: "STU-1-0077",
            gradeSectionAr: "السادس - أ",
            participationMode: "safe_role",
            safeRoleId: "assistant_referee",
            safeRoleAr: "حكم مساعد",
            jerseyNumber: null,
            createdAtIso: "2026-12-28T07:00:00.000Z",
          },
        ],
        matches: [
          {
            id: 10,
            tournamentId: 1,
            homeTeamId: 1,
            awayTeamId: 2,
            homeTeamNameAr: "صقور السادس أ",
            awayTeamNameAr: "نسور السادس ب",
            courtLabel: "الملعب الرئيسي أ",
            scheduledDate: "2026-12-28",
            scheduledPeriodSlot: "P3",
            refereeUserId: 5,
            refereeNameAr: null,
            status: "scheduled",
            homeScore: null,
            awayScore: null,
            postponementReason: null,
          },
        ],
        standings,
        studentAliases: [
          { id: 77, studentAliasCode: "STU-1-0077", grade: "السادس", section: "أ", hasPeExemption: true },
        ],
        numeralMode: "arabic_indic",
        exemptionConflict: {
          tournamentId: 1,
          teamId: 1,
          studentAliasId: 77,
          payload: poisonedPayload,
        },
        scheduleConflictMessage: "تعارض حجز ملعب (409): الملعب محجوز بالفعل في نفس الحصة.",
        onSelectTournament: () => {},
        onCreateTournament: () => {},
        onCreateTeam: () => {},
        onRegisterRosterMember: () => {},
        onAssignSafeRoleFromConflict: () => {},
        onDismissExemptionConflict: () => {},
        onScheduleMatch: () => {},
        onDismissScheduleConflict: () => {},
        onRecordMatchResult: () => {},
        onPostponeWeather: () => {},
      }),
    );

    expect(html).toContain('data-testid="pe-exemption-409-card"');
    expect(html).toContain("PE_MEDICAL_EXEMPTION_BLOCKED");
    for (const role of PE_SAFE_PARTICIPATORY_ROLES) {
      expect(html).toContain(`data-testid="assign-safe-role-${role.id}"`);
      expect(html).toContain(role.labelAr);
    }
    expect(html).toContain('data-testid="pe-match-schedule-conflict"');
    expect(html).toContain('data-testid="pe-weather-postpone-section"');
    expect(html).toContain('data-testid="pe-standings-table"');
    // Strict PDPL zero-diagnosis check across entire Tournament tab HTML!
    expect(containsMedicalDiagnosisLeak(html)).toBe(false);
  });

  it("Tab 2 (PeFitnessTab): renders 403 Zero Body-Shaming shield, excluded_medical_exemption badge, and strips BMI rows from class table", () => {
    const summary = computeClassFitnessSummary("sprint_50m", [
      { studentAliasId: 1, preValue: 9.5, postValue: 8.6, exclusionReason: "none", privacyClass: "general_fitness" },
      { studentAliasId: 2, preValue: null, postValue: null, exclusionReason: "excluded_medical_exemption", privacyClass: "general_fitness" },
    ]);

    const html = renderToStaticMarkup(
      createElement(PeFitnessTab, {
        selectedGradeSection: "السادس - أ",
        selectedMetricKey: "sprint_50m",
        classFitness: {
          gradeSectionAr: "السادس - أ",
          summary,
          records: [
            {
              id: 1,
              studentAliasId: 1,
              studentAliasCode: "STU-1-0001",
              gradeSectionAr: "السادس - أ",
              metricKey: "sprint_50m",
              preValue: 9.5,
              postValue: 8.6,
              exclusionReason: "none",
              privacyClass: "general_fitness",
              measuredAtIso: "2026-12-28T07:00:00.000Z",
            },
            {
              id: 2,
              studentAliasId: 2,
              studentAliasCode: "STU-1-0002",
              gradeSectionAr: "السادس - أ",
              metricKey: "sprint_50m",
              preValue: null,
              postValue: null,
              exclusionReason: "excluded_medical_exemption",
              privacyClass: "general_fitness",
              measuredAtIso: "2026-12-28T07:00:00.000Z",
            },
            {
              // Deliberately injected BMI record — MUST be filtered out from class ranking table!
              id: 3,
              studentAliasId: 3,
              studentAliasCode: "STU-BMI-LEAK-999",
              gradeSectionAr: "السادس - أ",
              metricKey: "bmi_private_health",
              preValue: 27.5,
              postValue: 26.8,
              exclusionReason: "none",
              privacyClass: "strict_health_private_only",
              measuredAtIso: "2026-12-28T07:00:00.000Z",
            },
          ],
        },
        studentAliases: [{ id: 1, studentAliasCode: "STU-1-0001", grade: "السادس", section: "أ" }],
        numeralMode: "arabic_indic",
        bmiForbiddenError: null,
        onChangeGradeSection: () => {},
        onChangeMetricKey: () => {},
        onRecordMeasurement: () => {},
      }),
    );

    expect(html).toContain('data-testid="pe-bmi-403-shield"');
    expect(html).toContain("403 FORBIDDEN");
    expect(html).toContain('data-testid="excluded-medical-exemption-badge"');
    // BMI student row MUST NEVER appear in class rankings table!
    expect(html).not.toContain("STU-BMI-LEAK-999");
    expect(html).not.toContain('value="bmi_private_health"');
  });

  it("Tab 3 (PeInjuriesTab): renders live confirmation of automatic health_clinic_visits + SAFE-LOG linkage", () => {
    const sampleInjury = {
      id: 12,
      studentAliasId: 5,
      studentAliasCode: "STU-1-0005",
      gradeSectionAr: "الخامس - ب",
      injuryType: "sprain_strain" as const,
      severity: "moderate" as const,
      courtLocationAr: "الملعب العشبي الرئيسي",
      courtHazardFlag: true,
      firstAidSummaryAr: "تبريد فوري ومرافقة الطالب إلى العيادة المدرسية",
      linkedClinicVisitId: 401,
      linkedSafeLogRecordId: 909,
      principalNotified: true,
      healthCounselorNotified: true,
      occurredAtIso: "2026-12-28T08:00:00.000Z",
    };

    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/support/pe-sports" },
        createElement(PeInjuriesTab, {
          injuries: [sampleInjury],
          lastReportedInjury: sampleInjury,
          studentAliases: [{ id: 5, studentAliasCode: "STU-1-0005", grade: "الخامس", section: "ب" }],
          numeralMode: "western",
          onReportInjury: () => {},
        }),
      ),
    );

    expect(html).toContain('data-testid="pe-injury-linkage-confirmation"');
    expect(html).toContain('data-testid="linked-clinic-visit-badge"');
    expect(html).toContain('data-testid="linked-safe-log-badge"');
    expect(html).toContain("401");
    expect(html).toContain("909");
  });

  it("Tab 4 (PeEquipmentTab): renders PE-INV custody table and damage/loss status controls", () => {
    const html = renderToStaticMarkup(
      createElement(PeEquipmentTab, {
        items: [
          {
            id: 1,
            itemCode: "PE-GEAR-01",
            itemNameAr: "كرة قدم مدرسية مقاس 5 معتمدة",
            category: "balls",
            quantityTotal: 12,
            quantityAvailable: 4,
            minStockThreshold: 6,
            conditionStatus: "damaged",
            storageLocationAr: "مستودع التربية البدنية",
            custodianNameAr: "أ. فهد العتيبي",
            lastAuditNoteAr: "تلف كرتين أثناء الدوري",
            updatedAtIso: "2026-12-28T08:00:00.000Z",
          },
        ],
        numeralMode: "arabic_indic",
        onAddEquipmentItem: () => {},
        onUpdateEquipmentStatus: () => {},
      }),
    );

    expect(html).toContain('data-testid="pe-equipment-table"');
    expect(html).toContain("PE-GEAR-01");
    expect(html).toContain("رصيد منخفض");
    expect(html).toContain("تلف كرتين أثناء الدوري");
  });

  it("Tab 5 (PeDocsStandardsTab): renders direct links to all 10 live SERS-SUP-* docs and PE standards table", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/support/pe-sports" },
        createElement(PeDocsStandardsTab, {
          standardsReadiness: [],
          numeralMode: "arabic_indic",
        }),
      ),
    );

    expect(html).toContain('data-testid="sers-sup-smart-docs-grid"');
    expect(html).toContain('data-testid="pe-standards-table"');
    for (const code of PE_SMART_DOC_CODES) {
      expect(html).toContain(`data-testid="launch-pe-doc-${code}"`);
      expect(html).toContain(`/forms/${code.toLowerCase()}`);
    }
  });
});

describe("v8.1-S8 S8-ROUTES — Public/Private Boundaries, 7+3 Nav Preservation & Discovery Links", () => {
  it("preserves exact 7+3 WorkspaceShell nav counts and maps /support/pe-sports, /teaching/toolkit, /tools, and /p/portfolio/* cleanly", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);
    expect(resolveActiveWorkspaceNavId("/support/pe-sports")).toBe("school-hub");
    expect(resolveActiveWorkspaceNavId("/teaching/toolkit")).toBe("official-forms");
    expect(resolveActiveWorkspaceNavId("/tools")).toBe("official-forms");
    expect(shouldHideWorkspaceShell("/p/portfolio/tok-abc-123")).toBe(true);
    expect(shouldHideWorkspaceShell("/tools")).toBe(false);
    expect(shouldHideWorkspaceShell("/support/pe-sports")).toBe(false);
  });

  it("marks /tools and /p/portfolio/* PUBLIC (zero login) while keeping /support/pe-sports and /teaching/toolkit private", () => {
    expect(isPrivateWorkspacePath("/tools")).toBe(false);
    expect(isPrivateWorkspacePath("/p/portfolio/share-token-xyz")).toBe(false);
    expect(isPrivateWorkspacePath("/teaching/toolkit")).toBe(true);
    expect(isPrivateWorkspacePath("/support/pe-sports")).toBe(true);
  });

  it("exposes clean S8 discovery links on Home.tsx and TeacherStudioPage.tsx", () => {
    const homeSrc = readRepo("client/src/pages/Home.tsx");
    expect(homeSrc).toContain('data-testid="home-s8-discovery-strip"');
    expect(homeSrc).toContain('href="/tools"');
    expect(homeSrc).toContain('href="/teaching/toolkit"');
    expect(homeSrc).toContain('href="/support/pe-sports"');
    expect(homeSrc).toContain("7 أدوات مجانية للمعلمين");

    const studioSrc = readRepo("client/src/pages/TeacherStudioPage.tsx");
    expect(studioSrc).toContain('data-testid="studio-s8-discovery"');
    expect(studioSrc).toContain('href="/tools"');
    expect(studioSrc).toContain('href="/teaching/toolkit"');
    expect(studioSrc).toContain('href="/support/pe-sports"');
    expect(studioSrc).toContain("7 أدوات مجانية للمعلمين");
  });

  it("registers all 4 S8 routes in App.tsx & manus-routes.json and enforces mobile-safe hero & hygiene across all PE UI files", () => {
    const appSrc = readRepo("client/src/App.tsx");
    const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
      routes: Array<{ path: string; title?: string }>;
    };

    for (const path of [
      "/support/pe-sports",
      "/teaching/toolkit",
      "/tools",
      "/p/portfolio/:token",
    ]) {
      expect(appSrc, `App.tsx missing route ${path}`).toContain(`<Route path={"${path}"}`);
      const entry = manifest.routes.find((r) => r.path === path);
      expect(entry, `manus-routes.json missing ${path}`).toBeDefined();
      expect(entry?.title, `manus-routes.json missing Arabic title for ${path}`).toMatch(/[\u0600-\u06FF]/);
    }

    const pePageSrc = readRepo("client/src/pages/PeSportsPage.tsx");
    expect(pePageSrc).toContain("pt-16");
    expect(pePageSrc).toContain("lg:pt-6");
    expect(pePageSrc).toContain("flex-col");
    expect(pePageSrc).toContain("md:flex-row");
    expect(pePageSrc).toContain("min-w-0");
    expect(pePageSrc).toContain("overflow-x-hidden");

    for (const relPath of S8_PE_UI_FILES) {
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

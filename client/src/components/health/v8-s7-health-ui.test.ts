import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_HEALTH_CONDITIONS,
  CANTEEN_MN107_CHECKLIST,
  HEALTH_14_STANDARD_LINKS,
  HEALTH_COMMITTEE_MINUTE_TEMPLATES,
  JOINT_PLAN_1448H_PROGRAMS,
  containsMedicalDiagnosisLeak,
} from "@shared/school-health-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import {
  buildPublicHealthQrUrl,
  classifyBatchExpiry,
  computePhcSlaCountdown,
  formatHealthCount,
  formatHealthNumber,
  formatHealthPercent,
} from "./health-formatters";
import { HealthOverviewTab } from "./HealthOverviewTab";
import { HealthIntakeBadgesTab } from "./HealthIntakeBadgesTab";
import { HealthClinicReferralsTab } from "./HealthClinicReferralsTab";
import { HealthCanteenTab } from "./HealthCanteenTab";
import { HealthInventoryTab } from "./HealthInventoryTab";
import { HealthJointPlanTab } from "./HealthJointPlanTab";
import { HealthDocsStandardsTab } from "./HealthDocsStandardsTab";
import { PublicHealthQrFormContent } from "./PublicHealthQrFormContent";
import type {
  CanteenInspectionView,
  ClinicVisitView,
  ClinicalCaseView,
  CommitteeMinuteView,
  HealthInventoryItemView,
  HealthOverviewView,
  HealthQrCampaignView,
  PhcReferralView,
  SafetyBadgeView,
} from "./health-ui-types";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S7_UI_FILES = [
  "client/src/pages/SchoolHealthPage.tsx",
  "client/src/pages/PublicHealthQrPage.tsx",
  "client/src/components/health/health-formatters.ts",
  "client/src/components/health/health-ui-types.ts",
  "client/src/components/health/HealthOverviewTab.tsx",
  "client/src/components/health/HealthIntakeBadgesTab.tsx",
  "client/src/components/health/HealthClinicReferralsTab.tsx",
  "client/src/components/health/HealthCanteenTab.tsx",
  "client/src/components/health/HealthInventoryTab.tsx",
  "client/src/components/health/HealthJointPlanTab.tsx",
  "client/src/components/health/HealthDocsStandardsTab.tsx",
  "client/src/components/health/PublicHealthQrFormContent.tsx",
] as const;

describe("v8.1-S7 HEALTH-UI — Route Wiring, Public QR Access, 7+3 Nav & Mock Elimination", () => {
  const appSource = readRepo("client/src/App.tsx");
  const specialistSource = readRepo("client/src/pages/Modules/SpecialistModulesPage.tsx");
  const healthPageSource = readRepo("client/src/pages/SchoolHealthPage.tsx");
  const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
    routes: Array<{ path: string; title?: string }>;
  };

  it("registers /support/health, /p/health-intake/:token, and /p/vaccination/:token in App.tsx and manus-routes.json", () => {
    for (const path of [
      "/support/health",
      "/p/health-intake/:token",
      "/p/vaccination/:token",
    ]) {
      expect(appSource).toContain(`<Route path={"${path}"}`);
      const entry = manifest.routes.find((r) => r.path === path);
      expect(entry, `manifest missing ${path}`).toBeDefined();
      expect(entry?.title, `manifest missing Arabic title for ${path}`).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it("marks /p/health-intake/* and /p/vaccination/* public (zero login) while keeping /support/health private", () => {
    expect(isPrivateWorkspacePath("/p/health-intake/abc123token")).toBe(false);
    expect(isPrivateWorkspacePath("/p/vaccination/xyz987token")).toBe(false);
    expect(isPrivateWorkspacePath("/support/health")).toBe(true);
  });

  it("highlights school-hub for /support/health without altering the 7+3 nav count and hides WorkspaceShell on parent QR forms", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);
    expect(resolveActiveWorkspaceNavId("/support/health")).toBe("school-hub");
    expect(shouldHideWorkspaceShell("/p/health-intake/tok-123")).toBe(true);
    expect(shouldHideWorkspaceShell("/p/vaccination/tok-456")).toBe(true);
    expect(shouldHideWorkspaceShell("/support/health")).toBe(false);
  });

  it("eliminates fake HC-1/HC-2 useState mock health tab in SpecialistModulesPage and wires live trpc.schoolHealth.overview + /support/health CTA", () => {
    expect(specialistSource).not.toContain('id: "HC-1"');
    expect(specialistSource).not.toContain('id: "HC-2"');
    expect(specialistSource).not.toContain("setHcRecords");
    expect(specialistSource).toContain("trpc.schoolHealth.overview.useQuery");
    expect(specialistSource).toContain('href="/support/health"');
  });

  it("enforces mobile-safe hero layout (pt-16 lg:pt-6, flex-col md:flex-row, min-w-0, overflow-x-hidden) and brand/terminology/storage hygiene", () => {
    expect(healthPageSource).toContain("pt-16");
    expect(healthPageSource).toContain("lg:pt-6");
    expect(healthPageSource).toContain("flex-col");
    expect(healthPageSource).toContain("md:flex-row");
    expect(healthPageSource).toContain("min-w-0");
    expect(healthPageSource).toContain("overflow-x-hidden");

    for (const relPath of S7_UI_FILES) {
      const content = readRepo(relPath);
      expect(content, `${relPath} must not contain deprecated title`).not.toMatch(/قائد(?:ة)?\s+مدرسة/);
      expect(content, `${relPath} must not contain banned brand`).not.toMatch(/إبلاس|إي بلس/);
      expect(content, `${relPath} must not access raw localStorage`).not.toMatch(/\blocalStorage\b/);
      expect(content, `${relPath} must not use window.alert/confirm/prompt`).not.toMatch(
        /\bwindow\.(alert|confirm|prompt)\b/,
      );
      expect(content, `${relPath} must not contain dead href="#"`).not.toContain('href="#"');
    }
  });
});

describe("v8.1-S7 HEALTH-UI — Arabic Formatters, Numeral Mode, SLA & Expiry Helpers", () => {
  it("formats counts accurately in Arabic-Indic (١٢٣) and Western (123) modes", () => {
    expect(formatHealthCount(1, "visit", "arabic_indic")).toBe("زيارة واحدة");
    expect(formatHealthCount(2, "visit", "arabic_indic")).toBe("زيارتان");
    expect(formatHealthCount(5, "visit", "arabic_indic")).toBe("٥ زيارات");
    expect(formatHealthCount(15, "program", "western")).toBe("15 برنامجًا");
    expect(formatHealthNumber(107, "arabic_indic")).toBe("١٠٧");
    expect(formatHealthPercent(94, "arabic_indic")).toBe("٩٤%");
  });

  it("computes PHC 3-day SLA countdown badges accurately", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const overdue = computePhcSlaCountdown("2026-12-25T12:00:00Z", "awaiting_phc_reply", "western", now);
    expect(overdue.isOverdue).toBe(true);
    expect(overdue.tone).toBe("rose");

    const upcoming = computePhcSlaCountdown("2026-12-30T12:00:00Z", "issued", "western", now);
    expect(upcoming.isOverdue).toBe(false);
    expect(upcoming.tone).toBe("emerald");

    const closed = computePhcSlaCountdown("2026-12-20T12:00:00Z", "closed", "western", now);
    expect(closed.isOverdue).toBe(false);
    expect(closed.tone).toBe("emerald");
  });

  it("classifies HLT-INV batch expiry and builds public QR URLs accurately", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    expect(classifyBatchExpiry("2026-12-01", now).status).toBe("expired");
    expect(classifyBatchExpiry("2027-01-10", now).status).toBe("expiring_soon");
    expect(classifyBatchExpiry("2027-08-01", now).status).toBe("valid");

    expect(buildPublicHealthQrUrl("intake_16_conditions", "tok123", "https://sers.edu.sa")).toBe(
      "https://sers.edu.sa/p/health-intake/tok123",
    );
    expect(buildPublicHealthQrUrl("vaccination_consent", "vac456", "https://sers.edu.sa")).toBe(
      "https://sers.edu.sa/p/vaccination/vac456",
    );
  });
});

describe("v8.1-S7 HEALTH-UI — SSR Rendering & Strict PDPL Zero-Diagnosis Enforcement", () => {
  it("Tab 1 (HealthOverviewTab): renders KPIs, pattern alerts, expiring HLT-INV & overdue PHC banners with ZERO diagnosis leak even on poisoned alert text", () => {
    const overview: HealthOverviewView = {
      organizationName: "مدرسة الدرعية الابتدائية",
      totalStudentAliases: 120,
      activeSafetyBadgesCount: 14,
      peExemptionBadgesCount: 3,
      clinicVisitsLast7Days: 9,
      clinicVisitsTotal: 42,
      activePatternAlertsCount: 2,
      overduePhcReferralsCount: 1,
      openPhcReferralsCount: 2,
      latestCanteenScorePercent: 92,
      canteenEscalatedCount: 0,
      expiringInventoryCount: 2,
      expiredInventoryCount: 1,
      jointPlanCompletedCount: 15,
      jointPlanTotalCount: 25,
      vaccinationConsentsCount: 84,
      committeeMinutesApprovedCount: 3,
      standardsReadyCount: 11,
      standardsTotalCount: 14,
      patternAlerts: [
        {
          id: "al-1",
          alertType: "PATTERN_ALERT_MEDICAL",
          severity: "critical",
          // Deliberately poisoned with clinical diagnosis terms to prove UI sanitizer blocks leaks!
          titleAr: "تنبيه سكري وربو وفول سوداني",
          messageAr: "طالب يعاني من الصرع وهبوط السكر",
          gradeSectionAr: "الخامس — أ",
          createdAtIso: "2026-12-28T07:00:00.000Z",
        },
      ],
      anonymousCanteenNotices: [
        "تنبيه سلامة غذائية عام: الالتزام بضوابط البطاقة الغذائية ومنع المكسرات.",
      ],
    };

    const html = renderToStaticMarkup(
      createElement(HealthOverviewTab, {
        overview,
        numeralMode: "arabic_indic",
        onNavigateTab: () => {},
        onExportElevenSecondReport: () => {},
      }),
    );

    expect(html).toContain('data-testid="health-overview-tab"');
    expect(html).toContain('data-testid="expiring-hlt-inv-banner"');
    expect(html).toContain('data-testid="overdue-phc-banner"');
    expect(html).toContain('data-testid="overview-export-ks07-btn"');
    // Strict PDPL zero-diagnosis check across entire rendered Overview HTML!
    expect(containsMedicalDiagnosisLeak(html)).toBe(false);
  });

  it("Tab 2 (HealthIntakeBadgesTab): renders QR campaigns, strictly zero-diagnosis safety badges, and audited clinical vault warning", () => {
    const campaigns: HealthQrCampaignView[] = [
      {
        id: 1,
        title: "حملة الحصر الصحي 1448هـ",
        campaignType: "intake_16_conditions",
        publicToken: "token_abc_123456",
        isActive: true,
        expiresAt: "2027-02-01T00:00:00.000Z",
        createdAt: "2026-12-28T00:00:00.000Z",
      },
    ];
    const poisonedBadges: SafetyBadgeView[] = [
      {
        id: 10,
        studentAliasId: 55,
        studentAliasCode: "STU-1-0055",
        grade: "الرابع الابتدائي",
        section: "أ",
        sourceModuleCode: "SCH-HEALTH",
        badgeCategory: "emergency_action_card",
        // Deliberately poisoned — must be replaced by non-diagnostic allowlist guidance!
        safeActionGuidanceAr: "لديه ربو وحساسية فول سوداني وسكري نوع أول",
        peExemptionLevel: "modified",
        isActive: true,
      },
    ];
    const clinicalCases: ClinicalCaseView[] = [
      {
        id: 20,
        studentAliasId: 55,
        studentAliasCode: "STU-1-0055",
        grade: "الرابع الابتدائي",
        section: "أ",
        conditionCodes: ["HC-04"],
        severity: "critical",
        triageStatus: "verified_active",
        emergencyProtocolText: "حفظ القلم الطارئ في العيادة واستدعاء 997 عند الحاجة",
        medicationName: "قلم طارئ محفوظ بالعيادة",
        hasMedicationAtSchool: true,
        requestsPeExemption: true,
        createdAt: "2026-12-28T00:00:00.000Z",
      },
    ];

    const htmlNonClinical = renderToStaticMarkup(
      createElement(HealthIntakeBadgesTab, {
        campaigns,
        safetyBadges: poisonedBadges,
        clinicalCases,
        canAccessClinicalVault: false,
        revealedIdentities: {},
        numeralMode: "arabic_indic",
        onCreateCampaign: () => {},
        onDownloadQrPosterPdf: () => {},
        onCopyLink: () => {},
        onRevealIdentity: () => {},
      }),
    );

    expect(htmlNonClinical).toContain('data-testid="non-diagnostic-safety-badges-section"');
    expect(htmlNonClinical).toContain("STU-1-0055");
    expect(htmlNonClinical).toContain("/p/health-intake/token_abc_123456");
    // Non-clinical teacher/PE view MUST contain ZERO medical diagnosis strings!
    expect(containsMedicalDiagnosisLeak(htmlNonClinical)).toBe(false);

    const htmlAuthorized = renderToStaticMarkup(
      createElement(HealthIntakeBadgesTab, {
        campaigns,
        safetyBadges: poisonedBadges,
        clinicalCases,
        canAccessClinicalVault: true,
        revealedIdentities: {},
        numeralMode: "arabic_indic",
        onCreateCampaign: () => {},
        onDownloadQrPosterPdf: () => {},
        onCopyLink: () => {},
        onRevealIdentity: () => {},
      }),
    );
    expect(htmlAuthorized).toContain('data-testid="reveal-vault-btn-55"');
    expect(htmlAuthorized).toContain("سجل التدقيق الأمني");
  });

  it("Tab 3 (HealthClinicReferralsTab): renders medicationConsentVerified toggle and PHC 3-day SLA badges", () => {
    const visits: ClinicVisitView[] = [
      {
        id: 1,
        studentAliasId: 55,
        studentAliasCode: "STU-1-0055",
        sourceModule: "PE-SPORTS",
        complaintCategory: "fainting_dizziness",
        severity: "moderate",
        firstAidAction: "إراحة الطالب وقياس العلامات الحيوية وإبلاغ ولي الأمر",
        medicationDispensed: null,
        medicationConsentVerified: true,
        disposition: "phc_referral",
        guardianNotified: true,
        triggeredAlerts: [
          {
            alertType: "PATTERN_ALERT_MEDICAL",
            severity: "critical",
            messageAr: "تكرار مراجعة العيادة خلال 7 أيام",
            count: 2,
            windowHours: 168,
            createdAtIso: "2026-12-28T07:00:00.000Z",
          },
        ],
        visitedAt: "2026-12-28T07:00:00.000Z",
      },
    ];
    const referrals: PhcReferralView[] = [
      {
        id: 7,
        referralCode: "PHC-1-AB12CD34",
        studentAliasId: 55,
        studentAliasCode: "STU-1-0055",
        clinicVisitId: 1,
        phcCenterName: "مركز صحي الدرعية",
        reasonSummary: "تكرار دوار وإرهاق خلال الأسبوع",
        issuedAt: "2026-12-20T07:00:00.000Z",
        dueFollowUpAt: "2026-12-23T07:00:00.000Z",
        status: "overdue_followup",
        isOverdue: true,
        phcReplySummary: null,
        resultedInPeExemption: false,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(HealthClinicReferralsTab, {
        studentAliases: [
          { id: 55, studentAliasCode: "STU-1-0055", grade: "الرابع الابتدائي", section: "أ" },
        ],
        visits,
        referrals,
        numeralMode: "arabic_indic",
        onLogClinicVisit: () => {},
        onCreatePhcReferral: () => {},
        onUpdatePhcReferralStatus: () => {},
      }),
    );

    expect(html).toContain('data-testid="medication-consent-toggle"');
    expect(html).toContain('data-testid="phc-sla-badge-7"');
    expect(html).toContain("PHC-1-AB12CD34");
  });

  it("Tab 4 (HealthCanteenTab): renders all 32 MoE م ن 107 items, live score, and SAFE-LOG escalation badge", () => {
    const inspections: CanteenInspectionView[] = [
      {
        id: 3,
        inspectionDate: "2026-12-28",
        operatorName: "مؤسسة التغذية المدرسية",
        scorePercent: 74,
        criticalFailuresCount: 1,
        consecutiveFailCount: 2,
        escalationStatus: "escalated_to_principal",
        linkedSafeLogRecordId: 88,
        operatorAcknowledged: true,
        checklistItems: [],
        createdAt: "2026-12-28T07:00:00.000Z",
      },
    ];

    const html = renderToStaticMarkup(
      createElement(HealthCanteenTab, {
        inspections,
        numeralMode: "western",
        onSubmitInspection: () => {},
        onDownloadCanteenPdf: () => {},
      }),
    );

    expect(html).toContain('data-testid="canteen-live-score"');
    expect(html).toContain("SAFE-LOG #88");
    for (const item of CANTEEN_MN107_CHECKLIST) {
      expect(html).toContain(item.code);
    }
  });

  it("Tab 5 (HealthInventoryTab): renders visual lock on expired batches and 409 CONFLICT error banner", () => {
    const items: HealthInventoryItemView[] = [
      {
        id: 9,
        itemNameAr: "محلول مطهر طبي",
        skuCode: "HLT-ANT-01",
        unitLabelAr: "عبوة",
        totalQty: 4,
        minStockThreshold: 5,
        locationLabel: "العيادة",
        nearestExpiryDate: "2025-01-01",
        batches: [{ batchNo: "EXP-01", qty: 4, expiryDate: "2025-01-01" }],
        hasExpiredBatch: true,
        hasExpiringSoonBatch: false,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(HealthInventoryTab, {
        items,
        numeralMode: "western",
        expiryConflictError: "ITEM_EXPIRED_QUARANTINED: يُمنع صرف دفعة منتهية الصلاحية (409)",
        onAddItem: () => {},
        onRestockItem: () => {},
        onDispenseItem: () => {},
        onDisposeExpiredBatch: () => {},
      }),
    );

    expect(html).toContain('data-testid="hlt-inv-409-conflict-banner"');
    expect(html).toContain('data-testid="expired-lock-badge-9"');
    expect(html).toContain('data-testid="locked-batch-9-EXP-01"');
    expect(html).toContain('data-testid="dispose-expired-batch-9-EXP-01"');
    expect(html).toContain("إتلاف دفعة منتهية");
  });

  it("Tab 6 (HealthJointPlanTab): renders all 25 named 1448H programs, 5 Committee Minutes, Vaccination QR, and KS-07 11s PDF button", () => {
    const minutes: CommitteeMinuteView[] = [
      {
        id: 1,
        minuteCode: "HCM-01",
        titleAr: HEALTH_COMMITTEE_MINUTE_TEMPLATES[0]!.titleAr,
        meetingDate: "2026-12-28",
        status: "approved",
        attendees: [{ name: "الموجه الصحي", roleAr: "مقرر اللجنة", attended: true }],
        agendaItems: ["اعتماد الخطة"],
        decisions: ["إطلاق حملة QR"],
      },
    ];

    const html = renderToStaticMarkup(
      createElement(HealthJointPlanTab, {
        programs: [],
        vaccinationCampaigns: [],
        vaccinationConsents: [],
        committeeMinutes: minutes,
        numeralMode: "arabic_indic",
        onExportElevenSecondReport: () => {},
        onSeedJointPlan25: () => {},
        onUpdateProgram: () => {},
        onCreateVaccinationCampaign: () => {},
        onDownloadQrPosterPdf: () => {},
        onCopyLink: () => {},
        onSaveCommitteeMinute: () => {},
      }),
    );

    expect(html).toContain('data-testid="ks07-eleven-second-report-btn"');
    expect(html).toContain("تقرير الصحة الشامل");
    for (const prog of JOINT_PLAN_1448H_PROGRAMS) {
      expect(html).toContain(prog.programCode);
    }
    for (const tpl of HEALTH_COMMITTEE_MINUTE_TEMPLATES) {
      expect(html).toContain(tpl.code);
    }
  });

  it("Tab 7 (HealthDocsStandardsTab): renders direct launch links to all 14 live SERS-HLT-* smart docs and all 14 ETEC standards", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/support/health" },
        createElement(HealthDocsStandardsTab, {
          standardsReadiness: [],
          numeralMode: "western",
        }),
      ),
    );

    expect(html).toContain('data-testid="sers-hlt-smart-docs-grid"');
    expect(html).toContain('data-testid="health-14-standards-table"');
    for (let i = 1; i <= 14; i += 1) {
      const num = String(i).padStart(2, "0");
      expect(html).toContain(`/forms/sers-hlt-${num}`);
    }
    for (const std of HEALTH_14_STANDARD_LINKS) {
      expect(html).toContain(std.standardCode);
    }
  });

  it("PublicHealthQrFormContent: renders mobile-first 16-condition intake AND vaccination consent with PDPL AES-256-GCM assurance and zero login", () => {
    const intakeHtml = renderToStaticMarkup(
      createElement(PublicHealthQrFormContent, {
        campaign: {
          campaignId: 1,
          title: "استمارة حصر الـ 16 حالة صحية — 1448هـ",
          campaignType: "intake_16_conditions",
          organizationName: "مدرسة الدرعية النموذجية",
          isActive: true,
        },
        numeralMode: "arabic_indic",
      }),
    );

    expect(intakeHtml).toContain('data-testid="public-qr-pdpl-assurance"');
    expect(intakeHtml).toContain("AES-256-GCM");
    expect(intakeHtml).toContain("دون تسجيل دخول");
    for (const cond of CANONICAL_HEALTH_CONDITIONS) {
      expect(intakeHtml).toContain(cond.id);
    }

    const vaccHtml = renderToStaticMarkup(
      createElement(PublicHealthQrFormContent, {
        campaign: {
          campaignId: 2,
          title: "موافقة ولي الأمر على التطعيمات المدرسية",
          campaignType: "vaccination_consent",
          organizationName: "مدرسة الدرعية النموذجية",
          isActive: true,
        },
        numeralMode: "arabic_indic",
      }),
    );

    expect(vaccHtml).toContain('data-testid="vaccination-decisions-list"');
    expect(vaccHtml).toContain("موافق على التطعيم");
    expect(vaccHtml).toContain("AES-256-GCM");
  });
});

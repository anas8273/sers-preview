import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router as WouterRouter } from "wouter";
import {
  ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE,
  ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
  COMPENSATION_EXCEEDS_DEDUCTION_CODE,
  GIFTED_WINNER_NOT_ELIGIBLE_CODE,
  KG_OBSERVATION_REVISION_CONFLICT_CODE,
  PARTNERSHIP_FORMS_13,
  RADIO_REVISION_CONFLICT_CODE,
  SELS_DOMAINS_7,
  SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE,
  SPED_IEP_GOAL_BANK,
  VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
  aggregateAnonymizedBehavioralPhenomenaMap,
  computeBehavior100Plus100Score,
  computeKgSelsProgress,
  computeStudentVolunteerProgress40h,
  evaluateActivityCeiling10Pct,
  evaluateEarlyWarningRiskKS13,
} from "@shared/specialist-deepening-contracts";
import {
  SMART_DOCUMENTS_CATALOG_BATCH1,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
} from "@shared/smart-documents-catalog";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import {
  S13_FINAL_22_SMART_DOC_CODES,
  extractSpecialistS13Error,
  formatMinutesToHHMM,
  formatS13Count,
  formatS13Number,
  parseHHMMToMinutes,
  resolveActivityCeiling409Alternatives,
} from "./specialists-v2-formatters";
import { BehCaseEarlyWarningTab } from "./BehCaseEarlyWarningTab";
import { SpedIepGoalBankTab } from "./SpedIepGoalBankTab";
import { KgSelsObservationTab } from "./KgSelsObservationTab";
import { GiftedCareWorkflowTab } from "./GiftedCareWorkflowTab";
import { SmartDocs136MilestoneTab } from "./SmartDocs136MilestoneTab";
import { ActClubCeilingTab } from "./ActClubCeilingTab";
import { Volunteer40hTab } from "./Volunteer40hTab";
import { SchoolRadioBuilderTab } from "./SchoolRadioBuilderTab";
import { CulturalAmbassador13FormsTab } from "./CulturalAmbassador13FormsTab";
import type {
  ActClubSessionView,
  BehCaseRecordView,
  EarlyWarningStudentSummaryView,
  GiftedNominationCareView,
  KgChildObservationView,
  PartnershipRecordView,
  RadioEpisodeView,
  SpedIepHandoverView,
  SpedIepPlanView,
  VolunteerLogView,
} from "./specialists-v2-ui-types";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S13_UI_FILES = [
  "client/src/pages/SpecialistsDeepPage.tsx",
  "client/src/pages/ActivityCulturePage.tsx",
  "client/src/components/specialists-v2/specialists-v2-ui-types.ts",
  "client/src/components/specialists-v2/specialists-v2-formatters.ts",
  "client/src/components/specialists-v2/BehCaseEarlyWarningTab.tsx",
  "client/src/components/specialists-v2/SpedIepGoalBankTab.tsx",
  "client/src/components/specialists-v2/KgSelsObservationTab.tsx",
  "client/src/components/specialists-v2/GiftedCareWorkflowTab.tsx",
  "client/src/components/specialists-v2/SmartDocs136MilestoneTab.tsx",
  "client/src/components/specialists-v2/ActClubCeilingTab.tsx",
  "client/src/components/specialists-v2/Volunteer40hTab.tsx",
  "client/src/components/specialists-v2/SchoolRadioBuilderTab.tsx",
  "client/src/components/specialists-v2/CulturalAmbassador13FormsTab.tsx",
] as const;

const SAMPLE_BEH_CASES: BehCaseRecordView[] = [
  {
    id: 11,
    organizationId: 1,
    studentAliasId: "STD-SECRET-901",
    gradeCode: "G10",
    gradeLabelAr: "الأول الثانوي",
    academicTerm: "1448-T2",
    track: "behavior",
    caseKind: "behavior_violation",
    violationDegree: 3,
    phenomenonCategory: "bullying_peer_conflict",
    absenceClassification: null,
    incidentDateIso: "2026-12-28",
    weekdayIndex: 1,
    periodSlot: 3,
    deductedPoints: 3,
    compensatedPoints: 1,
    excellenceBonusPoints: 0,
    status: "open",
    summaryAr: "جلسة توجيه سلوكي وتواصل مع ولي الأمر.",
    compensationLog: [],
    createdAtIso: "2026-12-28T08:00:00.000Z",
  },
  {
    id: 12,
    organizationId: 1,
    studentAliasId: "STD-SECRET-902",
    gradeCode: "G10",
    gradeLabelAr: "الأول الثانوي",
    academicTerm: "1448-T2",
    track: "attendance",
    caseKind: "absence_unclassified",
    violationDegree: null,
    phenomenonCategory: "unexcused_absence",
    absenceClassification: "unclassified",
    incidentDateIso: "2026-12-28",
    weekdayIndex: 1,
    periodSlot: 1,
    deductedPoints: 0,
    compensatedPoints: 0,
    excellenceBonusPoints: 0,
    status: "awaiting_absence_classification",
    summaryAr: "غياب بانتظار تصنيف العذر وفق 1447هـ.",
    compensationLog: [],
    createdAtIso: "2026-12-28T08:15:00.000Z",
  },
];

const SAMPLE_SPED_PLANS: SpedIepPlanView[] = [
  {
    id: 21,
    organizationId: 1,
    studentAliasId: "STD-SPED-204",
    gradeLabelAr: "الرابع الابتدائي",
    academicYear: "1448هـ",
    supportCategory: "learning_disabilities",
    guardianConsentStatus: "signed_active",
    status: "active",
    assignedTeacherUserId: 7,
    assignedTeacherNameAr: "أ. سالم الدوسري",
    overallMasteryPercent: 60,
    goals: [
      {
        goalCode: "IEP-LD-01",
        domainAr: "القراءة الفونولوجية",
        smartGoalAr: SPED_IEP_GOAL_BANK[0].smartGoalAr,
        masteryCriterionPct: 80,
        currentProgressPct: 60,
        status: "in_progress",
      },
    ],
    accommodationsAr: ["خط مكبّر 16pt مع تشكيل واضح"],
    notesAr: "متابعة غرفة المصادر.",
    updatedAtIso: "2026-12-28T09:00:00.000Z",
  },
];

const SAMPLE_SPED_HANDOVERS: SpedIepHandoverView[] = [
  {
    id: 31,
    planId: 21,
    studentAliasId: "STD-SPED-204",
    fromTeacherUserId: 7,
    fromTeacherNameAr: "أ. سالم الدوسري",
    toTeacherUserId: 9,
    toTeacherNameAr: "أ. خالد المطيري",
    handoverSummaryAr: "تسليم كامل سجل الأهداف والتكييفات الصفية.",
    continuityChecklist: ["تسليم القياس القبلي"],
    status: "completed",
    handedOverAtIso: "2026-12-28T09:30:00.000Z",
  },
];

const SAMPLE_KG_OBS: KgChildObservationView[] = [
  {
    id: 41,
    organizationId: 1,
    childAliasId: "KG-CHILD-301",
    kgLevel: "kg3_prep",
    academicTerm: "1448-T2",
    observationDateIso: "2026-12-28",
    revision: 2,
    indicators: SELS_DOMAINS_7.map((d, idx) => ({
      domainId: d.id,
      indicatorCode: d.indicators[0].code,
      indicatorTitleAr: d.indicators[0].titleAr,
      state: idx === 6 ? "no_opportunity" : "observed",
    })),
    progress: computeKgSelsProgress(
      SELS_DOMAINS_7.map((d, idx) => ({
        domainId: d.id,
        indicatorCode: d.indicators[0].code,
        indicatorTitleAr: d.indicators[0].titleAr,
        state: idx === 6 ? "no_opportunity" : "observed",
      })),
    ),
    teacherSummaryAr: "تقدم ممتاز في الأركان والتفاعل الاجتماعي.",
    updatedAtIso: "2026-12-28T10:00:00.000Z",
  },
];

const SAMPLE_GIFTED: GiftedNominationCareView[] = [
  {
    id: 51,
    organizationId: 1,
    studentAliasId: "GIFT-STD-401",
    gradeLabelAr: "الثاني الثانوي",
    opportunityKey: "ibdaa-olympiad",
    opportunityTitleAr: "الأولمبياد الوطني للإبداع العلمي (إبداع)",
    status: "withdrawn_no_show",
    awardLevel: null,
    carePlan: {
      talentDomainAr: "الابتكار التقني",
      mentorNameAr: "أ. ماجد العتيبي",
      enrichmentProgramAr: "معمل إبداع المدرسي",
      milestonesAr: ["خطة البحث"],
      updatedAtIso: "2026-12-28T10:00:00.000Z",
    },
    updatedAtIso: "2026-12-28T10:00:00.000Z",
  },
];

const SAMPLE_CLUB_SESSIONS: ActClubSessionView[] = [
  {
    id: 61,
    organizationId: 1,
    gradeCode: "G10",
    gradeLabelAr: "الأول الثانوي",
    academicTerm: "1448-T2",
    clubNameAr: "نادي الابتكار العلمي",
    clubDomain: "scientific",
    activityTitleAr: "معرض الروبوت المدرسي",
    sessionDateIso: "2026-12-28",
    scheduledSlot: "class_period",
    periodsConsumed: 40,
    termQuotaPeriods: 420,
    participantsCount: 30,
    notesAr: null,
    createdAtIso: "2026-12-28T08:00:00.000Z",
  },
];

const SAMPLE_VOLUNTEER_LOGS: VolunteerLogView[] = [
  {
    id: 71,
    organizationId: 1,
    studentAliasId: "VOL-STD-501",
    studentGradeLabelAr: "الثالث الثانوي",
    academicYear: "1448هـ",
    opportunityTitleAr: "تنظيم معرض الكتاب المدرسي",
    category: "school_service",
    activityDateIso: "2026-12-28",
    dayType: "holiday",
    startMinutes: 480,
    endMinutes: 960,
    hoursDecimal: 8,
    verificationStatus: "verified",
    externalPlatformRef: "NVG-1448-01",
    notesAr: null,
    createdAtIso: "2026-12-28T08:00:00.000Z",
  },
];

const SAMPLE_RADIO_EPISODES: RadioEpisodeView[] = [
  {
    id: 81,
    organizationId: 1,
    titleAr: "إذاعة الصباح — الانضباط المدرسي",
    episodeDateIso: "2026-12-29",
    themeTopicAr: "الانضباط والمسؤولية",
    linkedModuleCode: "ACT-CLUB",
    gradeScopeAr: "جميع الصفوف",
    supervisorNameAr: "أ. بندر الحربي",
    segments: [
      {
        id: "seg-1",
        kind: "quran",
        titleAr: "القرآن الكريم",
        presenterNameAr: "الطالب عبدالرحمن السبيعي",
        scriptAr: "خير ما نستهل به إذاعتنا الصباحية آيات عطرة من الذكر الحكيم.",
        durationMinutes: 2,
      },
    ],
    readinessScore: 100,
    status: "ready",
    revision: 2,
    updatedAtIso: "2026-12-28T08:00:00.000Z",
  },
];

const SAMPLE_PARTNERSHIP_RECORDS: PartnershipRecordView[] = [
  {
    id: 91,
    organizationId: 1,
    formCode: "PRT-02",
    programTrack: "hayyak",
    titleAr: "خطة فريق سفير الثقافة «حيّاك / نهتم بك»",
    academicYear: "1448هـ",
    eventDateIso: "2026-12-28",
    partnerNameAr: "مجلس الشراكة الأسرية",
    ambassadorNameAr: "أ. نورة الدوسري",
    beneficiariesCount: 85,
    summaryAr: "تفعيل مبادرات استقبال المنسوبين وتحسين بيئة العمل.",
    formFields: { ambassadorName: "أ. نورة الدوسري" },
    status: "published",
    createdAtIso: "2026-12-28T08:00:00.000Z",
  },
];

describe("v8.2-S13 SPECIALIST-HUB-UI — Arabic Formatters, Numeral Toggle & All 8 Guard Error Classifiers", () => {
  it("formats Saudi Arabic counts, numerals, and HH:MM intervals accurately", () => {
    expect(formatS13Count(1, "document", "arabic_indic")).toBe("وثيقة واحدة");
    expect(formatS13Count(2, "document", "arabic_indic")).toBe("وثيقتان");
    expect(formatS13Count(136, "document", "arabic_indic")).toBe("١٣٦ وثيقةً");
    expect(formatS13Count(136, "document", "western")).toBe("136 وثيقةً");
    expect(formatS13Count(13, "form", "arabic_indic")).toBe("١٣ نموذجًا");
    expect(formatS13Number(40, "arabic_indic")).toBe("٤٠");
    expect(formatMinutesToHHMM(540, "western")).toBe("09:00");
    expect(parseHHMMToMinutes("14:30")).toBe(870);
  });

  it("classifies all 8 S13 409/403 domain guard codes deterministically", () => {
    expect(
      extractSpecialistS13Error({ message: `${COMPENSATION_EXCEEDS_DEDUCTION_CODE}: حد الخصم` }).kind,
    ).toBe("compensation_exceeds_409");
    expect(
      extractSpecialistS13Error({
        message: `${ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE}: غير مصنف`,
      }).kind,
    ).toBe("absence_unclassified_409");
    expect(
      extractSpecialistS13Error({
        message: `${KG_OBSERVATION_REVISION_CONFLICT_CODE}: تعارض إصدار`,
      }).kind,
    ).toBe("kg_revision_conflict_409");
    expect(
      extractSpecialistS13Error({
        message: `${GIFTED_WINNER_NOT_ELIGIBLE_CODE}: منسحب`,
      }).kind,
    ).toBe("gifted_winner_ineligible_409");
    expect(
      extractSpecialistS13Error({
        message: `${SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE}: عضو غير نشط`,
      }).kind,
    ).toBe("sped_handover_inactive_409");
    expect(
      extractSpecialistS13Error({
        message: `${ACTIVITY_CEILING_10PCT_EXCEEDED_CODE}: سقف 10%`,
      }).kind,
    ).toBe("activity_ceiling_10pct_409");
    expect(
      extractSpecialistS13Error({
        message: `${VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE}: تداخل أو حد يومي`,
      }).kind,
    ).toBe("volunteer_cap_or_overlap_409");
    expect(
      extractSpecialistS13Error({
        message: `${RADIO_REVISION_CONFLICT_CODE}: تعارض إذاعة`,
      }).kind,
    ).toBe("radio_revision_conflict_409");
  });

  it("always returns 2 canonical Arabic alternatives on 409 ACT-CLUB ceiling even when client summary is null or stale", () => {
    const nullSummaryAlts = resolveActivityCeiling409Alternatives({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: null,
      requestedPeriods: 2,
    });
    expect(nullSummaryAlts).toHaveLength(2);
    expect(nullSummaryAlts[0].optionCode).toBe("move_outside_class_hours");
    expect(nullSummaryAlts[1].optionCode).toBe("shift_to_next_term");

    const staleSummaryAlts = resolveActivityCeiling409Alternatives({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: 0,
      requestedPeriods: 1,
    });
    expect(staleSummaryAlts).toHaveLength(2);
    expect(staleSummaryAlts[1].descriptionAr).toContain("0 حصة");

    const freshSummaryAlts = resolveActivityCeiling409Alternatives({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: 40,
      requestedPeriods: 5,
    });
    expect(freshSummaryAlts).toHaveLength(2);
    expect(freshSummaryAlts[1].descriptionAr).toContain("2 حصة");
  });
});

describe("v8.2-S13 SPECIALIST-HUB-UI — SSR Rendering Across All 9 Tabs + 136/136 Milestone", () => {
  it("Specialists Tab 1 (BehCaseEarlyWarningTab): renders 100+100 ledger, 409 guard banner, KS-13 Early Warning & PDPL-anonymized Phenomena Map", () => {
    const score = computeBehavior100Plus100Score(SAMPLE_BEH_CASES);
    const ew = evaluateEarlyWarningRiskKS13({
      behaviorNet: score.behaviorNet,
      attendanceNet: score.attendanceNet,
      unexcusedAbsencesCount: 0,
      highSeverityCount: 1,
      totalOpenCasesCount: 2,
      unclassifiedAbsencesCount: 1,
    });
    const earlyWarnings: EarlyWarningStudentSummaryView[] = [
      {
        studentAliasId: "STD-SECRET-901",
        gradeCode: "G10",
        gradeLabelAr: "الأول الثانوي",
        score,
        riskScore100: ew.riskScore100,
        riskLevel: ew.riskLevel,
        riskLabelAr: ew.riskLabelAr,
        triggersAr: ew.triggersAr,
        recommendedInterventionsAr: ew.recommendedInterventionsAr,
      },
    ];
    const phenomenaMap = aggregateAnonymizedBehavioralPhenomenaMap(SAMPLE_BEH_CASES);
    expect(JSON.stringify(phenomenaMap)).not.toContain("STD-SECRET-901");

    const html = renderToStaticMarkup(
      createElement(BehCaseEarlyWarningTab, {
        cases: SAMPLE_BEH_CASES,
        earlyWarnings,
        phenomenaMap,
        errorAlert: extractSpecialistS13Error({
          message: `${COMPENSATION_EXCEEDS_DEDUCTION_CODE}: تجاوز الخصم`,
        }),
        numeralMode: "arabic_indic",
        onCreateCase: () => {},
        onRecordCompensation: () => {},
        onClassifyAbsence: () => {},
        onDismissAlert: () => {},
      }),
    );

    expect(html).toContain('data-testid="beh-case-early-warning-tab"');
    expect(html).toContain('data-testid="beh-case-409-alert"');
    expect(html).toContain('data-testid="early-warning-ks13-list"');
    expect(html).toContain('data-testid="anonymized-phenomena-map"');
    expect(html).toContain('data-testid="classify-excused-12"');
  });

  it("Specialists Tab 2 (SpedIepGoalBankTab): renders 36-goal Arabic SMART bank, progress tracker & native <dialog> handover (no redundant role/aria-modal)", () => {
    const html = renderToStaticMarkup(
      createElement(SpedIepGoalBankTab, {
        plans: SAMPLE_SPED_PLANS,
        handovers: SAMPLE_SPED_HANDOVERS,
        activeTeachers: [{ userId: 9, nameAr: "أ. خالد المطيري", roleAr: "teacher" }],
        errorAlert: null,
        numeralMode: "arabic_indic",
        onCreatePlan: () => {},
        onUpdateGoalProgress: () => {},
        onHandoverPlan: () => {},
        onDismissAlert: () => {},
      }),
    );

    expect(html).toContain('data-testid="sped-iep-goal-bank-tab"');
    expect(html).toContain('data-testid="sped-smart-goal-bank"');
    expect(html).toContain("IEP-LD-01");
    expect(html).toContain('data-testid="sped-iep-handover-dialog"');
    expect(html).toContain("<dialog");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
    expect(html).toContain("أ. خالد المطيري");
  });

  it("Specialists Tab 3 (KgSelsObservationTab): renders all 7 SELS developmental domains & optimistic revision 409 recovery banner", () => {
    const html = renderToStaticMarkup(
      createElement(KgSelsObservationTab, {
        observations: SAMPLE_KG_OBS,
        conflictAlert: extractSpecialistS13Error({
          message: `${KG_OBSERVATION_REVISION_CONFLICT_CODE}: تعارض مراجعة`,
        }),
        numeralMode: "arabic_indic",
        onCreateObservation: () => {},
        onUpdateObservation: () => {},
        onReloadFromServer: () => {},
        onDismissConflict: () => {},
      }),
    );

    expect(html).toContain('data-testid="kg-sels-observation-tab"');
    expect(html).toContain('data-testid="kg-revision-conflict-409-banner"');
    expect(html).toContain('data-testid="conflict-recovery-alert"');
    for (const domain of SELS_DOMAINS_7) {
      expect(html).toContain(`data-testid="sels-domain-${domain.code}"`);
    }
  });

  it("Specialists Tab 4 (GiftedCareWorkflowTab): renders withdrawn_no_show workflow, care plan & 409 absent-winner guard alert", () => {
    const html = renderToStaticMarkup(
      createElement(GiftedCareWorkflowTab, {
        records: SAMPLE_GIFTED,
        errorAlert: extractSpecialistS13Error({
          message: `${GIFTED_WINNER_NOT_ELIGIBLE_CODE}: منسحب`,
        }),
        numeralMode: "arabic_indic",
        onCreateCarePlan: () => {},
        onTransitionStatus: () => {},
        onDismissAlert: () => {},
      }),
    );

    expect(html).toContain('data-testid="gifted-care-workflow-tab"');
    expect(html).toContain('data-testid="gifted-409-alert"');
    expect(html).toContain('data-testid="gifted-mark-withdrawn-51"');
    expect(html).toContain('data-testid="gifted-award-winner-51"');
  });

  it("Specialists Tab 5 (SmartDocs136MilestoneTab): proves 136/136 (100%) live smart docs milestone + launch links to all 22 final ACT/CNS/KG/SPG docs", () => {
    expect(SMART_DOCUMENTS_CATALOG_BATCH1).toHaveLength(136);
    expect(SMART_DOCUMENTS_ROADMAP_COUNTS).toEqual({
      batch1Live: 136,
      batch2V81: 0,
      batch3V82: 0,
      totalTarget: 136,
    });
    expect(S13_FINAL_22_SMART_DOC_CODES).toHaveLength(22);

    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/support/specialists-v2" },
        createElement(SmartDocs136MilestoneTab, { numeralMode: "western" }),
      ),
    );

    expect(html).toContain('data-testid="milestone-136-panel"');
    expect(html).toContain("136 / 136 وثيقة ذكية حية (100%)");
    for (const code of S13_FINAL_22_SMART_DOC_CODES) {
      expect(html).toContain(`data-testid="launch-s13-doc-${code}"`);
      expect(html).toContain(`/forms/${code.toLowerCase()}`);
    }
  });

  it("Activity Tab 1 (ActClubCeilingTab): renders 10% quota meter & 409 ceiling conflict alert with 2 practical alternatives", () => {
    const evalExceeded = evaluateActivityCeiling10Pct({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: 40,
      requestedPeriods: 5,
      scheduledSlot: "class_period",
    });
    expect(evalExceeded.exceeded).toBe(true);
    expect(evalExceeded.alternatives).toHaveLength(2);

    const html = renderToStaticMarkup(
      createElement(ActClubCeilingTab, {
        sessions: SAMPLE_CLUB_SESSIONS,
        ceilingSummary: {
          gradeCode: "G10",
          academicTerm: "1448-T2",
          termQuotaPeriods: 420,
          ceilingPercent: 10,
          maxAllowedPeriods: 42,
          consumedPeriods: 40,
          remainingPeriods: 2,
          utilizationPercent: 95.2,
          exceeded: false,
        },
        ceilingConflict: {
          messageAr: evalExceeded.messageAr ?? ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
          alternatives: evalExceeded.alternatives,
        },
        numeralMode: "arabic_indic",
        onLogSession: () => {},
        onDismissConflict: () => {},
      }),
    );

    expect(html).toContain('data-testid="act-club-quota-meter"');
    expect(html).toContain('data-testid="act-club-ceiling-409-alert"');
    expect(html).toContain('data-testid="act-club-alternatives"');
    expect(html).toContain(evalExceeded.alternatives[0].titleAr);
    expect(html).toContain(evalExceeded.alternatives[1].titleAr);
  });

  it("Activity Tab 2 (Volunteer40hTab): renders 40-hour graduation progress, completed badge & 409 cap/overlap banner", () => {
    const progress40 = computeStudentVolunteerProgress40h([
      { hoursDecimal: 40, verificationStatus: "verified" },
    ]);
    const html = renderToStaticMarkup(
      createElement(Volunteer40hTab, {
        studentAliasFilter: "VOL-STD-501",
        logs: SAMPLE_VOLUNTEER_LOGS,
        progress: progress40,
        errorAlert: extractSpecialistS13Error({
          message: `${VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE}: تجاوز 6 ساعات`,
        }),
        numeralMode: "arabic_indic",
        onChangeStudentFilter: () => {},
        onLogVolunteerHours: () => {},
        onDismissAlert: () => {},
      }),
    );

    expect(html).toContain('data-testid="volunteer-40h-progress-card"');
    expect(html).toContain('data-testid="volunteer-40h-completed-badge"');
    expect(html).toContain('data-testid="volunteer-409-alert"');
  });

  it("Activity Tab 3 (SchoolRadioBuilderTab): renders MySQL episode builder, revision 409 recovery & A4 PDF export", () => {
    const html = renderToStaticMarkup(
      createElement(SchoolRadioBuilderTab, {
        episodes: SAMPLE_RADIO_EPISODES,
        conflictAlert: extractSpecialistS13Error({
          message: `${RADIO_REVISION_CONFLICT_CODE}: تعارض مراجعة الإذاعة`,
        }),
        downloadingEpisodeId: null,
        numeralMode: "arabic_indic",
        onSaveEpisode: () => {},
        onUpdateStatus: () => {},
        onExportScriptPdf: () => {},
        onReloadFromServer: () => {},
        onDismissConflict: () => {},
      }),
    );

    expect(html).toContain('data-testid="school-radio-builder-tab"');
    expect(html).toContain('data-testid="radio-revision-conflict-409-banner"');
    expect(html).toContain('data-testid="export-radio-pdf-81"');
  });

  it("Activity Tab 4 (CulturalAmbassador13FormsTab): renders all 13 PRT-01..PRT-13 forms with 1-click A4 PDF export buttons", () => {
    const html = renderToStaticMarkup(
      createElement(CulturalAmbassador13FormsTab, {
        records: SAMPLE_PARTNERSHIP_RECORDS,
        downloadingFormCode: null,
        numeralMode: "arabic_indic",
        onCreateRecord: () => {},
        onExportFormPdf: () => {},
      }),
    );

    expect(html).toContain('data-testid="cultural-ambassador-13-forms-tab"');
    expect(html).toContain('data-testid="partnership-forms-13-grid"');
    for (const form of PARTNERSHIP_FORMS_13) {
      expect(html).toContain(`data-testid="partnership-form-card-${form.code}"`);
      expect(html).toContain(`data-testid="export-partnership-pdf-${form.code}"`);
    }
  });
});

describe("v8.2-S13 SPECIALIST-HUB-UI — Route Wiring, Exact 7+3 Nav, Mobile-Safe Hero, Zero DTO Casts & Hygiene Gates", () => {
  it("preserves exact 7+3 WorkspaceShell nav counts and marks both S13 routes strictly PRIVATE", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);

    expect(isPrivateWorkspacePath("/support/specialists-v2")).toBe(true);
    expect(shouldHideWorkspaceShell("/support/specialists-v2")).toBe(false);
    expect(resolveActiveWorkspaceNavId("/support/specialists-v2")).toBe("school-hub");

    expect(isPrivateWorkspacePath("/support/activity-culture")).toBe(true);
    expect(shouldHideWorkspaceShell("/support/activity-culture")).toBe(false);
    expect(resolveActiveWorkspaceNavId("/support/activity-culture")).toBe("school-hub");
  });

  it("wires /support/specialists-v2 & /support/activity-culture across App.tsx, manus-routes.json, Home.tsx & SpecialistModulesPage.tsx", () => {
    const appSrc = readRepo("client/src/App.tsx");
    expect(appSrc).toContain("/support/specialists-v2");
    expect(appSrc).toContain("/support/activity-culture");

    const routesJson = readRepo("client/public/manus-routes.json");
    expect(routesJson).toContain("/support/specialists-v2");
    expect(routesJson).toContain("/support/activity-culture");

    const homeSrc = readRepo("client/src/pages/Home.tsx");
    expect(homeSrc).toContain("/support/specialists-v2");
    expect(homeSrc).toContain("/support/activity-culture");

    const specialistModulesSrc = readRepo("client/src/pages/Modules/SpecialistModulesPage.tsx");
    expect(specialistModulesSrc).toContain("/support/specialists-v2");
    expect(specialistModulesSrc).toContain("/support/activity-culture");
    expect(specialistModulesSrc).toContain("specialist-modules-s13-cta-banner");
  });

  it("enforces mobile-safe hero stacking (pt-16 lg:pt-6, flex-col md:flex-row, overflow-x-hidden) and zero forbidden copy/storage", () => {
    const pages = [
      "client/src/pages/SpecialistsDeepPage.tsx",
      "client/src/pages/ActivityCulturePage.tsx",
    ] as const;

    for (const pagePath of pages) {
      const src = readRepo(pagePath);
      expect(src, `${pagePath} must include pt-16`).toContain("pt-16");
      expect(src, `${pagePath} must include lg:pt-6`).toContain("lg:pt-6");
      expect(src, `${pagePath} must include flex-col and md:flex-row`).toContain("md:flex-row");
      expect(src, `${pagePath} must include overflow-x-hidden`).toContain("overflow-x-hidden");
    }

    for (const relPath of S13_UI_FILES) {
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

  it("enforces strongly typed tRPC DTO consumption (ZERO unknown-as-Record casts on both S13 pages)", () => {
    const specialistsSrc = readRepo("client/src/pages/SpecialistsDeepPage.tsx");
    const activitySrc = readRepo("client/src/pages/ActivityCulturePage.tsx");

    for (const [name, src] of [
      ["SpecialistsDeepPage.tsx", specialistsSrc],
      ["ActivityCulturePage.tsx", activitySrc],
    ] as const) {
      expect(src, `${name} must not cast tRPC DTOs via unknown as Record`).not.toMatch(
        /as\s+unknown\s+as\s+(Array<)?Record<string,\s*unknown>/,
      );
    }

    expect(specialistsSrc).toContain("trpc.specialistDeep.behCase.list.useQuery");
    expect(specialistsSrc).toContain("trpc.specialistDeep.spedIep.handoverPlanToTeacher.useMutation");
    expect(specialistsSrc).toContain("trpc.specialistDeep.kgObservation.updateWithRevision.useMutation");
    expect(specialistsSrc).toContain("trpc.specialistDeep.giftedCare.transitionNominationStatus.useMutation");

    expect(activitySrc).toContain("trpc.activityCulture.listClubSessionsWithCeiling.useQuery");
    expect(activitySrc).toContain("trpc.activityCulture.logVolunteerHours.useMutation");
    expect(activitySrc).toContain("trpc.activityCulture.exportRadioScriptPdf.useMutation");
    expect(activitySrc).toContain("trpc.activityCulture.exportPartnershipFormPdf.useMutation");
  });
});

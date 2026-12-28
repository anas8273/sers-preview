import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import {
  CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE,
  CLASSROOM_VISIT_CRITERIA_25,
  CLASSROOM_VISIT_DOMAINS_5,
  ETEC_READINESS_BOOKLETS_11,
  PAPERLESS_ALREADY_SIGNED_CODE,
  PAPERLESS_DIAGNOSIS_LEAK_CODE,
  PAPERLESS_TOOL_CATALOG_10,
  VOICE_FILL_ROLE_TEMPLATES_18,
  computeClassroomVisitScore,
} from "@shared/launch-ops-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import {
  SignaturePadCanvas,
  isSignatureSvgNonEmpty,
  strokesToCleanSvg,
  strokesToSvgPath,
  typedSignatureToSvg,
} from "./SignaturePadCanvas";
import { VoiceFormFillContent } from "./VoiceFormFillDrawer";
import { PaperlessStudioView } from "./PaperlessStudioView";
import { PublicParentActionView } from "./PublicParentActionView";
import { VisitReadinessStudioView } from "./VisitReadinessStudioView";
import { PublicReviewerPortalDashboard } from "./PublicReviewerPortalView";
import {
  ClassVisitStudioView,
  buildDefaultCriteriaScores,
} from "./ClassVisitStudioView";
import { PdfAuditStudioView } from "./PdfAuditStudioView";
import {
  extractLaunchOpsErrorInfo,
  formatLaunchOpsCount,
  formatLaunchOpsNumber,
} from "./launch-ops-formatters";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S10A_UI_FILES = [
  "client/src/components/launch-ops/SignaturePadCanvas.tsx",
  "client/src/components/launch-ops/VoiceFormFillDrawer.tsx",
  "client/src/components/launch-ops/launch-ops-formatters.ts",
  "client/src/components/launch-ops/launch-ops-ui-types.ts",
  "client/src/components/launch-ops/PaperlessStudioView.tsx",
  "client/src/components/launch-ops/PublicParentActionView.tsx",
  "client/src/components/launch-ops/VisitReadinessStudioView.tsx",
  "client/src/components/launch-ops/PublicReviewerPortalView.tsx",
  "client/src/components/launch-ops/ClassVisitStudioView.tsx",
  "client/src/components/launch-ops/PdfAuditStudioView.tsx",
  "client/src/pages/PaperlessSchoolPage.tsx",
  "client/src/pages/PublicParentActionPage.tsx",
  "client/src/pages/VisitReadinessPage.tsx",
  "client/src/pages/PublicReviewerPortalPage.tsx",
  "client/src/pages/ClassVisitPage.tsx",
  "client/src/pages/PdfAuditPage.tsx",
] as const;

const S10A_WORKSPACE_PAGES = [
  "client/src/pages/PaperlessSchoolPage.tsx",
  "client/src/pages/VisitReadinessPage.tsx",
  "client/src/pages/ClassVisitPage.tsx",
  "client/src/pages/PdfAuditPage.tsx",
] as const;

describe("v8.1-S10a LAUNCH-OPS-UI — SignaturePadCanvas, Formatters & Error Classifiers", () => {
  it("converts smooth pointer strokes and keyboard typed signatures into clean sanitized SVGs", () => {
    const strokes = [
      [
        { x: 40, y: 120 },
        { x: 110, y: 95 },
        { x: 185, y: 115 },
        { x: 260, y: 100 },
      ],
    ] as const;

    const pathD = strokesToSvgPath(strokes);
    expect(pathD).toContain("M 40 120");
    expect(pathD).toContain("Q 110 95");
    expect(pathD).toContain("L 260 100");

    const drawnSvg = strokesToCleanSvg(strokes);
    expect(isSignatureSvgNonEmpty(drawnSvg)).toBe(true);
    expect(drawnSvg).toContain("<svg ");
    expect(drawnSvg).toContain("<path d=");

    const typed = typedSignatureToSvg("أ. عبدالله <السبيعي>");
    expect(isSignatureSvgNonEmpty(typed.svg)).toBe(true);
    expect(typed.svg).toContain("&lt;السبيعي&gt;");
    expect(typed.svg).not.toContain("<السبيعي>");

    const html = renderToStaticMarkup(
      createElement(SignaturePadCanvas, {
        onChange: () => {},
        numeralMode: "arabic_indic",
      }),
    );
    expect(html).toContain('data-testid="signature-pad"');
    expect(html).toContain('data-testid="signature-pad-canvas"');
    expect(html).toContain('data-testid="signature-pad-mode-typed"');
    expect(html).toContain('data-testid="signature-pad-undo"');
    expect(html).toContain('data-testid="signature-pad-clear"');
  });

  it("formats Arabic plural counts & numerals (١٢٣ ⇄ 123) and classifies S10a 409/PDPL errors", () => {
    expect(formatLaunchOpsCount(1, "booklet", "arabic_indic")).toBe("كتيب واحد");
    expect(formatLaunchOpsCount(2, "booklet", "arabic_indic")).toBe("كتيبان");
    expect(formatLaunchOpsCount(11, "booklet", "arabic_indic")).toBe("١١ كتيبًا");
    expect(formatLaunchOpsCount(25, "criterion", "western")).toBe("25 معيارًا");
    expect(formatLaunchOpsNumber(100, "arabic_indic")).toBe("١٠٠");

    const dupSign = extractLaunchOpsErrorInfo({
      message: PAPERLESS_ALREADY_SIGNED_CODE,
      data: { code: "CONFLICT", httpStatus: 409 },
    });
    expect(dupSign.isAlreadySigned).toBe(true);
    expect(dupSign.messageAr).toContain("409");

    const pdplBlock = extractLaunchOpsErrorInfo({
      message: `${PAPERLESS_DIAGNOSIS_LEAK_CODE}: blocked`,
      data: { code: "FORBIDDEN", httpStatus: 403 },
    });
    expect(pdplBlock.isDiagnosisLeak).toBe(true);
    expect(pdplBlock.messageAr).toContain("PDPL");

    const dupAppeal = extractLaunchOpsErrorInfo({
      message: CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE,
      data: { code: "CONFLICT", httpStatus: 409 },
    });
    expect(dupAppeal.isDuplicateAppeal).toBe(true);
  });
});

describe("v8.1-S10a LAUNCH-OPS-UI — SSR Rendering Across All 6 New Pages & Voice Drawer", () => {
  it("Page 1 (/support/paperless — PaperlessStudioView): renders all 10 finger-signature tools, PDPL alert, QR packets & absence excuses inbox", () => {
    const toolsHtml = renderToStaticMarkup(
      createElement(PaperlessStudioView, {
        packets: [],
        excuses: [],
        numeralMode: "arabic_indic",
        activeTab: "tools-builder",
        onTabChange: () => {},
        privacyBlockedMessage: "تم حجب الإرسال حمايةً للخصوصية (PDPL)",
        onCreatePacket: () => {},
        onRevokePacket: () => {},
        onExportReceiptPdf: () => {},
        onReviewExcuse: () => {},
      }),
    );
    expect(toolsHtml).toContain('data-testid="paperless-10-tools-grid"');
    expect(toolsHtml).toContain('data-testid="paperless-pdpl-blocked-alert"');
    expect(PAPERLESS_TOOL_CATALOG_10).toHaveLength(10);
    for (const tool of PAPERLESS_TOOL_CATALOG_10) {
      expect(toolsHtml).toContain(`data-testid="paperless-tool-${tool.kind}"`);
    }

    const packetsHtml = renderToStaticMarkup(
      createElement(PaperlessStudioView, {
        packets: [
          {
            id: 7,
            toolKind: "student_early_dismissal",
            titleAr: "إذن استئذان وانصراف مبكر للطالب",
            studentAliasLabel: "طالب 4/أ — 104",
            gradeSectionLabel: "الرابع أ",
            approvedParentSummaryAr: "إقرار استلام الطالب قبل نهاية الدوام.",
            actionToken: "ppl_demo_token_1234567890",
            verifyCode12: "ABCD-EFGH-2345",
            status: "signed",
            signedByName: "أ. فهد العتيبي",
            createdAtIso: "2026-12-28T08:00:00.000Z",
          },
        ],
        excuses: [],
        numeralMode: "western",
        activeTab: "packets-log",
        onTabChange: () => {},
        onCreatePacket: () => {},
        onRevokePacket: () => {},
        onExportReceiptPdf: () => {},
        onReviewExcuse: () => {},
      }),
    );
    expect(packetsHtml).toContain('data-testid="paperless-packet-card-7"');
    expect(packetsHtml).toContain('data-testid="export-packet-pdf-7"');
    expect(packetsHtml).toContain("/p/action/ppl_demo_token_1234567890");
  });

  it("Page 2 (/p/action/:token — PublicParentActionView): renders approved summary, SignaturePadCanvas, excuse mode & instant verification receipt", () => {
    const signHtml = renderToStaticMarkup(
      createElement(PublicParentActionView, {
        packet: {
          schoolNameAr: "مدرسة الدرعية الابتدائية",
          toolKind: "school_trip_consent",
          toolTitleAr: "موافقة ولي الأمر على الرحلة المدرسية",
          toolLegalFooterAr: "وثيقة إقرار إلكتروني معتمدة.",
          titleAr: "موافقة زيارة معرض الكتاب",
          studentAliasLabel: "طالب 5/ب — 209",
          gradeSectionLabel: "الخامس ب",
          approvedParentSummaryAr: "أوافق على مشاركة الطالب في الزيارة المدرسية المجدولة.",
          status: "pending",
          verifyCode12: "WXYZ-1234-5678",
        },
        onSubmitSignature: () => {},
        onSubmitAbsenceExcuse: () => {},
      }),
    );
    expect(signHtml).toContain('data-testid="public-parent-action-page"');
    expect(signHtml).toContain('data-testid="parent-disclosure-summary-card"');
    expect(signHtml).toContain('data-testid="parent-signature-pad-canvas"');
    expect(signHtml).toContain('data-testid="submit-parent-signature-btn"');

    const receiptHtml = renderToStaticMarkup(
      createElement(PublicParentActionView, {
        packet: {
          schoolNameAr: "مدرسة الدرعية الابتدائية",
          toolKind: "parent_pledge",
          toolTitleAr: "تعهد ولي أمر",
          toolLegalFooterAr: "إقرار إلكتروني.",
          titleAr: "تعهد المتابعة الأسرية",
          studentAliasLabel: "طالب 5/ب",
          approvedParentSummaryAr: "ملخص معتمد لولي الأمر.",
          status: "signed",
          verifyCode12: "SERS-9988-7766",
          signedByName: "أ. سالم الدوسري",
        },
        onSubmitSignature: () => {},
        onSubmitAbsenceExcuse: () => {},
      }),
    );
    expect(receiptHtml).toContain('data-testid="parent-signature-receipt"');
    expect(receiptHtml).toContain("SERS-9988-7766");
  });

  it("Page 3 (/support/visit-readiness — VisitReadinessStudioView): renders AI simulation (49/50/52), all 11 readiness booklets PDF cards & evaluator/supervisor QR portals", () => {
    const simHtml = renderToStaticMarkup(
      createElement(VisitReadinessStudioView, {
        activeTab: "simulation",
        onTabChange: () => {},
        trackKey: "public_49",
        onTrackKeyChange: () => {},
        numeralMode: "arabic_indic",
        latestSimulation: {
          id: 12,
          trackKey: "public_49",
          overallScore100: 88,
          etecLevel: 4,
          etecLevelLabelAr: "متقدم",
          compliance8Score: 100,
          aiEngineMode: "deterministic_fallback",
          domainScores: [
            {
              domainKey: "leadership",
              domainTitleAr: "الإدارة المدرسية",
              score100: 90,
              level5: 4,
              indicatorCount: 12,
              statusAr: "متقدم",
            },
          ],
          interviewQa: [
            {
              targetRoleAr: "مدير المدرسة",
              questionAr: "كيف تتابعون أثر خطة التحسين؟",
              modelAnswerAr: "عبر مقارنة الأثر الربعية ومؤشرات نافس.",
              evidenceHintAr: "كتيب التقويم الذاتي BK-02",
            },
          ],
          redFlags: [
            {
              code: "RF-01",
              severity: "high",
              domainAr: "نواتج التعلم",
              issueAr: "الحاجة لتحديث خطط الفاقد",
              actionAr: "توثيق القياس البعدي خلال 48 ساعة",
            },
          ],
          actionPlan7Days: [
            {
              dayNumber: 1,
              titleAr: "مراجعة الامتثال-8",
              ownerRoleAr: "مدير المدرسة",
              tasksAr: ["التحقق من استيفاء البنود الثمانية"],
            },
          ],
          createdAtIso: "2026-12-28T09:00:00.000Z",
        },
        simulationHistory: [],
        booklets: [],
        portalTokens: [],
        onRunSimulation: () => {},
        onExportBookletPdf: () => {},
        onCreatePortalToken: () => {},
        onRevokePortalToken: () => {},
      }),
    );
    expect(simHtml).toContain('data-testid="launch-visit-simulation-btn"');
    expect(simHtml).toContain('data-testid="track-option-public_49"');
    expect(simHtml).toContain('data-testid="track-option-early_childhood_50"');
    expect(simHtml).toContain('data-testid="track-option-private_international_52"');
    expect(simHtml).toContain('data-testid="visit-simulation-result"');

    const bookletsHtml = renderToStaticMarkup(
      createElement(VisitReadinessStudioView, {
        activeTab: "booklets",
        onTabChange: () => {},
        trackKey: "public_49",
        onTrackKeyChange: () => {},
        numeralMode: "arabic_indic",
        latestSimulation: null,
        simulationHistory: [],
        booklets: [],
        portalTokens: [],
        onRunSimulation: () => {},
        onExportBookletPdf: () => {},
        onCreatePortalToken: () => {},
        onRevokePortalToken: () => {},
      }),
    );
    expect(ETEC_READINESS_BOOKLETS_11).toHaveLength(11);
    for (const b of ETEC_READINESS_BOOKLETS_11) {
      expect(bookletsHtml).toContain(`data-testid="booklet-card-${b.id}"`);
      expect(bookletsHtml).toContain(`data-testid="export-booklet-pdf-${b.id}"`);
    }

    const portalsHtml = renderToStaticMarkup(
      createElement(VisitReadinessStudioView, {
        activeTab: "portals",
        onTabChange: () => {},
        trackKey: "public_49",
        onTrackKeyChange: () => {},
        numeralMode: "western",
        latestSimulation: null,
        simulationHistory: [],
        booklets: [],
        portalTokens: [
          {
            id: 3,
            portalKind: "etec_evaluator",
            token: "ev_tok_1234567890",
            titleAr: "زيارة فريق التقويم",
            status: "active",
            accessCount: 4,
            expiresAtIso: "2027-01-04T00:00:00.000Z",
            createdAtIso: "2026-12-28T00:00:00.000Z",
          },
          {
            id: 4,
            portalKind: "moe_supervisor",
            token: "sv_tok_1234567890",
            titleAr: "بوابة المشرف التربوي",
            status: "active",
            accessCount: 2,
            expiresAtIso: "2027-01-11T00:00:00.000Z",
            createdAtIso: "2026-12-28T00:00:00.000Z",
          },
        ],
        onRunSimulation: () => {},
        onExportBookletPdf: () => {},
        onCreatePortalToken: () => {},
        onRevokePortalToken: () => {},
      }),
    );
    expect(portalsHtml).toContain("/p/evaluator/ev_tok_1234567890");
    expect(portalsHtml).toContain("/p/supervisor/sv_tok_1234567890");
    expect(portalsHtml).toContain('data-testid="revoke-portal-token-3"');
  });

  it("Page 4 (/p/evaluator/:token & /p/supervisor/:token — PublicReviewerPortalDashboard): renders read-only executive dashboard with 11 booklets & zero PII", () => {
    const sampleBooklets = ETEC_READINESS_BOOKLETS_11.map((b) => ({
      id: b.id,
      order: b.order,
      code: b.code,
      titleAr: b.titleAr,
      domainAr: b.domainAr,
      ownerRoleAr: b.ownerRoleAr,
      etecIndicatorCount: b.etecIndicatorCount,
      descriptionAr: b.descriptionAr,
      progressPercent: 85,
      verifiedItemsCount: 3,
      totalItemsCount: 4,
      statusLabelAr: "جاهز للزيارة",
      smartDocCodes: b.smartDocCodes,
    }));

    for (const portalKind of ["etec_evaluator", "moe_supervisor"] as const) {
      const html = renderToStaticMarkup(
        createElement(PublicReviewerPortalDashboard, {
          portal: {
            portalKind,
            titleAr: "لوحة جاهزية المدرسة 1448هـ",
            schoolNameAr: "مدرسة الدرعية النموذجية",
            expiresAtIso: "2027-01-10T00:00:00.000Z",
            accessCount: 5,
            overallReadinessScore100: 91,
            etecLevel: 5,
            etecLevelLabelAr: "تميز",
            compliance8Score: 100,
            verifiedEvidenceCount: 64,
            approvedPlansCount: 18,
            classroomVisitsCount: 22,
            paperlessSignedCount: 45,
            booklets: sampleBooklets,
          },
        }),
      );
      expect(html).toContain(`data-portal-kind="${portalKind}"`);
      expect(html).toContain('data-testid="reviewer-readiness-score"');
      expect(html).toContain('data-testid="reviewer-booklets-grid"');
      expect(html).toContain("للقراءة فقط");
      expect(html).toContain("BK-11");
    }
  });

  it("Page 5 (/teaching/class-visit — ClassVisitStudioView + VoiceFormFillContent C-12): renders all 5 domains × 5 criteria = 25 criteria, live /100 score, 18-role voice confirmation preview & appeal channel", () => {
    const scores = buildDefaultCriteriaScores(4);
    expect(computeClassroomVisitScore(scores).weightedScore100).toBe(80);

    const builderHtml = renderToStaticMarkup(
      createElement(ClassVisitStudioView, {
        activeTab: "builder",
        onTabChange: () => {},
        numeralMode: "arabic_indic",
        members: [{ userId: 2, nameAr: "أ. سعد القحطاني", role: "member" }],
        draft: {
          teacherUserId: 2,
          subjectAr: "الرياضيات",
          gradeLabelAr: "الرابع أ",
          lessonTitleAr: "الكسور المتكافئة",
          visitDateIso: "2026-12-28",
          periodIndex: 2,
          visitType: "planned",
          criteriaScores: scores,
          strengthsAr: "",
          improvementAreasAr: "",
          recommendationsAr: "",
        },
        onDraftChange: () => {},
        visits: [],
        onCreateVisit: () => {},
        onExportVisitPdf: () => {},
        onAcknowledgeVisit: () => {},
        onSubmitAppeal: () => {},
        onResolveAppeal: () => {},
      }),
    );
    expect(builderHtml).toContain('data-testid="class-visit-live-score-card"');
    expect(builderHtml).toContain('data-testid="class-visit-25-criteria-matrix"');
    expect(CLASSROOM_VISIT_DOMAINS_5).toHaveLength(5);
    expect(CLASSROOM_VISIT_CRITERIA_25).toHaveLength(25);
    for (const c of CLASSROOM_VISIT_CRITERIA_25) {
      expect(builderHtml).toContain(`data-testid="criterion-row-${c.id}"`);
    }

    const voiceHtml = renderToStaticMarkup(
      createElement(VoiceFormFillContent, {
        defaultRoleId: "deputy-academic",
        initialPreview: {
          roleId: "deputy-academic",
          roleTitleAr: "وكيل / وكيلة الشؤون التعليمية",
          formTitleAr: "نموذج تقرير زيارة صفية",
          requiresUserConfirmation: true,
          confirmationNoticeAr: "يرجى المراجعة والتأكيد يدويًا.",
          redactedTranscriptAr: "زيارة صفية لمادة العلوم",
          pdplRedactionsCount: 1,
          fields: [
            {
              key: "subjectName",
              labelAr: "المادة الدراسية",
              value: "العلوم",
              confidence: 0.92,
              source: "deterministic_fallback",
            },
          ],
          missingRequiredFields: [],
          overallConfidence: 0.92,
          engineMode: "deterministic_fallback",
        },
        onExtract: async () => null,
        onApplyConfirmedFields: () => {},
      }),
    );
    expect(VOICE_FILL_ROLE_TEMPLATES_18).toHaveLength(18);
    expect(voiceHtml).toContain('data-testid="voice-role-select"');
    expect(voiceHtml).toContain('data-testid="voice-confirmation-preview"');
    expect(voiceHtml).toContain('data-testid="voice-confirm-apply-btn"');

    const logHtml = renderToStaticMarkup(
      createElement(ClassVisitStudioView, {
        activeTab: "visits-log",
        onTabChange: () => {},
        numeralMode: "western",
        members: [],
        draft: {
          teacherUserId: 2,
          subjectAr: "الرياضيات",
          gradeLabelAr: "الرابع أ",
          lessonTitleAr: "الكسور",
          visitDateIso: "2026-12-28",
          periodIndex: 2,
          visitType: "planned",
          criteriaScores: scores,
          strengthsAr: "",
          improvementAreasAr: "",
          recommendationsAr: "",
        },
        onDraftChange: () => {},
        visits: [
          {
            id: 9,
            teacherUserId: 2,
            observerUserId: 1,
            teacherNameAr: "أ. سعد القحطاني",
            observerNameAr: "أ. عبدالله المدير",
            subjectAr: "الرياضيات",
            gradeLabelAr: "الرابع أ",
            lessonTitleAr: "الكسور",
            visitDateIso: "2026-12-28",
            periodIndex: 2,
            visitType: "planned",
            criteriaScores: scores,
            domainAverages: { planning_preparation: 4 },
            weightedScore100: 80,
            performanceTierAr: "متقدم",
            status: "appealed",
            appealDeadlineIso: "2027-01-04",
            verifyCode12: "CVST-1122-3344",
            canResolveAppeal: true,
            activeAppeal: {
              id: 5,
              observationId: 9,
              disputedCriteriaCodes: ["CV-04", "CV-10"],
              reasonAr: "تم توظيف السبورة التفاعلية والوسائل الرقمية طوال الحصة.",
              status: "pending",
              slaDueDateIso: "2027-01-04",
              createdAtIso: "2026-12-28T10:00:00.000Z",
            },
          },
        ],
        onCreateVisit: () => {},
        onExportVisitPdf: () => {},
        onAcknowledgeVisit: () => {},
        onSubmitAppeal: () => {},
        onResolveAppeal: () => {},
      }),
    );
    expect(logHtml).toContain('data-testid="visit-appeal-panel-5"');
    expect(logHtml).toContain('data-testid="resolve-appeal-btn-5"');
    expect(logHtml).toContain('data-testid="export-visit-pdf-9"');
  });

  it("Page 6 (/tools/pdf-audit — PdfAuditStudioView): renders accessible PDF upload, /100 score, issues breakdown & 1-click upgrade links to 114 live smart docs", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/tools/pdf-audit" },
        createElement(PdfAuditStudioView, {
          numeralMode: "arabic_indic",
          result: {
            fileNameLabel: "خطة-قديمة.pdf",
            sourceKind: "pdf_upload",
            readinessScore: 54,
            readinessTier: "critical_pdpl_risk",
            readinessTierLabelAr: "خطر خصوصية PDPL — يتطلب معالجة فورية",
            extractedCharCount: 420,
            pageCountEstimate: 2,
            hasLegacyTerminology: true,
            hasPdplRisk: true,
            usedAiEnhancement: false,
            summaryAr: "تم رصد مخالفات خصوصية ومصطلحات قديمة قابلة للترقية الفورية.",
            issues: [
              {
                code: "PDPL_EXPOSED_NATIONAL_ID",
                titleAr: "خطر PDPL حرج: ظهور رقم هوية وطنية مكشوف",
                category: "pdpl_privacy",
                severity: "critical",
                deductionPoints: 30,
                descriptionAr: "رقم هوية من 10 أرقام مكشوف داخل الملف.",
                remediationAr: "إزالة الهويات فورًا واستخدام الرمز المجهول.",
              },
            ],
            upgradedTemplateRecommendations: [
              {
                code: "SERS-ADM-02",
                titleAr: "الخطة التشغيلية للمدرسة 1448هـ",
                reasonAr: "قالب رسمي معتمد مكتمل حقول التوثيق ورمز QR.",
                launchPath: "/forms/sers-adm-02",
              },
            ],
          },
          history: [],
          onRunAudit: () => {},
        }),
      ),
    );
    expect(html).toContain('data-testid="pdf-audit-file-input"');
    expect(html).toContain('accept="application/pdf,.pdf"');
    expect(html).toContain('data-testid="pdf-audit-score-badge"');
    expect(html).toContain('data-testid="pdf-audit-issue-PDPL_EXPOSED_NATIONAL_ID"');
    expect(html).toContain('data-testid="pdf-upgrade-link-SERS-ADM-02"');
    expect(html).toContain("/forms/sers-adm-02");
  });
});

describe("v8.1-S10a ROUTES & HYGIENE — 7+3 Nav Preservation, Public/Private Boundaries, Mobile-Safe Hero & Strict Compliance", () => {
  it("preserves exact 7+3 WorkspaceShell nav counts, resolves /tools/pdf-audit under official-forms, and hides shell on /p/*", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);
    expect(resolveActiveWorkspaceNavId("/support/paperless")).toBe("school-hub");
    expect(resolveActiveWorkspaceNavId("/support/visit-readiness")).toBe("school-hub");
    expect(resolveActiveWorkspaceNavId("/teaching/class-visit")).toBe("official-forms");
    expect(resolveActiveWorkspaceNavId("/tools/pdf-audit")).toBe("official-forms");

    expect(shouldHideWorkspaceShell("/support/paperless")).toBe(false);
    expect(shouldHideWorkspaceShell("/support/visit-readiness")).toBe(false);
    expect(shouldHideWorkspaceShell("/teaching/class-visit")).toBe(false);
    expect(shouldHideWorkspaceShell("/tools/pdf-audit")).toBe(false);

    expect(shouldHideWorkspaceShell("/p/action/tok-123")).toBe(true);
    expect(shouldHideWorkspaceShell("/p/evaluator/tok-456")).toBe(true);
    expect(shouldHideWorkspaceShell("/p/supervisor/tok-789")).toBe(true);
  });

  it("marks /p/action/*, /p/evaluator/*, /p/supervisor/*, and /tools/pdf-audit PUBLIC while keeping studio routes PRIVATE", () => {
    expect(isPrivateWorkspacePath("/p/action/tok-123")).toBe(false);
    expect(isPrivateWorkspacePath("/p/evaluator/tok-456")).toBe(false);
    expect(isPrivateWorkspacePath("/p/supervisor/tok-789")).toBe(false);
    expect(isPrivateWorkspacePath("/tools/pdf-audit")).toBe(false);

    expect(isPrivateWorkspacePath("/support/paperless")).toBe(true);
    expect(isPrivateWorkspacePath("/support/visit-readiness")).toBe(true);
    expect(isPrivateWorkspacePath("/teaching/class-visit")).toBe(true);
  });

  it("registers all 7 S10a routes in App.tsx & manus-routes.json and links discovery routes on Home.tsx", () => {
    const appSrc = readRepo("client/src/App.tsx");
    const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
      routes: Array<{ path: string; title?: string }>;
    };

    const requiredRoutes = [
      "/support/paperless",
      "/p/action/:token",
      "/support/visit-readiness",
      "/p/evaluator/:token",
      "/p/supervisor/:token",
      "/teaching/class-visit",
      "/tools/pdf-audit",
    ];

    for (const routePath of requiredRoutes) {
      expect(appSrc, `App.tsx missing route ${routePath}`).toContain(`<Route path={"${routePath}"}`);
      const entry = manifest.routes.find((r) => r.path === routePath);
      expect(entry, `manus-routes.json missing ${routePath}`).toBeDefined();
      expect(entry?.title, `manus-routes.json missing Arabic title for ${routePath}`).toMatch(/[\u0600-\u06FF]/);
    }

    const homeSrc = readRepo("client/src/pages/Home.tsx");
    expect(homeSrc).toContain('href="/support/paperless"');
    expect(homeSrc).toContain('href="/support/visit-readiness"');
    expect(homeSrc).toContain('href="/tools/pdf-audit"');

    const reviewerPageSrc = readRepo("client/src/pages/PublicReviewerPortalPage.tsx");
    expect(reviewerPageSrc).toContain(
      "paperlessSignedCount: d.healthAndSafetyOperationalSummary.paperlessSignedCount",
    );
    expect(reviewerPageSrc).not.toContain(
      "paperlessSignedCount: d.healthAndSafetyOperationalSummary.safeLogRecordsCount",
    );
  });

  it("enforces mobile-safe hero layout & strict SERS hygiene across all S10a Launch-Ops UI files", () => {
    for (const pagePath of S10A_WORKSPACE_PAGES) {
      const pageSrc = readRepo(pagePath);
      expect(pageSrc, `${pagePath} missing pt-16`).toContain("pt-16");
      expect(pageSrc, `${pagePath} missing lg:pt-6`).toContain("lg:pt-6");
      expect(pageSrc, `${pagePath} missing flex-col`).toContain("flex-col");
      expect(pageSrc, `${pagePath} missing md:flex-row`).toContain("md:flex-row");
      expect(pageSrc, `${pagePath} missing min-w-0`).toContain("min-w-0");
      expect(pageSrc, `${pagePath} missing overflow-x-hidden`).toContain("overflow-x-hidden");
    }

    for (const relPath of S10A_UI_FILES) {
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

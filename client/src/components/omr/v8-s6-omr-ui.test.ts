import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import {
  OMR_PDPL_LOCAL_ONLY_NOTICE_AR,
  OMR_SHEET_NON_SUMMATIVE_HEADER_AR,
  containsForbiddenImagePayload,
  type OmrItemAnalysisReport,
} from "@shared/omr-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import { resolveActiveWorkspaceNavId } from "../WorkspaceShell";
import {
  OMR_PDPL_SHIELD_TEXT_AR,
  PdplImageUploadBlockedError,
  assertNoImagePayloadForCloud,
  buildOmrIdempotencyKey,
  createMemoryOmrOfflineQueue,
  sanitizeScanSubmissionForCloud,
  type LocalQueuedOmrRecord,
} from "./omr-offline-queue";
import {
  formatOmrCount,
  formatOmrNumber,
  formatOmrPercent,
  getArabicChoiceLetter,
  isAssessmentTypeBlocked,
} from "./omr-formatters";
import { PdplLocalShieldBanner } from "./PdplLocalShieldBanner";
import { SheetBuilderTab } from "./SheetBuilderTab";
import { LocalScannerTab } from "./LocalScannerTab";
import { HitlReviewTab } from "./HitlReviewTab";
import { ItemAnalysisTab } from "./ItemAnalysisTab";
import { EssayAssistTab } from "./EssayAssistTab";
import type {
  OmrAssessmentSummary,
  OmrEssayDraftView,
  OmrSubmissionView,
} from "./omr-ui-types";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const SAMPLE_ASSESSMENT: OmrAssessmentSummary = {
  id: 101,
  title: "اختبار تشخيصي قبلي — مهارات الرياضيات",
  subject: "الرياضيات",
  grade: "الصف السادس الابتدائي",
  assessmentType: "diagnostic",
  sheetLayout: "a4_30_rtl",
  questionCount: 5,
  choiceCount: 4,
  formCode: "A",
  passThresholdPercent: 60,
  answerKey: [
    { questionNumber: 1, correctChoiceIndex: 0, points: 1, skillTag: "جمع الكسور" },
    { questionNumber: 2, correctChoiceIndex: 1, points: 1, skillTag: "القسمة المطولة" },
    { questionNumber: 3, correctChoiceIndex: 2, points: 1, skillTag: "مساحة المثلث" },
    { questionNumber: 4, correctChoiceIndex: 3, points: 1, skillTag: "النسبة المئوية" },
    { questionNumber: 5, correctChoiceIndex: 0, points: 1, skillTag: "جمع الكسور" },
  ],
  diagnosticPairId: null,
  diagnosticPhase: null,
  submissionCount: 2,
  needsReviewCount: 1,
};

const SAMPLE_SUBMISSION: OmrSubmissionView = {
  id: 501,
  assessmentId: 101,
  studentCode: "1042",
  studentName: "عبد الله القحطاني",
  formCode: "A",
  sheetNonce: "n_test_1",
  idempotencyKey: "omr_101_1042_n_test_1",
  status: "needs_review",
  meanConfidence: 0.82,
  score: 3,
  maxScore: 5,
  percentage: 60,
  flaggedQuestions: [2, 4],
  overrides: [],
  rawAnswers: [
    {
      questionNumber: 1,
      selectedChoiceIndex: 0,
      status: "selected",
      confidence: 0.96,
      fillRatios: [0.91, 0.05, 0.04, 0.03],
      needsHitl: false,
    },
    {
      questionNumber: 2,
      selectedChoiceIndex: null,
      status: "double_mark",
      confidence: 0.42,
      fillRatios: [0.06, 0.78, 0.72, 0.04],
      needsHitl: true,
    },
    {
      questionNumber: 3,
      selectedChoiceIndex: 2,
      status: "selected",
      confidence: 0.94,
      fillRatios: [0.04, 0.05, 0.89, 0.03],
      needsHitl: false,
    },
    {
      questionNumber: 4,
      selectedChoiceIndex: 3,
      status: "crossed_out",
      confidence: 0.61,
      fillRatios: [0.05, 0.58, 0.04, 0.86],
      crossedOutIndices: [1],
      suggestedChoiceIndex: 3,
      needsHitl: true,
    },
    {
      questionNumber: 5,
      selectedChoiceIndex: 0,
      status: "selected",
      confidence: 0.95,
      fillRatios: [0.92, 0.03, 0.04, 0.02],
      needsHitl: false,
    },
  ],
};

const SAMPLE_ANALYSIS: OmrItemAnalysisReport = {
  assessmentId: 101,
  totalSubmissions: 24,
  upperGroupSize: 7,
  lowerGroupSize: 7,
  meanScore: 3.8,
  maxPossibleScore: 5,
  meanPercentage: 76,
  stdDevScore: 0.95,
  passRatePercent: 83,
  passThresholdPercent: 60,
  kr20Reliability: 0.81,
  kr20InterpretationAr: "ثبات ممتاز",
  items: [
    {
      questionNumber: 1,
      skillTag: "جمع الكسور",
      correctChoiceIndex: 0,
      correctChoiceLabel: "أ",
      cancelled: false,
      attemptedCount: 24,
      correctCount: 18,
      blankCount: 0,
      doubleMarkCount: 0,
      difficultyIndexP: 0.75,
      difficultyBand: "optimal",
      difficultyLabelAr: "مثالي",
      discriminationIndexD: 0.43,
      discriminationBand: "excellent",
      discriminationLabelAr: "تمييز ممتاز",
      distractorDistribution: [
        { choiceIndex: 0, choiceLabel: "أ", count: 18, percentage: 75, isCorrect: true, isPlausibleDistractor: false },
        { choiceIndex: 1, choiceLabel: "ب", count: 3, percentage: 12.5, isCorrect: false, isPlausibleDistractor: true },
        { choiceIndex: 2, choiceLabel: "ج", count: 2, percentage: 8.3, isCorrect: false, isPlausibleDistractor: true },
        { choiceIndex: 3, choiceLabel: "د", count: 1, percentage: 4.2, isCorrect: false, isPlausibleDistractor: false },
      ],
      flaggedForReview: false,
      recommendationAr: "فقرة متوازنة ومميزة.",
    },
  ],
  weakestSkills: [
    { skillTag: "القسمة المطولة", averageDifficultyP: 0.42, questionNumbers: [2], masteryPercent: 42 },
  ],
  summaryRecommendationsAr: ["يُنصح بخطة علاجية مركزة لمهارة القسمة المطولة."],
};

const SAMPLE_ESSAY_DRAFT: OmrEssayDraftView = {
  id: 901,
  assessmentId: 101,
  studentCode: "1042",
  questionNumber: 1,
  questionPromptAr: "اشرح عملية البناء الضوئي في النبات.",
  studentResponseText: "يمتص النبات ضوء الشمس ويحوله إلى غذاء وأكسجين.",
  rubricCriteria: [{ id: "c1", titleAr: "صحة المفهوم العلمي", maxPoints: 5 }],
  criterionScores: [
    {
      criterionId: "c1",
      titleAr: "صحة المفهوم العلمي",
      suggestedPoints: 4,
      maxPoints: 5,
      rationaleAr: "إجابة صحيحة وتحتاج لذكر الكلوروفيل كمثال تفصيلي.",
    },
  ],
  suggestedScore: 4,
  maxScore: 5,
  finalScore: null,
  feedbackDraftAr: "أحسنت، أضف دور الكلوروفيل لتكتمل الإجابة.",
  status: "draft_unconfirmed",
  teacherConfirmed: false,
  providerLabelAr: "تقييم معياري محلي حتمي (يحتاج تأكيد المعلم)",
};

describe("v8.1-S6 OMR-UI — Routing, Manifest & Discovery Wiring", () => {
  const appSource = readRepo("client/src/App.tsx");
  const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
    routes: Array<{ path: string; title?: string }>;
  };
  const studioSource = readRepo("client/src/pages/TeacherStudioPage.tsx");

  it("registers /teaching/omr, /teaching/qudrat, and /teaching/class-tools in App.tsx and manus-routes.json", () => {
    for (const path of ["/teaching/omr", "/teaching/qudrat", "/teaching/class-tools"]) {
      expect(appSource).toContain(`<Route path={"${path}"}`);
      const entry = manifest.routes.find((r) => r.path === path);
      expect(entry, `manifest missing ${path}`).toBeDefined();
      expect(entry?.title, `manifest missing Arabic title for ${path}`).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it("scopes /teaching/* cleanly in PrivateWorkspace for offline-capable classroom use", () => {
    expect(isPrivateWorkspacePath("/teaching/omr")).toBe(false);
    expect(isPrivateWorkspacePath("/teaching/qudrat")).toBe(false);
    expect(isPrivateWorkspacePath("/teaching/class-tools")).toBe(false);
    // Core private paths remain strictly protected
    expect(isPrivateWorkspacePath("/work")).toBe(true);
    expect(isPrivateWorkspacePath("/account/privacy")).toBe(true);
  });

  it("adds discovery cards in TeacherStudioPage.tsx linking to all three S6 teaching routes", () => {
    expect(studioSource).toContain('data-testid="studio-s6-teaching-discovery"');
    expect(studioSource).toContain('href="/teaching/omr"');
    expect(studioSource).toContain('href="/teaching/qudrat"');
    expect(studioSource).toContain('href="/teaching/class-tools"');
  });

  it("highlights the official-forms workspace nav item in WorkspaceShell for /teaching/omr, /teaching/qudrat, and /teaching/class-tools", () => {
    expect(resolveActiveWorkspaceNavId("/teaching")).toBe("official-forms");
    expect(resolveActiveWorkspaceNavId("/teaching/omr")).toBe("official-forms");
    expect(resolveActiveWorkspaceNavId("/teaching/qudrat")).toBe("official-forms");
    expect(resolveActiveWorkspaceNavId("/teaching/class-tools")).toBe("official-forms");
  });
});

describe("v8.1-S6 OMR-UI — PDPL Zero-Image-Upload Contract & Offline Queue", () => {
  const baseQueuedRecord: LocalQueuedOmrRecord = {
    idempotencyKey: buildOmrIdempotencyKey(101, "1042", "nonce01"),
    assessmentId: 101,
    studentCode: "1042",
    studentName: "عبد الله القحطاني",
    formCode: "A",
    sheetNonce: "nonce01",
    meanConfidence: 0.95,
    answers: SAMPLE_SUBMISSION.rawAnswers,
    createdAt: "2026-12-28T07:00:00.000Z",
    syncStatus: "pending",
    localThumbnailDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ",
    localPreviewNote: "صورة مصغرة محلية فقط",
  };

  it("strips local thumbnails and passes PDPL zero-image verification before cloud sync", () => {
    const cloudPayload = sanitizeScanSubmissionForCloud(baseQueuedRecord);
    expect((cloudPayload as Record<string, unknown>).localThumbnailDataUrl).toBeUndefined();
    expect((cloudPayload as Record<string, unknown>).localPreviewNote).toBeUndefined();
    expect(containsForbiddenImagePayload(cloudPayload).detected).toBe(false);
    expect(() => assertNoImagePayloadForCloud(cloudPayload)).not.toThrow();
    expect(cloudPayload.answers).toHaveLength(5);
  });

  it("strictly blocks data:image URIs, base64 image headers, pixel buffers, and forbidden image keys", () => {
    expect(() =>
      assertNoImagePayloadForCloud({ note: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ" }),
    ).toThrow(PdplImageUploadBlockedError);

    expect(() =>
      assertNoImagePayloadForCloud({
        nested: {
          blobText:
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        },
      }),
    ).toThrow(PdplImageUploadBlockedError);

    expect(() =>
      assertNoImagePayloadForCloud({ pixels: new Uint8ClampedArray([255, 0, 0, 255]) }),
    ).toThrow(PdplImageUploadBlockedError);

    expect(() =>
      assertNoImagePayloadForCloud({ sheetImage: "some-value" }),
    ).toThrow(PdplImageUploadBlockedError);
  });

  it("manages offline queue enqueue, duplicate detection, status updates, and synced cleanup", async () => {
    const queue = createMemoryOmrOfflineQueue();

    const first = await queue.enqueue(baseQueuedRecord);
    expect(first.duplicateOf).toBeUndefined();

    // Duplicate student on same assessment triggers duplicateOf warning
    const second = await queue.enqueue({
      ...baseQueuedRecord,
      idempotencyKey: buildOmrIdempotencyKey(101, "1042", "nonce02"),
      sheetNonce: "nonce02",
    });
    expect(second.duplicateOf?.studentCode).toBe("1042");

    const listed = await queue.list(101);
    expect(listed).toHaveLength(2);

    await queue.updateStatus(first.record.idempotencyKey, "synced");
    const removed = await queue.clearSynced(101);
    expect(removed).toBe(1);

    const remaining = await queue.list(101);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.syncStatus).toBe("pending");
  });
});

describe("v8.1-S6 OMR-UI — Arabic Grammar, Numeral Mode & 2025 Exam Guide Rules", () => {
  it("formats Arabic counts and toggles Arabic-Indic vs Western numerals cleanly", () => {
    expect(formatOmrCount(1, "question", "western")).toBe("سؤال واحد");
    expect(formatOmrCount(2, "question", "western")).toBe("سؤالان");
    expect(formatOmrCount(5, "question", "western")).toBe("5 أسئلة");
    expect(formatOmrCount(20, "question", "arabic_indic")).toBe("٢٠ سؤالًا");
    expect(formatOmrNumber(1042, "arabic_indic")).toBe("١٠٤٢");
    expect(formatOmrPercent(0.85, "arabic_indic", true)).toBe("٨٥%");
    expect(getArabicChoiceLetter(0, 4)).toBe("أ");
    expect(getArabicChoiceLetter(3, 4)).toBe("د");
    expect(getArabicChoiceLetter(4, 5)).toBe("هـ");
  });

  it("blocks official_final_exam per Saudi 2025 Exam Guide while allowing diagnostic/formative", () => {
    expect(isAssessmentTypeBlocked("official_final_exam")).toBe(true);
    expect(isAssessmentTypeBlocked("diagnostic")).toBe(false);
    expect(isAssessmentTypeBlocked("formative_quiz")).toBe(false);
    expect(isAssessmentTypeBlocked("nafs_drill")).toBe(false);
  });
});

describe("v8.1-S6 OMR-UI — SSR Rendering & Governance Gates", () => {
  const noopAsync = async () => undefined;

  it("renders PDPL shield with exact required Arabic local-only statement", () => {
    const html = renderToStaticMarkup(
      createElement(PdplLocalShieldBanner, {
        numeralMode: "arabic_indic",
        isOnline: false,
        pendingQueueCount: 3,
      }),
    );
    expect(html).toContain(OMR_PDPL_LOCAL_ONLY_NOTICE_AR);
    expect(html).toContain(OMR_PDPL_SHIELD_TEXT_AR);
    expect(html).toContain("IndexedDB");
    expect(html).toContain("٣ أوراق بانتظار المزامنة");
  });

  it("renders SheetBuilderTab with non-summative 2025 Exam Guide header & RTL bubbles", () => {
    const html = renderToStaticMarkup(
      createElement(SheetBuilderTab, {
        numeralMode: "western",
        assessments: [SAMPLE_ASSESSMENT],
        activeAssessment: SAMPLE_ASSESSMENT,
        onSelectAssessment: () => undefined,
        onCreateAssessment: noopAsync,
        onDownloadSheetPdf: noopAsync,
        isCreating: false,
        isDownloadingPdf: false,
        isAuthenticated: true,
      }),
    );
    expect(html).toContain(OMR_SHEET_NON_SUMMATIVE_HEADER_AR);
    expect(html).toContain('data-testid="omr-purpose-select"');
    expect(html).toContain("تنزيل ورقة التظليل PDF");
  });

  it("renders LocalScannerTab with PDPL shield, accessible file input, and IndexedDB offline queue", () => {
    const html = renderToStaticMarkup(
      createElement(LocalScannerTab, {
        numeralMode: "western",
        activeAssessment: SAMPLE_ASSESSMENT,
        isOnline: true,
        offlineQueue: createMemoryOmrOfflineQueue(),
        queuedRecords: [],
        onQueueChanged: noopAsync,
        onSyncSubmissions: async () => ({ syncedKeys: [], failed: [] }),
        isSyncing: false,
        isAuthenticated: true,
      }),
    );
    expect(html).toContain(OMR_PDPL_LOCAL_ONLY_NOTICE_AR);
    expect(html).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(html).toContain("aria-label=");
    expect(html).toContain('data-testid="omr-offline-queue-panel"');
  });

  it("renders HitlReviewTab with double-mark / X-strikeout controls and atomic re-grade panel", () => {
    const html = renderToStaticMarkup(
      createElement(HitlReviewTab, {
        numeralMode: "western",
        activeAssessment: SAMPLE_ASSESSMENT,
        submissions: [SAMPLE_SUBMISSION],
        onResolveHitl: noopAsync,
        onUpdateKeyAndRegrade: async () => ({ regradedCount: 1, durationMs: 12 }),
        isResolving: false,
        isRegrading: false,
      }),
    );
    expect(html).toContain("تظليل مزدوج");
    expect(html).toContain("شطب بعلامة X");
    expect(html).toContain('data-testid="omr-atomic-regrade-section"');
    expect(html).toContain("حفظ المفتاح وإعادة التصحيح الذرّي");
  });

  it("renders ItemAnalysisTab (KS-10) with P/D/KR-20 semantic table and DIAG-PAIR link", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/teaching/omr" },
        createElement(ItemAnalysisTab, {
          numeralMode: "western",
          activeAssessment: SAMPLE_ASSESSMENT,
          report: SAMPLE_ANALYSIS,
          isLoading: false,
          onRefresh: () => undefined,
          onLinkDiagnosticPair: noopAsync,
          isLinkingDiag: false,
        }),
      ),
    );
    expect(html).toContain("KS-10");
    expect(html).toContain("KR-20");
    expect(html).toContain("0.81");
    expect(html).toContain("0.75");
    expect(html).toContain("0.43");
    expect(html).toContain('href="/modules/diagnostics"');
    expect(html).toContain('data-testid="omr-diag-pair-link-card"');
  });

  it("renders EssayAssistTab (C-12) with mandatory teacher confirmation gate disabled before confirm", () => {
    const html = renderToStaticMarkup(
      createElement(EssayAssistTab, {
        numeralMode: "western",
        activeAssessment: SAMPLE_ASSESSMENT,
        drafts: [SAMPLE_ESSAY_DRAFT],
        onSuggestEssay: async () => SAMPLE_ESSAY_DRAFT,
        onConfirmEssay: noopAsync,
        isSuggesting: false,
        isConfirming: false,
      }),
    );
    expect(html).toContain('data-testid="omr-essay-teacher-gate-notice"');
    expect(html).toContain("بوابة تأكيد المعلم إلزامية");
    expect(html).toContain("اعتماد المعلم");
  });

  it("enforces static UX, Arabic terminology, mobile clearance, and zero-localStorage hygiene across all OMR UI files", () => {
    const omrFiles = [
      "client/src/pages/OmrStudioPage.tsx",
      "client/src/components/omr/PdplLocalShieldBanner.tsx",
      "client/src/components/omr/SheetBuilderTab.tsx",
      "client/src/components/omr/LocalScannerTab.tsx",
      "client/src/components/omr/HitlReviewTab.tsx",
      "client/src/components/omr/ItemAnalysisTab.tsx",
      "client/src/components/omr/EssayAssistTab.tsx",
      "client/src/components/omr/omr-offline-queue.ts",
      "client/src/components/omr/omr-formatters.ts",
    ];
    for (const file of omrFiles) {
      const src = readRepo(file);
      expect(src, `${file} must not use raw localStorage`).not.toMatch(/\blocalStorage\./);
      expect(src, `${file} must not use raw browser dialogs`).not.toMatch(/\bwindow\.(alert|confirm|prompt)\b/);
      expect(src, `${file} must not contain deprecated title`).not.toMatch(/قائدة?\s+مدرسة/);
      expect(src, `${file} must not contain banned brand`).not.toMatch(/إبلاس|إي\s*بلس/);
      expect(src, `${file} must not contain dead href="#"`).not.toContain('href="#"');
    }

    const pageSrc = readRepo("client/src/pages/OmrStudioPage.tsx");
    expect(pageSrc).toContain("pt-16");
    expect(pageSrc).toContain("overflow-x-clip");
  });
});

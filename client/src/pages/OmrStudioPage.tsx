/**
 * SERS v8.1-S6 — SERS-OMR Studio (`/teaching/omr`)
 *
 * Modular 5-tab luxury Saudi RTL studio:
 *   1. SheetBuilderTab  — RTL A4/A5 bubble sheet builder + 2025 Exam Guide final-exam hard-lock + PDF download
 *   2. LocalScannerTab  — Live camera / local image → 100% on-device WebWorker + IndexedDB offline queue + PDPL shield
 *   3. HitlReviewTab    — Human-in-the-loop ambiguous / double-mark / X-strikeout review + <100ms atomic key re-grade
 *   4. ItemAnalysisTab  — KS-10 Difficulty P, Discrimination D (27%), KR-20 reliability, distractors & DIAG-PAIR linkage
 *   5. EssayAssistTab   — C-12 Rubric-based essay grading draft + mandatory teacher confirmation gate before save
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import type { NumeralMode } from "@shared/arabic-plural";
import type {
  OmrDiagnosticPhase,
  OmrEssayCriterionScore,
  OmrEssayRubricCriterion,
  OmrFormCode,
  OmrHitlOverride,
  OmrIngestSubmissionInput,
  OmrQuestionKey,
} from "@shared/omr-contracts";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  ArrowUpLeft,
  BarChart3,
  Camera,
  CheckSquare,
  FilePenLine,
  Grid2x2Check,
  ScanLine,
  Sparkles,
} from "lucide-react";
import { PdplLocalShieldBanner } from "@/components/omr/PdplLocalShieldBanner";
import { SheetBuilderTab } from "@/components/omr/SheetBuilderTab";
import { LocalScannerTab } from "@/components/omr/LocalScannerTab";
import { HitlReviewTab } from "@/components/omr/HitlReviewTab";
import { ItemAnalysisTab } from "@/components/omr/ItemAnalysisTab";
import { EssayAssistTab } from "@/components/omr/EssayAssistTab";
import {
  getDefaultOmrOfflineQueue,
  sanitizeScanSubmissionForCloud,
  type LocalQueuedOmrRecord,
} from "@/components/omr/omr-offline-queue";
import {
  formatOmrCount,
  formatOmrNumber,
  formatOmrText,
} from "@/components/omr/omr-formatters";
import type {
  OmrAssessmentSummary,
  OmrCreateAssessmentPayload,
  OmrEssayDraftView,
  OmrStudioTabId,
  OmrSubmissionView,
} from "@/components/omr/omr-ui-types";

interface TabDef {
  id: OmrStudioTabId;
  labelAr: string;
  shortLabelAr: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const OMR_STUDIO_TABS: readonly TabDef[] = [
  { id: "builder", labelAr: "تصميم الورقة والمفتاح", shortLabelAr: "الورقة والمفتاح", icon: Grid2x2Check },
  { id: "scanner", labelAr: "الماسح المحلي (كاميرا)", shortLabelAr: "الماسح المحلي", icon: Camera },
  { id: "hitl", labelAr: "مراجعة الملتبس (HITL)", shortLabelAr: "مراجعة HITL", icon: CheckSquare },
  { id: "analysis", labelAr: "تحليل الفقرات (KS-10)", shortLabelAr: "تحليل الفقرات", icon: BarChart3 },
  { id: "essay", labelAr: "مساعد المقالي (C-12)", shortLabelAr: "تصحيح المقالي", icon: FilePenLine },
] as const;

function downloadBase64Pdf(base64Pdf: string, filename: string) {
  const bytes = Uint8Array.from(atob(base64Pdf), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function OmrStudioPage() {
  const { user } = useAuth();
  const isAuthenticated = Boolean(user);

  const [activeTab, setActiveTab] = useState<OmrStudioTabId>("builder");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedAssessmentId, setSelectedAssessmentId] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [queuedRecords, setQueuedRecords] = useState<LocalQueuedOmrRecord[]>([]);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const offlineQueue = useMemo(() => getDefaultOmrOfflineQueue(), []);
  const utils = trpc.useUtils();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Cloud queries (enabled only when signed in)
  const assessmentsQuery = trpc.omr.listAssessments.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const effectiveAssessmentId = useMemo(() => {
    const list = assessmentsQuery.data ?? [];
    if (selectedAssessmentId && list.some((a) => a.id === selectedAssessmentId)) {
      return selectedAssessmentId;
    }
    return list[0]?.id ?? null;
  }, [assessmentsQuery.data, selectedAssessmentId]);

  const detailQuery = trpc.omr.getAssessment.useQuery(
    { assessmentId: effectiveAssessmentId ?? 0 },
    {
      enabled: isAuthenticated && Boolean(effectiveAssessmentId),
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const analysisQuery = trpc.omr.itemAnalysis.useQuery(
    { assessmentId: effectiveAssessmentId ?? 0 },
    {
      enabled: isAuthenticated && Boolean(effectiveAssessmentId) && activeTab === "analysis",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  // Mutations
  const createAssessmentMut = trpc.omr.createAssessment.useMutation();
  const generatePdfMut = trpc.omr.generateSheetPdf.useMutation();
  const ingestBatchMut = trpc.omr.ingestBatch.useMutation();
  const resolveHitlMut = trpc.omr.resolveHitl.useMutation();
  const updateKeyMut = trpc.omr.updateAnswerKey.useMutation();
  const linkDiagMut = trpc.omr.linkDiagnosticPair.useMutation();
  const essaySuggestMut = trpc.omr.essaySuggest.useMutation();
  const essayConfirmMut = trpc.omr.essayConfirm.useMutation();

  const refreshOfflineQueue = useCallback(async () => {
    const items = await offlineQueue.list(effectiveAssessmentId ?? undefined);
    setQueuedRecords(items);
  }, [offlineQueue, effectiveAssessmentId]);

  useEffect(() => {
    void refreshOfflineQueue();
  }, [refreshOfflineQueue]);

  // Normalized view models
  const assessmentSummaries: OmrAssessmentSummary[] = useMemo(() => {
    return (assessmentsQuery.data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      subject: row.subject,
      grade: row.grade,
      assessmentType: row.assessmentType,
      sheetLayout: row.sheetLayout,
      questionCount: row.questionCount,
      choiceCount: row.choiceCount,
      formCode: row.formCode as OmrFormCode,
      passThresholdPercent: row.passThresholdPercent,
      answerKey:
        detailQuery.data?.assessment.id === row.id ? detailQuery.data.assessment.answerKey : [],
      diagnosticPairId: row.diagnosticPairId,
      diagnosticPhase: row.diagnosticPhase,
      submissionCount: row.submissionCount,
      needsReviewCount: row.needsReviewCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }, [assessmentsQuery.data, detailQuery.data]);

  const activeAssessment: OmrAssessmentSummary | null = useMemo(() => {
    if (detailQuery.data?.assessment) {
      const a = detailQuery.data.assessment;
      const summary = assessmentSummaries.find((item) => item.id === a.id);
      return {
        id: a.id,
        title: a.title,
        subject: a.subject,
        grade: a.grade,
        assessmentType: a.assessmentType,
        sheetLayout: a.sheetLayout,
        questionCount: a.questionCount,
        choiceCount: a.choiceCount,
        formCode: a.formCode as OmrFormCode,
        passThresholdPercent: a.passThresholdPercent,
        answerKey: a.answerKey,
        diagnosticPairId: a.diagnosticPairId,
        diagnosticPhase: a.diagnosticPhase,
        submissionCount: summary?.submissionCount ?? detailQuery.data.submissions.length,
        needsReviewCount: detailQuery.data.pendingHitlCount,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      };
    }
    return assessmentSummaries[0] ?? null;
  }, [detailQuery.data, assessmentSummaries]);

  const submissions: OmrSubmissionView[] = useMemo(() => {
    return (detailQuery.data?.submissions ?? []).map((s) => ({
      id: s.id,
      assessmentId: s.assessmentId,
      studentCode: s.studentCode,
      studentName: s.studentName,
      formCode: s.formCode as OmrFormCode,
      sheetNonce: s.sheetNonce,
      idempotencyKey: s.idempotencyKey,
      status: s.status,
      meanConfidence: s.meanConfidence,
      score: s.score,
      maxScore: s.maxScore,
      percentage: s.percentage,
      rawAnswers: s.rawAnswers,
      overrides: s.teacherOverrides,
      flaggedQuestions: s.flaggedQuestions,
      scannedAt: s.scannedAt,
    }));
  }, [detailQuery.data]);

  const essayDrafts: OmrEssayDraftView[] = useMemo(() => {
    return (detailQuery.data?.essayDrafts ?? []).map((d) => ({
      id: d.id,
      assessmentId: d.assessmentId,
      submissionId: d.submissionId,
      studentCode: d.studentCode,
      questionNumber: d.questionNumber,
      questionPromptAr: d.questionPromptAr,
      studentResponseText: d.studentResponseText,
      rubricCriteria: d.rubricCriteria,
      criterionScores: d.criterionScores,
      suggestedScore: d.suggestedScore,
      maxScore: d.maxScore,
      finalScore: d.finalScore,
      feedbackDraftAr: d.feedbackAr,
      teacherNoteAr: d.teacherNoteAr,
      status: d.status,
      teacherConfirmed: d.teacherConfirmed,
      providerLabelAr:
        d.source === "ai_router_2026"
          ? "مسودة بالذكاء الاصطناعي (تحتاج تأكيد المعلم)"
          : "تقييم معياري محلي حتمي (يحتاج تأكيد المعلم)",
      createdAt: d.createdAt,
    }));
  }, [detailQuery.data]);

  const invalidateActive = useCallback(async () => {
    await Promise.all([
      utils.omr.listAssessments.invalidate(),
      effectiveAssessmentId
        ? utils.omr.getAssessment.invalidate({ assessmentId: effectiveAssessmentId })
        : Promise.resolve(),
      effectiveAssessmentId
        ? utils.omr.itemAnalysis.invalidate({ assessmentId: effectiveAssessmentId })
        : Promise.resolve(),
    ]);
  }, [utils, effectiveAssessmentId]);

  const handleCreateAssessment = async (payload: OmrCreateAssessmentPayload) => {
    try {
      const created = await createAssessmentMut.mutateAsync(payload);
      setSelectedAssessmentId(created.id);
      await utils.omr.listAssessments.invalidate();
      toast.success("تم حفظ الاختبار بنجاح — يمكنك الآن تنزيل ورقة التظليل PDF أو بدء المسح.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر إنشاء الاختبار.");
    }
  };

  const handleDownloadSheetPdf = async (params: {
    assessmentId: number;
    studentCode?: string;
    studentName?: string;
  }) => {
    try {
      const res = await generatePdfMut.mutateAsync({
        assessmentId: params.assessmentId,
        studentCode: params.studentCode,
        studentName: params.studentName,
        numeralMode: numeralMode === "arabic_indic" ? "arabic" : "western",
      });
      downloadBase64Pdf(res.base64Pdf, res.filename);
      toast.success("تم توليد وتنزيل ورقة التظليل العربية RTL بنجاح.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر توليد ورقة التظليل PDF.");
    }
  };

  const handleSyncSubmissions = async (payloads: OmrIngestSubmissionInput[]) => {
    if (!activeAssessment || payloads.length === 0) {
      return { syncedKeys: [], failed: [] };
    }
    try {
      // Double-verify PDPL zero-image invariant right at network boundary
      const safeBatch = payloads.map((p) =>
        sanitizeScanSubmissionForCloud(
          {
            idempotencyKey: p.idempotencyKey,
            assessmentId: p.assessmentId,
            studentCode: p.studentCode,
            studentName: p.studentName,
            formCode: p.formCode,
            sheetNonce: p.sheetNonce,
            meanConfidence: p.meanConfidence,
            answers: p.answers,
            createdAt: p.scannedAt ?? new Date().toISOString(),
            syncStatus: "pending",
          },
          { replaceExisting: p.replaceExisting },
        ),
      );

      await ingestBatchMut.mutateAsync({
        assessmentId: activeAssessment.id,
        submissions: safeBatch,
      });
      await invalidateActive();
      toast.success(
        `تمت مزامنة ${formatOmrCount(safeBatch.length, "sheet", numeralMode)} بنجاح (إجابات JSON فقط دون صور).`,
      );
      return {
        syncedKeys: safeBatch.map((s) => s.idempotencyKey),
        failed: [],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذرت المزامنة مع الخادم.";
      toast.error(message);
      return {
        syncedKeys: [],
        failed: payloads.map((p) => ({ key: p.idempotencyKey, message })),
      };
    }
  };

  const handleResolveHitl = async (params: {
    submissionId: number;
    overrides: OmrHitlOverride[];
    markVerified: boolean;
  }) => {
    try {
      await resolveHitlMut.mutateAsync(params);
      await invalidateActive();
      toast.success("تم اعتماد قرارات التحقق البشري وتحديث الدرجة في سجل التدقيق.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ قرارات المراجعة.");
    }
  };

  const handleUpdateKeyAndRegrade = async (params: {
    assessmentId: number;
    answerKey: OmrQuestionKey[];
  }) => {
    try {
      const res = await updateKeyMut.mutateAsync({
        assessmentId: params.assessmentId,
        answerKey: params.answerKey,
      });
      await invalidateActive();
      toast.success(
        `تم تحديث المفتاح وإعادة تصحيح ${formatOmrCount(res.regradedCount, "sheet", numeralMode)} ذرّيًا!`,
      );
      return { regradedCount: res.regradedCount, durationMs: res.durationMs };
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث مفتاح الإجابة.");
    }
  };

  const handleLinkDiagnosticPair = async (params: {
    assessmentId: number;
    phase: OmrDiagnosticPhase;
    diagnosticPairId?: number | null;
    createNewPairTitle?: string;
  }) => {
    try {
      await linkDiagMut.mutateAsync(params);
      await invalidateActive();
      toast.success("تم ربط نتائج الاختبار بوحدة أزواج التشخيص DIAG-PAIR بنجاح.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر ربط زوج التشخيص.");
    }
  };

  const handleSuggestEssay = async (params: {
    assessmentId: number;
    studentCode: string;
    questionNumber: number;
    questionPromptAr: string;
    modelAnswerAr?: string;
    studentResponseText: string;
    rubricCriteria: OmrEssayRubricCriterion[];
  }): Promise<OmrEssayDraftView | null> => {
    try {
      const created = await essaySuggestMut.mutateAsync(params);
      await invalidateActive();
      toast.info("تم إنشاء مسودة تقييم بالمعايير — راجع الدرجات وأكّد الاعتماد لحفظها نهائيًا.");
      return {
        id: created.id,
        assessmentId: created.assessmentId,
        submissionId: created.submissionId,
        studentCode: created.studentCode,
        questionNumber: created.questionNumber,
        questionPromptAr: created.questionPromptAr,
        studentResponseText: created.studentResponseText,
        rubricCriteria: created.rubricCriteria,
        criterionScores: created.criterionScores,
        suggestedScore: created.suggestedScore,
        maxScore: created.maxScore,
        finalScore: created.finalScore,
        feedbackDraftAr: created.feedbackAr,
        teacherNoteAr: created.teacherNoteAr,
        status: created.status,
        teacherConfirmed: created.teacherConfirmed,
        providerLabelAr:
          created.source === "ai_router_2026"
            ? "مسودة بالذكاء الاصطناعي (تحتاج تأكيد المعلم)"
            : "تقييم معياري محلي حتمي (يحتاج تأكيد المعلم)",
        createdAt: created.createdAt,
      };
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر توليد مسودة تصحيح المقالي.");
      return null;
    }
  };

  const handleConfirmEssay = async (params: {
    draftId: number;
    teacherConfirmed: boolean;
    finalScore: number;
    criterionScores: OmrEssayCriterionScore[];
    teacherNoteAr?: string;
  }) => {
    try {
      await essayConfirmMut.mutateAsync(params);
      await invalidateActive();
      toast.success("تم اعتماد الدرجة النهائية بتأكيد المعلم بنجاح.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ اعتماد المعلم.");
    }
  };

  const pendingQueueCount = queuedRecords.filter(
    (item) => item.syncStatus === "pending" || item.syncStatus === "failed",
  ).length;
  const pendingHitlCount = submissions.filter(
    (s) => s.status === "needs_review" || s.flaggedQuestions.length > 0,
  ).length;

  // Accessible RTL tablist keyboard navigation (Modern Web Guidance: tabs)
  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const count = OMR_STUDIO_TABS.length;
    let nextIdx: number | null = null;
    // In RTL, ArrowLeft advances visually to the next tab, ArrowRight moves back
    if (e.key === "ArrowLeft") nextIdx = (idx + 1) % count;
    else if (e.key === "ArrowRight") nextIdx = (idx - 1 + count) % count;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = count - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = OMR_STUDIO_TABS[nextIdx];
      if (targetTab) {
        setActiveTab(targetTab.id);
        tabButtonRefs.current[nextIdx]?.focus();
      }
    }
  };

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="omr-studio-page"
      className="min-h-screen min-w-0 overflow-x-clip bg-[#F7F5EF] px-4 pt-16 pb-24 sm:px-6 lg:px-8 lg:pt-6"
      style={{ fontFamily: "'Tajawal', sans-serif" }}
    >
      <div className="mx-auto max-w-6xl min-w-0 space-y-5">
        {/* Luxury Saudi Emerald / Gold Hero Header */}
        <header className="rounded-3xl border border-[#0B4F4A]/20 bg-gradient-to-l from-[#063330] via-[#0B4F4A] to-[#0D5953] p-5 text-white shadow-md sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="flex min-w-0 items-start gap-3.5 md:flex-1">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#D4AF37]/45 bg-[#D4AF37]/15 text-[#F4D579]">
                <ScanLine className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#D4AF37]/45 bg-[#D4AF37]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#F7E39C]">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    SERS-OMR · صحّح الذكي
                  </span>
                  <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-50">
                    متوافق مع دليل الاختبارات 2025م
                  </span>
                </div>
                <h1 className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">
                  استوديو التصحيح الآلي بالكاميرا وتحليل الفقرات
                </h1>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-emerald-50/90 sm:text-sm">
                  {formatOmrText(
                    "أوراق تظليل عربية RTL مع رمز QR، مسح محلي 100% بلا رفع صور للسحابة، مراجعة فورية للفقرات الملتبسة، تحليل سيكومتري KS-10، ومساعد تصحيح مقالي بتأكيد المعلم.",
                    numeralMode,
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              <Link
                href="/studio"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/20"
              >
                <span>استوديو المعلم</span>
                <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          {/* Quick companion tools strip */}
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/15 pt-3 text-xs">
            <span className="text-emerald-100/80 font-bold">أدوات التدريس المتكاملة:</span>
            <Link
              href="/teaching/qudrat"
              className="inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/35 bg-white/10 px-2.5 py-1 font-bold text-[#FBE8A6] hover:bg-white/20"
            >
              <span>خطط القدرات والتحصيلي</span>
              <ArrowUpLeft className="h-3 w-3" aria-hidden="true" />
            </Link>
            <Link
              href="/teaching/class-tools"
              className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 font-bold text-white hover:bg-white/20"
            >
              <span>أدوات الحصة التفاعلية</span>
              <ArrowUpLeft className="h-3 w-3" aria-hidden="true" />
            </Link>
            <Link
              href="/modules/diagnostics"
              className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 font-bold text-white hover:bg-white/20"
            >
              <span>أزواج التشخيص DIAG-PAIR</span>
              <ArrowUpLeft className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
        </header>

        {/* PDPL 100% Local Processing Shield */}
        <PdplLocalShieldBanner
          numeralMode={numeralMode}
          isOnline={isOnline}
          pendingQueueCount={pendingQueueCount}
        />

        {!isAuthenticated && (
          <div
            data-testid="omr-guest-signin-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D4AF37]/45 bg-[#FFFDF7] px-4 py-3 text-xs text-[#063330]"
          >
            <p className="font-bold">
              أنت تتصفح استوديو التصحيح في وضع المعاينة المحلية. سجّل الدخول لحفظ الاختبارات وتوليد أوراق PDF ومزامنة نتائج DIAG-PAIR.
            </p>
            <Link
              href="/login?returnTo=%2Fteaching%2Fomr"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0B4F4A] px-4 text-xs font-black text-white shadow-sm hover:bg-[#063330]"
            >
              <span>تسجيل الدخول</span>
              <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        )}

        {/* Single-row scrollable accessible Tablist (Modern Web Guidance: tabs) */}
        <div className="rounded-2xl border border-[#B7CEB8] bg-white p-1.5 shadow-sm">
          <div
            role="tablist"
            aria-label="أقسام استوديو التصحيح الآلي SERS-OMR"
            className="flex items-center gap-1 overflow-x-auto scroll-smooth"
          >
            {OMR_STUDIO_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              const badgeCount =
                tab.id === "scanner"
                  ? pendingQueueCount
                  : tab.id === "hitl"
                    ? pendingHitlCount
                    : 0;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  id={`omr-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B4F4A] sm:text-sm ${
                    selected
                      ? "bg-[#F2F8F5] text-[#063330] after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#0B4F4A]"
                      : "text-[#2D4541] hover:bg-slate-50"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-[#0B4F4A]" aria-hidden="true" />
                  <span className="whitespace-nowrap">{tab.labelAr}</span>
                  {badgeCount > 0 && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-[#D4AF37] px-1.5 py-0.5 text-[10px] font-black text-[#1A1404]">
                      {formatOmrNumber(badgeCount, numeralMode)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active TabPanel */}
        <div
          role="tabpanel"
          aria-labelledby={`omr-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "builder" && (
            <SheetBuilderTab
              numeralMode={numeralMode}
              assessments={assessmentSummaries}
              activeAssessment={activeAssessment}
              onSelectAssessment={setSelectedAssessmentId}
              onCreateAssessment={handleCreateAssessment}
              onDownloadSheetPdf={handleDownloadSheetPdf}
              isCreating={createAssessmentMut.isPending}
              isDownloadingPdf={generatePdfMut.isPending}
              isAuthenticated={isAuthenticated}
            />
          )}

          {activeTab === "scanner" && (
            <LocalScannerTab
              numeralMode={numeralMode}
              activeAssessment={activeAssessment}
              isOnline={isOnline}
              offlineQueue={offlineQueue}
              queuedRecords={queuedRecords}
              onQueueChanged={refreshOfflineQueue}
              onSyncSubmissions={handleSyncSubmissions}
              isSyncing={ingestBatchMut.isPending}
              isAuthenticated={isAuthenticated}
            />
          )}

          {activeTab === "hitl" && (
            <HitlReviewTab
              numeralMode={numeralMode}
              activeAssessment={activeAssessment}
              submissions={submissions}
              onResolveHitl={handleResolveHitl}
              onUpdateKeyAndRegrade={handleUpdateKeyAndRegrade}
              isResolving={resolveHitlMut.isPending}
              isRegrading={updateKeyMut.isPending}
            />
          )}

          {activeTab === "analysis" && (
            <ItemAnalysisTab
              numeralMode={numeralMode}
              activeAssessment={activeAssessment}
              report={analysisQuery.data ?? null}
              isLoading={analysisQuery.isLoading || analysisQuery.isFetching}
              onRefresh={() => void analysisQuery.refetch()}
              onLinkDiagnosticPair={handleLinkDiagnosticPair}
              isLinkingDiag={linkDiagMut.isPending}
            />
          )}

          {activeTab === "essay" && (
            <EssayAssistTab
              numeralMode={numeralMode}
              activeAssessment={activeAssessment}
              drafts={essayDrafts}
              onSuggestEssay={handleSuggestEssay}
              onConfirmEssay={handleConfirmEssay}
              isSuggesting={essaySuggestMut.isPending}
              isConfirming={essayConfirmMut.isPending}
            />
          )}
        </div>
      </div>
    </main>
  );
}

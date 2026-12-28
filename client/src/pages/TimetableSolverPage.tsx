/**
 * SERS v8.2-S11 — 5-Track Saudi High School Timetable Solver Studio (`/support/timetable-solver`)
 * (`CSP + 6×1 Kempe-Chain + LNS` in `worker_threads` + Mid-Term Repair >= 95% + Care Cards PDPL)
 *
 * 5 Keyboard-Accessible Single-Row Scrollable RTL Tabs (ArrowLeft / ArrowRight / Home / End):
 *   1. المولد الذكي للمسارات الـ 5 (CSP + LNS)
 *   2. محرر التبديل المتراكم (6×1 Kempe-Chain)
 *   3. ترميم منتصف الفصل (≥ 95% ثبات)
 *   4. بطاقات الرعاية (Care Cards — خصوصية تامة)
 *   5. سجل التشغيلات وتصدير PDF
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Building2,
  Cpu,
  GitBranch,
  HeartHandshake,
  History,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SAUDI_HS_TRACK_CODES,
  buildSample5TrackHighSchoolProblem,
  type ActivityScheduleMode,
  type CareCardPriorityLevel,
  type CareCardRuleCode,
  type SaudiHsTrackCode,
  type SolvedTimetableSlot,
  type SolverRunKind,
} from "@shared/hs-tracks-solver-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  SolverGeneratorTab,
  type SolverGeneratorFormSubmission,
} from "@/components/solver/SolverGeneratorTab";
import { SolverKempeGridTab } from "@/components/solver/SolverKempeGridTab";
import {
  SolverMidTermRepairTab,
  type MidTermRepairSubmission,
} from "@/components/solver/SolverMidTermRepairTab";
import {
  SolverCareCardsTab,
  type SaveCareCardSubmission,
} from "@/components/solver/SolverCareCardsTab";
import { SolverHistoryPdfTab } from "@/components/solver/SolverHistoryPdfTab";
import {
  formatPercentAr,
  formatSolverNumber,
  formatSolverText,
  isCareCardDiagnosisBlockedError,
  isSolverAdminForbiddenError,
  triggerSolverBase64Download,
} from "@/components/solver/solver-formatters";
import type {
  CareCardRecordView,
  KempePreviewResultView,
  MidTermRepairView,
  SolverRunDetailView,
  SolverRunSummaryView,
  SolverTabId,
} from "@/components/solver/solver-ui-types";

export interface SolverTabDef {
  readonly id: SolverTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const TIMETABLE_SOLVER_TABS: readonly SolverTabDef[] = [
  { id: "generator", labelAr: "المولد الذكي للمسارات الـ 5 (CSP + LNS)", icon: Cpu },
  { id: "kempe", labelAr: "محرر التبديل المتراكم (6×1 Kempe-Chain)", icon: GitBranch },
  { id: "midterm", labelAr: "ترميم منتصف الفصل (≥ 95% ثبات)", icon: Wrench },
  { id: "care-cards", labelAr: "بطاقات الرعاية (Care Cards — خصوصية تامة)", icon: HeartHandshake },
  { id: "history", labelAr: "سجل التشغيلات وتصدير PDF", icon: History },
] as const;

function readInitialSolverTab(): SolverTabId {
  if (typeof window === "undefined") return "generator";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "generator" ||
    tab === "kempe" ||
    tab === "midterm" ||
    tab === "care-cards" ||
    tab === "history"
  ) {
    return tab;
  }
  return "generator";
}

function normalizeTracksList(raw: unknown): SaudiHsTrackCode[] {
  if (!Array.isArray(raw)) return [...SAUDI_HS_TRACK_CODES];
  const valid = raw.filter((item): item is SaudiHsTrackCode =>
    typeof item === "string" && (SAUDI_HS_TRACK_CODES as readonly string[]).includes(item),
  );
  return valid.length > 0 ? valid : [...SAUDI_HS_TRACK_CODES];
}

function normalizeRunSummary(raw: Record<string, unknown>): SolverRunSummaryView {
  const inputSummary = (raw.inputSummaryJson ?? {}) as Record<string, unknown>;
  const slotsArr = Array.isArray(raw.resultSlotsJson) ? raw.resultSlotsJson : [];
  const slotCount =
    typeof inputSummary.totalSlots === "number"
      ? inputSummary.totalSlots
      : typeof raw.slotCount === "number"
        ? raw.slotCount
        : slotsArr.length;
  const classCount =
    typeof inputSummary.classCount === "number"
      ? inputSummary.classCount
      : typeof raw.classCount === "number"
        ? raw.classCount
        : 0;
  const teacherCount =
    typeof inputSummary.teacherCount === "number"
      ? inputSummary.teacherCount
      : typeof raw.teacherCount === "number"
        ? raw.teacherCount
        : 0;

  return {
    id: Number(raw.id ?? 0),
    titleAr: String(raw.titleAr ?? "جدول المسارات الثانوية"),
    runKind: (raw.runKind === "midterm_repair" ? "midterm_repair" : "generate") as SolverRunKind,
    activityMode: (raw.activityMode === "without_activity"
      ? "without_activity"
      : "with_activity") as ActivityScheduleMode,
    tracksEnabled: normalizeTracksList(raw.tracks ?? raw.tracksJson),
    fairnessScore100: Number(raw.fairnessScore100 ?? 0),
    initialFairnessScore100:
      typeof inputSummary.initialFairnessScore100 === "number"
        ? inputSummary.initialFairnessScore100
        : null,
    hardConflictsCount: Number(raw.hardConflictsCount ?? 0),
    preserveRatioPct:
      raw.preserveRatioPct != null && Number.isFinite(Number(raw.preserveRatioPct))
        ? Number(raw.preserveRatioPct)
        : null,
    floorSwitchesCount: Number(raw.floorSwitchesCount ?? 0),
    elapsedMs: Number(raw.elapsedMs ?? 0),
    publishedTimetableId:
      raw.publishedTimetableId != null ? Number(raw.publishedTimetableId) : null,
    createdAtIso:
      typeof raw.createdAtIso === "string" && raw.createdAtIso
        ? raw.createdAtIso
        : raw.createdAt instanceof Date
          ? raw.createdAt.toISOString()
          : String(raw.createdAt ?? new Date().toISOString()),
    slotCount,
    classCount,
    teacherCount,
  };
}

export default function TimetableSolverPage() {
  const [activeTab, setActiveTab] = useState<SolverTabId>(readInitialSolverTab);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [latestRunDetail, setLatestRunDetail] = useState<SolverRunDetailView | null>(null);
  const [kempePreview, setKempePreview] = useState<KempePreviewResultView | null>(null);
  const [midTermRepairView, setMidTermRepairView] = useState<MidTermRepairView | null>(null);
  const [adminForbiddenMessage, setAdminForbiddenMessage] = useState<string | null>(null);
  const [careDiagnosisBlockedMsg, setCareDiagnosisBlockedMsg] = useState<string | null>(null);
  const [deletingCardId, setDeletingCardId] = useState<number | null>(null);
  const [exportingRunId, setExportingRunId] = useState<number | null>(null);
  const [publishingRunId, setPublishingRunId] = useState<number | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title =
      "المولد الخوارزمي لجداول المسارات الـ 5 والتبديل المتراكم (CSP + Kempe + LNS) | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const needsSchoolSelection = orgs.length > 1 && selectedOrgId === undefined;
  const activeOrgId = selectedOrgId ?? (orgs.length === 1 ? orgs[0]?.id : undefined);
  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة الثانوية";
  const hasOrg = Boolean(activeOrgId);

  // Public presets query
  const presetsQuery = trpc.timetableSolver.getTrackPresets.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Org-scoped live queries
  const runsQuery = trpc.timetableSolver.listSolverRuns.useQuery(
    { organizationId: activeOrgId, limit: 30 },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const runs: SolverRunSummaryView[] = useMemo(() => {
    const rawRuns = runsQuery.data?.runs ?? [];
    return rawRuns.map((r) => normalizeRunSummary(r as unknown as Record<string, unknown>));
  }, [runsQuery.data]);

  const effectiveRunId = selectedRunId ?? runs[0]?.id ?? null;

  const runDetailQuery = trpc.timetableSolver.getSolverRun.useQuery(
    { organizationId: activeOrgId, runId: effectiveRunId! },
    {
      enabled: hasOrg && effectiveRunId != null && effectiveRunId > 0,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const careCardsQuery = trpc.timetableSolver.listCareCards.useQuery(
    { organizationId: activeOrgId, includeInactive: true },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  useEffect(() => {
    if (careCardsQuery.error && isSolverAdminForbiddenError(careCardsQuery.error)) {
      setAdminForbiddenMessage(careCardsQuery.error.message);
    } else if (!careCardsQuery.error) {
      setAdminForbiddenMessage(null);
    }
  }, [careCardsQuery.error]);

  // Live mutations
  const solveMut = trpc.timetableSolver.solveSchoolTimetable.useMutation();
  const kempeMut = trpc.timetableSolver.applyKempeSwap.useMutation();
  const repairMut = trpc.timetableSolver.repairMidTermTimetable.useMutation();
  const publishMut = trpc.timetableSolver.publishSolverRun.useMutation();
  const saveCareCardMut = trpc.timetableSolver.saveCareCard.useMutation();
  const deleteCareCardMut = trpc.timetableSolver.deleteCareCard.useMutation();
  const exportPdfMut = trpc.timetableSolver.exportSolvedSchedulePdf.useMutation();

  // Merge latest mutation detail or fetched getSolverRun detail cleanly
  const activeRunDetail: SolverRunDetailView | null = useMemo(() => {
    if (latestRunDetail && (effectiveRunId == null || latestRunDetail.id === effectiveRunId)) {
      return latestRunDetail;
    }
    const fetched = runDetailQuery.data;
    if (!fetched?.run) return null;
    const summary = normalizeRunSummary(fetched.run as unknown as Record<string, unknown>);
    const slots = (fetched.slots ?? []) as SolvedTimetableSlot[];
    return {
      ...summary,
      slotCount: slots.length || summary.slotCount,
      slots,
      fairnessReport: fetched.fairnessReport ?? null,
      floorMetrics: fetched.floorMetrics ?? null,
      plcSlots: fetched.plcSlots ?? [],
      constraintAudit: fetched.constraintAudit ?? [],
      diagnosticsAr: fetched.diagnosticsAr ?? [],
      diffSummary: (fetched.diffSummary ?? null) as SolverRunDetailView["diffSummary"],
    };
  }, [latestRunDetail, effectiveRunId, runDetailQuery.data]);

  const careCardViews: CareCardRecordView[] = useMemo(() => {
    const rawCards = careCardsQuery.data?.cards ?? [];
    return rawCards.map((c) => ({
      id: c.id,
      teacherKey: c.teacherKey,
      teacherNameAr: c.teacherNameAr,
      ruleCode: c.ruleCode as CareCardRuleCode,
      ruleLabelAr: c.ruleLabelAr,
      priorityLevel: c.priorityLevel as CareCardPriorityLevel,
      operationalNoteAr: c.operationalNoteAr ?? null,
      isActive: Boolean(c.isActive),
      createdAtIso: String(c.createdAtIso ?? ""),
    }));
  }, [careCardsQuery.data]);

  const teacherSuggestions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of activeRunDetail?.slots ?? []) {
      if (s.isActivitySlot) continue;
      if (!map.has(s.teacherKey)) map.set(s.teacherKey, s.teacherName);
    }
    const presetTeachers = presetsQuery.data?.sampleProblem?.teachers ?? [];
    for (const t of presetTeachers) {
      if (!map.has(t.key)) map.set(t.key, t.nameAr);
    }
    return Array.from(map.entries()).map(([key, nameAr]) => ({ key, nameAr }));
  }, [activeRunDetail, presetsQuery.data]);

  // Keyboard-accessible RTL tab navigation (ArrowLeft / ArrowRight / Home / End)
  const selectTabWithScroll = (index: number) => {
    const target = TIMETABLE_SOLVER_TABS[index];
    if (!target) return;
    setActiveTab(target.id);
    const btn = tabButtonRefs.current[index];
    btn?.focus();
    btn?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    const total = TIMETABLE_SOLVER_TABS.length;
    // In RTL, ArrowLeft advances forward (next tab), ArrowRight moves backward (prev tab)
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      selectTabWithScroll((currentIdx + 1) % total);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      selectTabWithScroll((currentIdx - 1 + total) % total);
    } else if (e.key === "Home") {
      e.preventDefault();
      selectTabWithScroll(0);
    } else if (e.key === "End") {
      e.preventDefault();
      selectTabWithScroll(total - 1);
    }
  };

  // Handlers
  async function handleRunSolver(form: SolverGeneratorFormSubmission) {
    if (!activeOrgId) {
      toast.error("يُرجى اختيار المدرسة أولًا.");
      return;
    }
    setAdminForbiddenMessage(null);
    try {
      const problem = buildSample5TrackHighSchoolProblem({
        tracks: form.tracks,
        classesPerTrack: form.classesPerTrack,
        activityMode: form.activityMode,
        activitySlot: form.activitySlot,
        includeCareCards: form.includeCareCards,
        includePlcGroups: form.includePlcGroups,
        includeMakmalTeacher: form.includeMakmalTeacher,
        optimizationBudgetMs: form.optimizationBudgetMs,
        seed: form.seed,
      });
      problem.titleAr = form.titleAr;

      const res = await solveMut.mutateAsync({
        organizationId: activeOrgId,
        problem,
        includeOrgCareCards: form.includeCareCards,
      });

      const summary = normalizeRunSummary(res.run as unknown as Record<string, unknown>);
      const detail: SolverRunDetailView = {
        ...summary,
        activitySlot: res.result.activitySlot,
        initialFairnessScore100: res.result.initialFairnessScore100,
        slots: [...res.slots],
        fairnessReport: res.fairnessReport,
        floorMetrics: res.floorMetrics,
        plcSlots: [...res.plcSlots],
        constraintAudit: [...res.constraintAudit],
        diagnosticsAr: [...res.diagnosticsAr],
        executedInWorker: res.result.stats.executedInWorker,
        slotCount: res.slots.length,
        classCount: res.result.stats.classCount,
        teacherCount: res.result.stats.teacherCount,
      };
      setSelectedRunId(detail.id);
      setLatestRunDetail(detail);
      setKempePreview(null);
      toast.success(
        `تم توليد الجدول بنجاح — شهادة العدالة ${formatSolverNumber(res.fairnessScore100, numeralMode)}/100 وصفر تعارضات صلبة.`,
      );
      await runsQuery.refetch();
    } catch (err: unknown) {
      if (isSolverAdminForbiddenError(err)) {
        const msg = err instanceof Error ? err.message : "الوصول محصور لمدير المدرسة أو الوكيل.";
        setAdminForbiddenMessage(msg);
        toast.error(msg);
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر تشغيل المولد الخوارزمي.");
    }
  }

  async function handleRunKempeSwap(input: {
    runId: number;
    sourceSlotId: string;
    targetDayOfWeek: number;
    targetPeriodIndex: number;
    commit: boolean;
  }) {
    if (!activeOrgId) return;
    try {
      const res = await kempeMut.mutateAsync({
        organizationId: activeOrgId,
        runId: input.runId,
        sourceSlotId: input.sourceSlotId,
        targetDayOfWeek: input.targetDayOfWeek,
        targetPeriodIndex: input.targetPeriodIndex,
        commit: input.commit,
      });
      setKempePreview({
        runId: input.runId,
        sourceSlotId: input.sourceSlotId,
        targetDayOfWeek: input.targetDayOfWeek,
        targetPeriodIndex: input.targetPeriodIndex,
        committed: res.committed,
        output: res.result,
      });

      if (res.committed && res.ok) {
        setLatestRunDetail((prev) =>
          prev && prev.id === input.runId
            ? {
                ...prev,
                slots: [...res.updatedSlots],
                fairnessScore100: res.afterFairnessScore100,
                fairnessReport: res.result.fairnessReport,
              }
            : prev,
        );
        toast.success(`تم اعتماد سلسلة Kempe (${formatSolverNumber(res.chainLength, numeralMode)} خطوات) بنجاح.`);
        await Promise.all([runsQuery.refetch(), runDetailQuery.refetch()]);
      } else if (!res.ok) {
        toast.warning(res.failureReasonAr ?? "تعذر إيجاد سلسلة تبديل بلا تعارض للخانة المختارة.");
      } else {
        toast.info(`معاينة سلسلة Kempe جاهزة (${formatSolverNumber(res.chainLength, numeralMode)} خطوات).`);
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تنفيذ التبديل المتراكم.");
    }
  }

  async function handleRunMidTermRepair(input: MidTermRepairSubmission) {
    if (!activeOrgId) return;
    try {
      const res = await repairMut.mutateAsync({
        organizationId: activeOrgId,
        baseRunId: input.baseRunId,
        titleAr: input.titleAr,
        changeKind: input.changeKind,
        teacherTransfer: input.teacherTransfer,
        newActivityMode: input.newActivityMode,
        newActivitySlot: input.newActivitySlot,
        addedCareCards: input.addedCareCards,
        blockedTeacherSlots: input.blockedTeacherSlots,
        includeOrgCareCards: true,
      });

      const repairedSummary = normalizeRunSummary(res.run as unknown as Record<string, unknown>);
      setMidTermRepairView({
        runId: repairedSummary.id,
        baseRunId: input.baseRunId,
        output: res.result,
      });
      setSelectedRunId(repairedSummary.id);
      setLatestRunDetail({
        ...repairedSummary,
        slots: [...res.slots],
        fairnessReport: res.fairnessReport,
        floorMetrics: res.floorMetrics,
        slotCount: res.slots.length,
      });
      toast.success(
        `اكتمل ترميم منتصف الفصل بنسبة ثبات ${formatPercentAr(res.preserveRatioPct, numeralMode)}!`,
      );
      await runsQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تنفيذ ترميم منتصف الفصل.");
    }
  }

  async function handlePublishRun(runId: number) {
    if (!activeOrgId) return;
    setPublishingRunId(runId);
    try {
      const res = await publishMut.mutateAsync({
        organizationId: activeOrgId,
        runId,
        activate: true,
      });
      setLatestRunDetail((prev) =>
        prev && prev.id === runId ? { ...prev, publishedTimetableId: res.timetableId } : prev,
      );
      toast.success(
        `تم اعتماد ونشر الجدول في جدول المدرسة النشط (#${formatSolverNumber(res.timetableId, numeralMode)}) — جاهز فورًا للانتظار العادل والكشك!`,
      );
      await Promise.all([runsQuery.refetch(), runDetailQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر اعتماد ونشر الجدول.");
    } finally {
      setPublishingRunId(null);
    }
  }

  async function handleSaveCareCard(input: SaveCareCardSubmission) {
    if (!activeOrgId) return;
    setCareDiagnosisBlockedMsg(null);
    try {
      await saveCareCardMut.mutateAsync({
        organizationId: activeOrgId,
        teacherKey: input.teacherKey,
        teacherNameAr: input.teacherNameAr,
        ruleCode: input.ruleCode,
        priorityLevel: input.priorityLevel,
        operationalNoteAr: input.operationalNoteAr,
        isActive: input.isActive,
      });
      toast.success("تم حفظ بطاقة الرعاية التشغيلية بنجاح (خصوصية PDPL تامة).");
      await careCardsQuery.refetch();
    } catch (err: unknown) {
      if (isCareCardDiagnosisBlockedError(err)) {
        const msg =
          err instanceof Error
            ? err.message
            : "يُحظر إدخال أي تشخيص طبي أو حالة صحية في بطاقات الرعاية وفق نظام PDPL.";
        setCareDiagnosisBlockedMsg(msg);
        toast.error(msg);
        return;
      }
      if (isSolverAdminForbiddenError(err)) {
        const msg = err instanceof Error ? err.message : "الوصول محصور لمدير المدرسة أو الوكيل.";
        setAdminForbiddenMessage(msg);
        toast.error(msg);
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر حفظ بطاقة الرعاية.");
    }
  }

  async function handleToggleCardActive(card: CareCardRecordView) {
    if (!activeOrgId) return;
    try {
      await saveCareCardMut.mutateAsync({
        organizationId: activeOrgId,
        id: card.id,
        teacherKey: card.teacherKey,
        teacherNameAr: card.teacherNameAr,
        ruleCode: card.ruleCode,
        ruleLabelAr: card.ruleLabelAr,
        priorityLevel: card.priorityLevel,
        operationalNoteAr: card.operationalNoteAr ?? undefined,
        isActive: !card.isActive,
      });
      toast.success(!card.isActive ? "تم تفعيل بطاقة الرعاية." : "تم تعليق بطاقة الرعاية مؤقتًا.");
      await careCardsQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث حالة بطاقة الرعاية.");
    }
  }

  async function handleDeleteCareCard(careCardId: number) {
    if (!activeOrgId) return;
    setDeletingCardId(careCardId);
    try {
      await deleteCareCardMut.mutateAsync({ organizationId: activeOrgId, careCardId });
      toast.success("تم حذف بطاقة الرعاية.");
      await careCardsQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حذف بطاقة الرعاية.");
    } finally {
      setDeletingCardId(null);
    }
  }

  async function handleExportRunPdf(input: {
    runId: number;
    viewMode: "master" | "class" | "teacher";
  }) {
    if (!activeOrgId) return;
    setExportingRunId(input.runId);
    try {
      const res = await exportPdfMut.mutateAsync({
        organizationId: activeOrgId,
        runId: input.runId,
        viewMode: input.viewMode,
        numeralMode,
      });
      triggerSolverBase64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success("تم توليد وتنزيل جدول المسارات وشهادة العدالة PDF بنجاح.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تصدير ملف PDF.");
    } finally {
      setExportingRunId(null);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="timetable-solver-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  المولد الخوارزمي لمسارات الثانوي الـ {formatSolverNumber(5, numeralMode)} (Mode B)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  CSP + 6×1 Kempe + LNS · ثبات ≥ {formatSolverNumber(95, numeralMode)}٪ · KS-10
                </span>
              </div>

              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                مولّد جداول المسارات الـ {formatSolverNumber(5, numeralMode)} والتبديل المتراكم — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                بناء حتمي متكامل لخمسة مسارات ثانوية سعودية في خيط مستقل مع شهادة العدالة من {formatSolverNumber(100, numeralMode)}، محرر تبديل متراكم 6×1 Kempe-Chain، ترميم منتصف الفصل بنسبة ثبات لا تقل عن {formatSolverNumber(95, numeralMode)}٪، بطاقات رعاية غير طبية وفق PDPL، ونشر فوري لجدول المدرسة النشط.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />

              {orgs.length > 0 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                  <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  <select
                    aria-label="اختيار المدرسة"
                    value={activeOrgId ?? ""}
                    onChange={(e) => {
                      setSelectedOrgId(Number(e.target.value) || undefined);
                      setSelectedRunId(null);
                      setLatestRunDetail(null);
                      setKempePreview(null);
                      setMidTermRepairView(null);
                    }}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                  >
                    {orgs.length > 1 && <option value="">اختر المدرسة...</option>}
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          {/* Live Hero KPI Ribbon */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">شهادة العدالة / ١٠٠</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {activeRunDetail
                  ? `${formatSolverNumber(activeRunDetail.fairnessScore100, numeralMode)}/100`
                  : "—"}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">التعارضات الصلبة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {activeRunDetail ? formatSolverNumber(activeRunDetail.hardConflictsCount, numeralMode) : "٠"}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">بطاقات الرعاية النشطة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatSolverNumber(careCardViews.filter((c) => c.isActive).length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">التشغيلات المحفوظة</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatSolverNumber(runs.length, numeralMode)}
              </p>
            </div>
          </div>

          <nav
            aria-label="روابط سريعة لمنظومة التوقيت والمدرسة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/timing"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/15 px-3 text-[#F3DFA2] transition hover:bg-white/25"
            >
              العودة إلى منظومة التوقيت والانتظار العادل (SCH-TIMING)
            </Link>
            <Link
              href="/support/health"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              الصحة المدرسية (SCH-HEALTH)
            </Link>
            <Link
              href="/official-forms"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              استوديو الوثائق الذكية
            </Link>
          </nav>
        </header>

        {/* Multi-School Selection Guard */}
        {needsSchoolSelection && (
          <section
            role="status"
            aria-label="يلزم اختيار المدرسة"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
          >
            <p className="font-black">
              لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه لعزل الجداول وبطاقات الرعاية.
            </p>
          </section>
        )}

        {!orgsQuery.isLoading && orgs.length === 0 && (
          <section
            role="status"
            className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-700"
          >
            <p className="font-bold text-slate-950">لا توجد مدرسة مرتبطة بحسابك حاليًا.</p>
            <p className="mt-1 text-xs text-slate-600">
              يمكنك إنشاء مدرستك أو قبول دعوة العضوية من{" "}
              <Link href="/account" className="font-bold text-[#0D5C46] underline">
                صفحة الحساب والمدرسة
              </Link>
              .
            </p>
          </section>
        )}

        {/* 5 Keyboard-Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أقسام المولد الخوارزمي لجداول المسارات الـ 5"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {TIMETABLE_SOLVER_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`solver-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`solver-tab-${tab.id}`}
                  onClick={() => selectTabWithScroll(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative inline-flex min-h-11 shrink-0 [scroll-snap-align:start] items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#F3DFA2]"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isSelected ? "text-[#F3DFA2]" : "text-slate-500"}`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">{formatSolverText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`solver-panel-${activeTab}`}
          aria-labelledby={`solver-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "generator" && (
            <SolverGeneratorTab
              activeRun={activeRunDetail}
              activeCareCardsCount={careCardViews.filter((c) => c.isActive).length}
              numeralMode={numeralMode}
              isSolving={solveMut.isPending}
              isPublishing={publishMut.isPending}
              adminForbiddenMessage={adminForbiddenMessage}
              onRunSolver={handleRunSolver}
              onPublishRun={handlePublishRun}
              onOpenKempeGrid={(runId) => {
                setSelectedRunId(runId);
                setActiveTab("kempe");
              }}
            />
          )}

          {activeTab === "kempe" && (
            <SolverKempeGridTab
              runs={runs}
              activeRun={activeRunDetail}
              kempePreview={kempePreview}
              numeralMode={numeralMode}
              isPreviewing={kempeMut.isPending}
              isApplying={kempeMut.isPending}
              onSelectRun={(runId) => {
                setSelectedRunId(runId);
                setKempePreview(null);
              }}
              onRunKempeSwap={handleRunKempeSwap}
              onClearPreview={() => setKempePreview(null)}
            />
          )}

          {activeTab === "midterm" && (
            <SolverMidTermRepairTab
              runs={runs}
              activeRun={activeRunDetail}
              repairResult={midTermRepairView}
              numeralMode={numeralMode}
              isRepairing={repairMut.isPending}
              isPublishing={publishMut.isPending}
              onSelectBaseRun={(runId) => setSelectedRunId(runId)}
              onRunMidTermRepair={handleRunMidTermRepair}
              onPublishRun={handlePublishRun}
            />
          )}

          {activeTab === "care-cards" && (
            <SolverCareCardsTab
              cards={careCardViews}
              teacherSuggestions={teacherSuggestions}
              numeralMode={numeralMode}
              adminForbiddenMessage={adminForbiddenMessage}
              serverDiagnosisBlockedMessage={careDiagnosisBlockedMsg}
              isSaving={saveCareCardMut.isPending}
              deletingCardId={deletingCardId}
              onSaveCareCard={handleSaveCareCard}
              onToggleCardActive={handleToggleCardActive}
              onDeleteCareCard={handleDeleteCareCard}
            />
          )}

          {activeTab === "history" && (
            <SolverHistoryPdfTab
              runs={runs}
              selectedRunId={effectiveRunId}
              numeralMode={numeralMode}
              exportingRunId={exportingRunId}
              publishingRunId={publishingRunId}
              onSelectRunForKempe={(runId) => {
                setSelectedRunId(runId);
                setActiveTab("kempe");
              }}
              onPublishRun={handlePublishRun}
              onExportRunPdf={handleExportRunPdf}
            />
          )}
        </div>
      </div>
    </main>
  );
}

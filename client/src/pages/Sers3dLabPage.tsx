/**
 * SERS v8.3-S15 — 3D Interactive Classroom Lab (`/teaching/3d-lab`)
 *
 * Luxury Diriyah RTL classroom studio for Saudi K-12 procedural 3D models:
 *   - 8 Saudi K-12 models across 6 subjects with <= 4 MB / <= 50k triangles budgets
 *   - Lazy-loaded `<Sers3dViewport>` (`vendor-three` isolated, 0 KB on main entry)
 *   - 4-Tier Adaptive Quality Bar + Projector 28px+ High-Contrast Mode
 *   - Cache API Offline Classroom Pack (zero raw localStorage/sessionStorage)
 *   - Live WebGL Context-Loss < 300ms Recovery Benchmark
 *   - 4 Keyboard-Accessible Single-Row Scrollable RTL Tabs:
 *       1. جلسة الحصة وشاهد الأداء (D007) + بطاقة الخروج + تصدير PDF
 *       2. مشاهدي المحفوظة (draft -> teacher_approved -> classroom_ready)
 *       3. بوابة فحص أصول GLB (≤ 4 MB) + سجل الفحوصات
 *       4. مواءمة المنهج ودليل الحصة (معايير الأداء والتصدير)
 */
import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Activity,
  Award,
  BookOpen,
  Box,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Download,
  FileCheck2,
  FileDown,
  FolderKanban,
  Layers,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  WifiOff,
  XCircle,
} from "lucide-react";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  SERS_3D_CONTEXT_RECOVERY_SLA_MS,
  SERS_3D_DEFAULT_STANDARDS,
  SERS_3D_MAX_ASSET_BYTES,
  SERS_3D_MAX_TEXTURE_PX,
  SERS_3D_MAX_TRIANGLES,
  SERS_3D_MIN_EVIDENCE_DURATION_SECONDS,
  SERS_3D_MODELS_CATALOG,
  SERS_3D_QUALITY_TIER_LABELS_AR,
  SERS_3D_SUBJECT_LABELS_AR,
  getSers3dCatalogModelById,
  validateGlbAssetBudget,
  type Sers3dCatalogModel,
  type Sers3dCompressionCodec,
  type Sers3dQualityPreference,
  type Sers3dQualityTier,
  type Sers3dSceneStatus,
  type Sers3dSubjectCategory,
} from "@shared/v8-s15-3d-lab-contracts";
import type {
  Sers3dContextRecoveryReport,
  Sers3dTierResolvedInfo,
} from "@/components/lab3d/Sers3dViewport";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { AnimatedHeadlineSvg } from "@/components/sers-play/AnimatedHeadlineSvg";
import { trpc } from "@/lib/trpc";

const LazySers3dViewport = lazy(() => import("@/components/lab3d/Sers3dViewport"));

type Lab3dTabId = "session-d007" | "saved-scenes" | "glb-gate" | "curriculum-guide";
type SubjectFilterId = "all" | Sers3dSubjectCategory;

interface Lab3dTabDef {
  readonly id: Lab3dTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

const LAB3D_TABS: readonly Lab3dTabDef[] = [
  {
    id: "session-d007",
    labelAr: "جلسة الحصة وشاهد الأداء (D007)",
    icon: Award,
  },
  {
    id: "saved-scenes",
    labelAr: "مشاهدي المحفوظة",
    icon: FolderKanban,
  },
  {
    id: "glb-gate",
    labelAr: "بوابة فحص أصول GLB (≤ 4 MB)",
    icon: FileCheck2,
  },
  {
    id: "curriculum-guide",
    labelAr: "مواءمة المنهج ودليل الحصة",
    icon: BookOpen,
  },
] as const;

const SUBJECT_FILTER_PILLS: ReadonlyArray<{ id: SubjectFilterId; labelAr: string }> = [
  { id: "all", labelAr: "الكل" },
  { id: "biology", labelAr: "أحياء" },
  { id: "chemistry", labelAr: "كيمياء" },
  { id: "physics", labelAr: "فيزياء" },
  { id: "astronomy", labelAr: "فلك" },
  { id: "earth_science", labelAr: "علوم الأرض" },
  { id: "geometry", labelAr: "هندسة" },
];

const QUALITY_OPTIONS: ReadonlyArray<{
  id: Sers3dQualityPreference;
  labelAr: string;
  shortAr: string;
}> = [
  { id: "auto", labelAr: "تلقائي (تكيّفي)", shortAr: "تلقائي" },
  { id: "tier3_full_3d", labelAr: "ثلاثي أبعاد كامل", shortAr: "ثلاثي أبعاد كامل" },
  { id: "tier2_lite_3d", labelAr: "ثلاثي أبعاد خفيف", shortAr: "ثلاثي أبعاد خفيف" },
  { id: "tier1_interactive_svg", labelAr: "بديل SVG تفاعلي", shortAr: "بديل SVG تفاعلي" },
  { id: "tier0_static_print", labelAr: "طباعة عالية التباين", shortAr: "طباعة عالية التباين" },
];

const STANDARD_DESCRIPTIONS_AR: Record<string, string> = {
  "SA-TEACHER-PERF-04": "توظيف تقنيات ووسائل التعلم المناسبة بفاعلية داخل الحصة الصفية",
  "SA-TEACHER-PERF-07": "تنوع استراتيجيات التدريس وإشراك المتعلمين بالاستكشاف التفاعلي",
  "SA-TEACHER-PERF-08": "تحسين نتائج المتعلمين وتقويم التعلم ببطاقات الخروج الفورية",
};

const SCENE_STATUS_META: Record<
  Sers3dSceneStatus,
  { labelAr: string; badgeCls: string }
> = {
  draft: {
    labelAr: "مسودة",
    badgeCls:
      "border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200",
  },
  teacher_approved: {
    labelAr: "معتمد من المعلم",
    badgeCls:
      "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200",
  },
  classroom_ready: {
    labelAr: "جاهز للحصة",
    badgeCls:
      "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200",
  },
};

const OFFLINE_CACHE_NAME = "sers-3d-offline-classroom-pack-v1";

function formatLabText(text: string, mode: NumeralMode): string {
  return formatNumeralString(text, mode);
}

function formatLabNumber(value: number | string, mode: NumeralMode): string {
  return formatNumeralString(String(value), mode);
}

function formatBytesMb(bytes: number, mode: NumeralMode): string {
  const mb = (Math.max(0, bytes) / (1024 * 1024)).toFixed(2);
  return `${formatLabNumber(mb, mode)} MB`;
}

function formatDurationClock(totalSeconds: number, mode: NumeralMode): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  const raw = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return formatLabNumber(raw, mode);
}

function extractErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return "حدث خطأ غير متوقع؛ يُرجى المحاولة مجددًا.";
}

function triggerBase64PdfDownload(base64: string, fileName: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const normalized = fileName.trim() || "sers-3d-guide.pdf";
  link.href = url;
  link.download = normalized.endsWith(".pdf") ? normalized : `${normalized}.pdf`;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function bytesToHex(buffer: ArrayBuffer, maxBytes = 4): string {
  const view = new Uint8Array(buffer, 0, Math.min(maxBytes, buffer.byteLength));
  return Array.from(view)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function ViewportLoadingSkeleton({ projectorMode }: { projectorMode: boolean }) {
  return (
    <div
      className={`flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-emerald-300/70 p-6 text-center ${
        projectorMode
          ? "bg-black text-white"
          : "bg-slate-900/95 text-emerald-100"
      }`}
    >
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-emerald-400/30 border-t-[#F3DFA2]" />
      <p className="mt-3 text-sm font-bold">
        جاري تحميل محرك العرض ثلاثي الأبعاد التكيّفي...
      </p>
      <p className="mt-1 text-xs text-emerald-200/80">
        حزمة العرض معزولة بالكامل ولا تؤثر على سرعة بقية المنصة
      </p>
    </div>
  );
}

export default function Sers3dLabPage() {
  const glbFileInputId = useId();
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<Lab3dTabId>("session-d007");
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Catalog & Model Selection
  const [subjectFilter, setSubjectFilter] = useState<SubjectFilterId>("all");
  const [selectedModelId, setSelectedModelId] = useState<string>(
    SERS_3D_MODELS_CATALOG[0]?.id ?? "cell-biology",
  );
  const [activeSceneId, setActiveSceneId] = useState<number | null>(null);

  // Interactive 3D Stage State
  const [qualityPreference, setQualityPreference] = useState<Sers3dQualityPreference>("auto");
  const [resolvedTierInfo, setResolvedTierInfo] = useState<Sers3dTierResolvedInfo | null>(null);
  const [explodePct, setExplodePct] = useState<number>(0);
  const [crossSection, setCrossSection] = useState<boolean>(false);
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [projectorMode, setProjectorMode] = useState<boolean>(false);
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(
    SERS_3D_MODELS_CATALOG[0]?.hotspots[0]?.id ?? null,
  );
  const [inspectedHotspotIds, setInspectedHotspotIds] = useState<string[]>([]);
  const [explodedEverUsed, setExplodedEverUsed] = useState<boolean>(false);

  // WebGL Recovery Benchmark State
  const simulateContextLossRef = useRef<(() => void) | null>(null);
  const [recoveryReport, setRecoveryReport] = useState<Sers3dContextRecoveryReport | null>(null);
  const [contextLossCount, setContextLossCount] = useState<number>(0);

  // Offline Classroom Pack State (Cache API — ZERO localStorage)
  const [offlinePackedIds, setOfflinePackedIds] = useState<string[]>([]);
  const [isUpdatingOfflinePack, setIsUpdatingOfflinePack] = useState<boolean>(false);

  // Classroom Session & Exit Ticket State (Tab 1)
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [sessionElapsedSeconds, setSessionElapsedSeconds] = useState<number>(0);
  const [sessionRunning, setSessionRunning] = useState<boolean>(false);
  const [exitTicketAnswers, setExitTicketAnswers] = useState<Record<string, number>>({});
  const [teacherReflectionAr, setTeacherReflectionAr] = useState<string>("");
  const [documentingSessionId, setDocumentingSessionId] = useState<number | null>(null);

  // Saved Scenes State (Tab 2)
  const [newSceneTitleAr, setNewSceneTitleAr] = useState<string>("");
  const [newSceneGradeAr, setNewSceneGradeAr] = useState<string>("");
  const [confirmDeleteSceneId, setConfirmDeleteSceneId] = useState<number | null>(null);

  // GLB Asset Gate State (Tab 3)
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [glbFileName, setGlbFileName] = useState<string>("cell-biology.optimized.glb");
  const [glbRawBytes, setGlbRawBytes] = useState<number>(1_450_000);
  const [glbTriangleCount, setGlbTriangleCount] = useState<number>(18_500);
  const [glbMaxTexturePx, setGlbMaxTexturePx] = useState<number>(1024);
  const [glbCodec, setGlbCodec] = useState<Sers3dCompressionCodec>("meshopt");
  const [glbHeaderMagicHex, setGlbHeaderMagicHex] = useState<string>("676c5446");
  const [lastAuditValidation, setLastAuditValidation] = useState<ReturnType<
    typeof validateGlbAssetBudget
  > | null>(null);

  useEffect(() => {
    document.title =
      "المعمل التعليمي ثلاثي الأبعاد SERS 3D Lab | منصة سيرس SERS";
  }, []);

  // ── tRPC Queries ──
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId;
  const activeOrgName =
    activeOrgId !== null
      ? orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة"
      : "مساحتي التعليمية الشخصية";

  const catalogQuery = trpc.lab3d.getCatalog.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });

  const catalogModels: readonly Sers3dCatalogModel[] = useMemo(() => {
    return catalogQuery.data?.models ?? SERS_3D_MODELS_CATALOG;
  }, [catalogQuery.data]);

  const filteredModels = useMemo(() => {
    if (subjectFilter === "all") return catalogModels;
    return catalogModels.filter((m) => m.subject === subjectFilter);
  }, [catalogModels, subjectFilter]);

  const activeModel: Sers3dCatalogModel = useMemo(() => {
    return (
      catalogModels.find((m) => m.id === selectedModelId) ??
      getSers3dCatalogModelById(selectedModelId) ??
      SERS_3D_MODELS_CATALOG[0]
    );
  }, [catalogModels, selectedModelId]);

  const scenesQuery = trpc.lab3d.listScenes.useQuery(
    { organizationId: activeOrgId },
    { retry: false, refetchOnWindowFocus: false },
  );
  const sessionsQuery = trpc.lab3d.listSessions.useQuery(
    { organizationId: activeOrgId },
    { retry: false, refetchOnWindowFocus: false },
  );
  const auditsQuery = trpc.lab3d.listAssetAudits.useQuery(
    { organizationId: activeOrgId },
    { retry: false, refetchOnWindowFocus: false },
  );

  const savedScenes = scenesQuery.data ?? [];
  const sessions = sessionsQuery.data ?? [];
  const assetAudits = auditsQuery.data ?? [];

  // ── tRPC Mutations ──
  const createSceneMut = trpc.lab3d.createScene.useMutation();
  const approveSceneMut = trpc.lab3d.approveScene.useMutation();
  const deleteSceneMut = trpc.lab3d.deleteScene.useMutation();
  const startSessionMut = trpc.lab3d.startSession.useMutation();
  const recordTelemetryMut = trpc.lab3d.recordSessionTelemetry.useMutation();
  const completeSessionMut = trpc.lab3d.completeSession.useMutation();
  const documentEvidenceMut = trpc.lab3d.documentSessionAsEvidence.useMutation();
  const auditBudgetMut = trpc.lab3d.auditAssetBudget.useMutation();
  const generatePdfMut = trpc.lab3d.generateSceneGuidePdf.useMutation();

  // Check Cache API on mount to know which models are packed for offline classroom use
  useEffect(() => {
    let cancelled = false;
    async function loadOfflinePackStatus() {
      if (typeof window === "undefined" || !("caches" in window)) return;
      try {
        const cache = await window.caches.open(OFFLINE_CACHE_NAME);
        const keys = await cache.keys();
        const found: string[] = [];
        for (const req of keys) {
          const url = new URL(req.url);
          const prefix = "/__sers-3d-offline-pack/";
          if (url.pathname.startsWith(prefix)) {
            found.push(url.pathname.slice(prefix.length).replace(/\.json$/, ""));
          }
        }
        if (!cancelled) setOfflinePackedIds(found);
      } catch {
        // Cache API may be unavailable in restricted contexts; degrade silently
      }
    }
    void loadOfflinePackStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  // Session live wall-clock counter
  useEffect(() => {
    if (!sessionRunning) return;
    const timer = window.setInterval(() => {
      setSessionElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionRunning]);

  // Keep selected hotspot valid when switching models
  useEffect(() => {
    const exists = activeModel.hotspots.some((h) => h.id === selectedHotspotId);
    if (!exists) {
      setSelectedHotspotId(activeModel.hotspots[0]?.id ?? null);
    }
  }, [activeModel, selectedHotspotId]);

  // Reset new scene form defaults only when the active model changes (never on hotspot clicks)
  useEffect(() => {
    setNewSceneTitleAr(`مشهد صفي: ${activeModel.titleAr}`);
    setNewSceneGradeAr(activeModel.gradeBandAr);
  }, [activeModel.id, activeModel.titleAr, activeModel.gradeBandAr]);

  const activeHotspot = useMemo(() => {
    return (
      activeModel.hotspots.find((h) => h.id === selectedHotspotId) ??
      activeModel.hotspots[0] ??
      null
    );
  }, [activeModel, selectedHotspotId]);

  const activeHotspotIndex = useMemo(() => {
    if (!activeHotspot) return 0;
    const idx = activeModel.hotspots.findIndex((h) => h.id === activeHotspot.id);
    return idx >= 0 ? idx : 0;
  }, [activeModel, activeHotspot]);

  // Exit Ticket live score calculation
  const exitTicketStats = useMemo(() => {
    const questions = activeModel.exitTicketQuestions;
    let answered = 0;
    let correct = 0;
    for (const q of questions) {
      const chosen = exitTicketAnswers[q.id];
      if (chosen !== undefined) {
        answered += 1;
        if (chosen === q.correctIndex) {
          correct += 1;
        }
      }
    }
    const avgScorePct = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    return {
      total: questions.length,
      answered,
      correct,
      avgScorePct,
    };
  }, [activeModel, exitTicketAnswers]);

  const activeSessionDto = useMemo(() => {
    if (activeSessionId === null) return null;
    return sessions.find((s) => s.id === activeSessionId) ?? null;
  }, [sessions, activeSessionId]);

  const resolvedTier: Sers3dQualityTier =
    resolvedTierInfo?.tier ??
    (qualityPreference === "auto" ? "tier2_lite_3d" : qualityPreference);

  const isCurrentModelOfflinePacked = offlinePackedIds.includes(activeModel.id);

  // Instant GLB budget preview
  const liveGlbPreview = useMemo(() => {
    return validateGlbAssetBudget({
      fileName: glbFileName,
      byteSize: glbRawBytes,
      triangleCount: glbTriangleCount,
      maxTexturePx: glbMaxTexturePx,
      compressionCodec: glbCodec,
      headerMagicHex: glbHeaderMagicHex.trim() || undefined,
    });
  }, [
    glbFileName,
    glbRawBytes,
    glbTriangleCount,
    glbMaxTexturePx,
    glbCodec,
    glbHeaderMagicHex,
  ]);

  const activeGlbDiagnostics = lastAuditValidation ?? liveGlbPreview;

  // ── Handlers ──
  const handleSelectModel = useCallback((model: Sers3dCatalogModel) => {
    setSelectedModelId(model.id);
    setSelectedHotspotId(model.hotspots[0]?.id ?? null);
    setInspectedHotspotIds(model.hotspots[0] ? [model.hotspots[0].id] : []);
    setExitTicketAnswers({});
    setExplodePct(0);
    setCrossSection(false);
    setActiveSceneId(null);
  }, []);

  const handleSelectHotspot = useCallback((hotspotId: string) => {
    setSelectedHotspotId(hotspotId);
    setInspectedHotspotIds((prev) =>
      prev.includes(hotspotId) ? prev : [...prev, hotspotId],
    );
  }, []);

  const handleStepHotspot = useCallback(
    (delta: -1 | 1) => {
      const list = activeModel.hotspots;
      if (list.length === 0) return;
      const nextIdx = (activeHotspotIndex + delta + list.length) % list.length;
      const next = list[nextIdx];
      if (next) handleSelectHotspot(next.id);
    },
    [activeModel.hotspots, activeHotspotIndex, handleSelectHotspot],
  );

  const handleTierResolved = useCallback((info: Sers3dTierResolvedInfo) => {
    setResolvedTierInfo(info);
  }, []);

  const handleContextLossRecovered = useCallback(
    (report: Sers3dContextRecoveryReport) => {
      setRecoveryReport(report);
      setContextLossCount((prev) => prev + 1);
      toast.info(report.noticeAr);
      if (activeSessionId !== null) {
        recordTelemetryMut.mutate({
          sessionId: activeSessionId,
          organizationId: activeOrgId,
          qualityTierUsed: report.fallbackTier,
          contextLossCount: report.count,
          lastRecoveryMs: report.elapsedMs,
        });
      }
    },
    [activeOrgId, activeSessionId, recordTelemetryMut],
  );

  const handleTriggerRecoveryTest = useCallback(() => {
    if (simulateContextLossRef.current) {
      simulateContextLossRef.current();
    } else {
      toast.info("المحرك جاهز حاليًا على المخطط التفاعلي المستقر.");
    }
  }, []);

  const handleToggleOfflinePack = useCallback(async () => {
    if (typeof window === "undefined" || !("caches" in window)) {
      toast.error("متصفحك الحالي لا يدعم واجهة التخزين المؤقت (Cache API) للحصة بلا إنترنت.");
      return;
    }
    setIsUpdatingOfflinePack(true);
    const cacheKey = `/__sers-3d-offline-pack/${activeModel.id}.json`;
    try {
      const cache = await window.caches.open(OFFLINE_CACHE_NAME);
      if (isCurrentModelOfflinePacked) {
        await cache.delete(cacheKey);
        setOfflinePackedIds((prev) => prev.filter((id) => id !== activeModel.id));
        toast.success(`تمت إزالة حزمة «${activeModel.titleAr}» من التخزين المحلي بلا إنترنت.`);
      } else {
        const packPayload = {
          version: "v8.3-s15",
          cachedAtIso: new Date().toISOString(),
          model: activeModel,
        };
        const response = new Response(JSON.stringify(packPayload), {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "max-age=604800",
          },
        });
        await cache.put(cacheKey, response);
        setOfflinePackedIds((prev) =>
          prev.includes(activeModel.id) ? prev : [...prev, activeModel.id],
        );
        toast.success(
          `تم حفظ حزمة «${activeModel.titleAr}» داخل المتصفح للعرض الصفي بلا إنترنت.`,
        );
      }
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setIsUpdatingOfflinePack(false);
    }
  }, [activeModel, isCurrentModelOfflinePacked]);

  // Accessible Tabs keyboard navigation (Modern Web Guidance RTL ArrowRight/ArrowLeft/Home/End)
  const selectTabWithScroll = useCallback((idx: number) => {
    const target = LAB3D_TABS[idx];
    if (!target) return;
    setActiveTab(target.id);
    const btn = tabButtonRefs.current[idx];
    btn?.focus();
    btn?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);

  const handleTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
      const total = LAB3D_TABS.length;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        selectTabWithScroll((idx + 1) % total);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        selectTabWithScroll((idx - 1 + total) % total);
      } else if (e.key === "Home") {
        e.preventDefault();
        selectTabWithScroll(0);
      } else if (e.key === "End") {
        e.preventDefault();
        selectTabWithScroll(total - 1);
      }
    },
    [selectTabWithScroll],
  );

  // ── Session & D007 Handlers ──
  const handleStartSession = useCallback(async () => {
    try {
      const created = await startSessionMut.mutateAsync({
        organizationId: activeOrgId,
        sceneId: activeSceneId ?? undefined,
        modelCatalogId: activeModel.id,
        qualityTierUsed: resolvedTier,
        projectorModeUsed: projectorMode,
      });
      setActiveSessionId(created.id);
      setSessionElapsedSeconds(0);
      setSessionRunning(true);
      await sessionsQuery.refetch();
      toast.success(`بدأت جلسة الحصة الصفية بنجاح للمجسم «${activeModel.titleAr}».`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }, [
    activeModel.id,
    activeModel.titleAr,
    activeOrgId,
    activeSceneId,
    projectorMode,
    resolvedTier,
    sessionsQuery,
    startSessionMut,
  ]);

  const handleSyncTelemetry = useCallback(async () => {
    if (activeSessionId === null) return;
    try {
      await recordTelemetryMut.mutateAsync({
        sessionId: activeSessionId,
        organizationId: activeOrgId,
        qualityTierUsed: resolvedTier,
        contextLossCount,
        lastRecoveryMs: recoveryReport?.elapsedMs ?? null,
        projectorModeUsed: projectorMode,
        hotspotsInspectedCount: Math.max(1, inspectedHotspotIds.length),
        explodedViewUsed: explodedEverUsed || explodePct > 0,
        exitTicketResponsesCount: exitTicketStats.answered,
        exitTicketAvgScorePct: exitTicketStats.avgScorePct,
        durationSeconds: sessionElapsedSeconds,
      });
      await sessionsQuery.refetch();
      toast.success("تم تحديث قياسات الحصة وبطاقة الخروج بنجاح.");
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }, [
    activeOrgId,
    activeSessionId,
    contextLossCount,
    exitTicketStats.answered,
    exitTicketStats.avgScorePct,
    explodePct,
    explodedEverUsed,
    inspectedHotspotIds.length,
    projectorMode,
    recordTelemetryMut,
    recoveryReport?.elapsedMs,
    resolvedTier,
    sessionElapsedSeconds,
    sessionsQuery,
  ]);

  const handleCompleteSession = useCallback(async () => {
    if (activeSessionId === null) return;
    try {
      const completed = await completeSessionMut.mutateAsync({
        sessionId: activeSessionId,
        organizationId: activeOrgId,
        durationSeconds: sessionElapsedSeconds,
        qualityTierUsed: resolvedTier,
        contextLossCount,
        lastRecoveryMs: recoveryReport?.elapsedMs ?? null,
        projectorModeUsed: projectorMode,
        hotspotsInspectedCount: Math.max(1, inspectedHotspotIds.length),
        explodedViewUsed: explodedEverUsed || explodePct > 0,
        exitTicketResponsesCount: exitTicketStats.answered,
        exitTicketAvgScorePct: exitTicketStats.avgScorePct,
      });
      setSessionRunning(false);
      await sessionsQuery.refetch();
      if (completed.d007EvidenceEligible) {
        toast.success("اكتملت جلسة الحصة وهي مؤهلة الآن للتوثيق كشاهد أداء صفي (D007).");
      } else {
        toast.info(
          "اكتملت الجلسة وسُجلت كأصل تحضيري (preparatory_asset) لأن مدة التنفيذ أقل من ٣ دقائق.",
        );
      }
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }, [
    activeOrgId,
    activeSessionId,
    completeSessionMut,
    contextLossCount,
    exitTicketStats.answered,
    exitTicketStats.avgScorePct,
    explodePct,
    explodedEverUsed,
    inspectedHotspotIds.length,
    projectorMode,
    recoveryReport?.elapsedMs,
    resolvedTier,
    sessionElapsedSeconds,
    sessionsQuery,
  ]);

  const handleDocumentAsEvidence = useCallback(
    async (sessionId: number) => {
      setDocumentingSessionId(sessionId);
      try {
        const res = await documentEvidenceMut.mutateAsync({
          sessionId,
          organizationId: activeOrgId,
          teacherReflectionAr: teacherReflectionAr.trim() || undefined,
        });
        await sessionsQuery.refetch();
        toast.success(res.summaryAr || "تم توثيق الجلسة كشاهد أداء صفي بانتظار المراجعة.");
      } catch (err) {
        toast.error(extractErrorMessage(err));
      } finally {
        setDocumentingSessionId(null);
      }
    },
    [activeOrgId, documentEvidenceMut, sessionsQuery, teacherReflectionAr],
  );

  const handleExportGuidePdf = useCallback(
    async (overrideSceneId?: number) => {
      try {
        const pdf = await generatePdfMut.mutateAsync({
          organizationId: activeOrgId,
          sceneId: overrideSceneId ?? activeSceneId ?? undefined,
          modelCatalogId: activeModel.id,
          schoolNameAr: activeOrgId !== null ? activeOrgName : undefined,
          numeralMode,
        });
        triggerBase64PdfDownload(pdf.base64, pdf.fileName);
        toast.success("تم توليد وتحميل دليل الحصة بصيغة PDF بنجاح.");
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [activeModel.id, activeOrgId, activeOrgName, activeSceneId, generatePdfMut, numeralMode],
  );

  // ── Saved Scenes Handlers ──
  const handleCreateScene = useCallback(async () => {
    try {
      const created = await createSceneMut.mutateAsync({
        organizationId: activeOrgId,
        modelCatalogId: activeModel.id,
        titleAr: newSceneTitleAr.trim() || `مشهد صفي: ${activeModel.titleAr}`,
        subject: activeModel.subject,
        gradeBandAr: newSceneGradeAr.trim() || activeModel.gradeBandAr,
        assetFormat: "procedural",
        assetBytes: activeModel.compressedBudgetBytes,
        triangleCount: resolvedTierInfo?.triangleCount ?? activeModel.estimatedTriangles,
        maxTexturePx: activeModel.maxTexturePx,
        compressionCodec: "procedural",
        defaultQualityTier: resolvedTier,
        projectorModeDefault: projectorMode,
        offlinePackReady: isCurrentModelOfflinePacked,
      });
      setActiveSceneId(created.id);
      await scenesQuery.refetch();
      toast.success(`تم حفظ المشهد «${created.titleAr}» بنجاح.`);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }, [
    activeModel,
    activeOrgId,
    createSceneMut,
    isCurrentModelOfflinePacked,
    newSceneGradeAr,
    newSceneTitleAr,
    projectorMode,
    resolvedTier,
    resolvedTierInfo?.triangleCount,
    scenesQuery,
  ]);

  const handleApproveScene = useCallback(
    async (sceneId: number, targetStatus: "teacher_approved" | "classroom_ready") => {
      try {
        await approveSceneMut.mutateAsync({
          sceneId,
          organizationId: activeOrgId,
          targetStatus,
        });
        await scenesQuery.refetch();
        toast.success(
          targetStatus === "classroom_ready"
            ? "تم ترقية المشهد إلى حالة «جاهز للحصة»."
            : "تم اعتماد المشهد من قِبل المعلم بنجاح.",
        );
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [activeOrgId, approveSceneMut, scenesQuery],
  );

  const handleDeleteScene = useCallback(
    async (sceneId: number) => {
      try {
        await deleteSceneMut.mutateAsync({
          sceneId,
          organizationId: activeOrgId,
        });
        if (activeSceneId === sceneId) setActiveSceneId(null);
        setConfirmDeleteSceneId(null);
        await scenesQuery.refetch();
        toast.success("تم حذف المشهد المحفوظ.");
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [activeOrgId, activeSceneId, deleteSceneMut, scenesQuery],
  );

  // ── GLB Asset Budget Gate Handlers (Local Header Inspection — Zero Heavy Upload) ──
  const inspectLocalGlbFile = useCallback(async (file: File) => {
    setGlbFileName(file.name);
    setGlbRawBytes(file.size);
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".glb")) {
      try {
        const headerSlice = await file.slice(0, 16).arrayBuffer();
        const magicHex = bytesToHex(headerSlice, 4);
        setGlbHeaderMagicHex(magicHex);
      } catch {
        setGlbHeaderMagicHex("");
      }
    } else {
      setGlbHeaderMagicHex("");
    }
    setLastAuditValidation(null);
    toast.success(`تمت قراءة ترويسة الملف «${file.name}» محليًا دون رفعه للخادم.`);
  }, []);

  const handleGlbFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        void inspectLocalGlbFile(file);
      }
      e.target.value = "";
    },
    [inspectLocalGlbFile],
  );

  const handleGlbDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) {
        void inspectLocalGlbFile(file);
      }
    },
    [inspectLocalGlbFile],
  );

  const handleRunServerBudgetAudit = useCallback(async () => {
    try {
      const result = await auditBudgetMut.mutateAsync({
        organizationId: activeOrgId,
        sceneId: activeSceneId,
        fileName: glbFileName.trim() || "model.glb",
        rawBytes: Math.max(0, Math.round(glbRawBytes)),
        triangleCount: Math.max(0, Math.round(glbTriangleCount)),
        maxTexturePx: Math.max(0, Math.round(glbMaxTexturePx)),
        compressionCodec: glbCodec,
        headerMagicHex: glbHeaderMagicHex.trim() || undefined,
      });
      setLastAuditValidation(result.validation);
      await auditsQuery.refetch();
      if (result.validation.passed) {
        toast.success("اجتاز الأصل بوابة الأداء الصفي (≤ 4 MB) وتم تسجيل الفحص.");
      } else {
        toast.warning("لم يجتز الأصل بوابة الأداء؛ راجع التوصيات وأمر التحسين الجاهز.");
      }
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }, [
    activeOrgId,
    activeSceneId,
    auditBudgetMut,
    auditsQuery,
    glbCodec,
    glbFileName,
    glbHeaderMagicHex,
    glbMaxTexturePx,
    glbRawBytes,
    glbTriangleCount,
  ]);

  const handleCopyOptimizeCommand = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(activeGlbDiagnostics.optimizeCommand);
      toast.success("تم نسخ أمر التحسين @gltf-transform/cli بنجاح.");
    } catch {
      toast.info("انسخ الأمر يدويًا من المربع المخصص.");
    }
  }, [activeGlbDiagnostics.optimizeCommand]);

  const liveTriangles = resolvedTierInfo?.triangleCount ?? activeModel.estimatedTriangles;
  const documentedSessionsCount = sessions.filter((s) => s.status === "documented").length;

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="sers-3d-lab-page"
      data-projector-mode={projectorMode ? "true" : "false"}
      className={`min-h-screen overflow-x-hidden px-4 pb-20 pt-16 sm:px-6 lg:pt-6 ${
        projectorMode
          ? "bg-white text-black dark:bg-black dark:text-white"
          : "bg-[#F8FAF9] text-slate-900 dark:bg-slate-950 dark:text-slate-100"
      }`}
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Box className="h-3.5 w-3.5" aria-hidden="true" />
                  SERS 3D Lab — v8.3-S15
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/60 px-3 py-1 text-xs font-bold text-emerald-100">
                  {formatLabText("8 مجسمات سعودية · 4 مستويات جودة · تعافي WebGL < 300ms · D007", numeralMode)}
                </span>
              </div>

              <div className="mt-3">
                <AnimatedHeadlineSvg
                  as="h1"
                  text={`المعمل التعليمي ثلاثي الأبعاد — ${activeOrgName}`}
                  subtitle={formatLabText(
                    "عرض تفاعلي لمجسمات المناهج السعودية بتكيّف تلقائي لأجهزة المدارس والسبورات التفاعلية، مع تفكيك المجسم ومقطع عرضي ووضع البروجيكتور وتوثيق شواهد الأداء الصفي.",
                    numeralMode,
                  )}
                  mode="lines"
                  durationMs={240}
                  accentVariant="diriyah-gold"
                  className="text-white dark:text-white"
                  headingClassName="text-2xl font-black leading-snug text-white dark:text-white [&>span]:text-white [&>span]:dark:text-white sm:text-3xl"
                  subtitleClassName="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-100/90 dark:text-emerald-100/90"
                  testId="sers-3d-lab-hero-headline"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />

              <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                <select
                  aria-label="اختيار نطاق العمل أو المدرسة"
                  value={activeOrgId ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setSelectedOrgId(raw ? Number(raw) : null);
                  }}
                  className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                >
                  <option value="">مساحتي الشخصية</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Live Hero KPI Ribbon */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">مكتبة المجسمات السعودية</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatLabNumber(catalogModels.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">مثلثات المجسم الحالي</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatLabNumber(liveTriangles.toLocaleString("en-US"), numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">المشاهد المحفوظة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatLabNumber(savedScenes.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">شواهد الأداء الموثّقة (D007)</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatLabNumber(documentedSessionsCount, numeralMode)}
              </p>
            </div>
          </div>

          {/* Quick Navigation */}
          <nav
            aria-label="روابط سريعة لمعمل 3D"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/edu-tools"
              className="inline-flex min-h-9 items-center rounded-lg bg-[#F3DFA2] px-3 text-[#063330] transition hover:bg-[#f7e8b9]"
            >
              العودة لحزمة الأدوات التعليمية
            </Link>
            <Link
              href="/teaching/play"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              استوديو SERS-PLAY ومعامل PhET
            </Link>
            <Link
              href="/evidence"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مكتبة الشواهد (D007)
            </Link>
          </nav>
        </header>

        {/* 1. Saudi K-12 3D Model Library Selector */}
        <section
          aria-labelledby="sers-3d-library-heading"
          className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <h2
                id="sers-3d-library-heading"
                className="text-base font-black text-slate-900 dark:text-white"
              >
                مكتبة المجسمات التعليمية للمناهج السعودية (٨ مجسمات)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                اختر المادة أو انتقل بضغطة واحدة بين المجسمات المحسّنة لميزانية الصف (≤ ٤ ميجابايت).
              </p>
            </div>

            {/* Subject Filter Pills */}
            <div
              role="group"
              aria-label="تصفية المجسمات حسب المادة"
              className="flex flex-wrap gap-1.5"
            >
              {SUBJECT_FILTER_PILLS.map((pill) => {
                const active = subjectFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={active}
                    data-testid={`subject-filter-${pill.id}`}
                    onClick={() => setSubjectFilter(pill.id)}
                    className={`min-h-9 rounded-full border px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                      active
                        ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]/40 hover:bg-emerald-50/60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {pill.labelAr}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {filteredModels.map((model) => {
              const selected = model.id === activeModel.id;
              const isOffline = offlinePackedIds.includes(model.id);
              return (
                <button
                  key={model.id}
                  type="button"
                  data-testid={`model-card-${model.id}`}
                  aria-pressed={selected}
                  onClick={() => handleSelectModel(model)}
                  className={`flex min-w-0 flex-col justify-between rounded-2xl border p-3.5 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    selected
                      ? "border-[#0D5C46] bg-emerald-50/70 shadow-sm ring-1 ring-[#0D5C46] dark:border-[#C8A24B] dark:bg-[#0D5C46]/25 dark:ring-[#C8A24B]"
                      : "border-slate-200 bg-white hover:border-[#0D5C46]/45 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:hover:border-slate-500"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black text-white"
                        style={{ backgroundColor: model.accentHex }}
                      >
                        {model.subjectLabelAr}
                      </span>
                      {isOffline && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200">
                          <WifiOff className="h-3 w-3" aria-hidden="true" />
                          بلا إنترنت
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2 truncate text-sm font-black text-slate-900 dark:text-white">
                      {model.titleAr}
                    </h3>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-5 text-slate-600 dark:text-slate-300">
                      {model.gradeBandAr}
                    </p>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-1 border-t border-slate-200/80 pt-2 text-[10px] font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300">
                    <span className="tabular-nums">
                      {formatLabNumber(model.estimatedTriangles.toLocaleString("en-US"), numeralMode)}{" "}
                      مثلث
                    </span>
                    <span className="rounded-md bg-emerald-100/80 px-1.5 py-0.5 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200 tabular-nums">
                      {formatBytesMb(model.compressedBudgetBytes, numeralMode)} ≤{" "}
                      {formatLabNumber(4, numeralMode)} MB
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Interactive 3D Stage + RTL Hotspot Inspector */}
        <section
          aria-labelledby="sers-3d-stage-heading"
          className="grid grid-cols-1 gap-5 lg:grid-cols-12"
        >
          {/* Left/Primary 8-col Interactive Stage */}
          <div className="min-w-0 space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-8 dark:border-slate-700 dark:bg-slate-900">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2
                  id="sers-3d-stage-heading"
                  className={
                    projectorMode
                      ? "text-[28px] font-black leading-tight text-black dark:text-white"
                      : "text-lg font-black text-slate-900 dark:text-white"
                  }
                >
                  {activeModel.titleAr}
                </h2>
                <p
                  className={
                    projectorMode
                      ? "mt-1 text-base font-bold text-slate-800 dark:text-slate-200"
                      : "mt-0.5 text-xs text-slate-600 dark:text-slate-300"
                  }
                >
                  {activeModel.subtitleAr}
                </p>
              </div>

              {/* Live Resolved Tier & Triangle Budget Pill */}
              <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                <span
                  data-testid="resolved-tier-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#0D5C46]/30 bg-emerald-50 px-3 py-1 text-xs font-black text-[#0D5C46] dark:border-[#C8A24B]/40 dark:bg-[#0D5C46]/30 dark:text-[#F3DFA2]"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {SERS_3D_QUALITY_TIER_LABELS_AR[resolvedTier]}
                </span>
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {formatLabNumber(liveTriangles.toLocaleString("en-US"), numeralMode)} مثلث
                </span>
              </div>
            </div>

            {/* 4-Tier Quality Control Bar */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3 dark:border-slate-700 dark:bg-slate-800/70">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                  شريط الجودة التكيّفية (٤ مستويات):
                </span>
                <div
                  role="group"
                  aria-label="اختيار مستوى جودة العرض ثلاثي الأبعاد"
                  className="flex flex-wrap gap-1.5"
                >
                  {QUALITY_OPTIONS.map((opt) => {
                    const active = qualityPreference === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        data-testid={`quality-tier-${opt.id}`}
                        onClick={() => setQualityPreference(opt.id)}
                        className={`min-h-8 rounded-lg border px-2.5 text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                          active
                            ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700"
                        }`}
                      >
                        {opt.shortAr}
                      </button>
                    );
                  })}
                </div>
              </div>
              {resolvedTierInfo?.reasonAr && (
                <p className="mt-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {resolvedTierInfo.reasonAr}
                </p>
              )}
            </div>

            {/* Lazy-Loaded 3D Viewport */}
            <div className="min-w-0 overflow-hidden rounded-2xl">
              <Suspense fallback={<ViewportLoadingSkeleton projectorMode={projectorMode} />}>
                <LazySers3dViewport
                  model={activeModel}
                  qualityPreference={qualityPreference}
                  selectedHotspotId={selectedHotspotId}
                  onSelectHotspot={handleSelectHotspot}
                  explodeFactor={explodePct / 100}
                  crossSection={crossSection}
                  projectorMode={projectorMode}
                  autoRotate={autoRotate}
                  onTierResolved={handleTierResolved}
                  onContextLossRecovered={handleContextLossRecovered}
                  simulateContextLossRef={simulateContextLossRef}
                />
              </Suspense>
            </div>

            {/* Classroom Controls Bar */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
              {/* Exploded View Slider */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <label
                  htmlFor="sers-3d-explode-slider"
                  className="inline-flex items-center gap-1.5 text-xs font-black text-slate-800 dark:text-slate-100"
                >
                  <Layers className="h-4 w-4 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                  تفكيك المجسم (Exploded View):{" "}
                  <span className="tabular-nums text-[#0D5C46] dark:text-[#F3DFA2]">
                    {formatLabNumber(explodePct, numeralMode)}%
                  </span>
                </label>
                <input
                  id="sers-3d-explode-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={explodePct}
                  aria-label="نسبة تفكيك المجسم من صفر إلى مئة بالمئة"
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    setExplodePct(nextVal);
                    if (nextVal > 0) setExplodedEverUsed(true);
                  }}
                  className="w-full accent-[#0D5C46] sm:max-w-xs"
                />
              </div>

              {/* Action Toggles */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={crossSection}
                  data-testid="toggle-cross-section"
                  onClick={() => setCrossSection((prev) => !prev)}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                    crossSection
                      ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  }`}
                >
                  <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                  مقطع عرضي
                </button>

                <button
                  type="button"
                  aria-pressed={autoRotate}
                  data-testid="toggle-auto-rotate"
                  onClick={() => setAutoRotate((prev) => !prev)}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                    autoRotate
                      ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  }`}
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  دوران تلقائي
                </button>

                <button
                  type="button"
                  aria-pressed={projectorMode}
                  data-testid="toggle-projector-mode"
                  onClick={() => setProjectorMode((prev) => !prev)}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                    projectorMode
                      ? "border-[#C8A24B] bg-[#111827] text-[#F3DFA2]"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  }`}
                >
                  <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatLabText("وضع البروجيكتور 28px+", numeralMode)}
                </button>

                <button
                  type="button"
                  aria-pressed={isCurrentModelOfflinePacked}
                  disabled={isUpdatingOfflinePack}
                  data-testid="toggle-offline-pack"
                  onClick={() => void handleToggleOfflinePack()}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition disabled:opacity-60 ${
                    isCurrentModelOfflinePacked
                      ? "border-emerald-700 bg-emerald-700 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  }`}
                >
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  {isCurrentModelOfflinePacked
                    ? "محفوظ للحصة بلا إنترنت"
                    : "حفظ للحصة بلا إنترنت"}
                </button>

                <button
                  type="button"
                  data-testid="btn-webgl-recovery-test"
                  onClick={handleTriggerRecoveryTest}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-amber-400/70 bg-amber-50 px-3 text-xs font-black text-amber-950 transition hover:bg-amber-100 dark:border-amber-600/60 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatLabText("اختبار تعافي WebGL < 300ms", numeralMode)}
                </button>
              </div>

              {/* Measured WebGL Recovery Result Banner */}
              {recoveryReport && (
                <div
                  role="status"
                  data-testid="webgl-recovery-report"
                  className={`flex flex-col gap-1 rounded-xl border p-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
                    recoveryReport.withinSla
                      ? "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-100"
                      : "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{recoveryReport.noticeAr}</span>
                  </div>
                  <span className="shrink-0 rounded-full bg-white/80 px-2.5 py-0.5 font-black text-emerald-900 tabular-nums dark:bg-slate-900 dark:text-[#F3DFA2]">
                    {formatLabNumber(recoveryReport.elapsedMs, numeralMode)} ms /{" "}
                    {formatLabNumber(SERS_3D_CONTEXT_RECOVERY_SLA_MS, numeralMode)} ms
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right/Secondary 4-col RTL Hotspot Inspector Card */}
          <aside
            aria-labelledby="sers-3d-hotspot-heading"
            className="flex min-w-0 flex-col justify-between space-y-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-4 dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="sers-3d-hotspot-heading"
                  className={
                    projectorMode
                      ? "text-xl font-black text-black dark:text-white"
                      : "text-base font-black text-slate-900 dark:text-white"
                  }
                >
                  فاحص النقاط التفاعلية (RTL)
                </h2>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="النقطة التفاعلية السابقة"
                    onClick={() => handleStepHotspot(-1)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="النقطة التفاعلية التالية"
                    onClick={() => handleStepHotspot(1)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Hotspot Pills */}
              <div className="flex flex-wrap gap-1.5">
                {activeModel.hotspots.map((hs, idx) => {
                  const isSelected = activeHotspot?.id === hs.id;
                  return (
                    <button
                      key={hs.id}
                      type="button"
                      data-testid={`hotspot-pill-${hs.id}`}
                      aria-pressed={isSelected}
                      onClick={() => handleSelectHotspot(hs.id)}
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-bold transition ${
                        isSelected
                          ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: hs.colorHex }}
                        aria-hidden="true"
                      />
                      <span>
                        {formatLabNumber(idx + 1, numeralMode)}. {hs.labelAr}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Active Hotspot Detail Card */}
              {activeHotspot && (
                <div
                  data-testid="active-hotspot-inspector"
                  className="rounded-2xl border border-[#C8A24B]/40 bg-emerald-50/50 p-4 dark:border-[#C8A24B]/40 dark:bg-emerald-950/35"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full ring-2 ring-white dark:ring-slate-900"
                      style={{ backgroundColor: activeHotspot.colorHex }}
                      aria-hidden="true"
                    />
                    <h3
                      className={
                        projectorMode
                          ? "text-[28px] font-black leading-snug text-black dark:text-white"
                          : "text-base font-black text-[#0D5C46] dark:text-[#F3DFA2]"
                      }
                    >
                      {activeHotspot.labelAr}
                    </h3>
                  </div>
                  <p
                    className={
                      projectorMode
                        ? "mt-2 text-lg font-bold leading-8 text-black dark:text-white"
                        : "mt-2 text-xs leading-6 text-slate-700 dark:text-slate-200"
                    }
                  >
                    {activeHotspot.descriptionAr}
                  </p>
                </div>
              )}

              {/* Curriculum Objectives */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                <p className="text-[11px] font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                  {activeModel.curriculumUnitAr}
                </p>
                <p className="mt-1 text-xs font-extrabold text-slate-800 dark:text-slate-100">
                  نواتج التعلم المستهدفة:
                </p>
                <ul className="mt-2 space-y-1.5 text-xs leading-5 text-slate-700 dark:text-slate-300">
                  {activeModel.learningObjectivesAr.map((obj, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D5C46] dark:text-[#F3DFA2]"
                        aria-hidden="true"
                      />
                      <span>{obj}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 dark:border-slate-700">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-300">
                <span>النقاط المستكشفة في هذه الجلسة</span>
                <span className="tabular-nums text-[#0D5C46] dark:text-[#F3DFA2]">
                  {formatLabNumber(Math.max(1, inspectedHotspotIds.length), numeralMode)} /{" "}
                  {formatLabNumber(activeModel.hotspots.length, numeralMode)}
                </span>
              </div>
            </div>
          </aside>
        </section>

        {/* 3. Four Keyboard-Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs dark:border-slate-700 dark:bg-slate-900">
          <div
            role="tablist"
            aria-label="أقسام المعمل التعليمي ثلاثي الأبعاد"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {LAB3D_TABS.map((tab, idx) => {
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
                  id={`lab3d-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`lab3d-tab-${tab.id}`}
                  onClick={() => selectTabWithScroll(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative inline-flex min-h-11 shrink-0 [scroll-snap-align:start] items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#F3DFA2]"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-[#F3DFA2]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isSelected ? "text-[#F3DFA2]" : "text-slate-500 dark:text-slate-400"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">{formatLabText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`lab3d-panel-${activeTab}`}
          aria-labelledby={`lab3d-tab-${activeTab}`}
          className="min-w-0"
        >
          {/* TAB 1: Classroom Session, Exit Ticket & D007 Evidence Guard */}
          {activeTab === "session-d007" && (
            <div className="space-y-5">
              {/* Live Session Controller + PDF Export */}
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-base font-black text-slate-900 dark:text-white">
                      جلسة الحصة الصفية الحية وتوثيق شاهد الأداء (D007)
                    </h3>
                    <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                      ابدأ جلسة العرض الصفي لتتبع مدة الشرح واستكشاف النقاط وإجابات بطاقة الخروج، ثم وثّقها بشفافية كشاهد أداء صفي.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!sessionRunning ? (
                      <button
                        type="button"
                        disabled={startSessionMut.isPending}
                        data-testid="btn-start-session"
                        onClick={() => void handleStartSession()}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white transition hover:bg-[#0A4A38] disabled:opacity-60"
                      >
                        <Play className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                        بدء جلسة الحصة
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={recordTelemetryMut.isPending}
                          onClick={() => void handleSyncTelemetry()}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#0D5C46] bg-emerald-50 px-3.5 text-xs font-black text-[#0D5C46] hover:bg-emerald-100 dark:border-[#C8A24B] dark:bg-[#0D5C46]/30 dark:text-[#F3DFA2]"
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          مزامنة القياسات
                        </button>
                        <button
                          type="button"
                          disabled={completeSessionMut.isPending}
                          data-testid="btn-complete-session"
                          onClick={() => void handleCompleteSession()}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-black text-white hover:bg-amber-700 disabled:opacity-60"
                        >
                          <Square className="h-3.5 w-3.5" aria-hidden="true" />
                          إنهاء الجلسة
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={generatePdfMut.isPending}
                      data-testid="btn-export-guide-pdf"
                      onClick={() => void handleExportGuidePdf()}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#FFFBF0] px-4 text-xs font-black text-amber-950 hover:bg-amber-100 disabled:opacity-60 dark:bg-amber-950/40 dark:text-[#F3DFA2] dark:hover:bg-amber-950/70"
                    >
                      <FileDown className="h-4 w-4" aria-hidden="true" />
                      {generatePdfMut.isPending ? "جاري التوليد..." : "تصدير دليل الحصة PDF"}
                    </button>
                  </div>
                </div>

                {/* Live Session Telemetry Ribbon */}
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/70">
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      مدة التنفيذ الحالية
                    </p>
                    <p
                      data-testid="session-elapsed-clock"
                      className="mt-1 text-xl font-black text-[#0D5C46] tabular-nums dark:text-[#F3DFA2]"
                    >
                      {formatDurationClock(sessionElapsedSeconds, numeralMode)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/70">
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      إتقان بطاقة الخروج
                    </p>
                    <p
                      data-testid="exit-ticket-mastery"
                      className="mt-1 text-xl font-black text-slate-900 tabular-nums dark:text-white"
                    >
                      {formatLabNumber(exitTicketStats.avgScorePct, numeralMode)}%
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/70">
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      حالة معيار D007
                    </p>
                    <p className="mt-1 text-xs font-black text-slate-900 dark:text-white">
                      {sessionElapsedSeconds >= SERS_3D_MIN_EVIDENCE_DURATION_SECONDS
                        ? "مستوفٍ لشرط ≥ ٣ دقائق"
                        : "أصل تحضيري (أقل من ٣ دقائق)"}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/70">
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      حالة الجلسة
                    </p>
                    <p className="mt-1 text-xs font-black text-slate-900 dark:text-white">
                      {sessionRunning
                        ? "جلسة نشطة الآن"
                        : activeSessionDto
                          ? activeSessionDto.status === "documented"
                            ? "موثّقة كشاهد D007"
                            : "مكتملة"
                          : "لم تبدأ بعد"}
                    </p>
                  </div>
                </div>

                {/* Honest D007 Guard Explanation */}
                <div
                  role="note"
                  data-testid="d007-honest-guard"
                  className="mt-4 rounded-2xl border border-amber-300/80 bg-amber-50/80 p-4 text-xs leading-6 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                    <div>
                      <p className="font-black">
                        ضابط النزاهة التربوية (D007): التمييز بين «أصل تحضيري» و«شاهد تنفيذ صفي»
                      </p>
                      <p className="mt-1">
                        مجرد إعداد مشهد ثلاثي الأبعاد يُصنّف كأصل تحضيري (preparatory_asset) ولا يُقبل كشاهد تنفيذ صفي. يُتاح زر «توثيق كشاهد أداء» فقط بعد إكمال جلسة صفية فعلية لا تقل مدتها عن{" "}
                        {formatLabNumber(3, numeralMode)} دقائق (
                        {formatLabNumber(SERS_3D_MIN_EVIDENCE_DURATION_SECONDS, numeralMode)} ثانية)، ليُدرج بحالة «بانتظار مراجعة مدير/مديرة المدرسة» ضمن معايير{" "}
                        <span dir="ltr" className="font-mono font-bold">
                          SA-TEACHER-PERF-04 / 07 / 08
                        </span>
                        .
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* Interactive Exit Ticket (3 Questions) */}
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white">
                      بطاقة الخروج الصفية التفاعلية (٣ أسئلة — {activeModel.titleAr})
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      قيّم فهم الطلاب مباشرة بعد استكشاف المجسم؛ يتحدث متوسط الإتقان لحظيًا ويُحفظ ضمن قياسات الجلسة.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-900 tabular-nums dark:bg-emerald-950 dark:text-emerald-200">
                    <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    أُجيب: {formatLabNumber(exitTicketStats.answered, numeralMode)} /{" "}
                    {formatLabNumber(exitTicketStats.total, numeralMode)} · الإتقان:{" "}
                    {formatLabNumber(exitTicketStats.avgScorePct, numeralMode)}%
                  </span>
                </div>

                <div className="mt-4 space-y-3">
                  {activeModel.exitTicketQuestions.map((q, qIdx) => {
                    const chosen = exitTicketAnswers[q.id];
                    const isAnswered = chosen !== undefined;
                    const isCorrect = isAnswered && chosen === q.correctIndex;
                    return (
                      <div
                        key={q.id}
                        className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60"
                      >
                        <p className="text-xs font-black text-slate-900 dark:text-white">
                          {formatLabNumber(qIdx + 1, numeralMode)}. {q.questionAr}
                        </p>
                        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {q.optionsAr.map((opt, optIdx) => {
                            const picked = chosen === optIdx;
                            const correctChoice = optIdx === q.correctIndex;
                            let cls =
                              "border-slate-200 bg-white text-slate-700 hover:border-[#0D5C46]/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200";
                            if (picked && correctChoice) {
                              cls =
                                "border-emerald-600 bg-emerald-50 font-black text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/70 dark:text-emerald-100";
                            } else if (picked && !correctChoice) {
                              cls =
                                "border-rose-500 bg-rose-50 font-black text-rose-950 dark:border-rose-500 dark:bg-rose-950/60 dark:text-rose-100";
                            }
                            return (
                              <button
                                key={optIdx}
                                type="button"
                                data-testid={`exit-q-${q.id}-opt-${optIdx}`}
                                onClick={() =>
                                  setExitTicketAnswers((prev) => ({
                                    ...prev,
                                    [q.id]: optIdx,
                                  }))
                                }
                                className={`min-h-10 rounded-xl border px-3 py-2 text-right text-xs transition ${cls}`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                        {isAnswered && (
                          <p
                            className={`mt-2 text-[11px] font-bold ${
                              isCorrect
                                ? "text-emerald-700 dark:text-emerald-300"
                                : "text-rose-700 dark:text-rose-300"
                            }`}
                          >
                            {isCorrect
                              ? "إجابة صحيحة — ممتاز!"
                              : `الإجابة الصحيحة: ${q.optionsAr[q.correctIndex]}`}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Persisted Sessions & D007 Documentation List */}
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  سجل جلسات الحصة وتوثيق الشواهد
                </h3>
                <label className="mt-3 block">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    تأمل المعلم التربوي المرفق مع شاهد الأداء (اختياري):
                  </span>
                  <textarea
                    rows={2}
                    value={teacherReflectionAr}
                    onChange={(e) => setTeacherReflectionAr(e.target.value)}
                    placeholder="مثال: تفاعل الطلاب مع تفكيك المجسم والمقطع العرضي وارتفع متوسط بطاقة الخروج إلى 90%..."
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </label>

                {sessions.length === 0 ? (
                  <p className="mt-4 rounded-2xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    لا توجد جلسات مسجلة بعد؛ ابدأ جلسة حصة من الأعلى لتوثيق التنفيذ الصفي.
                  </p>
                ) : (
                  <div className="mt-4 space-y-2.5">
                    {sessions.map((sess) => {
                      const canDocument =
                        sess.status === "completed" && sess.d007EvidenceEligible;
                      return (
                        <article
                          key={sess.id}
                          className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-800/60"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-black text-slate-900 dark:text-white">
                                جلسة #{formatLabNumber(sess.id, numeralMode)}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                                  sess.status === "documented"
                                    ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                                    : sess.status === "completed"
                                      ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                                      : "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200"
                                }`}
                              >
                                {sess.status === "documented"
                                  ? "موثّقة كشاهد أداء D007"
                                  : sess.status === "completed"
                                    ? "مكتملة"
                                    : "نشطة"}
                              </span>
                              <span className="text-[11px] font-bold text-slate-600 tabular-nums dark:text-slate-300">
                                المدة: {formatDurationClock(sess.durationSeconds, numeralMode)} ·
                                بطاقة الخروج: {formatLabNumber(sess.exitTicketAvgScorePct, numeralMode)}%
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">
                              التصنيف:{" "}
                              {sess.evidenceClassification === "classroom_execution_proof"
                                ? "إثبات تنفيذ صفي مؤهل (≥ ٣ دقائق)"
                                : "أصل تحضيري (يتطلب ≥ ٣ دقائق للتوثيق كشاهد)"}
                            </p>
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            {sess.status === "documented" ? (
                              <Link
                                href="/evidence"
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                عرض في مكتبة الشواهد
                              </Link>
                            ) : (
                              <button
                                type="button"
                                disabled={!canDocument || documentingSessionId === sess.id}
                                data-testid={`btn-document-session-${sess.id}`}
                                onClick={() => void handleDocumentAsEvidence(sess.id)}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white transition hover:bg-[#0A4A38] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 dark:disabled:bg-slate-700 dark:disabled:text-slate-400"
                              >
                                <Award className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                                {documentingSessionId === sess.id
                                  ? "جاري التوثيق..."
                                  : "توثيق كشاهد أداء (SA-TEACHER-PERF-04/07/08)"}
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: Saved Scenes Workflow */}
          {activeTab === "saved-scenes" && (
            <div className="space-y-5">
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  حفظ مشهد صفي مخصص من المجسم الحالي
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  احفظ إعدادات العرض الحالية (المستوى، وضع البروجيكتور، الحزمة بلا إنترنت) ثم مرّرها عبر سير الاعتماد الصفي (مسودة ← معتمد من المعلم ← جاهز للحصة).
                </p>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block sm:col-span-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      عنوان المشهد الصفي
                    </span>
                    <input
                      type="text"
                      value={newSceneTitleAr}
                      onChange={(e) => setNewSceneTitleAr(e.target.value)}
                      placeholder="مشهد صفي: الخلية النباتية والحيوانية"
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      المرحلة / الصف
                    </span>
                    <input
                      type="text"
                      value={newSceneGradeAr}
                      onChange={(e) => setNewSceneGradeAr(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </label>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    المجسم المرتبط: {activeModel.titleAr} · الجودة الافتراضية:{" "}
                    {SERS_3D_QUALITY_TIER_LABELS_AR[resolvedTier]}
                  </p>
                  <button
                    type="button"
                    disabled={createSceneMut.isPending}
                    data-testid="btn-create-scene"
                    onClick={() => void handleCreateScene()}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                  >
                    <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                    {createSceneMut.isPending ? "جاري الحفظ..." : "حفظ المشهد في مكتبتي"}
                  </button>
                </div>
              </section>

              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  مشاهدي المحفوظة ({formatLabNumber(savedScenes.length, numeralMode)})
                </h3>

                {savedScenes.length === 0 ? (
                  <p className="mt-4 rounded-2xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    لا توجد مشاهد محفوظة حاليًا في هذا النطاق. احفظ أول مشهد من النموذج أعلاه.
                  </p>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                    {savedScenes.map((scene) => {
                      const statusMeta = SCENE_STATUS_META[scene.status];
                      const isConfirmingDelete = confirmDeleteSceneId === scene.id;
                      return (
                        <article
                          key={scene.id}
                          className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60"
                        >
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="text-sm font-black text-slate-900 dark:text-white">
                                {scene.titleAr}
                              </h4>
                              <span
                                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black ${statusMeta.badgeCls}`}
                              >
                                {statusMeta.labelAr}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">
                              {SERS_3D_SUBJECT_LABELS_AR[scene.subject]} · {scene.gradeBandAr}
                            </p>
                            <p className="text-[11px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
                              {formatLabNumber(scene.triangleCount.toLocaleString("en-US"), numeralMode)}{" "}
                              مثلث · {formatBytesMb(scene.assetBytes, numeralMode)}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-700">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedModelId(scene.modelCatalogId);
                                setActiveSceneId(scene.id);
                                setProjectorMode(scene.projectorModeDefault);
                                toast.success(`تم تحميل المشهد «${scene.titleAr}» على المنصة.`);
                              }}
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-emerald-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                            >
                              عرض بالمنصة
                            </button>

                            {scene.status === "draft" && (
                              <button
                                type="button"
                                disabled={approveSceneMut.isPending}
                                onClick={() =>
                                  void handleApproveScene(scene.id, "teacher_approved")
                                }
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-amber-600 px-2.5 text-[11px] font-bold text-white hover:bg-amber-700"
                              >
                                اعتماد المعلم
                              </button>
                            )}

                            {scene.status === "teacher_approved" && (
                              <button
                                type="button"
                                disabled={approveSceneMut.isPending}
                                onClick={() =>
                                  void handleApproveScene(scene.id, "classroom_ready")
                                }
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-[#0D5C46] px-2.5 text-[11px] font-bold text-white hover:bg-[#0A4A38]"
                              >
                                ترقية لجاهز للحصة
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => void handleExportGuidePdf(scene.id)}
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#C8A24B] bg-[#FFFBF0] px-2.5 text-[11px] font-bold text-amber-950 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-[#F3DFA2]"
                            >
                              <Download className="h-3 w-3" aria-hidden="true" />
                              PDF
                            </button>

                            {isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deleteSceneMut.isPending}
                                  onClick={() => void handleDeleteScene(scene.id)}
                                  className="inline-flex min-h-8 items-center rounded-lg bg-rose-600 px-2.5 text-[11px] font-bold text-white hover:bg-rose-700"
                                >
                                  تأكيد الحذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteSceneId(null)}
                                  className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 px-2 text-[11px] font-bold text-slate-600 dark:border-slate-600 dark:text-slate-300"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={`حذف المشهد ${scene.titleAr}`}
                                onClick={() => setConfirmDeleteSceneId(scene.id)}
                                className="mr-auto inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/50"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                حذف
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 3: GLB Asset Budget Gate (<= 4 MB) */}
          {activeTab === "glb-gate" && (
            <div className="space-y-5">
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  بوابة فحص أصول GLB و glTF الصارمة (≤ ٤ ميجابايت · ≤ ٥٠,٠٠٠ مثلث · ≤ ١٠٢٤ بكسل)
                </h3>
                <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                  أسقط ملف GLB أو glTF محليًا لقراءة الترويسة (Magic Bytes) والحجم داخل متصفحك مباشرة دون رفع الملفات الضخمة للخادم، أو اختبر الميزانية يدويًا وسجّل نتيجة الفحص.
                </p>

                {/* Local Header Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={handleGlbDrop}
                  className={`mt-4 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-5 text-center transition ${
                    isDragOver
                      ? "border-[#0D5C46] bg-emerald-50 dark:bg-[#0D5C46]/25"
                      : "border-slate-300 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-800/50"
                  }`}
                >
                  <Upload className="h-7 w-7 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                  <p className="mt-2 text-xs font-black text-slate-800 dark:text-slate-100">
                    اسحب ملف GLB أو glTF هنا لفحص الترويسة والميزانية محليًا
                  </p>
                  <label
                    htmlFor={glbFileInputId}
                    className="mt-3 inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
                  >
                    اختيار ملف من الجهاز
                    <input
                      id={glbFileInputId}
                      type="file"
                      accept=".glb,.gltf"
                      aria-label="اختيار ملف مجسم ثلاثي الأبعاد بصيغة GLB أو glTF للفحص المحلي"
                      onChange={handleGlbFileInputChange}
                      className="sr-only"
                    />
                  </label>
                </div>

                {/* Manual / Inspected Budget Inputs */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      اسم الملف
                    </span>
                    <input
                      type="text"
                      dir="ltr"
                      value={glbFileName}
                      onChange={(e) => {
                        setGlbFileName(e.target.value);
                        setLastAuditValidation(null);
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      حجم الملف (بايت — الحد {SERS_3D_MAX_ASSET_BYTES.toLocaleString("en-US")})
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={glbRawBytes}
                      onChange={(e) => {
                        setGlbRawBytes(Number(e.target.value) || 0);
                        setLastAuditValidation(null);
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      عدد المثلثات (الحد {SERS_3D_MAX_TRIANGLES.toLocaleString("en-US")})
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={glbTriangleCount}
                      onChange={(e) => {
                        setGlbTriangleCount(Number(e.target.value) || 0);
                        setLastAuditValidation(null);
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      أقصى دقة إكساء (الحد {SERS_3D_MAX_TEXTURE_PX}px)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={glbMaxTexturePx}
                      onChange={(e) => {
                        setGlbMaxTexturePx(Number(e.target.value) || 0);
                        setLastAuditValidation(null);
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      خوارزمية الضغط
                    </span>
                    <select
                      value={glbCodec}
                      onChange={(e) => {
                        setGlbCodec(e.target.value as Sers3dCompressionCodec);
                        setLastAuditValidation(null);
                      }}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <option value="meshopt">Meshopt (موصى به)</option>
                      <option value="draco">Draco</option>
                      <option value="procedural">Procedural</option>
                      <option value="uncompressed">غير مضغوط (Uncompressed)</option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      ترويسة GLB (Hex اختياري)
                    </span>
                    <input
                      type="text"
                      dir="ltr"
                      value={glbHeaderMagicHex}
                      onChange={(e) => {
                        setGlbHeaderMagicHex(e.target.value);
                        setLastAuditValidation(null);
                      }}
                      placeholder="676c5446"
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </label>
                </div>

                {/* Live Pass/Fail Diagnostics */}
                <div
                  data-testid="glb-budget-diagnostics"
                  className={`mt-4 rounded-2xl border p-4 ${
                    activeGlbDiagnostics.passed
                      ? "border-emerald-300 bg-emerald-50/70 dark:border-emerald-700 dark:bg-emerald-950/40"
                      : "border-rose-300 bg-rose-50/70 dark:border-rose-700 dark:bg-rose-950/40"
                  }`}
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      {activeGlbDiagnostics.passed ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-5 w-5 text-rose-700 dark:text-rose-300" aria-hidden="true" />
                      )}
                      <span className="text-sm font-black text-slate-900 dark:text-white">
                        {activeGlbDiagnostics.passed
                          ? "الأصل مطابق لبوابة الأداء الصفي (≤ ٤ ميجابايت)"
                          : "الأصل مرفوض — يتجاوز حدود ميزانية الصف"}
                      </span>
                    </div>
                    <span className="text-xs font-black tabular-nums text-slate-700 dark:text-slate-200">
                      استهلاك الميزانية:{" "}
                      {formatLabNumber(activeGlbDiagnostics.budgetRatioPct, numeralMode)}% (
                      {formatBytesMb(glbRawBytes, numeralMode)})
                    </span>
                  </div>

                  {activeGlbDiagnostics.errorsAr.length > 0 && (
                    <ul className="mt-2.5 space-y-1 text-xs font-bold text-rose-800 dark:text-rose-200">
                      {activeGlbDiagnostics.errorsAr.map((e, i) => (
                        <li key={i}>• {e}</li>
                      ))}
                    </ul>
                  )}

                  {activeGlbDiagnostics.warningsAr.length > 0 && (
                    <ul className="mt-2 space-y-1 text-xs font-semibold text-amber-900 dark:text-amber-200">
                      {activeGlbDiagnostics.warningsAr.map((w, i) => (
                        <li key={i}>• {w}</li>
                      ))}
                    </ul>
                  )}

                  {/* Copyable @gltf-transform/cli Recipe */}
                  <div className="mt-3 rounded-xl bg-slate-950 p-3 text-emerald-200">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#F3DFA2]">
                        أمر التحسين والضغط القياسي (@gltf-transform/cli):
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyOptimizeCommand()}
                        className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-white/20"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        نسخ الأمر
                      </button>
                    </div>
                    <pre
                      dir="ltr"
                      className="mt-1.5 overflow-x-auto text-[11px] leading-5 text-emerald-100"
                    >
                      {activeGlbDiagnostics.optimizeCommand}
                    </pre>
                  </div>

                  <div className="mt-3 flex justify-end">
                    <button
                      type="button"
                      disabled={auditBudgetMut.isPending}
                      data-testid="btn-persist-glb-audit"
                      onClick={() => void handleRunServerBudgetAudit()}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                    >
                      <FileCheck2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                      {auditBudgetMut.isPending
                        ? "جاري تسجيل الفحص..."
                        : "تشغيل وحفظ نتيجة الفحص في السجل"}
                    </button>
                  </div>
                </div>
              </section>

              {/* Persisted Asset Audits Log */}
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  سجل فحوصات الأصول المحفوظة ({formatLabNumber(assetAudits.length, numeralMode)})
                </h3>
                {assetAudits.length === 0 ? (
                  <p className="mt-3 rounded-2xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    لا توجد فحوصات محفوظة بعد؛ شغّل أول فحص من الأعلى لتوثيق التزام الأصول بسقف ٤ ميجابايت.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {assetAudits.map((audit) => (
                      <div
                        key={audit.id}
                        className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-800/60"
                      >
                        <div className="min-w-0">
                          <p dir="ltr" className="truncate font-mono text-xs font-bold text-slate-900 dark:text-white">
                            {audit.fileName}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                            {formatBytesMb(audit.rawBytes, numeralMode)} ·{" "}
                            {formatLabNumber(audit.triangleCount.toLocaleString("en-US"), numeralMode)}{" "}
                            مثلث · {formatLabNumber(audit.maxTexturePx, numeralMode)}px ·{" "}
                            {audit.compressionCodec}
                          </p>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 self-start rounded-full px-2.5 py-1 text-[11px] font-black sm:self-center ${
                            audit.gatePassed
                              ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                              : "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200"
                          }`}
                        >
                          {audit.gatePassed ? "اجتاز البوابة" : "مرفوض"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: Saudi Curriculum Alignment & Lesson Guide */}
          {activeTab === "curriculum-guide" && (
            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    مواءمة المنهج السعودي ودليل تنفيذ الحصة — {activeModel.titleAr}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                    {activeModel.curriculumUnitAr} · {activeModel.gradeBandAr}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={generatePdfMut.isPending}
                  onClick={() => void handleExportGuidePdf()}
                  className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                >
                  <FileDown className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  تصدير دليل الحصة PDF (قالب صفي احترافي)
                </button>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <h4 className="text-xs font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                    معايير الأداء الوظيفي للمعلم المرتبطة
                  </h4>
                  <ul className="mt-2.5 space-y-2 text-xs text-slate-700 dark:text-slate-200">
                    {(activeModel.suggestedStandards.length > 0
                      ? activeModel.suggestedStandards
                      : [...SERS_3D_DEFAULT_STANDARDS]
                    ).map((code) => (
                      <li
                        key={code}
                        className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900"
                      >
                        <span
                          dir="ltr"
                          className="inline-block rounded bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-black text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                        >
                          {code}
                        </span>
                        <p className="mt-1 leading-5">
                          {STANDARD_DESCRIPTIONS_AR[code] ?? "معيار أداء تربوي مرتبط بالتعلم النشط"}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <h4 className="text-xs font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                    إرشادات العرض الصفي على السبورات التفاعلية
                  </h4>
                  <ul className="mt-2.5 space-y-2 text-xs leading-6 text-slate-700 dark:text-slate-200">
                    <li>
                      • فعّل <strong>وضع البروجيكتور (28px+)</strong> عند العرض على سبورة الفصل لضمان وضوح العناوين من الصفوف الخلفية.
                    </li>
                    <li>
                      • استخدم <strong>حفظ للحصة بلا إنترنت</strong> قبل بداية الدرس لضمان استمرار العرض حتى عند ضعف شبكة المدرسة.
                    </li>
                    <li>
                      • في الأجهزة ذات الذاكرة المحدودة يتحول المحرك تلقائيًا إلى <strong>ثلاثي الأبعاد خفيف</strong> أو <strong>بديل SVG تفاعلي</strong> مع الحفاظ على جميع النقاط التعليمية.
                    </li>
                    <li>
                      • جميع ملفات PDF المُصدَّرة تعتمد الهوية الصفية المستقلة لمنصة سيرس بدون انتحال أي شعار وزاري.
                    </li>
                  </ul>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import AcademicWeekWidget from "@/components/AcademicWeekWidget";
import FreePerformanceCalculator from "@/components/FreePerformanceCalculator";
import FreeGradeAnalyzerWidget from "@/components/FreeGradeAnalyzerWidget";
import {
  Accessibility,
  ArrowLeft,
  Award,
  Baby,
  BarChart3,
  Bell,
  BookOpen,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Clock,
  FilePlus2,
  FileText,
  FolderOpen,
  GraduationCap,
  HeartHandshake,
  HeartPulse,
  LayoutGrid,
  Library,
  Medal,
  Radio,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Trophy,
  UploadCloud,
  UserCircle,
  Wand2,
  Wrench,
  X,
} from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import InstantReportLab, { type InstantReportLabDraft } from "@/components/InstantReportLab";
import RoleDiscoveryHubPanel from "@/components/RoleDiscoveryHubPanel";
import { useAuth } from "@/_core/hooks/useAuth";
import { safeAuthReturnPath } from "@shared/auth-return-path";
import {
  USER_FACING_CATALOG_META,
  resolveCatalogCardStatus,
  resolveUserFacingSectionStatus,
  stripInternalAuditCodes,
} from "@shared/catalog-status";
import {
  getSectionEntryRoute,
  getServiceEntryRoute,
  getSectionsByRole,
  getServiceAvailability,
  getTotalServicesCount,
  searchServices,
  sections,
  USER_ROLES,
  type Section,
  type ServiceAvailability,
  type UserRole,
} from "@/lib/data";

// ══════════════════════════════════════════════════════════════════════════════
// A28: Auth Draft Handoff Helpers (Preserves Unauthenticated Inputs Across Auth)
// ══════════════════════════════════════════════════════════════════════════════

export const HOME_AUTH_HANDOFF_KEY = "sers:home-auth-handoff:v1";

export type HomePendingDraftKind =
  | "quick_report"
  | "grade_analysis"
  | "performance_calculator"
  | "instant_report_lab";

export interface HomePendingDraftSnapshot {
  version: 1;
  kind: HomePendingDraftKind;
  title: string;
  note?: string;
  targetPath: string;
  payload: Record<string, unknown>;
  savedAt: string;
}

export function buildAuthRedirectWithReturnPath(
  authRoute: "/login" | "/register",
  returnPath: string,
): string {
  const safePath = safeAuthReturnPath(returnPath);
  if (safePath === "/") return authRoute;
  return `${authRoute}?returnTo=${encodeURIComponent(safePath)}`;
}

export function saveHomeAuthHandoffDraft(
  input: Omit<HomePendingDraftSnapshot, "version" | "savedAt">,
  storage?: Pick<Storage, "setItem">,
): HomePendingDraftSnapshot {
  const snapshot: HomePendingDraftSnapshot = {
    version: 1,
    kind: input.kind,
    title: input.title.trim() || "مسودة عمل محفوظة",
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    targetPath: safeAuthReturnPath(input.targetPath),
    payload: input.payload,
    savedAt: new Date().toISOString(),
  };
  const serialized = JSON.stringify(snapshot);
  if (storage) {
    storage.setItem(HOME_AUTH_HANDOFF_KEY, serialized);
    return snapshot;
  }
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HOME_AUTH_HANDOFF_KEY, serialized);
    } catch {
      // Ignore sessionStorage errors
    }
    try {
      window.localStorage.setItem(HOME_AUTH_HANDOFF_KEY, serialized);
    } catch {
      // Ignore localStorage errors
    }
  }
  return snapshot;
}

export function readHomeAuthHandoffDraft(
  storage?: Pick<Storage, "getItem">,
): HomePendingDraftSnapshot | null {
  const tryParse = (raw: string | null): HomePendingDraftSnapshot | null => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<HomePendingDraftSnapshot>;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        parsed.version !== 1 ||
        typeof parsed.kind !== "string" ||
        typeof parsed.title !== "string" ||
        typeof parsed.targetPath !== "string"
      ) {
        return null;
      }
      return {
        version: 1,
        kind: parsed.kind as HomePendingDraftKind,
        title: parsed.title,
        ...(typeof parsed.note === "string" ? { note: parsed.note } : {}),
        targetPath: safeAuthReturnPath(parsed.targetPath),
        payload:
          parsed.payload && typeof parsed.payload === "object" && !Array.isArray(parsed.payload)
            ? (parsed.payload as Record<string, unknown>)
            : {},
        savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
      };
    } catch {
      return null;
    }
  };

  if (storage) {
    return tryParse(storage.getItem(HOME_AUTH_HANDOFF_KEY));
  }
  if (typeof window === "undefined") return null;
  try {
    const fromSession = tryParse(window.sessionStorage.getItem(HOME_AUTH_HANDOFF_KEY));
    if (fromSession) return fromSession;
  } catch {
    // Ignore
  }
  try {
    return tryParse(window.localStorage.getItem(HOME_AUTH_HANDOFF_KEY));
  } catch {
    return null;
  }
}

export function clearHomeAuthHandoffDraft(storage?: Pick<Storage, "removeItem">): void {
  if (storage) {
    storage.removeItem(HOME_AUTH_HANDOFF_KEY);
    return;
  }
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(HOME_AUTH_HANDOFF_KEY);
  } catch {
    // Ignore
  }
  try {
    window.localStorage.removeItem(HOME_AUTH_HANDOFF_KEY);
  } catch {
    // Ignore
  }
}

const DRAFT_KIND_LABELS: Record<HomePendingDraftKind, string> = {
  quick_report: "مسودة سريعة من الصفحة الرئيسية",
  grade_analysis: "مسودة تحليل درجات",
  performance_calculator: "مسودة حاسبة الأداء الوظيفي",
  instant_report_lab: "مسودة مختبر التقرير الفوري",
};

type PrimaryActionCard = {
  id: string;
  label: string;
  subtitle: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  toneClass: string;
};

// F10 / K04 / R73-NEW-09: 3 clear Pillar-2 Arabic entry points + direct standalone report
export const HOME_PRIMARY_ENTRY_ACTIONS: readonly PrimaryActionCard[] = [
  {
    id: "have-file",
    label: "عندي شواهد وأريد تصنيفها",
    subtitle: "ارفع ملفك أو صورتك أو رابطك لربطه بالمعيار المناسب دون تشتيت.",
    path: "/evidence",
    icon: UploadCloud,
    toneClass: "bg-amber-300 text-slate-950 hover:bg-amber-200",
  },
  {
    id: "document-work",
    label: "نفّذت عملًا وأريد توثيقه",
    subtitle: "وثّق عملك المنفّذ بشواهد ومؤشرات أداء جاهزة للمراجعة والتصدير.",
    path: "/performance-evidence",
    icon: Award,
    toneClass: "bg-white text-teal-950 hover:bg-teal-50",
  },
  {
    id: "need-idea",
    label: "أحتاج مساعدة لإعداد الشواهد",
    subtitle: "أعدّ ورقة عمل أو خطة درس أو نشاطًا قابلًا للتعديل ثم وثّق تطبيقه الفعلي.",
    path: "/studio",
    icon: Wand2,
    toneClass: "border border-white/30 bg-white/15 text-white hover:bg-white/25",
  },
] as const;

const interactiveQuickTools = [
  { route: "/school-hub", title: "مركز إدارة المدرسة التنفيذي", desc: "لوحة المدير، التعاميم، اللجان، الاستئذان A4", badge: "مؤسسي", color: "#0F766E", icon: Building2 },
  { route: "/forms", title: "النماذج والتقارير الرسمية A4", desc: "33 نموذجًا بمخرجات PDF وWord قابلة للتعديل", badge: "سجل موحّد", color: "#0D6E6E", icon: FileText },
  { route: "/studio", title: "استوديو المعلم الذكي", desc: "تحضير، أوراق عمل، PPTX، نافس، صوت", badge: "مساعد إعداد", color: "#0F766E", icon: Sparkles },
  { route: "/performance-evidence", title: "شواهد الأداء الوظيفي", desc: "تصنيف وربط ومعاينة وتصدير انتقائي", badge: "سحابي محفوظ", color: "#059669", icon: Award },
  { route: "/self-evaluation", title: "التقويم الذاتي المدرسي", desc: "تقديرات اللجنة وخطط التحسين والشواهد", badge: "خطة تحسين", color: "#047857", icon: ClipboardCheck },
  { route: "/grade-analysis", title: "تحليل النتائج والدرجات", desc: "تشخيص قبلي/بعدي ومؤشرات إتقان دقيقة", badge: "تحليل موثّق", color: "#EA580C", icon: TrendingUp },
  { route: "/certificates", title: "صانع الشهادات", desc: "إصدار فردي وجماعي موثّق برمز تحقق", badge: "شهادات", color: "#D97706", icon: Medal },
  { route: "/portfolio", title: "ملف الإنجاز التفاعلي", desc: "تجميع الشواهد المعتمدة مع فهرس وQR", badge: "ملف إنجاز", color: "#7C3AED", icon: FolderOpen },
  { route: "/reviews", title: "المراجعات والاعتمادات", desc: "قرارات المراجعين على نسخ ثابتة مجمدة", badge: "نسخ ثابتة", color: "#6D28D9", icon: CheckSquare },
  { route: "/catalog", title: "كل الخدمات والأدوات", desc: "بحث شامل وفلاتر حسب الدور والاحتياج", badge: "دليل كامل", color: "#475569", icon: Wrench },
] as const;

const sectionIconMap: Record<string, React.ComponentType<{ className?: string; style?: React.CSSProperties }>> = {
  Award,
  FolderOpen,
  FileText,
  BarChart3,
  TrendingUp,
  HeartPulse,
  CalendarDays,
  ClipboardCheck,
  Medal,
  GraduationCap,
  BookOpen,
  Radio,
  Wrench,
  ShoppingBag,
  UserCircle,
};

const roleIconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutGrid,
  GraduationCap,
  Building2,
  HeartHandshake,
  Trophy,
  Baby,
  Accessibility,
};

const availabilityBadge: Record<ServiceAvailability, { label: string; className: string }> = {
  server: { label: "سحابي محفوظ", className: "bg-blue-50 text-blue-700 border-blue-200" },
  partial: { label: "مرتبط جزئيًا", className: "bg-amber-50 text-amber-800 border-amber-200" },
  local: { label: "أداة محلية", className: "bg-slate-100 text-slate-700 border-slate-200" },
  catalog: { label: "قريبًا في المتجر", className: "bg-amber-50 text-amber-800 border-amber-200" },
  planned: { label: "مخطط", className: "bg-slate-100 text-slate-600 border-slate-200" },
};

const workflow = [
  { label: "شاهد أو أصل", icon: Library },
  { label: "عمل", icon: FileText },
  { label: "نسخة", icon: ShieldCheck },
  { label: "مراجعة", icon: CheckSquare },
  { label: "مخرج", icon: Sparkles },
];

export default function Home() {
  const { isAuthenticated } = useAuth();
  const [location, navigate] = useLocation();
  const [selectedRole, setSelectedRole] = useState<UserRole>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showAllTools, setShowAllTools] = useState(false);
  const [activeSandboxTab, setActiveSandboxTab] = useState<"report" | "calculator" | "grades">("report");

  // A28: Quick draft state & explicit restore prompt after auth
  const [quickDraftTitle, setQuickDraftTitle] = useState("");
  const [quickDraftNote, setQuickDraftNote] = useState("");
  const [pendingAuthDraft, setPendingAuthDraft] = useState<HomePendingDraftSnapshot | null>(() =>
    readHomeAuthHandoffDraft(),
  );
  const [restoredNotice, setRestoredNotice] = useState<string | null>(null);

  useEffect(() => {
    const existing = readHomeAuthHandoffDraft();
    setPendingAuthDraft(existing);
  }, [isAuthenticated]);

  const totalServices = useMemo(() => getTotalServicesCount(), []);
  const filteredSections = useMemo(() => getSectionsByRole(selectedRole), [selectedRole]);
  const searchResults = useMemo(() => searchServices(searchQuery), [searchQuery]);
  const isSearching = searchQuery.trim().length > 0;

  const openSection = (section: Section) => {
    if (section.comingSoon) return;
    const entryRoute = getSectionEntryRoute(section) || section.route;
    if (entryRoute) navigate(entryRoute);
    else navigate("/catalog");
  };

  // A28: Save draft before routing unauthenticated user to /register or /login
  const handlePreserveDraftAndRoute = (
    kind: HomePendingDraftKind,
    title: string,
    targetPath: string,
    payload: Record<string, unknown> = {},
    authRoute: "/login" | "/register" = "/register",
    note?: string,
  ) => {
    const safeTarget = safeAuthReturnPath(targetPath);
    if (isAuthenticated) {
      navigate(safeTarget);
      return;
    }
    const saved = saveHomeAuthHandoffDraft({
      kind,
      title,
      ...(note ? { note } : {}),
      targetPath: safeTarget,
      payload,
    });
    setPendingAuthDraft(saved);
    navigate(buildAuthRedirectWithReturnPath(authRoute, safeTarget));
  };

  const handleSaveQuickDraft = (authRoute: "/login" | "/register" = "/register") => {
    const title = quickDraftTitle.trim();
    const note = quickDraftNote.trim();
    if (!title && !note) return;

    const draftTitle = title || "مسودة عمل جديدة";
    const saved = saveHomeAuthHandoffDraft({
      kind: "quick_report",
      title: draftTitle,
      note,
      targetPath: "/work",
      payload: {
        prefillTitle: draftTitle,
        prefillSummary: note,
      },
    });
    setPendingAuthDraft(saved);

    if (!isAuthenticated) {
      navigate(buildAuthRedirectWithReturnPath(authRoute, "/"));
      return;
    }
    try {
      window.sessionStorage.setItem(
        "sers:instant-report-prefill",
        JSON.stringify({ title: draftTitle, summary: note }),
      );
    } catch {
      // Ignore storage failures
    }
    navigate("/work");
  };

  // A28: Explicit user confirmation to restore the preserved draft after sign-in
  const handleConfirmRestorePendingDraft = () => {
    if (!pendingAuthDraft) return;
    const draft = pendingAuthDraft;
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(
          "sers:instant-report-prefill",
          JSON.stringify({
            title: draft.title,
            summary: draft.note ?? String(draft.payload.prefillSummary ?? ""),
            ...draft.payload,
          }),
        );
      } catch {
        // Ignore storage failures
      }
    }
    if (draft.kind === "quick_report") {
      setQuickDraftTitle(draft.title);
      setQuickDraftNote(draft.note ?? "");
    }
    clearHomeAuthHandoffDraft();
    setPendingAuthDraft(null);
    setRestoredNotice(`تمت استعادة مسودتك «${draft.title}» بنجاح — يمكنك استكمالها الآن.`);
    if (draft.targetPath && draft.targetPath !== "/") {
      navigate(safeAuthReturnPath(draft.targetPath));
    }
  };

  const handleDiscardPendingDraft = () => {
    clearHomeAuthHandoffDraft();
    setPendingAuthDraft(null);
    setRestoredNotice(null);
  };

  const handleInstantReportStart = (draft?: InstantReportLabDraft) => {
    if (!draft) {
      navigate("/work");
      return;
    }
    try {
      window.sessionStorage.setItem("sers:instant-report-prefill", JSON.stringify(draft));
    } catch {
      // Ignore if sessionStorage is unavailable
    }
    if (!isAuthenticated) {
      handlePreserveDraftAndRoute(
        "instant_report_lab",
        draft.title || "مسودة تقرير من المختبر الفوري",
        "/work",
        {
          prefillTitle: draft.title,
          prefillTemplate: draft.templateId,
          prefillSummary: draft.summary,
          prefillObjectives: draft.objectives,
          prefillSchool: draft.schoolName,
          prefillPreparer: draft.preparer,
          prefillMinistryLogo: draft.showMinistryLogo ? "1" : "0",
        },
        "/register",
        draft.summary,
      );
      return;
    }
    const params = new URLSearchParams();
    if (draft.title) params.set("prefillTitle", draft.title);
    if (draft.templateId) params.set("prefillTemplate", draft.templateId);
    if (draft.summary) params.set("prefillSummary", draft.summary);
    if (draft.objectives) params.set("prefillObjectives", draft.objectives);
    if (draft.schoolName) params.set("prefillSchool", draft.schoolName);
    if (draft.preparer) params.set("prefillPreparer", draft.preparer);
    params.set("prefillMinistryLogo", draft.showMinistryLogo ? "1" : "0");
    const qs = params.toString();
    navigate(qs ? `/work?${qs}` : "/work");
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />

      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl px-4 pt-16 pb-6 sm:px-6 sm:pt-16 sm:pb-8 lg:py-8">
          {/* ═══ A28: Explicit Draft Restore Confirmation Banner After Sign-In ═══ */}
          {pendingAuthDraft && isAuthenticated && (
            <section
              role="region"
              aria-label="استعادة المسودة المحفوظة بعد تسجيل الدخول"
              data-testid="home-draft-restore-prompt"
              className="mb-5 rounded-2xl border-2 border-teal-400 bg-teal-50 p-4 shadow-sm"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" />
                  <div>
                    <p className="text-xs font-extrabold text-teal-950">
                      لديك مسودة محفوظة قبل تسجيل الدخول ({DRAFT_KIND_LABELS[pendingAuthDraft.kind]})
                    </p>
                    <p className="mt-1 text-sm font-black text-slate-950">
                      «{pendingAuthDraft.title}»
                    </p>
                    {pendingAuthDraft.note && (
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-700">
                        {pendingAuthDraft.note}
                      </p>
                    )}
                    <p className="mt-1 text-[11px] text-slate-600">
                      لن يتم استبدال أي عمل قائم تلقائيًا — اختر تأكيد الاستعادة لفتح مسودتك بالضبط كما تركتها.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmRestorePendingDraft}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    تأكيد استعادة المسودة المحفوظة
                  </button>
                  <button
                    type="button"
                    onClick={handleDiscardPendingDraft}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
                  >
                    تجاهل المسودة
                  </button>
                </div>
              </div>
            </section>
          )}

          {restoredNotice && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-950"
            >
              <span>{restoredNotice}</span>
              <button
                type="button"
                aria-label="إغلاق إشعار الاستعادة"
                onClick={() => setRestoredNotice(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-emerald-800 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* ═══ Task-First Neutral Arabic Prompt (Phase 1.6 Calm Mobile-First Hero — K04 / F10) ═══ */}
          <section className="relative overflow-hidden rounded-3xl bg-gradient-to-l from-teal-900 via-teal-800 to-emerald-800 px-4 py-3.5 text-white shadow-md sm:p-6">
            <div className="pointer-events-none absolute -left-24 -top-24 h-56 w-56 rounded-full bg-emerald-400/15 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 right-10 h-48 w-48 rounded-full bg-cyan-300/10 blur-3xl" />

            <div className="relative space-y-3 sm:space-y-4">
              <div className="flex flex-col gap-2.5 lg:flex-row lg:items-end lg:justify-between">
                <div className="max-w-2xl">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-teal-50 backdrop-blur-sm">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                    منصة سيرس SERS — الشواهد والتقارير المدرسية
                  </div>
                  <h1
                    className="mt-1.5 text-lg font-black leading-tight text-white sm:text-2xl lg:text-3xl"
                    style={{ fontFamily: "'Tajawal', sans-serif" }}
                  >
                    ما الذي تريد إنجازه اليوم؟
                  </h1>
                  <p className="mt-1 hidden text-sm leading-6 text-teal-50/90 sm:block">
                    اختر إجراءً واحدًا للبدء فورًا — كل ملف أو نموذج أو تقرير ينتظم في سجل عمل واحد قابل للتعديل والطباعة والمراجعة.
                  </p>
                </div>

                {/* Instant Search Box */}
                <div className="w-full lg:w-80">
                  <label className="relative block">
                    <span className="sr-only">ابحث عن أداة أو خدمة تعليمية</span>
                    <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-teal-700" />
                    <input
                      type="text"
                      role="searchbox"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="ابحث: شاهد، بطاقة نشاط، شهادة، تحليل..."
                      className="min-h-11 w-full rounded-xl border border-white/40 bg-white/95 py-2 pr-10 pl-11 text-xs font-medium text-slate-900 placeholder:text-slate-500 shadow-sm outline-none focus:border-white focus:bg-white focus-visible:ring-2 focus-visible:ring-amber-300"
                    />
                    {isSearching && (
                      <button
                        type="button"
                        aria-label="مسح البحث"
                        onClick={() => setSearchQuery("")}
                        className="absolute left-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </label>
                </div>
              </div>

              {/* 3 Direct Primary One-Handed Actions */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3" data-testid="home-primary-actions">
                {HOME_PRIMARY_ENTRY_ACTIONS.map(action => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      data-testid={`home-entry-${action.id}`}
                      onClick={() => navigate(action.path)}
                      className={`group flex min-h-12 flex-col justify-between rounded-2xl px-3.5 py-2.5 text-right shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-teal-900 sm:min-h-14 sm:p-4 ${action.toneClass}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-sm font-black sm:text-base">
                          <Icon className="h-4 w-4 shrink-0 sm:h-5 sm:w-5" />
                          {action.label}
                        </span>
                        <ArrowLeft className="h-4 w-4 shrink-0 transition-transform group-hover:-translate-x-1" />
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-4 opacity-90 sm:mt-2 sm:text-xs sm:leading-5">{action.subtitle}</p>
                    </button>
                  );
                })}
              </div>

              {/* Direct Standalone Report CTA + Compact Workspace Links */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="home-standalone-report-cta"
                    onClick={() => navigate("/forms")}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 py-1.5 font-black text-slate-950 shadow-xs hover:bg-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    <FilePlus2 className="h-4 w-4 shrink-0" />
                    إنشاء تقرير مستقل (A4 / Word)
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/self-evaluation")}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 font-bold text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    التقويم الذاتي
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/school-hub")}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 font-bold text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    مركز المدرسة
                  </button>
                </div>
                {!isAuthenticated && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(buildAuthRedirectWithReturnPath("/login", "/"))}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/30 bg-teal-950/35 px-3.5 py-1.5 font-bold text-white hover:bg-teal-950/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                    >
                      <UserCircle className="h-4 w-4" />
                      تسجيل الدخول
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(buildAuthRedirectWithReturnPath("/register", "/"))}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 py-1.5 font-black text-slate-950 hover:bg-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    >
                      إنشاء حساب مجاني
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* ═══ Focused Quick-Access Strip (Appears Early on 390x844 — K04 / F10) ═══ */}
          {!isSearching && (
            <section className="mt-4" data-testid="home-quick-catalog">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-emerald-700">وصول سريع منظم</p>
                  <h2 className="mt-0.5 text-base font-black text-slate-950 sm:text-xl">
                    الوحدات الأساسية في المنصة
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAllTools(prev => !prev)}
                    className="inline-flex min-h-11 items-center rounded-xl px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    {showAllTools ? "إظهار عرض مختصر" : `عرض كل الأقسام (${totalServices} خدمة)`}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/catalog")}
                    className="inline-flex min-h-11 items-center rounded-xl px-2.5 text-xs font-bold text-teal-700 hover:bg-teal-50 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    الدليل الكامل ←
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                {interactiveQuickTools.map(tool => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.route}
                      type="button"
                      data-testid={`home-catalog-item-${tool.route.replace(/^\//, "")}`}
                      onClick={() => navigate(tool.route)}
                      className="group flex min-h-14 items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 text-right shadow-sm transition hover:-translate-y-0.5 hover:border-teal-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                    >
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                        style={{ backgroundColor: tool.color }}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold text-slate-900 group-hover:text-teal-800">
                          {tool.title}
                        </p>
                        <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-slate-600">
                          {tool.desc}
                        </p>
                        <span className="mt-1.5 inline-block rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[9px] font-bold text-slate-700">
                          {tool.badge}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* ═══ Concept A Compact Strip: Resume Last Draft + One Clear Next Step (Zero Clutter) ═══ */}
          {!isSearching && (
            <section className="mt-5 grid gap-4 lg:grid-cols-2">
              {/* Resume Last Draft & A28 Quick Draft Card */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-teal-700">أعمالك المحفوظة — متابعة العمل دون إعادة كتابة</p>
                    <h2 className="mt-0.5 text-base font-black text-slate-950">استكمل آخر مسودة</h2>
                  </div>
                  <BriefcaseBusiness className="h-5 w-5 text-teal-700" />
                </div>

                {pendingAuthDraft && !isAuthenticated ? (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                    <p className="text-xs font-extrabold text-amber-950">
                      مسودة محفوظة مؤقتًا: «{pendingAuthDraft.title}»
                    </p>
                    <p className="mt-1 text-[11px] text-amber-900">
                      ستبقى مسودتك محفوظة عند تسجيل الدخول أو إنشاء حساب، ثم نطلب تأكيدك الصريح لاستعادتها.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(buildAuthRedirectWithReturnPath("/login", pendingAuthDraft.targetPath))
                        }
                        className="min-h-11 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        سجّل الدخول لاستكمالها
                      </button>
                      <button
                        type="button"
                        onClick={handleDiscardPendingDraft}
                        className="min-h-11 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100"
                      >
                        مسح المسودة
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-700">
                        ابدأ مسودة سريعة (تُحفظ حتى لو سجّلت الدخول لاحقًا)
                      </span>
                      <input
                        type="text"
                        value={quickDraftTitle}
                        onChange={e => setQuickDraftTitle(e.target.value)}
                        placeholder="مثال: تقرير تطبيق استراتيجية القراءة الموجهة — الصف الثالث"
                        className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-teal-500 focus:bg-white focus-visible:ring-2 focus-visible:ring-teal-500"
                      />
                    </label>
                    <label className="block">
                      <span className="sr-only">ملاحظة أو ملخص المسودة السريعة</span>
                      <textarea
                        rows={2}
                        value={quickDraftNote}
                        onChange={e => setQuickDraftNote(e.target.value)}
                        placeholder="ملاحظة مختصرة عن التنفيذ الفعلي أو الشاهد المرفق (اختياري)..."
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-teal-500 focus:bg-white focus-visible:ring-2 focus-visible:ring-teal-500"
                      />
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!quickDraftTitle.trim() && !quickDraftNote.trim()}
                        onClick={() => handleSaveQuickDraft("/register")}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isAuthenticated ? "فتح المسودة في أعمالي" : "احفظ المسودة وأكمل بعد التسجيل"}
                        <ArrowLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate("/work")}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        فتح أعمالي
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* One Clear Next Gap / Action Cue */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-amber-700">الخطوة التالية الواضحة</p>
                      <h2 className="mt-0.5 text-base font-black text-slate-950">
                        {isAuthenticated ? "متابعة مهامك وشواهدك اليوم" : "ابدأ بشاهد موثّق أو أداة فورية"}
                      </h2>
                    </div>
                    <Bell className="h-5 w-5 text-amber-600" />
                  </div>
                  <p className="mt-2 text-xs leading-6 text-slate-600">
                    {isAuthenticated
                      ? "راجع حالة المراجعات المعلقة أو الإشعارات القابلة للتنفيذ مباشرة، دون أرقام افتراضية أو نسب إنجاز مصطنعة."
                      : "يمكنك تجربة النماذج الرسمية A4 ومحلل الدرجات المحلي وحاسبة الأداء مجانًا الآن، وعند رغبتك في الحفظ السحابي نحتفظ بمسودتك تلقائيًا عبر تسجيل الدخول."}
                  </p>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => navigate("/reviews")}
                    className="flex min-h-11 items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-right text-xs font-bold text-slate-800 hover:border-violet-300 hover:bg-violet-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
                  >
                    <span className="inline-flex items-center gap-2">
                      <CheckSquare className="h-4 w-4 text-violet-700" />
                      المراجعات والاعتمادات
                    </span>
                    <ArrowLeft className="h-3.5 w-3.5 text-slate-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/notifications")}
                    className="flex min-h-11 items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-right text-xs font-bold text-slate-800 hover:border-teal-300 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Bell className="h-4 w-4 text-teal-700" />
                      الإشعارات والتنبيهات
                    </span>
                    <ArrowLeft className="h-3.5 w-3.5 text-slate-400" />
                  </button>
                </div>
              </div>
            </section>
          )}

          <div className="mt-4">
            <AcademicWeekWidget />
          </div>

          {/* ═══ Live Search Results Overlay ═══ */}
          {isSearching ? (
            <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-bold text-slate-950">
                  نتائج البحث عن «{searchQuery.trim()}» ({searchResults.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="inline-flex min-h-11 items-center rounded-xl px-2.5 text-xs font-bold text-teal-700 hover:bg-teal-50 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  العودة للعرض الكامل
                </button>
              </div>
              {searchResults.length === 0 ? (
                <p className="mt-6 py-8 text-center text-sm text-slate-600">
                  لا توجد خدمة مطابقة؛ جرّب كلمة أخرى مثل «شهادات» أو «شواهد» أو «اختبار».
                </p>
              ) : (
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {searchResults.slice(0, 18).map(({ section, service }) => {
                    const legacyStatus = getServiceAvailability(section, service);
                    const route = getServiceEntryRoute(section, service);
                    const honestStatus = resolveCatalogCardStatus(section.id, service, Boolean(route));
                    const badge =
                      honestStatus === "excluded"
                        ? USER_FACING_CATALOG_META.excluded
                        : legacyStatus === "partial"
                          ? availabilityBadge.partial
                          : USER_FACING_CATALOG_META[honestStatus];
                    const targetRoute = route ?? `/catalog?q=${encodeURIComponent(service.title)}`;
                    return (
                      <button
                        key={service.id}
                        type="button"
                        onClick={() => navigate(targetRoute)}
                        className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 text-right transition hover:border-teal-300 hover:bg-white hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                            style={{ backgroundColor: section.color }}
                          >
                            {section.title}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.className}`}>
                            {badge.label}
                          </span>
                        </div>
                        <p className="mt-2 text-sm font-bold text-slate-900">{service.title}</p>
                        <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-600">
                          {stripInternalAuditCodes(service.userDescription ?? service.description)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <>
              {isAuthenticated && <RoleDiscoveryHubPanel compactOnHome />}

              {/* ═══ Calm Tabbed Instant Tools Strip (Reduces 6928px Mobile Clutter while Keeping All 3 Tools 1-Tap Accessible) ═══ */}
              <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-label="أدوات التجربة الفورية">
                <div className="flex flex-col gap-3 border-b border-slate-100 pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-bold text-teal-700">تجربة فورية في المتصفح</p>
                    <h2 className="mt-0.5 text-base font-black text-slate-950">معاينة التقرير، حاسبة الأداء، ومحلل الدرجات</h2>
                  </div>
                  <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="اختر أداة التجربة الفورية">
                    {(
                      [
                        { id: "report", label: "معاينة تقرير A4" },
                        { id: "calculator", label: "حاسبة الأداء" },
                        { id: "grades", label: "محلل الدرجات" },
                      ] as const
                    ).map(tabItem => (
                      <button
                        key={tabItem.id}
                        type="button"
                        role="tab"
                        aria-selected={activeSandboxTab === tabItem.id}
                        onClick={() => setActiveSandboxTab(tabItem.id)}
                        className={`min-h-11 rounded-xl px-3.5 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                          activeSandboxTab === tabItem.id
                            ? "bg-teal-700 text-white shadow-xs"
                            : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {tabItem.label}
                      </button>
                    ))}
                  </div>
                </div>

                {activeSandboxTab === "report" && (
                  <div className="-mt-4">
                    <InstantReportLab onStartRealWork={handleInstantReportStart} />
                  </div>
                )}
                {activeSandboxTab === "calculator" && (
                  <div className="mt-4">
                    <FreePerformanceCalculator
                      onSaveCta={() =>
                        handlePreserveDraftAndRoute(
                          "performance_calculator",
                          "مسودة تقدير الأداء الوظيفي (11 معيارًا)",
                          "/performance-evidence",
                          { source: "home-performance-calculator" },
                          "/register",
                        )
                      }
                    />
                  </div>
                )}
                {activeSandboxTab === "grades" && (
                  <div className="mt-4">
                    <FreeGradeAnalyzerWidget
                      onSaveCta={() =>
                        handlePreserveDraftAndRoute(
                          "grade_analysis",
                          "مسودة تحليل نتائج الطلاب",
                          "/modules/diagnostics",
                          { source: "home-grade-analyzer" },
                          "/register",
                        )
                      }
                    />
                  </div>
                )}
              </section>

              {/* ═══ Full Sections Catalog On Demand (Avoids Default Wall-of-Cards Clutter) ═══ */}
              {showAllTools && (
                <section className="mt-7">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <p className="text-xs font-bold text-teal-700">تصفّح حسب وظيفتك التعليمية</p>
                      <h2 className="mt-0.5 text-lg font-black text-slate-950 sm:text-xl">
                        {selectedRole === "all"
                          ? `جميع الأقسام التعليمية (${filteredSections.length})`
                          : `أقسام ${USER_ROLES.find(r => r.id === selectedRole)?.label ?? ""} (${filteredSections.length})`}
                      </h2>
                    </div>
                  </div>

                  <div
                    className="mt-3 flex gap-2 overflow-x-auto pb-2"
                    role="group"
                    aria-label="تصفية الأقسام حسب الدور الوظيفي"
                  >
                    {USER_ROLES.map(role => {
                      const RoleIcon = roleIconMap[role.icon] || LayoutGrid;
                      const active = selectedRole === role.id;
                      return (
                        <button
                          key={role.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedRole(role.id)}
                          className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                            active
                              ? "bg-teal-700 text-white shadow-sm"
                              : "border border-slate-200 bg-white text-slate-700 hover:border-teal-200 hover:bg-teal-50/50"
                          }`}
                        >
                          <RoleIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{role.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {filteredSections.map(section => {
                      const Icon = sectionIconMap[section.icon] || FileText;
                      const badge = resolveUserFacingSectionStatus(
                        section,
                        Boolean(getSectionEntryRoute(section) || (section.id === "11" && section.route)),
                      );
                      return (
                        <button
                          key={section.id}
                          type="button"
                          disabled={section.comingSoon}
                          onClick={() => openSection(section)}
                          className="group flex flex-col rounded-2xl border border-slate-200 bg-white p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:border-teal-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:cursor-not-allowed disabled:opacity-70"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                              style={{ backgroundColor: section.color }}
                            >
                              <Icon className="h-5 w-5" />
                            </div>
                            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.className}`}>
                              {section.comingSoon && <Clock className="h-3 w-3" />}
                              {badge.label}
                            </span>
                          </div>
                          <h3 className="mt-3 text-sm font-bold text-slate-950 group-hover:text-teal-800">
                            {section.title}
                          </h3>
                          <p className="mt-1.5 line-clamp-2 flex-1 text-xs leading-5 text-slate-600">
                            {section.description}
                          </p>
                          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] font-semibold text-slate-600">
                            <span>{section.services.length} خدمة</span>
                            <span className="inline-flex items-center gap-1 font-bold text-teal-700">
                              {section.comingSoon ? "مخطط" : "فتح القسم"}
                              {!section.comingSoon && <ArrowLeft className="h-3 w-3" />}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* ═══ Unified Workflow Strip ═══ */}
              <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
                <div className="mb-5">
                  <p className="text-xs font-bold text-teal-700">كيف يسير عملك؟</p>
                  <h2 className="mt-1 text-lg font-bold text-slate-950">دورة واحدة مترابطة بدل أدوات منفصلة</h2>
                </div>
                <div className="grid gap-2 sm:grid-cols-5">
                  {workflow.map((step, index) => {
                    const Icon = step.icon;
                    return (
                      <div key={step.label} className="relative rounded-xl bg-slate-50 p-4 text-center">
                        <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg bg-white text-teal-700 shadow-sm ring-1 ring-slate-100">
                          <Icon className="h-4 w-4" />
                        </div>
                        <p className="mt-2 text-xs font-bold text-slate-700">{step.label}</p>
                        {index < workflow.length - 1 && (
                          <ArrowLeft className="absolute -left-2 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-slate-300 sm:block" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

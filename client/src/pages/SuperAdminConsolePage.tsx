import React, { useRef, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import {
  Activity,
  Building2,
  CheckCircle2,
  FileText,
  Flag,
  Home,
  LayoutDashboard,
  Megaphone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  Users,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

type AdminTab = "flags" | "announcements" | "tickets";
type AnnouncementSeverity = "info" | "warning" | "maintenance" | "release";
type TicketStatus = "open" | "in_progress" | "waiting_user" | "resolved" | "closed";
type TicketStatusFilter = TicketStatus | "all";
type TicketPriorityFilter = "all" | "low" | "normal" | "high" | "urgent";

const SEVERITY_LABELS: Record<AnnouncementSeverity, string> = {
  info: "معلومة",
  warning: "تنبيه",
  maintenance: "صيانة",
  release: "تحديث جديد",
};

const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: "مفتوحة",
  in_progress: "قيد المعالجة",
  waiting_user: "بانتظار المستخدم",
  resolved: "تم الحل",
  closed: "مغلقة",
};

const TICKET_PRIORITY_LABELS: Record<Exclude<TicketPriorityFilter, "all">, string> = {
  low: "منخفضة",
  normal: "عادية",
  high: "عالية",
  urgent: "عاجلة",
};

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("ar-SA", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Asia/Riyadh",
    }).format(d);
  } catch {
    return d.toLocaleString("ar-SA");
  }
}

export default function SuperAdminConsolePage() {
  const [, navigate] = useLocation();
  const { user, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();

  const isAdmin = user?.role === "admin";
  const [activeTab, setActiveTab] = useState<AdminTab>("flags");

  // Feature Flag form state (preserves targeting arrays when editing an existing flag)
  const [flagKey, setFlagKey] = useState("");
  const [flagDescAr, setFlagDescAr] = useState("");
  const [flagEnabledGlobally, setFlagEnabledGlobally] = useState(false);
  const [flagRolloutPercent, setFlagRolloutPercent] = useState(0);
  const [flagTargetOrgIds, setFlagTargetOrgIds] = useState<number[] | undefined>(undefined);
  const [flagTargetPlans, setFlagTargetPlans] = useState<string[] | undefined>(undefined);
  const lastFlagActionRef = useRef<"save" | "enable" | "disable">("save");

  // Announcement composer state (preserves targetRoles & schedule when editing an existing announcement)
  const [editingAnnId, setEditingAnnId] = useState<number | undefined>(undefined);
  const [annTitleAr, setAnnTitleAr] = useState("");
  const [annBodyAr, setAnnBodyAr] = useState("");
  const [annSeverity, setAnnSeverity] = useState<AnnouncementSeverity>("info");
  const [annIsActive, setAnnIsActive] = useState(true);
  const [annTargetRoles, setAnnTargetRoles] = useState<string[] | undefined>(undefined);
  const [annStartsAt, setAnnStartsAt] = useState<string | undefined>(undefined);
  const [annEndsAt, setAnnEndsAt] = useState<string | null | undefined>(undefined);
  const lastAnnActionRef = useRef<"create" | "update" | "activate" | "deactivate">("create");

  // Tickets triage state
  const [ticketStatusFilter, setTicketStatusFilter] = useState<TicketStatusFilter>("all");
  const [ticketPriorityFilter, setTicketPriorityFilter] = useState<TicketPriorityFilter>("all");
  const [ticketDraftStatus, setTicketDraftStatus] = useState<Record<number, TicketStatus>>({});
  const [ticketDraftResolution, setTicketDraftResolution] = useState<Record<number, string>>({});

  // Admin-only queries (strictly disabled when user is not admin so non-admins never trigger errors)
  const overviewQuery = trpc.superAdmin.overview.useQuery(undefined, {
    enabled: isAdmin,
    staleTime: 15_000,
  });

  const flagsQuery = trpc.superAdmin.listFeatureFlags.useQuery(
    { limit: 100 },
    { enabled: isAdmin, staleTime: 15_000 },
  );

  const announcementsQuery = trpc.superAdmin.listAnnouncements.useQuery(
    { includeInactive: true, limit: 100 },
    { enabled: isAdmin, staleTime: 15_000 },
  );

  const ticketsQuery = trpc.supportTickets.adminList.useQuery(
    { status: ticketStatusFilter, priority: ticketPriorityFilter, limit: 100 },
    { enabled: isAdmin, staleTime: 10_000 },
  );

  const upsertFlagMutation = trpc.superAdmin.upsertFeatureFlag.useMutation({
    onSuccess: async (saved) => {
      const action = lastFlagActionRef.current;
      if (action === "enable") {
        toast.success(`تم تفعيل علم الميزة عالميًا (${saved.flagKey})`);
      } else if (action === "disable") {
        toast.success(`تم إيقاف التفعيل العالمي للميزة (${saved.flagKey})`);
      } else {
        toast.success(`تم حفظ علم الميزة (${saved.flagKey})`);
        setFlagKey("");
        setFlagDescAr("");
        setFlagEnabledGlobally(false);
        setFlagRolloutPercent(0);
        setFlagTargetOrgIds(undefined);
        setFlagTargetPlans(undefined);
      }
      await Promise.all([
        utils.superAdmin.listFeatureFlags.invalidate(),
        utils.superAdmin.overview.invalidate(),
      ]);
    },
    onError: (err) => {
      toast.error(err.message || "تعذّر حفظ علم الميزة");
    },
  });

  const upsertAnnouncementMutation = trpc.superAdmin.upsertAnnouncement.useMutation({
    onSuccess: async () => {
      const action = lastAnnActionRef.current;
      if (action === "deactivate") {
        toast.success("تم إيقاف الإعلان بنجاح");
      } else if (action === "activate") {
        toast.success("تم تفعيل الإعلان بنجاح");
      } else if (action === "update") {
        toast.success("تم تحديث الإعلان بنجاح");
      } else {
        toast.success("تم نشر الإعلان بنجاح");
      }
      if (action === "create" || action === "update") {
        setEditingAnnId(undefined);
        setAnnTitleAr("");
        setAnnBodyAr("");
        setAnnSeverity("info");
        setAnnIsActive(true);
        setAnnTargetRoles(undefined);
        setAnnStartsAt(undefined);
        setAnnEndsAt(undefined);
      }
      await Promise.all([
        utils.superAdmin.listAnnouncements.invalidate(),
        utils.superAdmin.overview.invalidate(),
        utils.announcements.active.invalidate(),
      ]);
    },
    onError: (err) => {
      toast.error(err.message || "تعذّر حفظ الإعلان");
    },
  });

  const updateTicketMutation = trpc.supportTickets.adminUpdateStatus.useMutation({
    onSuccess: async (updated) => {
      toast.success(`تم تحديث التذكرة ${updated.ticketNumber}`);
      await Promise.all([
        utils.supportTickets.adminList.invalidate(),
        utils.superAdmin.overview.invalidate(),
      ]);
    },
    onError: (err) => {
      toast.error(err.message || "تعذّر تحديث التذكرة");
    },
  });

  if (authLoading) {
    return (
      <main dir="rtl" className="min-h-screen bg-[#F8FAF9] px-4 pt-16 pb-16 sm:px-6 lg:py-8">
        <div className="mx-auto max-w-6xl space-y-4" aria-busy="true">
          <div className="h-28 animate-pulse rounded-3xl bg-white" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-2xl bg-white" />
            ))}
          </div>
        </div>
      </main>
    );
  }

  // Graceful Arabic non-admin denial card (never crashes, never exposes admin tables)
  if (!isAdmin) {
    return (
      <main
        dir="rtl"
        data-testid="super-admin-access-denied"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-16"
      >
        <div
          role="alert"
          className="w-full max-w-lg rounded-3xl border border-amber-200 bg-white p-8 text-center shadow-sm"
        >
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-800">
            <ShieldAlert className="h-8 w-8" aria-hidden="true" />
          </div>
          <h1
            className="mt-4 text-2xl font-black text-slate-950"
            style={{ fontFamily: "'Tajawal', sans-serif" }}
          >
            صلاحية محصورة بالإدارة العليا
          </h1>
          <p className="mt-2 text-sm leading-7 text-slate-600">
            هذه اللوحة مخصصة لمديري النظام فقط لإدارة أعلام الميزات، إعلانات المنصة، وفرز تذاكر الدعم الفني. لا يملك حسابك الحالي صلاحية الوصول إلى هذه الصفحة.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#094735] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
              <span>العودة إلى الرئيسية</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/status")}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-800 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
            >
              <Activity className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              <span>صفحة الحالة والدعم</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  const overview = overviewQuery.data;
  const flags = flagsQuery.data?.flags ?? [];
  const announcements = announcementsQuery.data?.announcements ?? [];
  const tickets = ticketsQuery.data?.tickets ?? [];

  const handleFlagSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanKey = flagKey.trim();
    if (cleanKey.length < 2 || flagDescAr.trim().length < 3) {
      toast.error("يرجى إدخال مفتاح ميزة صحيح ووصف عربي واضح.");
      return;
    }
    const existingFlag = flags.find(
      (f) => f.flagKey.toLowerCase() === cleanKey.toLowerCase(),
    );
    lastFlagActionRef.current = "save";
    upsertFlagMutation.mutate({
      flagKey: cleanKey,
      descriptionAr: flagDescAr.trim(),
      enabledGlobally: flagEnabledGlobally,
      rolloutPercent: Math.max(0, Math.min(100, Math.round(flagRolloutPercent))),
      targetOrgIds: flagTargetOrgIds ?? existingFlag?.targetOrgIds,
      targetPlans: flagTargetPlans ?? existingFlag?.targetPlans,
    });
  };

  const handleAnnouncementSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (annTitleAr.trim().length < 3 || annBodyAr.trim().length < 5) {
      toast.error("يرجى إدخال عنوان ونص واضح للإعلان.");
      return;
    }
    lastAnnActionRef.current = editingAnnId !== undefined ? "update" : "create";
    upsertAnnouncementMutation.mutate({
      id: editingAnnId,
      titleAr: annTitleAr.trim(),
      bodyAr: annBodyAr.trim(),
      severity: annSeverity,
      isActive: annIsActive,
      ...(editingAnnId !== undefined
        ? {
            targetRoles: annTargetRoles,
            startsAt: annStartsAt,
            endsAt: annEndsAt,
          }
        : {}),
    });
  };

  const refreshAll = () => {
    void overviewQuery.refetch();
    void flagsQuery.refetch();
    void announcementsQuery.refetch();
    void ticketsQuery.refetch();
  };

  return (
    <main
      dir="rtl"
      data-testid="super-admin-console-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pt-16 pb-20 sm:px-6 lg:py-8"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header */}
        <header className="flex flex-col gap-4 rounded-3xl border border-slate-200/90 bg-gradient-to-l from-[#0D5C46] to-[#0A4635] p-6 text-white shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="mr-12 min-w-0 lg:mr-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-extrabold text-amber-200">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>لوحة الإدارة العليا — منصة سيرس</span>
            </span>
            <h1
              className="mt-2.5 text-2xl font-black sm:text-3xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              إدارة التشغيل، أعلام الميزات، والدعم الفني
            </h1>
            <p className="mt-1 text-sm text-emerald-100/90">
              تحكم مركزي في الإطلاق التدريجي للميزات، الإعلانات التشغيلية، وفرز تذاكر المدارس والمستخدمين.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-bold text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>تحديث البيانات</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/admin")}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[#0D5C46] shadow-xs transition hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
              <span>لوحة القوالب</span>
            </button>
          </div>
        </header>

        {/* Overview Metrics */}
        <section aria-label="ملخص مؤشرات المنصة">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              {
                label: "المستخدمون",
                value: overview?.usersCount ?? 0,
                icon: Users,
              },
              {
                label: "المدارس",
                value: overview?.organizationsCount ?? 0,
                icon: Building2,
              },
              {
                label: "الأعمال السحابية",
                value: overview?.workItemsCount ?? 0,
                icon: FileText,
              },
              {
                label: "تذاكر مفتوحة",
                value: overview ? `${overview.openTicketsCount} / ${overview.totalTicketsCount}` : "—",
                icon: Ticket,
              },
              {
                label: "ميزات مفعّلة",
                value: overview
                  ? `${overview.activeFeatureFlagsCount} / ${overview.totalFeatureFlagsCount}`
                  : "—",
                icon: Flag,
              },
              {
                label: "إعلانات نشطة",
                value: overview
                  ? `${overview.activeAnnouncementsCount} / ${overview.totalAnnouncementsCount}`
                  : "—",
                icon: Megaphone,
              },
            ].map((metric) => {
              const Icon = metric.icon;
              return (
                <div
                  key={metric.label}
                  className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs"
                >
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-xs font-bold">{metric.label}</span>
                    <Icon className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                  </div>
                  <p className="mt-2 text-xl font-black text-slate-950" dir="ltr">
                    {overviewQuery.isLoading ? "…" : metric.value}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Tabs Navigation */}
        <div
          role="tablist"
          aria-label="أقسام الإدارة العليا"
          className="flex flex-wrap gap-2 rounded-2xl border border-slate-200/90 bg-white p-2 shadow-2xs"
        >
          {(
            [
              { id: "flags", label: `أعلام الميزات (${flags.length})`, icon: Flag },
              { id: "announcements", label: `إعلانات المنصة (${announcements.length})`, icon: Megaphone },
              { id: "tickets", label: `فرز تذاكر الدعم (${tickets.length})`, icon: Ticket },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
                  selected
                    ? "bg-[#0D5C46] text-white shadow-xs"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: Feature Flags Manager */}
        {activeTab === "flags" && (
          <section
            aria-label="إدارة أعلام الميزات"
            className="grid grid-cols-1 gap-6 lg:grid-cols-12"
          >
            <form
              onSubmit={handleFlagSubmit}
              className="space-y-4 rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-5"
            >
              <h2 className="text-base font-black text-slate-950">إضافة أو تحديث علم ميزة</h2>

              <div>
                <label htmlFor="admin-flag-key" className="mb-1.5 block text-xs font-bold text-slate-700">
                  مفتاح الميزة (إنجليزي)
                </label>
                <input
                  id="admin-flag-key"
                  type="text"
                  dir="ltr"
                  required
                  value={flagKey}
                  onChange={(e) => setFlagKey(e.target.value)}
                  placeholder="smart_docs_v2_rollout"
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                />
              </div>

              <div>
                <label htmlFor="admin-flag-desc" className="mb-1.5 block text-xs font-bold text-slate-700">
                  الوصف العربي للميزة
                </label>
                <textarea
                  id="admin-flag-desc"
                  rows={3}
                  required
                  value={flagDescAr}
                  onChange={(e) => setFlagDescAr(e.target.value)}
                  placeholder="تفعيل الإطلاق التدريجي لحزمة الوثائق الذكية..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="admin-flag-rollout" className="mb-1.5 block text-xs font-bold text-slate-700">
                    نسبة الإطلاق ({flagRolloutPercent}%)
                  </label>
                  <input
                    id="admin-flag-rollout"
                    type="number"
                    min={0}
                    max={100}
                    value={flagRolloutPercent}
                    onChange={(e) => setFlagRolloutPercent(Number(e.target.value) || 0)}
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>

                <div className="flex items-end pb-2">
                  <label
                    htmlFor="admin-flag-global"
                    className="flex min-h-11 cursor-pointer items-center gap-2 text-xs font-bold text-slate-800"
                  >
                    <input
                      id="admin-flag-global"
                      type="checkbox"
                      checked={flagEnabledGlobally}
                      onChange={(e) => setFlagEnabledGlobally(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                    />
                    <span>تفعيل عالمي للجميع</span>
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={upsertFlagMutation.isPending}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#094735] disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{upsertFlagMutation.isPending ? "جارٍ الحفظ..." : "حفظ علم الميزة"}</span>
              </button>
            </form>

            <div className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-7">
              <h2 className="text-base font-black text-slate-950">أعلام الميزات المسجلة</h2>
              {flags.length === 0 ? (
                <div className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center text-sm text-slate-600">
                  لا توجد أعلام ميزات مسجلة بعد. استخدم النموذج المجاور لإضافة أول علم ميزة.
                </div>
              ) : (
                <ul className="mt-4 space-y-3">
                  {flags.map((flag) => (
                    <li
                      key={flag.flagKey}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <code
                            dir="ltr"
                            className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-bold text-white"
                          >
                            {flag.flagKey}
                          </code>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              flag.enabledGlobally
                                ? "bg-emerald-100 text-emerald-900"
                                : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {flag.enabledGlobally ? "مفعّل عالميًا" : `إطلاق ${flag.rolloutPercent}%`}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-5 text-slate-700">
                          {flag.descriptionAr}
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setFlagKey(flag.flagKey);
                            setFlagDescAr(flag.descriptionAr);
                            setFlagEnabledGlobally(flag.enabledGlobally);
                            setFlagRolloutPercent(flag.rolloutPercent);
                            setFlagTargetOrgIds(flag.targetOrgIds);
                            setFlagTargetPlans(flag.targetPlans);
                          }}
                          className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          disabled={upsertFlagMutation.isPending}
                          onClick={() => {
                            lastFlagActionRef.current = flag.enabledGlobally ? "disable" : "enable";
                            upsertFlagMutation.mutate({
                              flagKey: flag.flagKey,
                              descriptionAr: flag.descriptionAr,
                              enabledGlobally: !flag.enabledGlobally,
                              rolloutPercent: flag.rolloutPercent,
                              targetOrgIds: flag.targetOrgIds,
                              targetPlans: flag.targetPlans,
                            });
                          }}
                          className={`min-h-11 rounded-xl px-3.5 py-2 text-xs font-bold text-white transition ${
                            flag.enabledGlobally
                              ? "bg-amber-700 hover:bg-amber-800"
                              : "bg-[#0D5C46] hover:bg-[#094735]"
                          }`}
                        >
                          {flag.enabledGlobally ? "إيقاف عالمي" : "تفعيل عالمي"}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* TAB 2: Platform Announcements Composer */}
        {activeTab === "announcements" && (
          <section
            aria-label="إدارة إعلانات المنصة"
            className="grid grid-cols-1 gap-6 lg:grid-cols-12"
          >
            <form
              onSubmit={handleAnnouncementSubmit}
              className="space-y-4 rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-black text-slate-950">
                  {editingAnnId ? "تعديل الإعلان" : "إنشاء إعلان عام جديد"}
                </h2>
                {editingAnnId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAnnId(undefined);
                      setAnnTitleAr("");
                      setAnnBodyAr("");
                      setAnnSeverity("info");
                      setAnnIsActive(true);
                      setAnnTargetRoles(undefined);
                      setAnnStartsAt(undefined);
                      setAnnEndsAt(undefined);
                    }}
                    className="text-xs font-bold text-slate-600 underline"
                  >
                    إلغاء التعديل
                  </button>
                )}
              </div>

              <div>
                <label htmlFor="admin-ann-title" className="mb-1.5 block text-xs font-bold text-slate-700">
                  عنوان الإعلان
                </label>
                <input
                  id="admin-ann-title"
                  type="text"
                  required
                  value={annTitleAr}
                  onChange={(e) => setAnnTitleAr(e.target.value)}
                  placeholder="مثال: تحديث محرك الوثائق الذكية للإصدار 8.0"
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                />
              </div>

              <div>
                <label htmlFor="admin-ann-body" className="mb-1.5 block text-xs font-bold text-slate-700">
                  نص الإعلان
                </label>
                <textarea
                  id="admin-ann-body"
                  rows={4}
                  required
                  value={annBodyAr}
                  onChange={(e) => setAnnBodyAr(e.target.value)}
                  placeholder="اكتب تفاصيل التحديث أو نافذة الصيانة بوضوح للمستخدمين..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="admin-ann-severity" className="mb-1.5 block text-xs font-bold text-slate-700">
                    نوع الإعلان
                  </label>
                  <select
                    id="admin-ann-severity"
                    value={annSeverity}
                    onChange={(e) => setAnnSeverity(e.target.value as AnnouncementSeverity)}
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  >
                    {(Object.entries(SEVERITY_LABELS) as Array<[AnnouncementSeverity, string]>).map(
                      ([val, lbl]) => (
                        <option key={val} value={val}>
                          {lbl}
                        </option>
                      ),
                    )}
                  </select>
                </div>

                <div className="flex items-end pb-2">
                  <label
                    htmlFor="admin-ann-active"
                    className="flex min-h-11 cursor-pointer items-center gap-2 text-xs font-bold text-slate-800"
                  >
                    <input
                      id="admin-ann-active"
                      type="checkbox"
                      checked={annIsActive}
                      onChange={(e) => setAnnIsActive(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                    />
                    <span>إعلان نشط ومُعلن</span>
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={upsertAnnouncementMutation.isPending}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#094735] disabled:opacity-60"
              >
                <Megaphone className="h-4 w-4" aria-hidden="true" />
                <span>
                  {upsertAnnouncementMutation.isPending
                    ? "جارٍ الحفظ..."
                    : editingAnnId
                      ? "حفظ التعديلات"
                      : "نشر الإعلان"}
                </span>
              </button>
            </form>

            <div className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-7">
              <h2 className="text-base font-black text-slate-950">سجل الإعلانات</h2>
              {announcements.length === 0 ? (
                <div className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center text-sm text-slate-600">
                  لا توجد إعلانات مسجلة بعد.
                </div>
              ) : (
                <ul className="mt-4 space-y-3">
                  {announcements.map((ann) => (
                    <li
                      key={ann.id}
                      className="rounded-2xl border border-slate-200/90 bg-slate-50/60 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-slate-800">
                              {SEVERITY_LABELS[ann.severity] ?? ann.severity}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                ann.isActive
                                  ? "bg-emerald-100 text-emerald-900"
                                  : "bg-slate-200 text-slate-600"
                              }`}
                            >
                              {ann.isActive ? "نشط" : "متوقف"}
                            </span>
                          </div>
                          <h3 className="mt-2 text-sm font-black text-slate-950">{ann.titleAr}</h3>
                          <p className="mt-1 text-xs leading-5 text-slate-700">{ann.bodyAr}</p>
                        </div>

                        <div className="flex shrink-0 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAnnId(ann.id);
                              setAnnTitleAr(ann.titleAr);
                              setAnnBodyAr(ann.bodyAr);
                              setAnnSeverity(ann.severity);
                              setAnnIsActive(ann.isActive);
                              setAnnTargetRoles(ann.targetRoles);
                              setAnnStartsAt(ann.startsAt);
                              setAnnEndsAt(ann.endsAt);
                            }}
                            className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                          >
                            تعديل
                          </button>
                          <button
                            type="button"
                            disabled={upsertAnnouncementMutation.isPending}
                            onClick={() => {
                              lastAnnActionRef.current = ann.isActive ? "deactivate" : "activate";
                              upsertAnnouncementMutation.mutate({
                                id: ann.id,
                                titleAr: ann.titleAr,
                                bodyAr: ann.bodyAr,
                                severity: ann.severity,
                                isActive: !ann.isActive,
                                targetRoles: ann.targetRoles,
                                startsAt: ann.startsAt,
                                endsAt: ann.endsAt,
                              });
                            }}
                            className="min-h-11 rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
                          >
                            {ann.isActive ? "إيقاف" : "تفعيل"}
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* TAB 3: Support Tickets Triage Table */}
        {activeTab === "tickets" && (
          <section
            aria-label="جدول فرز تذاكر الدعم الفني"
            className="rounded-3xl border border-slate-200/90 bg-white p-5 shadow-xs"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-slate-950">فرز تذاكر الدعم الفني</h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  تحديث حالة التذاكر وكتابة رد الدعم الفني ليظهر مباشرة للمستخدم في صفحة الحالة والدعم.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div>
                  <label htmlFor="admin-filter-status" className="sr-only">
                    تصفية حسب الحالة
                  </label>
                  <select
                    id="admin-filter-status"
                    value={ticketStatusFilter}
                    onChange={(e) => setTicketStatusFilter(e.target.value as TicketStatusFilter)}
                    className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800"
                  >
                    <option value="all">جميع الحالات</option>
                    {(Object.entries(TICKET_STATUS_LABELS) as Array<[TicketStatus, string]>).map(
                      ([val, lbl]) => (
                        <option key={val} value={val}>
                          {lbl}
                        </option>
                      ),
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="admin-filter-priority" className="sr-only">
                    تصفية حسب الأولوية
                  </label>
                  <select
                    id="admin-filter-priority"
                    value={ticketPriorityFilter}
                    onChange={(e) => setTicketPriorityFilter(e.target.value as TicketPriorityFilter)}
                    className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800"
                  >
                    <option value="all">جميع الأولويات</option>
                    {(
                      Object.entries(TICKET_PRIORITY_LABELS) as Array<
                        [Exclude<TicketPriorityFilter, "all">, string]
                      >
                    ).map(([val, lbl]) => (
                      <option key={val} value={val}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {tickets.length === 0 ? (
              <div className="mt-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center text-sm text-slate-600">
                لا توجد تذاكر مطابقة لمعايير التصفية الحالية.
              </div>
            ) : (
              <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full min-w-[740px] border-collapse text-right text-xs">
                  <caption className="sr-only">قائمة تذاكر الدعم الفني وإجراءات المعالجة</caption>
                  <thead className="bg-slate-50 text-slate-700">
                    <tr>
                      <th scope="col" className="border-b border-slate-200 px-3.5 py-3 font-extrabold">
                        الرقم والتاريخ
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3.5 py-3 font-extrabold">
                        الموضوع والتفاصيل
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3.5 py-3 font-extrabold">
                        الأولوية
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3.5 py-3 font-extrabold">
                        الحالة والرد
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3.5 py-3 font-extrabold">
                        إجراء
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {tickets.map((ticket) => {
                      const nextStatus = ticketDraftStatus[ticket.id] ?? ticket.status;
                      const nextResolution =
                        ticketDraftResolution[ticket.id] ?? ticket.resolutionAr ?? "";
                      return (
                        <tr key={ticket.id} className="align-top hover:bg-slate-50/60">
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <span dir="ltr" className="block font-mono font-bold text-slate-900">
                              {ticket.ticketNumber}
                            </span>
                            <span className="mt-0.5 block text-[11px] text-slate-500">
                              {formatDateShort(ticket.createdAt)}
                            </span>
                          </td>
                          <td className="max-w-xs px-3.5 py-3">
                            <p className="font-extrabold text-slate-950">{ticket.subjectAr}</p>
                            <p className="mt-1 line-clamp-3 leading-5 text-slate-600">
                              {ticket.descriptionAr}
                            </p>
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-bold text-slate-800">
                              {TICKET_PRIORITY_LABELS[ticket.priority] ?? ticket.priority}
                            </span>
                          </td>
                          <td className="min-w-[230px] space-y-2 px-3.5 py-3">
                            <select
                              aria-label={`حالة التذكرة ${ticket.ticketNumber}`}
                              value={nextStatus}
                              onChange={(e) =>
                                setTicketDraftStatus((prev) => ({
                                  ...prev,
                                  [ticket.id]: e.target.value as TicketStatus,
                                }))
                              }
                              className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
                            >
                              {(
                                Object.entries(TICKET_STATUS_LABELS) as Array<
                                  [TicketStatus, string]
                                >
                              ).map(([val, lbl]) => (
                                <option key={val} value={val}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              aria-label={`رد الدعم للتذكرة ${ticket.ticketNumber}`}
                              value={nextResolution}
                              onChange={(e) =>
                                setTicketDraftResolution((prev) => ({
                                  ...prev,
                                  [ticket.id]: e.target.value,
                                }))
                              }
                              placeholder="ملاحظة الحل أو الرد للمستخدم..."
                              className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                            />
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <button
                              type="button"
                              disabled={updateTicketMutation.isPending}
                              onClick={() =>
                                updateTicketMutation.mutate({
                                  id: ticket.id,
                                  status: nextStatus,
                                  resolutionAr: nextResolution.trim() || null,
                                })
                              }
                              className="min-h-11 rounded-xl bg-[#0D5C46] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#094735] disabled:opacity-60"
                            >
                              حفظ التحديث
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

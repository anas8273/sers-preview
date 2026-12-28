import React, { useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Info,
  LifeBuoy,
  LogIn,
  Megaphone,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Ticket,
  Wrench,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

const TICKET_CATEGORY_OPTIONS = [
  { value: "technical", label: "مشكلة تقنية" },
  { value: "exports", label: "التصدير والطباعة" },
  { value: "certificates", label: "الشهادات والتحقق" },
  { value: "standards", label: "المعايير والتقويم" },
  { value: "account", label: "الحساب والمدرسة" },
  { value: "billing", label: "الباقات والترقية" },
  { value: "general", label: "استفسار عام" },
] as const;

type TicketCategoryValue = (typeof TICKET_CATEGORY_OPTIONS)[number]["value"];

const TICKET_PRIORITY_OPTIONS = [
  { value: "low", label: "منخفضة" },
  { value: "normal", label: "عادية" },
  { value: "high", label: "عالية" },
  { value: "urgent", label: "عاجلة" },
] as const;

type TicketPriorityValue = (typeof TICKET_PRIORITY_OPTIONS)[number]["value"];

type TicketStatusFilter = "all" | "open" | "in_progress" | "waiting_user" | "resolved" | "closed";

const TICKET_STATUS_META: Record<
  Exclude<TicketStatusFilter, "all">,
  { label: string; badgeClass: string }
> = {
  open: {
    label: "مفتوحة",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-900",
  },
  in_progress: {
    label: "قيد المعالجة",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-900",
  },
  waiting_user: {
    label: "بانتظار ردك",
    badgeClass: "border-purple-200 bg-purple-50 text-purple-900",
  },
  resolved: {
    label: "تم الحل",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
  },
  closed: {
    label: "مغلقة",
    badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
  },
};

const TICKET_PRIORITY_META: Record<TicketPriorityValue, { label: string; badgeClass: string }> = {
  low: { label: "منخفضة", badgeClass: "bg-slate-100 text-slate-700" },
  normal: { label: "عادية", badgeClass: "bg-teal-50 text-teal-900" },
  high: { label: "عالية", badgeClass: "bg-amber-100 text-amber-950" },
  urgent: { label: "عاجلة", badgeClass: "bg-rose-100 text-rose-900" },
};

const ANNOUNCEMENT_SEVERITY_META = {
  info: {
    label: "معلومة",
    icon: Info,
    boxClass: "border-sky-200 bg-sky-50/70 text-sky-950",
    badgeClass: "bg-sky-100 text-sky-900",
  },
  warning: {
    label: "تنبيه",
    icon: AlertTriangle,
    boxClass: "border-amber-200 bg-amber-50/75 text-amber-950",
    badgeClass: "bg-amber-100 text-amber-950",
  },
  maintenance: {
    label: "صيانة مجدولة",
    icon: Wrench,
    boxClass: "border-orange-200 bg-orange-50/75 text-orange-950",
    badgeClass: "bg-orange-100 text-orange-950",
  },
  release: {
    label: "تحديث جديد",
    icon: Sparkles,
    boxClass: "border-emerald-200 bg-emerald-50/70 text-emerald-950",
    badgeClass: "bg-emerald-100 text-emerald-900",
  },
} as const;

function formatSaudiDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("ar-SA", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Riyadh",
    }).format(parsed);
  } catch {
    return parsed.toLocaleString("ar-SA");
  }
}

function getCategoryLabel(category: string): string {
  return (
    TICKET_CATEGORY_OPTIONS.find((opt) => opt.value === category)?.label ?? category
  );
}

export default function StatusSupportPage() {
  const [, navigate] = useLocation();
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const utils = trpc.useUtils();

  const [subjectAr, setSubjectAr] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [category, setCategory] = useState<TicketCategoryValue>("technical");
  const [priority, setPriority] = useState<TicketPriorityValue>("normal");
  const [statusFilter, setStatusFilter] = useState<TicketStatusFilter>("all");
  const [formError, setFormError] = useState<string | null>(null);

  const healthQuery = trpc.status.healthSummary.useQuery(undefined, {
    staleTime: 15_000,
    refetchInterval: 60_000,
  });

  const announcementsQuery = trpc.announcements.active.useQuery(undefined, {
    staleTime: 30_000,
  });

  const myTicketsQuery = trpc.supportTickets.listMine.useQuery(
    { status: statusFilter, limit: 50 },
    {
      enabled: isAuthenticated,
      staleTime: 10_000,
    },
  );

  const createTicketMutation = trpc.supportTickets.create.useMutation({
    onSuccess: async (created) => {
      toast.success(`تم تسجيل تذكرتك بنجاح (${created.ticketNumber})`, {
        description: "سيراجع فريق الدعم الفني الطلب ويرد عليك في أقرب وقت.",
      });
      setSubjectAr("");
      setDescriptionAr("");
      setCategory("technical");
      setPriority("normal");
      setFormError(null);
      await utils.supportTickets.listMine.invalidate();
    },
    onError: (err) => {
      const msg = err.message || "تعذّر إرسال تذكرة الدعم، يرجى المحاولة مرة أخرى.";
      setFormError(msg);
      toast.error(msg);
    },
  });

  const handleSubmitTicket = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanSubject = subjectAr.trim();
    const cleanDesc = descriptionAr.trim();
    if (cleanSubject.length < 4) {
      setFormError("يرجى كتابة عنوان واضح للتذكرة (4 أحرف على الأقل).");
      return;
    }
    if (cleanDesc.length < 10) {
      setFormError("يرجى توضيح تفاصيل المشكلة أو الطلب (10 أحرف على الأقل).");
      return;
    }
    setFormError(null);
    createTicketMutation.mutate({
      subjectAr: cleanSubject,
      descriptionAr: cleanDesc,
      category,
      priority,
    });
  };

  const health = healthQuery.data;
  const isOperational = health?.status === "operational";
  const announcements = announcementsQuery.data?.announcements ?? [];
  const tickets = myTicketsQuery.data?.tickets ?? [];

  return (
    <main
      dir="rtl"
      data-testid="status-support-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pt-16 pb-20 sm:px-6 lg:py-8"
    >
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Page Header */}
        <header className="flex flex-col gap-4 rounded-3xl border border-slate-200/90 bg-white p-6 shadow-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="mr-12 min-w-0 lg:mr-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0D5C46]/20 bg-[#0D5C46]/8 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
              <LifeBuoy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>مركز الحالة والدعم الفني</span>
            </span>
            <h1
              className="mt-2.5 text-2xl font-black text-slate-950 sm:text-3xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              حالة منصة سيرس والدعم الفني
            </h1>
            <p className="mt-1.5 text-sm leading-6 text-slate-600">
              متابعة فورية لجاهزية خدمات المنصة، الإعلانات التشغيلية، وفتح تذاكر الدعم ومتابعتها.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void healthQuery.refetch();
                void announcementsQuery.refetch();
                if (isAuthenticated) void myTicketsQuery.refetch();
              }}
              disabled={healthQuery.isFetching}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-800 shadow-2xs transition hover:border-[#0D5C46]/40 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
            >
              <RefreshCw
                className={`h-4 w-4 text-[#0D5C46] ${healthQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>تحديث الحالة</span>
            </button>

            {user?.role === "admin" && (
              <button
                type="button"
                onClick={() => navigate("/super-admin")}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#094735] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>لوحة الإدارة العليا</span>
              </button>
            )}
          </div>
        </header>

        {/* Section 1: Live Platform Health Summary */}
        <section
          aria-labelledby="status-health-heading"
          data-testid="status-health-section"
          className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2
                id="status-health-heading"
                className="text-lg font-extrabold text-slate-950"
              >
                الحالة التشغيلية للخدمات
              </h2>
            </div>
            {health && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-700">
                  الإصدار <bdi dir="ltr">{health.version}</bdi>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <span>آخر فحص: {formatSaudiDateTime(health.checkedAt)}</span>
                </span>
              </div>
            )}
          </div>

          {healthQuery.isLoading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              <div className="h-16 w-full animate-pulse rounded-2xl bg-slate-100" />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-16 animate-pulse rounded-2xl bg-slate-100" />
                ))}
              </div>
            </div>
          ) : healthQuery.isError ? (
            <div
              role="alert"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"
            >
              <span>تعذّر الاتصال بخدمة فحص الحالة في الوقت الحالي.</span>
              <button
                type="button"
                onClick={() => void healthQuery.refetch()}
                className="min-h-11 rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : health ? (
            <>
              <div
                className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-4 ${
                  isOperational
                    ? "border-emerald-200 bg-emerald-50/80 text-emerald-950"
                    : "border-amber-200 bg-amber-50/80 text-amber-950"
                }`}
              >
                <div className="flex items-center gap-3">
                  {isOperational ? (
                    <CheckCircle2 className="h-6 w-6 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-6 w-6 shrink-0 text-amber-700" aria-hidden="true" />
                  )}
                  <div>
                    <p className="text-sm font-black">
                      {isOperational
                        ? "جميع الأنظمة الأساسية تعمل بكفاءة واستقرار"
                        : "بعض الخدمات تعمل في وضع مقلّص أو محلي حاليًا"}
                    </p>
                    <p className="mt-0.5 text-xs opacity-85">
                      يتم الفحص المباشر لواجهة البرمجة وقاعدة البيانات وبوابة التحقق ومحرك التصدير.
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
                    isOperational
                      ? "bg-[#0D5C46] text-white"
                      : "bg-amber-700 text-white"
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-white" aria-hidden="true" />
                  <span>{isOperational ? "تشغيل طبيعي" : "أداء مقلّص"}</span>
                </span>
              </div>

              <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {health.components.map((component) => {
                  const ok = component.status === "operational";
                  const degraded = component.status === "degraded";
                  return (
                    <li
                      key={component.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/60 px-4 py-3.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {component.nameAr}
                        </p>
                        {typeof component.latencyMs === "number" && (
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            زمن الاستجابة: <bdi dir="ltr">{component.latencyMs} ms</bdi>
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${
                          ok
                            ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                            : degraded
                              ? "border-amber-200 bg-amber-50 text-amber-900"
                              : "border-slate-300 bg-slate-100 text-slate-700"
                        }`}
                      >
                        {ok ? "يعمل بكفاءة" : degraded ? "متأثر جزئيًا" : "وضع محلي"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </section>

        {/* Section 2: Active Platform Announcements */}
        <section
          aria-labelledby="status-announcements-heading"
          data-testid="status-announcements-section"
          className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-xs"
        >
          <div className="flex items-center gap-2.5">
            <Megaphone className="h-5 w-5 text-[#C8A24A]" aria-hidden="true" />
            <h2
              id="status-announcements-heading"
              className="text-lg font-extrabold text-slate-950"
            >
              الإعلانات والتحديثات التشغيلية
            </h2>
          </div>

          {announcementsQuery.isLoading ? (
            <div className="mt-4 space-y-2.5" aria-busy="true">
              <div className="h-16 animate-pulse rounded-2xl bg-slate-100" />
            </div>
          ) : announcements.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center text-sm text-slate-600">
              لا توجد إعلانات صيانة أو تنبيهات تشغيلية نشطة في الوقت الحالي.
            </div>
          ) : (
            <ul className="mt-4 space-y-3">
              {announcements.map((ann) => {
                const meta = ANNOUNCEMENT_SEVERITY_META[ann.severity] ?? ANNOUNCEMENT_SEVERITY_META.info;
                const Icon = meta.icon;
                return (
                  <li
                    key={ann.id}
                    className={`rounded-2xl border p-4 ${meta.boxClass}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                        <h3 className="text-sm font-black">{ann.titleAr}</h3>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                    </div>
                    <p className="mt-2 text-sm leading-6 opacity-90">{ann.bodyAr}</p>
                    <p className="mt-2 text-[11px] opacity-75">
                      بدأ: {formatSaudiDateTime(ann.startsAt)}
                      {ann.endsAt ? ` · ينتهي: ${formatSaudiDateTime(ann.endsAt)}` : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Section 3: Support Ticket Creation & Tracking */}
        <section
          aria-labelledby="status-support-desk-heading"
          data-testid="status-support-tickets-section"
          className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-xs"
        >
          <div className="flex items-center gap-2.5">
            <Ticket className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2
              id="status-support-desk-heading"
              className="text-lg font-extrabold text-slate-950"
            >
              تذاكر الدعم الفني والمساعدة
            </h2>
          </div>

          {authLoading ? (
            <div className="mt-4 h-36 animate-pulse rounded-2xl bg-slate-100" aria-busy="true" />
          ) : !isAuthenticated ? (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-6 text-center">
              <HelpCircle className="mx-auto h-9 w-9 text-[#0D5C46]" aria-hidden="true" />
              <h3 className="mt-3 text-base font-extrabold text-slate-900">
                سجّل الدخول لفتح تذكرة دعم أو متابعة طلباتك
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-6 text-slate-600">
                يمكنك الاطلاع على حالة المنصة والإعلانات أعلاه دون تسجيل دخول، ولحماية خصوصية حسابك ومدرستك يتطلب فتح التذاكر تسجيل الدخول أولًا.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <a
                  href="/login?returnTo=%2Fstatus"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#094735] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  <span>تسجيل الدخول</span>
                </a>
              </div>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Create Support Ticket Form */}
              <form
                onSubmit={handleSubmitTicket}
                className="space-y-4 rounded-2xl border border-slate-200/90 bg-slate-50/60 p-5 lg:col-span-5"
                noValidate
              >
                <h3 className="text-sm font-black text-slate-950">فتح تذكرة دعم فني جديدة</h3>

                {formError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-900"
                  >
                    {formError}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="support-ticket-subject"
                    className="mb-1.5 block text-xs font-bold text-slate-700"
                  >
                    عنوان الطلب
                  </label>
                  <input
                    id="support-ticket-subject"
                    type="text"
                    required
                    maxLength={255}
                    value={subjectAr}
                    onChange={(e) => setSubjectAr(e.target.value)}
                    placeholder="مثال: استفسار حول تصدير شهادة تقدير بصيغة PDF"
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="support-ticket-category"
                      className="mb-1.5 block text-xs font-bold text-slate-700"
                    >
                      التصنيف
                    </label>
                    <select
                      id="support-ticket-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as TicketCategoryValue)}
                      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    >
                      {TICKET_CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="support-ticket-priority"
                      className="mb-1.5 block text-xs font-bold text-slate-700"
                    >
                      الأولوية
                    </label>
                    <select
                      id="support-ticket-priority"
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as TicketPriorityValue)}
                      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    >
                      {TICKET_PRIORITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="support-ticket-description"
                    className="mb-1.5 block text-xs font-bold text-slate-700"
                  >
                    تفاصيل الطلب أو المشكلة
                  </label>
                  <textarea
                    id="support-ticket-description"
                    required
                    rows={4}
                    maxLength={4000}
                    value={descriptionAr}
                    onChange={(e) => setDescriptionAr(e.target.value)}
                    placeholder="اشرح الخطوات التي قمت بها وما الذي تود المساعدة فيه..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>

                <button
                  type="submit"
                  disabled={createTicketMutation.isPending}
                  data-testid="support-ticket-submit"
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#094735] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {createTicketMutation.isPending
                      ? "جارٍ إرسال التذكرة..."
                      : "إرسال تذكرة الدعم الفني"}
                  </span>
                </button>
              </form>

              {/* My Tickets List */}
              <div className="space-y-4 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-950">
                    تذاكري السابقة ({tickets.length})
                  </h3>

                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="تصفية التذاكر حسب الحالة">
                    {(
                      [
                        { id: "all", label: "الكل" },
                        { id: "open", label: "مفتوحة" },
                        { id: "in_progress", label: "قيد المعالجة" },
                        { id: "resolved", label: "تم الحل" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        aria-pressed={statusFilter === tab.id}
                        onClick={() => setStatusFilter(tab.id)}
                        className={`min-h-9 rounded-lg px-3 py-1 text-xs font-bold transition ${
                          statusFilter === tab.id
                            ? "bg-[#0D5C46] text-white"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {myTicketsQuery.isLoading ? (
                  <div className="space-y-3" aria-busy="true">
                    {[1, 2].map((n) => (
                      <div key={n} className="h-24 animate-pulse rounded-2xl bg-slate-100" />
                    ))}
                  </div>
                ) : tickets.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center">
                    <p className="text-sm font-bold text-slate-800">لا توجد تذاكر في هذا العرض</p>
                    <p className="mt-1 text-xs text-slate-600">
                      عند إرسال أي طلب دعم فني سيظهر هنا مع رقم التذكرة وحالة المعالجة مباشرة.
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-3">
                    {tickets.map((ticket) => {
                      const statusMeta = TICKET_STATUS_META[ticket.status] ?? TICKET_STATUS_META.open;
                      const prioMeta = TICKET_PRIORITY_META[ticket.priority] ?? TICKET_PRIORITY_META.normal;
                      return (
                        <li
                          key={ticket.id}
                          className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  dir="ltr"
                                  className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-800"
                                >
                                  {ticket.ticketNumber}
                                </span>
                                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusMeta.badgeClass}`}>
                                  {statusMeta.label}
                                </span>
                                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${prioMeta.badgeClass}`}>
                                  {prioMeta.label}
                                </span>
                                <span className="text-[11px] font-semibold text-slate-600">
                                  {getCategoryLabel(ticket.category)}
                                </span>
                              </div>
                              <h4 className="mt-2 text-sm font-extrabold text-slate-950">
                                {ticket.subjectAr}
                              </h4>
                            </div>
                            <span className="shrink-0 text-[11px] text-slate-500">
                              {formatSaudiDateTime(ticket.createdAt)}
                            </span>
                          </div>

                          <p className="mt-2 whitespace-pre-line text-xs leading-6 text-slate-700">
                            {ticket.descriptionAr}
                          </p>

                          {ticket.resolutionAr && (
                            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950">
                              <p className="font-extrabold">رد فريق الدعم الفني:</p>
                              <p className="mt-1 leading-5">{ticket.resolutionAr}</p>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

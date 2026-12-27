import { useEffect, useState } from "react";
import { Bell, BellOff, CalendarClock, Check, Clock, Loader2, Moon, SlidersHorizontal } from "lucide-react";
import { Link, useLocation } from "wouter";
import AppSidebar from "@/components/AppSidebar";
import { trpc } from "@/lib/trpc";

const POSITIVE_INT_RE = /^[1-9][0-9]*$/;

/**
 * Exact deep-link builder for notifications (`A29`, `X006`).
 * Routes directly to the specific assignment, review, asset, or work item when targetId exists.
 */
export function targetPath(type: string | null, id: string | null): string | undefined {
  const cleanId = typeof id === "string" ? id.trim() : "";
  const hasNumericId = POSITIVE_INT_RE.test(cleanId);

  if (type === "work_assignment") {
    return hasNumericId ? `/modules/leadership?assignmentId=${cleanId}` : "/modules/leadership";
  }
  if (type === "review") {
    return hasNumericId ? `/reviews?reviewId=${cleanId}` : "/reviews";
  }
  if (type === "asset") {
    return hasNumericId ? `/evidence?assetId=${cleanId}` : "/evidence";
  }
  if (type === "work" && hasNumericId) {
    return `/work/${cleanId}`;
  }
  if (type === "membership" || type === "organization") {
    return "/account";
  }
  return undefined;
}

function actionLabelForTarget(type: string | null): string {
  if (type === "work_assignment") return "فتح التكليف";
  if (type === "review") return "فتح المراجعة";
  if (type === "asset") return "فتح الشاهد";
  if (type === "work") return "فتح العمل";
  return "فتح التفاصيل";
}

export default function NotificationsHub() {
  const [location] = useLocation();
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [remindersEnabled, setRemindersEnabled] = useState(true);
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(true);
  const [quietStart, setQuietStart] = useState("22:00");
  const [quietEnd, setQuietEnd] = useState("07:00");
  const [prefsSavedNotice, setPrefsSavedNotice] = useState("");

  const utils = trpc.useUtils();
  const notifications = trpc.notification.list.useQuery(
    { includeSnoozed: true },
    { retry: false },
  );
  const prefsQuery = trpc.notification.getPreferences.useQuery(undefined, { retry: false });

  useEffect(() => {
    if (!prefsQuery.data) return;
    setRemindersEnabled(prefsQuery.data.remindersEnabled);
    setQuietHoursEnabled(prefsQuery.data.quietHoursEnabled);
    setQuietStart(prefsQuery.data.quietHoursStart);
    setQuietEnd(prefsQuery.data.quietHoursEnd);
  }, [prefsQuery.data]);

  const markRead = trpc.notification.markRead.useMutation({
    onSuccess: () => utils.notification.list.invalidate(),
  });
  const snooze = trpc.notification.snooze.useMutation({
    onSuccess: () => utils.notification.list.invalidate(),
  });
  const unsnooze = trpc.notification.unsnooze.useMutation({
    onSuccess: () => utils.notification.list.invalidate(),
  });
  const updatePrefs = trpc.notification.updatePreferences.useMutation({
    onSuccess: async () => {
      setPrefsSavedNotice("تم حفظ تفضيلات التذكيرات وأوقات الهدوء بنجاح.");
      await utils.notification.getPreferences.invalidate();
    },
  });

  const allItems = notifications.data ?? [];
  const snoozedCount = allItems.filter(item => item.isSnoozed).length;
  const visibleItems = showSnoozed ? allItems : allItems.filter(item => !item.isSnoozed);

  return (
    <div className="min-h-screen bg-slate-50 pb-20" dir="rtl">
      <AppSidebar currentPath={location} />
      <main className="mx-auto max-w-6xl px-4 py-8 lg:mr-72 sm:px-6">
        <header className="mr-12 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between lg:mr-0">
          <div>
            <p className="text-xs font-bold text-teal-700">متابعة الأعمال والتذكيرات الهادئة</p>
            <h1 className="mt-1 text-3xl font-black text-slate-950">الإشعارات</h1>
            <p className="mt-2 text-sm leading-7 text-slate-500">
              التكليفات والمراجعات والشواهد المرتبطة بالبند نفسه مباشرةً، مع دعم التأجيل وأوقات الهدوء بتوقيت الرياض والإيقاف التلقائي عند الإكمال أو سحب الإسناد.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {snoozedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowSnoozed(prev => !prev)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                <Clock className="h-3.5 w-3.5" />
                {showSnoozed ? "إخفاء المؤجلة" : `عرض المؤجلة (${snoozedCount})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPrefsSavedNotice("");
                setShowPrefs(prev => !prev);
              }}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              تفضيلات الهدوء والتذكيرات
            </button>
          </div>
        </header>

        {showPrefs && (
          <section
            aria-label="تفضيلات التذكيرات وأوقات الهدوء"
            data-testid="notification-preferences-panel"
            className="mt-5 rounded-2xl border border-teal-200 bg-white p-5 shadow-xs space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-black text-slate-900">
                <Moon className="h-4 w-4 text-teal-700" />
                التذكيرات السياقية وأوقات الهدوء (توقيت الرياض Asia/Riyadh)
              </h2>
              {!remindersEnabled && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                  <BellOff className="h-3.5 w-3.5" />
                  التذكيرات متوقفة باختيارك
                </span>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={remindersEnabled}
                  onChange={e => setRemindersEnabled(e.target.checked)}
                  className="h-4 w-4 accent-teal-700"
                />
                <span>تفعيل التذكيرات السياقية</span>
              </label>

              <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={quietHoursEnabled}
                  onChange={e => setQuietHoursEnabled(e.target.checked)}
                  className="h-4 w-4 accent-teal-700"
                />
                <span>تفعيل أوقات الهدوء</span>
              </label>

              <label className="block text-xs font-bold text-slate-700">
                بداية وقت الهدوء (الرياض)
                <input
                  type="time"
                  value={quietStart}
                  disabled={!quietHoursEnabled}
                  onChange={e => setQuietStart(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50"
                />
              </label>

              <label className="block text-xs font-bold text-slate-700">
                نهاية وقت الهدوء (الرياض)
                <input
                  type="time"
                  value={quietEnd}
                  disabled={!quietHoursEnabled}
                  onChange={e => setQuietEnd(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={updatePrefs.isPending}
                onClick={() => {
                  setPrefsSavedNotice("");
                  updatePrefs.mutate({
                    remindersEnabled,
                    quietHoursEnabled,
                    quietHoursStart: quietStart,
                    quietHoursEnd: quietEnd,
                  });
                }}
                className="inline-flex min-h-10 items-center justify-center rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {updatePrefs.isPending ? "جاري الحفظ..." : "حفظ التفضيلات"}
              </button>
              {prefsSavedNotice && (
                <p role="status" className="text-xs font-bold text-emerald-700">
                  {prefsSavedNotice}
                </p>
              )}
              {updatePrefs.error && (
                <p role="alert" className="text-xs text-red-700">
                  {updatePrefs.error.message}
                </p>
              )}
            </div>
          </section>
        )}

        {notifications.isLoading && (
          <Loader2 aria-label="جارٍ التحميل" className="mx-auto my-12 h-6 w-6 animate-spin text-teal-700" />
        )}
        {notifications.error && (
          <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
            تعذر تحميل الإشعارات. تأكد من تسجيل الدخول وحاول مجددًا.
          </p>
        )}
        {!notifications.isLoading && !notifications.error && visibleItems.length === 0 && (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center">
            <Bell className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm text-slate-600">
              {snoozedCount > 0 ? "لا توجد إشعارات نشطة حاليًا (توجد تذكيرات مؤجلة)" : "لا توجد إشعارات حتى الآن"}
            </p>
          </div>
        )}

        <div className="mt-6 space-y-3">
          {visibleItems.map(item => {
            const href = item.targetPath ?? targetPath(item.targetType, item.targetId);
            return (
              <article
                key={item.id}
                className={`rounded-2xl border bg-white p-5 ${
                  item.readAt ? "border-slate-200" : "border-teal-200"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900">{item.title}</h2>
                    {item.dueDateSourceLabel && (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                        <CalendarClock className="h-3 w-3 shrink-0" />
                        <span>مصدر الموعد: {item.dueDateSourceLabel}</span>
                      </p>
                    )}
                    {item.isSnoozed && item.snoozedUntil && (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 mr-1.5">
                        <Clock className="h-3 w-3 shrink-0" />
                        <span>
                          مؤجّل حتى {new Date(item.snoozedUntil).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })}
                        </span>
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-400">
                    {new Date(item.createdAt).toLocaleDateString("ar-SA", { timeZone: "Asia/Riyadh" })}
                  </span>
                </div>

                {item.body && <p className="mt-2 text-xs leading-6 text-slate-600">{item.body}</p>}

                <div className="mt-3 flex flex-wrap items-center gap-4">
                  {href && (
                    <Link href={href} className="text-xs font-bold text-teal-700 hover:underline">
                      {actionLabelForTarget(item.targetType)}
                    </Link>
                  )}
                  {!item.readAt && (
                    <button
                      type="button"
                      onClick={() => markRead.mutate({ id: item.id })}
                      disabled={markRead.isPending}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
                    >
                      <Check className="h-3.5 w-3.5" />
                      تمت القراءة
                    </button>
                  )}
                  {!item.readAt && !item.isSnoozed && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => snooze.mutate({ id: item.id, minutes: 60 })}
                        disabled={snooze.isPending}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        <Clock className="h-3 w-3" />
                        تأجيل ساعة
                      </button>
                      <button
                        type="button"
                        onClick={() => snooze.mutate({ id: item.id, minutes: 240 })}
                        disabled={snooze.isPending}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        تأجيل 4 ساعات
                      </button>
                    </div>
                  )}
                  {item.isSnoozed && (
                    <button
                      type="button"
                      onClick={() => unsnooze.mutate({ id: item.id })}
                      disabled={unsnooze.isPending}
                      className="text-xs font-bold text-amber-800 hover:underline"
                    >
                      إلغاء التأجيل
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {(markRead.error || snooze.error) && (
          <p role="alert" className="mt-4 text-xs text-red-700">
            {markRead.error?.message || snooze.error?.message || "تعذر تحديث الإشعار. حاول مجددًا."}
          </p>
        )}
      </main>
    </div>
  );
}

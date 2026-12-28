/**
 * SERS v8.0-S5 — `/demo` live demo without signup.
 *
 * Role picker → isolated sandbox session (server/v8-demo-router.ts) backed only by
 * seeded fictional data (server/v8-demo-data.ts). Writes are ephemeral and purged
 * automatically when the 30-minute session expires. Includes the M-08 30-second
 * guided role tour.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { GuidedTour, useRememberedTour } from "@/components/tours/GuidedTour";
import { ROLE_TOURS, type TourRole } from "@/components/tours/role-tours";

export const DEMO_SESSION_STORAGE_KEY = "sers:demo-session:v1";

export const LIVE_DEMO_ROLE_OPTIONS: ReadonlyArray<{ role: TourRole; labelAr: string; descriptionAr: string; icon: string }> = [
  { role: "teacher", labelAr: "معلم", descriptionAr: "الشواهد والاختبارات وتحليل النتائج", icon: "📘" },
  { role: "principal", labelAr: "مدير المدرسة", descriptionAr: "مؤشرات التقويم واعتماد التقارير", icon: "🏫" },
  { role: "deputy", labelAr: "وكيل", descriptionAr: "الحضور والغياب وحصص الانتظار", icon: "🗓️" },
  { role: "counselor", labelAr: "موجه طلابي", descriptionAr: "الحالات الإرشادية والسلوك", icon: "🤝" },
];

const TASK_STATUS_LABELS = { todo: "لم تبدأ", in_progress: "قيد التنفيذ", done: "مكتملة" } as const;
type TaskStatus = keyof typeof TASK_STATUS_LABELS;
export function nextDemoTaskStatus(status: TaskStatus): TaskStatus {
  return status === "todo" ? "in_progress" : status === "in_progress" ? "done" : "todo";
}

function readStoredSessionId(): string | null {
  try {
    const value = sessionStorage.getItem(DEMO_SESSION_STORAGE_KEY);
    return value && /^demo_[A-Za-z0-9_-]{32}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}
function storeSessionId(id: string | null) {
  try {
    if (id) sessionStorage.setItem(DEMO_SESSION_STORAGE_KEY, id);
    else sessionStorage.removeItem(DEMO_SESSION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

const trendIcon = { up: "▲", down: "▼", flat: "■" } as const;

export default function LiveDemoPage() {
  const { user } = useAuth();
  const [sessionId, setSessionId] = useState<string | null>(() => readStoredSessionId());
  const [noteText, setNoteText] = useState("");
  const utils = trpc.useUtils();

  const sessionQuery = trpc.demo.session.useQuery(
    { sessionId: sessionId ?? "" },
    { enabled: Boolean(sessionId), retry: false, refetchOnWindowFocus: false },
  );
  const view = sessionId ? sessionQuery.data : undefined;

  useEffect(() => {
    if (sessionQuery.error && sessionId) {
      storeSessionId(null);
      setSessionId(null);
      toast.info("انتهت الجلسة التجريبية السابقة. اختر دورًا لبدء جلسة جديدة.");
    }
  }, [sessionQuery.error, sessionId]);

  const applyView = (data: NonNullable<typeof view>) => {
    utils.demo.session.setData({ sessionId: data.sessionId }, data);
  };

  const start = trpc.demo.start.useMutation({
    onSuccess: data => {
      applyView(data);
      storeSessionId(data.sessionId);
      setSessionId(data.sessionId);
    },
    onError: error => toast.error(error.message || "تعذر بدء النسخة التجريبية."),
  });
  const setTaskStatus = trpc.demo.setTaskStatus.useMutation({
    onSuccess: applyView,
    onError: error => toast.error(error.message),
  });
  const addNote = trpc.demo.addNote.useMutation({
    onSuccess: data => { applyView(data); setNoteText(""); toast.success("أُضيفت الملاحظة (مؤقتًا داخل الجلسة)."); },
    onError: error => toast.error(error.message),
  });
  const end = trpc.demo.end.useMutation();

  const role = (view?.role ?? null) as TourRole | null;
  const tour = role ? ROLE_TOURS[role] : null;
  const userScope = user?.id ?? "guest";
  const { open: tourOpen, close: closeTour, replay: replayTour } = useRememberedTour(tour, userScope, Boolean(view));

  const minutesLeft = useMemo(() => {
    if (!view) return 0;
    return Math.max(0, Math.ceil((view.expiresAt - Date.now()) / 60_000));
  }, [view]);

  const leave = async () => {
    if (sessionId) await end.mutateAsync({ sessionId }).catch(() => undefined);
    storeSessionId(null);
    setSessionId(null);
    utils.demo.session.reset();
  };

  return (
    <main dir="rtl" className="min-h-screen bg-[#F7F5EF] px-4 pt-16 pb-20 sm:px-8 lg:py-6" style={{ fontFamily: "'Tajawal', sans-serif" }}>
      <div
        data-tour="demo-banner"
        role="status"
        className="mx-auto mb-6 flex max-w-6xl flex-wrap items-center gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-amber-950"
      >
        <span className="rounded-full bg-amber-700 px-3 py-1 text-sm font-extrabold text-white">نسخة تجريبية</span>
        <span className="text-sm">
          بيانات مدرسة وهمية بالكامل — لا تُحفظ أي تعديلات، وتُحذف تلقائيًا عند انتهاء الجلسة.
          {view ? ` (متبقٍ ${minutesLeft} دقيقة تقريبًا)` : ""}
        </span>
        <Link href="/store" className="ms-auto inline-flex min-h-11 items-center rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800">
          اشترك الآن
        </Link>
      </div>

      {!view ? (
        <section aria-labelledby="demo-picker-title" className="mx-auto max-w-4xl text-center">
          <h1 id="demo-picker-title" className="text-3xl font-extrabold text-slate-900">جرّب SERS الآن بلا تسجيل</h1>
          <p className="mt-2 text-slate-700">اختر دورك لتدخل مساحة عمل تجريبية معزولة ببيانات مدرسة سعودية وهمية، مع جولة تعريفية في ٣٠ ثانية.</p>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2">
            {LIVE_DEMO_ROLE_OPTIONS.map(option => (
              <li key={option.role} className="flex">
                <button
                  type="button"
                  disabled={start.isPending || (Boolean(sessionId) && sessionQuery.isLoading)}
                  onClick={() => start.mutate({ role: option.role })}
                  className="group min-h-24 w-full rounded-2xl border border-emerald-200 bg-white p-5 text-start shadow-sm transition hover:border-emerald-500 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60"
                >
                  <span aria-hidden="true" className="text-2xl">{option.icon}</span>
                  <span className="mt-1 block text-lg font-bold text-slate-900">{option.labelAr}</span>
                  <span className="block text-sm text-slate-600">{option.descriptionAr}</span>
                </button>
              </li>
            ))}
          </ul>
          {start.isPending ? <p className="mt-4 text-sm text-slate-600" aria-live="polite">جارٍ تجهيز المساحة التجريبية…</p> : null}
        </section>
      ) : (
        <div className="mx-auto max-w-6xl space-y-6">
          <header className="flex flex-wrap items-center gap-3">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">{view.schoolNameAr}</h1>
              <p className="text-sm text-slate-700">{view.profile.personaNameAr} — {view.profile.summaryAr}</p>
            </div>
            <div className="ms-auto flex flex-wrap gap-2">
              <button type="button" onClick={replayTour} className="min-h-11 rounded-xl border border-amber-400 bg-white px-4 text-sm font-medium text-amber-900">
                إعادة الجولة
              </button>
              <button type="button" onClick={() => void leave()} className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-800">
                تغيير الدور
              </button>
            </div>
          </header>

          <section data-tour="demo-kpis" aria-label="المؤشرات" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {view.kpis.map(kpi => (
              <div key={kpi.id} className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm">
                <p className="text-sm text-slate-600">{kpi.labelAr}</p>
                <p className="mt-1 text-2xl font-extrabold text-emerald-800">
                  {kpi.value} <span className="text-sm font-medium text-slate-600">{kpi.unitAr}</span>
                  <span aria-hidden="true" className="ms-2 text-xs text-amber-600">{trendIcon[kpi.trend]}</span>
                </p>
              </div>
            ))}
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section data-tour="demo-tasks" aria-labelledby="demo-tasks-title" className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 id="demo-tasks-title" className="mb-3 text-lg font-bold text-slate-900">المهام</h2>
              <ul className="space-y-2">
                {view.tasks.map(task => (
                  <li key={task.id} className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
                    <span className="flex-1 text-sm text-slate-800">
                      {task.titleAr}
                      <span className="block text-xs text-slate-500">{task.dueAr}</span>
                    </span>
                    <button
                      type="button"
                      disabled={setTaskStatus.isPending}
                      onClick={() => setTaskStatus.mutate({ sessionId: view.sessionId, taskId: task.id, status: nextDemoTaskStatus(task.status) })}
                      aria-label={`تغيير حالة «${task.titleAr}»، الحالية: ${TASK_STATUS_LABELS[task.status]}`}
                      className="min-h-11 rounded-lg border border-emerald-300 px-3 text-xs font-bold text-emerald-800"
                    >
                      {TASK_STATUS_LABELS[task.status]}
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section data-tour="demo-records" aria-labelledby="demo-records-title" className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 id="demo-records-title" className="mb-3 text-lg font-bold text-slate-900">{view.recordsTitleAr}</h2>
              <ul className="space-y-2">
                {view.records.map(rec => (
                  <li key={rec.id} className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
                    <span className="flex-1 text-sm text-slate-800">
                      {rec.titleAr}
                      <span className="block text-xs text-slate-500">{rec.subtitleAr}</span>
                    </span>
                    <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900">{rec.badgeAr}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section data-tour="demo-notes" aria-labelledby="demo-notes-title" className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 id="demo-notes-title" className="text-lg font-bold text-slate-900">ملاحظات تجريبية مؤقتة</h2>
            <form
              className="mt-3 flex flex-wrap gap-2"
              onSubmit={event => {
                event.preventDefault();
                const text = noteText.trim();
                if (!text) return;
                addNote.mutate({ sessionId: view.sessionId, text });
              }}
            >
              <label htmlFor="demo-note-input" className="sr-only">نص الملاحظة</label>
              <input
                id="demo-note-input"
                value={noteText}
                maxLength={280}
                onChange={event => setNoteText(event.target.value)}
                placeholder="اكتب ملاحظة (تُحذف بانتهاء الجلسة)"
                className="min-h-11 flex-1 rounded-xl border border-slate-300 px-3 text-sm"
              />
              <button type="submit" disabled={addNote.isPending || !noteText.trim()} className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50">
                إضافة
              </button>
            </form>
            {view.notes.length ? (
              <ul className="mt-3 space-y-1 text-sm text-slate-700">
                {view.notes.map(note => <li key={note.id} className="rounded-lg bg-slate-50 px-3 py-2">{note.text}</li>)}
              </ul>
            ) : null}
          </section>

          <section data-tour="demo-store-cta" className="rounded-2xl bg-gradient-to-l from-emerald-800 to-emerald-600 p-6 text-white">
            <h2 className="text-xl font-extrabold">أعجبتك التجربة؟</h2>
            <p className="mt-1 text-emerald-50">ابدأ ببيانات مدرستك الحقيقية مع حماية كاملة للخصوصية وفق نظام حماية البيانات الشخصية.</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link href="/store" className="inline-flex min-h-11 items-center rounded-xl bg-amber-400 px-5 py-2.5 font-bold text-slate-900 hover:bg-amber-300">استعرض الباقات</Link>
              <Link href="/register" className="inline-flex min-h-11 items-center rounded-xl border border-white/70 px-5 py-2.5 font-bold text-white hover:bg-white/10">أنشئ حسابًا مجانيًا</Link>
            </div>
          </section>
        </div>
      )}

      {tourOpen && tour ? <GuidedTour key={tour.id} tour={tour} userScope={userScope} onClose={closeTour} /> : null}
    </main>
  );
}

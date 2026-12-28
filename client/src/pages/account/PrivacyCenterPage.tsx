import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CalendarClock,
  Download,
  FileArchive,
  FileJson,
  Loader2,
  LockKeyhole,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { downloadOrShareExportBlob } from "@/lib/pdf-export";
import { trpc } from "@/lib/trpc";
import { base64ToBlob, formatArabicDate } from "./privacy-utils";

export const PRIVACY_DELETION_REASON_OPTIONS = [
  { value: "no_longer_needed", label: "لم أعد بحاجة إلى المنصة" },
  { value: "moving_school", label: "انتقلت إلى جهة أخرى" },
  { value: "privacy_concern", label: "مخاوف تتعلق بالخصوصية" },
  { value: "duplicate_account", label: "لدي حساب مكرر" },
  { value: "other", label: "سبب آخر" },
] as const;

type ReasonValue = (typeof PRIVACY_DELETION_REASON_OPTIONS)[number]["value"];

export default function PrivacyCenterPage() {
  const utils = trpc.useUtils();
  const overview = trpc.privacy.overview.useQuery(undefined, { retry: false });
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState<ReasonValue | "">("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);

  const exportMutation = trpc.privacy.exportMyData.useMutation({
    onSuccess: async result => {
      const blob = base64ToBlob(result.base64, result.mimeType);
      await downloadOrShareExportBlob(blob, result.filename, { preferShare: false });
      toast.success("تم تجهيز نسخة بياناتك وتنزيلها بنجاح.");
    },
    onError: error => toast.error(error.message),
  });

  const requestDeletion = trpc.privacy.requestAccountDeletion.useMutation({
    onSuccess: async result => {
      setConfirmPhrase("");
      setPassword("");
      toast.success(
        result.created
          ? `تم استلام طلب حذف الحساب. يمكنك التراجع خلال ${result.request.daysRemaining} يومًا.`
          : "لديك طلب حذف قائم بالفعل.",
      );
      await utils.privacy.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  const cancelDeletion = trpc.privacy.cancelAccountDeletion.useMutation({
    onSuccess: async () => {
      toast.success("تم إلغاء طلب الحذف، وحسابك باقٍ كما هو.");
      await utils.privacy.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  const data = overview.data;
  const phraseMatches = useMemo(
    () => (data ? confirmPhrase.trim() === data.confirmPhraseAr : false),
    [confirmPhrase, data],
  );
  const needsPassword = data?.reAuthMode === "password";
  const canSubmitDeletion = phraseMatches && (!needsPassword || password.length > 0) && !requestDeletion.isPending;

  return (
    <main
      dir="rtl"
      data-testid="account-privacy-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pt-16 pb-20 sm:px-6 lg:py-8"
    >
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="rounded-3xl border border-slate-200/90 bg-white p-6 shadow-xs">
          <div className="mr-12 min-w-0 lg:mr-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0D5C46]/20 bg-[#0D5C46]/8 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>حقوق بياناتي — نظام حماية البيانات الشخصية</span>
            </span>
            <h1 className="mt-3 text-2xl font-black text-slate-900">الخصوصية وحقوق البيانات</h1>
            <p className="mt-2 text-sm leading-7 text-slate-600">
              نزّل نسخة كاملة من بياناتك الشخصية، أو اطلب حذف حسابك مع مهلة تراجع آمنة. كل عملية هنا تخص حسابك
              وحده وتُسجَّل في سجل التدقيق.
            </p>
          </div>
        </header>

        {overview.isLoading ? (
          <div role="status" aria-busy="true" className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            <Loader2 className="ml-2 inline h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            جارٍ تحميل إعدادات الخصوصية…
          </div>
        ) : overview.error ? (
          <div role="alert" className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">
            تعذر تحميل إعدادات الخصوصية: {overview.error.message}
          </div>
        ) : data ? (
          <>
            {/* ─── Export ─── */}
            <section
              aria-labelledby="privacy-export-title"
              data-testid="privacy-export-card"
              className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs"
            >
              <h2 id="privacy-export-title" className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                <Download className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                تنزيل نسخة من بياناتي
              </h2>
              <p className="mt-2 text-sm leading-7 text-slate-600">
                تشمل النسخة ملفك الشخصي وأعمالك وملفات الإنجاز والإشعارات وتذاكر الدعم وسجل نشاطك. تُستبعد بيانات
                الأطراف الأخرى وكل رموز الدخول. الحد الأقصى {data.exportMaxPerHour} مرات كل ساعة.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  data-testid="privacy-export-zip-btn"
                  disabled={exportMutation.isPending}
                  onClick={() => exportMutation.mutate({ format: "zip" })}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-sm font-extrabold text-white hover:bg-[#0A4A38] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46] disabled:opacity-60"
                >
                  <FileArchive className="h-4 w-4" aria-hidden="true" />
                  ملف مضغوط ZIP
                </button>
                <button
                  type="button"
                  data-testid="privacy-export-json-btn"
                  disabled={exportMutation.isPending}
                  onClick={() => exportMutation.mutate({ format: "json" })}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-extrabold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46] disabled:opacity-60"
                >
                  <FileJson className="h-4 w-4" aria-hidden="true" />
                  ملف JSON
                </button>
                {exportMutation.isPending ? (
                  <span role="status" className="inline-flex items-center gap-2 text-sm text-slate-600">
                    <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    جارٍ تجهيز النسخة…
                  </span>
                ) : null}
              </div>
              {exportMutation.data ? (
                <ul className="mt-4 grid gap-2 text-xs text-slate-600 sm:grid-cols-2" data-testid="privacy-export-summary">
                  {exportMutation.data.sections.map(s => (
                    <li key={s.key} className="rounded-lg bg-slate-50 px-3 py-2">
                      {s.titleAr}: <bdi>{s.rowCount}</bdi> سجل{s.truncated ? " (مقتطع)" : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>

            {/* ─── Deletion ─── */}
            <section
              aria-labelledby="privacy-delete-title"
              data-testid="privacy-delete-card"
              className="rounded-3xl border border-rose-200 bg-white p-6 shadow-xs"
            >
              <h2 id="privacy-delete-title" className="flex items-center gap-2 text-lg font-extrabold text-rose-900">
                <Trash2 className="h-5 w-5" aria-hidden="true" />
                حذف الحساب
              </h2>

              {data.pendingDeletion ? (
                <div data-testid="privacy-delete-pending" className="mt-4 space-y-4">
                  <div role="status" className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                    <CalendarClock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                    <p className="leading-7">
                      طلب الحذف قائم. سيُحذف حسابك نهائيًا بتاريخ{" "}
                      <strong>{formatArabicDate(data.pendingDeletion.scheduledPurgeAt)}</strong> (متبقٍّ{" "}
                      <bdi>{data.pendingDeletion.daysRemaining}</bdi> يومًا). يمكنك التراجع في أي وقت قبل ذلك.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="privacy-delete-cancel-btn"
                    disabled={cancelDeletion.isPending}
                    onClick={() => setCancelDialogOpen(true)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-sm font-extrabold text-white hover:bg-[#0A4A38] disabled:opacity-60"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    إلغاء طلب الحذف والإبقاء على حسابي
                  </button>
                </div>
              ) : (
                <form
                  className="mt-4 space-y-4"
                  data-testid="privacy-delete-form"
                  onSubmit={event => {
                    event.preventDefault();
                    if (canSubmitDeletion) setDeleteDialogOpen(true);
                  }}
                >
                  <p className="text-sm leading-7 text-slate-600">
                    بعد تقديم الطلب تبدأ مهلة تراجع مدتها <strong>{data.graceDays} يومًا</strong>، ثم تُحذف بياناتك الشخصية
                    ويُعطَّل الدخول نهائيًا. ننصحك بتنزيل نسخة من بياناتك أولًا.
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block text-sm font-bold text-slate-800">
                      سبب الحذف (اختياري)
                      <select
                        value={reason}
                        onChange={e => setReason(e.target.value as ReasonValue | "")}
                        className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                      >
                        <option value="">— بدون —</option>
                        {PRIVACY_DELETION_REASON_OPTIONS.map(o => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-bold text-slate-800">
                      اكتب «{data.confirmPhraseAr}» للتأكيد
                      <input
                        type="text"
                        data-testid="privacy-delete-phrase-input"
                        value={confirmPhrase}
                        onChange={e => setConfirmPhrase(e.target.value)}
                        autoComplete="off"
                        aria-invalid={confirmPhrase.length > 0 && !phraseMatches}
                        className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                      />
                    </label>
                  </div>
                  {needsPassword ? (
                    <label className="block text-sm font-bold text-slate-800">
                      <span className="inline-flex items-center gap-1.5">
                        <LockKeyhole className="h-4 w-4" aria-hidden="true" />
                        كلمة المرور الحالية (إعادة التحقق من الهوية)
                      </span>
                      <input
                        type="password"
                        data-testid="privacy-delete-password-input"
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                        autoComplete="current-password"
                        className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm sm:max-w-sm"
                      />
                    </label>
                  ) : (
                    <p className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">
                      <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      لإعادة التحقق من هويتك يجب أن يكون آخر تسجيل دخول لك خلال 15 دقيقة. إن طُلب منك ذلك، سجّل الخروج
                      ثم الدخول مجددًا.
                    </p>
                  )}
                  <button
                    type="submit"
                    data-testid="privacy-delete-submit-btn"
                    disabled={!canSubmitDeletion}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-rose-700 px-5 text-sm font-extrabold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    تقديم طلب حذف الحساب
                  </button>
                </form>
              )}

              {data.history.length > 0 ? (
                <details className="mt-5 text-sm text-slate-600">
                  <summary className="cursor-pointer font-bold text-slate-800">سجل طلبات الحذف</summary>
                  <ul className="mt-2 space-y-1">
                    {data.history.map(h => (
                      <li key={h.id}>
                        طلب رقم <bdi>{h.id}</bdi> — {formatArabicDate(h.requestedAt)} —{" "}
                        {h.status === "pending" ? "قائم" : h.status === "cancelled" ? "أُلغي" : "نُفِّذ"}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>
          </>
        ) : null}
      </div>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>تأكيد طلب حذف الحساب</AlertDialogTitle>
            <AlertDialogDescription>
              سيُجدول حذف حسابك بعد {data?.graceDays ?? 30} يومًا. يمكنك إلغاء الطلب من هذه الصفحة قبل انتهاء المهلة.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>تراجع</AlertDialogCancel>
            <AlertDialogAction
              data-testid="privacy-delete-confirm-btn"
              className="bg-rose-700 hover:bg-rose-800"
              onClick={() =>
                requestDeletion.mutate({
                  confirmPhrase,
                  password: needsPassword ? password : undefined,
                  reasonCode: reason || undefined,
                })
              }
            >
              نعم، قدّم الطلب
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>إلغاء طلب الحذف؟</AlertDialogTitle>
            <AlertDialogDescription>سيبقى حسابك وبياناتك كما هي دون أي تغيير.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>رجوع</AlertDialogCancel>
            <AlertDialogAction
              data-testid="privacy-delete-cancel-confirm-btn"
              onClick={() => {
                if (data?.pendingDeletion) cancelDeletion.mutate({ requestId: data.pendingDeletion.id });
              }}
            >
              نعم، ألغِ الطلب
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

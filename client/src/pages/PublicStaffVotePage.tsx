/**
 * SERS v8.1-S9 (`C-06`) — Mobile-First Zero-Login Public Staff QR Voting Page (`/p/staff-vote/:token`)
 *
 * Features:
 * - Clean RTL Diriyah Emerald & Gold card, mobile-first with `0` horizontal overflow on `390 / 768 / 1440`
 * - Accessible native `<fieldset>` + `<input type="radio">` option selector with 48px+ touch targets
 * - Privacy-preserving voter identifier input: hashed client-side (SHA-256) and server-side to block
 *   duplicate votes without storing raw PII (zero login required, zero browser storage PII)
 * - Instant vote confirmation receipt + graceful duplicate-vote (`409 CONFLICT`) handling + live poll tally chart
 */

import { useEffect, useId, useState, type FormEvent } from "react";
import { useRoute } from "wouter";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  Lock,
  ShieldCheck,
  Vote,
} from "lucide-react";
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  STAFF_POLL_CLOSED_CODE,
  STAFF_POLL_DUPLICATE_VOTE_CODE,
  type PublicStaffPollView,
  type StaffPollCategory,
} from "@shared/sch-timing-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { hashStaffVoterIdentifier } from "@/components/timing/kiosk-offline-engine";

const VOTE_COUNT_FORMS: ArabicCountForms = {
  one: "صوت واحد",
  singular: "صوت",
  dual: "صوتان",
  plural: "أصوات",
  accusativeSingular: "صوتًا",
  zero: "لا توجد أصوات بعد",
};

const POLL_CATEGORY_LABELS_AR: Readonly<Record<StaffPollCategory, string>> = Object.freeze({
  term_plan: "خطة الفصل الدراسي",
  timing_preference: "تفضيلات التوقيت والجدول",
  activity_schedule: "جدول النشاط المدرسي",
  committee_selection: "اللجان والفرق المدرسية",
  general: "استفتاء عام للمنسوبين",
});

export type StaffVoteErrorKind = "duplicate" | "closed" | "validation" | "generic";

export interface StaffVoteErrorState {
  kind: StaffVoteErrorKind;
  messageAr: string;
}

/**
 * Classifies server / tRPC vote submission errors cleanly so duplicate votes (`409 CONFLICT`)
 * and closed polls render explicit, friendly Arabic guidance instead of generic failures.
 */
export function extractStaffVoteErrorState(err: unknown): StaffVoteErrorState {
  const errObj = err as {
    message?: string;
    data?: { code?: string; httpStatus?: number };
  } | null;
  const rawMessage = errObj?.message ?? (err instanceof Error ? err.message : "");
  const code = errObj?.data?.code ?? "";
  const status = errObj?.data?.httpStatus;

  if (
    rawMessage.includes(STAFF_POLL_DUPLICATE_VOTE_CODE) ||
    code === "CONFLICT" ||
    status === 409
  ) {
    return {
      kind: "duplicate",
      messageAr:
        "تم تسجيل صوتك مسبقاً في هذا الاستفتاء؛ يُسمح بصوت واحد فقط لكل منسوب حفاظاً على نزاهة التصويت.",
    };
  }

  if (rawMessage.includes(STAFF_POLL_CLOSED_CODE) || rawMessage.includes("مغلق")) {
    return {
      kind: "closed",
      messageAr: "تم إغلاق التصويت في هذا الاستفتاء من قِبل إدارة المدرسة ولا يمكن إضافة أصوات جديدة.",
    };
  }

  return {
    kind: "generic",
    messageAr:
      rawMessage && /[\u0600-\u06FF]/.test(rawMessage)
        ? rawMessage
        : "تعذّر تسجيل صوتك حالياً. يُرجى التحقق من الاتصال والمحاولة مجدداً.",
  };
}

function formatVoteDigits(value: string | number, mode: NumeralMode): string {
  return formatNumeralString(value, mode, { smartPreserve: false });
}

export interface PublicStaffVoteViewProps {
  poll: PublicStaffPollView;
  selectedOptionId: string;
  onSelectOption: (optionId: string) => void;
  voterIdentifier: string;
  onVoterIdentifierChange: (val: string) => void;
  noteAr: string;
  onNoteArChange: (val: string) => void;
  onSubmitVote: () => void | Promise<void>;
  isSubmitting?: boolean;
  submittedOptionLabelAr?: string | null;
  errorState?: StaffVoteErrorState | null;
  numeralMode?: NumeralMode;
  onNumeralModeChange?: (mode: NumeralMode) => void;
}

/**
 * Pure SSR-safe & mobile-first RTL view for `/p/staff-vote/:token`.
 * Exported separately for deterministic Vitest SSR & duplicate-vote UI verification.
 */
export function PublicStaffVoteView({
  poll,
  selectedOptionId,
  onSelectOption,
  voterIdentifier,
  onVoterIdentifierChange,
  noteAr,
  onNoteArChange,
  onSubmitVote,
  isSubmitting = false,
  submittedOptionLabelAr = null,
  errorState = null,
  numeralMode: controlledNumeralMode,
  onNumeralModeChange,
}: PublicStaffVoteViewProps) {
  const [localNumeralMode, setLocalNumeralMode] = useState<NumeralMode>("arabic_indic");
  const numeralMode = controlledNumeralMode ?? localNumeralMode;
  const handleNumeralChange = onNumeralModeChange ?? setLocalNumeralMode;

  const idPrefix = useId();
  const voterInputId = `${idPrefix}-voter-id`;
  const voterHintId = `${idPrefix}-voter-hint`;
  const voterErrorId = `${idPrefix}-voter-error`;
  const noteInputId = `${idPrefix}-note`;
  const formHeadingId = `${idPrefix}-poll-title`;

  const isClosed = poll.status === "closed";
  const hasVotedOrBlocked = Boolean(submittedOptionLabelAr) || errorState?.kind === "duplicate";
  const showTallyHighlighted = isClosed || hasVotedOrBlocked || poll.totalVotes > 0;

  const handleFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void onSubmitVote();
  };

  return (
    <div
      dir="rtl"
      lang="ar"
      className="min-h-screen w-full max-w-full overflow-x-clip bg-gradient-to-b from-[#F4F8F5] via-[#F8FAF9] to-[#EEF4F0] text-slate-900"
    >
      {/* Top Diriyah Emerald Header */}
      <header className="border-b border-[#D4AF37]/30 bg-gradient-to-l from-[#07332C] via-[#0B4F4A] to-[#0D5C46] px-4 py-5 text-white shadow-sm">
        <div className="mx-auto flex max-w-2xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#D4AF37]/50 bg-[#D4AF37]/20 text-[#F3D97D]">
              <Vote className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#F3D97D]">{poll.schoolNameAr}</p>
              <p className="truncate text-sm font-black text-white">
                تصويت منسوبي المدرسة عبر رمز QR
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <NumeralModeToggle
              value={numeralMode}
              onChange={handleNumeralChange}
              tone="dark"
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:px-6">
        {/* Main Poll Header Card */}
        <article className="overflow-hidden rounded-3xl border border-[#B7CEB8]/70 bg-white shadow-sm">
          <div className="border-b border-slate-100 bg-[#F9FBF9] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0D5C46]/25 bg-[#0D5C46]/10 px-3 py-1 text-xs font-bold text-[#0B4F4A]">
                {POLL_CATEGORY_LABELS_AR[poll.category] ?? "استفتاء المنسوبين"}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-black ${
                  isClosed
                    ? "border border-slate-300 bg-slate-100 text-slate-700"
                    : "border border-emerald-300 bg-emerald-50 text-emerald-800"
                }`}
              >
                {isClosed ? (
                  <>
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    مغلق
                  </>
                ) : (
                  <>
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    مفتوح للتصويت
                  </>
                )}
              </span>
            </div>

            <h1
              id={formHeadingId}
              className="mt-3 text-balance text-xl font-black leading-snug text-slate-950 sm:text-2xl"
            >
              {poll.titleAr}
            </h1>

            {poll.descriptionAr && (
              <p className="mt-2 text-pretty text-sm leading-relaxed text-slate-600">
                {poll.descriptionAr}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs font-bold text-slate-500">
              <span>
                إجمالي المشاركات:{" "}
                <strong className="text-[#0B4F4A]">
                  {formatArabicCount(poll.totalVotes, VOTE_COUNT_FORMS, numeralMode)}
                </strong>
              </span>
              {poll.closesAtIso && (
                <span>
                  يُغلق بتاريخ:{" "}
                  <bdi dir="ltr" className="font-mono text-slate-700">
                    {formatVoteDigits(poll.closesAtIso.slice(0, 10), numeralMode)}
                  </bdi>
                </span>
              )}
            </div>
          </div>

          <div className="p-5 sm:p-6">
            {/* Instant Confirmation Banner */}
            {submittedOptionLabelAr && (
              <div
                role="status"
                aria-live="polite"
                data-testid="vote-confirmation-banner"
                className="mb-5 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950"
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-black">تم استلام صوتك وتوثيقه بنجاح!</p>
                    <p className="text-xs leading-relaxed text-emerald-900">
                      اختيارك المسجّل: <strong>{submittedOptionLabelAr}</strong>. يمكنك متابعة
                      النتائج الحية أدناه، ولن يُسمح بتكرار التصويت حفاظاً على العدالة.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Duplicate Vote or Error Alert Banner */}
            {errorState && (
              <div
                role="alert"
                aria-live="assertive"
                id={voterErrorId}
                data-testid={
                  errorState.kind === "duplicate"
                    ? "vote-duplicate-alert"
                    : "vote-error-alert"
                }
                className={`mb-5 rounded-2xl border p-4 ${
                  errorState.kind === "duplicate"
                    ? "border-amber-300 bg-amber-50 text-amber-950"
                    : "border-rose-300 bg-rose-50 text-rose-950"
                }`}
              >
                <div className="flex items-start gap-3">
                  <AlertCircle
                    className={`mt-0.5 h-5 w-5 shrink-0 ${
                      errorState.kind === "duplicate" ? "text-amber-700" : "text-rose-700"
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-black">
                      {errorState.kind === "duplicate"
                        ? "تنبيه منع تكرار التصويت"
                        : errorState.kind === "closed"
                          ? "الاستفتاء مغلق"
                          : "تعذّر إرسال الصوت"}
                    </p>
                    <p className="text-xs leading-relaxed">{errorState.messageAr}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Voting Form (Hidden once closed or vote already confirmed) */}
            {!isClosed && !submittedOptionLabelAr && (
              <form
                onSubmit={handleFormSubmit}
                aria-labelledby={formHeadingId}
                className="space-y-5"
                noValidate
              >
                {/* Accessible Radio Fieldset */}
                <fieldset className="space-y-2.5">
                  <legend className="mb-2 text-sm font-black text-slate-900">
                    اختر خياراً واحداً <span aria-hidden="true" className="text-rose-600">*</span>
                  </legend>

                  <div className="space-y-2.5">
                    {poll.options.map((opt) => {
                      const optId = `${idPrefix}-opt-${opt.id}`;
                      const checked = selectedOptionId === opt.id;
                      return (
                        <label
                          key={opt.id}
                          htmlFor={optId}
                          className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition ${
                            checked
                              ? "border-[#0D5C46] bg-[#0D5C46]/[0.07] ring-1 ring-[#0D5C46]"
                              : "border-slate-200 bg-white hover:border-[#0D5C46]/50 hover:bg-slate-50"
                          }`}
                        >
                          <input
                            id={optId}
                            type="radio"
                            name="pollOption"
                            value={opt.id}
                            checked={checked}
                            onChange={() => onSelectOption(opt.id)}
                            required
                            className="mt-1 h-5 w-5 shrink-0 accent-[#0D5C46]"
                          />
                          <span className="min-w-0 flex-1 space-y-0.5">
                            <span className="block text-sm font-black text-slate-950">
                              {opt.labelAr}
                            </span>
                            {opt.descriptionAr && (
                              <span className="block text-xs leading-relaxed text-slate-600">
                                {opt.descriptionAr}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                {/* Privacy-Preserving Voter Identifier Input */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={voterInputId}
                    className="block text-sm font-black text-slate-900"
                  >
                    معرّف المنسوب (الرقم الوظيفي أو البريد المدرسي){" "}
                    <span aria-hidden="true" className="text-rose-600">*</span>
                  </label>
                  <p id={voterHintId} className="text-xs leading-relaxed text-slate-600">
                    يُحوَّل هذا المعرّف تلقائياً إلى بصمة تشفير SHA-256 لمنع تكرار التصويت دون
                    تخزين بياناتك الشخصية الخام.
                  </p>
                  <input
                    id={voterInputId}
                    name="voterIdentifier"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={voterIdentifier}
                    onChange={(e) => onVoterIdentifierChange(e.target.value)}
                    placeholder="مثال: 10452 أو اسمك المختصر / بريدك المدرسي"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="done"
                    aria-describedby={
                      errorState ? `${voterHintId} ${voterErrorId}` : voterHintId
                    }
                    aria-invalid={errorState?.kind === "validation" || errorState?.kind === "duplicate"}
                    className="min-h-12 w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-950 placeholder:text-slate-400 focus-visible:border-[#0D5C46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                  />
                </div>

                {/* Optional Constructive Note */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={noteInputId}
                    className="block text-xs font-bold text-slate-700"
                  >
                    ملاحظة أو مقترح مختصر لإدارة المدرسة (اختياري)
                  </label>
                  <textarea
                    id={noteInputId}
                    name="noteAr"
                    rows={2}
                    maxLength={280}
                    value={noteAr}
                    onChange={(e) => onNoteArChange(e.target.value)}
                    placeholder="اكتب مقترحك المختصر إن وجد..."
                    className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-950 placeholder:text-slate-400 focus-visible:border-[#0D5C46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-l from-[#0B4F4A] to-[#0D5C46] px-6 py-3 text-base font-black text-white shadow-sm transition hover:from-[#083D39] hover:to-[#0A4A38] disabled:cursor-not-allowed disabled:opacity-65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
                >
                  <Vote className="h-5 w-5" aria-hidden="true" />
                  <span>{isSubmitting ? "جارٍ تسجيل صوتك..." : "تأكيد وإرسال الصوت"}</span>
                </button>
              </form>
            )}

            {isClosed && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center text-xs font-bold text-slate-700">
                انتهت فترة التصويت لهذا الاستفتاء. تظهر النتائج النهائية المعتمدة أدناه.
              </div>
            )}
          </div>
        </article>

        {/* Live Poll Tally Chart (`نتائج التصويت الحية`) */}
        <section
          aria-label="نتائج التصويت الحية"
          data-testid="poll-tally-chart"
          className="rounded-3xl border border-[#B7CEB8]/70 bg-white p-5 shadow-sm sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">
                {isClosed ? "النتائج النهائية للتصويت" : "نتائج التصويت الحية"}
              </h2>
            </div>
            <span className="rounded-full bg-[#0D5C46]/10 px-3 py-1 text-xs font-black text-[#0B4F4A]">
              {formatArabicCount(poll.totalVotes, VOTE_COUNT_FORMS, numeralMode)}
            </span>
          </div>

          <figure className="mt-4 space-y-3.5">
            <figcaption className="sr-only">
              توزيع أصوات المنسوبين على خيارات الاستفتاء بإجمالي{" "}
              {formatArabicCount(poll.totalVotes, VOTE_COUNT_FORMS, numeralMode)}
            </figcaption>
            {poll.options.map((opt) => {
              const pct = Math.min(100, Math.max(0, Math.round(opt.percent)));
              const isLeading =
                poll.totalVotes > 0 &&
                opt.voteCount === Math.max(...poll.options.map((o) => o.voteCount));
              return (
                <div key={opt.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span className="min-w-0 font-black text-slate-900">{opt.labelAr}</span>
                    <span className="shrink-0 font-bold text-slate-600 tabular-nums">
                      {formatArabicCount(opt.voteCount, VOTE_COUNT_FORMS, numeralMode)} (
                      <bdi dir="ltr">{formatVoteDigits(`${pct}%`, numeralMode)}</bdi>)
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${opt.labelAr}: ${pct}%`}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-3.5 w-full overflow-hidden rounded-full bg-slate-100"
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-500 ${
                        isLeading && showTallyHighlighted
                          ? "bg-gradient-to-l from-[#D4AF37] to-[#0D5C46]"
                          : "bg-[#0D5C46]/65"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </figure>
        </section>

        {/* PDPL Privacy Assurance Footer */}
        <footer className="flex items-center justify-center gap-2 px-2 pb-6 text-center text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#0D5C46]" aria-hidden="true" />
          <span>
            تصويت سريع بلا تسجيل دخول · حماية خصوصية متوافقة مع نظام حماية البيانات الشخصية (PDPL)
            · منصة سيرس SERS
          </span>
        </footer>
      </main>
    </div>
  );
}

export default function PublicStaffVotePage() {
  const [, params] = useRoute("/p/staff-vote/:token");
  const token = (params?.token ?? "").trim();

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOptionId, setSelectedOptionId] = useState("");
  const [voterIdentifier, setVoterIdentifier] = useState("");
  const [noteAr, setNoteAr] = useState("");
  const [submittedOptionLabelAr, setSubmittedOptionLabelAr] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<StaffVoteErrorState | null>(null);
  const [livePollOverride, setLivePollOverride] = useState<PublicStaffPollView | null>(null);

  useEffect(() => {
    document.title = "تصويت منسوبي المدرسة عبر رمز QR | منصة سيرس SERS";
  }, []);

  const pollQuery = trpc.schTiming.getPublicStaffPoll.useQuery(
    { token },
    { enabled: token.length >= 6, retry: false, refetchOnWindowFocus: false },
  );

  const submitMut = trpc.schTiming.submitStaffPollVote.useMutation();

  const activePoll: PublicStaffPollView | null = livePollOverride ?? pollQuery.data ?? null;

  async function handleSubmitVote() {
    if (!activePoll) return;
    setErrorState(null);

    if (!selectedOptionId) {
      setErrorState({
        kind: "validation",
        messageAr: "يرجى اختيار أحد خيارات التصويت قبل الإرسال.",
      });
      return;
    }

    const trimmedId = voterIdentifier.trim();
    if (trimmedId.length < 2) {
      setErrorState({
        kind: "validation",
        messageAr: "يرجى إدخال معرّف المنسوب (رقمين أو حرفين على الأقل) لمنع تكرار التصويت.",
      });
      return;
    }

    try {
      // Hash raw identifier client-side before transmission so raw PII never leaves the browser
      const hashedIdentifier = await hashStaffVoterIdentifier(trimmedId, token);
      const res = await submitMut.mutateAsync({
        token,
        optionId: selectedOptionId,
        voterIdentifier: hashedIdentifier,
        noteAr: noteAr.trim() ? noteAr.trim() : undefined,
      });

      const chosen = activePoll.options.find((o) => o.id === selectedOptionId);
      setSubmittedOptionLabelAr(chosen?.labelAr ?? "اختيارك");

      // Refresh live tally from mutation response (if returned) or refetch query
      const maybePoll = (res as { poll?: PublicStaffPollView } | null)?.poll;
      if (maybePoll) {
        setLivePollOverride(maybePoll);
      } else {
        const refreshed = await pollQuery.refetch();
        if (refreshed.data) setLivePollOverride(refreshed.data);
      }
    } catch (err: unknown) {
      setErrorState(extractStaffVoteErrorState(err));
    }
  }

  if (pollQuery.isLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46] motion-reduce:animate-none" />
          <p className="text-sm font-bold text-slate-700">جارٍ تحميل استفتاء المنسوبين...</p>
        </div>
      </main>
    );
  }

  if (pollQuery.isError || !activePoll) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs">
          <AlertCircle className="mx-auto h-9 w-9 text-amber-600" aria-hidden="true" />
          <h1 className="text-lg font-black text-slate-950">رابط التصويت غير متاح</h1>
          <p className="text-xs leading-6 text-slate-600">
            {pollQuery.error?.message ||
              "قد يكون رابط استفتاء المنسوبين غير صحيح أو أُزيل من قِبل إدارة المدرسة. يُرجى طلب رمز QR محدّث."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <PublicStaffVoteView
      poll={activePoll}
      selectedOptionId={selectedOptionId}
      onSelectOption={(id) => {
        setSelectedOptionId(id);
        if (errorState?.kind === "validation") setErrorState(null);
      }}
      voterIdentifier={voterIdentifier}
      onVoterIdentifierChange={(val) => {
        setVoterIdentifier(val);
        if (errorState?.kind === "validation") setErrorState(null);
      }}
      noteAr={noteAr}
      onNoteArChange={setNoteAr}
      onSubmitVote={handleSubmitVote}
      isSubmitting={submitMut.isPending}
      submittedOptionLabelAr={submittedOptionLabelAr}
      errorState={errorState}
      numeralMode={numeralMode}
      onNumeralModeChange={setNumeralMode}
    />
  );
}

/**
 * SERS v8.2-S14 (`C-04`) — Zero-Login Mobile Student QR Whiteboard (`/p/board/:token`)
 *
 * Standalone luxury Diriyah Emerald/Gold RTL experience with ZERO sidebar chrome:
 * - Loads live classroom board via `trpc.sersPlay.whiteboard.getPublicBoard`
 * - Allows students to submit sticky cards via `trpc.sersPlay.whiteboard.submitStudentCard`
 *   with zero account required, color swatches, instant live board refresh, and clear
 *   `409 CONFLICT` feedback whenever the teacher locks the board.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import {
  CheckCircle2,
  Lock,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  WHITEBOARD_CARD_COLORS,
  type WhiteboardCardColor,
} from "@shared/sers-play-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  WHITEBOARD_CARD_COLOR_STYLES,
  extractSersPlayError,
  formatS14Count,
  formatS14Number,
  formatS14Text,
} from "@/components/sers-play/sers-play-formatters";

export default function PublicWhiteboardPage() {
  const [, params] = useRoute("/p/board/:token");
  const joinToken = params?.token ?? "";

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [studentAlias, setStudentAlias] = useState("");
  const [content, setContent] = useState("");
  const [color, setColor] = useState<WhiteboardCardColor>("emerald");
  const [submitSuccessAr, setSubmitSuccessAr] = useState<string | null>(null);
  const [submitErrorAr, setSubmitErrorAr] = useState<string | null>(null);

  useEffect(() => {
    document.title = "سبورة الفصل التفاعلية عبر QR | منصة سيرس SERS";
  }, []);

  const boardQuery = trpc.sersPlay.whiteboard.getPublicBoard.useQuery(
    { joinToken },
    {
      enabled: joinToken.length >= 8,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const submitMut = trpc.sersPlay.whiteboard.submitStudentCard.useMutation();

  const handleSubmitCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitErrorAr(null);
    setSubmitSuccessAr(null);
    if (!joinToken || !studentAlias.trim() || !content.trim()) return;

    try {
      await submitMut.mutateAsync({
        joinToken,
        studentAlias: studentAlias.trim(),
        content: content.trim(),
        color,
      });
      setContent("");
      setSubmitSuccessAr("تمت إضافة بطاقتك على سبورة الفصل بنجاح!");
      await boardQuery.refetch();
    } catch (err) {
      setSubmitErrorAr(extractSersPlayError(err).messageAr);
    }
  };

  if (boardQuery.isLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12 dark:bg-slate-950"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46]" />
          <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
            جارٍ فتح سبورة الفصل التفاعلية...
          </p>
        </div>
      </main>
    );
  }

  if (boardQuery.isError || !boardQuery.data?.whiteboard) {
    return (
      <main
        dir="rtl"
        lang="ar"
        data-testid="public-whiteboard-unavailable"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12 dark:bg-slate-950"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs dark:border-amber-800 dark:bg-slate-900">
          <h1 className="text-lg font-black text-slate-950 dark:text-slate-50">
            سبورة الفصل غير متاحة
          </h1>
          <p className="text-xs leading-6 text-slate-600 dark:text-slate-300">
            {boardQuery.error
              ? extractSersPlayError(boardQuery.error).messageAr
              : "رمز السبورة غير صحيح أو لم تعد السبورة نشطة حاليًا."}
          </p>
        </div>
      </main>
    );
  }

  const board = boardQuery.data.whiteboard;

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="public-whiteboard-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 py-6 sm:px-6 dark:bg-slate-950"
    >
      <div className="mx-auto max-w-4xl space-y-5">
        {/* Luxury Diriyah Emerald/Gold Standalone Header */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-5 text-white shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-0.5 text-[11px] font-black text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  سبورة الفصل التفاعلية — بلا تسجيل دخول (C-04)
                </span>
                <span className="rounded-full bg-emerald-950/60 px-2.5 py-0.5 text-[11px] font-bold text-emerald-100">
                  {board.schoolNameAr}
                </span>
              </div>
              <h1
                className="mt-2.5 text-xl font-black leading-snug sm:text-2xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                {formatS14Text(board.titleAr, numeralMode)}
              </h1>
              <p className="mt-1 text-xs leading-6 text-emerald-50/90 sm:text-sm">
                {formatS14Text(board.promptAr, numeralMode)}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
            </div>
          </div>
        </header>

        {/* PDPL Privacy Notice */}
        <aside className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-xs leading-6 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-100">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
          <p>{board.pdplNoticeAr}</p>
        </aside>

        {/* Student Card Submission Form OR Locked Banner */}
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
          {board.isLocked ? (
            <div
              role="status"
              data-testid="public-whiteboard-locked-banner"
              className="flex items-start gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs font-bold text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <Lock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-black">السبورة مقفلة مؤقتًا من قِبل المعلم</p>
                <p className="mt-0.5 font-normal">
                  تم إيقاف إرسال بطاقات جديدة حاليًا؛ يمكنك قراءة بطاقات زملائك المعروضة أدناه.
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmitCard(e)} className="space-y-3.5">
              <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
                أضف بطاقتك على السبورة الآن
              </h2>

              {submitErrorAr && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-2xl border border-rose-300 bg-rose-50 p-3 text-xs font-bold text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{submitErrorAr}</span>
                </div>
              )}

              {submitSuccessAr && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-bold text-[#0D5C46] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{submitSuccessAr}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    اسمك الأول أو رمزك الصفي
                  </span>
                  <input
                    type="text"
                    data-testid="public-board-alias-input"
                    value={studentAlias}
                    onChange={(e) => setStudentAlias(e.target.value)}
                    placeholder="مثال: سارة — مجموعة ٣"
                    required
                    maxLength={60}
                    className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                  />
                </label>

                <div className="space-y-1">
                  <span className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                    لون البطاقة
                  </span>
                  <div className="flex flex-wrap gap-2 pt-1" role="group" aria-label="لون البطاقة">
                    {WHITEBOARD_CARD_COLORS.map((c) => {
                      const style = WHITEBOARD_CARD_COLOR_STYLES[c];
                      const active = color === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          aria-label={style.labelAr}
                          aria-pressed={active}
                          onClick={() => setColor(c)}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-full border-2 transition ${
                            active
                              ? "border-slate-950 scale-110 dark:border-white"
                              : "border-transparent"
                          }`}
                        >
                          <span className={`h-6 w-6 rounded-full ${style.dotCls}`} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  مشاركتك أو إجابتك
                </span>
                <textarea
                  rows={3}
                  data-testid="public-board-content-input"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="اكتب إجابتك بوضوح وإيجاز..."
                  required
                  maxLength={280}
                  className="w-full rounded-xl border border-slate-300 bg-white p-3.5 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>

              <button
                type="submit"
                data-testid="public-board-submit-btn"
                disabled={submitMut.isPending || !studentAlias.trim() || !content.trim()}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50 sm:w-auto"
              >
                <Send className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {submitMut.isPending ? "جارٍ إرسال البطاقة..." : "إرسال البطاقة للسبورة"}
              </button>
            </form>
          )}
        </section>

        {/* Live Classroom Cards Wall */}
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
              بطاقات الصف ({formatS14Count(board.cards.length, "card", numeralMode)} /{" "}
              {formatS14Number(board.maxCards, numeralMode)})
            </h2>
            <button
              type="button"
              onClick={() => void boardQuery.refetch()}
              disabled={boardQuery.isFetching}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${boardQuery.isFetching ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              تحديث السبورة
            </button>
          </div>

          {board.cards.length === 0 ? (
            <p className="mt-4 rounded-2xl bg-slate-50 p-6 text-center text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              كن أول من يشارك ببطاقة تعليمية على هذه السبورة!
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {board.cards.map((card) => {
                const style =
                  WHITEBOARD_CARD_COLOR_STYLES[card.color] ??
                  WHITEBOARD_CARD_COLOR_STYLES.emerald;
                return (
                  <article
                    key={card.id}
                    data-testid={`public-board-card-${card.id}`}
                    className={`rounded-2xl border p-4 shadow-2xs ${style.cardCls}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-black opacity-85">
                      <span>{card.studentAlias}</span>
                      <span className={`h-2.5 w-2.5 rounded-full ${style.dotCls}`} aria-hidden="true" />
                    </div>
                    <p className="mt-2 text-xs font-bold leading-6">
                      {formatS14Text(card.content, numeralMode)}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

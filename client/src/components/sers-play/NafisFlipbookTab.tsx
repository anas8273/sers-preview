/**
 * SERS v8.2-S14 — Tab 2: تحدي نافس (KS-15) والكتاب التفاعلي (Flipbook)
 *
 * 1. Playable Saudi Nafis National Assessment Quiz across Math, Science, and Reading
 *    with per-domain mastery telemetry and 1-click Save as School Deck.
 * 2. Interactive RTL Page-Turning Flipbook with keyboard Arrow navigation,
 *    callouts, page progress indicator, and inline custom page authoring.
 */
import { useMemo, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Plus,
  RotateCcw,
  Save,
  Trophy,
  XCircle,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  NAFIS_DOMAINS,
  NAFIS_DOMAIN_LABELS_AR,
  SERS_PLAY_SAMPLE_DECKS,
  SERS_PLAY_SAMPLE_FLIPBOOK_PAGES,
  type FlipbookPage,
  type NafisDomain,
  type SersPlayDeckPayload,
} from "@shared/sers-play-contracts";
import { formatS14Count, formatS14Number, formatS14Text } from "./sers-play-formatters";

export interface NafisFlipbookTabProps {
  numeralMode: NumeralMode;
  activeOrgId?: number;
  isSavingDeck?: boolean;
  onSaveNafisFlipbookDeck?: (input: {
    titleAr: string;
    subjectAr: string;
    gradeAr: string;
    gameKind: "nafis_challenge";
    descriptionAr: string;
    payload: SersPlayDeckPayload;
  }) => Promise<unknown> | void;
}

export function NafisFlipbookTab({
  numeralMode,
  activeOrgId,
  isSavingDeck = false,
  onSaveNafisFlipbookDeck,
}: NafisFlipbookTabProps) {
  const nafisSample =
    SERS_PLAY_SAMPLE_DECKS.find((d) => d.gameKind === "nafis_challenge") ??
    SERS_PLAY_SAMPLE_DECKS[0];

  // Nafis KS-15 Interactive Quiz State
  const [domainFilter, setDomainFilter] = useState<NafisDomain | "all">("all");
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answersById, setAnswersById] = useState<Record<string, number>>({});

  // Interactive RTL Flipbook State
  const [pages, setPages] = useState<FlipbookPage[]>([...SERS_PLAY_SAMPLE_FLIPBOOK_PAGES]);
  const [pageIdx, setPageIdx] = useState(0);
  const [newPageTitleAr, setNewPageTitleAr] = useState("");
  const [newPageBodyAr, setNewPageBodyAr] = useState("");
  const [newPageCalloutAr, setNewPageCalloutAr] = useState("");

  const filteredQuestions = useMemo(() => {
    const all = nafisSample.payload.questions;
    if (domainFilter === "all") return all;
    return all.filter((q) => q.nafisDomain === domainFilter);
  }, [nafisSample.payload.questions, domainFilter]);

  const safeIdx = Math.min(currentIdx, Math.max(0, filteredQuestions.length - 1));
  const activeQuestion = filteredQuestions[safeIdx] ?? null;
  const chosenOption = activeQuestion ? answersById[activeQuestion.id] : undefined;

  const domainStats = useMemo(() => {
    return NAFIS_DOMAINS.map((domain) => {
      const qs = nafisSample.payload.questions.filter((q) => q.nafisDomain === domain);
      const answered = qs.filter((q) => answersById[q.id] !== undefined);
      const correct = answered.filter((q) => answersById[q.id] === q.correctIndex);
      return {
        domain,
        labelAr: NAFIS_DOMAIN_LABELS_AR[domain],
        total: qs.length,
        answered: answered.length,
        correct: correct.length,
      };
    });
  }, [nafisSample.payload.questions, answersById]);

  const activePage = pages[Math.min(pageIdx, Math.max(0, pages.length - 1))] ?? null;

  const handleFlipbookKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // In RTL, ArrowLeft advances to the next page and ArrowRight returns to the previous page
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setPageIdx((p) => Math.min(pages.length - 1, p + 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setPageIdx((p) => Math.max(0, p - 1));
    }
  };

  const handleAddFlipbookPage = (e: React.FormEvent) => {
    e.preventDefault();
    const t = newPageTitleAr.trim();
    const b = newPageBodyAr.trim();
    if (t.length < 2 || b.length < 2) return;
    const nextPage: FlipbookPage = {
      pageNumber: pages.length + 1,
      titleAr: t,
      bodyAr: b,
      calloutAr: newPageCalloutAr.trim() || undefined,
      footerNoteAr: "صفحة مضافة من المعلم — SERS Flipbook",
    };
    setPages((prev) => [...prev, nextPage]);
    setPageIdx(pages.length);
    setNewPageTitleAr("");
    setNewPageBodyAr("");
    setNewPageCalloutAr("");
  };

  return (
    <section
      data-testid="sers-play-tab-nafis-flipbook"
      aria-label="تحدي نافس والكتاب التفاعلي Flipbook"
      className="space-y-5"
    >
      {/* Part 1: Saudi Nafis KS-15 Interactive Quiz */}
      <article className="rounded-3xl border border-[#C8A24B]/35 bg-white p-5 shadow-xs dark:border-[#C8A24B]/30 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46]/10 text-[#0D5C46] dark:bg-emerald-900/50 dark:text-[#F3DFA2]">
              <Trophy className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-950 dark:text-slate-50">
                تحدي الاختبارات الوطنية نافس (KS-15)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                تدريب تفاعلي عبر المجالات الوطنية الثلاثة: الرياضيات والعلوم والقراءة مع تغذية راجعة فورية.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onSaveNafisFlipbookDeck && (
              <button
                type="button"
                data-testid="save-nafis-flipbook-btn"
                disabled={!activeOrgId || isSavingDeck}
                onClick={() =>
                  void onSaveNafisFlipbookDeck({
                    titleAr: nafisSample.titleAr,
                    subjectAr: nafisSample.subjectAr,
                    gradeAr: nafisSample.gradeAr,
                    gameKind: "nafis_challenge",
                    descriptionAr: nafisSample.descriptionAr,
                    payload: {
                      ...nafisSample.payload,
                      flipbookPages: pages,
                    },
                  })
                }
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3.5 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                {isSavingDeck ? "جارٍ الحفظ..." : "حفظ حزمة نافس والكتاب في المدرسة"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setAnswersById({});
                setCurrentIdx(0);
              }}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              تصفير الإجابات
            </button>
          </div>
        </div>

        {/* Domain Filter & Live Score Ribbon */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="nafis-filter-all"
            aria-pressed={domainFilter === "all"}
            onClick={() => {
              setDomainFilter("all");
              setCurrentIdx(0);
            }}
            className={`min-h-9 rounded-xl px-3 text-xs font-black transition ${
              domainFilter === "all"
                ? "bg-[#0D5C46] text-white"
                : "border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            جميع المجالات ({formatS14Number(nafisSample.payload.questions.length, numeralMode)})
          </button>
          {domainStats.map((stat) => (
            <button
              key={stat.domain}
              type="button"
              data-testid={`nafis-filter-${stat.domain}`}
              aria-pressed={domainFilter === stat.domain}
              onClick={() => {
                setDomainFilter(stat.domain);
                setCurrentIdx(0);
              }}
              className={`min-h-9 rounded-xl px-3 text-xs font-black transition ${
                domainFilter === stat.domain
                  ? "bg-[#0D5C46] text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              }`}
            >
              {stat.labelAr} ({formatS14Number(stat.correct, numeralMode)}/
              {formatS14Number(stat.total, numeralMode)})
            </button>
          ))}
        </div>

        {/* Active Nafis Question */}
        {activeQuestion && (
          <div data-testid="nafis-question-stage" className="mt-4 space-y-3">
            <div className="rounded-2xl border border-emerald-200/70 bg-[#F8FAF9] p-4 dark:border-emerald-800/60 dark:bg-slate-800/80">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-full bg-[#F3DFA2]/40 px-2.5 py-0.5 text-[11px] font-black text-[#7A5710] dark:bg-amber-950/60 dark:text-[#F3DFA2]">
                  {activeQuestion.nafisDomain
                    ? NAFIS_DOMAIN_LABELS_AR[activeQuestion.nafisDomain]
                    : "تحدي نافس"}
                </span>
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  سؤال {formatS14Number(safeIdx + 1, numeralMode)} من{" "}
                  {formatS14Number(filteredQuestions.length, numeralMode)}
                </span>
              </div>
              <p className="text-sm font-black leading-7 text-slate-950 dark:text-slate-50">
                {formatS14Text(activeQuestion.promptAr, numeralMode)}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {activeQuestion.optionsAr.map((opt, idx) => {
                const isSelected = chosenOption === idx;
                const isRight = idx === activeQuestion.correctIndex;
                const answered = chosenOption !== undefined;

                let cls =
                  "border-slate-200 bg-white text-slate-800 hover:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100";
                if (answered && isRight) {
                  cls =
                    "border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-100";
                } else if (answered && isSelected && !isRight) {
                  cls =
                    "border-rose-400 bg-rose-50 text-rose-950 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-100";
                }

                return (
                  <button
                    key={`${activeQuestion.id}-opt-${idx}`}
                    type="button"
                    data-testid={`nafis-option-${idx}`}
                    disabled={answered}
                    onClick={() =>
                      setAnswersById((prev) => ({ ...prev, [activeQuestion.id]: idx }))
                    }
                    className={`flex min-h-12 items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-right text-xs font-bold transition ${cls}`}
                  >
                    <span>{formatS14Text(opt, numeralMode)}</span>
                    {answered && isRight && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                    )}
                    {answered && isSelected && !isRight && (
                      <XCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>

            {chosenOption !== undefined && activeQuestion.explanationAr && (
              <p className="rounded-2xl border border-[#C8A24B]/45 bg-[#FFFDF7] p-3 text-xs leading-6 text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                <strong className="text-[#0D5C46] dark:text-[#F3DFA2]">التحليل التربوي: </strong>
                {formatS14Text(activeQuestion.explanationAr, numeralMode)}
              </p>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={safeIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                السؤال السابق
              </button>
              <button
                type="button"
                disabled={safeIdx >= filteredQuestions.length - 1}
                onClick={() => setCurrentIdx((i) => Math.min(filteredQuestions.length - 1, i + 1))}
                className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white disabled:opacity-40"
              >
                السؤال التالي
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </article>

      {/* Part 2: Interactive RTL Page-Turning Flipbook */}
      <article
        data-testid="sers-play-flipbook"
        tabIndex={0}
        onKeyDown={handleFlipbookKeyDown}
        aria-label="الكتاب التفاعلي العربي القابل للتقليب"
        className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#063330] via-[#0A4A38] to-[#0D5C46] p-5 text-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F3DFA2]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[#F3DFA2]" aria-hidden="true" />
            <h3 className="text-base font-black text-white">
              الكتاب التفاعلي العربي (RTL Flipbook)
            </h3>
          </div>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-black text-[#F3DFA2]">
            {formatS14Count(pages.length, "page", numeralMode)} · صفحة{" "}
            {formatS14Number(pageIdx + 1, numeralMode)} من {formatS14Number(pages.length, numeralMode)}
          </span>
        </div>

        {activePage && (
          <div
            data-testid="flipbook-active-page"
            className="mt-4 rounded-3xl border border-[#F3DFA2]/40 bg-[#FFFDF7] p-5 text-slate-900 shadow-md transition-all dark:bg-slate-900 dark:text-slate-100"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C8A24B]/30 pb-2.5">
              <h4 className="text-base font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                {formatS14Text(activePage.titleAr, numeralMode)}
              </h4>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46] dark:bg-emerald-950 dark:text-emerald-200">
                صفحة {formatS14Number(activePage.pageNumber, numeralMode)}
              </span>
            </div>

            <p className="mt-3 text-sm leading-8 text-slate-800 dark:text-slate-200">
              {formatS14Text(activePage.bodyAr, numeralMode)}
            </p>

            {activePage.calloutAr && (
              <div className="mt-4 rounded-2xl border-r-4 border-[#C8A24B] bg-amber-50/70 p-3 text-xs font-bold text-amber-950 dark:bg-amber-950/40 dark:text-amber-200">
                {formatS14Text(activePage.calloutAr, numeralMode)}
              </div>
            )}

            {activePage.footerNoteAr && (
              <p className="mt-4 border-t border-slate-200/80 pt-2 text-[11px] font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400">
                {formatS14Text(activePage.footerNoteAr, numeralMode)}
              </p>
            )}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            data-testid="flipbook-prev-btn"
            disabled={pageIdx === 0}
            onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-4 text-xs font-black text-white transition hover:bg-white/20 disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
            الصفحة السابقة
          </button>

          <div className="flex items-center gap-1.5" role="group" aria-label="صفحات الكتاب التفاعلي">
            {pages.map((p, i) => (
              <button
                key={p.pageNumber}
                type="button"
                aria-label={`الانتقال إلى صفحة ${p.pageNumber}`}
                aria-current={i === pageIdx ? "page" : undefined}
                onClick={() => setPageIdx(i)}
                className={`h-2.5 rounded-full transition-all ${
                  i === pageIdx ? "w-7 bg-[#F3DFA2]" : "w-2.5 bg-white/35 hover:bg-white/60"
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            data-testid="flipbook-next-btn"
            disabled={pageIdx >= pages.length - 1}
            onClick={() => setPageIdx((p) => Math.min(pages.length - 1, p + 1))}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#F3DFA2] px-4 text-xs font-black text-[#063330] transition hover:bg-[#f7e8b9] disabled:opacity-40"
          >
            الصفحة التالية
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Add Custom Flipbook Page */}
        <form
          onSubmit={handleAddFlipbookPage}
          className="mt-4 grid grid-cols-1 gap-2 rounded-2xl border border-white/15 bg-white/10 p-3.5 sm:grid-cols-3"
        >
          <input
            type="text"
            aria-label="عنوان الصفحة الجديدة"
            placeholder="عنوان صفحة جديدة في الكتاب..."
            value={newPageTitleAr}
            onChange={(e) => setNewPageTitleAr(e.target.value)}
            className="min-h-10 rounded-xl border border-white/20 bg-white/95 px-3 text-xs font-bold text-slate-900 placeholder:text-slate-500"
          />
          <input
            type="text"
            aria-label="نص الصفحة الجديدة"
            placeholder="محتوى الصفحة التعليمية..."
            value={newPageBodyAr}
            onChange={(e) => setNewPageBodyAr(e.target.value)}
            className="min-h-10 rounded-xl border border-white/20 bg-white/95 px-3 text-xs text-slate-900 placeholder:text-slate-500"
          />
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="إضاءة أو قاعدة ذهبية للصفحة"
              placeholder="قاعدة ذهبية (اختياري)..."
              value={newPageCalloutAr}
              onChange={(e) => setNewPageCalloutAr(e.target.value)}
              className="min-h-10 min-w-0 flex-1 rounded-xl border border-white/20 bg-white/95 px-3 text-xs text-slate-900 placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={newPageTitleAr.trim().length < 2 || newPageBodyAr.trim().length < 2}
              className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl bg-[#F3DFA2] px-3 text-xs font-black text-[#063330] disabled:opacity-40"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              إضافة
            </button>
          </div>
        </form>
      </article>
    </section>
  );
}

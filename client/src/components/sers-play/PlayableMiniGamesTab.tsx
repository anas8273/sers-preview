/**
 * SERS v8.2-S14 — Tab 1: الألعاب الـ 6 و SERS-Cards (تفاعلي + PPTX + D007)
 *
 * Interactive playable mini-games:
 *  - Quiz Race (`quiz_race`)
 *  - Memory Match (`memory_match`)
 *  - Word Scramble (`word_scramble`)
 *  - True/False Sprint (`true_false_sprint`)
 *  - Spaced-Repetition Flashcards (`flashcards_srs` / `SERS-Cards`)
 *  - Plus Nafis preview (`nafis_challenge`)
 *
 * Also supports saving decks to MySQL (`trpc.sersPlay.decks.save`),
 * 1-click Dual PPTX Download (`landscape` / `portrait` + teacher notes slide),
 * and 1-click «توثيق كشاهد أداء D007».
 */
import { useMemo, useState } from "react";
import {
  Award,
  CheckCircle2,
  Download,
  Gamepad2,
  Layers,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SERS_PLAY_GAME_KINDS_6,
  SERS_PLAY_GAME_KIND_META,
  SERS_PLAY_SAMPLE_DECKS,
  buildSersPlayD007EvidenceSummary,
  type SersPlayDeckPayload,
  type SersPlayGameKind,
} from "@shared/sers-play-contracts";
import {
  countDeckItems,
  formatS14Count,
  formatS14Number,
  formatS14Text,
} from "./sers-play-formatters";

export interface SavedSersPlayDeckView {
  id: number;
  organizationId: number;
  titleAr: string;
  subjectAr: string;
  gradeAr: string;
  gameKind: SersPlayGameKind;
  descriptionAr: string | null;
  payload: SersPlayDeckPayload;
  linkedEvidenceId: number | null;
  updatedAtIso: string;
}

export interface PlayableMiniGamesTabProps {
  numeralMode: NumeralMode;
  savedDecks: readonly SavedSersPlayDeckView[];
  activeOrgId?: number;
  isSavingDeck?: boolean;
  isDeletingDeckId?: number | null;
  isExportingDeckId?: number | null;
  isLinkingD007DeckId?: number | null;
  onSaveDeck: (input: {
    deckId?: number;
    titleAr: string;
    subjectAr: string;
    gradeAr: string;
    gameKind: SersPlayGameKind;
    descriptionAr?: string;
    payload: SersPlayDeckPayload;
  }) => Promise<number | null>;
  onDeleteDeck: (deckId: number) => Promise<void> | void;
  onExportDualPptx: (
    deckId: number,
    orientation: "landscape" | "portrait",
    includeTeacherNotesSlide: boolean,
  ) => Promise<void> | void;
  onLinkEvidenceD007: (input: {
    deckId: number;
    participatingStudentsCount?: number;
    classroomSummaryAr?: string;
  }) => Promise<void> | void;
}

interface MemoryTile {
  tileId: string;
  pairId: string;
  side: "term" | "match";
  textAr: string;
}

function buildWordSegments(targetWordAr: string, explicit?: readonly string[]): string[] {
  if (explicit && explicit.length >= 2) return [...explicit];
  const words = targetWordAr.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return [...words].reverse();
  const mid = Math.ceil(targetWordAr.length / 2);
  return [targetWordAr.slice(mid), targetWordAr.slice(0, mid)].filter(Boolean);
}

export function PlayableMiniGamesTab({
  numeralMode,
  savedDecks,
  activeOrgId,
  isSavingDeck = false,
  isDeletingDeckId = null,
  isExportingDeckId = null,
  isLinkingD007DeckId = null,
  onSaveDeck,
  onDeleteDeck,
  onExportDualPptx,
  onLinkEvidenceD007,
}: PlayableMiniGamesTabProps) {
  const initialSample = SERS_PLAY_SAMPLE_DECKS[1] ?? SERS_PLAY_SAMPLE_DECKS[0];

  const [selectedGameKind, setSelectedGameKind] = useState<SersPlayGameKind>(
    initialSample.gameKind,
  );
  const [editingDeckId, setEditingDeckId] = useState<number | undefined>(undefined);
  const [titleAr, setTitleAr] = useState(initialSample.titleAr);
  const [subjectAr, setSubjectAr] = useState(initialSample.subjectAr);
  const [gradeAr, setGradeAr] = useState(initialSample.gradeAr);
  const [descriptionAr, setDescriptionAr] = useState(initialSample.descriptionAr);
  const [payload, setPayload] = useState<SersPlayDeckPayload>(initialSample.payload);

  // Dual PPTX & D007 options
  const [pptxOrientation, setPptxOrientation] = useState<"landscape" | "portrait">("landscape");
  const [includeNotesSlide, setIncludeNotesSlide] = useState(true);
  const [d007StudentsCount, setD007StudentsCount] = useState(28);
  const [d007NoteAr, setD007NoteAr] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Quick-add flashcard form
  const [newFrontAr, setNewFrontAr] = useState("");
  const [newBackAr, setNewBackAr] = useState("");

  // Interactive Game Engine States
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizSelectedOpt, setQuizSelectedOpt] = useState<number | null>(null);
  const [quizScore, setQuizScore] = useState(0);

  const [tfIdx, setTfIdx] = useState(0);
  const [tfAnswer, setTfAnswer] = useState<boolean | null>(null);
  const [tfScore, setTfScore] = useState(0);

  const [flippedTileIds, setFlippedTileIds] = useState<string[]>([]);
  const [matchedPairIds, setMatchedPairIds] = useState<string[]>([]);
  const [memoryAttempts, setMemoryAttempts] = useState(0);

  const [scrambleIdx, setScrambleIdx] = useState(0);
  const [pickedSegIndexes, setPickedSegIndexes] = useState<number[]>([]);
  const [scrambleHintVisible, setScrambleHintVisible] = useState(false);
  const [scrambleScore, setScrambleScore] = useState(0);

  const [cardIdx, setCardIdx] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [cardHintOpen, setCardHintOpen] = useState(false);
  const [srsBoxes, setSrsBoxes] = useState<Record<string, number>>({});

  const resetPlayState = () => {
    setQuizIdx(0);
    setQuizSelectedOpt(null);
    setQuizScore(0);
    setTfIdx(0);
    setTfAnswer(null);
    setTfScore(0);
    setFlippedTileIds([]);
    setMatchedPairIds([]);
    setMemoryAttempts(0);
    setScrambleIdx(0);
    setPickedSegIndexes([]);
    setScrambleHintVisible(false);
    setScrambleScore(0);
    setCardIdx(0);
    setCardFlipped(false);
    setCardHintOpen(false);
  };

  const loadSampleForKind = (kind: SersPlayGameKind) => {
    const sample =
      SERS_PLAY_SAMPLE_DECKS.find((d) => d.gameKind === kind) ?? SERS_PLAY_SAMPLE_DECKS[0];
    setSelectedGameKind(sample.gameKind);
    setEditingDeckId(undefined);
    setTitleAr(sample.titleAr);
    setSubjectAr(sample.subjectAr);
    setGradeAr(sample.gradeAr);
    setDescriptionAr(sample.descriptionAr);
    setPayload(sample.payload);
    resetPlayState();
  };

  const loadSavedDeck = (deck: SavedSersPlayDeckView) => {
    setSelectedGameKind(deck.gameKind);
    setEditingDeckId(deck.id);
    setTitleAr(deck.titleAr);
    setSubjectAr(deck.subjectAr);
    setGradeAr(deck.gradeAr);
    setDescriptionAr(deck.descriptionAr ?? "");
    setPayload(deck.payload);
    resetPlayState();
  };

  // Memory Match Tiles (deterministic interleaving — zero Math.random in render)
  const memoryTiles: MemoryTile[] = useMemo(() => {
    const pairs = payload.memoryPairs;
    const terms: MemoryTile[] = pairs.map((p) => ({
      tileId: `${p.id}-term`,
      pairId: p.id,
      side: "term",
      textAr: p.termAr,
    }));
    const matches: MemoryTile[] = [...pairs]
      .reverse()
      .map((p) => ({
        tileId: `${p.id}-match`,
        pairId: p.id,
        side: "match",
        textAr: p.matchAr,
      }));
    const combined: MemoryTile[] = [];
    const maxLen = Math.max(terms.length, matches.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (terms[i]) combined.push(terms[i]);
      if (matches[i]) combined.push(matches[i]);
    }
    return combined;
  }, [payload.memoryPairs]);

  const handleFlipMemoryTile = (tile: MemoryTile) => {
    if (matchedPairIds.includes(tile.pairId)) return;
    if (flippedTileIds.includes(tile.tileId)) return;

    if (flippedTileIds.length === 2) {
      setFlippedTileIds([tile.tileId]);
      return;
    }

    const next = [...flippedTileIds, tile.tileId];
    setFlippedTileIds(next);

    if (next.length === 2) {
      setMemoryAttempts((c) => c + 1);
      const firstTile = memoryTiles.find((t) => t.tileId === next[0]);
      if (firstTile && firstTile.pairId === tile.pairId && firstTile.side !== tile.side) {
        setMatchedPairIds((prev) => [...prev, tile.pairId]);
        setFlippedTileIds([]);
      }
    }
  };

  const handleAddQuickFlashcard = () => {
    const front = newFrontAr.trim();
    const back = newBackAr.trim();
    if (!front || !back) return;
    setPayload((prev) => ({
      ...prev,
      flashcards: [
        ...prev.flashcards,
        {
          id: `fc-${prev.flashcards.length + 1}-${front.slice(0, 4)}`,
          frontAr: front,
          backAr: back,
          srsBox: 1,
        },
      ],
    }));
    setNewFrontAr("");
    setNewBackAr("");
  };

  const handleSaveCurrentDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) return;
    const savedId = await onSaveDeck({
      deckId: editingDeckId,
      titleAr: titleAr.trim(),
      subjectAr: subjectAr.trim(),
      gradeAr: gradeAr.trim(),
      gameKind: selectedGameKind,
      descriptionAr: descriptionAr.trim() || undefined,
      payload,
    });
    if (savedId) {
      setEditingDeckId(savedId);
    }
  };

  const d007Preview = useMemo(
    () =>
      buildSersPlayD007EvidenceSummary({
        deckTitleAr: titleAr || "حقيبة تفاعلية",
        subjectAr: subjectAr || "مادة دراسية",
        gradeAr: gradeAr || "صف دراسي",
        gameKind: selectedGameKind,
        itemCount: Math.max(1, countDeckItems(payload)),
        participatingStudentsCount: d007StudentsCount,
        classroomSummaryAr: d007NoteAr,
      }),
    [titleAr, subjectAr, gradeAr, selectedGameKind, payload, d007StudentsCount, d007NoteAr],
  );

  const currentQuestion = payload.questions[quizIdx] ?? null;
  const currentTf = payload.trueFalseItems[tfIdx] ?? null;
  const currentScramble = payload.scrambleItems[scrambleIdx] ?? null;
  const currentCard = payload.flashcards[cardIdx] ?? null;

  const activeScrambleSegments = useMemo(() => {
    if (!currentScramble) return [];
    return buildWordSegments(currentScramble.targetWordAr, currentScramble.scrambledSegmentsAr);
  }, [currentScramble]);

  const assembledScrambleText = useMemo(() => {
    if (!currentScramble || pickedSegIndexes.length === 0) return "";
    const parts = pickedSegIndexes.map((idx) => activeScrambleSegments[idx] ?? "");
    const joinedTight = parts.join("").replace(/ـ/g, "");
    const joinedSpaced = parts.join(" ");
    const normTarget = currentScramble.targetWordAr.trim();
    if (joinedTight === normTarget.replace(/\s+/g, "")) return normTarget;
    return joinedSpaced;
  }, [currentScramble, pickedSegIndexes, activeScrambleSegments]);

  const isScrambleCorrect = Boolean(
    currentScramble &&
      pickedSegIndexes.length === activeScrambleSegments.length &&
      assembledScrambleText.replace(/\s+/g, "") ===
        currentScramble.targetWordAr.replace(/\s+/g, ""),
  );

  return (
    <section
      data-testid="sers-play-tab-games"
      aria-label="الألعاب التعليمية الـ 6 وبطاقات SERS-Cards"
      className="space-y-5"
    >
      {/* 6 Game Kinds Quick Selector Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {SERS_PLAY_GAME_KINDS_6.map((kind) => {
          const meta = SERS_PLAY_GAME_KIND_META[kind];
          const isCurrent = selectedGameKind === kind;
          return (
            <button
              key={kind}
              type="button"
              data-testid={`game-kind-btn-${kind}`}
              aria-pressed={isCurrent}
              onClick={() => loadSampleForKind(kind)}
              className={`flex min-h-20 flex-col justify-between rounded-2xl border p-3 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                isCurrent
                  ? "border-[#C8A24B] bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] text-white shadow-sm"
                  : "border-slate-200 bg-white text-slate-900 hover:border-[#0D5C46]/50 hover:bg-emerald-50/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-emerald-700"
              }`}
            >
              <span
                className={`inline-flex w-fit rounded-full px-2 py-0.5 text-[10px] font-black ${
                  isCurrent
                    ? "bg-white/15 text-[#F3DFA2]"
                    : "bg-emerald-50 text-[#0D5C46] dark:bg-emerald-950/60 dark:text-emerald-200"
                }`}
              >
                {meta.badgeAr}
              </span>
              <span className="mt-2 text-xs font-black leading-snug">{meta.shortLabelAr}</span>
            </button>
          );
        })}
      </div>

      {/* Main Split: Playable Stage + Deck Save / Dual PPTX / D007 */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Interactive Playable Stage */}
        <article
          data-testid="sers-play-interactive-stage"
          className="min-w-0 space-y-4 rounded-3xl border border-[#C8A24B]/35 bg-white p-5 shadow-xs lg:col-span-7 dark:border-[#C8A24B]/30 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Gamepad2 className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                <h2 className="text-base font-black text-slate-950 dark:text-slate-50">
                  {formatS14Text(titleAr, numeralMode)}
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                {SERS_PLAY_GAME_KIND_META[selectedGameKind].titleAr} · {subjectAr} · {gradeAr}
              </p>
            </div>
            <button
              type="button"
              onClick={resetPlayState}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              إعادة الجولة
            </button>
          </div>

          {/* 1. Quiz Race & Nafis Preview */}
          {(selectedGameKind === "quiz_race" || selectedGameKind === "nafis_challenge") &&
            currentQuestion && (
              <div data-testid="mini-game-quiz-race" className="space-y-4">
                <div className="flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                  <span>
                    السؤال {formatS14Number(quizIdx + 1, numeralMode)} من{" "}
                    {formatS14Number(payload.questions.length, numeralMode)}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-black text-[#0D5C46] dark:bg-emerald-950/60 dark:text-emerald-200">
                    النقاط: {formatS14Number(quizScore, numeralMode)}
                  </span>
                </div>

                <div className="rounded-2xl border border-emerald-200/70 bg-[#F8FAF9] p-4 dark:border-emerald-800/60 dark:bg-slate-800/80">
                  <p className="text-sm font-black leading-7 text-slate-950 dark:text-slate-50">
                    {formatS14Text(currentQuestion.promptAr, numeralMode)}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {currentQuestion.optionsAr.map((opt, idx) => {
                    const chosen = quizSelectedOpt === idx;
                    const isRight = idx === currentQuestion.correctIndex;
                    const revealed = quizSelectedOpt !== null;
                    let btnCls =
                      "border-slate-200 bg-white text-slate-800 hover:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100";
                    if (revealed && isRight) {
                      btnCls =
                        "border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-100";
                    } else if (revealed && chosen && !isRight) {
                      btnCls =
                        "border-rose-400 bg-rose-50 text-rose-950 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-100";
                    }

                    return (
                      <button
                        key={`${currentQuestion.id}-${idx}`}
                        type="button"
                        disabled={revealed}
                        onClick={() => {
                          setQuizSelectedOpt(idx);
                          if (idx === currentQuestion.correctIndex) {
                            setQuizScore((s) => s + 10);
                          }
                        }}
                        className={`flex min-h-12 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-right text-xs font-bold transition ${btnCls}`}
                      >
                        <span>{formatS14Text(opt, numeralMode)}</span>
                        {revealed && isRight && (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        )}
                        {revealed && chosen && !isRight && (
                          <XCircle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>

                {quizSelectedOpt !== null && (
                  <div className="flex flex-col gap-3 rounded-2xl border border-[#C8A24B]/45 bg-[#FFFDF7] p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-[#C8A24B]/40 dark:bg-slate-800/80">
                    <p className="text-xs leading-6 text-slate-700 dark:text-slate-200">
                      <strong className="text-[#0D5C46] dark:text-[#F3DFA2]">التغذية الراجعة: </strong>
                      {formatS14Text(
                        currentQuestion.explanationAr || "أحسنت! واصل التحدي.",
                        numeralMode,
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setQuizSelectedOpt(null);
                        setQuizIdx((prev) => (prev + 1) % payload.questions.length);
                      }}
                      className="min-h-10 shrink-0 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
                    >
                      السؤال التالي
                    </button>
                  </div>
                )}
              </div>
            )}

          {/* 2. Memory Match */}
          {selectedGameKind === "memory_match" && (
            <div data-testid="mini-game-memory-match" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                <span>
                  المطابقات: {formatS14Number(matchedPairIds.length, numeralMode)} /{" "}
                  {formatS14Number(payload.memoryPairs.length, numeralMode)}
                </span>
                <span>المحاولات: {formatS14Number(memoryAttempts, numeralMode)}</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {memoryTiles.map((tile, index) => {
                  const isMatched = matchedPairIds.includes(tile.pairId);
                  const isOpen = isMatched || flippedTileIds.includes(tile.tileId);
                  return (
                    <button
                      key={tile.tileId}
                      type="button"
                      aria-pressed={isOpen}
                      onClick={() => handleFlipMemoryTile(tile)}
                      className={`min-h-24 rounded-2xl border p-3 text-center text-xs font-bold transition ${
                        isMatched
                          ? "border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-100"
                          : isOpen
                            ? "border-[#C8A24B] bg-[#FFFDF7] text-slate-900 dark:border-[#C8A24B] dark:bg-slate-800 dark:text-slate-100"
                            : "border-[#0D5C46]/30 bg-gradient-to-b from-[#0D5C46] to-[#0A4A38] text-[#F3DFA2] hover:opacity-95"
                      }`}
                    >
                      {isOpen ? (
                        <span className="leading-5">{formatS14Text(tile.textAr, numeralMode)}</span>
                      ) : (
                        <span className="text-base font-black">
                          {formatS14Number(index + 1, numeralMode)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {matchedPairIds.length > 0 && matchedPairIds.length === payload.memoryPairs.length && (
                <div
                  role="status"
                  className="rounded-2xl border border-emerald-300 bg-emerald-50 p-3 text-center text-xs font-black text-[#0D5C46] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                >
                  أحسنت! أتممت مطابقة جميع البطاقات خلال{" "}
                  {formatS14Number(memoryAttempts, numeralMode)} محاولات.
                </div>
              )}
            </div>
          )}

          {/* 3. Word Scramble */}
          {selectedGameKind === "word_scramble" && currentScramble && (
            <div data-testid="mini-game-word-scramble" className="space-y-4">
              <div className="flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                <span>
                  المفهوم {formatS14Number(scrambleIdx + 1, numeralMode)} من{" "}
                  {formatS14Number(payload.scrambleItems.length, numeralMode)}
                </span>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-black text-[#0D5C46] dark:bg-emerald-950/60 dark:text-emerald-200">
                  النقاط: {formatS14Number(scrambleScore, numeralMode)}
                </span>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 dark:border-slate-700 dark:bg-slate-800/80">
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">التلميح التعليمي:</p>
                <p className="mt-1 text-sm font-black text-slate-950 dark:text-slate-50">
                  {formatS14Text(currentScramble.hintAr, numeralMode)}
                </p>
                {scrambleHintVisible && (
                  <p className="mt-2 text-xs font-bold text-[#0D5C46] dark:text-[#F3DFA2]">
                    يبدأ المفهوم بـ: «{currentScramble.targetWordAr.slice(0, 3)}...»
                  </p>
                )}
              </div>

              <div className="min-h-14 rounded-2xl border-2 border-dashed border-[#C8A24B]/60 bg-[#FFFDF7] p-3 text-center text-sm font-black text-slate-950 dark:bg-slate-800 dark:text-slate-50">
                {assembledScrambleText || "انقر المقاطع أدناه بالترتيب الصحيح لتكوين المفهوم"}
              </div>

              <div className="flex flex-wrap gap-2">
                {activeScrambleSegments.map((seg, idx) => {
                  const used = pickedSegIndexes.includes(idx);
                  return (
                    <button
                      key={`${currentScramble.id}-seg-${idx}`}
                      type="button"
                      disabled={used}
                      onClick={() => {
                        const next = [...pickedSegIndexes, idx];
                        setPickedSegIndexes(next);
                        if (next.length === activeScrambleSegments.length) {
                          const built = next
                            .map((i) => activeScrambleSegments[i] ?? "")
                            .join("")
                            .replace(/ـ/g, "")
                            .replace(/\s+/g, "");
                          if (built === currentScramble.targetWordAr.replace(/\s+/g, "")) {
                            setScrambleScore((s) => s + 10);
                          }
                        }
                      }}
                      className="min-h-11 rounded-xl border border-[#0D5C46]/30 bg-white px-4 text-sm font-black text-[#0D5C46] transition hover:bg-emerald-50 disabled:opacity-40 dark:border-emerald-700 dark:bg-slate-800 dark:text-[#F3DFA2]"
                    >
                      {seg}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setPickedSegIndexes([])}
                    className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                  >
                    مسح الترتيب
                  </button>
                  <button
                    type="button"
                    onClick={() => setScrambleHintVisible((v) => !v)}
                    className="min-h-10 rounded-xl border border-[#C8A24B] bg-[#FFFDF7] px-3 text-xs font-bold text-[#7A5710] dark:bg-slate-800 dark:text-[#F3DFA2]"
                  >
                    {scrambleHintVisible ? "إخفاء الحروف الأولى" : "تلميح إضافي"}
                  </button>
                </div>

                {isScrambleCorrect && (
                  <button
                    type="button"
                    onClick={() => {
                      setPickedSegIndexes([]);
                      setScrambleHintVisible(false);
                      setScrambleIdx((p) => (p + 1) % payload.scrambleItems.length);
                    }}
                    className="min-h-10 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
                  >
                    إجابة صحيحة! المفهوم التالي
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 4. True / False Sprint */}
          {selectedGameKind === "true_false_sprint" && currentTf && (
            <div data-testid="mini-game-true-false" className="space-y-4">
              <div className="flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                <span>
                  العبارة {formatS14Number(tfIdx + 1, numeralMode)} من{" "}
                  {formatS14Number(payload.trueFalseItems.length, numeralMode)}
                </span>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-black text-[#0D5C46] dark:bg-emerald-950/60 dark:text-emerald-200">
                  النقاط: {formatS14Number(tfScore, numeralMode)}
                </span>
              </div>

              <div className="rounded-2xl border border-emerald-200/70 bg-[#F8FAF9] p-5 text-center dark:border-emerald-800/60 dark:bg-slate-800/80">
                <p className="text-base font-black leading-8 text-slate-950 dark:text-slate-50">
                  {formatS14Text(currentTf.statementAr, numeralMode)}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={tfAnswer !== null}
                  onClick={() => {
                    setTfAnswer(true);
                    if (currentTf.isTrue) setTfScore((s) => s + 10);
                  }}
                  className="min-h-12 rounded-2xl border border-emerald-300 bg-emerald-50 text-sm font-black text-[#0D5C46] transition hover:bg-emerald-100 disabled:opacity-70 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                >
                  صحيح
                </button>
                <button
                  type="button"
                  disabled={tfAnswer !== null}
                  onClick={() => {
                    setTfAnswer(false);
                    if (!currentTf.isTrue) setTfScore((s) => s + 10);
                  }}
                  className="min-h-12 rounded-2xl border border-rose-300 bg-rose-50 text-sm font-black text-rose-800 transition hover:bg-rose-100 disabled:opacity-70 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  خطأ
                </button>
              </div>

              {tfAnswer !== null && (
                <div className="flex flex-col gap-3 rounded-2xl border border-[#C8A24B]/45 bg-[#FFFDF7] p-3.5 sm:flex-row sm:items-center sm:justify-between dark:bg-slate-800">
                  <p className="text-xs leading-6 text-slate-800 dark:text-slate-200">
                    <strong>
                      {tfAnswer === currentTf.isTrue ? "إجابة موفّقة! " : "إجابة تحتاج مراجعة: "}
                    </strong>
                    {formatS14Text(currentTf.rationaleAr || "", numeralMode)}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTfAnswer(null);
                      setTfIdx((p) => (p + 1) % payload.trueFalseItems.length);
                    }}
                    className="min-h-10 shrink-0 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white"
                  >
                    العبارة التالية
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 5. SRS Flashcards (`SERS-Cards`) */}
          {selectedGameKind === "flashcards_srs" && (
            <div data-testid="mini-game-sers-cards" className="space-y-4">
              {currentCard ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                    <span>
                      البطاقة {formatS14Number(cardIdx + 1, numeralMode)} من{" "}
                      {formatS14Number(payload.flashcards.length, numeralMode)}
                    </span>
                    <span className="rounded-full border border-[#C8A24B]/50 bg-[#FFFDF7] px-2.5 py-0.5 font-black text-[#7A5710] dark:bg-slate-800 dark:text-[#F3DFA2]">
                      صندوق التكرار المتباعد (SRS):{" "}
                      {formatS14Number(srsBoxes[currentCard.id] ?? currentCard.srsBox, numeralMode)} /{" "}
                      {formatS14Number(5, numeralMode)}
                    </span>
                  </div>

                  <button
                    type="button"
                    data-testid="sers-card-flip-btn"
                    onClick={() => setCardFlipped((f) => !f)}
                    className={`flex min-h-44 w-full flex-col items-center justify-center rounded-3xl border-2 p-6 text-center transition ${
                      cardFlipped
                        ? "border-[#C8A24B] bg-[#FFFDF7] text-slate-950 dark:bg-slate-800 dark:text-slate-50"
                        : "border-[#0D5C46]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] text-white"
                    }`}
                  >
                    <span
                      className={`mb-2 rounded-full px-3 py-0.5 text-[11px] font-black ${
                        cardFlipped
                          ? "bg-emerald-50 text-[#0D5C46] dark:bg-emerald-950 dark:text-emerald-200"
                          : "bg-white/15 text-[#F3DFA2]"
                      }`}
                    >
                      {cardFlipped ? "الوجه الخلفي (الإجابة والشرح)" : "الوجه الأمامي (انقر لقلب البطاقة)"}
                    </span>
                    <p className="text-base font-black leading-8">
                      {formatS14Text(
                        cardFlipped ? currentCard.backAr : currentCard.frontAr,
                        numeralMode,
                      )}
                    </p>
                  </button>

                  {currentCard.hintAr && !cardFlipped && (
                    <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800">
                      <span className="text-slate-600 dark:text-slate-300">
                        {cardHintOpen ? currentCard.hintAr : "هل تحتاج لتلميح قبل قلب البطاقة؟"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCardHintOpen((v) => !v)}
                        className="font-black text-[#0D5C46] underline dark:text-[#F3DFA2]"
                      >
                        {cardHintOpen ? "إخفاء" : "إظهار التلميح"}
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const cur = srsBoxes[currentCard.id] ?? currentCard.srsBox;
                        setSrsBoxes((prev) => ({ ...prev, [currentCard.id]: Math.max(1, cur - 1) }));
                        setCardFlipped(false);
                        setCardHintOpen(false);
                        setCardIdx((p) => (p + 1) % payload.flashcards.length);
                      }}
                      className="min-h-10 rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-black text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                    >
                      تحتاج مراجعة قريبة
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cur = srsBoxes[currentCard.id] ?? currentCard.srsBox;
                        setSrsBoxes((prev) => ({ ...prev, [currentCard.id]: Math.min(5, cur + 1) }));
                        setCardFlipped(false);
                        setCardHintOpen(false);
                        setCardIdx((p) => (p + 1) % payload.flashcards.length);
                      }}
                      className="min-h-10 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
                    >
                      متقنة — ترقية لصندوق SRS التالي
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500">أضف بطاقة أدناه لبدء المراجعة المتباعدة.</p>
              )}

              {/* Quick-add custom SRS card */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/70">
                <p className="mb-2 text-xs font-black text-slate-800 dark:text-slate-100">
                  إضافة بطاقة SERS-Cards مخصّصة للحقيبة
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                  <input
                    type="text"
                    aria-label="الوجه الأمامي للبطاقة"
                    placeholder="المصطلح أو السؤال..."
                    value={newFrontAr}
                    onChange={(e) => setNewFrontAr(e.target.value)}
                    className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    aria-label="الوجه الخلفي للبطاقة"
                    placeholder="التعريف أو الإجابة..."
                    value={newBackAr}
                    onChange={(e) => setNewBackAr(e.target.value)}
                    className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs sm:col-span-2 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddQuickFlashcard}
                    disabled={!newFrontAr.trim() || !newBackAr.trim()}
                    className="inline-flex min-h-10 items-center justify-center gap-1 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    إضافة
                  </button>
                </div>
              </div>
            </div>
          )}
        </article>

        {/* Save Deck + Dual PPTX + D007 Evidence Panel */}
        <article className="min-w-0 space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
            <h3 className="text-sm font-black text-slate-950 dark:text-slate-50">
              حفظ الحقيبة وتصدير PPTX مزدوج وتوثيق شاهد D007
            </h3>
          </div>

          <form onSubmit={(e) => void handleSaveCurrentDeck(e)} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">عنوان الحقيبة</span>
              <input
                type="text"
                data-testid="deck-title-input"
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                required
                minLength={2}
                maxLength={180}
                className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              />
            </label>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">المادة</span>
                <input
                  type="text"
                  value={subjectAr}
                  onChange={(e) => setSubjectAr(e.target.value)}
                  required
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">الصف</span>
                <input
                  type="text"
                  value={gradeAr}
                  onChange={(e) => setGradeAr(e.target.value)}
                  required
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
            </div>

            <button
              type="submit"
              data-testid="save-play-deck-btn"
              disabled={!activeOrgId || isSavingDeck}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Save className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSavingDeck
                ? "جارٍ الحفظ..."
                : editingDeckId
                  ? "تحديث الحقيبة المحفوظة"
                  : "حفظ الحقيبة في مكتبة المدرسة"}
            </button>
          </form>

          {/* Dual PPTX Controls */}
          <div className="space-y-2.5 rounded-2xl border border-[#C8A24B]/40 bg-[#FFFDF7] p-3.5 dark:border-[#C8A24B]/35 dark:bg-slate-800/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-[#7A5710] dark:text-[#F3DFA2]">
                إعدادات تصدير PPTX المزدوج
              </span>
              <div className="inline-flex gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setPptxOrientation("landscape")}
                  className={`rounded-md px-2 py-1 text-[11px] font-bold ${
                    pptxOrientation === "landscape"
                      ? "bg-[#0D5C46] text-white"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  عرضي 16:9
                </button>
                <button
                  type="button"
                  onClick={() => setPptxOrientation("portrait")}
                  className={`rounded-md px-2 py-1 text-[11px] font-bold ${
                    pptxOrientation === "portrait"
                      ? "bg-[#0D5C46] text-white"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  طولي A4
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={includeNotesSlide}
                onChange={(e) => setIncludeNotesSlide(e.target.checked)}
                className="h-4 w-4 accent-[#0D5C46]"
              />
              تضمين شريحة ملاحظات المعلم وإرشادات التطبيق الصفي
            </label>

            <button
              type="button"
              data-testid="export-dual-pptx-btn"
              disabled={!editingDeckId || isExportingDeckId === editingDeckId}
              onClick={() =>
                editingDeckId &&
                void onExportDualPptx(editingDeckId, pptxOrientation, includeNotesSlide)
              }
              className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#C8A24B] bg-white px-4 text-xs font-black text-[#7A5710] transition hover:bg-amber-50 disabled:opacity-50 dark:bg-slate-900 dark:text-[#F3DFA2]"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {isExportingDeckId === editingDeckId
                ? "جارٍ توليد ملف PPTX..."
                : editingDeckId
                  ? "تنزيل عرض PPTX المزدوج بنقرة واحدة"
                  : "احفظ الحقيبة أولًا لتفعيل تصدير PPTX"}
            </button>
          </div>

          {/* D007 Evidence Linking */}
          <div className="space-y-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 dark:border-emerald-800/60 dark:bg-emerald-950/40">
            <div className="flex items-center gap-1.5">
              <Award className="h-4 w-4 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
              <span className="text-xs font-black text-[#0D5C46] dark:text-[#F3DFA2]">
                توثيق كشاهد أداء D007 (استراتيجيات التدريس)
              </span>
            </div>
            <p className="text-[11px] leading-5 text-slate-700 dark:text-slate-300">
              {formatS14Text(d007Preview.summaryAr, numeralMode)}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                min={1}
                max={500}
                aria-label="عدد الطلاب المشاركين"
                value={d007StudentsCount}
                onChange={(e) => setD007StudentsCount(Number(e.target.value) || 25)}
                className="min-h-9 rounded-xl border border-emerald-200 bg-white px-2.5 text-xs font-bold dark:border-emerald-800 dark:bg-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                aria-label="ملاحظة التطبيق الصفي لشاهد D007"
                placeholder="ملاحظة التطبيق (اختياري)..."
                value={d007NoteAr}
                onChange={(e) => setD007NoteAr(e.target.value)}
                className="col-span-2 min-h-9 rounded-xl border border-emerald-200 bg-white px-2.5 text-xs dark:border-emerald-800 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              data-testid="link-evidence-d007-btn"
              disabled={!editingDeckId || isLinkingD007DeckId === editingDeckId}
              onClick={() =>
                editingDeckId &&
                void onLinkEvidenceD007({
                  deckId: editingDeckId,
                  participatingStudentsCount: d007StudentsCount,
                  classroomSummaryAr: d007NoteAr.trim() || undefined,
                })
              }
              className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isLinkingD007DeckId === editingDeckId
                ? "جارٍ توثيق الشاهد..."
                : "توثيق كشاهد أداء D007"}
            </button>
          </div>
        </article>
      </div>

      {/* Saved School Decks Library */}
      <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-950 dark:text-slate-50">
            مكتبة حقائب SERS-PLAY المحفوظة ({formatS14Count(savedDecks.length, "deck", numeralMode)})
          </h3>
        </div>

        {savedDecks.length === 0 ? (
          <p className="mt-3 rounded-2xl bg-slate-50 p-4 text-center text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            اختر أي لعبة من الشريط أعلاه واضغط «حفظ الحقيبة في مكتبة المدرسة» لتمكين تصدير PPTX وتوثيق شاهد D007.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {savedDecks.map((deck) => (
              <div
                key={deck.id}
                data-testid={`saved-deck-card-${deck.id}`}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 dark:border-slate-700 dark:bg-slate-800/70"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-[#0D5C46] dark:bg-emerald-950 dark:text-emerald-200">
                      {SERS_PLAY_GAME_KIND_META[deck.gameKind].shortLabelAr}
                    </span>
                    {deck.linkedEvidenceId && (
                      <span className="rounded-full bg-[#F3DFA2]/40 px-2 py-0.5 text-[10px] font-black text-[#7A5710] dark:bg-amber-950/60 dark:text-[#F3DFA2]">
                        موثّق D007 #{formatS14Number(deck.linkedEvidenceId, numeralMode)}
                      </span>
                    )}
                  </div>
                  <h4 className="mt-2 text-xs font-black text-slate-950 dark:text-slate-50">
                    {formatS14Text(deck.titleAr, numeralMode)}
                  </h4>
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                    {deck.subjectAr} · {deck.gradeAr} ·{" "}
                    {formatS14Number(countDeckItems(deck.payload), numeralMode)} عنصر
                  </p>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => loadSavedDeck(deck)}
                    className="min-h-8 rounded-lg bg-[#0D5C46] px-2.5 text-[11px] font-black text-white"
                  >
                    تشغيل / تعديل
                  </button>
                  <button
                    type="button"
                    disabled={isExportingDeckId === deck.id}
                    onClick={() =>
                      void onExportDualPptx(deck.id, pptxOrientation, includeNotesSlide)
                    }
                    className="min-h-8 rounded-lg border border-[#C8A24B] bg-white px-2.5 text-[11px] font-black text-[#7A5710] dark:bg-slate-900 dark:text-[#F3DFA2]"
                  >
                    PPTX
                  </button>
                  <button
                    type="button"
                    disabled={isLinkingD007DeckId === deck.id}
                    onClick={() =>
                      void onLinkEvidenceD007({
                        deckId: deck.id,
                        participatingStudentsCount: d007StudentsCount,
                      })
                    }
                    className="min-h-8 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-black text-[#0D5C46] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    شاهد D007
                  </button>
                  {confirmDeleteId === deck.id ? (
                    <button
                      type="button"
                      disabled={isDeletingDeckId === deck.id}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        void onDeleteDeck(deck.id);
                      }}
                      className="min-h-8 rounded-lg bg-rose-700 px-2.5 text-[11px] font-black text-white"
                    >
                      تأكيد الحذف
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label={`حذف حقيبة ${deck.titleAr}`}
                      onClick={() => setConfirmDeleteId(deck.id)}
                      className="inline-flex min-h-8 items-center rounded-lg border border-rose-200 bg-white px-2 text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:bg-slate-900 dark:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </article>
    </section>
  );
}

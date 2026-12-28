/**
 * SERS v8.2-S14 — Tab 3: سبورة الفصل بـ QR بلا دخول (C-04)
 *
 * Allows teachers to:
 * - Create live zero-login classroom whiteboards (`trpc.sersPlay.whiteboard.create`)
 * - Display crisp UTF-8 QR code (`generateQRDataURL`) & copyable `/p/board/:token` link
 * - View live student cards (with manual/instant refresh)
 * - Lock / unlock the board (`trpc.sersPlay.whiteboard.toggleLock` -> triggers `409` on student submit when locked)
 */
import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Lock,
  Plus,
  QrCode,
  RefreshCw,
  Unlock,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  buildPublicWhiteboardPath,
  type WhiteboardCard,
} from "@shared/sers-play-contracts";
import { generateQRDataURL } from "@/lib/qr-utils";
import {
  WHITEBOARD_CARD_COLOR_STYLES,
  buildAbsolutePublicUrl,
  formatS14Count,
  formatS14Number,
  formatS14Text,
} from "./sers-play-formatters";

export interface TeacherWhiteboardView {
  id: number;
  organizationId: number;
  joinToken: string;
  publicPath: string;
  titleAr: string;
  promptAr: string;
  subjectAr: string | null;
  gradeAr: string | null;
  isLocked: boolean;
  maxCards: number;
  cards: readonly WhiteboardCard[];
  createdAtIso: string;
}

export interface ClassroomWhiteboardTabProps {
  numeralMode: NumeralMode;
  activeOrgId?: number;
  whiteboards: readonly TeacherWhiteboardView[];
  isCreating?: boolean;
  isTogglingLockId?: number | null;
  isRefreshing?: boolean;
  onCreateWhiteboard: (input: {
    titleAr: string;
    promptAr: string;
    subjectAr?: string;
    gradeAr?: string;
    maxCards: number;
  }) => Promise<number | null>;
  onToggleLock: (whiteboardId: number, nextLocked: boolean) => Promise<void> | void;
  onRefreshBoards: () => void;
}

export function ClassroomWhiteboardTab({
  numeralMode,
  activeOrgId,
  whiteboards,
  isCreating = false,
  isTogglingLockId = null,
  isRefreshing = false,
  onCreateWhiteboard,
  onToggleLock,
  onRefreshBoards,
}: ClassroomWhiteboardTabProps) {
  const [selectedBoardId, setSelectedBoardId] = useState<number | null>(null);
  const [titleAr, setTitleAr] = useState("بطاقة خروج الحصة: ماذا تعلّمت اليوم؟");
  const [promptAr, setPromptAr] = useState(
    "اكتب فكرة واحدة جديدة تعلّمتها في درس اليوم أو سؤالًا تود مراجعته.",
  );
  const [subjectAr, setSubjectAr] = useState("العلوم");
  const [gradeAr, setGradeAr] = useState("السادس الابتدائي");
  const [maxCards, setMaxCards] = useState(60);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const activeBoard = useMemo(() => {
    if (whiteboards.length === 0) return null;
    return whiteboards.find((b) => b.id === selectedBoardId) ?? whiteboards[0] ?? null;
  }, [whiteboards, selectedBoardId]);

  const activeBoardRelPath = activeBoard
    ? activeBoard.publicPath || buildPublicWhiteboardPath(activeBoard.joinToken)
    : "";
  const activeBoardFullUrl = activeBoardRelPath
    ? buildAbsolutePublicUrl(activeBoardRelPath)
    : "";

  const qrDataUrl = useMemo(() => {
    if (!activeBoardFullUrl) return "";
    try {
      return generateQRDataURL(activeBoardFullUrl, 5);
    } catch {
      return "";
    }
  }, [activeBoardFullUrl]);

  const handleCopy = async () => {
    if (!activeBoardFullUrl || !activeBoard) return;
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(activeBoardFullUrl);
      setCopiedToken(activeBoard.joinToken);
      window.setTimeout(() => setCopiedToken(null), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) return;
    const newId = await onCreateWhiteboard({
      titleAr: titleAr.trim(),
      promptAr: promptAr.trim(),
      subjectAr: subjectAr.trim() || undefined,
      gradeAr: gradeAr.trim() || undefined,
      maxCards,
    });
    if (newId) setSelectedBoardId(newId);
  };

  return (
    <section
      data-testid="sers-play-tab-whiteboard"
      aria-label="سبورة الفصل التفاعلية عبر QR بدون تسجيل دخول"
      className="space-y-5"
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Create Live Whiteboard Form */}
        <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
            <h2 className="text-sm font-black text-slate-950 dark:text-slate-50">
              إنشاء سبورة فصل حية عبر QR (C-04)
            </h2>
          </div>
          <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
            يمسح الطلاب رمز QR من أجهزتهم لإرسال بطاقاتهم فورًا بلا تسجيل دخول مع تنقية XSS وحماية PDPL.
          </p>

          <form onSubmit={(e) => void handleCreate(e)} className="mt-4 space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                عنوان السبورة
              </span>
              <input
                type="text"
                data-testid="whiteboard-title-input"
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                required
                minLength={2}
                maxLength={160}
                className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                سؤال أو توجيه المشاركة للطلاب
              </span>
              <textarea
                rows={2}
                data-testid="whiteboard-prompt-input"
                value={promptAr}
                onChange={(e) => setPromptAr(e.target.value)}
                required
                minLength={2}
                maxLength={400}
                className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              />
            </label>

            <div className="grid grid-cols-3 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">المادة</span>
                <input
                  type="text"
                  value={subjectAr}
                  onChange={(e) => setSubjectAr(e.target.value)}
                  className="min-h-9 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">الصف</span>
                <input
                  type="text"
                  value={gradeAr}
                  onChange={(e) => setGradeAr(e.target.value)}
                  className="min-h-9 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  سقف البطاقات
                </span>
                <input
                  type="number"
                  min={5}
                  max={150}
                  value={maxCards}
                  onChange={(e) => setMaxCards(Math.max(5, Math.min(150, Number(e.target.value) || 60)))}
                  className="min-h-9 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </label>
            </div>

            <button
              type="submit"
              data-testid="create-whiteboard-btn"
              disabled={!activeOrgId || isCreating}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreating ? "جارٍ إنشاء السبورة..." : "إنشاء سبورة حية وإصدار QR"}
            </button>
          </form>

          {/* Existing Boards Selector */}
          {whiteboards.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <p className="text-xs font-black text-slate-700 dark:text-slate-200">
                السبورات النشطة ({formatS14Count(whiteboards.length, "board", numeralMode)})
              </p>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {whiteboards.map((b) => {
                  const selected = activeBoard?.id === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setSelectedBoardId(b.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-right text-xs font-bold transition ${
                        selected
                          ? "border-[#0D5C46] bg-emerald-50 text-[#0D5C46] dark:border-[#C8A24B] dark:bg-emerald-950/60 dark:text-[#F3DFA2]"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      }`}
                    >
                      <span className="truncate">{formatS14Text(b.titleAr, numeralMode)}</span>
                      <span className="shrink-0 text-[11px] font-black">
                        {b.isLocked ? "مقفلة" : "مفتوحة"} ·{" "}
                        {formatS14Number(b.cards.length, numeralMode)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </article>

        {/* Active Whiteboard QR + Lock Controls + Live Cards */}
        <article className="min-w-0 space-y-4 rounded-3xl border border-[#C8A24B]/35 bg-white p-5 shadow-xs lg:col-span-7 dark:border-[#C8A24B]/30 dark:bg-slate-900">
          {!activeBoard ? (
            <div className="flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center dark:border-slate-700 dark:bg-slate-800/50">
              <QrCode className="h-10 w-10 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
              <p className="mt-3 text-sm font-black text-slate-900 dark:text-slate-100">
                لا توجد سبورة مختارة حاليًا
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                أنشئ سبورة فصل جديدة من النموذج المجاور ليظهر رمز QR والبطاقات الحية هنا فورًا.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-start sm:justify-between dark:border-slate-800">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      data-testid="whiteboard-lock-status-badge"
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-black ${
                        activeBoard.isLocked
                          ? "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                          : "border-emerald-300 bg-emerald-50 text-[#0D5C46] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                      }`}
                    >
                      {activeBoard.isLocked ? (
                        <Lock className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Unlock className="h-3 w-3" aria-hidden="true" />
                      )}
                      {activeBoard.isLocked ? "مقفلة (تُرفض المشاركات بـ 409)" : "مفتوحة لمشاركات الطلاب"}
                    </span>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {formatS14Number(activeBoard.cards.length, numeralMode)} /{" "}
                      {formatS14Number(activeBoard.maxCards, numeralMode)} بطاقة
                    </span>
                  </div>

                  <h3 className="text-base font-black text-slate-950 dark:text-slate-50">
                    {formatS14Text(activeBoard.titleAr, numeralMode)}
                  </h3>
                  <p className="text-xs leading-6 text-slate-600 dark:text-slate-300">
                    {formatS14Text(activeBoard.promptAr, numeralMode)}
                  </p>

                  <div className="rounded-xl border border-emerald-200 bg-[#F8FAF9] px-3 py-2 dark:border-emerald-800/60 dark:bg-slate-800">
                    <p
                      dir="ltr"
                      data-testid="whiteboard-public-url"
                      className="break-all font-mono text-[11px] font-bold text-[#0D5C46] dark:text-[#F3DFA2]"
                    >
                      {activeBoardFullUrl}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      data-testid="copy-whiteboard-link-btn"
                      onClick={() => void handleCopy()}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white"
                    >
                      {copiedToken === activeBoard.joinToken ? (
                        <Check className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedToken === activeBoard.joinToken ? "تم النسخ" : "نسخ الرابط"}
                    </button>

                    <a
                      href={activeBoardRelPath}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="open-whiteboard-public-link"
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#FFFDF7] px-3 text-xs font-black text-[#7A5710] dark:bg-slate-800 dark:text-[#F3DFA2]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      فتح صفحة الطالب
                    </a>

                    <button
                      type="button"
                      data-testid="toggle-whiteboard-lock-btn"
                      disabled={isTogglingLockId === activeBoard.id}
                      onClick={() => void onToggleLock(activeBoard.id, !activeBoard.isLocked)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-black transition disabled:opacity-50 ${
                        activeBoard.isLocked
                          ? "border-emerald-300 bg-emerald-50 text-[#0D5C46] dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                          : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                      }`}
                    >
                      {activeBoard.isLocked ? (
                        <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {activeBoard.isLocked ? "فتح السبورة" : "قفل السبورة"}
                    </button>

                    <button
                      type="button"
                      onClick={onRefreshBoards}
                      disabled={isRefreshing}
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      تحديث البطاقات
                    </button>
                  </div>
                </div>

                {/* Live UTF-8 QR Code */}
                {qrDataUrl && (
                  <div className="flex shrink-0 flex-col items-center rounded-2xl border border-[#C8A24B]/40 bg-white p-3 shadow-xs">
                    <img
                      src={qrDataUrl}
                      alt={`رمز QR لسبورة ${activeBoard.titleAr}`}
                      className="h-28 w-28"
                    />
                    <span className="mt-1.5 text-[10px] font-black text-[#0D5C46]">
                      امسح للمشاركة فورًا
                    </span>
                  </div>
                )}
              </div>

              {/* Live Student Cards Wall */}
              <div>
                <h4 className="mb-2.5 text-xs font-black text-slate-800 dark:text-slate-100">
                  بطاقات الطلاب الحية ({formatS14Count(activeBoard.cards.length, "card", numeralMode)})
                </h4>

                {activeBoard.cards.length === 0 ? (
                  <p className="rounded-2xl bg-slate-50 p-5 text-center text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    بانتظار أول مشاركة من الطلاب عبر رمز QR أعلاه...
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {activeBoard.cards.map((card) => {
                      const style =
                        WHITEBOARD_CARD_COLOR_STYLES[card.color] ??
                        WHITEBOARD_CARD_COLOR_STYLES.emerald;
                      return (
                        <div
                          key={card.id}
                          data-testid={`teacher-board-card-${card.id}`}
                          className={`rounded-2xl border p-3.5 shadow-2xs ${style.cardCls}`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-black opacity-85">
                            <span>{card.studentAlias}</span>
                            <span className={`h-2.5 w-2.5 rounded-full ${style.dotCls}`} aria-hidden="true" />
                          </div>
                          <p className="mt-2 text-xs font-bold leading-6">
                            {formatS14Text(card.content, numeralMode)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </article>
      </div>
    </section>
  );
}

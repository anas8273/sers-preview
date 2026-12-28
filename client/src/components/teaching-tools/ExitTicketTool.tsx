import { useId, useMemo, useState } from "react";
import { CheckCircle2, ClipboardCheck, HelpCircle, MessageSquarePlus, RotateCcw, Save, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  DEFAULT_EXIT_TICKET_PROMPTS,
  tallyExitTicketResponses,
  type ExitTicketEntry,
  type ExitTicketUnderstanding,
} from "./class-tools-engine";

interface ExitTicketToolProps {
  projectorMode: boolean;
  numeralMode: NumeralMode;
  onSaveExitTicketPreset: (
    name: string,
    payload: { promptTitleAr: string; promptAr: string; entries: readonly ExitTicketEntry[] },
  ) => Promise<void> | void;
  savingPreset?: boolean;
}

const UNDERSTANDING_OPTIONS: readonly {
  readonly id: ExitTicketUnderstanding;
  readonly labelAr: string;
  readonly hintAr: string;
  readonly cardCls: string;
  readonly barCls: string;
}[] = [
  {
    id: "mastered",
    labelAr: "فهمت الدرس تمامًا",
    hintAr: "جاهز للتطبيق المستقل",
    cardCls: "border-emerald-300 bg-emerald-50/70 text-emerald-950 hover:bg-emerald-100/70",
    barCls: "bg-[#0D5C46]",
  },
  {
    id: "needs_example",
    labelAr: "أحتاج مثالًا إضافيًا",
    hintAr: "الفكرة واضحة جزئيًا",
    cardCls: "border-amber-300 bg-amber-50/70 text-amber-950 hover:bg-amber-100/70",
    barCls: "bg-[#C8A24B]",
  },
  {
    id: "needs_review",
    labelAr: "أحتاج مراجعة سريعة",
    hintAr: "دعم علاجي بداية الحصة القادمة",
    cardCls: "border-rose-300 bg-rose-50/70 text-rose-950 hover:bg-rose-100/70",
    barCls: "bg-rose-600",
  },
];

export function ExitTicketTool({
  projectorMode,
  numeralMode,
  onSaveExitTicketPreset,
  savingPreset = false,
}: ExitTicketToolProps) {
  const [selectedPromptId, setSelectedPromptId] = useState(DEFAULT_EXIT_TICKET_PROMPTS[0]!.id);
  const [customPrompt, setCustomPrompt] = useState(DEFAULT_EXIT_TICKET_PROMPTS[0]!.promptAr);
  const [entries, setEntries] = useState<ExitTicketEntry[]>([]);
  const [studentName, setStudentName] = useState("");
  const [noteAr, setNoteAr] = useState("");
  const [understanding, setUnderstanding] = useState<ExitTicketUnderstanding>("mastered");

  const promptFieldId = useId();
  const studentFieldId = useId();
  const noteFieldId = useId();

  const fmt = (raw: string | number) => formatNumeralString(raw, numeralMode);
  const summary = useMemo(() => tallyExitTicketResponses(entries), [entries]);

  const activePromptMeta =
    DEFAULT_EXIT_TICKET_PROMPTS.find(p => p.id === selectedPromptId) ??
    DEFAULT_EXIT_TICKET_PROMPTS[0]!;

  function handleQuickTap(level: ExitTicketUnderstanding) {
    setEntries(prev => [
      {
        id: `et-${Date.now()}-${prev.length}`,
        understanding: level,
        createdAtIso: new Date().toISOString(),
      },
      ...prev,
    ]);
  }

  function handleAddDetailedEntry() {
    setEntries(prev => [
      {
        id: `et-${Date.now()}-${prev.length}`,
        studentName: studentName.trim() || undefined,
        understanding,
        noteAr: noteAr.trim() || undefined,
        createdAtIso: new Date().toISOString(),
      },
      ...prev,
    ]);
    setStudentName("");
    setNoteAr("");
    toast.success("تم تسجيل استجابة بطاقة الخروج.");
  }

  async function handleSave() {
    await onSaveExitTicketPreset(`بطاقة خروج — ${activePromptMeta.titleAr}`, {
      promptTitleAr: activePromptMeta.titleAr,
      promptAr: customPrompt.trim() || activePromptMeta.promptAr,
      entries,
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)]">
      {/* Main Exit Ticket Smartboard Panel */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900 sm:text-xl">
              <ClipboardCheck className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              بطاقة الخروج السريعة (Exit Ticket)
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              قياس فوري لمستوى الفهم في آخر 3 دقائق من الحصة بلمسة واحدة على السبورة الذكية أو بتسجيل ملاحظات الطلاب.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setEntries([]);
                toast.success("تم تصفير استجابات بطاقة الخروج.");
              }}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              تصفير
            </button>
            <button
              type="button"
              disabled={savingPreset}
              onClick={() => void handleSave()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#C8A24B]/50 bg-[#C8A24B]/12 px-3.5 text-sm font-extrabold text-[#7A5B1A] hover:bg-[#C8A24B]/20 disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              حفظ البطاقة
            </button>
          </div>
        </div>

        {/* Prompt Picker */}
        <div className="mt-4 flex flex-wrap gap-2">
          {DEFAULT_EXIT_TICKET_PROMPTS.map(item => (
            <button
              key={item.id}
              type="button"
              aria-pressed={selectedPromptId === item.id}
              onClick={() => {
                setSelectedPromptId(item.id);
                setCustomPrompt(item.promptAr);
              }}
              className={`min-h-11 rounded-xl border px-3.5 text-xs font-extrabold transition ${
                selectedPromptId === item.id
                  ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                  : "border-slate-200 bg-[#F8FAF9] text-slate-700 hover:border-slate-300"
              }`}
            >
              {item.titleAr}
            </button>
          ))}
        </div>

        {/* Projector Prompt Card */}
        <div className="mt-4 rounded-2xl border border-[#C8A24B]/35 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white">
          <label htmlFor={promptFieldId} className="block text-xs font-bold text-[#F3DFA2]">
            سؤال بطاقة الخروج المعروض للطلاب (قابل للتعديل الفوري):
          </label>
          <textarea
            id={promptFieldId}
            rows={2}
            value={customPrompt}
            onChange={e => setCustomPrompt(e.target.value)}
            className={`mt-2 block w-full resize-none rounded-xl border border-white/20 bg-white/10 p-3 font-bold text-white placeholder:text-emerald-100/70 focus:outline-2 focus:outline-[#F3DFA2] ${
              projectorMode ? "text-2xl leading-relaxed" : "text-base leading-7"
            }`}
          />
        </div>

        {/* 1-Tap Understanding Counters for Smartboard */}
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {UNDERSTANDING_OPTIONS.map(opt => {
            const count =
              opt.id === "mastered"
                ? summary.mastered
                : opt.id === "needs_example"
                  ? summary.needsExample
                  : summary.needsReview;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`exit-ticket-tap-${opt.id}`}
                onClick={() => handleQuickTap(opt.id)}
                className={`flex min-h-28 flex-col items-center justify-center rounded-2xl border-2 p-4 text-center transition ${opt.cardCls}`}
              >
                {opt.id === "mastered" ? (
                  <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
                ) : opt.id === "needs_example" ? (
                  <HelpCircle className="h-6 w-6" aria-hidden="true" />
                ) : (
                  <TriangleAlert className="h-6 w-6" aria-hidden="true" />
                )}
                <span className="mt-1.5 text-sm font-extrabold">{opt.labelAr}</span>
                <span className="mt-0.5 text-xs opacity-80">{opt.hintAr}</span>
                <span className="mt-2 text-2xl font-black tabular-nums">{fmt(count)}</span>
              </button>
            );
          })}
        </div>

        {/* Live Mastery Progress Bar */}
        <div className="mt-5 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-extrabold text-slate-900">
            <span>مؤشر إتقان الحصة الفوري</span>
            <span data-testid="exit-ticket-mastery" className="text-[#0D5C46] tabular-nums">
              {fmt(summary.masteryPercent)}% ({fmt(summary.total)} استجابة)
            </span>
          </div>
          <div className="mt-2.5 flex h-3.5 w-full overflow-hidden rounded-full bg-slate-200">
            {summary.total > 0 ? (
              <>
                <div
                  className="bg-[#0D5C46] transition-all"
                  style={{ width: `${(summary.mastered / summary.total) * 100}%` }}
                />
                <div
                  className="bg-[#C8A24B] transition-all"
                  style={{ width: `${(summary.needsExample / summary.total) * 100}%` }}
                />
                <div
                  className="bg-rose-600 transition-all"
                  style={{ width: `${(summary.needsReview / summary.total) * 100}%` }}
                />
              </>
            ) : null}
          </div>
        </div>
      </section>

      {/* Right Column: Record Reflection Note & Recent Feed */}
      <aside className="space-y-5" aria-label="تسجيل ملاحظة خروج">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <MessageSquarePlus className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            توثيق إجابة طالب مكتوبة
          </h3>
          <form
            className="mt-3 space-y-3"
            onSubmit={e => {
              e.preventDefault();
              handleAddDetailedEntry();
            }}
          >
            <div>
              <label htmlFor={studentFieldId} className="block text-sm font-bold text-slate-800">
                اسم الطالب (اختياري)
              </label>
              <input
                id={studentFieldId}
                type="text"
                maxLength={80}
                value={studentName}
                onChange={e => setStudentName(e.target.value)}
                placeholder="مثال: راكان الدوسري"
                className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
              />
            </div>

            <fieldset>
              <legend className="text-sm font-bold text-slate-800">مستوى الفهم</legend>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {UNDERSTANDING_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={understanding === opt.id}
                    onClick={() => setUnderstanding(opt.id)}
                    className={`min-h-11 rounded-xl border px-2 text-xs font-extrabold transition ${
                      understanding === opt.id
                        ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                        : "border-slate-200 bg-[#F8FAF9] text-slate-700"
                    }`}
                  >
                    {opt.id === "mastered" ? "فهمت" : opt.id === "needs_example" ? "مثال إضافي" : "مراجعة"}
                  </button>
                ))}
              </div>
            </fieldset>

            <div>
              <label htmlFor={noteFieldId} className="block text-sm font-bold text-slate-800">
                خلاصة الطالب أو سؤاله
              </label>
              <textarea
                id={noteFieldId}
                rows={3}
                maxLength={240}
                value={noteAr}
                onChange={e => setNoteAr(e.target.value)}
                placeholder="اكتب ملاحظة سريعة..."
                className="mt-1 block w-full rounded-xl border border-slate-300 p-3 text-base"
              />
            </div>

            <button
              type="submit"
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[#0D5C46] px-4 text-sm font-extrabold text-white hover:bg-[#0A4A38]"
            >
              إضافة الاستجابة
            </button>
          </form>
        </div>

        {/* Recorded Notes Feed */}
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="text-base font-extrabold text-slate-900">
            آخر الملاحظات المسجّلة ({fmt(entries.filter(e => e.noteAr || e.studentName).length)})
          </h3>
          {entries.filter(e => e.noteAr || e.studentName).length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">
              تظهر هنا ملاحظات الطلاب المكتوبة لدعم التغذية الراجعة في الحصة القادمة.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {entries
                .filter(e => e.noteAr || e.studentName)
                .slice(0, 8)
                .map(entry => (
                  <li
                    key={entry.id}
                    className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3 text-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900">
                        {entry.studentName || "طالب"}
                      </span>
                      <span className="text-xs font-bold text-[#0D5C46]">
                        {entry.understanding === "mastered"
                          ? "فهم تام"
                          : entry.understanding === "needs_example"
                            ? "يحتاج مثالًا"
                            : "يحتاج مراجعة"}
                      </span>
                    </div>
                    {entry.noteAr ? (
                      <p className="mt-1 text-slate-700">{entry.noteAr}</p>
                    ) : null}
                  </li>
                ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}

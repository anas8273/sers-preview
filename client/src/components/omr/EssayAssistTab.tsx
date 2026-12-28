import { useEffect, useState } from "react";
import type { NumeralMode } from "@shared/arabic-plural";
import type {
  OmrEssayCriterionScore,
  OmrEssayRubricCriterion,
} from "@shared/omr-contracts";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  formatOmrCount,
  formatOmrDecimal,
  formatOmrNumber,
  formatOmrText,
} from "./omr-formatters";
import type { OmrAssessmentSummary, OmrEssayDraftView } from "./omr-ui-types";

interface EssayAssistTabProps {
  numeralMode: NumeralMode;
  activeAssessment: OmrAssessmentSummary | null;
  drafts: OmrEssayDraftView[];
  onSuggestEssay: (params: {
    assessmentId: number;
    studentCode: string;
    questionNumber: number;
    questionPromptAr: string;
    modelAnswerAr?: string;
    studentResponseText: string;
    rubricCriteria: OmrEssayRubricCriterion[];
  }) => Promise<OmrEssayDraftView | null>;
  onConfirmEssay: (params: {
    draftId: number;
    teacherConfirmed: boolean;
    finalScore: number;
    criterionScores: OmrEssayCriterionScore[];
    teacherNoteAr?: string;
  }) => Promise<void>;
  isSuggesting: boolean;
  isConfirming: boolean;
}

const DEFAULT_RUBRIC: OmrEssayRubricCriterion[] = [
  {
    id: "c1",
    titleAr: "صحة المفهوم العلمي ودقة الإجابة",
    descriptionAr: "توضيح الفكرة الأساسية بدقة علمية سليمة",
    maxPoints: 4,
    keywords: ["الطاقة", "التحول", "التوازن"],
  },
  {
    id: "c2",
    titleAr: "الاستدلال وتقديم مثال تطبيقي",
    descriptionAr: "ذكر مثال واضح من البيئة أو المنهج يدعم الإجابة",
    maxPoints: 3,
    keywords: ["مثال", "تطبيق", "دليل"],
  },
  {
    id: "c3",
    titleAr: "سلامة الصياغة العربية وتنظيم الأفكار",
    descriptionAr: "وضوح التسلسل اللغوي والكتابة الصحيحة",
    maxPoints: 3,
    keywords: [],
  },
];

export function EssayAssistTab({
  numeralMode,
  activeAssessment,
  drafts,
  onSuggestEssay,
  onConfirmEssay,
  isSuggesting,
  isConfirming,
}: EssayAssistTabProps) {
  const [studentCode, setStudentCode] = useState("1042");
  const [questionNumber, setQuestionNumber] = useState(1);
  const [questionPromptAr, setQuestionPromptAr] = useState(
    "اشرح كيف تتحول الطاقة الشمسية إلى طاقة كيميائية في النبات، مع ذكر مثال تطبيقي على أهمية ذلك للنظام البيئي.",
  );
  const [modelAnswerAr, setModelAnswerAr] = useState(
    "يمتص النبات ضوء الشمس عبر الكلوروفيل في عملية البناء الضوئي لتحويل الماء وثاني أكسيد الكربون إلى جلوكوز وأكسجين، مما يوفر الغذاء والأكسجين للكائنات الحية.",
  );
  const [studentResponseText, setStudentResponseText] = useState("");
  const [rubricCriteria, setRubricCriteria] = useState<OmrEssayRubricCriterion[]>(DEFAULT_RUBRIC);

  // Active draft under teacher confirmation gate
  const [activeDraft, setActiveDraft] = useState<OmrEssayDraftView | null>(null);
  const [editedScores, setEditedScores] = useState<OmrEssayCriterionScore[]>([]);
  const [teacherNoteAr, setTeacherNoteAr] = useState("");
  const [teacherConfirmed, setTeacherConfirmed] = useState(false);

  useEffect(() => {
    if (!activeDraft && drafts.length > 0) {
      const pending = drafts.find((d) => !d.teacherConfirmed) ?? drafts[0];
      if (pending) {
        selectDraftForReview(pending);
      }
    }
  }, [drafts, activeDraft]);

  const selectDraftForReview = (draft: OmrEssayDraftView) => {
    setActiveDraft(draft);
    setEditedScores(draft.criterionScores.map((c) => ({ ...c })));
    setTeacherNoteAr(draft.teacherNoteAr ?? draft.feedbackDraftAr ?? "");
    // Mandatory gate: always require explicit fresh confirmation for unconfirmed drafts!
    setTeacherConfirmed(Boolean(draft.teacherConfirmed));
  };

  if (!activeAssessment) {
    return (
      <section className="rounded-2xl border border-[#B7CEB8] bg-white p-8 text-center">
        <p className="text-sm font-bold text-[#063330]">
          اختر اختبارًا أولًا لاستخدام مساعد تصحيح الأسئلة المقالية بالمعايير (C-12).
        </p>
      </section>
    );
  }

  const totalRubricMax = rubricCriteria.reduce((acc, c) => acc + c.maxPoints, 0);
  const computedFinalScore = Number(
    editedScores.reduce((acc, c) => acc + (Number.isFinite(c.suggestedPoints) ? c.suggestedPoints : 0), 0).toFixed(2),
  );

  const addCriterion = () => {
    if (rubricCriteria.length >= 10) return;
    setRubricCriteria((prev) => [
      ...prev,
      {
        id: `c${prev.length + 1}_${Date.now().toString(36)}`,
        titleAr: `معيار تقييم إضافي ${prev.length + 1}`,
        maxPoints: 2,
      },
    ]);
  };

  const removeCriterion = (id: string) => {
    if (rubricCriteria.length <= 1) return;
    setRubricCriteria((prev) => prev.filter((c) => c.id !== id));
  };

  const handleGenerateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentResponseText.trim()) return;
    const created = await onSuggestEssay({
      assessmentId: activeAssessment.id,
      studentCode: studentCode.trim() || "1001",
      questionNumber,
      questionPromptAr: questionPromptAr.trim(),
      modelAnswerAr: modelAnswerAr.trim() || undefined,
      studentResponseText: studentResponseText.trim(),
      rubricCriteria,
    });
    if (created) {
      selectDraftForReview({ ...created, teacherConfirmed: false });
    }
  };

  const handleFinalizeConfirm = async () => {
    if (!activeDraft || !teacherConfirmed) return;
    await onConfirmEssay({
      draftId: activeDraft.id,
      teacherConfirmed: true,
      finalScore: computedFinalScore,
      criterionScores: editedScores,
      teacherNoteAr: teacherNoteAr.trim() || undefined,
    });
  };

  return (
    <div className="space-y-6" data-testid="omr-essay-assist-tab">
      {/* Governance Banner */}
      <aside
        role="note"
        data-testid="omr-essay-teacher-gate-notice"
        className="flex items-start gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
      >
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-black text-amber-950">
            مساعد تصحيح المقالي بالمعايير (C-12) — بوابة تأكيد المعلم إلزامية قبل الحفظ
          </p>
          <p className="leading-relaxed">
            يقدّم المساعد مسودة تقديرية موزعة على معايير سلم التقدير (Rubric) فقط، ولا تُعتمد أي درجة أو تُحفظ نهائيًا إلا بعد مراجعة المعلم وتأكيده الصريح.
          </p>
        </div>
      </aside>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left column: Prompt + Rubric + Student response */}
        <form
          onSubmit={handleGenerateDraft}
          className="space-y-4 rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5 lg:col-span-6"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Sparkles className="h-5 w-5 text-[#0B4F4A]" aria-hidden="true" />
            <h2 className="text-sm font-black text-[#063330]">
              إعداد السؤال المقالي وسلم التقدير (Rubric)
            </h2>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="essay-student-code" className="mb-1 block text-xs font-bold text-[#063330]">
                رمز الطالب
              </label>
              <input
                id="essay-student-code"
                type="text"
                required
                value={studentCode}
                onChange={(e) => setStudentCode(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-[#B7CEB8] px-3 text-xs text-[#0C1F1D]"
              />
            </div>
            <div>
              <label htmlFor="essay-qno" className="mb-1 block text-xs font-bold text-[#063330]">
                رقم السؤال المقالي
              </label>
              <input
                id="essay-qno"
                type="number"
                min={1}
                max={60}
                value={questionNumber}
                onChange={(e) => setQuestionNumber(Math.max(1, Number(e.target.value) || 1))}
                className="min-h-10 w-full rounded-xl border border-[#B7CEB8] px-3 text-xs font-bold text-[#0C1F1D]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="essay-prompt" className="mb-1 block text-xs font-bold text-[#063330]">
              نص السؤال المقالي
            </label>
            <textarea
              id="essay-prompt"
              rows={2}
              required
              value={questionPromptAr}
              onChange={(e) => setQuestionPromptAr(e.target.value)}
              className="w-full rounded-xl border border-[#B7CEB8] p-3 text-xs leading-relaxed text-[#0C1F1D]"
            />
          </div>

          <div>
            <label htmlFor="essay-model" className="mb-1 block text-xs font-bold text-[#063330]">
              الإجابة النموذجية المرجعية (اختياري)
            </label>
            <textarea
              id="essay-model"
              rows={2}
              value={modelAnswerAr}
              onChange={(e) => setModelAnswerAr(e.target.value)}
              className="w-full rounded-xl border border-[#B7CEB8] p-3 text-xs leading-relaxed text-[#0C1F1D]"
            />
          </div>

          {/* Rubric criteria editor */}
          <div className="rounded-xl border border-[#D8E5D9] bg-[#F8FAF7] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-black text-[#063330]">
                معايير سلم التقدير ({formatOmrCount(rubricCriteria.length, "criterion", numeralMode)} · الإجمالي{" "}
                {formatOmrNumber(totalRubricMax, numeralMode)})
              </span>
              <button
                type="button"
                onClick={addCriterion}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#B7CEB8] bg-white px-2.5 text-[11px] font-bold text-[#0B4F4A] hover:bg-[#F2F8F5]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                إضافة معيار
              </button>
            </div>
            <div className="space-y-2">
              {rubricCriteria.map((criterion) => (
                <div
                  key={criterion.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-2"
                >
                  <input
                    type="text"
                    value={criterion.titleAr}
                    onChange={(e) =>
                      setRubricCriteria((prev) =>
                        prev.map((c) =>
                          c.id === criterion.id ? { ...c, titleAr: e.target.value } : c,
                        ),
                      )
                    }
                    aria-label="عنوان المعيار"
                    className="min-h-8 min-w-[160px] flex-1 rounded-lg border border-slate-200 px-2.5 text-xs text-[#0C1F1D]"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0.5}
                      max={100}
                      step={0.5}
                      value={criterion.maxPoints}
                      onChange={(e) =>
                        setRubricCriteria((prev) =>
                          prev.map((c) =>
                            c.id === criterion.id
                              ? { ...c, maxPoints: Math.max(0.5, Number(e.target.value) || 1) }
                              : c,
                          ),
                        )
                      }
                      aria-label={`الدرجة العظمى لمعيار ${criterion.titleAr}`}
                      className="min-h-8 w-16 rounded-lg border border-slate-200 px-2 text-center text-xs font-bold"
                    />
                    <span className="text-[11px] text-slate-600">درجة</span>
                  </div>
                  {rubricCriteria.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeCriterion(criterion.id)}
                      aria-label={`حذف معيار ${criterion.titleAr}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="essay-response" className="mb-1 block text-xs font-bold text-[#063330]">
              إجابة الطالب المقالية (نصًا)
            </label>
            <textarea
              id="essay-response"
              rows={4}
              required
              value={studentResponseText}
              onChange={(e) => setStudentResponseText(e.target.value)}
              placeholder="اكتب أو الصق إجابة الطالب هنا لتوليد مسودة تقييم وفق المعايير..."
              className="w-full rounded-xl border border-[#B7CEB8] p-3 text-xs leading-relaxed text-[#0C1F1D]"
            />
          </div>

          <button
            type="submit"
            data-testid="omr-essay-suggest-btn"
            disabled={isSuggesting || !studentResponseText.trim()}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0B4F4A] px-4 text-sm font-black text-white shadow-sm hover:bg-[#063330] disabled:opacity-50"
          >
            {isSuggesting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            <span>توليد مسودة تقييم بالمعايير (غير معتمدة بعد)</span>
          </button>
        </form>

        {/* Right column: Mandatory Teacher Confirmation Gate */}
        <section
          data-testid="omr-essay-confirmation-panel"
          className="flex flex-col justify-between space-y-4 rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5 lg:col-span-6"
        >
          {!activeDraft ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <ClipboardCheck className="mb-3 h-10 w-10 text-[#0B4F4A]/40" aria-hidden="true" />
              <p className="text-sm font-black text-[#063330]">بوابة اعتماد المعلم</p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-[#2D4541]">
                أدخل إجابة الطالب في النموذج المقابل واضغط «توليد مسودة تقييم بالمعايير» لمراجعتها وتعديل الدرجات ثم تأكيدها يدويًا.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-black text-[#063330]">
                    مراجعة مسودة الطالب ({formatOmrNumber(activeDraft.studentCode, numeralMode)}) — س
                    {formatOmrNumber(activeDraft.questionNumber, numeralMode)}
                  </h3>
                  <p className="text-[11px] text-[#2D4541]">
                    {activeDraft.providerLabelAr ?? "تقييم مبدئي وفق سلم التقدير"}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-[11px] font-bold ${
                    activeDraft.status === "teacher_confirmed"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-amber-300 bg-amber-50 text-amber-950"
                  }`}
                >
                  {activeDraft.status === "teacher_confirmed"
                    ? "معتمد من المعلم"
                    : "مسودة بانتظار تأكيد المعلم"}
                </span>
              </div>

              {/* Editable criterion scores */}
              <div className="space-y-2.5">
                {editedScores.map((cs) => (
                  <div
                    key={cs.criterionId}
                    className="rounded-xl border border-slate-200 bg-[#FCFDFC] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-[#063330]">{cs.titleAr}</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={cs.maxPoints}
                          step={0.5}
                          value={cs.suggestedPoints}
                          onChange={(e) => {
                            const val = Math.max(
                              0,
                              Math.min(cs.maxPoints, Number(e.target.value) || 0),
                            );
                            setEditedScores((prev) =>
                              prev.map((item) =>
                                item.criterionId === cs.criterionId
                                  ? { ...item, suggestedPoints: val }
                                  : item,
                              ),
                            );
                          }}
                          aria-label={`الدرجة الممنوحة لمعيار ${cs.titleAr}`}
                          className="min-h-8 w-16 rounded-lg border border-[#B7CEB8] bg-white px-2 text-center text-xs font-black text-[#0B4F4A]"
                        />
                        <span className="text-xs font-bold text-slate-600">
                          / {formatOmrNumber(cs.maxPoints, numeralMode)}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#2D4541]">
                      {formatOmrText(cs.rationaleAr, numeralMode)}
                    </p>
                  </div>
                ))}
              </div>

              {/* Teacher note / feedback */}
              <div>
                <label htmlFor="essay-teacher-note" className="mb-1 block text-xs font-bold text-[#063330]">
                  التغذية الراجعة النهائية للطالب
                </label>
                <textarea
                  id="essay-teacher-note"
                  rows={3}
                  value={teacherNoteAr}
                  onChange={(e) => setTeacherNoteAr(e.target.value)}
                  className="w-full rounded-xl border border-[#B7CEB8] p-3 text-xs leading-relaxed text-[#0C1F1D]"
                />
              </div>

              {/* Mandatory confirmation checkbox */}
              <div className="rounded-2xl border-2 border-[#0B4F4A]/25 bg-[#F2F8F5] p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs font-black text-[#063330]">
                  <span>الدرجة النهائية بعد مراجعة المعلم:</span>
                  <span className="text-base text-[#0B4F4A]">
                    {formatOmrDecimal(computedFinalScore, numeralMode, 1)} /{" "}
                    {formatOmrDecimal(activeDraft.maxScore, numeralMode, 1)}
                  </span>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs font-bold text-[#063330]">
                  <input
                    type="checkbox"
                    data-testid="omr-essay-confirm-checkbox"
                    checked={teacherConfirmed}
                    onChange={(e) => setTeacherConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[#0B4F4A] text-[#0B4F4A] focus:ring-[#0B4F4A]"
                  />
                  <span>
                    أقرّ بصفتي معلم المادة أنني راجعت إجابة الطالب ودرجات كل معيار وأعتمد هذه الدرجة النهائية يدويًا.
                  </span>
                </label>

                <button
                  type="button"
                  data-testid="omr-essay-confirm-save-btn"
                  disabled={!teacherConfirmed || isConfirming}
                  onClick={() => void handleFinalizeConfirm()}
                  className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-[#063330] to-[#0B4F4A] px-4 text-sm font-black text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isConfirming ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>اعتماد المعلم وحفظ الدرجة النهائية</span>
                </button>
              </div>
            </div>
          )}

          {/* Previous essay drafts list */}
          {drafts.length > 0 && (
            <div className="border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs font-black text-[#063330]">
                مسودات التصحيح المقالي المحفوظة ({formatOmrNumber(drafts.length, numeralMode)})
              </p>
              <div className="max-h-40 space-y-1.5 overflow-y-auto">
                {drafts.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => selectDraftForReview(d)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-right text-xs transition ${
                      activeDraft?.id === d.id
                        ? "border-[#0B4F4A] bg-[#F2F8F5]"
                        : "border-slate-200 bg-white hover:border-[#B7CEB8]"
                    }`}
                  >
                    <span className="font-bold text-[#063330]">
                      طالب {formatOmrNumber(d.studentCode, numeralMode)} · س
                      {formatOmrNumber(d.questionNumber, numeralMode)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-bold">
                      <span>
                        {formatOmrDecimal(d.finalScore ?? d.suggestedScore, numeralMode, 1)} /{" "}
                        {formatOmrDecimal(d.maxScore, numeralMode, 1)}
                      </span>
                      {d.teacherConfirmed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

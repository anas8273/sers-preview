import { useEffect, useMemo, useState } from "react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  getOmrChoiceLabels,
  type OmrHitlOverride,
  type OmrQuestionKey,
} from "@shared/omr-contracts";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Zap,
} from "lucide-react";
import {
  OMR_BUBBLE_STATUS_META,
  formatOmrCount,
  formatOmrNumber,
  formatOmrPercent,
  formatOmrText,
  getArabicChoiceLetter,
} from "./omr-formatters";
import type { OmrAssessmentSummary, OmrSubmissionView } from "./omr-ui-types";

interface HitlReviewTabProps {
  numeralMode: NumeralMode;
  activeAssessment: OmrAssessmentSummary | null;
  submissions: OmrSubmissionView[];
  onResolveHitl: (params: {
    submissionId: number;
    overrides: OmrHitlOverride[];
    markVerified: boolean;
  }) => Promise<void>;
  onUpdateKeyAndRegrade: (params: {
    assessmentId: number;
    answerKey: OmrQuestionKey[];
  }) => Promise<{ regradedCount: number; durationMs?: number } | void>;
  isResolving: boolean;
  isRegrading: boolean;
}

interface PendingQuestionDecision {
  resolutionAction: "accept_choice" | "mark_blank" | "mark_double_zero";
  resolvedChoiceIndex: number | null;
  reason: string;
}

export function HitlReviewTab({
  numeralMode,
  activeAssessment,
  submissions,
  onResolveHitl,
  onUpdateKeyAndRegrade,
  isResolving,
  isRegrading,
}: HitlReviewTabProps) {
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<number | null>(null);
  const [decisions, setDecisions] = useState<Record<number, PendingQuestionDecision>>({});
  const [editableKey, setEditableKey] = useState<OmrQuestionKey[]>([]);
  const [lastRegradeInfo, setLastRegradeInfo] = useState<{
    regradedCount: number;
    durationMs?: number;
  } | null>(null);

  useEffect(() => {
    if (activeAssessment) {
      setEditableKey(activeAssessment.answerKey.map((q) => ({ ...q })));
    } else {
      setEditableKey([]);
    }
  }, [activeAssessment]);

  const flaggedSubmissions = useMemo(
    () =>
      submissions.filter(
        (sub) => sub.status === "needs_review" || sub.flaggedQuestions.length > 0,
      ),
    [submissions],
  );

  const selectedSubmission = useMemo(() => {
    if (selectedSubmissionId !== null) {
      const found = submissions.find((s) => s.id === selectedSubmissionId);
      if (found) return found;
    }
    return flaggedSubmissions[0] ?? submissions[0] ?? null;
  }, [submissions, flaggedSubmissions, selectedSubmissionId]);

  useEffect(() => {
    if (!selectedSubmission) {
      setDecisions({});
      return;
    }
    const next: Record<number, PendingQuestionDecision> = {};
    for (const ans of selectedSubmission.rawAnswers) {
      if (ans.needsHitl || selectedSubmission.flaggedQuestions.includes(ans.questionNumber)) {
        const existingOverride = selectedSubmission.overrides.find(
          (ov) => ov.questionNumber === ans.questionNumber,
        );
        if (existingOverride) {
          next[ans.questionNumber] = {
            resolutionAction: existingOverride.resolutionAction,
            resolvedChoiceIndex: existingOverride.resolvedChoiceIndex,
            reason: existingOverride.reason ?? "",
          };
        } else if (ans.suggestedChoiceIndex !== null && ans.suggestedChoiceIndex !== undefined) {
          next[ans.questionNumber] = {
            resolutionAction: "accept_choice",
            resolvedChoiceIndex: ans.suggestedChoiceIndex,
            reason: ans.status === "crossed_out" ? "تأكيد الإجابة بعد استبعاد الشطب X" : "",
          };
        } else if (ans.status === "double_mark") {
          next[ans.questionNumber] = {
            resolutionAction: "mark_double_zero",
            resolvedChoiceIndex: null,
            reason: "تظليل مزدوج",
          };
        } else {
          next[ans.questionNumber] = {
            resolutionAction: ans.selectedChoiceIndex !== null ? "accept_choice" : "mark_blank",
            resolvedChoiceIndex: ans.selectedChoiceIndex,
            reason: "",
          };
        }
      }
    }
    setDecisions(next);
  }, [selectedSubmission]);

  if (!activeAssessment) {
    return (
      <section className="rounded-2xl border border-[#B7CEB8] bg-white p-8 text-center">
        <p className="text-sm font-bold text-[#063330]">
          اختر اختبارًا من تبويب «تصميم الورقة والمفتاح» أولًا لمراجعة الفقرات الملتبسة.
        </p>
      </section>
    );
  }

  const choiceLabels = getOmrChoiceLabels(activeAssessment.choiceCount);

  const flaggedAnswerItems = selectedSubmission
    ? selectedSubmission.rawAnswers.filter(
        (ans) =>
          ans.needsHitl ||
          selectedSubmission.flaggedQuestions.includes(ans.questionNumber) ||
          ans.status === "double_mark" ||
          ans.status === "crossed_out" ||
          ans.status === "low_confidence",
      )
    : [];

  const handleSaveHitl = async () => {
    if (!selectedSubmission) return;
    const overrides: OmrHitlOverride[] = Object.entries(decisions).map(([qNoStr, dec]) => {
      const qNo = Number(qNoStr);
      const raw = selectedSubmission.rawAnswers.find((a) => a.questionNumber === qNo);
      return {
        questionNumber: qNo,
        previousChoiceIndex: raw?.selectedChoiceIndex ?? null,
        resolvedChoiceIndex: dec.resolvedChoiceIndex,
        resolutionAction: dec.resolutionAction,
        reason: dec.reason.trim() || undefined,
      };
    });
    if (overrides.length === 0) return;
    await onResolveHitl({
      submissionId: selectedSubmission.id,
      overrides,
      markVerified: true,
    });
  };

  const handleApplyAtomicRegrade = async () => {
    const res = await onUpdateKeyAndRegrade({
      assessmentId: activeAssessment.id,
      answerKey: editableKey,
    });
    if (res) {
      setLastRegradeInfo(res);
    }
  };

  return (
    <div className="space-y-6" data-testid="omr-hitl-review-tab">
      {/* Top KPI summary */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm">
          <p className="text-xs font-bold text-[#2D4541]">إجمالي الأوراق الممسوحة</p>
          <p className="mt-1 text-xl font-black text-[#063330]">
            {formatOmrCount(submissions.length, "sheet", numeralMode)}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-sm">
          <p className="text-xs font-bold text-amber-900">بانتظار التحقق البشري (HITL)</p>
          <p className="mt-1 text-xl font-black text-amber-950">
            {formatOmrCount(flaggedSubmissions.length, "sheet", numeralMode)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm">
          <p className="text-xs font-bold text-emerald-900">أوراق معتمدة وجاهزة للتحليل</p>
          <p className="mt-1 text-xl font-black text-emerald-950">
            {formatOmrCount(
              submissions.filter((s) => s.status !== "needs_review").length,
              "sheet",
              numeralMode,
            )}
          </p>
        </div>
      </div>

      {/* Main HITL resolution split panel */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Submissions queue */}
        <section className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm lg:col-span-4">
          <h2 className="mb-3 text-sm font-black text-[#063330]">
            قائمة الأوراق ({formatOmrCount(submissions.length, "sheet", numeralMode)})
          </h2>
          {submissions.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
              لا توجد أوراق ممسوحة لهذا الاختبار بعد. انتقل إلى تبويب «الماسح المحلي» لالتقاط الأوراق.
            </p>
          ) : (
            <div className="max-h-96 space-y-2 overflow-y-auto">
              {submissions.map((sub) => {
                const isSelected = selectedSubmission?.id === sub.id;
                const needsReview = sub.status === "needs_review" || sub.flaggedQuestions.length > 0;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setSelectedSubmissionId(sub.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-right transition ${
                      isSelected
                        ? "border-[#0B4F4A] bg-[#F2F8F5] ring-2 ring-[#0B4F4A]/20"
                        : "border-slate-200 bg-white hover:border-[#B7CEB8]"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-black text-[#063330]">
                        {sub.studentName || `طالب ${sub.studentCode}`}
                      </p>
                      <p className="text-[11px] text-[#2D4541]">
                        الرمز: {formatOmrNumber(sub.studentCode, numeralMode)} · نموذج {sub.formCode}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-xs font-black text-[#0B4F4A]">
                        {formatOmrNumber(sub.score, numeralMode)} / {formatOmrNumber(sub.maxScore, numeralMode)}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          needsReview
                            ? "border-amber-300 bg-amber-50 text-amber-950"
                            : "border-emerald-200 bg-emerald-50 text-emerald-900"
                        }`}
                      >
                        {needsReview
                          ? formatOmrCount(sub.flaggedQuestions.length || 1, "flagged", numeralMode)
                          : "معتمدة"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Active submission HITL inspector */}
        <section className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5 lg:col-span-8">
          {!selectedSubmission ? (
            <div className="py-10 text-center text-xs text-slate-600">
              اختر ورقة من القائمة الجانبية لمعاينة تفاصيل الفقرات الملتبسة.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-base font-black text-[#063330]">
                    مراجعة ورقة: {selectedSubmission.studentName || `طالب ${selectedSubmission.studentCode}`}
                  </h3>
                  <p className="text-xs text-[#2D4541]">
                    متوسط الثقة: {formatOmrPercent(selectedSubmission.meanConfidence, numeralMode, true)} ·
                    الدرجة الحالية: {formatOmrNumber(selectedSubmission.score, numeralMode)} من{" "}
                    {formatOmrNumber(selectedSubmission.maxScore, numeralMode)} (
                    {formatOmrPercent(selectedSubmission.percentage, numeralMode)})
                  </p>
                </div>
                {flaggedAnswerItems.length > 0 && (
                  <button
                    type="button"
                    data-testid="omr-resolve-hitl-btn"
                    disabled={isResolving}
                    onClick={() => void handleSaveHitl()}
                    className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0B4F4A] px-4 text-xs font-black text-white shadow-sm hover:bg-[#063330] disabled:opacity-50"
                  >
                    {isResolving ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>اعتماد قرارات المعلم وتحديث الدرجة</span>
                  </button>
                )}
              </div>

              {flaggedAnswerItems.length === 0 ? (
                <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
                  <p className="text-xs font-bold">
                    جميع فقرات هذه الورقة مقبولة بثقة عالية ولا توجد حالات تظليل مزدوج أو شطب X بحاجة لمراجعة.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {flaggedAnswerItems.map((ans) => {
                    const meta = OMR_BUBBLE_STATUS_META[ans.status];
                    const decision = decisions[ans.questionNumber] ?? {
                      resolutionAction: "mark_blank",
                      resolvedChoiceIndex: null,
                      reason: "",
                    };

                    return (
                      <article
                        key={ans.questionNumber}
                        className="rounded-2xl border border-amber-200 bg-[#FFFDF7] p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#063330] text-xs font-black text-white">
                              س{formatOmrNumber(ans.questionNumber, numeralMode)}
                            </span>
                            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}>
                              {meta.labelAr}
                            </span>
                            <span className="text-[11px] font-bold text-slate-600">
                              الثقة: {formatOmrPercent(ans.confidence, numeralMode, true)}
                            </span>
                          </div>
                          {ans.suggestedChoiceIndex !== null && ans.suggestedChoiceIndex !== undefined && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-900 border border-emerald-200">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              اقتراح ذكي: ({getArabicChoiceLetter(ans.suggestedChoiceIndex, activeAssessment.choiceCount)})
                            </span>
                          )}
                        </div>

                        {/* Visual fill ratio bars for each bubble (Zero cloud image needed!) */}
                        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
                          {ans.fillRatios.map((ratio, idx) => {
                            const isCrossed = ans.crossedOutIndices?.includes(idx);
                            const label = choiceLabels[idx] ?? String(idx + 1);
                            const pct = Math.round(ratio * 100);
                            return (
                              <div
                                key={label}
                                className={`rounded-xl border p-2 text-center ${
                                  isCrossed
                                    ? "border-amber-300 bg-amber-50"
                                    : pct >= 45
                                      ? "border-[#0B4F4A]/40 bg-[#F2F8F5]"
                                      : "border-slate-200 bg-white"
                                }`}
                              >
                                <div className="flex items-center justify-between text-xs font-black text-[#063330]">
                                  <span>({label})</span>
                                  <span>{formatOmrPercent(pct, numeralMode)}</span>
                                </div>
                                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                                  <div
                                    className={`h-full rounded-full ${
                                      isCrossed ? "bg-amber-500" : "bg-[#0B4F4A]"
                                    }`}
                                    style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                                  />
                                </div>
                                {isCrossed && (
                                  <span className="mt-1 block text-[10px] font-bold text-amber-900">
                                    مشتبه بشطب X
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* One-click teacher resolution controls */}
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {choiceLabels.map((lbl, idx) => {
                            const active =
                              decision.resolutionAction === "accept_choice" &&
                              decision.resolvedChoiceIndex === idx;
                            return (
                              <button
                                key={lbl}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  setDecisions((prev) => ({
                                    ...prev,
                                    [ans.questionNumber]: {
                                      ...decision,
                                      resolutionAction: "accept_choice",
                                      resolvedChoiceIndex: idx,
                                    },
                                  }))
                                }
                                className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition ${
                                  active
                                    ? "border-[#0B4F4A] bg-[#0B4F4A] text-white"
                                    : "border-slate-300 bg-white text-slate-800 hover:border-[#0B4F4A]"
                                }`}
                              >
                                اعتماد ({lbl})
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            aria-pressed={decision.resolutionAction === "mark_double_zero"}
                            onClick={() =>
                              setDecisions((prev) => ({
                                ...prev,
                                [ans.questionNumber]: {
                                  ...decision,
                                  resolutionAction: "mark_double_zero",
                                  resolvedChoiceIndex: null,
                                },
                              }))
                            }
                            className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition ${
                              decision.resolutionAction === "mark_double_zero"
                                ? "border-rose-700 bg-rose-700 text-white"
                                : "border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100"
                            }`}
                          >
                            مزدوج = {formatOmrNumber(0, numeralMode)}
                          </button>
                          <button
                            type="button"
                            aria-pressed={decision.resolutionAction === "mark_blank"}
                            onClick={() =>
                              setDecisions((prev) => ({
                                ...prev,
                                [ans.questionNumber]: {
                                  ...decision,
                                  resolutionAction: "mark_blank",
                                  resolvedChoiceIndex: null,
                                },
                              }))
                            }
                            className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition ${
                              decision.resolutionAction === "mark_blank"
                                ? "border-slate-800 bg-slate-800 text-white"
                                : "border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200"
                            }`}
                          >
                            ترك فارغًا
                          </button>
                        </div>

                        <input
                          type="text"
                          value={decision.reason}
                          onChange={(e) =>
                            setDecisions((prev) => ({
                              ...prev,
                              [ans.questionNumber]: {
                                ...decision,
                                reason: e.target.value,
                              },
                            }))
                          }
                          placeholder="سبب التعديل في سجل التدقيق (اختياري)"
                          aria-label={`سبب التعديل للسؤال ${ans.questionNumber}`}
                          className="mt-2.5 min-h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-[#0C1F1D]"
                        />
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Atomic Non-Destructive Key Edit & Instant Re-Grade */}
      <section
        data-testid="omr-atomic-regrade-section"
        className="rounded-2xl border border-[#D4AF37]/40 bg-white p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FDF8E7] text-[#735208]">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-black text-[#063330]">
                تعديل مفتاح الإجابة وإعادة التصحيح الذرّية الفورية (بلا إعادة مسح!)
              </h2>
              <p className="text-xs text-[#2D4541]">
                {formatOmrText(
                  "عند تعديل إجابة أي سؤال أو إلغاء سؤال معيب، يعيد النظام حساب درجات جميع الأوراق ذرّيًا خلال أقل من 100 مللي ثانية.",
                  numeralMode,
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="omr-atomic-regrade-btn"
            disabled={isRegrading || editableKey.length === 0}
            onClick={() => void handleApplyAtomicRegrade()}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#735208] px-4 text-xs font-black text-white shadow-sm hover:bg-[#5B4005] disabled:opacity-50"
          >
            {isRegrading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>حفظ المفتاح وإعادة التصحيح الذرّي</span>
          </button>
        </div>

        {lastRegradeInfo && (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-950"
          >
            <Zap className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span>
              أُعيد تصحيح {formatOmrCount(lastRegradeInfo.regradedCount, "sheet", numeralMode)} ذرّيًا
              {typeof lastRegradeInfo.durationMs === "number"
                ? ` خلال ${formatOmrNumber(Math.round(lastRegradeInfo.durationMs), numeralMode)} مللي ثانية.`
                : " بنجاح."}
            </span>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {editableKey.map((q) => (
            <div
              key={q.questionNumber}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                q.cancelled
                  ? "border-slate-200 bg-slate-100/80 opacity-75"
                  : "border-slate-200 bg-[#FCFDFC]"
              }`}
            >
              <span className="text-xs font-black text-[#063330]">
                س{formatOmrNumber(q.questionNumber, numeralMode)}
              </span>
              <div className="flex items-center gap-1">
                {choiceLabels.map((lbl, idx) => {
                  const active = !q.cancelled && q.correctChoiceIndex === idx;
                  return (
                    <button
                      key={lbl}
                      type="button"
                      disabled={q.cancelled}
                      onClick={() =>
                        setEditableKey((prev) =>
                          prev.map((item) =>
                            item.questionNumber === q.questionNumber
                              ? { ...item, correctChoiceIndex: idx }
                              : item,
                          ),
                        )
                      }
                      className={`h-7 w-7 rounded-full border text-[11px] font-black transition ${
                        active
                          ? "border-[#0B4F4A] bg-[#0B4F4A] text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:border-[#0B4F4A]"
                      }`}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() =>
                  setEditableKey((prev) =>
                    prev.map((item) =>
                      item.questionNumber === q.questionNumber
                        ? { ...item, cancelled: !item.cancelled }
                        : item,
                    ),
                  )
                }
                className={`rounded-lg px-2 py-1 text-[10px] font-bold ${
                  q.cancelled
                    ? "bg-amber-200 text-amber-950"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {q.cancelled ? "ملغى" : "إلغاء"}
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

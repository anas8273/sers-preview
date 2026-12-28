import { useMemo, useState } from "react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR,
  OMR_FORM_CODES,
  OMR_MIN_QUESTIONS,
  OMR_SHEET_LAYOUTS,
  OMR_SHEET_LAYOUT_SPECS,
  OMR_SHEET_NON_SUMMATIVE_HEADER_AR,
  getOmrChoiceLabels,
  type OmrAssessmentTypeInput,
  type OmrChoiceCount,
  type OmrFormCode,
  type OmrQuestionKey,
  type OmrSheetLayout,
} from "@shared/omr-contracts";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Grid2x2Check,
  Loader2,
  Plus,
  QrCode,
  ShieldAlert,
  Shuffle,
} from "lucide-react";
import {
  OMR_ASSESSMENT_TYPE_OPTIONS,
  formatOmrCount,
  formatOmrNumber,
  formatOmrText,
  getArabicChoiceLetter,
  isAssessmentTypeBlocked,
} from "./omr-formatters";
import type { OmrAssessmentSummary, OmrCreateAssessmentPayload } from "./omr-ui-types";

interface SheetBuilderTabProps {
  numeralMode: NumeralMode;
  assessments: OmrAssessmentSummary[];
  activeAssessment: OmrAssessmentSummary | null;
  onSelectAssessment: (assessmentId: number) => void;
  onCreateAssessment: (payload: OmrCreateAssessmentPayload) => Promise<void>;
  onDownloadSheetPdf: (params: {
    assessmentId: number;
    studentCode?: string;
    studentName?: string;
  }) => Promise<void>;
  isCreating: boolean;
  isDownloadingPdf: boolean;
  isAuthenticated: boolean;
}

function buildInitialAnswerKey(count: number, choiceCount: OmrChoiceCount): OmrQuestionKey[] {
  return Array.from({ length: count }, (_, idx) => ({
    questionNumber: idx + 1,
    correctChoiceIndex: idx % choiceCount,
    points: 1,
    skillTag: "",
    cancelled: false,
  }));
}

export function SheetBuilderTab({
  numeralMode,
  assessments,
  activeAssessment,
  onSelectAssessment,
  onCreateAssessment,
  onDownloadSheetPdf,
  isCreating,
  isDownloadingPdf,
  isAuthenticated,
}: SheetBuilderTabProps) {
  const [title, setTitle] = useState("اختبار تشخيصي قبلي — مهارات الرياضيات الأساسية");
  const [subject, setSubject] = useState("الرياضيات");
  const [grade, setGrade] = useState("الصف السادس الابتدائي");
  const [assessmentType, setAssessmentType] = useState<OmrAssessmentTypeInput>("diagnostic");
  const [sheetLayout, setSheetLayout] = useState<OmrSheetLayout>("a4_30_rtl");
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [choiceCount, setChoiceCount] = useState<OmrChoiceCount>(4);
  const [formCode, setFormCode] = useState<OmrFormCode>("A");
  const [passThresholdPercent, setPassThresholdPercent] = useState<number>(60);
  const [answerKey, setAnswerKey] = useState<OmrQuestionKey[]>(() =>
    buildInitialAnswerKey(20, 4),
  );
  const [studentCodeForPdf, setStudentCodeForPdf] = useState("");
  const [studentNameForPdf, setStudentNameForPdf] = useState("");

  const layoutSpec = OMR_SHEET_LAYOUT_SPECS[sheetLayout];
  const isFinalExamBlocked = isAssessmentTypeBlocked(assessmentType);
  const choiceLabels = getOmrChoiceLabels(choiceCount);

  const handleLayoutChange = (nextLayout: OmrSheetLayout) => {
    setSheetLayout(nextLayout);
    const nextMax = OMR_SHEET_LAYOUT_SPECS[nextLayout].maxQuestions;
    if (questionCount > nextMax) {
      handleQuestionCountChange(nextMax);
    }
  };

  const handleQuestionCountChange = (rawCount: number) => {
    const clamped = Math.max(
      OMR_MIN_QUESTIONS,
      Math.min(layoutSpec.maxQuestions, Number.isFinite(rawCount) ? Math.trunc(rawCount) : 10),
    );
    setQuestionCount(clamped);
    setAnswerKey((prev) => {
      const next: OmrQuestionKey[] = [];
      for (let i = 1; i <= clamped; i += 1) {
        const existing = prev.find((q) => q.questionNumber === i);
        next.push(
          existing
            ? {
                ...existing,
                correctChoiceIndex:
                  existing.correctChoiceIndex !== null && existing.correctChoiceIndex < choiceCount
                    ? existing.correctChoiceIndex
                    : 0,
              }
            : {
                questionNumber: i,
                correctChoiceIndex: (i - 1) % choiceCount,
                points: 1,
                skillTag: "",
                cancelled: false,
              },
        );
      }
      return next;
    });
  };

  const handleChoiceCountChange = (nextChoiceCount: OmrChoiceCount) => {
    setChoiceCount(nextChoiceCount);
    setAnswerKey((prev) =>
      prev.map((q) => ({
        ...q,
        correctChoiceIndex:
          q.correctChoiceIndex !== null && q.correctChoiceIndex >= nextChoiceCount
            ? nextChoiceCount - 1
            : q.correctChoiceIndex,
      })),
    );
  };

  const setQuestionChoice = (questionNumber: number, choiceIndex: number) => {
    setAnswerKey((prev) =>
      prev.map((q) =>
        q.questionNumber === questionNumber ? { ...q, correctChoiceIndex: choiceIndex } : q,
      ),
    );
  };

  const setQuestionSkill = (questionNumber: number, skillTag: string) => {
    setAnswerKey((prev) =>
      prev.map((q) => (q.questionNumber === questionNumber ? { ...q, skillTag } : q)),
    );
  };

  const randomizeKey = () => {
    setAnswerKey((prev) =>
      prev.map((q, idx) => ({
        ...q,
        correctChoiceIndex: (idx * 7 + 3 + Math.floor(Math.random() * choiceCount)) % choiceCount,
      })),
    );
  };

  const previewRows = useMemo(
    () => answerKey.slice(0, Math.min(answerKey.length, 10)),
    [answerKey],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFinalExamBlocked) return;
    await onCreateAssessment({
      title: title.trim() || "اختبار تشخيصي",
      subject: subject.trim() || undefined,
      grade: grade.trim() || undefined,
      assessmentType,
      sheetLayout,
      questionCount,
      choiceCount,
      formCode,
      passThresholdPercent,
      answerKey: answerKey.map((q) => ({
        ...q,
        skillTag: q.skillTag?.trim() || undefined,
      })),
    });
  };

  return (
    <div className="space-y-6" data-testid="omr-sheet-builder-tab">
      {/* Existing assessments switcher + PDF print bar */}
      <section className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-black text-[#063330]">
              الاختبارات التكوينية والتشخيصية المحفوظة
            </h2>
            <p className="mt-0.5 text-xs text-[#2D4541]">
              {assessments.length > 0
                ? formatOmrText(
                    `اختر اختبارًا جاهزًا لطباعة ورقة التظليل (PDF) أو بدء المسح المحلي بالكاميرا.`,
                    numeralMode,
                  )
                : "أنشئ أول اختبار تشخيصي أو تكويني من النموذج أدناه لتوليد ورقة التظليل العربية RTL."}
            </p>
          </div>

          {activeAssessment && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={studentCodeForPdf}
                onChange={(e) => setStudentCodeForPdf(e.target.value)}
                placeholder="رمز طالب اختياري (مثال: 1042)"
                aria-label="رمز الطالب المطبوع مسبقًا على الورقة"
                className="min-h-10 w-44 rounded-xl border border-[#B7CEB8] bg-[#F9FBF8] px-3 text-xs text-[#0C1F1D] focus:border-[#0B4F4A] focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20"
              />
              <input
                type="text"
                value={studentNameForPdf}
                onChange={(e) => setStudentNameForPdf(e.target.value)}
                placeholder="اسم الطالب (اختياري)"
                aria-label="اسم الطالب المطبوع مسبقًا على الورقة"
                className="min-h-10 w-44 rounded-xl border border-[#B7CEB8] bg-[#F9FBF8] px-3 text-xs text-[#0C1F1D] focus:border-[#0B4F4A] focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20"
              />
              <button
                type="button"
                data-testid="omr-download-pdf-btn"
                disabled={isDownloadingPdf}
                onClick={() =>
                  void onDownloadSheetPdf({
                    assessmentId: activeAssessment.id,
                    studentCode: studentCodeForPdf.trim() || undefined,
                    studentName: studentNameForPdf.trim() || undefined,
                  })
                }
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0B4F4A] px-4 text-xs font-bold text-white shadow-sm transition hover:bg-[#063330] disabled:opacity-60"
              >
                {isDownloadingPdf ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                <span>تنزيل ورقة التظليل PDF</span>
              </button>
            </div>
          )}
        </div>

        {assessments.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {assessments.map((item) => {
              const selected = activeAssessment?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectAssessment(item.id)}
                  className={`flex min-w-0 flex-col items-start rounded-2xl border p-3.5 text-right transition ${
                    selected
                      ? "border-[#0B4F4A] bg-[#F2F8F5] ring-2 ring-[#0B4F4A]/20"
                      : "border-slate-200 bg-[#FCFDFC] hover:border-[#B7CEB8]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="truncate text-sm font-black text-[#063330]">
                      {formatOmrText(item.title, numeralMode)}
                    </span>
                    {selected && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0B4F4A]" aria-hidden="true" />
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-[#2D4541]">
                    <span className="rounded-lg bg-white px-2 py-0.5 border border-[#D8E5D9]">
                      {formatOmrCount(item.questionCount, "question", numeralMode)}
                    </span>
                    <span className="rounded-lg bg-white px-2 py-0.5 border border-[#D8E5D9]">
                      نموذج {item.formCode}
                    </span>
                    <span className="rounded-lg bg-white px-2 py-0.5 border border-[#D8E5D9]">
                      {OMR_SHEET_LAYOUT_SPECS[item.sheetLayout].pageSize}
                    </span>
                    {(item.submissionCount ?? 0) > 0 && (
                      <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-emerald-900 border border-emerald-200">
                        {formatOmrCount(item.submissionCount ?? 0, "sheet", numeralMode)}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Builder form + Live RTL sheet preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5 lg:col-span-7"
        >
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B4F4A]/10 text-[#0B4F4A]">
              <Grid2x2Check className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-[#063330]">
                إنشاء اختبار وورقة تظليل عربية (RTL)
              </h2>
              <p className="text-xs text-[#2D4541]">
                {formatOmrText("تُطبع بعلامات الزوايا الأربع ورمز QR والترويسة النظامية لدليل 2025م.", numeralMode)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="omr-title" className="mb-1 block text-xs font-bold text-[#063330]">
                عنوان الاختبار
              </label>
              <input
                id="omr-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-[#B7CEB8] px-3.5 text-sm text-[#0C1F1D] focus:border-[#0B4F4A] focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20"
                placeholder="مثال: اختبار تشخيصي قبلي — الوحدة الأولى"
              />
            </div>

            <div>
              <label htmlFor="omr-subject" className="mb-1 block text-xs font-bold text-[#063330]">
                المادة الدراسية
              </label>
              <input
                id="omr-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-[#B7CEB8] px-3.5 text-sm text-[#0C1F1D] focus:border-[#0B4F4A] focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20"
                placeholder="الرياضيات / العلوم / لغتي"
              />
            </div>

            <div>
              <label htmlFor="omr-grade" className="mb-1 block text-xs font-bold text-[#063330]">
                الصف الدراسي
              </label>
              <input
                id="omr-grade"
                type="text"
                value={grade}
                onChange={(e) => setGrade(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-[#B7CEB8] px-3.5 text-sm text-[#0C1F1D] focus:border-[#0B4F4A] focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20"
                placeholder="الصف السادس الابتدائي"
              />
            </div>

            {/* Assessment purpose with 2025 Exam Guide hard-lock */}
            <div className="sm:col-span-2">
              <label htmlFor="omr-purpose" className="mb-1 block text-xs font-bold text-[#063330]">
                نوع الاختبار (بوابة امتثال دليل الاختبارات 2025م)
              </label>
              <select
                id="omr-purpose"
                data-testid="omr-purpose-select"
                value={assessmentType}
                onChange={(e) => setAssessmentType(e.target.value as OmrAssessmentTypeInput)}
                className="min-h-11 w-full rounded-xl border border-[#B7CEB8] bg-white px-3.5 text-sm font-bold text-[#0C1F1D] focus:border-[#0B4F4A] focus:outline-none focus:ring-2 focus:ring-[#0B4F4A]/20"
              >
                {OMR_ASSESSMENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.labelAr}
                  </option>
                ))}
              </select>

              {isFinalExamBlocked && (
                <div
                  role="alert"
                  data-testid="omr-final-exam-lock-alert"
                  className="mt-3 flex items-start gap-2.5 rounded-xl border-2 border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-950"
                >
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-black text-rose-900">
                      مقفل نظامًا — لا يُسمح بتصحيح الاختبارات النهائية بالكاميرا
                    </p>
                    <p className="leading-relaxed">
                      {formatOmrText(OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR, numeralMode)}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="omr-layout" className="mb-1 block text-xs font-bold text-[#063330]">
                قالب ورقة التظليل
              </label>
              <select
                id="omr-layout"
                value={sheetLayout}
                onChange={(e) => handleLayoutChange(e.target.value as OmrSheetLayout)}
                className="min-h-11 w-full rounded-xl border border-[#B7CEB8] bg-white px-3 text-xs font-bold text-[#0C1F1D]"
              >
                {OMR_SHEET_LAYOUTS.map((code) => (
                  <option key={code} value={code}>
                    {formatOmrText(OMR_SHEET_LAYOUT_SPECS[code].labelAr, numeralMode)}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="omr-qcount" className="mb-1 block text-xs font-bold text-[#063330]">
                  الأسئلة
                </label>
                <input
                  id="omr-qcount"
                  type="number"
                  min={OMR_MIN_QUESTIONS}
                  max={layoutSpec.maxQuestions}
                  value={questionCount}
                  onChange={(e) => handleQuestionCountChange(Number(e.target.value))}
                  className="min-h-11 w-full rounded-xl border border-[#B7CEB8] px-2.5 text-center text-sm font-bold text-[#0C1F1D]"
                />
              </div>
              <div>
                <label htmlFor="omr-choices" className="mb-1 block text-xs font-bold text-[#063330]">
                  البدائل
                </label>
                <select
                  id="omr-choices"
                  value={choiceCount}
                  onChange={(e) => handleChoiceCountChange(Number(e.target.value) as OmrChoiceCount)}
                  className="min-h-11 w-full rounded-xl border border-[#B7CEB8] bg-white px-2 text-center text-xs font-bold text-[#0C1F1D]"
                >
                  <option value={4}>4 (أ–د)</option>
                  <option value={5}>5 (أ–هـ)</option>
                </select>
              </div>
              <div>
                <label htmlFor="omr-form" className="mb-1 block text-xs font-bold text-[#063330]">
                  النموذج
                </label>
                <select
                  id="omr-form"
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value as OmrFormCode)}
                  className="min-h-11 w-full rounded-xl border border-[#B7CEB8] bg-white px-2 text-center text-sm font-bold text-[#0C1F1D]"
                >
                  {OMR_FORM_CODES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Answer key editor (RTL bubbles) */}
          <div className="rounded-2xl border border-[#D8E5D9] bg-[#F8FAF7] p-3.5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-black text-[#063330]">
                  مفتاح الإجابة العربي ({formatOmrCount(questionCount, "question", numeralMode)})
                </h3>
                <p className="text-[11px] text-[#2D4541]">
                  الترتيب من اليمين إلى اليسار ({choiceLabels.join(" ← ")}) مع وسم المهارة الاختياري لـ ACAD-06.
                </p>
              </div>
              <button
                type="button"
                onClick={randomizeKey}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#B7CEB8] bg-white px-3 text-xs font-bold text-[#0B4F4A] hover:bg-[#F2F8F5]"
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                توزيع تجريبي
              </button>
            </div>

            <div className="max-h-72 space-y-2 overflow-y-auto pe-1">
              {answerKey.map((q) => (
                <div
                  key={q.questionNumber}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2"
                >
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#063330] text-xs font-black text-white">
                      {formatOmrNumber(q.questionNumber, numeralMode)}
                    </span>
                    <div className="flex items-center gap-1.5" role="group" aria-label={`إجابة السؤال ${q.questionNumber}`}>
                      {choiceLabels.map((label, idx) => {
                        const active = q.correctChoiceIndex === idx;
                        return (
                          <button
                            key={label}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setQuestionChoice(q.questionNumber, idx)}
                            className={`h-8 w-8 rounded-full border text-xs font-black transition ${
                              active
                                ? "border-[#0B4F4A] bg-[#0B4F4A] text-white shadow-sm"
                                : "border-slate-300 bg-slate-50 text-slate-700 hover:border-[#0B4F4A]"
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={q.skillTag ?? ""}
                    onChange={(e) => setQuestionSkill(q.questionNumber, e.target.value)}
                    placeholder="المهارة / المؤشر (اختياري)"
                    aria-label={`المهارة المرتبطة بالسؤال ${q.questionNumber}`}
                    className="min-h-8 min-w-[140px] flex-1 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs text-[#0C1F1D] sm:max-w-[200px]"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2 text-xs text-[#2D4541]">
              <label htmlFor="omr-pass-pct" className="font-bold">
                حد الإتقان:
              </label>
              <input
                id="omr-pass-pct"
                type="number"
                min={10}
                max={100}
                value={passThresholdPercent}
                onChange={(e) =>
                  setPassThresholdPercent(Math.max(10, Math.min(100, Number(e.target.value) || 60)))
                }
                className="min-h-9 w-16 rounded-lg border border-[#B7CEB8] px-2 text-center text-xs font-bold"
              />
              <span>%</span>
            </div>

            <button
              type="submit"
              data-testid="omr-create-assessment-btn"
              disabled={isFinalExamBlocked || isCreating || !isAuthenticated}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-l from-[#063330] to-[#0B4F4A] px-5 text-sm font-black text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isCreating ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
              <span>حفظ الاختبار وتجهيز ورقة التظليل</span>
            </button>
          </div>
          {!isAuthenticated && (
            <p className="text-xs font-bold text-amber-800">
              سجّل الدخول لحفظ الاختبارات وتوليد أوراق PDF السحابية (المسح المحلي متاح للمعاينة).
            </p>
          )}
        </form>

        {/* Live RTL Printable Sheet Preview */}
        <section
          aria-label="معاينة ورقة التظليل العربية RTL"
          className="flex flex-col justify-between rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5 lg:col-span-5"
        >
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#0B4F4A]" aria-hidden="true" />
                <h3 className="text-sm font-black text-[#063330]">معاينة ورقة التظليل (RTL)</h3>
              </div>
              <span className="rounded-full border border-[#D4AF37]/40 bg-[#FDF8E7] px-2.5 py-0.5 text-[11px] font-bold text-[#735208]">
                {layoutSpec.pageSize} · نموذج {formCode}
              </span>
            </div>

            {/* Simulated paper sheet with 4 asymmetric fiducial markers */}
            <div className="relative rounded-xl border-2 border-slate-300 bg-[#FFFEFA] p-4 shadow-inner">
              {/* 4 Corner Fiducials */}
              <span className="absolute right-2.5 top-2.5 h-3.5 w-3.5 rounded-[2px] bg-slate-900" aria-hidden="true" />
              <span className="absolute left-2.5 top-2.5 h-3.5 w-3.5 rounded-[2px] bg-slate-900" aria-hidden="true" />
              <span className="absolute bottom-2.5 right-2.5 h-3.5 w-3.5 rounded-[2px] bg-slate-900" aria-hidden="true" />
              <span className="absolute bottom-2.5 left-2.5 h-3.5 w-3.5 rounded-[2px] bg-slate-900" aria-hidden="true" />

              <div className="mx-4 mt-1 flex items-start justify-between gap-2 border-b border-slate-200 pb-2.5">
                <div className="min-w-0">
                  <p className="truncate text-xs font-black text-slate-900">
                    {formatOmrText(title || "اختبار تشخيصي", numeralMode)}
                  </p>
                  <p className="text-[10px] text-slate-600">
                    {subject || "المادة"} · {grade || "الصف"} · {formatOmrCount(questionCount, "question", numeralMode)}
                  </p>
                </div>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-800">
                  <QrCode className="h-7 w-7" aria-hidden="true" />
                </div>
              </div>

              <div
                data-testid="omr-sheet-non-summative-preview"
                className="mx-4 mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10px] font-bold leading-relaxed text-amber-950"
              >
                <AlertTriangle className="mb-0.5 ms-1 inline h-3 w-3 text-amber-700" aria-hidden="true" />
                {formatOmrText(OMR_SHEET_NON_SUMMATIVE_HEADER_AR, numeralMode)}
              </div>

              <div className="mx-4 my-3 space-y-1.5">
                {previewRows.map((q) => (
                  <div
                    key={q.questionNumber}
                    className="flex items-center justify-between rounded-md bg-slate-50/80 px-2.5 py-1 text-[11px]"
                  >
                    <span className="w-6 font-black text-slate-800">
                      {formatOmrNumber(q.questionNumber, numeralMode)}.
                    </span>
                    <div className="flex items-center gap-2">
                      {choiceLabels.map((lbl, idx) => {
                        const isKey = q.correctChoiceIndex === idx;
                        return (
                          <span
                            key={lbl}
                            className={`inline-flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-bold ${
                              isKey
                                ? "border-[#0B4F4A] bg-[#0B4F4A]/15 text-[#063330]"
                                : "border-slate-300 text-slate-500"
                            }`}
                          >
                            {lbl}
                          </span>
                        );
                      })}
                    </div>
                    <span className="text-[10px] font-bold text-[#0B4F4A]">
                      {getArabicChoiceLetter(q.correctChoiceIndex, choiceCount)}
                    </span>
                  </div>
                ))}
                {answerKey.length > 10 && (
                  <p className="pt-1 text-center text-[11px] font-bold text-slate-500">
                    + {formatOmrCount(answerKey.length - 10, "question", numeralMode)} إضافية في ملف PDF المطبوع
                  </p>
                )}
              </div>
            </div>
          </div>

          <p className="mt-3 text-[11px] leading-relaxed text-[#2D4541]">
            تُرتّب الفقاعات من اليمين إلى اليسار (أ ← ب ← ج ← د) مع مسار توقيت جانبي يعالج ميلان الورقة وظل الإضاءة محليًا.
          </p>
        </section>
      </div>
    </div>
  );
}

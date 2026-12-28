import { useState } from "react";
import { Link } from "wouter";
import type { NumeralMode } from "@shared/arabic-plural";
import type { OmrDiagnosticPhase } from "@shared/omr-contracts";
import {
  Activity,
  AlertTriangle,
  ArrowUpLeft,
  BarChart3,
  BookMarked,
  CheckCircle2,
  Link2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import {
  difficultyBandBadgeClass,
  discriminationBandBadgeClass,
  formatOmrCount,
  formatOmrDecimal,
  formatOmrNumber,
  formatOmrPercent,
  formatOmrText,
  kr20BadgeClass,
} from "./omr-formatters";
import type { OmrAssessmentSummary, OmrItemAnalysisReport } from "./omr-ui-types";

interface ItemAnalysisTabProps {
  numeralMode: NumeralMode;
  activeAssessment: OmrAssessmentSummary | null;
  report: OmrItemAnalysisReport | null;
  isLoading: boolean;
  onRefresh: () => void;
  onLinkDiagnosticPair: (params: {
    assessmentId: number;
    phase: OmrDiagnosticPhase;
    diagnosticPairId?: number | null;
    createNewPairTitle?: string;
  }) => Promise<void>;
  isLinkingDiag: boolean;
}

export function ItemAnalysisTab({
  numeralMode,
  activeAssessment,
  report,
  isLoading,
  onRefresh,
  onLinkDiagnosticPair,
  isLinkingDiag,
}: ItemAnalysisTabProps) {
  const [diagPhase, setDiagPhase] = useState<OmrDiagnosticPhase>(
    activeAssessment?.diagnosticPhase ?? "pre",
  );
  const [diagPairIdInput, setDiagPairIdInput] = useState<string>(
    activeAssessment?.diagnosticPairId ? String(activeAssessment.diagnosticPairId) : "",
  );
  const [newPairTitle, setNewPairTitle] = useState<string>(
    activeAssessment ? `زوج تشخيصي — ${activeAssessment.title}` : "",
  );

  if (!activeAssessment) {
    return (
      <section className="rounded-2xl border border-[#B7CEB8] bg-white p-8 text-center">
        <p className="text-sm font-bold text-[#063330]">
          اختر اختبارًا أولًا لعرض تحليل الفقرات السيكومتري (KS-10) وربطه بأزواج التشخيص.
        </p>
      </section>
    );
  }

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedId = diagPairIdInput.trim() ? Number(diagPairIdInput.trim()) : undefined;
    await onLinkDiagnosticPair({
      assessmentId: activeAssessment.id,
      phase: diagPhase,
      diagnosticPairId: Number.isInteger(parsedId) && (parsedId ?? 0) > 0 ? parsedId : undefined,
      createNewPairTitle:
        !parsedId && newPairTitle.trim().length >= 2 ? newPairTitle.trim() : undefined,
    });
  };

  return (
    <div className="space-y-6" data-testid="omr-item-analysis-tab">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B4F4A]/10 text-[#0B4F4A]">
            <BarChart3 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-black text-[#063330]">
              تحليل الفقرات السيكومتري (KS-10) — معامل الصعوبة P والتمييز D وثبات KR-20
            </h2>
            <p className="text-xs text-[#2D4541]">
              {formatOmrText(
                "يحسب النظام معامل الصعوبة، معامل التمييز (أعلى وأدنى 27%)، توزيع المشتتات، وثبات كودر-ريتشاردسون KR-20 تلقائيًا.",
                numeralMode,
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#B7CEB8] bg-[#F7FAF7] px-3.5 text-xs font-bold text-[#063330] hover:bg-[#EDF5EE]"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>تحديث التحليل</span>
        </button>
      </div>

      {/* KPI Strip */}
      {isLoading && !report ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#B7CEB8] bg-white p-10 text-sm font-bold text-[#0B4F4A]">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          <span>جارٍ احتساب مؤشرات الصعوبة والتمييز وثبات KR-20...</span>
        </div>
      ) : !report || report.totalSubmissions === 0 ? (
        <section className="rounded-2xl border border-[#B7CEB8] bg-white p-8 text-center">
          <p className="text-sm font-bold text-[#063330]">
            لا توجد أوراق مصححة كافية لتحليل الفقرات بعد. امسح أوراق الطلاب من تبويب «الماسح المحلي» لتظهر المؤشرات تلقائيًا.
          </p>
        </section>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm">
              <p className="text-xs font-bold text-[#2D4541]">الأوراق المحلّلة</p>
              <p className="mt-1 text-xl font-black text-[#063330]">
                {formatOmrCount(report.totalSubmissions, "sheet", numeralMode)}
              </p>
              <p className="mt-1 text-[11px] text-[#2D4541]">
                مجموعة عليا/دنيا: {formatOmrNumber(report.upperGroupSize, numeralMode)} /{" "}
                {formatOmrNumber(report.lowerGroupSize, numeralMode)}
              </p>
            </div>

            <div className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm">
              <p className="text-xs font-bold text-[#2D4541]">متوسط الأداء ونسبة الإتقان</p>
              <p className="mt-1 text-xl font-black text-[#0B4F4A]">
                {formatOmrPercent(report.meanPercentage, numeralMode)}
              </p>
              <p className="mt-1 text-[11px] text-[#2D4541]">
                نسبة المجتازين (≥ {formatOmrPercent(report.passThresholdPercent, numeralMode)}):{" "}
                <strong className="text-[#063330]">
                  {formatOmrPercent(report.passRatePercent, numeralMode)}
                </strong>
              </p>
            </div>

            <div className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm">
              <p className="text-xs font-bold text-[#2D4541]">الانحراف المعياري والدرجة</p>
              <p className="mt-1 text-xl font-black text-[#063330]">
                {formatOmrDecimal(report.meanScore, numeralMode, 1)} /{" "}
                {formatOmrDecimal(report.maxPossibleScore, numeralMode, 1)}
              </p>
              <p className="mt-1 text-[11px] text-[#2D4541]">
                الانحراف المعياري (SD): {formatOmrDecimal(report.stdDevScore, numeralMode, 2)}
              </p>
            </div>

            <div className="rounded-2xl border border-[#D4AF37]/40 bg-[#FFFDF7] p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#735208]">معامل الثبات (KR-20)</p>
                <Activity className="h-4 w-4 text-[#735208]" aria-hidden="true" />
              </div>
              <p className="mt-1 text-xl font-black text-[#063330]" data-testid="omr-kr20-value">
                {report.kr20Reliability !== null
                  ? formatOmrDecimal(report.kr20Reliability, numeralMode, 2)
                  : "—"}
              </p>
              <span
                className={`mt-1 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${kr20BadgeClass(report.kr20Reliability)}`}
              >
                {formatOmrText(report.kr20InterpretationAr, numeralMode)}
              </span>
            </div>
          </div>

          {/* Responsive Semantic Item Analysis Table (Modern Web Guidance: responsive-table) */}
          <section className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm sm:p-5">
            <h3 id="omr-item-analysis-caption" className="mb-3 text-sm font-black text-[#063330]">
              جدول مؤشرات الفقرات التفصيلي ({formatOmrCount(report.items.length, "question", numeralMode)})
            </h3>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby="omr-item-analysis-caption"
              className="max-w-full overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B4F4A]"
            >
              <table className="w-full min-w-[680px] border-collapse text-right text-xs">
                <caption className="sr-only">
                  تحليل الصعوبة والتمييز وتوزيع المشتتات لكل سؤال
                </caption>
                <thead className="sticky top-0 z-10 bg-[#063330] text-white">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-bold">السؤال</th>
                    <th scope="col" className="px-3 py-2.5 font-bold">المفتاح</th>
                    <th scope="col" className="px-3 py-2.5 font-bold">الصعوبة (P)</th>
                    <th scope="col" className="px-3 py-2.5 font-bold">التمييز (D)</th>
                    <th scope="col" className="px-3 py-2.5 font-bold">توزيع المشتتات</th>
                    <th scope="col" className="px-3 py-2.5 font-bold">التوصية التربوية</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {report.items.map((item) => (
                    <tr
                      key={item.questionNumber}
                      className={item.flaggedForReview ? "bg-rose-50/40" : "hover:bg-[#F7FAF7]"}
                    >
                      <th scope="row" className="whitespace-nowrap px-3 py-2.5 font-black text-[#063330]">
                        س{formatOmrNumber(item.questionNumber, numeralMode)}
                        {item.skillTag && (
                          <span className="mt-0.5 block text-[10px] font-normal text-[#2D4541]">
                            {item.skillTag}
                          </span>
                        )}
                      </th>
                      <td className="px-3 py-2.5 font-black text-[#0B4F4A]">
                        {item.cancelled ? "ملغى" : item.correctChoiceLabel ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className="font-black text-[#0C1F1D]">
                          {formatOmrDecimal(item.difficultyIndexP, numeralMode, 2)}
                        </span>
                        <span
                          className={`ms-1.5 inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${difficultyBandBadgeClass(item.difficultyBand)}`}
                        >
                          {item.difficultyLabelAr}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span className="font-black text-[#0C1F1D]">
                          {formatOmrDecimal(item.discriminationIndexD, numeralMode, 2)}
                        </span>
                        <span
                          className={`ms-1.5 inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${discriminationBandBadgeClass(item.discriminationBand)}`}
                        >
                          {item.discriminationLabelAr}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {item.distractorDistribution.map((dist) => (
                            <span
                              key={dist.choiceIndex}
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                                dist.isCorrect
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-950"
                                  : dist.isPlausibleDistractor
                                    ? "border-amber-200 bg-amber-50 text-amber-950"
                                    : "border-slate-200 bg-slate-50 text-slate-600"
                              }`}
                            >
                              {dist.choiceLabel}: {formatOmrPercent(dist.percentage, numeralMode)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="max-w-xs px-3 py-2.5 leading-relaxed text-[#2D4541]">
                        {item.flaggedForReview && (
                          <AlertTriangle
                            className="mb-0.5 ms-1 inline h-3.5 w-3.5 text-rose-700"
                            aria-hidden="true"
                          />
                        )}
                        {formatOmrText(item.recommendationAr, numeralMode)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Weakest skills + Recommendations */}
          {(report.weakestSkills.length > 0 || report.summaryRecommendationsAr.length > 0) && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {report.weakestSkills.length > 0 && (
                <section className="rounded-2xl border border-amber-200 bg-[#FFFDF7] p-4 shadow-sm">
                  <h3 className="mb-2.5 flex items-center gap-2 text-sm font-black text-amber-950">
                    <BookMarked className="h-4 w-4 text-amber-700" aria-hidden="true" />
                    المهارات الأقل إتقانًا (تغذية مباشرة لـ ACAD-06)
                  </h3>
                  <ul className="space-y-2 text-xs">
                    {report.weakestSkills.map((skill) => (
                      <li
                        key={skill.skillTag}
                        className="flex items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-white px-3 py-2"
                      >
                        <span className="font-bold text-[#063330]">{skill.skillTag}</span>
                        <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-black text-rose-900">
                          إتقان {formatOmrPercent(skill.masteryPercent, numeralMode)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {report.summaryRecommendationsAr.length > 0 && (
                <section className="rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm">
                  <h3 className="mb-2.5 flex items-center gap-2 text-sm font-black text-[#063330]">
                    <CheckCircle2 className="h-4 w-4 text-[#0B4F4A]" aria-hidden="true" />
                    توصيات تربوية فورية للمعلم
                  </h3>
                  <ul className="space-y-2 text-xs leading-relaxed text-[#2D4541]">
                    {report.summaryRecommendationsAr.map((rec, idx) => (
                      <li key={idx} className="rounded-xl bg-[#F7FAF7] px-3 py-2">
                        {formatOmrText(rec, numeralMode)}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </>
      )}

      {/* DIAG-PAIR Diagnostic Linkage Card */}
      <section
        data-testid="omr-diag-pair-link-card"
        className="rounded-2xl border border-[#0B4F4A]/25 bg-gradient-to-l from-[#F3F9F6] to-white p-4 shadow-sm sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B4F4A] text-white">
              <Link2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-sm font-black text-[#063330]">
                ربط النتائج بوحدة أزواج التشخيص (DIAG-PAIR) والخطط العلاجية (ACAD-06)
              </h3>
              <p className="mt-0.5 text-xs text-[#2D4541]">
                {activeAssessment.diagnosticPairId
                  ? formatOmrText(
                      `مرتبط حاليًا بزوج التشخيص رقم #${activeAssessment.diagnosticPairId} (${
                        activeAssessment.diagnosticPhase === "post" ? "قياس بعدي" : "قياس قبلي"
                      }).`,
                      numeralMode,
                    )
                  : "احفظ نتائج هذا المسح كقياس قبلي أو بعدي لاحتساب الأثر والفاقد التعليمي بدون تحويل الغائبين إلى أصفار."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/modules/diagnostics"
              data-testid="omr-open-diagnostics-link"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#0B4F4A]/30 bg-white px-3 text-xs font-bold text-[#063330] hover:bg-[#EAF4EE]"
            >
              <span>فتح وحدة DIAG-PAIR</span>
              <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/treatment-plans"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#D4AF37]/40 bg-[#FDF8E7] px-3 text-xs font-bold text-[#735208] hover:bg-[#F8ECC4]"
            >
              <span>الخطط العلاجية ACAD-06</span>
              <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <form onSubmit={handleLinkSubmit} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label htmlFor="omr-diag-phase" className="mb-1 block text-xs font-bold text-[#063330]">
              مرحلة القياس
            </label>
            <select
              id="omr-diag-phase"
              value={diagPhase}
              onChange={(e) => setDiagPhase(e.target.value as OmrDiagnosticPhase)}
              className="min-h-10 w-full rounded-xl border border-[#B7CEB8] bg-white px-3 text-xs font-bold text-[#0C1F1D]"
            >
              <option value="pre">قياس قبلي (Pre)</option>
              <option value="post">قياس بعدي (Post)</option>
            </select>
          </div>

          <div>
            <label htmlFor="omr-diag-pair-id" className="mb-1 block text-xs font-bold text-[#063330]">
              رقم زوج قائم (اختياري)
            </label>
            <input
              id="omr-diag-pair-id"
              type="number"
              min={1}
              value={diagPairIdInput}
              onChange={(e) => setDiagPairIdInput(e.target.value)}
              placeholder="اتركه فارغًا لإنشاء جديد"
              className="min-h-10 w-full rounded-xl border border-[#B7CEB8] bg-white px-3 text-xs text-[#0C1F1D]"
            />
          </div>

          <div>
            <label htmlFor="omr-diag-title" className="mb-1 block text-xs font-bold text-[#063330]">
              عنوان الزوج التشخيصي الجديد
            </label>
            <input
              id="omr-diag-title"
              type="text"
              value={newPairTitle}
              onChange={(e) => setNewPairTitle(e.target.value)}
              placeholder="مثال: الفاقد التعليمي للوحدة 1"
              className="min-h-10 w-full rounded-xl border border-[#B7CEB8] bg-white px-3 text-xs text-[#0C1F1D]"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              data-testid="omr-link-diag-pair-btn"
              disabled={isLinkingDiag}
              className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#0B4F4A] px-4 text-xs font-black text-white shadow-sm hover:bg-[#063330] disabled:opacity-50"
            >
              {isLinkingDiag ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Link2 className="h-4 w-4" aria-hidden="true" />
              )}
              <span>ربط ومزامنة DIAG-PAIR</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

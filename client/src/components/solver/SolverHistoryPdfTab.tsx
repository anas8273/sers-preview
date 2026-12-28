/**
 * Tab 5 — سجل التشغيلات ومقارنة العدالة وتصدير PDF (`A4 RTL`)
 * - Compare past solver runs' Fairness Scores (/100), Floor Switches, Preserve Ratio, and Activity Modes
 * - Side-by-side 2-run comparator
 * - One-click A4 RTL Schedule + Justice Certificate PDF export (`headerMode: "commercial"`)
 */
import { useMemo, useState } from "react";
import {
  Award,
  CheckCircle2,
  Download,
  FileText,
  GitBranch,
  History,
  Scale,
  Send,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SOLVER_RUN_KIND_LABELS_AR,
  formatPercentAr,
  formatSolverCount,
  formatSolverNumber,
  formatSolverText,
  getActivityModeShortLabelAr,
  getSolverFairnessTierStyle,
} from "./solver-formatters";
import type { SolverRunSummaryView } from "./solver-ui-types";

export interface SolverHistoryPdfTabProps {
  runs: SolverRunSummaryView[];
  selectedRunId: number | null;
  numeralMode: NumeralMode;
  exportingRunId?: number | null;
  publishingRunId?: number | null;
  onSelectRunForKempe: (runId: number) => void;
  onPublishRun: (runId: number) => void | Promise<void>;
  onExportRunPdf: (input: {
    runId: number;
    viewMode: "master" | "class" | "teacher";
  }) => void | Promise<void>;
}

export function SolverHistoryPdfTab({
  runs,
  selectedRunId,
  numeralMode,
  exportingRunId = null,
  publishingRunId = null,
  onSelectRunForKempe,
  onPublishRun,
  onExportRunPdf,
}: SolverHistoryPdfTabProps) {
  const [compareAId, setCompareAId] = useState<number | null>(null);
  const [compareBId, setCompareBId] = useState<number | null>(null);
  const [pdfViewMode, setPdfViewMode] = useState<"master" | "class" | "teacher">("master");

  const resolvedCompareA = runs.find((r) => r.id === compareAId) ?? runs[0] ?? null;
  const resolvedCompareB =
    runs.find((r) => r.id === compareBId) ?? (runs.length > 1 ? runs[1] : runs[0]) ?? null;

  const summary = useMemo(() => {
    if (runs.length === 0) return null;
    const bestFairness = Math.max(...runs.map((r) => r.fairnessScore100));
    const minFloors = Math.min(...runs.map((r) => r.floorSwitchesCount));
    const published = runs.find((r) => r.publishedTimetableId != null) ?? null;
    return { bestFairness, minFloors, published };
  }, [runs]);

  return (
    <div className="space-y-6" data-testid="solver-history-tab">
      {/* Top KPI Ribbon */}
      {summary && (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-[11px] font-bold text-slate-600">إجمالي التشغيلات المحفوظة</p>
            <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums">
              {formatSolverNumber(runs.length, numeralMode)}
            </p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-xs">
            <p className="text-[11px] font-bold text-slate-600">أعلى شهادة عدالة</p>
            <p className="mt-1 text-2xl font-black text-[#0D5C46] tabular-nums">
              {formatSolverNumber(summary.bestFairness, numeralMode)}/{formatSolverNumber(100, numeralMode)}
            </p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 shadow-xs">
            <p className="text-[11px] font-bold text-slate-600">أقل انتقالات أدوار</p>
            <p className="mt-1 text-2xl font-black text-amber-950 tabular-nums">
              {formatSolverNumber(summary.minFloors, numeralMode)}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-[11px] font-bold text-slate-600">الجدول المنشور حاليًا</p>
            <p className="mt-1 truncate text-sm font-black text-[#0D5C46]">
              {summary.published
                ? `#${formatSolverNumber(summary.published.id, numeralMode)} — ${formatSolverText(summary.published.titleAr, numeralMode)}`
                : "لم يُنشر بعد"}
            </p>
          </div>
        </section>
      )}

      {/* Side-by-Side Run Comparison Card */}
      {runs.length >= 2 && resolvedCompareA && resolvedCompareB && (
        <section
          data-testid="solver-runs-comparator"
          className="rounded-2xl border border-[#C8A24B]/40 bg-white p-5 shadow-xs space-y-4"
        >
          <div className="flex items-center gap-2">
            <Scale className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-sm font-black text-slate-950">مقارنة سريعة بين تشغيلتين</h2>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {[
              {
                label: "التشغيلة الأولى (أ)",
                run: resolvedCompareA,
                onChange: setCompareAId,
              },
              {
                label: "التشغيلة الثانية (ب)",
                run: resolvedCompareB,
                onChange: setCompareBId,
              },
            ].map((side, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
              >
                <label className="block space-y-1">
                  <span className="text-[11px] font-black text-slate-700">{side.label}</span>
                  <select
                    aria-label={side.label}
                    value={side.run.id}
                    onChange={(e) => side.onChange(Number(e.target.value))}
                    className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                  >
                    {runs.map((r) => (
                      <option key={r.id} value={r.id}>
                        #{formatSolverNumber(r.id, numeralMode)} — {formatSolverText(r.titleAr, numeralMode)}
                      </option>
                    ))}
                  </select>
                </label>

                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-white p-2.5 border border-slate-100">
                    <dt className="text-[10px] text-slate-500">شهادة العدالة</dt>
                    <dd className="font-black text-[#0D5C46] tabular-nums">
                      {formatSolverNumber(side.run.fairnessScore100, numeralMode)}/100
                    </dd>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 border border-slate-100">
                    <dt className="text-[10px] text-slate-500">انتقالات الأدوار</dt>
                    <dd className="font-black text-slate-900 tabular-nums">
                      {formatSolverNumber(side.run.floorSwitchesCount, numeralMode)}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 border border-slate-100">
                    <dt className="text-[10px] text-slate-500">حصة النشاط</dt>
                    <dd className="font-bold text-slate-800">
                      {getActivityModeShortLabelAr(side.run.activityMode)}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-white p-2.5 border border-slate-100">
                    <dt className="text-[10px] text-slate-500">نسبة الثبات (الترميم)</dt>
                    <dd className="font-black text-slate-900 tabular-nums">
                      {side.run.preserveRatioPct != null
                        ? formatPercentAr(side.run.preserveRatioPct, numeralMode)
                        : "توليد جديد"}
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* History & PDF Export Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h3 id="solver-history-caption" className="text-sm font-black text-slate-950">
                سجل تشغيلات المولد وتصدير الجداول A4 RTL PDF
              </h3>
              <p className="text-xs text-slate-600">
                صدّر أي تشغيلة بصيغة A4 RTL فاخرة متضمنة شهادة العدالة والجدول المدرسي الكامل.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800">
            <FileText className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            <span>نطاق التصدير PDF:</span>
            <select
              aria-label="نطاق تصدير PDF"
              data-testid="history-pdf-view-mode-select"
              value={pdfViewMode}
              onChange={(e) => setPdfViewMode(e.target.value as "master" | "class" | "teacher")}
              className="bg-transparent font-black text-[#0D5C46] focus:outline-none"
            >
              <option value="master">الجدول العام + شهادة العدالة</option>
              <option value="class">جداول الشعب التفصيلية</option>
              <option value="teacher">جداول المعلمين</option>
            </select>
          </label>
        </div>

        {runs.length > 0 ? (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="solver-history-caption"
            className="overflow-x-auto rounded-xl border border-slate-200"
            data-testid="solver-history-table"
          >
            <table className="w-full min-w-[740px] border-separate border-spacing-0 text-right text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                    التشغيلة
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                    النوع والنشاط
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                    شهادة العدالة
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                    الأدوار / الثبات
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                    الإجراءات وتصدير PDF
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                  const tier = getSolverFairnessTierStyle(run.fairnessScore100);
                  const isCurrent = run.id === selectedRunId;
                  return (
                    <tr
                      key={run.id}
                      data-testid={`history-run-row-${run.id}`}
                      className={`border-b border-slate-100 ${isCurrent ? "bg-emerald-50/40" : "hover:bg-slate-50/60"}`}
                    >
                      <td className="border-b border-slate-100 px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-black text-slate-500">
                            #{formatSolverNumber(run.id, numeralMode)}
                          </span>
                          <span className="font-black text-slate-950">
                            {formatSolverText(run.titleAr, numeralMode)}
                          </span>
                          {run.publishedTimetableId && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#0D5C46] px-2 py-0.5 text-[10px] font-black text-[#F3DFA2]">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              منشور
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {formatSolverCount(run.classCount, "classroom", numeralMode)} ·{" "}
                          {formatSolverCount(run.slotCount, "slot", numeralMode)} ·{" "}
                          {formatSolverNumber(run.elapsedMs, numeralMode)} ms
                        </p>
                      </td>

                      <td className="border-b border-slate-100 px-3 py-3">
                        <p className="font-bold text-slate-800">{SOLVER_RUN_KIND_LABELS_AR[run.runKind]}</p>
                        <p className="text-[11px] text-slate-600">
                          {getActivityModeShortLabelAr(run.activityMode)}
                        </p>
                      </td>

                      <td className="border-b border-slate-100 px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-black tabular-nums ${tier.badgeClass}`}
                        >
                          <Award className="h-3.5 w-3.5" aria-hidden="true" />
                          {formatSolverNumber(run.fairnessScore100, numeralMode)}/100
                        </span>
                      </td>

                      <td className="border-b border-slate-100 px-3 py-3 whitespace-nowrap">
                        <p className="font-bold text-slate-800">
                          {formatSolverCount(run.floorSwitchesCount, "floorSwitch", numeralMode)}
                        </p>
                        {run.preserveRatioPct != null && (
                          <p className="text-[11px] font-black text-[#0D5C46]">
                            ثبات {formatPercentAr(run.preserveRatioPct, numeralMode)}
                          </p>
                        )}
                      </td>

                      <td className="border-b border-slate-100 px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectRunForKempe(run.id)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-black text-slate-800 transition hover:bg-slate-50"
                          >
                            <GitBranch className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                            Kempe
                          </button>
                          <button
                            type="button"
                            disabled={publishingRunId === run.id || run.hardConflictsCount > 0}
                            onClick={() => onPublishRun(run.id)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#C8A24B]/60 bg-amber-50 px-2.5 text-[11px] font-black text-amber-950 transition hover:bg-amber-100 disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            {publishingRunId === run.id ? "جارٍ النشر..." : "نشر"}
                          </button>
                          <button
                            type="button"
                            disabled={exportingRunId === run.id}
                            data-testid={`export-solver-pdf-btn-${run.id}`}
                            onClick={() => onExportRunPdf({ runId: run.id, viewMode: pdfViewMode })}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-[#0D5C46] px-3 text-[11px] font-black text-white transition hover:bg-[#0A4A38] disabled:opacity-50"
                          >
                            <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                            {exportingRunId === run.id ? "جارٍ التصدير..." : "تصدير PDF"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            لا توجد تشغيلات محفوظة بعد — ابدأ بتوليد جدول جديد من تبويب «المولد الذكي للمسارات الـ ٥».
          </p>
        )}
      </section>
    </div>
  );
}

/**
 * Tab 2 — اللياقة البدنية (بلا تنمر `LOG-10`)
 * - Pre/post class improvement aggregate metrics
 * - Automatic `excluded_medical_exemption` badge so exempted students NEVER receive `0` or skew averages
 * - Prominent `403 FORBIDDEN` Zero Body-Shaming shield: BMI/weight (`bmi_private_health`) is NEVER
 *   displayed in class leaderboards, group rankings, exports, or certificates.
 */
import { useState } from "react";
import {
  Activity,
  Ban,
  CheckCircle2,
  Lock,
  Plus,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PE_FITNESS_METRIC_DEFINITIONS,
  type PeFitnessMetricKey,
} from "@shared/pe-sports-contracts";
import {
  PE_FITNESS_EXCLUSION_LABELS_AR,
  filterLeaderboardSafeFitnessMetrics,
  formatPeCount,
  formatPeDateAr,
  formatPeNumber,
  formatPePercent,
} from "./pe-formatters";
import type {
  PeClassFitnessView,
  PeStudentAliasOption,
} from "./pe-ui-types";

export interface PeFitnessTabProps {
  selectedGradeSection: string;
  selectedMetricKey: Exclude<PeFitnessMetricKey, "bmi_private_health">;
  classFitness: PeClassFitnessView;
  studentAliases: PeStudentAliasOption[];
  numeralMode: NumeralMode;
  bmiForbiddenError: string | null;
  isRecordingMeasurement?: boolean;
  onChangeGradeSection: (gradeSection: string) => void;
  onChangeMetricKey: (metricKey: Exclude<PeFitnessMetricKey, "bmi_private_health">) => void;
  onRecordMeasurement: (input: {
    studentAliasId: number;
    gradeSectionAr: string;
    metricKey: Exclude<PeFitnessMetricKey, "bmi_private_health">;
    preValue: number | null;
    postValue: number | null;
  }) => void | Promise<void>;
}

const LEADERBOARD_SAFE_METRICS = PE_FITNESS_METRIC_DEFINITIONS.filter(
  (m): m is (typeof PE_FITNESS_METRIC_DEFINITIONS)[number] & {
    key: Exclude<PeFitnessMetricKey, "bmi_private_health">;
  } => m.allowClassLeaderboard && m.key !== "bmi_private_health",
);

export function PeFitnessTab({
  selectedGradeSection,
  selectedMetricKey,
  classFitness,
  studentAliases,
  numeralMode,
  bmiForbiddenError,
  isRecordingMeasurement = false,
  onChangeGradeSection,
  onChangeMetricKey,
  onRecordMeasurement,
}: PeFitnessTabProps) {
  const [studentAliasId, setStudentAliasId] = useState<string>("");
  const [preValueText, setPreValueText] = useState<string>("");
  const [postValueText, setPostValueText] = useState<string>("");

  // Defense-in-depth: never render bmi_private_health rows inside class tables/rankings!
  const safeRecords = filterLeaderboardSafeFitnessMetrics(classFitness.records);
  const { summary } = classFitness;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const resolvedStudentId = Number(studentAliasId) || studentAliases[0]?.id;
    if (!resolvedStudentId) return;
    const pre = preValueText.trim() !== "" ? Number(preValueText) : null;
    const post = postValueText.trim() !== "" ? Number(postValueText) : null;
    void onRecordMeasurement({
      studentAliasId: resolvedStudentId,
      gradeSectionAr: selectedGradeSection.trim() || "السادس - أ",
      metricKey: selectedMetricKey,
      preValue: pre !== null && Number.isFinite(pre) ? pre : null,
      postValue: post !== null && Number.isFinite(post) ? post : null,
    });
    setPreValueText("");
    setPostValueText("");
  }

  return (
    <div className="space-y-6" data-testid="pe-fitness-tab">
      {/* Prominent 403 Zero Body-Shaming Shield (LOG-10) */}
      <section
        role="region"
        aria-label="درع حماية اللياقة البدنية ومنع التنمر الجسدي"
        data-testid="pe-bmi-403-shield"
        className="rounded-2xl border-2 border-[#0D5C46]/35 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/12 text-[#F3DFA2]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-300/40 px-2.5 py-0.5 text-[11px] font-black text-rose-100">
                  <Ban className="h-3 w-3" aria-hidden="true" />
                  حظر برمجي 403 FORBIDDEN · LOG-10
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-[#F3DFA2]">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  مبدأ اللياقة بلا تنمر
                </span>
              </div>
              <h2 className="text-base font-black text-white">
                درع منع التنمر الجسدي — حظر عرض الوزن ومؤشر كتلة الجسم (BMI) في أي ترتيب صفي أو تصدير جماعي
              </h2>
              <p className="text-xs leading-6 text-emerald-50/90">
                يُقاس التحسن البدني هنا بالمؤشرات المهارية القبلية/البعدية فقط (السرعة، التحمّل، المرونة، الوثب، الرشاقة)، ويُستبعد الطلبة ذوو الإعفاء الطبي تلقائيًا بشارة{" "}
                <strong className="text-[#F3DFA2]">مستبعد تلقائيًا — إعفاء طبي</strong> حتى لا تُرصد لهم درجة صفر ولا يتأثر متوسط تحسّن الفصل.
              </p>
            </div>
          </div>
        </div>

        {bmiForbiddenError && (
          <div
            role="alert"
            data-testid="pe-bmi-403-error-alert"
            className="mt-3 rounded-xl border border-rose-300/60 bg-rose-950/60 px-3.5 py-2.5 text-xs font-bold text-rose-100"
          >
            {bmiForbiddenError}
          </div>
        )}
      </section>

      {/* Filters & Aggregate Pre/Post Class Improvement KPIs */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                مؤشر التحسّن القبلي والبعدي للفصل ({summary.metricLabelAr})
              </h2>
              <p className="text-xs text-slate-600">
                متوسط التطور الجماعي محسوب حصريًا على الطلبة المؤهلين بعد استبعاد حالات الإعفاء الطبي.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="block">
              <span className="sr-only">الصف والشعبة</span>
              <input
                type="text"
                aria-label="تصفية حسب الصف والشعبة"
                value={selectedGradeSection}
                onChange={(e) => onChangeGradeSection(e.target.value)}
                placeholder="السادس - أ"
                className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
              />
            </label>
            <label className="block">
              <span className="sr-only">اختبار اللياقة المعتمد</span>
              <select
                aria-label="اختبار اللياقة المعتمد للتصنيف الصفي"
                data-testid="pe-fitness-metric-select"
                value={selectedMetricKey}
                onChange={(e) =>
                  onChangeMetricKey(
                    e.target.value as Exclude<PeFitnessMetricKey, "bmi_private_health">,
                  )
                }
                className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
              >
                {LEADERBOARD_SAFE_METRICS.map((metric) => (
                  <option key={metric.key} value={metric.key}>
                    {metric.labelAr} ({metric.unitAr})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* 4 Clean Improvement KPI Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-4">
            <p className="text-[11px] font-bold text-slate-600">متوسط القياس القبلي ← البعدي</p>
            <p className="mt-1.5 text-lg font-black text-slate-950 tabular-nums">
              {summary.preAverage !== null ? formatPeNumber(summary.preAverage, numeralMode) : "—"} ←{" "}
              {summary.postAverage !== null ? formatPeNumber(summary.postAverage, numeralMode) : "—"}{" "}
              <span className="text-xs font-bold text-slate-500">{summary.unitAr}</span>
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <p className="text-[11px] font-bold text-emerald-900">متوسط التحسّن الصفي</p>
            <p className="mt-1.5 text-lg font-black text-[#0D5C46] tabular-nums">
              {summary.averageImprovementPercent !== null
                ? `${summary.averageImprovementPercent >= 0 ? "+" : ""}${formatPePercent(summary.averageImprovementPercent, numeralMode)}`
                : "—"}
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-800">
              تحسّن {formatPeCount(summary.improvedCount, "student", numeralMode)}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-[11px] font-bold text-slate-600">الطلبة المشمولون بالتقييم</p>
            <p className="mt-1.5 text-lg font-black text-slate-950 tabular-nums">
              {formatPeNumber(summary.eligibleEvaluatedCount, numeralMode)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              من أصل {formatPeCount(summary.totalRecords, "student", numeralMode)}
            </p>
          </div>

          <div className="rounded-xl border border-[#C8A24B]/50 bg-amber-50/60 p-4">
            <p className="text-[11px] font-bold text-amber-950">مستبعدون تلقائيًا (إعفاء طبي)</p>
            <p className="mt-1.5 text-lg font-black text-amber-950 tabular-nums">
              {formatPeNumber(summary.excludedMedicalExemptionCount, numeralMode)}
            </p>
            <p className="mt-0.5 text-[11px] text-amber-900">
              محميون من رصد الصفر وتشويه المتوسط
            </p>
          </div>
        </div>

        {/* Record Fitness Measurement Form */}
        <form
          onSubmit={handleSubmit}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-bold text-slate-700">رمز الطالب (PDPL)</span>
            <select
              value={studentAliasId || String(studentAliases[0]?.id ?? "")}
              onChange={(e) => setStudentAliasId(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
            >
              {studentAliases.length === 0 && <option value="">لا توجد رموز طلاب</option>}
              {studentAliases.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.studentAliasCode} — {st.grade} ({st.section})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">
              القياس القبلي ({summary.unitAr})
            </span>
            <input
              type="number"
              step="0.1"
              value={preValueText}
              onChange={(e) => setPreValueText(e.target.value)}
              placeholder="مثال: 9.4"
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">
              القياس البعدي ({summary.unitAr})
            </span>
            <input
              type="number"
              step="0.1"
              value={postValueText}
              onChange={(e) => setPostValueText(e.target.value)}
              placeholder="مثال: 8.5"
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={studentAliases.length === 0 || isRecordingMeasurement}
              data-testid="record-fitness-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isRecordingMeasurement ? "جارٍ الحفظ..." : "رصد القياس"}
            </button>
          </div>
        </form>

        {/* Measurements Table (Strict Zero-BMI & Automatic excluded_medical_exemption Badge) */}
        <div
          tabIndex={0}
          role="region"
          aria-label="جدول قياسات اللياقة البدنية للفصل بدون مؤشر كتلة الجسم"
          className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
        >
          <table
            className="w-full min-w-[640px] border-collapse text-right text-xs"
            data-testid="pe-fitness-records-table"
          >
            <caption className="sr-only">قياسات التحسن القبلي والبعدي للياقة البدنية مع استبعاد الإعفاء الطبي</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr className="border-b border-slate-200">
                <th scope="col" className="px-3 py-2.5 font-black">رمز الطالب</th>
                <th scope="col" className="px-3 py-2.5 font-black">الصف والشعبة</th>
                <th scope="col" className="px-3 py-2.5 font-black">القبلي</th>
                <th scope="col" className="px-3 py-2.5 font-black">البعدي</th>
                <th scope="col" className="px-3 py-2.5 font-black">حالة الشمول / الإعفاء</th>
                <th scope="col" className="px-3 py-2.5 font-black">التاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {safeRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    لا توجد قياسات مسجلة لهذا الاختبار في الشعبة المحددة بعد.
                  </td>
                </tr>
              ) : (
                safeRecords.map((rec) => {
                  const isExcludedMedical = rec.exclusionReason === "excluded_medical_exemption";
                  return (
                    <tr
                      key={rec.id}
                      className={isExcludedMedical ? "bg-amber-50/40" : "hover:bg-slate-50/70"}
                    >
                      <th scope="row" className="px-3 py-3 font-black text-slate-950">
                        {rec.studentAliasCode}
                      </th>
                      <td className="px-3 py-3 text-slate-700">{rec.gradeSectionAr}</td>
                      <td className="px-3 py-3 font-bold tabular-nums">
                        {isExcludedMedical
                          ? "معفى"
                          : rec.preValue !== null
                            ? formatPeNumber(rec.preValue, numeralMode)
                            : "—"}
                      </td>
                      <td className="px-3 py-3 font-bold tabular-nums">
                        {isExcludedMedical
                          ? "معفى"
                          : rec.postValue !== null
                            ? formatPeNumber(rec.postValue, numeralMode)
                            : "—"}
                      </td>
                      <td className="px-3 py-3">
                        {isExcludedMedical ? (
                          <span
                            data-testid="excluded-medical-exemption-badge"
                            className="inline-flex items-center gap-1 rounded-full border border-[#C8A24B]/60 bg-amber-100 px-2.5 py-0.5 text-[11px] font-black text-amber-950"
                          >
                            <ShieldCheck className="h-3.5 w-3.5 text-amber-800" aria-hidden="true" />
                            {PE_FITNESS_EXCLUSION_LABELS_AR.excluded_medical_exemption}
                          </span>
                        ) : rec.exclusionReason === "excluded_absent_pre" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                            {PE_FITNESS_EXCLUSION_LABELS_AR.excluded_absent_pre}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black text-emerald-900">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            {PE_FITNESS_EXCLUSION_LABELS_AR.none}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        {formatPeDateAr(rec.measuredAtIso, numeralMode)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <p className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
          <Activity className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
          مؤشر كتلة الجسم والوزن محفوظ حصريًا للموجه الصحي ولا يُعرض مطلقًا في لوحات الترتيب أو التقارير الجماعية.
        </p>
      </section>
    </div>
  );
}

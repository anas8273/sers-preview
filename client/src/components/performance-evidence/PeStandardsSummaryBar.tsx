import { Award, CheckCircle2, ClipboardCheck, ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

export type PeReadinessTierAr = "متميز" | "متقدم" | "منطلق" | "تهيئة";

export interface PeStandardsSummaryInput {
  totalStandards: number;
  executionReadyCount: number;
  linkedCount: number;
  supportingOnlyCount: number;
  internallyApprovedCount: number;
  verifiedCount?: number;
  totalEvidences: number;
  /** Weighted self-rating on 1..5 scale; strictly null when incomplete or unavailable */
  selfRatingOutOf5: number | null;
  ratedCriteriaCount: number;
  totalRatedDenominator: number;
  officialScoringEnabled: boolean;
}

export interface PeStandardsSummaryResult {
  totalStandards: number;
  executionReadyCount: number;
  linkedCount: number;
  supportingOnlyCount: number;
  internallyApprovedCount: number;
  verifiedCount: number;
  totalEvidences: number;
  executionCoveragePercent: number;
  linkedCoveragePercent: number;
  remainingStandards: number;
  /** Honest /100 estimate derived strictly from complete official weighted self-rating (null when incomplete) */
  estimatedReadiness100: number | null;
  readinessTierAr: PeReadinessTierAr | null;
  ratedCriteriaCount: number;
  totalRatedDenominator: number;
}

export function resolvePeReadinessTierAr(score100: number | null | undefined): PeReadinessTierAr | null {
  if (score100 === null || score100 === undefined || !Number.isFinite(score100)) return null;
  const bounded = Math.max(0, Math.min(100, score100));
  if (bounded >= 90) return "متميز";
  if (bounded >= 75) return "متقدم";
  if (bounded >= 50) return "منطلق";
  return "تهيئة";
}

export function computePeStandardsSummary(
  input: PeStandardsSummaryInput,
): PeStandardsSummaryResult {
  const totalStandards = Math.max(0, Math.round(input.totalStandards));
  const clampCount = (value: number) =>
    totalStandards > 0 ? Math.max(0, Math.min(totalStandards, Math.round(value))) : 0;

  const executionReadyCount = clampCount(input.executionReadyCount);
  const linkedCount = clampCount(input.linkedCount);
  const supportingOnlyCount = clampCount(input.supportingOnlyCount);
  const internallyApprovedCount = clampCount(input.internallyApprovedCount);
  const verifiedCount = clampCount(input.verifiedCount ?? 0);
  const totalEvidences = Math.max(0, Math.round(input.totalEvidences));

  const executionCoveragePercent =
    totalStandards > 0 ? Math.min(100, Math.round((executionReadyCount / totalStandards) * 100)) : 0;
  const linkedCoveragePercent =
    totalStandards > 0 ? Math.min(100, Math.round((linkedCount / totalStandards) * 100)) : 0;
  const remainingStandards = Math.max(0, totalStandards - executionReadyCount);

  const estimatedReadiness100 =
    input.officialScoringEnabled &&
    input.selfRatingOutOf5 !== null &&
    Number.isFinite(input.selfRatingOutOf5)
      ? Math.max(0, Math.min(100, Math.round((input.selfRatingOutOf5 / 5) * 1000) / 10))
      : null;

  return {
    totalStandards,
    executionReadyCount,
    linkedCount,
    supportingOnlyCount,
    internallyApprovedCount,
    verifiedCount,
    totalEvidences,
    executionCoveragePercent,
    linkedCoveragePercent,
    remainingStandards,
    estimatedReadiness100,
    readinessTierAr: resolvePeReadinessTierAr(estimatedReadiness100),
    ratedCriteriaCount: Math.max(0, Math.round(input.ratedCriteriaCount)),
    totalRatedDenominator: Math.max(0, Math.round(input.totalRatedDenominator)),
  };
}

export interface PeStandardsSummaryBarProps {
  summary: PeStandardsSummaryResult;
  isLoading?: boolean;
  roleTitle?: string;
  modelVersionLabel?: string;
  disclaimerAr?: string;
  lastSyncMessageAr?: string | null;
}

const TIER_BADGE_CLASS: Record<PeReadinessTierAr, string> = {
  متميز: "border-emerald-300 bg-emerald-50 text-emerald-900",
  متقدم: "border-teal-300 bg-teal-50 text-teal-900",
  منطلق: "border-amber-300 bg-amber-50 text-amber-900",
  تهيئة: "border-rose-300 bg-rose-50 text-rose-900",
};

export default function PeStandardsSummaryBar({
  summary,
  isLoading = false,
  roleTitle,
  modelVersionLabel,
  disclaimerAr,
  lastSyncMessageAr,
}: PeStandardsSummaryBarProps) {
  return (
    <section
      aria-label="ملخص تغطية معايير الأداء الوظيفي ومؤشر الجاهزية"
      data-testid="pe-standards-summary-bar"
      className="mb-4 rounded-2xl border border-[#0D5C46]/20 bg-gradient-to-l from-white via-white to-emerald-50/40 p-4 shadow-xs sm:p-5"
    >
      {/* Persistent live region outside skeleton container */}
      <p role="status" aria-live="polite" className="sr-only">
        {isLoading ? "جاري تحميل ملخص تغطية معايير الأداء الوظيفي..." : ""}
      </p>

      {isLoading ? (
        <div
          aria-busy="true"
          aria-hidden="true"
          data-testid="pe-standards-summary-skeleton"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-2 flex-1">
              <Skeleton className="h-4 w-44 bg-emerald-100/80 motion-reduce:animate-none" />
              <Skeleton className="h-5 w-64 bg-slate-200/80 motion-reduce:animate-none" />
            </div>
            <Skeleton className="h-14 w-32 rounded-2xl bg-emerald-100/80 motion-reduce:animate-none" />
          </div>
          <Skeleton className="h-2.5 w-full rounded-full bg-slate-200/80 motion-reduce:animate-none" />
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[0, 1, 2, 3].map(idx => (
              <Skeleton key={idx} className="h-16 rounded-xl bg-slate-100 motion-reduce:animate-none" />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Header & /100 Estimated Readiness Meter */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0D5C46]/25 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                  <Award className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  تغطية معايير الأداء الوظيفي ({summary.totalStandards} معيارًا)
                </span>
                {modelVersionLabel && (
                  <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-bold text-slate-700">
                    {modelVersionLabel}
                  </span>
                )}
                {summary.verifiedCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                    <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                    موثّق تربويًا ({summary.verifiedCount}/{summary.totalStandards})
                  </span>
                )}
              </div>
              {roleTitle && (
                <h2 className="mt-1.5 text-sm font-black text-slate-950 sm:text-base">
                  مؤشر تغطية الشواهد — {roleTitle}
                </h2>
              )}
            </div>

            {/* Honest /100 Readiness Meter */}
            <div
              data-testid="pe-readiness-100-meter"
              className="flex shrink-0 items-center gap-3 rounded-2xl border border-[#0D5C46]/20 bg-white px-4 py-2.5 shadow-xs"
            >
              <div className="text-right">
                <p className="text-[10px] font-bold text-slate-500">مؤشر الجاهزية التقديري</p>
                {summary.estimatedReadiness100 !== null ? (
                  <div className="mt-0.5 flex items-baseline gap-1 tabular-nums">
                    <span className="text-xl font-black text-[#0D5C46]">
                      {summary.estimatedReadiness100}
                    </span>
                    <span className="text-xs font-bold text-slate-500">/100</span>
                  </div>
                ) : (
                  <div className="mt-0.5 flex items-baseline gap-1 tabular-nums">
                    <span className="text-lg font-black text-slate-400">—</span>
                    <span className="text-xs font-bold text-slate-400">/100</span>
                  </div>
                )}
              </div>
              {summary.readinessTierAr ? (
                <span
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${TIER_BADGE_CLASS[summary.readinessTierAr]}`}
                >
                  {summary.readinessTierAr}
                </span>
              ) : (
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold tabular-nums text-slate-600">
                  التقدير ({summary.ratedCriteriaCount}/{summary.totalRatedDenominator})
                </span>
              )}
            </div>
          </div>

          {/* 11-Standards Execution Coverage Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-[#0D5C46] tabular-nums">
                <ClipboardCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                {summary.executionCoveragePercent}% تغطية التنفيذ الموثّق ({summary.executionReadyCount} من{" "}
                {summary.totalStandards} معيارًا)
              </span>
              <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                {summary.totalEvidences} شاهد تنفيذي صالح
                {summary.remainingStandards > 0
                  ? ` · يتبقى ${summary.remainingStandards} معيارًا`
                  : " · التغطية مكتملة"}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="نسبة تغطية معايير الأداء الوظيفي بشواهد تنفيذ موثقة"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={summary.executionCoveragePercent}
              className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80"
            >
              <div
                className="h-full rounded-full bg-gradient-to-l from-[#0D5C46] to-emerald-500 transition-all duration-500 motion-reduce:transition-none"
                style={{ width: `${summary.executionCoveragePercent}%` }}
              />
            </div>
          </div>

          {/* 4 Separated Coverage KPI Cards */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-emerald-200/80 bg-white p-2.5">
              <div className="text-[11px] font-bold text-[#0D5C46]">التنفيذ الموثّق</div>
              <div className="mt-0.5 text-base font-black tabular-nums text-[#0D5C46]">
                {summary.executionReadyCount}/{summary.totalStandards}
                <span className="mr-1 text-[11px] font-semibold">({summary.executionCoveragePercent}%)</span>
              </div>
              <div className="text-[10px] text-slate-500">شواهد تطبيق قابلة للعرض</div>
            </div>
            <div className="rounded-xl border border-blue-200/80 bg-white p-2.5">
              <div className="text-[11px] font-bold text-blue-900">مواد مساندة فقط</div>
              <div className="mt-0.5 text-base font-black tabular-nums text-blue-700">
                {summary.supportingOnlyCount}/{summary.totalStandards}
              </div>
              <div className="text-[10px] text-slate-500">خطط وأوراق قبل التطبيق</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5">
              <div className="text-[11px] font-bold text-slate-800">المربوط الكلي</div>
              <div className="mt-0.5 text-base font-black tabular-nums text-slate-900">
                {summary.linkedCount}/{summary.totalStandards}
                <span className="mr-1 text-[11px] font-semibold">({summary.linkedCoveragePercent}%)</span>
              </div>
              <div className="text-[10px] text-slate-500">جميع المعايير المرتبطة</div>
            </div>
            <div className="rounded-xl border border-amber-200/80 bg-white p-2.5">
              <div className="text-[11px] font-bold text-amber-900">الاعتماد الداخلي</div>
              <div className="mt-0.5 text-base font-black tabular-nums text-amber-700">
                {summary.internallyApprovedCount}/{summary.totalStandards}
              </div>
              <div className="text-[10px] text-slate-500">قرار مراجعة داخلي منفصل</div>
            </div>
          </div>

          {(disclaimerAr || lastSyncMessageAr) && (
            <div className="space-y-1 border-t border-slate-200/70 pt-2.5">
              {disclaimerAr && <p className="text-[11px] leading-5 text-slate-600">{disclaimerAr}</p>}
              {lastSyncMessageAr && (
                <p role="status" className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0D5C46]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>حالة آخر مزامنة: {lastSyncMessageAr}</span>
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

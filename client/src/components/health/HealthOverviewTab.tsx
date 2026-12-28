/**
 * Tab 1 — نظرة عامة والأنماط (PDPL)
 * Displays strictly anonymized school-level KPIs, 7-day repeat-visit & 72h communicable
 * pattern alerts, expiring HLT-INV banner, overdue 3-day PHC referrals, and anonymous
 * canteen food safety notices — ZERO raw student medical diagnoses!
 */
import {
  Activity,
  AlertTriangle,
  BellRing,
  ClipboardCheck,
  Clock,
  FileDown,
  PackageX,
  ShieldCheck,
  Stethoscope,
  UtensilsCrossed,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { containsMedicalDiagnosisLeak } from "@shared/school-health-contracts";
import {
  formatHealthCount,
  formatHealthDateAr,
  formatHealthNumber,
  formatHealthPercent,
  formatHealthText,
} from "./health-formatters";
import type { HealthOverviewView, SchoolHealthTabId } from "./health-ui-types";

export interface HealthOverviewTabProps {
  overview: HealthOverviewView;
  numeralMode: NumeralMode;
  isExportingReport?: boolean;
  onNavigateTab: (tab: SchoolHealthTabId) => void;
  onExportElevenSecondReport: () => void;
}

function safeNonDiagnosticText(raw: string, fallback: string): string {
  if (!raw || containsMedicalDiagnosisLeak(raw)) {
    return fallback;
  }
  return raw;
}

export function HealthOverviewTab({
  overview,
  numeralMode,
  isExportingReport = false,
  onNavigateTab,
  onExportElevenSecondReport,
}: HealthOverviewTabProps) {
  const jointPlanPct =
    overview.jointPlanTotalCount > 0
      ? Math.round((overview.jointPlanCompletedCount / overview.jointPlanTotalCount) * 100)
      : 0;
  const standardsPct =
    overview.standardsTotalCount > 0
      ? Math.round((overview.standardsReadyCount / overview.standardsTotalCount) * 100)
      : 0;

  return (
    <div className="space-y-5" data-testid="health-overview-tab">
      {/* PDPL Zero-Diagnosis Assurance Strip */}
      <section
        role="note"
        aria-label="حماية الخصوصية الطبية وفق PDPL"
        className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3 min-w-0">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0D5C46] text-[#F3DFA2]">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-black text-emerald-950">
              لوحة قيادية منزوعة الهوية والتشخيص (متوافقة 100% مع نظام PDPL)
            </h2>
            <p className="mt-0.5 text-xs leading-6 text-emerald-900/90">
              تعرض هذه الواجهة مؤشرات إحصائية وتنبيهات أنماط وقائية فقط دون إظهار أي تشخيص طبي أو اسم طالب لمدير أو مديرة المدرسة أو الكادر غير السريري.
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="overview-export-ks07-btn"
          disabled={isExportingReport}
          onClick={onExportElevenSecondReport}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-[#C8A24B] bg-[#0D5C46] px-4 py-2 text-xs font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-60"
        >
          <FileDown className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
          {isExportingReport
            ? "جارٍ توليد التقرير الشامل..."
            : formatHealthText("تقرير الصحة الشامل (11 ثانية) PDF", numeralMode)}
        </button>
      </section>

      {/* Expiring / Expired HLT-INV Banner */}
      {(overview.expiredInventoryCount > 0 || overview.expiringInventoryCount > 0) && (
        <section
          role="alert"
          data-testid="expiring-hlt-inv-banner"
          className="flex flex-col gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3 min-w-0">
            <PackageX className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-black text-rose-950">
                تنبيه صلاحية مستلزمات العيادة (HLT-INV)
              </p>
              <p className="mt-0.5 text-xs leading-6 text-rose-900">
                {overview.expiredInventoryCount > 0
                  ? `يوجد ${formatHealthCount(overview.expiredInventoryCount, "batch", numeralMode)} منتهية الصلاحية ومحظورة الصرف تلقائيًا (409). `
                  : ""}
                {overview.expiringInventoryCount > 0
                  ? `ويوجد ${formatHealthCount(overview.expiringInventoryCount, "batch", numeralMode)} تقترب من الانتهاء خلال ${formatHealthNumber(30, numeralMode)} يومًا.`
                  : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("inventory")}
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-rose-300 bg-white px-4 text-xs font-black text-rose-900 transition hover:bg-rose-100"
          >
            مراجعة جرد العيادة
          </button>
        </section>
      )}

      {/* Overdue 3-Day PHC Referrals Banner */}
      {overview.overduePhcReferralsCount > 0 && (
        <section
          role="alert"
          data-testid="overdue-phc-banner"
          className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3 min-w-0">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-black text-amber-950">
                إحالات متأخرة لمركز الرعاية الصحية الأولية (تجاوزت مهلة 3 أيام عمل)
              </p>
              <p className="mt-0.5 text-xs leading-6 text-amber-900">
                توجد {formatHealthCount(overview.overduePhcReferralsCount, "referral", numeralMode)} بانتظار تسجيل رد المركز الصحي أو توثيق متابعة ولي الأمر.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("clinic-referrals")}
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-amber-300 bg-white px-4 text-xs font-black text-amber-950 transition hover:bg-amber-100"
          >
            متابعة إحالات المركز الصحي
          </button>
        </section>
      )}

      {/* Anonymized KPI Cards Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">شارات السلامة الوقائية (PDPL)</span>
            <ShieldCheck className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-black text-slate-950">
            {formatHealthNumber(overview.activeSafetyBadgesCount, numeralMode)}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            منها {formatHealthCount(overview.peExemptionBadgesCount, "badge", numeralMode)} للإعفاء أو التعديل البدني
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab("intake-badges")}
            className="mt-3 text-xs font-extrabold text-[#0D5C46] underline-offset-4 hover:underline"
          >
            إدارة حملة الـ {formatHealthNumber(16, numeralMode)} حالة والشارات
          </button>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">زيارات العيادة (آخر 7 أيام)</span>
            <Stethoscope className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-black text-slate-950">
            {formatHealthNumber(overview.clinicVisitsLast7Days, numeralMode)}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            الإجمالي {formatHealthCount(overview.clinicVisitsTotal, "visit", numeralMode)} ·{" "}
            {formatHealthCount(overview.openPhcReferralsCount, "referral", numeralMode)} مفتوحة
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab("clinic-referrals")}
            className="mt-3 text-xs font-extrabold text-[#0D5C46] underline-offset-4 hover:underline"
          >
            فتح سجل العيادة والإحالات
          </button>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">التزام المقصف المدرسي (م ن 107)</span>
            <UtensilsCrossed className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-black text-slate-950">
            {overview.latestCanteenScorePercent !== null
              ? formatHealthPercent(overview.latestCanteenScorePercent, numeralMode)
              : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {overview.canteenEscalatedCount > 0
              ? `${formatHealthCount(overview.canteenEscalatedCount, "alert", numeralMode)} مصعّد إلى SAFE-LOG`
              : "لا توجد بلاغات تصعيد نشطة"}
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab("canteen")}
            className="mt-3 text-xs font-extrabold text-[#0D5C46] underline-offset-4 hover:underline"
          >
            تنفيذ جولة فحص المقصف
          </button>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">الخطة المشتركة 1448هـ والشواهد</span>
            <ClipboardCheck className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-black text-slate-950">
            {formatHealthPercent(jointPlanPct, numeralMode)}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {formatHealthNumber(overview.jointPlanCompletedCount, numeralMode)} /{" "}
            {formatHealthNumber(overview.jointPlanTotalCount, numeralMode)} برنامجًا · جاهزية المعايير{" "}
            {formatHealthPercent(standardsPct, numeralMode)}
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab("joint-plan")}
            className="mt-3 text-xs font-extrabold text-[#0D5C46] underline-offset-4 hover:underline"
          >
            متابعة الـ {formatHealthNumber(25, numeralMode)} برنامجًا والمحاضر
          </button>
        </article>
      </div>

      {/* 7-Day Repeat-Visit & 72h Communicable Pattern Alerts */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BellRing className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h3 className="text-base font-black text-slate-950">
              تنبيهات الأنماط المبكرة (تكرار الزيارات خلال 7 أيام والاشتباه المعدي خلال 72 ساعة)
            </h3>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-700">
            {formatHealthCount(overview.patternAlerts.length, "alert", numeralMode)}
          </span>
        </div>

        {overview.patternAlerts.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 p-5 text-center text-xs font-semibold text-emerald-900">
            <Activity className="mx-auto mb-2 h-6 w-6 text-emerald-700" aria-hidden="true" />
            الوضع الصحي المدرسي مستقر حاليًا — لم تُرصد أنماط تكرار زيارات خلال {formatHealthNumber(7, numeralMode)} أيام أو تجمعات معدية خلال {formatHealthNumber(72, numeralMode)} ساعة.
          </div>
        ) : (
          <ul className="mt-4 space-y-2.5" data-testid="health-pattern-alerts-list">
            {overview.patternAlerts.map((alert) => {
              const safeTitle = safeNonDiagnosticText(
                alert.titleAr,
                "تنبيه نمط صحي وقائي (مُنقّح وفق PDPL)",
              );
              const safeMessage = safeNonDiagnosticText(
                alert.messageAr,
                "يرجى مراجعة سجل المتابعة في العيادة المدرسية دون الإفصاح عن أي تشخيص طبي.",
              );
              const badgeTone =
                alert.severity === "critical"
                  ? "border-rose-200 bg-rose-50 text-rose-900"
                  : alert.severity === "high"
                    ? "border-amber-200 bg-amber-50 text-amber-950"
                    : "border-slate-200 bg-slate-50 text-slate-800";

              return (
                <li
                  key={alert.id}
                  className={`flex flex-col gap-2 rounded-xl border p-3.5 sm:flex-row sm:items-start sm:justify-between ${badgeTone}`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-xs font-black">{formatHealthText(safeTitle, numeralMode)}</p>
                      <p className="mt-0.5 text-xs leading-6">{formatHealthText(safeMessage, numeralMode)}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2 text-[11px] font-bold">
                    {alert.gradeSectionAr && (
                      <span className="rounded-full bg-white/80 px-2.5 py-0.5">
                        {alert.gradeSectionAr}
                      </span>
                    )}
                    {alert.createdAtIso && (
                      <span className="rounded-full bg-white/80 px-2.5 py-0.5">
                        {formatHealthDateAr(alert.createdAtIso, numeralMode)}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Anonymous School-Wide Canteen Food Safety Notices (ZERO Student Identifiers) */}
      {overview.anonymousCanteenNotices.length > 0 && (
        <section
          className="rounded-2xl border border-[#C8A24B]/45 bg-[#FFFDF7] p-5 shadow-xs"
          data-testid="anonymous-canteen-notices"
        >
          <h3 className="text-sm font-black text-slate-950">
            تنبيهات السلامة الغذائية العامة للمقصف (مجهولة بالكامل — بلا أسماء أو رموز طلاب)
          </h3>
          <ul className="mt-3 space-y-2">
            {overview.anonymousCanteenNotices.map((notice, idx) => (
              <li
                key={`canteen-notice-${idx}`}
                className="rounded-xl border border-[#C8A24B]/30 bg-white px-3.5 py-2.5 text-xs leading-6 text-slate-800"
              >
                {formatHealthText(
                  safeNonDiagnosticText(
                    notice,
                    "الالتزام العام بضوابط السلامة الغذائية والبطاقة التغذوية داخل المقصف المدرسي.",
                  ),
                  numeralMode,
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

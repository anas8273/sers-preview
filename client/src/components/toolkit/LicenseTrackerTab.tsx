/**
 * SERS v8.1-S8 (`M-13`) — ETEC Professional License PD Hours Progress Ring,
 * Standards Checklist & Renewal Readiness Tracker.
 */
import { useMemo, useState } from "react";
import { Award, CheckCircle2, Clock, Plus, Save, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { PROFESSIONAL_LICENSE_TIERS } from "@shared/teacher-toolkit-2026";
import {
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitPercent,
  formatToolkitText,
} from "./toolkit-formatters";
import type {
  LicensePdActivityItem,
  LicenseStandardCheckItem,
  LicenseTier,
  LicenseTrackerView,
} from "./toolkit-ui-types";

export const DEFAULT_ETEC_LICENSE_STANDARDS: readonly LicenseStandardCheckItem[] = [
  { code: "PL-01", titleAr: "الالتزام بالقيم الإسلامية والوطنية وأخلاقيات المهنة", domainAr: "القيم والمسؤوليات المهنية", completed: true },
  { code: "PL-02", titleAr: "التطوير المهني المستمر والتأمل الذاتي", domainAr: "القيم والمسؤوليات المهنية", completed: true },
  { code: "PL-03", titleAr: "التفاعل المهني مع التربويين والمجتمع وأولياء الأمور", domainAr: "القيم والمسؤوليات المهنية", completed: true },
  { code: "PL-04", titleAr: "الإلمام بالمهارات اللغوية والكمية", domainAr: "المعرفة المهنية", completed: true },
  { code: "PL-05", titleAr: "المعرفة بالمتعلم وكيفية تعلمه والفروق الفردية", domainAr: "المعرفة المهنية", completed: true },
  { code: "PL-06", titleAr: "المعرفة بمحتوى التخصص وطرق تدريسه", domainAr: "المعرفة المهنية", completed: true },
  { code: "PL-07", titleAr: "المعرفة بطرق التدريس العامة والخاصة واستراتيجيات التعلم النشط", domainAr: "المعرفة المهنية", completed: false },
  { code: "PL-08", titleAr: "تخطيط التدريس وتنفيذه بفاعلية", domainAr: "الممارسة المهنية", completed: false },
  { code: "PL-09", titleAr: "تهيئة بيئة تعلم تفاعلية وداعمة وآمنة", domainAr: "الممارسة المهنية", completed: false },
  { code: "PL-10", titleAr: "التقويم الصفي وتوظيف نتائجه لتحسين التعلم", domainAr: "الممارسة المهنية", completed: true },
] as const;

const TIER_TARGETS: Record<LicenseTier, { labelAr: string; targetHours: number }> = {
  practitioner: {
    labelAr: PROFESSIONAL_LICENSE_TIERS.practitioner.labelAr,
    targetHours: PROFESSIONAL_LICENSE_TIERS.practitioner.recommendedPdHours,
  },
  advanced: {
    labelAr: PROFESSIONAL_LICENSE_TIERS.advanced.labelAr,
    targetHours: PROFESSIONAL_LICENSE_TIERS.advanced.recommendedPdHours,
  },
  expert: {
    labelAr: PROFESSIONAL_LICENSE_TIERS.expert.labelAr,
    targetHours: PROFESSIONAL_LICENSE_TIERS.expert.recommendedPdHours,
  },
};

export interface LicenseTrackerTabProps {
  initialTracker: LicenseTrackerView;
  numeralMode: NumeralMode;
  isSaving?: boolean;
  onSaveTracker: (tracker: LicenseTrackerView) => void;
}

export function LicenseTrackerTab({
  initialTracker,
  numeralMode,
  isSaving = false,
  onSaveTracker,
}: LicenseTrackerTabProps) {
  const [tier, setTier] = useState<LicenseTier>(initialTracker.tier);
  const [licenseNumber, setLicenseNumber] = useState<string>(initialTracker.licenseNumber);
  const [expiryDateIso, setExpiryDateIso] = useState<string>(initialTracker.expiryDateIso);
  const [standards, setStandards] = useState<LicenseStandardCheckItem[]>(() =>
    initialTracker.standards.length
      ? initialTracker.standards.map((s) => ({ ...s }))
      : DEFAULT_ETEC_LICENSE_STANDARDS.map((s) => ({ ...s })),
  );
  const [activities, setActivities] = useState<LicensePdActivityItem[]>(() =>
    initialTracker.activities.map((a) => ({ ...a })),
  );

  // New PD activity inputs
  const [newActivityTitle, setNewActivityTitle] = useState("");
  const [newActivityProvider, setNewActivityProvider] = useState("المعهد الوطني للتطوير المهني التعليمي");
  const [newActivityHours, setNewActivityHours] = useState<number>(10);

  const targetHours = TIER_TARGETS[tier].targetHours;
  const completedHours = useMemo(() => {
    const fromActivities = activities.reduce((sum, a) => sum + (Number(a.hours) || 0), 0);
    return Math.max(fromActivities, initialTracker.completedHours && activities.length === 0 ? initialTracker.completedHours : fromActivities);
  }, [activities, initialTracker.completedHours]);

  const hoursPercent = Math.min(100, Math.round((completedHours / Math.max(1, targetHours)) * 100));
  const completedStandardsCount = standards.filter((s) => s.completed).length;
  const standardsPercent = Math.round((completedStandardsCount / Math.max(1, standards.length)) * 100);
  const isReadyForRenewal = hoursPercent >= 100 && standardsPercent >= 80;

  // SVG progress ring geometry
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (hoursPercent / 100) * circumference;

  function toggleStandard(code: string) {
    setStandards((prev) =>
      prev.map((s) => (s.code === code ? { ...s, completed: !s.completed } : s)),
    );
  }

  function handleAddActivity(e: React.FormEvent) {
    e.preventDefault();
    const title = newActivityTitle.trim();
    if (!title) return;
    setActivities((prev) => [
      {
        id: `pd-${Date.now()}`,
        titleAr: title,
        providerAr: newActivityProvider.trim() || "جهة تدريبية معتمدة",
        hours: Math.max(1, Math.min(100, Math.round(newActivityHours || 5))),
        completedDateIso: new Date().toISOString().slice(0, 10),
      },
      ...prev,
    ]);
    setNewActivityTitle("");
  }

  function handleSaveAll() {
    onSaveTracker({
      tier,
      licenseNumber,
      issueDateIso: initialTracker.issueDateIso,
      expiryDateIso,
      targetHours,
      completedHours,
      standards,
      activities,
    });
  }

  return (
    <section
      data-testid="license-tracker-tab"
      aria-label="متابع الرخصة المهنية هيئة تقويم التعليم"
      className="space-y-5"
    >
      {/* Top Progress Ring + Renewal Readiness */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#C8A24B]/40 bg-gradient-to-b from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-xs lg:col-span-4">
          <div className="relative flex h-36 w-36 items-center justify-center">
            <svg className="h-36 w-36 -rotate-90" viewBox="0 0 140 140" aria-hidden="true">
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke="rgba(255,255,255,0.16)"
                strokeWidth="12"
              />
              <circle
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke="#F3DFA2"
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span
                data-testid="license-hours-percent"
                className="text-2xl font-black text-[#F3DFA2]"
              >
                {formatToolkitPercent(hoursPercent, numeralMode)}
              </span>
              <span className="text-[11px] font-bold text-emerald-100">
                {formatToolkitNumber(completedHours, numeralMode)} /{" "}
                {formatToolkitNumber(targetHours, numeralMode)} ساعة
              </span>
            </div>
          </div>

          <h2 className="mt-3 text-base font-black">
            الرخصة المهنية — {TIER_TARGETS[tier].labelAr}
          </h2>
          <p className="mt-1 text-center text-xs text-emerald-100/90">
            {isReadyForRenewal
              ? "مؤهل لتجديد الرخصة المهنية عبر نظام هيئة تقويم التعليم والتدريب (ETEC)"
              : `متبقي ${formatToolkitCount(Math.max(0, targetHours - completedHours), "hour", numeralMode)} تطوير مهني لاستكمال نصاب التجديد`}
          </p>
        </div>

        {/* License settings & readiness badges */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
              <Award className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
              متابعة ساعات التطوير المهني ومعايير الرخصة (M-13)
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-black ${
                isReadyForRenewal
                  ? "bg-emerald-100 text-[#0D5C46]"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {isReadyForRenewal ? "جاهز للتجديد" : "قيد الاستكمال"}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-xs font-extrabold text-slate-800">رتبة الرخصة المهنية</span>
              <select
                value={tier}
                onChange={(e) => setTier(e.target.value as LicenseTier)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              >
                <option value="practitioner">معلم ممارس (50 ساعة)</option>
                <option value="advanced">معلم متقدم (75 ساعة)</option>
                <option value="expert">معلم خبير (100 ساعة)</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-extrabold text-slate-800">رقم الرخصة (ETEC)</span>
              <input
                type="text"
                dir="ltr"
                value={licenseNumber}
                onChange={(e) => setLicenseNumber(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-extrabold text-slate-800">تاريخ الانتهاء</span>
              <input
                type="date"
                value={expiryDateIso}
                onChange={(e) => setExpiryDateIso(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              />
            </label>
          </div>

          {/* Add PD Activity */}
          <form
            onSubmit={handleAddActivity}
            className="grid grid-cols-1 gap-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 sm:grid-cols-12"
          >
            <input
              type="text"
              value={newActivityTitle}
              onChange={(e) => setNewActivityTitle(e.target.value)}
              placeholder="اسم البرنامج التدريبي أو ورشة التطوير المهني..."
              aria-label="اسم البرنامج التدريبي"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 sm:col-span-5"
            />
            <input
              type="text"
              value={newActivityProvider}
              onChange={(e) => setNewActivityProvider(e.target.value)}
              placeholder="الجهة المعتمدة"
              aria-label="الجهة المعتمدة"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 sm:col-span-3"
            />
            <input
              type="number"
              min={1}
              max={100}
              value={newActivityHours}
              onChange={(e) => setNewActivityHours(Number(e.target.value) || 1)}
              aria-label="عدد الساعات"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 sm:col-span-2"
            />
            <button
              type="submit"
              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38] sm:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              إضافة
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-xs font-bold text-slate-600">
              المعايير المهنية المستوفاة:{" "}
              <strong className="text-[#0D5C46]">
                {formatToolkitNumber(completedStandardsCount, numeralMode)} /{" "}
                {formatToolkitNumber(standards.length, numeralMode)}
              </strong>{" "}
              ({formatToolkitPercent(standardsPercent, numeralMode)})
            </span>
            <button
              type="button"
              data-testid="license-save-btn"
              disabled={isSaving}
              onClick={handleSaveAll}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Save className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSaving ? "جارٍ الحفظ..." : "حفظ ملف الرخصة المهنية"}
            </button>
          </div>
        </div>
      </div>

      {/* Standards Checklist + Recorded PD Activities */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7">
          <h3 className="text-sm font-black text-slate-950">
            قائمة التحقق من المعايير المهنية العشرة (ETEC)
          </h3>
          <div className="mt-3 space-y-2">
            {standards.map((std) => (
              <label
                key={std.code}
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                  std.completed
                    ? "border-emerald-200 bg-emerald-50/50"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <input
                  type="checkbox"
                  checked={std.completed}
                  onChange={() => toggleStandard(std.code)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0D5C46] focus:ring-[#0D5C46]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-black text-slate-700">
                      {std.code}
                    </span>
                    <span className="text-[11px] font-bold text-[#0D5C46]">{std.domainAr}</span>
                  </div>
                  <p className="mt-1 text-xs font-bold text-slate-900">
                    {formatToolkitText(std.titleAr, numeralMode)}
                  </p>
                </div>
                {std.completed && (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                )}
              </label>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-5">
          <h3 className="text-sm font-black text-slate-950">
            سجل ساعات التطوير المهني المعتمدة ({formatToolkitCount(activities.length, "plan", numeralMode).replace("خطط", "برامج").replace("خطة واحدة", "برنامج واحد").replace("خطتان", "برنامجان")})
          </h3>
          <div className="mt-3 space-y-2.5">
            {activities.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                أضف أول برنامج تدريبي أعلاه لحساب ساعاتك المعتمدة.
              </p>
            ) : (
              activities.map((act) => (
                <div
                  key={act.id}
                  className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-black text-slate-900">{act.titleAr}</p>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46]">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatToolkitCount(act.hours, "hour", numeralMode)}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {act.providerAr} • {formatToolkitNumber(act.completedDateIso, numeralMode)}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

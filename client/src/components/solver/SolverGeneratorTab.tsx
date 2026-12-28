/**
 * Tab 1 — المولد الذكي للمسارات الـ 5 (`CSP + LNS` في `worker_threads`)
 * - Configure the 5 official Saudi HS tracks (`المسار العام`, `الحاسب والهندسة`, `الصحة والحياة`, `إدارة الأعمال`, `الشرعي`)
 * - Toggle «مع حصة النشاط / بدون حصة النشاط (`KS-10`)» + activity slot day/period picker
 * - PLC / Committee common-slot carving + visiting teacher (`معلم مكمّل`) + Care Cards toggle
 * - Load sample 5-track school or customize classes/track & run solver
 * - View 0–100 Justice Certificate + Floor-Switch KPIs + Constraint Audit + 1-click Publish to active school timetable
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  Award,
  Building2,
  CheckCircle2,
  Cpu,
  Footprints,
  Layers,
  Play,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  DEFAULT_ACTIVITY_SLOT,
  SAUDI_HS_TRACKS_5,
  SAUDI_HS_TRACK_CODES,
  type ActivityScheduleMode,
  type DayPeriodCoord,
  type SaudiHsTrackCode,
} from "@shared/hs-tracks-solver-contracts";
import {
  ACTIVITY_SCHEDULE_MODE_LABELS_AR,
  SAUDI_SCHOOL_DAYS,
  TRACK_BADGE_STYLES,
  formatDayPeriodAr,
  formatPercentAr,
  formatSolverCount,
  formatSolverNumber,
  formatSolverText,
  getSolverFairnessTierStyle,
} from "./solver-formatters";
import type { SolverRunDetailView } from "./solver-ui-types";

export interface SolverGeneratorFormSubmission {
  titleAr: string;
  tracks: SaudiHsTrackCode[];
  classesPerTrack: number;
  activityMode: ActivityScheduleMode;
  activitySlot: DayPeriodCoord;
  includePlcGroups: boolean;
  includeCareCards: boolean;
  includeMakmalTeacher: boolean;
  optimizationBudgetMs: number;
  seed: number;
}

export interface SolverGeneratorTabProps {
  activeRun: SolverRunDetailView | null;
  activeCareCardsCount: number;
  numeralMode: NumeralMode;
  isSolving?: boolean;
  isPublishing?: boolean;
  adminForbiddenMessage?: string | null;
  onRunSolver: (input: SolverGeneratorFormSubmission) => void | Promise<void>;
  onPublishRun: (runId: number) => void | Promise<void>;
  onOpenKempeGrid?: (runId: number) => void;
}

export function SolverGeneratorTab({
  activeRun,
  activeCareCardsCount,
  numeralMode,
  isSolving = false,
  isPublishing = false,
  adminForbiddenMessage,
  onRunSolver,
  onPublishRun,
  onOpenKempeGrid,
}: SolverGeneratorTabProps) {
  const [titleAr, setTitleAr] = useState("جدول الثانوية المطورة (٥ مسارات) — الفصل الأول ١٤٤٨هـ");
  const [selectedTracks, setSelectedTracks] = useState<SaudiHsTrackCode[]>([...SAUDI_HS_TRACK_CODES]);
  const [classesPerTrack, setClassesPerTrack] = useState<number>(2);
  const [activityMode, setActivityMode] = useState<ActivityScheduleMode>("with_activity");
  const [activityDay, setActivityDay] = useState<number>(DEFAULT_ACTIVITY_SLOT.dayOfWeek);
  const [activityPeriod, setActivityPeriod] = useState<number>(DEFAULT_ACTIVITY_SLOT.periodIndex);
  const [includePlcGroups, setIncludePlcGroups] = useState<boolean>(true);
  const [includeCareCards, setIncludeCareCards] = useState<boolean>(true);
  const [includeMakmalTeacher, setIncludeMakmalTeacher] = useState<boolean>(true);
  const [optimizationBudgetMs, setOptimizationBudgetMs] = useState<number>(2200);
  const [seed, setSeed] = useState<number>(1448);

  const estimatedStats = useMemo(() => {
    const classCount = selectedTracks.length * classesPerTrack;
    const periodsPerClass = activityMode === "with_activity" ? 32 : 31;
    return {
      classCount,
      totalSlots: classCount * periodsPerClass,
      periodsPerClass,
    };
  }, [selectedTracks, classesPerTrack, activityMode]);

  const toggleTrack = (code: SaudiHsTrackCode) => {
    setSelectedTracks((prev) => {
      if (prev.includes(code)) {
        return prev.length > 1 ? prev.filter((item) => item !== code) : prev;
      }
      return [...prev, code];
    });
  };

  const handleLoadSamplePreset = (preset: "full_5_tracks" | "large_20_classes") => {
    setSelectedTracks([...SAUDI_HS_TRACK_CODES]);
    setClassesPerTrack(preset === "large_20_classes" ? 4 : 2);
    setActivityMode("with_activity");
    setActivityDay(DEFAULT_ACTIVITY_SLOT.dayOfWeek);
    setActivityPeriod(DEFAULT_ACTIVITY_SLOT.periodIndex);
    setIncludePlcGroups(true);
    setIncludeCareCards(true);
    setIncludeMakmalTeacher(true);
    setTitleAr(
      preset === "large_20_classes"
        ? "نموذج مدرسة ثانوية كبرى (٥ مسارات × ٤ شعب = ٢٠ شعبة)"
        : "نموذج مدرسة المسارات الـ ٥ المعتمد — ١٠ شعب",
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onRunSolver({
      titleAr: titleAr.trim() || "جدول المسارات الثانوية الشامل",
      tracks: selectedTracks,
      classesPerTrack,
      activityMode,
      activitySlot: { dayOfWeek: activityDay, periodIndex: activityPeriod },
      includePlcGroups,
      includeCareCards,
      includeMakmalTeacher,
      optimizationBudgetMs,
      seed,
    });
  };

  const fairnessScore = activeRun?.fairnessScore100 ?? 0;
  const fairnessTier = getSolverFairnessTierStyle(fairnessScore);
  const fairnessDimensions = activeRun?.fairnessReport?.dimensions ?? [];
  const floorMetrics = activeRun?.floorMetrics ?? null;

  return (
    <div className="space-y-6" data-testid="solver-generator-tab">
      {adminForbiddenMessage && (
        <div
          role="alert"
          data-testid="solver-admin-forbidden-alert"
          className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs leading-6 text-rose-950"
        >
          <p className="font-black">صلاحية تشغيل المولد الخوارزمي محصورة لمدير المدرسة أو الوكيل المعتمد</p>
          <p className="mt-1">{formatSolverText(adminForbiddenMessage, numeralMode)}</p>
        </div>
      )}

      {/* Configuration Form Card */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5"
        data-testid="solver-generator-form"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 min-w-0">
            <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-base font-black text-slate-950">
                إعداد المولد الخوارزمي لمسارات الثانوية الـ {formatSolverNumber(5, numeralMode)} (CSP + LNS)
              </h2>
              <p className="text-xs text-slate-600">
                توليد حتمي في خيط مستقل (<span className="font-mono font-bold">worker_threads</span>) يحترم القيود الصلبة، بطاقات الرعاية غير الطبية، مجتمعات التعلم المهني PLC، وخيار حصة النشاط KS-10.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="load-sample-5track-btn"
              onClick={() => handleLoadSamplePreset("full_5_tracks")}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#C8A24B]/50 bg-amber-50 px-3 text-xs font-black text-amber-950 transition hover:bg-amber-100"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#8A6110]" aria-hidden="true" />
              تحميل نموذج ٥ مسارات ({formatSolverNumber(10, numeralMode)} شعب)
            </button>
            <button
              type="button"
              data-testid="load-sample-20class-btn"
              onClick={() => handleLoadSamplePreset("large_20_classes")}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-black text-[#0D5C46] transition hover:bg-emerald-100"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              مدرسة كبرى ({formatSolverNumber(20, numeralMode)} شعبة)
            </button>
          </div>
        </div>

        {/* 1. Title & Scale Controls */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="block space-y-1.5 md:col-span-2">
            <span className="text-xs font-black text-slate-800">عنوان التشغيلة والجدول</span>
            <input
              type="text"
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              maxLength={200}
              required
              className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-black text-slate-800">
              عدد الشعب لكل مسار ({formatSolverCount(estimatedStats.classCount, "classroom", numeralMode)})
            </span>
            <select
              aria-label="عدد الشعب لكل مسار"
              data-testid="classes-per-track-select"
              value={classesPerTrack}
              onChange={(e) => setClassesPerTrack(Number(e.target.value))}
              className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            >
              <option value={1}>شعبة واحدة / مسار ({formatSolverNumber(selectedTracks.length, numeralMode)} شعب)</option>
              <option value={2}>شعبتان / مسار ({formatSolverNumber(selectedTracks.length * 2, numeralMode)} شعب)</option>
              <option value={3}>٣ شعب / مسار ({formatSolverNumber(selectedTracks.length * 3, numeralMode)} شعبة)</option>
              <option value={4}>٤ شعب / مسار ({formatSolverNumber(selectedTracks.length * 4, numeralMode)} شعبة)</option>
            </select>
          </label>
        </div>

        {/* 2. All 5 Official Saudi HS Tracks Selector */}
        <fieldset className="space-y-2.5" data-testid="hs-tracks-selector">
          <legend className="text-xs font-black text-slate-900">
            مسارات المرحلة الثانوية المفعّلة ({formatSolverCount(selectedTracks.length, "track", numeralMode)} من {formatSolverNumber(5, numeralMode)})
          </legend>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {SAUDI_HS_TRACKS_5.map((track) => {
              const checked = selectedTracks.includes(track.code);
              const style = TRACK_BADGE_STYLES[track.code];
              return (
                <button
                  key={track.code}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  data-testid={`track-toggle-${track.code}`}
                  onClick={() => toggleTrack(track.code)}
                  className={`flex flex-col items-start rounded-xl border p-3 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    checked
                      ? `${style.borderActive} ${style.bgActive} shadow-xs`
                      : "border-slate-200 bg-slate-50/70 opacity-75 hover:opacity-100"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className={`text-xs font-black ${checked ? style.accent : "text-slate-700"}`}>
                      {track.shortNameAr}
                    </span>
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-black ${
                        checked ? "bg-[#0D5C46] text-white" : "bg-slate-200 text-slate-500"
                      }`}
                    >
                      {checked ? "✓" : "+"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-bold text-slate-800">{track.nameAr}</p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {formatSolverCount(
                      activityMode === "with_activity"
                        ? track.withActivityWeeklyPeriods
                        : track.academicWeeklyPeriods,
                      "slot",
                      numeralMode,
                    )}{" "}
                    أسبوعيًا · {formatSolverNumber(track.subjects.length, numeralMode)} مواد
                  </p>
                </button>
              );
            })}
          </div>
          <details className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
            <summary className="cursor-pointer font-black text-[#0D5C46]">
              معاينة توزيع المواد الرسمية للمسارات المختارة ({formatSolverNumber(selectedTracks.length, numeralMode)} مسارات)
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
              {SAUDI_HS_TRACKS_5.filter((t) => selectedTracks.includes(t.code)).map((track) => (
                <div key={track.code} className="rounded-lg border border-slate-200 bg-white p-3">
                  <p className="font-black text-slate-900">{track.nameAr}</p>
                  <ul className="mt-1.5 space-y-1 text-[11px] text-slate-600">
                    {track.subjects.slice(0, 5).map((sub) => (
                      <li key={sub.code} className="flex items-center justify-between gap-2">
                        <span className="truncate">{sub.nameAr}</span>
                        <span className="shrink-0 font-bold text-[#0D5C46]">
                          {formatSolverCount(sub.weeklyPeriods, "slot", numeralMode)}
                        </span>
                      </li>
                    ))}
                    {track.subjects.length > 5 && (
                      <li className="text-[10px] font-bold text-slate-500">
                        + {formatSolverNumber(track.subjects.length - 5, numeralMode)} مواد إضافية معتمدة
                      </li>
                    )}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        </fieldset>

        {/* 3. KS-10 Activity Toggle + PLC / Care Cards / Makmal Options */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* KS-10 Activity Mode Box */}
          <div
            className="rounded-2xl border border-[#C8A24B]/35 bg-gradient-to-l from-amber-50/60 to-white p-4 space-y-3"
            data-testid="ks10-activity-mode-panel"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-slate-950">
                خيار حصة النشاط الموحدة (KS-10)
              </span>
              <span className="rounded-full bg-[#0D5C46]/10 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46]">
                {formatSolverCount(estimatedStats.periodsPerClass, "slot", numeralMode)} / شعبة
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="وضع حصة النشاط KS-10">
              {(["with_activity", "without_activity"] as const).map((mode) => {
                const isSelected = activityMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    data-testid={`activity-mode-${mode}`}
                    onClick={() => setActivityMode(mode)}
                    className={`min-h-11 rounded-xl border px-3 py-2 text-right text-xs font-black transition ${
                      isSelected
                        ? "border-[#0D5C46] bg-[#0D5C46] text-white shadow-xs"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {ACTIVITY_SCHEDULE_MODE_LABELS_AR[mode]}
                  </button>
                );
              })}
            </div>

            {activityMode === "with_activity" && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-700">يوم حصة النشاط</span>
                  <select
                    aria-label="يوم حصة النشاط"
                    value={activityDay}
                    onChange={(e) => setActivityDay(Number(e.target.value))}
                    className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-900"
                  >
                    {SAUDI_SCHOOL_DAYS.map((d) => (
                      <option key={d.dayOfWeek} value={d.dayOfWeek}>
                        {d.labelAr}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-700">رقم حصة النشاط</span>
                  <select
                    aria-label="رقم حصة النشاط"
                    value={activityPeriod}
                    onChange={(e) => setActivityPeriod(Number(e.target.value))}
                    className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-900"
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                      <option key={p} value={p}>
                        الحصة {formatSolverNumber(p, numeralMode)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>

          {/* PLC / Care Cards / LNS Budget Box */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <p className="text-xs font-black text-slate-950">
              تفريغ مجتمعات التعلم المهني (PLC) وبطاقات الرعاية ومعاملات LNS
            </p>
            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includePlcGroups}
                  onChange={(e) => setIncludePlcGroups(e.target.checked)}
                  data-testid="toggle-plc-carving"
                  className="h-4 w-4 rounded border-slate-300 text-[#0D5C46] focus:ring-[#0D5C46]"
                />
                <span className="font-bold text-slate-800">
                  تفريغ حصة مشتركة لمجتمعات التعلم المهني (PLC للرياضيات واللغة الإنجليزية)
                </span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCareCards}
                  onChange={(e) => setIncludeCareCards(e.target.checked)}
                  data-testid="toggle-care-cards"
                  className="h-4 w-4 rounded border-slate-300 text-[#0D5C46] focus:ring-[#0D5C46]"
                />
                <span className="font-bold text-slate-800">
                  تطبيق بطاقات الرعاية النشطة بالمدرسة ({formatSolverCount(activeCareCardsCount, "careCard", numeralMode)} مسجلة + بطاقات العينة غير الطبية)
                </span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeMakmalTeacher}
                  onChange={(e) => setIncludeMakmalTeacher(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#0D5C46] focus:ring-[#0D5C46]"
                />
                <span className="font-bold text-slate-800">
                  مراعاة أيام المعلم المكمّل (٣ أيام معتمدة في المدرسة)
                </span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-700">ميزانية تحسين LNS (مللي ثانية)</span>
                <select
                  aria-label="ميزانية تحسين LNS"
                  value={optimizationBudgetMs}
                  onChange={(e) => setOptimizationBudgetMs(Number(e.target.value))}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-900"
                >
                  <option value={1200}>سريع ({formatSolverNumber(1200, numeralMode)} ms)</option>
                  <option value={2200}>متوازن ({formatSolverNumber(2200, numeralMode)} ms)</option>
                  <option value={4500}>تحسين عميق ({formatSolverNumber(4500, numeralMode)} ms)</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-700">بذرة الحتمية (Seed)</span>
                <input
                  type="number"
                  min={1}
                  max={999999}
                  value={seed}
                  onChange={(e) => setSeed(Math.max(1, Number(e.target.value) || 1448))}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-900 tabular-nums"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Action Row */}
        <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-bold text-slate-800">
              <Building2 className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
              {formatSolverCount(estimatedStats.classCount, "classroom", numeralMode)}
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-bold text-slate-800">
              <Users className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
              حوالي {formatSolverCount(estimatedStats.totalSlots, "slot", numeralMode)} أسبوعيًا
            </span>
          </div>

          <button
            type="submit"
            disabled={isSolving}
            data-testid="run-5track-solver-btn"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-sm font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-60"
          >
            <Play className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isSolving
              ? "جارٍ بناء وتحسين الجدول (CSP + LNS)..."
              : "توليد الجدول الذكي للمسارات الـ ٥ الآن"}
          </button>
        </div>
      </form>

      {/* Active Run Results: 0–100 Justice Certificate + Floor Switches + Publish CTA */}
      {activeRun ? (
        <section
          className="space-y-5"
          data-testid="solver-active-run-results"
        >
          {/* Justice Certificate + Floor Switch + Publish Header */}
          <div className="rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46]/5 via-white to-amber-50/40 p-5 shadow-xs space-y-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-black ${fairnessTier.badgeClass}`}
                    data-testid="justice-certificate-tier-badge"
                  >
                    <Award className="h-3.5 w-3.5" aria-hidden="true" />
                    شهادة العدالة: {fairnessTier.labelAr}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-black ${
                      activeRun.hardConflictsCount === 0
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                        : "border-rose-300 bg-rose-50 text-rose-900"
                    }`}
                    data-testid="hard-conflicts-badge"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {formatSolverCount(activeRun.hardConflictsCount, "conflict", numeralMode)}
                  </span>
                  {activeRun.publishedTimetableId && (
                    <Link
                      href="/support/timing"
                      data-testid="published-timetable-link"
                      className="inline-flex items-center gap-1 rounded-full border border-[#0D5C46]/40 bg-[#0D5C46] px-3 py-1 text-xs font-black text-[#F3DFA2]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      معتمد ومنشور في SCH-TIMING (#{formatSolverNumber(activeRun.publishedTimetableId, numeralMode)})
                    </Link>
                  )}
                </div>

                <h3 className="text-lg font-black text-slate-950">
                  {formatSolverText(activeRun.titleAr, numeralMode)}
                </h3>
                <p className="text-xs text-slate-600">
                  {ACTIVITY_SCHEDULE_MODE_LABELS_AR[activeRun.activityMode]}
                  {activeRun.activityMode === "with_activity" && activeRun.activitySlot
                    ? ` (${formatDayPeriodAr(activeRun.activitySlot.dayOfWeek, activeRun.activitySlot.periodIndex, numeralMode)})`
                    : ""}{" "}
                  · زمن الحل: {formatSolverNumber(activeRun.elapsedMs, numeralMode)} ms
                </p>
              </div>

              {/* 1-Click Publish CTA */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onOpenKempeGrid && (
                  <button
                    type="button"
                    onClick={() => onOpenKempeGrid(activeRun.id)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-black text-slate-800 transition hover:bg-slate-50"
                  >
                    فتح شبكة التبديل Kempe
                  </button>
                )}
                <button
                  type="button"
                  disabled={isPublishing || activeRun.hardConflictsCount > 0}
                  data-testid="publish-solver-run-btn"
                  onClick={() => onPublishRun(activeRun.id)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#C8A24B] bg-[#C8A24B] px-5 text-xs font-black text-[#082C21] shadow-xs transition hover:bg-[#D7B35F] disabled:opacity-60"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {isPublishing
                    ? "جارٍ الاعتماد والنشر..."
                    : "اعتماد ونشر في جدول المدرسة النشط"}
                </button>
              </div>
            </div>

            {/* 4 Key KPI Cards (Justice Certificate /100 + Floor Switches + Slots + PLC) */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="solver-kpi-cards">
              <div className="rounded-2xl border border-emerald-200 bg-white p-4" data-testid="justice-certificate-score-card">
                <p className="text-xs font-bold text-slate-600">شهادة العدالة (Justice Certificate)</p>
                <p className="mt-1 text-3xl font-black text-[#0D5C46] tabular-nums">
                  {formatSolverNumber(activeRun.fairnessScore100, numeralMode)}
                  <span className="text-base font-bold text-slate-500">
                    /{formatSolverNumber(100, numeralMode)}
                  </span>
                </p>
                {activeRun.initialFairnessScore100 != null &&
                  activeRun.fairnessScore100 > activeRun.initialFairnessScore100 && (
                    <p className="mt-1 text-[11px] font-bold text-emerald-700">
                      تحسّن LNS: +{formatSolverNumber(
                        activeRun.fairnessScore100 - activeRun.initialFairnessScore100,
                        numeralMode,
                      )}{" "}
                      نقطة
                    </p>
                  )}
              </div>

              <div className="rounded-2xl border border-amber-200 bg-white p-4" data-testid="floor-switch-kpi-card">
                <div className="flex items-center justify-between gap-1">
                  <p className="text-xs font-bold text-slate-600">التنقل بين الأدوار</p>
                  <Footprints className="h-4 w-4 text-[#8A6110]" aria-hidden="true" />
                </div>
                <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums">
                  {formatSolverNumber(activeRun.floorSwitchesCount, numeralMode)}
                </p>
                <p className="mt-1 text-[11px] font-bold text-amber-800">
                  {floorMetrics
                    ? `خُفّض بنسبة ${formatPercentAr(floorMetrics.reductionPct, numeralMode)} · معدل ${formatSolverNumber(floorMetrics.avgSwitchesPerTeacher, numeralMode)}/معلم`
                    : formatSolverCount(activeRun.floorSwitchesCount, "floorSwitch", numeralMode)}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-bold text-slate-600">إجمالي الحصص المجدولة</p>
                <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums">
                  {formatSolverNumber(activeRun.slotCount, numeralMode)}
                </p>
                <p className="mt-1 text-[11px] font-bold text-slate-600">
                  {formatSolverCount(activeRun.classCount, "classroom", numeralMode)} ·{" "}
                  {formatSolverCount(activeRun.teacherCount, "teacher", numeralMode)}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-bold text-slate-600">تفريغ PLC والقيود الصلبة</p>
                <p className="mt-1 text-2xl font-black text-[#0D5C46] tabular-nums">
                  {formatSolverNumber(activeRun.plcSlots?.length ?? 0, numeralMode)}
                </p>
                <p className="mt-1 text-[11px] font-bold text-slate-600">
                  {activeRun.plcSlots && activeRun.plcSlots.length > 0
                    ? activeRun.plcSlots
                        .slice(0, 2)
                        .map((p) => `${p.nameAr.split("(")[0]?.trim()}`)
                        .join(" · ")
                    : "توزيع كامل بلا تعارضات"}
                </p>
              </div>
            </div>

            {/* 5-Dimension Justice Certificate Breakdown */}
            {fairnessDimensions.length > 0 && (
              <div className="space-y-2.5" data-testid="justice-dimensions-grid">
                <h4 className="text-xs font-black text-slate-900">
                  تفصيل محاور شهادة العدالة الـ {formatSolverNumber(fairnessDimensions.length, numeralMode)}
                </h4>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                  {fairnessDimensions.map((dim) => {
                    const pct = Math.min(100, Math.round((dim.score / Math.max(1, dim.maxScore)) * 100));
                    return (
                      <div key={dim.key} className="rounded-xl border border-slate-200 bg-white p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-black text-slate-800">{dim.labelAr}</span>
                          <span className="text-xs font-black text-[#0D5C46] tabular-nums">
                            {formatSolverNumber(dim.score, numeralMode)}/{formatSolverNumber(dim.maxScore, numeralMode)}
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${fairnessTier.barClass}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="mt-1.5 text-[11px] leading-5 text-slate-600">
                          {formatSolverText(dim.detailAr, numeralMode)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Constraint Audit & PLC Carved Slots */}
            {(activeRun.constraintAudit?.length || activeRun.plcSlots?.length) ? (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {activeRun.constraintAudit && activeRun.constraintAudit.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                    <h4 className="text-xs font-black text-slate-900">تقرير مطابقة القيود الصلبة والمرنة</h4>
                    <ul className="space-y-1.5 text-xs">
                      {activeRun.constraintAudit.map((item) => (
                        <li key={item.code} className="flex items-start justify-between gap-2 border-b border-slate-100 pb-1.5 last:border-none last:pb-0">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900">{item.labelAr}</p>
                            <p className="text-[11px] text-slate-600">{formatSolverText(item.detailAr, numeralMode)}</p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${
                              item.status === "satisfied"
                                ? "bg-emerald-100 text-emerald-900"
                                : item.status === "partial"
                                  ? "bg-amber-100 text-amber-950"
                                  : "bg-rose-100 text-rose-900"
                            }`}
                          >
                            {item.status === "satisfied" ? "مطابق ١٠٠٪" : item.status === "partial" ? "جزئي" : "تنبيه"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeRun.plcSlots && activeRun.plcSlots.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                    <h4 className="text-xs font-black text-slate-900">حصص مجتمعات التعلم المهني المفرّغة (PLC)</h4>
                    <ul className="space-y-2 text-xs">
                      {activeRun.plcSlots.map((plc) => (
                        <li
                          key={plc.groupId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-emerald-100 bg-emerald-50/50 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="font-black text-slate-900">{plc.nameAr}</p>
                            <p className="text-[11px] text-slate-600">
                              {formatSolverCount(plc.teacherKeys.length, "teacher", numeralMode)} مفرّغون معًا بلا تعارض
                            </p>
                          </div>
                          <span className="shrink-0 rounded-lg bg-[#0D5C46] px-2.5 py-1 text-[11px] font-black text-[#F3DFA2]">
                            {formatDayPeriodAr(plc.dayOfWeek, plc.periodIndex, numeralMode)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </section>
      ) : (
        <section
          className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600"
          data-testid="solver-empty-state"
        >
          <p className="font-black text-slate-900">
            اختر مسارات المرحلة الثانوية واضغط «توليد الجدول الذكي للمسارات الـ ٥» لبدء الخوارزمية
          </p>
          <p className="mt-1 text-xs">
            سيظهر هنا تقرير شهادة العدالة من {formatSolverNumber(100, numeralMode)}، ومؤشرات تقليل التنقل بين الأدوار، وزر النشر المباشر لجدول المدرسة النشط.
          </p>
        </section>
      )}
    </div>
  );
}

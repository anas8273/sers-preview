import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  BookOpenCheck,
  CalendarRange,
  CheckCircle2,
  Circle,
  Compass,
  FileDown,
  FolderOpen,
  GraduationCap,
  Loader2,
  Save,
  Sparkles,
  Target,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { downloadOrShareExportBlob } from "@/lib/pdf-export";
import { base64ToBlob } from "@/pages/account/privacy-utils";
import {
  formatArabicCount,
  formatNumeralString,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  computePlanProgress,
  generateQudratStudyPlan,
  getDomainsForTrack,
  MILESTONE_COUNT_FORMS,
  MINUTE_COUNT_FORMS,
  QUDRAT_TRACKS,
  QUESTION_COUNT_FORMS,
  WEEK_COUNT_FORMS,
  type QudratTrackId,
} from "@shared/qudrat-tahsili-bank";
import { QudratSkillHeatmap } from "@/components/teaching-tools/QudratSkillHeatmap";

const PHASE_BADGE_CLS = {
  foundation: "border-rose-200 bg-rose-50 text-rose-900",
  skill_building: "border-amber-200 bg-amber-50 text-amber-950",
  simulation: "border-sky-200 bg-sky-50 text-sky-900",
  final_review: "border-emerald-200 bg-emerald-50 text-emerald-900",
} as const;

export default function QudratTahsiliPage() {
  const { user } = useAuth();
  const [track, setTrack] = useState<QudratTrackId>("qudrat_both");
  const [baselineScore, setBaselineScore] = useState(65);
  const [targetScore, setTargetScore] = useState(88);
  const [weeklyHours, setWeeklyHours] = useState(8);
  const [durationWeeks, setDurationWeeks] = useState(8);
  const [studentLabel, setStudentLabel] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [educationDepartment, setEducationDepartment] = useState("");
  const [teacherName, setTeacherName] = useState("");
  const [principalTitleAr, setPrincipalTitleAr] = useState<"مدير المدرسة" | "مديرة المدرسة">(
    "مدير المدرسة",
  );
  const [principalName, setPrincipalName] = useState("");
  const [planTitle, setPlanTitle] = useState("");
  const [skillScores, setSkillScores] = useState<Record<string, number>>({});
  const [completedMilestones, setCompletedMilestones] = useState<string[]>([]);
  const [activeSavedPlanId, setActiveSavedPlanId] = useState<number | null>(null);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("western");

  const titleInputId = useId();
  const studentInputId = useId();
  const schoolInputId = useId();
  const deptInputId = useId();
  const baselineId = useId();
  const targetId = useId();
  const hoursId = useId();
  const weeksId = useId();

  useEffect(() => {
    document.title = "استوديو خطط القدرات والتحصيلي (قياس) | منصة سيرس SERS";
  }, []);

  const fmt = (raw: string | number) => formatNumeralString(raw, numeralMode);

  // Clean skillScores map to domains belonging to current track
  const activeDomainIds = useMemo(
    () => new Set(getDomainsForTrack(track).map(d => d.id)),
    [track],
  );

  const filteredSkillScores = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(skillScores)) {
      if (activeDomainIds.has(k)) out[k] = v;
    }
    return out;
  }, [skillScores, activeDomainIds]);

  const plan = useMemo(
    () =>
      generateQudratStudyPlan({
        track,
        baselineScore,
        targetScore,
        weeklyHours,
        durationWeeks,
        skillScores: filteredSkillScores,
        titleAr: planTitle.trim() || undefined,
        studentLabel: studentLabel.trim() || undefined,
        schoolName: schoolName.trim() || undefined,
      }),
    [
      track,
      baselineScore,
      targetScore,
      weeklyHours,
      durationWeeks,
      filteredSkillScores,
      planTitle,
      studentLabel,
      schoolName,
    ],
  );

  const progress = useMemo(
    () => computePlanProgress(plan, completedMilestones),
    [plan, completedMilestones],
  );

  const savedPlansQuery = trpc.teachingTools.qudrat.listPlans.useQuery(undefined, {
    enabled: Boolean(user),
    retry: false,
  });

  const savePlanMutation = trpc.teachingTools.qudrat.savePlan.useMutation({
    onSuccess: saved => {
      setActiveSavedPlanId(saved.id);
      setCompletedMilestones(saved.completedMilestones);
      void savedPlansQuery.refetch();
      toast.success(`تم حفظ الخطة «${saved.title}» بنجاح.`);
    },
    onError: error => toast.error(error.message || "تعذر حفظ الخطة."),
  });

  const deletePlanMutation = trpc.teachingTools.qudrat.deletePlan.useMutation({
    onSuccess: ({ planId }) => {
      if (activeSavedPlanId === planId) setActiveSavedPlanId(null);
      void savedPlansQuery.refetch();
      toast.success("تم حذف الخطة المحفوظة.");
    },
    onError: error => toast.error(error.message || "تعذر حذف الخطة."),
  });

  const toggleMilestoneMutation = trpc.teachingTools.qudrat.toggleMilestone.useMutation({
    onSuccess: res => {
      setCompletedMilestones(res.completedMilestones);
    },
    onError: error => toast.error(error.message || "تعذر مزامنة حالة المهمة."),
  });

  const exportPdfMutation = trpc.teachingTools.qudrat.exportPlanPdf.useMutation({
    onSuccess: async result => {
      await downloadOrShareExportBlob(
        base64ToBlob(result.base64, result.mimeType),
        result.filename,
        { preferShare: false },
      );
      toast.success("تم تجهيز ملف خطة القدرات والتحصيلي بصيغة PDF للطباعة.");
    },
    onError: error => toast.error(error.message || "تعذر تصدير ملف PDF."),
  });

  function handleToggleMilestone(milestoneId: string) {
    const exists = completedMilestones.includes(milestoneId);
    const next = exists
      ? completedMilestones.filter(id => id !== milestoneId)
      : [...completedMilestones, milestoneId];
    setCompletedMilestones(next);

    if (user && activeSavedPlanId !== null) {
      toggleMilestoneMutation.mutate({
        planId: activeSavedPlanId,
        milestoneId,
        completed: !exists,
      });
    }
  }

  function handleSavePlan() {
    if (!user) {
      toast.info("سجّل الدخول لحفظ خطط القدرات والتحصيلي ومتابعة الإنجاز سحابيًا.");
      return;
    }
    savePlanMutation.mutate({
      planId: activeSavedPlanId ?? undefined,
      track,
      baselineScore,
      targetScore,
      weeklyHours,
      durationWeeks,
      skillScores: filteredSkillScores,
      titleAr: planTitle.trim() || undefined,
      studentLabel: studentLabel.trim() || undefined,
      schoolName: schoolName.trim() || undefined,
      completedMilestones,
    });
  }

  function handleExportPdf() {
    exportPdfMutation.mutate({
      planId: user && activeSavedPlanId !== null ? activeSavedPlanId : undefined,
      draft:
        user && activeSavedPlanId !== null
          ? undefined
          : {
              track,
              baselineScore,
              targetScore,
              weeklyHours,
              durationWeeks,
              skillScores: filteredSkillScores,
              titleAr: planTitle.trim() || undefined,
              studentLabel: studentLabel.trim() || undefined,
              schoolName: schoolName.trim() || undefined,
            },
      completedMilestones,
      educationDepartment: educationDepartment.trim() || undefined,
      teacherName: teacherName.trim() || undefined,
      principalTitleAr,
      principalName: principalName.trim() || undefined,
      numeralMode,
      themeId: "diriyah-emerald",
    });
  }

  function handleLoadSavedPlan(saved: NonNullable<typeof savedPlansQuery.data>[number]) {
    setActiveSavedPlanId(saved.id);
    setTrack(saved.track);
    setBaselineScore(saved.baselineScore);
    setTargetScore(saved.targetScore);
    setWeeklyHours(saved.weeklyHours);
    setDurationWeeks(saved.durationWeeks);
    setPlanTitle(saved.title);
    setStudentLabel(saved.studentLabel ?? "");
    setSchoolName(saved.schoolName ?? "");
    const restoredScores: Record<string, number> = {};
    for (const gap of saved.plan.readiness.skillGaps) {
      restoredScores[gap.domainId] = gap.currentScore;
    }
    setSkillScores(restoredScores);
    setCompletedMilestones(saved.completedMilestones);
    toast.success(`تم تحميل الخطة «${saved.title}».`);
  }

  function handleNewPlan() {
    setActiveSavedPlanId(null);
    setPlanTitle("");
    setCompletedMilestones([]);
    setSkillScores({});
    toast.info("تمت تهيئة خطة جديدة.");
  }

  const completedSet = useMemo(() => new Set(completedMilestones), [completedMilestones]);

  return (
    <main
      dir="rtl"
      data-testid="qudrat-tahsili-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pt-16 pb-20 sm:px-6 lg:py-8"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Emerald/Gold Header */}
        <header className="rounded-3xl border border-[#C8A24B]/35 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                برنامج التأهيل لاختبارات قياس السعودية
              </span>
              <h1 className="mt-3 text-2xl font-black sm:text-3xl">
                استوديو خطط القدرات العامة والتحصيلي
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-7 text-emerald-50/90">
                شخّص فجوات المهارات الكميّة واللفظية أو مواد التحصيلي العلمي، وابنِ خطة تدريبية من 4 إلى 12 أسبوعًا بتدريبات علاجية موقّتة وقائمة إنجاز تفاعلية قابلة للطباعة بصيغة PDF.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 md:shrink-0">
              <button
                type="button"
                onClick={() =>
                  setNumeralMode(prev => (prev === "western" ? "arabic_indic" : "western"))
                }
                aria-label="تبديل نمط الأرقام بين ١٢٣ و 123"
                className="inline-flex min-h-11 items-center rounded-xl border border-white/25 bg-white/10 px-3.5 text-sm font-extrabold text-white transition hover:bg-white/20"
              >
                {numeralMode === "western" ? "١٢٣ ⇄ 123" : "123 ⇄ ١٢٣"}
              </button>
              <button
                type="button"
                data-testid="qudrat-save-plan-btn"
                disabled={savePlanMutation.isPending}
                onClick={handleSavePlan}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#F3DFA2]/50 bg-[#C8A24B] px-4 text-sm font-black text-slate-950 transition hover:bg-[#D5B25E] disabled:opacity-50"
              >
                {savePlanMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <Save className="h-4 w-4" aria-hidden="true" />
                )}
                {activeSavedPlanId ? "تحديث الخطة" : "حفظ الخطة"}
              </button>
              <button
                type="button"
                data-testid="qudrat-export-pdf-btn"
                disabled={exportPdfMutation.isPending}
                onClick={handleExportPdf}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-black text-[#0D5C46] transition hover:bg-emerald-50 disabled:opacity-50"
              >
                {exportPdfMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <FileDown className="h-4 w-4" aria-hidden="true" />
                )}
                تصدير PDF للطباعة
              </button>
            </div>
          </div>

          <nav
            aria-label="التنقل بين أدوات التدريس"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/teaching/class-tools"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              أدوات الحصة للسبورة الذكية
            </Link>
            <Link
              href="/teaching/omr"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              التصحيح الآلي المحلي OMR
            </Link>
            <Link
              href="/studio"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              العودة إلى استوديو المعلم
            </Link>
          </nav>
        </header>

        {/* Main 2-Column Layout */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-6">
            {/* Step 1: Track & Score Settings */}
            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                  <Compass className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                  إعداد المسار والهدف التدريبي
                </h2>
                {activeSavedPlanId ? (
                  <button
                    type="button"
                    onClick={handleNewPlan}
                    className="text-xs font-extrabold text-[#0D5C46] underline hover:text-[#0A4A38]"
                  >
                    + بدء خطة جديدة
                  </button>
                ) : null}
              </div>

              {/* Track Selector Cards */}
              <fieldset className="mt-4">
                <legend className="text-sm font-bold text-slate-800">اختر مسار الاختبار:</legend>
                <div className="mt-2 grid gap-3 sm:grid-cols-2" role="radiogroup">
                  {QUDRAT_TRACKS.map(t => {
                    const selected = track === t.id;
                    return (
                      <label
                        key={t.id}
                        className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-4 text-sm transition ${
                          selected
                            ? "border-[#0D5C46] bg-[#0D5C46]/6 ring-2 ring-[#0D5C46]/25"
                            : "border-slate-200 bg-[#F8FAF9] hover:border-slate-300"
                        }`}
                      >
                        <span className="flex items-center gap-2 font-extrabold text-slate-900">
                          <input
                            type="radio"
                            name="qudrat-track"
                            value={t.id}
                            checked={selected}
                            data-testid={`qudrat-track-${t.id}`}
                            onChange={() => setTrack(t.id)}
                            className="accent-[#0D5C46]"
                          />
                          {t.titleAr}
                        </span>
                        <span className="text-xs leading-6 text-slate-600">{t.subtitleAr}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {/* Numeric Sliders / Inputs */}
              <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5">
                  <label htmlFor={baselineId} className="block text-xs font-extrabold text-slate-700">
                    الدرجة الحالية (%)
                  </label>
                  <input
                    id={baselineId}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100}
                    data-testid="qudrat-baseline-input"
                    value={baselineScore}
                    onChange={e => setBaselineScore(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
                    className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-black tabular-nums"
                  />
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5">
                  <label htmlFor={targetId} className="block text-xs font-extrabold text-slate-700">
                    الدرجة المستهدفة (%)
                  </label>
                  <input
                    id={targetId}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={100}
                    data-testid="qudrat-target-input"
                    value={targetScore}
                    onChange={e => setTargetScore(Math.min(100, Math.max(1, Number(e.target.value) || 1)))}
                    className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-black tabular-nums"
                  />
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5">
                  <label htmlFor={hoursId} className="block text-xs font-extrabold text-slate-700">
                    ساعات التدريب أسبوعيًا
                  </label>
                  <input
                    id={hoursId}
                    type="number"
                    inputMode="numeric"
                    min={2}
                    max={35}
                    data-testid="qudrat-hours-input"
                    value={weeklyHours}
                    onChange={e => setWeeklyHours(Math.min(35, Math.max(2, Number(e.target.value) || 2)))}
                    className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-black tabular-nums"
                  />
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5">
                  <label htmlFor={weeksId} className="block text-xs font-extrabold text-slate-700">
                    مدة الخطة (4–12 أسبوعًا)
                  </label>
                  <select
                    id={weeksId}
                    data-testid="qudrat-weeks-select"
                    value={durationWeeks}
                    onChange={e => setDurationWeeks(Number(e.target.value))}
                    className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-bold"
                  >
                    {[4, 5, 6, 7, 8, 9, 10, 11, 12].map(w => (
                      <option key={w} value={w}>
                        {formatArabicCount(w, WEEK_COUNT_FORMS, numeralMode)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional School / Print Metadata */}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={titleInputId} className="block text-xs font-bold text-slate-700">
                    عنوان الخطة (اختياري)
                  </label>
                  <input
                    id={titleInputId}
                    type="text"
                    maxLength={160}
                    value={planTitle}
                    onChange={e => setPlanTitle(e.target.value)}
                    placeholder={plan.titleAr}
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
                <div>
                  <label htmlFor={studentInputId} className="block text-xs font-bold text-slate-700">
                    اسم الطالب أو الشعبة (اختياري)
                  </label>
                  <input
                    id={studentInputId}
                    type="text"
                    maxLength={120}
                    value={studentLabel}
                    onChange={e => setStudentLabel(e.target.value)}
                    placeholder="مثال: شعبة ثالث ثانوي / علمي 1"
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
                <div>
                  <label htmlFor={schoolInputId} className="block text-xs font-bold text-slate-700">
                    اسم المدرسة (للطباعة PDF)
                  </label>
                  <input
                    id={schoolInputId}
                    type="text"
                    maxLength={160}
                    value={schoolName}
                    onChange={e => setSchoolName(e.target.value)}
                    placeholder="مثال: ثانوية الملك عبدالعزيز"
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
                <div>
                  <label htmlFor={deptInputId} className="block text-xs font-bold text-slate-700">
                    إدارة التعليم (اختياري)
                  </label>
                  <input
                    id={deptInputId}
                    type="text"
                    maxLength={120}
                    value={educationDepartment}
                    onChange={e => setEducationDepartment(e.target.value)}
                    placeholder="مثال: إدارة تعليم الرياض"
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
              </div>
            </section>

            {/* Step 2: Diagnostic Readiness KPIs */}
            <section
              data-testid="qudrat-readiness-summary"
              className="rounded-3xl border border-[#C8A24B]/40 bg-white p-5 shadow-xs sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900">
                  <Target className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                  مؤشر الجاهزية التشخيصي
                </h2>
                <span className="rounded-full border border-[#0D5C46]/25 bg-[#0D5C46]/10 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
                  {plan.readiness.readinessLabelAr}
                </span>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 text-center">
                  <p className="text-xs font-bold text-slate-600">الفجوة المطلوبة</p>
                  <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums">
                    +{fmt(plan.readiness.scoreGap)}
                  </p>
                  <p className="text-xs text-slate-500">
                    من {fmt(plan.readiness.baselineScore)}% إلى {fmt(plan.readiness.targetScore)}%
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 text-center">
                  <p className="text-xs font-bold text-slate-600">الدرجة المتوقعة</p>
                  <p className="mt-1 text-2xl font-black text-[#0D5C46] tabular-nums">
                    {fmt(plan.readiness.projectedScore)}%
                  </p>
                  <p className="text-xs text-slate-500">
                    بناءً على {formatArabicCount(plan.readiness.totalStudyHours, "hour", numeralMode)}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 text-center">
                  <p className="text-xs font-bold text-slate-600">نسبة تغطية الجاهزية</p>
                  <p className="mt-1 text-2xl font-black text-[#7A5B1A] tabular-nums">
                    {fmt(plan.readiness.readinessPercent)}%
                  </p>
                  <p className="text-xs text-slate-500">
                    التقدير المثالي {formatArabicCount(plan.readiness.requiredHoursEstimate, "hour", numeralMode)}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 text-center">
                  <p className="text-xs font-bold text-slate-600">إنجاز المهام</p>
                  <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums">
                    {fmt(progress.percent)}%
                  </p>
                  <p className="text-xs text-slate-500">
                    {fmt(progress.completedCount)} من {formatArabicCount(progress.totalCount, MILESTONE_COUNT_FORMS, numeralMode)}
                  </p>
                </div>
              </div>

              <p className="mt-4 rounded-2xl border border-emerald-200/70 bg-emerald-50/50 p-3.5 text-sm leading-7 text-emerald-950">
                <Sparkles className="ml-1.5 inline h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                {plan.readiness.readinessAdviceAr}
              </p>
            </section>

            {/* Step 3: Skill Gap Heatmap */}
            <QudratSkillHeatmap
              skillGaps={plan.readiness.skillGaps}
              onSkillScoreChange={(domainId, score) =>
                setSkillScores(prev => ({ ...prev, [domainId]: score }))
              }
              numeralMode={numeralMode}
            />

            {/* Step 4: Week-by-Week Interactive Checklist & Remedial Drills */}
            <section className="space-y-4" aria-label="الخطة الأسبوعية التفاعلية">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900 sm:text-xl">
                  <CalendarRange className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                  الخطة الأسبوعية التفاعلية ({formatArabicCount(plan.weeks.length, WEEK_COUNT_FORMS, numeralMode)})
                </h2>
                <span className="text-xs font-bold text-slate-600 tabular-nums">
                  إجمالي التدريب: {formatArabicCount(plan.totalPracticeQuestions, QUESTION_COUNT_FORMS, numeralMode)}
                </span>
              </div>

              <div data-testid="qudrat-weeks-list" className="space-y-4">
                {plan.weeks.map(week => {
                  const wp = progress.perWeek[week.weekNumber] ?? {
                    completed: 0,
                    total: week.milestones.length,
                  };
                  return (
                    <article
                      key={week.weekNumber}
                      className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs"
                    >
                      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex h-9 items-center rounded-xl bg-[#0D5C46] px-3 text-sm font-black text-white tabular-nums">
                            الأسبوع {fmt(week.weekNumber)}
                          </span>
                          <span
                            className={`rounded-full border px-3 py-1 text-xs font-extrabold ${PHASE_BADGE_CLS[week.phaseId]}`}
                          >
                            {week.phaseLabelAr}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-600 tabular-nums">
                          <span>
                            {formatArabicCount(week.weeklyHours, "hour", numeralMode)} ·{" "}
                            {formatArabicCount(week.targetPracticeQuestions, QUESTION_COUNT_FORMS, numeralMode)}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-900">
                            <bdi dir="ltr">
                              {fmt(wp.completed)} / {fmt(wp.total)}
                            </bdi>
                          </span>
                        </div>
                      </header>

                      {/* Focus Domains */}
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-slate-500">المهارات المستهدفة:</span>
                        {week.focusDomains.map(dom => (
                          <span
                            key={dom.id}
                            className="rounded-full border border-[#C8A24B]/45 bg-[#C8A24B]/12 px-2.5 py-0.5 font-extrabold text-[#7A5B1A]"
                          >
                            {dom.titleAr}
                          </span>
                        ))}
                      </div>

                      {/* Interactive Milestones Checklist */}
                      <ul className="mt-4 space-y-2">
                        {week.milestones.map(m => {
                          const checked = completedSet.has(m.id);
                          return (
                            <li key={m.id}>
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                data-testid={`milestone-toggle-${m.id}`}
                                onClick={() => handleToggleMilestone(m.id)}
                                className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-right text-sm transition ${
                                  checked
                                    ? "border-emerald-300 bg-emerald-50/70 text-emerald-950"
                                    : "border-slate-200 bg-[#F8FAF9] text-slate-800 hover:border-[#0D5C46]/50"
                                }`}
                              >
                                <span className="flex items-center gap-2.5 font-bold">
                                  {checked ? (
                                    <CheckCircle2
                                      className="h-5 w-5 shrink-0 text-[#0D5C46]"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Circle
                                      className="h-5 w-5 shrink-0 text-slate-400"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className={checked ? "line-through opacity-80" : ""}>
                                    {m.titleAr}
                                  </span>
                                </span>
                                <span className="shrink-0 text-xs font-bold text-slate-500 tabular-nums">
                                  {formatArabicCount(m.estimatedMinutes, MINUTE_COUNT_FORMS, numeralMode)}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>

                      {/* Targeted Remedial Exercises */}
                      {week.remedialExercises.length > 0 ? (
                        <div className="mt-4 rounded-2xl border border-[#0D5C46]/15 bg-[#F8FAF9] p-3.5">
                          <p className="flex items-center gap-1.5 text-xs font-extrabold text-[#0D5C46]">
                            <BookOpenCheck className="h-4 w-4" aria-hidden="true" />
                            تدريب علاجي موصى به لهذا الأسبوع:
                          </p>
                          <div className="mt-2 space-y-2">
                            {week.remedialExercises.map(ex => (
                              <div key={ex.id} className="text-xs leading-6 text-slate-700">
                                <strong className="text-slate-900">{ex.titleAr}:</strong> {ex.promptAr}{" "}
                                <span className="text-[#0D5C46]">({ex.strategyAr})</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Sidebar: Print Signers & Saved Plans */}
          <aside className="space-y-5" aria-label="الاعتماد والخطط المحفوظة">
            {/* School Signers for Official PDF */}
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-base font-extrabold text-slate-900">
                بيانات الاعتماد للطباعة (A4 PDF)
              </h2>
              <div className="mt-3 space-y-3">
                <label className="block text-xs font-bold text-slate-700">
                  المعلم المشرف / المرشد الأكاديمي
                  <input
                    type="text"
                    maxLength={120}
                    value={teacherName}
                    onChange={e => setTeacherName(e.target.value)}
                    placeholder="مثال: أ. خالد العتيبي"
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
                  />
                </label>
                <label className="block text-xs font-bold text-slate-700">
                  صفة الاعتماد المدرسي
                  <select
                    value={principalTitleAr}
                    onChange={e =>
                      setPrincipalTitleAr(e.target.value as "مدير المدرسة" | "مديرة المدرسة")
                    }
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
                  >
                    <option value="مدير المدرسة">مدير المدرسة</option>
                    <option value="مديرة المدرسة">مديرة المدرسة</option>
                  </select>
                </label>
                <label className="block text-xs font-bold text-slate-700">
                  اسم {principalTitleAr} (اختياري)
                  <input
                    type="text"
                    maxLength={120}
                    value={principalName}
                    onChange={e => setPrincipalName(e.target.value)}
                    placeholder="مثال: أ. فهد السالم"
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
                  />
                </label>
              </div>
            </div>

            {/* Saved Plans List */}
            <div className="rounded-3xl border border-[#C8A24B]/35 bg-white p-5 shadow-xs">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                <FolderOpen className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                خططي المحفوظة
              </h2>

              {!user ? (
                <p className="mt-3 text-sm leading-6 text-slate-600">
                  يمكنك بناء الخطة وتصديرها فورًا بصيغة PDF، أو{" "}
                  <Link href="/login?returnTo=/teaching/qudrat" className="font-extrabold text-[#0D5C46] underline">
                    تسجيل الدخول
                  </Link>{" "}
                  لحفظ خططك ومتابعة تقدم الأسابيع سحابيًا.
                </p>
              ) : savedPlansQuery.isLoading ? (
                <p className="mt-3 text-sm text-slate-500">جارٍ تحميل الخطط المحفوظة...</p>
              ) : (savedPlansQuery.data?.length ?? 0) === 0 ? (
                <p className="mt-3 text-sm text-slate-500">
                  لا توجد خطط محفوظة بعد. اضغط «حفظ الخطة» للاحتفاظ بها هنا.
                </p>
              ) : (
                <ul className="mt-3 space-y-2.5">
                  {savedPlansQuery.data!.map(saved => {
                    const isCurrent = activeSavedPlanId === saved.id;
                    return (
                      <li
                        key={saved.id}
                        className={`rounded-2xl border p-3 transition ${
                          isCurrent
                            ? "border-[#0D5C46] bg-[#0D5C46]/6"
                            : "border-slate-200 bg-[#F8FAF9]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleLoadSavedPlan(saved)}
                            className="min-w-0 flex-1 text-right"
                          >
                            <p className="truncate text-sm font-extrabold text-slate-900">
                              {saved.title}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                              {fmt(saved.baselineScore)}% ← {fmt(saved.targetScore)}% · إنجاز{" "}
                              {fmt(saved.progress.percent)}%
                            </p>
                          </button>
                          <button
                            type="button"
                            aria-label={`حذف خطة ${saved.title}`}
                            disabled={deletePlanMutation.isPending}
                            onClick={() => deletePlanMutation.mutate({ planId: saved.id })}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-rose-700 transition hover:bg-rose-50"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}

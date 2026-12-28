/**
 * SERS v8.1-S10b — Pure SSR-Safe 30-Minute School Setup Wizard View (`/account/setup-wizard`)
 *
 * Interactive 6-step RTL stepper with live progress %, estimated minutes remaining,
 * school quick-start bootstrap profile controls, and direct links into:
 * Timing (`/support/timing`), Health QR (`/support/health`), Roles (`/account`),
 * PDPL / AI Opt-Out (`/support/ai-knowledge`), and ETEC Baseline (`/self-evaluation`).
 */
import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  Rocket,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SETUP_WIZARD_STEP_DEFINITIONS_6,
  formatCommerceCount,
  formatCommerceNumber,
  formatCommerceText,
} from "./launch-commerce-formatters";
import type {
  SetupWizardStateView,
  SetupWizardStepId,
} from "./launch-commerce-ui-types";

export interface SchoolSetupWizardViewProps {
  state: SetupWizardStateView;
  numeralMode: NumeralMode;
  completingStepId?: SetupWizardStepId | null;
  isBootstrapping?: boolean;
  onCompleteStep: (input: {
    stepId: SetupWizardStepId;
    noteAr?: string;
  }) => void | Promise<void>;
  onBootstrapQuickStart: (input: {
    schoolStage: string;
    complexModeEnabled: boolean;
    schoolGenderMode: string;
    calendarRegion: string;
    cityId: string;
  }) => void | Promise<void>;
}

const SCHOOL_STAGE_OPTIONS = [
  { value: "primary", labelAr: "المرحلة الابتدائية" },
  { value: "intermediate", labelAr: "المرحلة المتوسطة" },
  { value: "secondary", labelAr: "المرحلة الثانوية (المسارات)" },
  { value: "kg", labelAr: "الطفولة المبكرة / رياض الأطفال" },
  { value: "complex", labelAr: "مجمّع تعليمي (3 مراحل)" },
] as const;

const GENDER_MODE_OPTIONS = [
  { value: "boys", labelAr: "مدرسة بنين" },
  { value: "girls", labelAr: "مدرسة بنات" },
  { value: "early_childhood", labelAr: "طفولة مبكرة" },
] as const;

const CALENDAR_REGION_OPTIONS = [
  { value: "general_kingdom", labelAr: "المسار العام (المملكة)" },
  { value: "western_makkah_madinah_jeddah_taif", labelAr: "مسار مكة المكرمة والمدينة المنورة" },
] as const;

const CITY_OPTIONS = [
  { value: "riyadh", labelAr: "الرياض" },
  { value: "jeddah", labelAr: "جدة" },
  { value: "makkah", labelAr: "مكة المكرمة" },
  { value: "madinah", labelAr: "المدينة المنورة" },
  { value: "dammam", labelAr: "الدمام" },
  { value: "abha", labelAr: "أبها" },
  { value: "tabuk", labelAr: "تبوك" },
  { value: "qassim", labelAr: "القصيم" },
] as const;

export function SchoolSetupWizardView({
  state,
  numeralMode,
  completingStepId = null,
  isBootstrapping = false,
  onCompleteStep,
  onBootstrapQuickStart,
}: SchoolSetupWizardViewProps) {
  const firstIncomplete =
    SETUP_WIZARD_STEP_DEFINITIONS_6.find((step) => !state.completedSteps.includes(step.id))?.id ??
    SETUP_WIZARD_STEP_DEFINITIONS_6[0]!.id;

  const [activeStepId, setActiveStepId] = useState<SetupWizardStepId>(firstIncomplete);
  const [stepNote, setStepNote] = useState("");
  const [schoolStage, setSchoolStage] = useState(state.schoolStage || "primary");
  const [complexModeEnabled, setComplexModeEnabled] = useState(state.complexModeEnabled);
  const [schoolGenderMode, setSchoolGenderMode] = useState(state.schoolGenderMode || "boys");
  const [calendarRegion, setCalendarRegion] = useState(state.calendarRegion || "general_kingdom");
  const [cityId, setCityId] = useState(state.cityId || "riyadh");

  const activeIndex = SETUP_WIZARD_STEP_DEFINITIONS_6.findIndex((s) => s.id === activeStepId);
  const currentStep = SETUP_WIZARD_STEP_DEFINITIONS_6[activeIndex] ?? SETUP_WIZARD_STEP_DEFINITIONS_6[0]!;
  const isCurrentCompleted = state.completedSteps.includes(currentStep.id);
  const completedCount = state.completedSteps.length;
  const totalSteps = SETUP_WIZARD_STEP_DEFINITIONS_6.length;

  const handleBootstrapSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await onBootstrapQuickStart({
      schoolStage,
      complexModeEnabled,
      schoolGenderMode,
      calendarRegion,
      cityId,
    });
  };

  return (
    <div className="space-y-6" data-testid="school-setup-wizard-view">
      {/* Live Progress Card */}
      <section
        aria-labelledby="setup-wizard-progress-heading"
        data-testid="setup-wizard-progress-card"
        className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <h2
              id="setup-wizard-progress-heading"
              className="text-lg font-black text-[#063330] sm:text-xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              نسبة الجاهزية الفورية لمدرسة {state.organizationNameAr}
            </h2>
            <p className="mt-1 text-xs text-[#2D4541]">
              أنجزت{" "}
              <strong>{formatCommerceCount(completedCount, "step", numeralMode)}</strong> من أصل{" "}
              <strong>{formatCommerceCount(totalSteps, "step", numeralMode)}</strong> · الوقت المقدر المتبقي:{" "}
              <strong data-testid="setup-wizard-remaining-minutes" className="text-[#0D5C46]">
                {formatCommerceCount(state.estimatedMinutesRemaining, "minute", numeralMode)}
              </strong>{" "}
              من {formatCommerceCount(state.totalEstimatedMinutes || 30, "minute", numeralMode)}.
            </p>
          </div>
          <div className="flex items-center gap-3 md:shrink-0">
            <div
              data-testid="setup-wizard-percent-badge"
              className="rounded-2xl border border-[#C8A24B]/60 bg-[#FFFBEB] px-4 py-2 text-center"
            >
              <span className="block text-2xl font-black text-[#063330]">
                {formatCommerceNumber(state.completionPercent, numeralMode)}%
              </span>
              <span className="text-[10px] font-bold text-[#735208]">مكتمل</span>
            </div>
          </div>
        </div>

        <div
          role="progressbar"
          aria-label="نسبة إنجاز معالج تأسيس المدرسة"
          aria-valuenow={state.completionPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-4 h-3 w-full overflow-hidden rounded-full bg-slate-100"
        >
          <div
            className="h-full rounded-full bg-gradient-to-l from-[#0D5C46] via-[#0F766E] to-[#C8A24B] transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, state.completionPercent))}%` }}
          />
        </div>
      </section>

      {/* Interactive 6-Step RTL Stepper */}
      <nav
        aria-label="خطوات معالج تأسيس المدرسة في 30 دقيقة"
        data-testid="setup-wizard-stepper"
        className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
      >
        {SETUP_WIZARD_STEP_DEFINITIONS_6.map((step) => {
          const isDone = state.completedSteps.includes(step.id);
          const isActive = step.id === currentStep.id;
          return (
            <button
              key={step.id}
              type="button"
              data-testid={`setup-wizard-step-btn-${step.id}`}
              aria-current={isActive ? "step" : undefined}
              onClick={() => setActiveStepId(step.id)}
              className={`flex items-start gap-3 rounded-2xl border p-3.5 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                isActive
                  ? "border-[#0D5C46] bg-[#F4FBF7] ring-2 ring-[#0D5C46]/20"
                  : isDone
                    ? "border-emerald-200 bg-white hover:bg-emerald-50/40"
                    : "border-slate-200 bg-white hover:border-[#B7CEB8]"
              }`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-black ${
                  isDone
                    ? "bg-[#0D5C46] text-white"
                    : isActive
                      ? "bg-[#C8A24B] text-[#1A1404]"
                      : "bg-slate-100 text-slate-700"
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  formatCommerceNumber(step.stepNumber, numeralMode)
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-black text-[#063330]">
                  {formatCommerceText(step.titleAr, numeralMode)}
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {formatCommerceCount(step.estimatedMinutes, "minute", numeralMode)} ·{" "}
                  <span className={isDone ? "font-bold text-[#0D5C46]" : ""}>
                    {isDone ? "مكتملة" : "قيد الإنجاز"}
                  </span>
                </p>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Active Step Workspace Card */}
      <section
        aria-labelledby="active-step-heading"
        data-testid={`setup-wizard-panel-${currentStep.id}`}
        className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#063330] px-3 py-1 text-[11px] font-extrabold text-[#F3DFA2]">
              الخطوة {formatCommerceNumber(currentStep.stepNumber, numeralMode)} من{" "}
              {formatCommerceNumber(totalSteps, numeralMode)} ·{" "}
              {formatCommerceCount(currentStep.estimatedMinutes, "minute", numeralMode)}
            </span>
            <h3
              id="active-step-heading"
              className="mt-2.5 text-xl font-black text-[#063330]"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              {formatCommerceText(currentStep.titleAr, numeralMode)}
            </h3>
            <p className="mt-1 text-xs leading-6 text-[#2D4541]">
              {formatCommerceText(currentStep.descriptionAr, numeralMode)}
            </p>
          </div>
          {isCurrentCompleted && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-extrabold text-emerald-900">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              تم إنجاز هذه الخطوة
            </span>
          )}
        </div>

        <ul className="mt-4 space-y-2 rounded-2xl border border-[#B7CEB8]/60 bg-[#F6F9F4] p-4 text-xs text-[#0C1F1D]">
          {currentStep.highlightsAr.map((hl, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#735208]" aria-hidden="true" />
              <span>{formatCommerceText(hl, numeralMode)}</span>
            </li>
          ))}
        </ul>

        {/* Step 1 Inline Quick-Start School Bootstrap Form */}
        {currentStep.id === "school_profile" && (
          <form
            onSubmit={(e) => void handleBootstrapSubmit(e)}
            data-testid="setup-wizard-bootstrap-form"
            className="mt-4 space-y-4 rounded-2xl border border-[#C8A24B]/40 bg-[#FFFDF7] p-4"
          >
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#063330]">
              <Building2 className="h-4 w-4 text-[#735208]" aria-hidden="true" />
              التهيئة السريعة لملف المدرسة (تحفظ تلقائيًا وتُنجز الخطوة الأولى)
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-xs font-bold text-[#063330]">
                المرحلة التعليمية
                <select
                  aria-label="المرحلة التعليمية للمدرسة"
                  value={schoolStage}
                  onChange={(e) => setSchoolStage(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {SCHOOL_STAGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {formatCommerceText(opt.labelAr, numeralMode)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-bold text-[#063330]">
                نمط المدرسة
                <select
                  aria-label="نمط المدرسة"
                  value={schoolGenderMode}
                  onChange={(e) => setSchoolGenderMode(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {GENDER_MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.labelAr}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-bold text-[#063330]">
                المسار التقويمي المناطقي
                <select
                  aria-label="المسار التقويمي المناطقي"
                  value={calendarRegion}
                  onChange={(e) => setCalendarRegion(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {CALENDAR_REGION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.labelAr}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-bold text-[#063330]">
                المدينة (لمواقيت الأذان والجرس)
                <select
                  aria-label="المدينة لمواقيت الأذان"
                  value={cityId}
                  onChange={(e) => setCityId(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {CITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.labelAr}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[#063330]">
                <input
                  type="checkbox"
                  checked={complexModeEnabled}
                  onChange={(e) => setComplexModeEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                />
                تفعيل وضع المجمّع التعليمي (ربط أكثر من مرحلة دراسية)
              </label>

              <button
                type="submit"
                data-testid="setup-wizard-bootstrap-submit"
                disabled={isBootstrapping}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#063330] px-4 py-2 text-xs font-extrabold text-[#F3DFA2] transition hover:bg-[#0B4F4A] disabled:opacity-50"
              >
                <Rocket className="h-4 w-4" aria-hidden="true" />
                {isBootstrapping ? "جارٍ حفظ التهيئة..." : "حفظ التهيئة السريعة للمدرسة"}
              </button>
            </div>
          </form>
        )}

        {/* Quick-Start Action Links directly into SERS workspaces */}
        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <Link
            href={currentStep.targetRoute}
            data-testid={`setup-wizard-launch-${currentStep.id}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#0D5C46] bg-white px-4 py-2 text-xs font-extrabold text-[#0D5C46] transition hover:bg-[#F4FBF7]"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {currentStep.targetActionLabelAr}
          </Link>
          {currentStep.secondaryRoute && currentStep.secondaryActionLabelAr && (
            <Link
              href={currentStep.secondaryRoute}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-100"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              {currentStep.secondaryActionLabelAr}
            </Link>
          )}
        </div>

        {/* Step Notes & Mark Complete */}
        <div className="mt-5 border-t border-slate-100 pt-4">
          <label className="block text-xs font-bold text-slate-700">
            ملاحظة التوثيق لهذه الخطوة (اختياري)
            <input
              type="text"
              value={stepNote}
              onChange={(e) => setStepNote(e.target.value)}
              placeholder="مثال: تم استيراد جدول 24 فصلاً واعتماد توقيت الشتاء"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
            />
          </label>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={activeIndex <= 0}
                onClick={() => {
                  const prev = SETUP_WIZARD_STEP_DEFINITIONS_6[activeIndex - 1];
                  if (prev) setActiveStepId(prev.id);
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
              >
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                الخطوة السابقة
              </button>
              <button
                type="button"
                disabled={activeIndex >= totalSteps - 1}
                onClick={() => {
                  const next = SETUP_WIZARD_STEP_DEFINITIONS_6[activeIndex + 1];
                  if (next) setActiveStepId(next.id);
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
              >
                الخطوة التالية
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              data-testid={`complete-step-btn-${currentStep.id}`}
              disabled={completingStepId === currentStep.id}
              onClick={() => {
                void onCompleteStep({
                  stepId: currentStep.id,
                  noteAr: stepNote.trim() || undefined,
                });
                setStepNote("");
              }}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-[#094736] disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {completingStepId === currentStep.id
                ? "جارٍ الحفظ..."
                : isCurrentCompleted
                  ? "تحديث توثيق الخطوة المكتملة"
                  : "تأكيد إنجاز الخطوة"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

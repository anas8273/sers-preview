/**
 * Tab 3 — ترميم منتصف الفصل (`>= 95%` ثبات غير مدمّر)
 * - Pick active solver run + mid-term change (teacher transfer / activity toggle / Care Card addition / teacher blocked slot)
 * - Run non-destructive repair preserving >= 95% of existing slots
 * - Inspect prominent `نسبة الثبات %` badge, KPIs, and semantic responsive Changed-Slots Diff Table
 */
import { useMemo, useState } from "react";
import {
  ArrowLeftRight,
  CheckCircle2,
  GitCompare,
  Send,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CARE_CARD_RULE_CODES,
  DEFAULT_ACTIVITY_SLOT,
  MIDTERM_CHANGE_KINDS,
  type ActivityScheduleMode,
  type CareCardPriorityLevel,
  type CareCardRuleCode,
  type DayPeriodCoord,
  type MidTermChangeKind,
  type SolverCareCard,
} from "@shared/hs-tracks-solver-contracts";
import {
  ACTIVITY_SCHEDULE_MODE_LABELS_AR,
  CARE_CARD_PRIORITY_LABELS_AR,
  CARE_CARD_RULE_LABELS_AR,
  MIDTERM_CHANGE_KIND_LABELS_AR,
  SAUDI_SCHOOL_DAYS,
  formatDayPeriodAr,
  formatPercentAr,
  formatSolverCount,
  formatSolverNumber,
  formatSolverText,
  getPreserveRatioStyle,
} from "./solver-formatters";
import type {
  MidTermRepairView,
  SolverRunDetailView,
  SolverRunSummaryView,
} from "./solver-ui-types";

export interface MidTermRepairSubmission {
  baseRunId: number;
  titleAr: string;
  changeKind: MidTermChangeKind;
  teacherTransfer?: {
    fromTeacherKey: string;
    toTeacherKey: string;
    toTeacherName: string;
  };
  newActivityMode?: ActivityScheduleMode;
  newActivitySlot?: DayPeriodCoord;
  addedCareCards?: SolverCareCard[];
  blockedTeacherSlots?: Array<{
    teacherKey: string;
    dayOfWeek: number;
    periodIndex: number;
  }>;
}

export interface SolverMidTermRepairTabProps {
  runs: SolverRunSummaryView[];
  activeRun: SolverRunDetailView | null;
  repairResult: MidTermRepairView | null;
  numeralMode: NumeralMode;
  isRepairing?: boolean;
  isPublishing?: boolean;
  onSelectBaseRun: (runId: number) => void;
  onRunMidTermRepair: (input: MidTermRepairSubmission) => void | Promise<void>;
  onPublishRun: (runId: number) => void | Promise<void>;
}

const CHANGE_TYPE_LABELS_AR: Record<
  "moved" | "reassigned_teacher" | "added" | "removed",
  { label: string; cls: string }
> = {
  moved: { label: "نقل زمني", cls: "border-sky-300 bg-sky-50 text-sky-900" },
  reassigned_teacher: { label: "إسناد معلم بديل", cls: "border-amber-300 bg-amber-50 text-amber-950" },
  added: { label: "حصة مضافة", cls: "border-emerald-300 bg-emerald-50 text-emerald-900" },
  removed: { label: "حصة محرّرة", cls: "border-rose-300 bg-rose-50 text-rose-900" },
};

export function SolverMidTermRepairTab({
  runs,
  activeRun,
  repairResult,
  numeralMode,
  isRepairing = false,
  isPublishing = false,
  onSelectBaseRun,
  onRunMidTermRepair,
  onPublishRun,
}: SolverMidTermRepairTabProps) {
  const [changeKind, setChangeKind] = useState<MidTermChangeKind>("teacher_transfer");
  const [titleAr, setTitleAr] = useState("ترميم منتصف الفصل — تحديث جزئي محافظ");
  const [fromTeacherKey, setFromTeacherKey] = useState("");
  const [toTeacherName, setToTeacherName] = useState("أ. ماجد الشهري (معلم بديل)");
  const [newActivityMode, setNewActivityMode] = useState<ActivityScheduleMode>("without_activity");
  const [newActivityDay, setNewActivityDay] = useState<number>(DEFAULT_ACTIVITY_SLOT.dayOfWeek);
  const [newActivityPeriod, setNewActivityPeriod] = useState<number>(
    DEFAULT_ACTIVITY_SLOT.periodIndex,
  );
  const [careTeacherKey, setCareTeacherKey] = useState("");
  const [careRuleCode, setCareRuleCode] = useState<CareCardRuleCode>("no_period_1");
  const [carePriority, setCarePriority] = useState<CareCardPriorityLevel>("hard");
  const [blockedDay, setBlockedDay] = useState<number>(0);
  const [blockedPeriod, setBlockedPeriod] = useState<number>(1);

  const teacherOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of activeRun?.slots ?? []) {
      if (s.isActivitySlot) continue;
      if (!map.has(s.teacherKey)) {
        map.set(s.teacherKey, s.teacherName);
      }
    }
    return Array.from(map.entries()).map(([key, nameAr]) => ({ key, nameAr }));
  }, [activeRun]);

  const resolvedFromTeacher =
    teacherOptions.some((t) => t.key === fromTeacherKey)
      ? fromTeacherKey
      : teacherOptions[0]?.key ?? "";
  const resolvedCareTeacher =
    teacherOptions.some((t) => t.key === careTeacherKey)
      ? careTeacherKey
      : teacherOptions[0]?.key ?? "";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRun) return;

    const submission: MidTermRepairSubmission = {
      baseRunId: activeRun.id,
      titleAr: titleAr.trim() || "ترميم منتصف الفصل غير المدمّر",
      changeKind,
    };

    if (changeKind === "teacher_transfer" && resolvedFromTeacher) {
      const cleanName = toTeacherName.trim() || "معلم بديل معتمد";
      submission.teacherTransfer = {
        fromTeacherKey: resolvedFromTeacher,
        toTeacherKey: `t_transfer_${Date.now().toString(36)}`,
        toTeacherName: cleanName,
      };
    } else if (changeKind === "activity_mode_toggle") {
      submission.newActivityMode = newActivityMode;
      submission.newActivitySlot = { dayOfWeek: newActivityDay, periodIndex: newActivityPeriod };
    } else if (changeKind === "care_card_added" && resolvedCareTeacher) {
      const teacherObj = teacherOptions.find((t) => t.key === resolvedCareTeacher);
      submission.addedCareCards = [
        {
          teacherKey: resolvedCareTeacher,
          teacherNameAr: teacherObj?.nameAr,
          ruleCode: careRuleCode,
          ruleLabelAr: CARE_CARD_RULE_LABELS_AR[careRuleCode],
          priorityLevel: carePriority,
          operationalNoteAr: "تحديث جدولي تشغيلي في منتصف الفصل (غير طبي).",
          isActive: true,
        },
      ];
    } else if (changeKind === "teacher_blocked_slots" && resolvedCareTeacher) {
      submission.blockedTeacherSlots = [
        {
          teacherKey: resolvedCareTeacher,
          dayOfWeek: blockedDay,
          periodIndex: blockedPeriod,
        },
      ];
    }

    await onRunMidTermRepair(submission);
  };

  const out = repairResult?.output ?? null;
  const preserveStyle = out ? getPreserveRatioStyle(out.preserveRatioPct) : null;

  return (
    <div className="space-y-6" data-testid="solver-midterm-tab">
      {/* Repair Request Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5"
        data-testid="midterm-repair-form"
      >
        <div className="flex items-start gap-2.5">
          <Wrench className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
          <div>
            <h2 className="text-base font-black text-slate-950">
              ترميم منتصف الفصل غير المدمّر (هدف الثبات ≥ {formatSolverNumber(95, numeralMode)}٪)
            </h2>
            <p className="text-xs text-slate-600">
              يثبّت المحرك جميع الحصص غير المتأثرة في الجدول النشط ويعيد جدولة الحصص المتأثرة فقط عند نقل معلم أو إضافة بطاقة رعاية أو تبديل حصة النشاط.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-black text-slate-800">الجدول المرجعي (الأساس)</span>
            <select
              aria-label="الجدول المرجعي للترميم"
              data-testid="midterm-base-run-select"
              value={activeRun?.id ?? ""}
              onChange={(e) => {
                const id = Number(e.target.value);
                if (id > 0) onSelectBaseRun(id);
              }}
              className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
            >
              {runs.length === 0 && <option value="">لا توجد تشغيلات محفوظة بعد</option>}
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  #{formatSolverNumber(r.id, numeralMode)} — {formatSolverText(r.titleAr, numeralMode)} (
                  {formatSolverCount(r.slotCount, "slot", numeralMode)})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-black text-slate-800">عنوان نسخة الترميم</span>
            <input
              type="text"
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              maxLength={200}
              required
              className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-900"
            />
          </label>
        </div>

        {/* Change Kind Selector */}
        <fieldset className="space-y-2">
          <legend className="text-xs font-black text-slate-900">نوع التعديل الطارئ في منتصف الفصل</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {MIDTERM_CHANGE_KINDS.filter((k) => k !== "custom").map((kind) => {
              const selected = changeKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  data-testid={`midterm-change-${kind}`}
                  onClick={() => setChangeKind(kind)}
                  className={`min-h-11 rounded-xl border px-3 py-2 text-right text-xs font-black transition ${
                    selected
                      ? "border-[#0D5C46] bg-[#0D5C46] text-white shadow-xs"
                      : "border-slate-200 bg-slate-50 text-slate-800 hover:bg-emerald-50/60"
                  }`}
                >
                  {MIDTERM_CHANGE_KIND_LABELS_AR[kind]}
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Conditional Parameters per Change Kind */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          {changeKind === "teacher_transfer" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">المعلم المنقول / المغادر</span>
                <select
                  aria-label="المعلم المنقول"
                  value={resolvedFromTeacher}
                  onChange={(e) => setFromTeacherKey(e.target.value)}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                >
                  {teacherOptions.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.nameAr}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">اسم المعلم البديل المكلّف</span>
                <input
                  type="text"
                  value={toTeacherName}
                  onChange={(e) => setToTeacherName(e.target.value)}
                  placeholder="أ. فهد القحطاني"
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                />
              </label>
            </div>
          )}

          {changeKind === "activity_mode_toggle" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">وضع حصة النشاط الجديد</span>
                <select
                  aria-label="وضع حصة النشاط الجديد"
                  value={newActivityMode}
                  onChange={(e) => setNewActivityMode(e.target.value as ActivityScheduleMode)}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                >
                  <option value="with_activity">{ACTIVITY_SCHEDULE_MODE_LABELS_AR.with_activity}</option>
                  <option value="without_activity">{ACTIVITY_SCHEDULE_MODE_LABELS_AR.without_activity}</option>
                </select>
              </label>
              {newActivityMode === "with_activity" && (
                <>
                  <label className="block space-y-1">
                    <span className="text-xs font-black text-slate-800">يوم النشاط</span>
                    <select
                      aria-label="يوم النشاط للترميم"
                      value={newActivityDay}
                      onChange={(e) => setNewActivityDay(Number(e.target.value))}
                      className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                    >
                      {SAUDI_SCHOOL_DAYS.map((d) => (
                        <option key={d.dayOfWeek} value={d.dayOfWeek}>
                          {d.labelAr}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-black text-slate-800">حصة النشاط</span>
                    <select
                      aria-label="حصة النشاط للترميم"
                      value={newActivityPeriod}
                      onChange={(e) => setNewActivityPeriod(Number(e.target.value))}
                      className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                        <option key={p} value={p}>
                          الحصة {formatSolverNumber(p, numeralMode)}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
          )}

          {changeKind === "care_card_added" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">المعلم المستفيد</span>
                <select
                  aria-label="المعلم المستفيد من بطاقة الرعاية"
                  value={resolvedCareTeacher}
                  onChange={(e) => setCareTeacherKey(e.target.value)}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                >
                  {teacherOptions.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.nameAr}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">قاعدة الرعاية التشغيلية</span>
                <select
                  aria-label="قاعدة الرعاية التشغيلية"
                  value={careRuleCode}
                  onChange={(e) => setCareRuleCode(e.target.value as CareCardRuleCode)}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                >
                  {CARE_CARD_RULE_CODES.map((code) => (
                    <option key={code} value={code}>
                      {CARE_CARD_RULE_LABELS_AR[code]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">مستوى الإلزام</span>
                <select
                  aria-label="مستوى الإلزام"
                  value={carePriority}
                  onChange={(e) => setCarePriority(e.target.value as CareCardPriorityLevel)}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                >
                  <option value="hard">{CARE_CARD_PRIORITY_LABELS_AR.hard}</option>
                  <option value="soft">{CARE_CARD_PRIORITY_LABELS_AR.soft}</option>
                </select>
              </label>
            </div>
          )}

          {changeKind === "teacher_blocked_slots" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">المعلم</span>
                <select
                  aria-label="المعلم لتفريغ الحصة"
                  value={resolvedCareTeacher}
                  onChange={(e) => setCareTeacherKey(e.target.value)}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                >
                  {teacherOptions.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.nameAr}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">اليوم المطلوب تفريغه</span>
                <select
                  aria-label="اليوم المطلوب تفريغه"
                  value={blockedDay}
                  onChange={(e) => setBlockedDay(Number(e.target.value))}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                >
                  {SAUDI_SCHOOL_DAYS.map((d) => (
                    <option key={d.dayOfWeek} value={d.dayOfWeek}>
                      {d.labelAr}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-black text-slate-800">الحصة المطلوب تفريغها</span>
                <select
                  aria-label="الحصة المطلوب تفريغها"
                  value={blockedPeriod}
                  onChange={(e) => setBlockedPeriod(Number(e.target.value))}
                  className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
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

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!activeRun || isRepairing}
            data-testid="run-midterm-repair-btn"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-sm font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-50"
          >
            <GitCompare className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isRepairing ? "جارٍ الترميم المحافظ..." : "تشغيل ترميم منتصف الفصل (≥ ٩٥٪ ثبات)"}
          </button>
        </div>
      </form>

      {/* Mid-Term Repair Result & Diff Table */}
      {repairResult && out && preserveStyle && (
        <section
          data-testid="midterm-repair-result-panel"
          className="rounded-2xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs space-y-5"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid="preserve-ratio-badge"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-black ${preserveStyle.badgeClass}`}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  نسبة الثبات: {formatPercentAr(out.preserveRatioPct, numeralMode)} — {preserveStyle.labelAr}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatSolverCount(out.hardConflictsCount, "conflict", numeralMode)}
                </span>
              </div>
              <p className="text-xs leading-6 text-slate-700">
                {formatSolverText(out.summaryAr, numeralMode)}
              </p>
            </div>

            <button
              type="button"
              disabled={isPublishing || out.hardConflictsCount > 0}
              data-testid="publish-repaired-run-btn"
              onClick={() => onPublishRun(repairResult.runId)}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-[#C8A24B] bg-[#C8A24B] px-4 text-xs font-black text-[#082C21] transition hover:bg-[#D7B35F] disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {isPublishing ? "جارٍ النشر..." : "اعتماد ونشر الجدول المرمّم"}
            </button>
          </div>

          {/* Preserve KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
              <p className="text-[11px] font-bold text-slate-600">نسبة الثبات الدقيقة</p>
              <p className="mt-1 text-2xl font-black text-[#0D5C46] tabular-nums">
                {formatPercentAr(out.preserveRatioPct, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
              <p className="text-[11px] font-bold text-slate-600">الحصص الثابتة دون تغيير</p>
              <p className="mt-1 text-2xl font-black text-slate-950 tabular-nums">
                {formatSolverNumber(out.unchangedSlotsCount, numeralMode)} /{" "}
                {formatSolverNumber(out.totalBaseSlots, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
              <p className="text-[11px] font-bold text-slate-600">الحصص المتغيرة فقط</p>
              <p className="mt-1 text-2xl font-black text-amber-950 tabular-nums">
                {formatSolverNumber(out.changedSlotsCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
              <p className="text-[11px] font-bold text-slate-600">تغيّر شهادة العدالة</p>
              <p className="mt-1 text-xl font-black text-slate-950 tabular-nums">
                {formatSolverNumber(out.beforeFairnessScore100, numeralMode)} ←{" "}
                {formatSolverNumber(out.afterFairnessScore100, numeralMode)}/100
              </p>
            </div>
          </div>

          {/* Changed-Slots Diff Table */}
          <div className="space-y-2">
            <h3 id="midterm-diff-caption" className="text-sm font-black text-slate-950">
              جدول الفروقات الدقيق للحصص المعدّلة ({formatSolverCount(out.changedSlots.length, "slot", numeralMode)})
            </h3>

            {out.changedSlots.length > 0 ? (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="midterm-diff-caption"
                className="overflow-x-auto rounded-xl border border-slate-200"
                data-testid="midterm-diff-table"
              >
                <table className="w-full min-w-[640px] border-separate border-spacing-0 text-right text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800">
                      <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                        نوع التغيير
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                        الشعبة والمادة
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                        قبل الترميم
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                        بعد الترميم
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-3 py-2.5 font-black">
                        السبب
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {out.changedSlots.map((diff, idx) => {
                      const badge = CHANGE_TYPE_LABELS_AR[diff.changeType];
                      return (
                        <tr
                          key={`${diff.slotId}-${idx}`}
                          className="border-b border-slate-100 hover:bg-slate-50/70"
                        >
                          <td className="border-b border-slate-100 px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-black ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td className="border-b border-slate-100 px-3 py-2.5">
                            <p className="font-black text-slate-900">{diff.subjectName}</p>
                            <p className="text-[11px] text-slate-600">{diff.classLabel}</p>
                          </td>
                          <td className="border-b border-slate-100 px-3 py-2.5 text-slate-700">
                            {diff.before ? (
                              <div>
                                <p className="font-bold">
                                  {formatDayPeriodAr(diff.before.dayOfWeek, diff.before.periodIndex, numeralMode)}
                                </p>
                                <p className="text-[11px] text-slate-500">{diff.before.teacherName}</p>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="border-b border-slate-100 px-3 py-2.5 text-[#0D5C46]">
                            {diff.after ? (
                              <div className="flex items-start gap-1.5">
                                <ArrowLeftRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C8A24B]" aria-hidden="true" />
                                <div>
                                  <p className="font-black">
                                    {formatDayPeriodAr(diff.after.dayOfWeek, diff.after.periodIndex, numeralMode)}
                                  </p>
                                  <p className="text-[11px] text-slate-700">{diff.after.teacherName}</p>
                                </div>
                              </div>
                            ) : (
                              <span className="text-rose-700 font-bold">محرّرة</span>
                            )}
                          </td>
                          <td className="border-b border-slate-100 px-3 py-2.5 text-[11px] text-slate-700">
                            {formatSolverText(diff.reasonAr, numeralMode)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs font-bold text-emerald-900">
                لم يتطلب التعديل نقل أي حصة قائمة — نسبة الثبات {formatPercentAr(100, numeralMode)}.
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

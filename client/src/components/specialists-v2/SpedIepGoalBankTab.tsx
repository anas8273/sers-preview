/**
 * Tab 2 — التربية الخاصة وبنك أهداف SPED-IEP ونقل الملف بين المعلمين (KS-13)
 * - Searchable Arabic SMART Goal Bank (36 structured goals across 6 categories)
 * - Live IEP progress tracker
 * - 1-click Teacher-to-Teacher IEP Handover using native modal `<dialog>` (Modern Web Guidance:
 *   zero redundant role="dialog" / aria-modal, native Esc/backdrop/focus return)
 */
import { useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  Plus,
  Search,
  ShieldAlert,
  UserCheck,
  X,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SPED_IEP_GOAL_STATUSES,
  SPED_SUPPORT_CATEGORIES,
  searchSpedIepGoalBank,
  type SpedIepGoalStatus,
  type SpedSupportCategory,
} from "@shared/specialist-deepening-contracts";
import {
  SPED_GOAL_STATUS_LABELS_AR,
  SPED_PLAN_STATUS_LABELS_AR,
  SPED_SUPPORT_CATEGORY_LABELS_AR,
  formatS13Count,
  formatS13Number,
  formatS13Text,
  type ExtractedSpecialistS13Error,
} from "./specialists-v2-formatters";
import type {
  ActiveTeacherOptionView,
  SpedIepHandoverView,
  SpedIepPlanView,
} from "./specialists-v2-ui-types";

export interface CreateSpedPlanPayload {
  studentAliasId: string;
  gradeLabelAr: string;
  academicYear: string;
  supportCategory: SpedSupportCategory;
  goalCodes: string[];
  notesAr?: string;
}

export interface UpdateSpedGoalProgressPayload {
  planId: number;
  goalCode: string;
  currentProgressPct: number;
  status: SpedIepGoalStatus;
  lastSessionNoteAr?: string;
}

export interface HandoverSpedPlanPayload {
  planId: number;
  toTeacherUserId: number;
  handoverSummaryAr: string;
  continuityChecklist: string[];
}

export interface SpedIepGoalBankTabProps {
  plans: readonly SpedIepPlanView[];
  handovers: readonly SpedIepHandoverView[];
  activeTeachers: readonly ActiveTeacherOptionView[];
  errorAlert: ExtractedSpecialistS13Error | null;
  numeralMode: NumeralMode;
  isCreatingPlan?: boolean;
  isUpdatingGoal?: boolean;
  isHandingOver?: boolean;
  onCreatePlan: (payload: CreateSpedPlanPayload) => void | Promise<void>;
  onUpdateGoalProgress: (payload: UpdateSpedGoalProgressPayload) => void | Promise<void>;
  onHandoverPlan: (payload: HandoverSpedPlanPayload) => void | Promise<void>;
  onDismissAlert: () => void;
}

export function SpedIepGoalBankTab({
  plans,
  handovers,
  activeTeachers,
  errorAlert,
  numeralMode,
  isCreatingPlan = false,
  isUpdatingGoal = false,
  isHandingOver = false,
  onCreatePlan,
  onUpdateGoalProgress,
  onHandoverPlan,
  onDismissAlert,
}: SpedIepGoalBankTabProps) {
  const [bankCategory, setBankCategory] = useState<SpedSupportCategory | "all">("all");
  const [bankQuery, setBankQuery] = useState("");
  const [selectedGoalCodes, setSelectedGoalCodes] = useState<string[]>([
    "IEP-LD-01",
    "IEP-LD-02",
  ]);

  // Create IEP Plan form
  const [studentAliasId, setStudentAliasId] = useState("STD-SPED-204");
  const [gradeLabelAr, setGradeLabelAr] = useState("الرابع الابتدائي");
  const [academicYear, setAcademicYear] = useState("1448هـ");
  const [supportCategory, setSupportCategory] =
    useState<SpedSupportCategory>("learning_disabilities");
  const [notesAr, setNotesAr] = useState("");

  // Handover Modal `<dialog>` state
  const handoverDialogRef = useRef<HTMLDialogElement | null>(null);
  const [handoverPlanId, setHandoverPlanId] = useState<number | null>(plans[0]?.id ?? null);
  const [toTeacherUserId, setToTeacherUserId] = useState<number>(
    activeTeachers[0]?.userId ?? 0,
  );
  const [handoverSummaryAr, setHandoverSummaryAr] = useState(
    "نقل ملف الخطة التربوية الفردية مع جميع التكييفات ومستوى إتقان الأهداف المحدّث.",
  );
  const [checklistText, setChecklistText] = useState(
    "تسليم سجل القياس القبلي والبعدي\nمراجعة تكييفات الاختبارات الصفية\nالتواصل التعريفي مع ولي الأمر",
  );

  const filteredBank = useMemo(
    () => searchSpedIepGoalBank({ category: bankCategory, query: bankQuery }),
    [bankCategory, bankQuery],
  );

  function toggleGoalCode(code: string) {
    setSelectedGoalCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  }

  function openHandoverModal(planId: number) {
    setHandoverPlanId(planId);
    const dialog = handoverDialogRef.current;
    if (dialog && typeof dialog.showModal === "function" && !dialog.open) {
      dialog.showModal();
    }
  }

  function closeHandoverModal() {
    const dialog = handoverDialogRef.current;
    if (dialog && dialog.open) {
      dialog.close();
    }
  }

  return (
    <div className="space-y-6" data-testid="sped-iep-goal-bank-tab">
      {errorAlert && (
        <div
          role="alert"
          data-testid="sped-iep-error-alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-rose-950 sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-black">{formatS13Text(errorAlert.titleAr, numeralMode)}</p>
              <p className="mt-1 text-xs leading-6 [overflow-wrap:anywhere]">
                {formatS13Text(errorAlert.messageAr, numeralMode)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissAlert}
            aria-label="إغلاق تنبيه التربية الخاصة"
            className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Searchable Arabic SMART Goal Bank (36 Goals across 6 Categories) */}
      <section
        data-testid="sped-smart-goal-bank"
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                بنك أهداف SPED-IEP العربية القابلة للقياس (SMART)
              </h2>
              <p className="text-xs text-slate-600">
                اختر الأهداف الملائمة لبناء خطة تربوية فردية فورًا ({formatS13Count(filteredBank.length, "goal", numeralMode)} معروضة ·{" "}
                {formatS13Count(selectedGoalCodes.length, "goal", numeralMode)} محددة).
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#0D5C46] px-3 py-1 text-xs font-black text-[#F3DFA2]">
            {formatS13Number(36, numeralMode)} هدفًا SMART
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="relative block text-xs font-bold text-slate-700 md:col-span-2">
            بحث نصي في الأهداف والتكييفات
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={bankQuery}
                onChange={(e) => setBankQuery(e.target.value)}
                placeholder="ابحث مثلًا: القراءة، التوحد، برايل، الانتباه، الإملاء..."
                data-testid="sped-goal-bank-search"
                className="w-full rounded-xl border border-slate-300 py-2 pl-3 pr-9 text-xs text-slate-900"
              />
            </div>
          </label>

          <label className="block text-xs font-bold text-slate-700">
            تصفية حسب الفئة التربوية
            <select
              value={bankCategory}
              onChange={(e) => setBankCategory(e.target.value as SpedSupportCategory | "all")}
              data-testid="sped-goal-bank-category"
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              <option value="all">جميع الفئات الـ 6</option>
              {SPED_SUPPORT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {SPED_SUPPORT_CATEGORY_LABELS_AR[cat]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid max-h-80 grid-cols-1 gap-2.5 overflow-y-auto md:grid-cols-2">
          {filteredBank.map((goal) => {
            const selected = selectedGoalCodes.includes(goal.goalCode);
            return (
              <article
                key={goal.goalCode}
                className={`flex flex-col justify-between gap-2 rounded-xl border p-3.5 text-xs transition ${
                  selected
                    ? "border-[#0D5C46] bg-emerald-50/70"
                    : "border-slate-200 bg-[#F8FAF9]"
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="rounded bg-[#0D5C46] px-2 py-0.5 font-mono text-[10px] font-black text-[#F3DFA2]">
                      {goal.goalCode}
                    </span>
                    <span className="text-[11px] font-bold text-[#0D5C46]">
                      {goal.domainAr} · إتقان {formatS13Number(goal.defaultMasteryPct, numeralMode)}%
                    </span>
                  </div>
                  <p className="font-bold leading-5 text-slate-900">
                    {formatS13Text(goal.smartGoalAr, numeralMode)}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    أداة القياس: {formatS13Text(goal.measurementMethodAr, numeralMode)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => toggleGoalCode(goal.goalCode)}
                  aria-pressed={selected}
                  className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[11px] font-black transition ${
                    selected
                      ? "bg-[#0D5C46] text-white"
                      : "border border-slate-300 bg-white text-slate-800 hover:border-[#0D5C46]"
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {selected ? "مضاف للخطة الفردية" : "إضافة للخطة الجديدة"}
                </button>
              </article>
            );
          })}
        </div>

        {/* Create New SPED-IEP Plan Form */}
        <form
          className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            void onCreatePlan({
              studentAliasId: studentAliasId.trim() || "STD-SPED-204",
              gradeLabelAr: gradeLabelAr.trim() || "الرابع الابتدائي",
              academicYear: academicYear.trim() || "1448هـ",
              supportCategory,
              goalCodes: selectedGoalCodes.length > 0 ? selectedGoalCodes : ["IEP-LD-01"],
              notesAr: notesAr.trim() || undefined,
            });
          }}
        >
          <label className="text-xs font-bold text-slate-700">
            رمز الطالب المشفّر (PDPL)
            <input
              type="text"
              required
              value={studentAliasId}
              onChange={(e) => setStudentAliasId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            الصف
            <input
              type="text"
              required
              value={gradeLabelAr}
              onChange={(e) => setGradeLabelAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            فئة الدعم التربوي
            <select
              value={supportCategory}
              onChange={(e) => setSupportCategory(e.target.value as SpedSupportCategory)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              {SPED_SUPPORT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {SPED_SUPPORT_CATEGORY_LABELS_AR[cat]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">
            العام الدراسي
            <input
              type="text"
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700 sm:col-span-2 lg:col-span-3">
            ملاحظات التكييف الصفي (دون ذكر تشخيص طبي صريح)
            <input
              type="text"
              value={notesAr}
              onChange={(e) => setNotesAr(e.target.value)}
              placeholder="مثال: مقعد أمامي، خط مكبّر 16pt، وقت إضافي 50%"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={isCreatingPlan}
              data-testid="create-sped-iep-plan-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreatingPlan ? "جارٍ إنشاء الخطة..." : "إنشاء خطة IEP بالأهداف المحددة"}
            </button>
          </div>
        </form>
      </section>

      {/* Active IEP Plans + Goal Progress Tracker + 1-Click Teacher Handover */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h3 className="text-base font-black text-slate-950">
              الخطط التربوية الفردية ومتابعة الإتقان ونقل الملف (KS-13)
            </h3>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(plans.length, "plan", numeralMode)}
          </span>
        </div>

        {plans.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-600">
            لا توجد خطط IEP مسجلة بعد؛ اختر أهدافًا من البنك أعلاه وأنشئ أول خطة فردية.
          </p>
        ) : (
          <div className="space-y-4">
            {plans.map((plan) => (
              <article
                key={plan.id}
                data-testid={`sped-iep-plan-card-${plan.id}`}
                className="space-y-3 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#0D5C46] px-2.5 py-0.5 font-mono text-xs font-black text-[#F3DFA2]">
                        {plan.studentAliasId}
                      </span>
                      <span className="text-xs font-black text-slate-900">
                        {plan.gradeLabelAr} · {SPED_SUPPORT_CATEGORY_LABELS_AR[plan.supportCategory]}
                      </span>
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                        {SPED_PLAN_STATUS_LABELS_AR[plan.status]}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      المعلم المكلّف: {plan.assignedTeacherNameAr ?? `#${plan.assignedTeacherUserId}`} · الإتقان الكلي:{" "}
                      <strong className="text-[#0D5C46] tabular-nums">
                        {formatS13Number(plan.overallMasteryPercent, numeralMode)}%
                      </strong>
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid={`open-handover-dialog-btn-${plan.id}`}
                    onClick={() => openHandoverModal(plan.id)}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-[#C8A24B] bg-amber-50 px-4 py-2 text-xs font-black text-amber-950 transition hover:bg-amber-100"
                  >
                    <ArrowLeftRight className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                    نقل ملف IEP لمعلم آخر
                  </button>
                </div>

                {/* Progress Bar */}
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-[#0D5C46]"
                    style={{ width: `${Math.min(100, plan.overallMasteryPercent)}%` }}
                  />
                </div>

                {/* Individual Goals Progress Controls */}
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {plan.goals.map((g) => (
                    <div
                      key={g.goalCode}
                      className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-black text-[#0D5C46]">
                          {g.goalCode} · {g.domainAr}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                          {SPED_GOAL_STATUS_LABELS_AR[g.status]} (
                          {formatS13Number(g.currentProgressPct, numeralMode)}%)
                        </span>
                      </div>
                      <p className="text-[11px] leading-5 text-slate-700">
                        {formatS13Text(g.smartGoalAr, numeralMode)}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isUpdatingGoal}
                          onClick={() =>
                            void onUpdateGoalProgress({
                              planId: plan.id,
                              goalCode: g.goalCode,
                              currentProgressPct: Math.min(100, g.currentProgressPct + 20),
                              status:
                                g.currentProgressPct + 20 >= g.masteryCriterionPct
                                  ? "mastered"
                                  : "in_progress",
                            })
                          }
                          className="min-h-9 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-black text-emerald-900 hover:bg-emerald-100"
                        >
                          +{formatS13Number(20, numeralMode)}% تقدم
                        </button>
                        <select
                          aria-label={`حالة الهدف ${g.goalCode}`}
                          value={g.status}
                          disabled={isUpdatingGoal}
                          onChange={(e) =>
                            void onUpdateGoalProgress({
                              planId: plan.id,
                              goalCode: g.goalCode,
                              currentProgressPct:
                                e.target.value === "mastered"
                                  ? g.masteryCriterionPct
                                  : g.currentProgressPct,
                              status: e.target.value as SpedIepGoalStatus,
                            })
                          }
                          className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-800"
                        >
                          {SPED_IEP_GOAL_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {SPED_GOAL_STATUS_LABELS_AR[st]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Handover Audit History */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-950">
            سجل تدقيق نقل ملفات IEP بين المعلمين
          </h3>
          <span className="text-xs font-bold text-slate-600">
            {formatS13Count(handovers.length, "handover", numeralMode)}
          </span>
        </div>
        {handovers.length === 0 ? (
          <p className="text-xs text-slate-600">لا توجد عمليات نقل مسجلة بعد.</p>
        ) : (
          <div className="space-y-2">
            {handovers.map((h) => (
              <div
                key={h.id}
                className="flex flex-col gap-1 rounded-xl border border-slate-200 bg-[#F8FAF9] p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-black text-slate-900">
                    خطة #{formatS13Number(h.planId, numeralMode)} ({h.studentAliasId ?? "ملف فردي"}): من{" "}
                    {h.fromTeacherNameAr ?? `#${h.fromTeacherUserId}`} إلى{" "}
                    {h.toTeacherNameAr ?? `#${h.toTeacherUserId}`}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">{h.handoverSummaryAr}</p>
                </div>
                <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-black text-emerald-900">
                  {formatS13Number(h.handedOverAtIso.slice(0, 10), numeralMode)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Native Modal <dialog> for 1-Click Teacher-to-Teacher IEP Handover (Modern Web Guidance compliant: no redundant role="dialog" / aria-modal) */}
      <dialog
        ref={handoverDialogRef}
        id="sped-iep-handover-dialog"
        aria-labelledby="sped-iep-handover-title"
        data-testid="sped-iep-handover-dialog"
        className="m-auto w-[min(94vw,34rem)] rounded-3xl border border-[#C8A24B]/60 bg-white p-0 text-right shadow-2xl backdrop:bg-slate-950/60"
      >
        <div className="space-y-4 p-6" dir="rtl">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h1 id="sped-iep-handover-title" className="text-base font-black text-slate-950">
                نقل ملف الخطة التربوية الفردية (IEP Handover — KS-13)
              </h1>
              <p className="mt-0.5 text-xs text-slate-600">
                يتحقق النظام تلقائيًا من العضوية النشطة للمعلم المستلم داخل نفس المدرسة مع حفظ أثر التدقيق الكامل.
              </p>
            </div>
            <button
              type="button"
              onClick={closeHandoverModal}
              aria-label="إغلاق نافذة نقل الملف"
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-3">
            <label className="block text-xs font-bold text-slate-700">
              المعلم المستلم (عضوية نشطة في المدرسة)
              {activeTeachers.length > 0 ? (
                <select
                  value={toTeacherUserId}
                  onChange={(e) => setToTeacherUserId(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                >
                  <option value={0}>اختر المعلم المستلم...</option>
                  {activeTeachers.map((t) => (
                    <option key={t.userId} value={t.userId}>
                      {t.nameAr} {t.roleAr ? `(${t.roleAr})` : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min={1}
                  value={toTeacherUserId || ""}
                  onChange={(e) => setToTeacherUserId(Number(e.target.value))}
                  placeholder="أدخل معرف المعلم النشط في المدرسة"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
                />
              )}
            </label>

            <label className="block text-xs font-bold text-slate-700">
              ملخص التسليم التربوي والاستمرارية
              <textarea
                rows={3}
                value={handoverSummaryAr}
                onChange={(e) => setHandoverSummaryAr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              قائمة تحقق الاستمرارية (بند في كل سطر)
              <textarea
                rows={3}
                value={checklistText}
                onChange={(e) => setChecklistText(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <form method="dialog">
              <button
                type="submit"
                value="cancel"
                className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                إلغاء
              </button>
            </form>
            <button
              type="button"
              disabled={isHandingOver || !handoverPlanId || !toTeacherUserId}
              data-testid="confirm-sped-handover-btn"
              onClick={async () => {
                if (!handoverPlanId || !toTeacherUserId) return;
                const items = checklistText
                  .split("\n")
                  .map((s) => s.trim())
                  .filter(Boolean);
                await onHandoverPlan({
                  planId: handoverPlanId,
                  toTeacherUserId,
                  handoverSummaryAr: handoverSummaryAr.trim(),
                  continuityChecklist: items,
                });
                closeHandoverModal();
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <ArrowLeftRight className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isHandingOver ? "جارٍ تنفيذ النقل..." : "تأكيد نقل الملف للمعلم"}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

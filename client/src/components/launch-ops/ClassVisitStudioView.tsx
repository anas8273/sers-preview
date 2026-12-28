/**
 * SERS v8.1-S10a (`C-07` + `C-12`) — Pure SSR-Safe 25-Criteria Classroom Observation & Appeal Studio View
 *
 * Tabs:
 * 1. بناء استمارة الزيارة الصفية (5 مجالات × 5 معايير = 25 معيارًا + درجة حية /100 + التعبئة الصوتية C-12)
 * 2. سجل الزيارات، إقرار المعلم، قناة التظلّم النظامية (5 أيام عمل)، وبوابة بتّ الإدارة، وتصدير PDF
 */
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Gavel,
  Scale,
  Send,
  ShieldCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS,
  CLASSROOM_VISIT_APPEAL_STATUS_LABELS_AR,
  CLASSROOM_VISIT_CRITERIA_25,
  CLASSROOM_VISIT_DOMAINS_5,
  CLASSROOM_VISIT_STATUS_LABELS_AR,
  CLASSROOM_VISIT_TYPES,
  CLASSROOM_VISIT_TYPE_LABELS_AR,
  computeClassroomVisitScore,
  type ClassroomVisitType,
} from "@shared/launch-ops-contracts";
import {
  formatLaunchOpsCount,
  formatLaunchOpsNumber,
  formatLaunchOpsText,
  getAppealStatusBadgeClass,
} from "./launch-ops-formatters";
import type { ClassroomVisitView } from "./launch-ops-ui-types";

export type ClassVisitTabId = "builder" | "visits-log";

export interface SchoolMemberOption {
  userId: number;
  nameAr: string;
  role: string;
}

export interface ClassVisitDraftForm {
  teacherUserId: number;
  subjectAr: string;
  gradeLabelAr: string;
  lessonTitleAr: string;
  visitDateIso: string;
  periodIndex: number;
  visitType: ClassroomVisitType;
  criteriaScores: Record<string, number>;
  strengthsAr: string;
  improvementAreasAr: string;
  recommendationsAr: string;
}

export function buildDefaultCriteriaScores(defaultScore = 4): Record<string, number> {
  return Object.fromEntries(CLASSROOM_VISIT_CRITERIA_25.map((c) => [c.id, defaultScore]));
}

export interface ClassVisitStudioViewProps {
  activeTab: ClassVisitTabId;
  onTabChange: (tab: ClassVisitTabId) => void;
  numeralMode: NumeralMode;
  members: readonly SchoolMemberOption[];
  draft: ClassVisitDraftForm;
  onDraftChange: (patch: Partial<ClassVisitDraftForm>) => void;
  visits: readonly ClassroomVisitView[];
  voiceFillSlot?: ReactNode;
  conflictOrErrorMessage?: string | null;
  onDismissError?: () => void;
  isSubmittingVisit?: boolean;
  exportingVisitId?: number | null;
  acknowledgingVisitId?: number | null;
  submittingAppealVisitId?: number | null;
  resolvingAppealId?: number | null;
  onCreateVisit: (draft: ClassVisitDraftForm) => void | Promise<void>;
  onExportVisitPdf: (observationId: number) => void | Promise<void>;
  onAcknowledgeVisit: (input: { observationId: number; teacherAckNoteAr?: string }) => void | Promise<void>;
  onSubmitAppeal: (input: {
    observationId: number;
    disputedCriteriaCodes: string[];
    reasonAr: string;
    supportingEvidenceNoteAr?: string;
  }) => void | Promise<void>;
  onResolveAppeal: (input: {
    appealId: number;
    decision: "upheld" | "partially_upheld" | "dismissed";
    resolutionNoteAr: string;
    adjustedWeightedScore100?: number;
  }) => void | Promise<void>;
}

export function ClassVisitStudioView({
  activeTab,
  onTabChange,
  numeralMode,
  members,
  draft,
  onDraftChange,
  visits,
  voiceFillSlot,
  conflictOrErrorMessage = null,
  onDismissError,
  isSubmittingVisit = false,
  exportingVisitId = null,
  acknowledgingVisitId = null,
  submittingAppealVisitId = null,
  resolvingAppealId = null,
  onCreateVisit,
  onExportVisitPdf,
  onAcknowledgeVisit,
  onSubmitAppeal,
  onResolveAppeal,
}: ClassVisitStudioViewProps) {
  const idPrefix = useId();
  const [ackNotes, setAckNotes] = useState<Record<number, string>>({});
  const [openAppealVisitId, setOpenAppealVisitId] = useState<number | null>(null);
  const [appealCriteria, setAppealCriteria] = useState<string[]>(["CV-01"]);
  const [appealReasonAr, setAppealReasonAr] = useState("");
  const [appealEvidenceNoteAr, setAppealEvidenceNoteAr] = useState("");

  const [resolveDecisionByAppeal, setResolveDecisionByAppeal] = useState<
    Record<number, "upheld" | "partially_upheld" | "dismissed">
  >({});
  const [resolveNoteByAppeal, setResolveNoteByAppeal] = useState<Record<number, string>>({});
  const [resolveScoreByAppeal, setResolveScoreByAppeal] = useState<Record<number, string>>({});

  const liveScore = useMemo(
    () => computeClassroomVisitScore(draft.criteriaScores),
    [draft.criteriaScores],
  );

  const handleCriterionScore = (criterionId: string, score: number) => {
    onDraftChange({
      criteriaScores: {
        ...draft.criteriaScores,
        [criterionId]: score,
      },
    });
  };

  const handleSubmitBuilder = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.teacherUserId || !draft.subjectAr.trim() || !draft.lessonTitleAr.trim()) return;
    await onCreateVisit(draft);
  };

  const toggleAppealCriterion = (code: string) => {
    setAppealCriteria((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : [...prev, code],
    );
  };

  return (
    <div className="space-y-6" data-testid="class-visit-studio-view">
      {/* Tabs */}
      <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
        <div
          role="tablist"
          aria-label="أقسام استمارة الزيارة الصفية"
          className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "builder"}
            data-testid="class-visit-tab-builder"
            onClick={() => onTabChange("builder")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "builder"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            توثيق زيارة صفية ({formatLaunchOpsCount(25, "criterion", numeralMode)})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "visits-log"}
            data-testid="class-visit-tab-log"
            onClick={() => onTabChange("visits-log")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "visits-log"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <Scale className="h-4 w-4" aria-hidden="true" />
            سجل الزيارات والإقرار والتظلّم ({formatLaunchOpsNumber(visits.length, numeralMode)})
          </button>
        </div>
      </div>

      {conflictOrErrorMessage && (
        <div
          role="alert"
          data-testid="class-visit-error-alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs leading-6 text-rose-950"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{conflictOrErrorMessage}</span>
          </div>
          {onDismissError && (
            <button
              type="button"
              onClick={onDismissError}
              className="shrink-0 rounded-lg px-2 py-1 font-bold text-rose-800 hover:bg-rose-100"
            >
              إغلاق
            </button>
          )}
        </div>
      )}

      {/* TAB 1: 25-Criteria Classroom Observation Builder */}
      {activeTab === "builder" && (
        <form
          onSubmit={handleSubmitBuilder}
          className="space-y-6"
          data-testid="class-visit-builder-form"
        >
          {/* Metadata + Voice Auto-Fill (`C-12`) + Live Score Card */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-black text-slate-950">
                  بيانات الزيارة الصفية والملاحظة الميدانية
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  استمارة معتمدة من {formatLaunchOpsCount(5, "domain", numeralMode)} ×{" "}
                  {formatLaunchOpsCount(5, "criterion", numeralMode)} مع مهلة تظلّم{" "}
                  {formatLaunchOpsCount(CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS, "day", numeralMode)} عمل سعودية.
                </p>
              </div>
              {voiceFillSlot && <div className="shrink-0">{voiceFillSlot}</div>}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label
                  htmlFor={`${idPrefix}-teacher`}
                  className="block text-xs font-bold text-slate-700"
                >
                  المعلم / المعلمة (عضو نشط بالمدرسة) <span className="text-rose-600">*</span>
                </label>
                {members.length > 0 ? (
                  <select
                    id={`${idPrefix}-teacher`}
                    required
                    value={draft.teacherUserId || ""}
                    onChange={(e) => onDraftChange({ teacherUserId: Number(e.target.value) || 0 })}
                    data-testid="class-visit-teacher-select"
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  >
                    <option value="">اختر المعلم...</option>
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.nameAr} (#{m.userId})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`${idPrefix}-teacher`}
                    type="number"
                    min={1}
                    required
                    value={draft.teacherUserId || ""}
                    onChange={(e) => onDraftChange({ teacherUserId: Number(e.target.value) || 0 })}
                    placeholder="معرّف المعلم في المدرسة"
                    data-testid="class-visit-teacher-input"
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                )}
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-subject`}
                  className="block text-xs font-bold text-slate-700"
                >
                  المادة الدراسية <span className="text-rose-600">*</span>
                </label>
                <input
                  id={`${idPrefix}-subject`}
                  type="text"
                  required
                  value={draft.subjectAr}
                  onChange={(e) => onDraftChange({ subjectAr: e.target.value })}
                  data-testid="class-visit-subject-input"
                  className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-grade`}
                  className="block text-xs font-bold text-slate-700"
                >
                  الصف والفصل <span className="text-rose-600">*</span>
                </label>
                <input
                  id={`${idPrefix}-grade`}
                  type="text"
                  required
                  value={draft.gradeLabelAr}
                  onChange={(e) => onDraftChange({ gradeLabelAr: e.target.value })}
                  className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-lesson`}
                  className="block text-xs font-bold text-slate-700"
                >
                  عنوان الدرس <span className="text-rose-600">*</span>
                </label>
                <input
                  id={`${idPrefix}-lesson`}
                  type="text"
                  required
                  value={draft.lessonTitleAr}
                  onChange={(e) => onDraftChange({ lessonTitleAr: e.target.value })}
                  data-testid="class-visit-lesson-input"
                  className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-date`}
                  className="block text-xs font-bold text-slate-700"
                >
                  تاريخ الزيارة
                </label>
                <input
                  id={`${idPrefix}-date`}
                  type="date"
                  value={draft.visitDateIso}
                  onChange={(e) => onDraftChange({ visitDateIso: e.target.value })}
                  className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-type`}
                  className="block text-xs font-bold text-slate-700"
                >
                  نوع الزيارة
                </label>
                <select
                  id={`${idPrefix}-type`}
                  value={draft.visitType}
                  onChange={(e) => onDraftChange({ visitType: e.target.value as ClassroomVisitType })}
                  className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                >
                  {CLASSROOM_VISIT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {CLASSROOM_VISIT_TYPE_LABELS_AR[t]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Live Weighted Score Bar (/100) */}
            <div
              data-testid="class-visit-live-score-card"
              className="rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46]/10 via-[#FCFBF7] to-white p-4"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold text-[#0D5C46]">
                    الدرجة الموزونة الحية للزيارة الصفية
                  </p>
                  <p className="mt-0.5 text-2xl font-black text-slate-950 tabular-nums">
                    {formatLaunchOpsNumber(liveScore.weightedScore100, numeralMode)} /{" "}
                    {formatLaunchOpsNumber(100, numeralMode)}{" "}
                    <span className="text-sm font-extrabold text-[#0D5C46]">
                      ({liveScore.gradeLabelAr})
                    </span>
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {liveScore.domainAverages.map((dom) => (
                    <div
                      key={dom.domainId}
                      className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-center"
                    >
                      <p className="truncate text-[10px] font-bold text-slate-500">{dom.titleAr}</p>
                      <p className="text-xs font-black text-[#0D5C46] tabular-nums">
                        {formatLaunchOpsNumber(dom.score20, numeralMode)}/
                        {formatLaunchOpsNumber(20, numeralMode)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 5 Domains × 5 Criteria = 25 Criteria Scoring Matrix */}
          <div className="space-y-4" data-testid="class-visit-25-criteria-matrix">
            {CLASSROOM_VISIT_DOMAINS_5.map((domain) => {
              const domainCriteria = CLASSROOM_VISIT_CRITERIA_25.filter(
                (c) => c.domainId === domain.id,
              );
              const domAvg = liveScore.domainAverages.find((d) => d.domainId === domain.id);
              return (
                <section
                  key={domain.id}
                  data-testid={`class-visit-domain-${domain.id}`}
                  className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h3 className="text-sm font-black text-slate-950">
                      المجال {formatLaunchOpsNumber(domain.order, numeralMode)}: {domain.titleAr}
                    </h3>
                    <span className="rounded-full bg-[#0D5C46]/10 px-3 py-1 text-xs font-black text-[#0D5C46] tabular-nums">
                      {formatLaunchOpsNumber(domAvg?.score20 ?? 0, numeralMode)} /{" "}
                      {formatLaunchOpsNumber(domain.weightPercent, numeralMode)} ({formatLaunchOpsNumber(domAvg?.percent ?? 0, numeralMode)}%)
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {domainCriteria.map((criterion) => {
                      const val = draft.criteriaScores[criterion.id] ?? 4;
                      return (
                        <div
                          key={criterion.id}
                          data-testid={`criterion-row-${criterion.id}`}
                          className="flex flex-col gap-2 rounded-2xl border border-slate-100 bg-[#F9FBF9] p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="ml-2 inline-block rounded-md bg-white px-2 py-0.5 font-mono text-[10px] font-black text-[#0D5C46]">
                              {criterion.id}
                            </span>
                            <span className="text-xs font-bold leading-6 text-slate-900">
                              {criterion.labelAr}
                            </span>
                          </div>

                          <div
                            role="radiogroup"
                            aria-label={`تقييم المعيار ${criterion.id}`}
                            className="flex shrink-0 items-center gap-1"
                          >
                            {[1, 2, 3, 4, 5].map((score) => (
                              <button
                                key={score}
                                type="button"
                                role="radio"
                                aria-checked={val === score}
                                onClick={() => handleCriterionScore(criterion.id, score)}
                                className={`h-9 w-9 rounded-lg text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
                                  val === score
                                    ? "bg-[#0D5C46] text-[#F3DFA2] shadow-xs"
                                    : "border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50"
                                }`}
                              >
                                {formatLaunchOpsNumber(score, numeralMode)}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Qualitative Feedback & Submit */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-black text-slate-950">
              التغذية الراجعة التطويرية والتوصيات
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label
                  htmlFor={`${idPrefix}-strengths`}
                  className="block text-xs font-bold text-slate-700"
                >
                  نقاط القوة الملاحظة
                </label>
                <textarea
                  id={`${idPrefix}-strengths`}
                  rows={3}
                  value={draft.strengthsAr}
                  onChange={(e) => onDraftChange({ strengthsAr: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-xs leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-improve`}
                  className="block text-xs font-bold text-slate-700"
                >
                  جوانب التحسين المقترحة
                </label>
                <textarea
                  id={`${idPrefix}-improve`}
                  rows={3}
                  value={draft.improvementAreasAr}
                  onChange={(e) => onDraftChange({ improvementAreasAr: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-xs leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-recs`}
                  className="block text-xs font-bold text-slate-700"
                >
                  التوصيات وخطوات المتابعة
                </label>
                <textarea
                  id={`${idPrefix}-recs`}
                  rows={3}
                  value={draft.recommendationsAr}
                  onChange={(e) => onDraftChange({ recommendationsAr: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-xs leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D5C46]">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                يُتاح للمعلم الاطلاع أو التظلّم الرسمي خلال 5 أيام عمل سعودية
              </span>
              <button
                type="submit"
                disabled={isSubmittingVisit}
                data-testid="submit-classroom-visit-btn"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
              >
                <Send className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {isSubmittingVisit ? "جارٍ اعتماد الاستمارة..." : "حفظ واعتماد استمارة الزيارة الصفية"}
              </button>
            </div>
          </section>
        </form>
      )}

      {/* TAB 2: Visits Log, Teacher Acknowledgement, Formal Appeal & Principal Resolution */}
      {activeTab === "visits-log" && (
        <section className="space-y-4" data-testid="class-visit-log-section">
          {visits.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
              لا توجد زيارات صفية مسجّلة حتى الآن.
            </div>
          ) : (
            visits.map((visit) => {
              const appeal = visit.activeAppeal;
              const decision = resolveDecisionByAppeal[appeal?.id ?? 0] ?? "partially_upheld";
              return (
                <article
                  key={visit.id}
                  data-testid={`class-visit-card-${visit.id}`}
                  className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[#0D5C46]/10 px-3 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                          {CLASSROOM_VISIT_TYPE_LABELS_AR[visit.visitType]}
                        </span>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-0.5 text-[11px] font-bold text-slate-700">
                          {CLASSROOM_VISIT_STATUS_LABELS_AR[visit.status]}
                        </span>
                        <span className="text-xs font-bold text-slate-500">
                          التاريخ: {formatLaunchOpsNumber(visit.visitDateIso, numeralMode)}
                        </span>
                      </div>
                      <h3 className="text-base font-black text-slate-950">
                        {visit.lessonTitleAr} — {visit.subjectAr} ({visit.gradeLabelAr})
                      </h3>
                      <p className="text-xs text-slate-600">
                        المعلم: <strong className="text-slate-900">{visit.teacherNameAr}</strong> ·
                        المقوّم: <strong className="text-slate-900">{visit.observerNameAr}</strong> ·
                        آخر موعد للتظلّم:{" "}
                        <strong dir="ltr">{visit.appealDeadlineIso}</strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="rounded-2xl border border-[#C8A24B]/45 bg-[#FCFBF7] px-4 py-2 text-center">
                        <p className="text-[10px] font-bold text-slate-500">الدرجة الموزونة</p>
                        <p className="text-xl font-black text-[#0D5C46] tabular-nums">
                          {formatLaunchOpsNumber(visit.weightedScore100, numeralMode)}/
                          {formatLaunchOpsNumber(100, numeralMode)}
                        </p>
                        <p className="text-[10px] font-bold text-[#8A6110]">{visit.performanceTierAr}</p>
                      </div>

                      <button
                        type="button"
                        disabled={exportingVisitId === visit.id}
                        data-testid={`export-visit-pdf-${visit.id}`}
                        onClick={() => void onExportVisitPdf(visit.id)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                      >
                        <Download className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                        {exportingVisitId === visit.id ? "جارٍ التصدير..." : "PDF"}
                      </button>
                    </div>
                  </div>

                  {/* Teacher Acknowledgement & Appeal Trigger */}
                  {visit.canAcknowledge && visit.status === "submitted" && (
                    <div className="flex flex-col gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        aria-label="ملاحظة المعلم عند الاطلاع"
                        value={ackNotes[visit.id] ?? ""}
                        onChange={(e) =>
                          setAckNotes((prev) => ({ ...prev, [visit.id]: e.target.value }))
                        }
                        placeholder="ملاحظة المعلم على الزيارة (اختياري)..."
                        className="min-h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={acknowledgingVisitId === visit.id}
                        data-testid={`ack-visit-btn-${visit.id}`}
                        onClick={() =>
                          void onAcknowledgeVisit({
                            observationId: visit.id,
                            teacherAckNoteAr: ackNotes[visit.id]?.trim() || undefined,
                          })
                        }
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
                      >
                        <CheckCircle2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                        تأكيد اطلاع المعلم
                      </button>
                    </div>
                  )}

                  {visit.canSubmitAppeal && !appeal && visit.status !== "finalized" && (
                    <div className="border-t border-slate-100 pt-3">
                      {openAppealVisitId !== visit.id ? (
                        <button
                          type="button"
                          data-testid={`open-appeal-form-${visit.id}`}
                          onClick={() => setOpenAppealVisitId(visit.id)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-black text-amber-950 hover:bg-amber-100"
                        >
                          <Scale className="h-4 w-4" aria-hidden="true" />
                          رفع تظلّم رسمي على معايير الزيارة (قناة التظلّم C-07)
                        </button>
                      ) : (
                        <div
                          data-testid={`appeal-form-${visit.id}`}
                          className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50/60 p-4"
                        >
                          <p className="text-xs font-black text-amber-950">
                            تقديم طلب تظلّم رسمي (مهلة البت: 5 أيام عمل سعودية)
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {CLASSROOM_VISIT_CRITERIA_25.slice(0, 10).map((c) => {
                              const active = appealCriteria.includes(c.id);
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => toggleAppealCriterion(c.id)}
                                  className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                                    active
                                      ? "bg-[#0D5C46] text-white"
                                      : "border border-slate-300 bg-white text-slate-700"
                                  }`}
                                >
                                  {c.id}
                                </button>
                              );
                            })}
                          </div>
                          <textarea
                            rows={2}
                            value={appealReasonAr}
                            onChange={(e) => setAppealReasonAr(e.target.value)}
                            placeholder="اذكر مبررات التظلّم بدقة (10 أحرف على الأقل)..."
                            className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900"
                          />
                          <input
                            type="text"
                            value={appealEvidenceNoteAr}
                            onChange={(e) => setAppealEvidenceNoteAr(e.target.value)}
                            placeholder="شاهد أو مرجع داعم (اختياري)..."
                            className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={
                                submittingAppealVisitId === visit.id ||
                                appealReasonAr.trim().length < 10
                              }
                              data-testid={`submit-appeal-btn-${visit.id}`}
                              onClick={() =>
                                void onSubmitAppeal({
                                  observationId: visit.id,
                                  disputedCriteriaCodes: appealCriteria,
                                  reasonAr: appealReasonAr.trim(),
                                  supportingEvidenceNoteAr: appealEvidenceNoteAr.trim() || undefined,
                                })
                              }
                              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
                            >
                              إرسال التظلّم الرسمي
                            </button>
                            <button
                              type="button"
                              onClick={() => setOpenAppealVisitId(null)}
                              className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Active Appeal & Principal Resolution Panel */}
                  {appeal && (
                    <div
                      data-testid={`visit-appeal-panel-${appeal.id}`}
                      className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50/50 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Gavel className="h-4 w-4 text-amber-800" aria-hidden="true" />
                          <span className="text-xs font-black text-amber-950">
                            طلب تظلّم مفتوح — المعايير: {appeal.disputedCriteriaCodes.join("، ")}
                          </span>
                        </div>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${getAppealStatusBadgeClass(appeal.status)}`}
                        >
                          {CLASSROOM_VISIT_APPEAL_STATUS_LABELS_AR[appeal.status]}
                        </span>
                      </div>

                      <p className="text-xs leading-6 text-slate-800">{appeal.reasonAr}</p>
                      <p className="text-[11px] font-bold text-slate-500">
                        استحقاق البت النظامي (SLA): <span dir="ltr">{appeal.slaDueDateIso}</span>
                      </p>

                      {visit.canResolveAppeal &&
                        (appeal.status === "pending" || appeal.status === "under_review") && (
                          <div className="space-y-2.5 border-t border-amber-200 pt-3">
                            <p className="text-xs font-black text-[#0D5C46]">
                              لوحة البت في التظلّم (مدير / مديرة المدرسة أو الوكيل)
                            </p>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <select
                                aria-label="قرار البت في التظلّم"
                                value={decision}
                                onChange={(e) =>
                                  setResolveDecisionByAppeal((prev) => ({
                                    ...prev,
                                    [appeal.id]: e.target.value as
                                      | "upheld"
                                      | "partially_upheld"
                                      | "dismissed",
                                  }))
                                }
                                className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
                              >
                                <option value="upheld">قبول التظلّم بالكامل وتعديل الدرجة</option>
                                <option value="partially_upheld">قبول جزئي للتظلّم وتعديل الدرجة</option>
                                <option value="dismissed">تأييد التقييم الأصلي وإغلاق التظلّم</option>
                              </select>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                aria-label="الدرجة المعدلة من 100"
                                value={resolveScoreByAppeal[appeal.id] ?? ""}
                                onChange={(e) =>
                                  setResolveScoreByAppeal((prev) => ({
                                    ...prev,
                                    [appeal.id]: e.target.value,
                                  }))
                                }
                                placeholder="الدرجة المعدّلة /100 (اختياري)"
                                className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                              />
                              <button
                                type="button"
                                disabled={
                                  resolvingAppealId === appeal.id ||
                                  (resolveNoteByAppeal[appeal.id]?.trim().length ?? 0) < 5
                                }
                                data-testid={`resolve-appeal-btn-${appeal.id}`}
                                onClick={() =>
                                  void onResolveAppeal({
                                    appealId: appeal.id,
                                    decision,
                                    resolutionNoteAr: (resolveNoteByAppeal[appeal.id] ?? "").trim(),
                                    adjustedWeightedScore100: resolveScoreByAppeal[appeal.id]
                                      ? Number(resolveScoreByAppeal[appeal.id])
                                      : undefined,
                                  })
                                }
                                className="inline-flex min-h-10 items-center justify-center rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-50"
                              >
                                اعتماد قرار البت
                              </button>
                            </div>
                            <input
                              type="text"
                              aria-label="حيثيات قرار البت في التظلّم"
                              value={resolveNoteByAppeal[appeal.id] ?? ""}
                              onChange={(e) =>
                                setResolveNoteByAppeal((prev) => ({
                                  ...prev,
                                  [appeal.id]: e.target.value,
                                }))
                              }
                              placeholder="اكتب حيثيات قرار البت في التظلّم (5 أحرف على الأقل)..."
                              className="w-full min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                            />
                          </div>
                        )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}
    </div>
  );
}

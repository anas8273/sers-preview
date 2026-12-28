/**
 * Tab 4 — رعاية الموهوبين المتقدمة (GIFT-NOM)
 * - Staged workflow: `nominated` -> `participated` / `withdrawn_no_show` -> `result_recorded`
 * - Hard `409 GIFTED_WINNER_NOT_ELIGIBLE` absent/withdrawn winner guard alert
 * - Enrichment care plan builder
 */
import { useState } from "react";
import { Award, CheckCircle2, Plus, ShieldAlert, Sparkles, X } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  GIFTED_AWARD_LEVELS,
  GIFTED_NATIONAL_OPPORTUNITIES,
  type GiftedAwardLevel,
  type GiftedWorkflowStatus,
} from "@shared/specialist-deepening-contracts";
import {
  GIFTED_AWARD_LEVEL_LABELS_AR,
  GIFTED_STATUS_TONES,
  GIFTED_WORKFLOW_STATUS_LABELS_AR,
  formatS13Count,
  formatS13Number,
  formatS13Text,
  type ExtractedSpecialistS13Error,
} from "./specialists-v2-formatters";
import type { GiftedNominationCareView } from "./specialists-v2-ui-types";

export interface CreateGiftedCarePlanPayload {
  studentAliasId: string;
  gradeLabelAr: string;
  opportunityKey: string;
  opportunityTitleAr: string;
  talentDomainAr: string;
  mentorNameAr: string;
  enrichmentProgramAr: string;
  projectTitleAr?: string;
  milestonesAr: string[];
}

export interface TransitionGiftedStatusPayload {
  recordId: number;
  nextStatus: GiftedWorkflowStatus;
  awardLevel?: GiftedAwardLevel;
}

export interface GiftedCareWorkflowTabProps {
  records: readonly GiftedNominationCareView[];
  errorAlert: ExtractedSpecialistS13Error | null;
  numeralMode: NumeralMode;
  isCreating?: boolean;
  isTransitioning?: boolean;
  onCreateCarePlan: (payload: CreateGiftedCarePlanPayload) => void | Promise<void>;
  onTransitionStatus: (payload: TransitionGiftedStatusPayload) => void | Promise<void>;
  onDismissAlert: () => void;
}

export function GiftedCareWorkflowTab({
  records,
  errorAlert,
  numeralMode,
  isCreating = false,
  isTransitioning = false,
  onCreateCarePlan,
  onTransitionStatus,
  onDismissAlert,
}: GiftedCareWorkflowTabProps) {
  const [studentAliasId, setStudentAliasId] = useState("GIFT-STD-401");
  const [gradeLabelAr, setGradeLabelAr] = useState("الثاني الثانوي");
  const [opportunityKey, setOpportunityKey] = useState<string>(
    GIFTED_NATIONAL_OPPORTUNITIES[1].key,
  );
  const [talentDomainAr, setTalentDomainAr] = useState("البحث العلمي والابتكار التقني");
  const [mentorNameAr, setMentorNameAr] = useState("أ. ماجد العتيبي");
  const [enrichmentProgramAr, setEnrichmentProgramAr] = useState(
    "معمل إبداع المدرسي للبحث التجريبي",
  );
  const [projectTitleAr, setProjectTitleAr] = useState(
    "نموذج ذكي لترشيد استهلاك المياه في المدارس",
  );
  const [selectedAwardById, setSelectedAwardById] = useState<Record<number, GiftedAwardLevel>>({});

  const activeOpp =
    GIFTED_NATIONAL_OPPORTUNITIES.find((o) => o.key === opportunityKey) ??
    GIFTED_NATIONAL_OPPORTUNITIES[0];

  return (
    <div className="space-y-6" data-testid="gifted-care-workflow-tab">
      {/* Live 409 Absent/Withdrawn Winner Guard Alert */}
      {errorAlert && (
        <div
          role="alert"
          data-testid="gifted-409-alert"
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
            aria-label="إغلاق تنبيه أهلية الفوز للموهوبين"
            className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Enrichment Care Plan & Nomination Form */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                إنشاء خطة رعاية موهوب وترشيح لمسابقة وطنية (GIFT-NOM)
              </h2>
              <p className="text-xs text-slate-600">
                مسار مرحلي مضبوط: مرشّح ← مشارك فعليًا أو منسحب (`withdrawn_no_show`) ← فائز معتمد (مع منع 409 لمن لم يشارك).
              </p>
            </div>
          </div>
          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-black text-amber-950">
            موهبة · إبداع · كانجارو
          </span>
        </div>

        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void onCreateCarePlan({
              studentAliasId: studentAliasId.trim() || "GIFT-STD-401",
              gradeLabelAr: gradeLabelAr.trim() || "الثاني الثانوي",
              opportunityKey: activeOpp.key,
              opportunityTitleAr: activeOpp.titleAr,
              talentDomainAr: talentDomainAr.trim() || "الابتكار العلمي",
              mentorNameAr: mentorNameAr.trim() || "منسق الموهوبين",
              enrichmentProgramAr: enrichmentProgramAr.trim() || "البرنامج الإثرائي المدرسي",
              projectTitleAr: projectTitleAr.trim() || undefined,
              milestonesAr: [
                "إتمام خطة المشروع البحثي",
                "التحكيم المدرسي الأولي",
                "التأهيل للتصفيات الوطنية",
              ],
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
            الصف الدراسي
            <input
              type="text"
              required
              value={gradeLabelAr}
              onChange={(e) => setGradeLabelAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            الفرصة / المسابقة الوطنية
            <select
              value={opportunityKey}
              onChange={(e) => setOpportunityKey(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              {GIFTED_NATIONAL_OPPORTUNITIES.map((opp) => (
                <option key={opp.key} value={opp.key}>
                  {opp.titleAr}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700">
            مجال الموهبة
            <input
              type="text"
              required
              value={talentDomainAr}
              onChange={(e) => setTalentDomainAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            المشرف / المرشد الأكاديمي
            <input
              type="text"
              required
              value={mentorNameAr}
              onChange={(e) => setMentorNameAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            البرنامج الإثرائي المساند
            <input
              type="text"
              required
              value={enrichmentProgramAr}
              onChange={(e) => setEnrichmentProgramAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>

          <label className="text-xs font-bold text-slate-700 sm:col-span-2">
            عنوان المشروع / المشاركة الإثرائية
            <input
              type="text"
              value={projectTitleAr}
              onChange={(e) => setProjectTitleAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </label>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={isCreating}
              data-testid="create-gifted-care-plan-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreating ? "جارٍ حفظ خطة الرعاية..." : "إنشاء خطة الرعاية والترشيح"}
            </button>
          </div>
        </form>
      </section>

      {/* Staged Workflow Cards */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">
            مسار الترشيح والمشاركة والنتائج وحراسة الأهلية (409)
          </h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(records.length, "nomination", numeralMode)}
          </span>
        </div>

        {records.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-600">
            لا توجد ترشيحات موهوبين مسجلة بعد.
          </p>
        ) : (
          <div className="space-y-3">
            {records.map((rec) => {
              const chosenAward = selectedAwardById[rec.id] ?? "national_winner";
              return (
                <article
                  key={rec.id}
                  data-testid={`gifted-record-${rec.id}`}
                  className="space-y-3 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 text-xs"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[#0D5C46] px-2.5 py-0.5 font-mono font-black text-[#F3DFA2]">
                          {rec.studentAliasId}
                        </span>
                        <span className="font-black text-slate-900">
                          {rec.opportunityTitleAr}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-black ${GIFTED_STATUS_TONES[rec.status]}`}
                        >
                          {GIFTED_WORKFLOW_STATUS_LABELS_AR[rec.status]}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        {rec.gradeLabelAr}
                        {rec.carePlan
                          ? ` · المجال: ${rec.carePlan.talentDomainAr} · المشرف: ${rec.carePlan.mentorNameAr}`
                          : ""}
                        {rec.awardLevel
                          ? ` · الجائزة: ${GIFTED_AWARD_LEVEL_LABELS_AR[rec.awardLevel]}`
                          : ""}
                      </p>
                    </div>
                  </div>

                  {/* Staged Workflow Transition Buttons */}
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-2.5">
                    <button
                      type="button"
                      disabled={isTransitioning}
                      data-testid={`gifted-mark-participated-${rec.id}`}
                      onClick={() =>
                        void onTransitionStatus({
                          recordId: rec.id,
                          nextStatus: "participated",
                        })
                      }
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-[11px] font-black text-emerald-900 hover:bg-emerald-100"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      توثيق المشاركة الفعلية
                    </button>

                    <button
                      type="button"
                      disabled={isTransitioning}
                      data-testid={`gifted-mark-withdrawn-${rec.id}`}
                      onClick={() =>
                        void onTransitionStatus({
                          recordId: rec.id,
                          nextStatus: "withdrawn_no_show",
                        })
                      }
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 text-[11px] font-black text-rose-900 hover:bg-rose-100"
                    >
                      منسحب / لم يحضر (withdrawn_no_show)
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        aria-label={`مستوى الجائزة للسجل ${rec.id}`}
                        value={chosenAward}
                        onChange={(e) =>
                          setSelectedAwardById((prev) => ({
                            ...prev,
                            [rec.id]: e.target.value as GiftedAwardLevel,
                          }))
                        }
                        className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-800"
                      >
                        {GIFTED_AWARD_LEVELS.map((lvl) => (
                          <option key={lvl} value={lvl}>
                            {GIFTED_AWARD_LEVEL_LABELS_AR[lvl]}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={isTransitioning}
                        data-testid={`gifted-award-winner-${rec.id}`}
                        onClick={() =>
                          void onTransitionStatus({
                            recordId: rec.id,
                            nextStatus: "result_recorded",
                            awardLevel: chosenAward,
                          })
                        }
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-[#0D5C46] px-3 text-[11px] font-black text-white hover:bg-[#0A4A38]"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                        اعتماد الفوز والنتيجة
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

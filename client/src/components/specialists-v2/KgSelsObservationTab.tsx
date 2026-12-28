/**
 * Tab 3 — رياض الأطفال (OBS-CHILD SELS — 7 Developmental Domains)
 * - Live optimistic `revision` 409 conflict recovery banner (`ConflictRecoveryAlert`)
 * - 3-state indicator evaluation (`observed` / `not_shown` / `no_opportunity` excluded from denominator)
 */
import { useState } from "react";
import { Baby, CheckCircle2, Plus, RefreshCw } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  KG_LEVELS,
  KG_OBSERVATION_STATES,
  SELS_DOMAINS_7,
  type KgLevel,
  type KgObservationState,
  type KgSelsIndicatorObservation,
} from "@shared/specialist-deepening-contracts";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import {
  KG_LEVEL_LABELS_AR,
  KG_OBSERVATION_STATE_LABELS_AR,
  formatS13Count,
  formatS13Number,
  formatS13Text,
  type ExtractedSpecialistS13Error,
} from "./specialists-v2-formatters";
import type { KgChildObservationView } from "./specialists-v2-ui-types";

export interface CreateKgObservationPayload {
  childAliasId: string;
  kgLevel: KgLevel;
  academicTerm: string;
  observationDateIso: string;
  indicators: KgSelsIndicatorObservation[];
  teacherSummaryAr?: string;
}

export interface UpdateKgObservationPayload {
  observationId: number;
  expectedRevision: number;
  indicators: KgSelsIndicatorObservation[];
  teacherSummaryAr?: string;
}

export interface KgSelsObservationTabProps {
  observations: readonly KgChildObservationView[];
  conflictAlert: ExtractedSpecialistS13Error | null;
  numeralMode: NumeralMode;
  isCreating?: boolean;
  isUpdating?: boolean;
  isReloadingConflict?: boolean;
  onCreateObservation: (payload: CreateKgObservationPayload) => void | Promise<void>;
  onUpdateObservation: (payload: UpdateKgObservationPayload) => void | Promise<void>;
  onReloadFromServer: () => void | Promise<void>;
  onDismissConflict: () => void;
}

function buildDefaultSelsIndicators(): KgSelsIndicatorObservation[] {
  return SELS_DOMAINS_7.map((domain) => {
    const first = domain.indicators[0];
    return {
      domainId: domain.id,
      indicatorCode: first.code,
      indicatorTitleAr: first.titleAr,
      state: "observed" as KgObservationState,
    };
  });
}

export function KgSelsObservationTab({
  observations,
  conflictAlert,
  numeralMode,
  isCreating = false,
  isUpdating = false,
  isReloadingConflict = false,
  onCreateObservation,
  onUpdateObservation,
  onReloadFromServer,
  onDismissConflict,
}: KgSelsObservationTabProps) {
  const [childAliasId, setChildAliasId] = useState("KG-CHILD-301");
  const [kgLevel, setKgLevel] = useState<KgLevel>("kg3_prep");
  const [academicTerm, setAcademicTerm] = useState("1448-T2");
  const [observationDateIso, setObservationDateIso] = useState("2026-12-28");
  const [teacherSummaryAr, setTeacherSummaryAr] = useState(
    "تفاعل إيجابي في الأركان التعليمية مع تطور لغوي وحركي ملحوظ.",
  );
  const [draftIndicators, setDraftIndicators] = useState<KgSelsIndicatorObservation[]>(
    buildDefaultSelsIndicators,
  );
  const [copiedLocal, setCopiedLocal] = useState(false);

  function updateDraftState(indicatorCode: string, nextState: KgObservationState) {
    setDraftIndicators((prev) =>
      prev.map((item) =>
        item.indicatorCode === indicatorCode ? { ...item, state: nextState } : item,
      ),
    );
  }

  return (
    <div className="space-y-6" data-testid="kg-sels-observation-tab">
      {/* Live Optimistic Revision 409 Conflict Recovery Banner */}
      {conflictAlert && (
        <div data-testid="kg-revision-conflict-409-banner">
          <ConflictRecoveryAlert
            title={formatS13Text(conflictAlert.titleAr, numeralMode)}
            message={formatS13Text(conflictAlert.messageAr, numeralMode)}
            reloadLabel="تحديث أحدث نسخة من الخادم"
            isReloading={isReloadingConflict}
            onReload={onReloadFromServer}
            copiedLocal={copiedLocal}
            onCopyLocal={async () => {
              if (typeof navigator !== "undefined" && navigator.clipboard) {
                await navigator.clipboard.writeText(teacherSummaryAr);
                setCopiedLocal(true);
              }
            }}
            onDismiss={onDismissConflict}
          />
        </div>
      )}

      {/* 7 Official Saudi Early Learning Standards (SELS) Overview Cards */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Baby className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                معايير التعلم المبكر النمائية الـ {formatS13Number(7, numeralMode)} (OBS-CHILD SELS)
              </h2>
              <p className="text-xs text-slate-600">
                تُستبعد حالة «لم تتح فرصة الملاحظة» تلقائيًا من البسط والمقام لحماية دقة التقييم النمائي للطفل.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#0D5C46] px-3 py-1 text-xs font-black text-[#F3DFA2]">
            {formatS13Count(SELS_DOMAINS_7.length, "domain", numeralMode)}
          </span>
        </div>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void onCreateObservation({
              childAliasId: childAliasId.trim() || "KG-CHILD-301",
              kgLevel,
              academicTerm: academicTerm.trim() || "1448-T2",
              observationDateIso,
              indicators: draftIndicators,
              teacherSummaryAr: teacherSummaryAr.trim() || undefined,
            });
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-bold text-slate-700">
              رمز الطفل المشفّر (PDPL)
              <input
                type="text"
                required
                value={childAliasId}
                onChange={(e) => setChildAliasId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              المستوى النمائي
              <select
                value={kgLevel}
                onChange={(e) => setKgLevel(e.target.value as KgLevel)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                {KG_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {KG_LEVEL_LABELS_AR[lvl]}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-700">
              الفصل الدراسي
              <input
                type="text"
                value={academicTerm}
                onChange={(e) => setAcademicTerm(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              تاريخ الملاحظة
              <input
                type="date"
                value={observationDateIso}
                onChange={(e) => setObservationDateIso(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
          </div>

          {/* 7 SELS Domain Selector Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="sels-7-domains-grid">
            {SELS_DOMAINS_7.map((domain) => {
              const current = draftIndicators.find((i) => i.domainId === domain.id);
              const selectedState = current?.state ?? "observed";
              return (
                <article
                  key={domain.id}
                  data-testid={`sels-domain-${domain.code}`}
                  className="space-y-2 rounded-xl border border-slate-200 bg-[#F8FAF9] p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded bg-[#0D5C46] px-2 py-0.5 font-mono text-[10px] font-black text-[#F3DFA2]">
                      {domain.code}
                    </span>
                    <span className="font-black text-slate-900">{domain.titleAr}</span>
                  </div>
                  <p className="text-[11px] leading-5 text-slate-600">{domain.descriptionAr}</p>
                  <p className="text-[11px] font-bold text-slate-800">
                    المؤشر: {domain.indicators[0].titleAr}
                  </p>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label={`حالة ${domain.titleAr}`}>
                    {KG_OBSERVATION_STATES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={selectedState === st}
                        onClick={() => updateDraftState(domain.indicators[0].code, st)}
                        className={`min-h-9 rounded-lg px-2.5 text-[11px] font-black transition ${
                          selectedState === st
                            ? "bg-[#0D5C46] text-white"
                            : "border border-slate-300 bg-white text-slate-700 hover:border-[#0D5C46]"
                        }`}
                      >
                        {KG_OBSERVATION_STATE_LABELS_AR[st]}
                      </button>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>

          <label className="block text-xs font-bold text-slate-700">
            الملخص الوصفي الإيجابي لمعلمة الروضة
            <textarea
              rows={2}
              value={teacherSummaryAr}
              onChange={(e) => setTeacherSummaryAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </label>

          <button
            type="submit"
            disabled={isCreating}
            data-testid="create-kg-observation-btn"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
          >
            <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isCreating ? "جارٍ حفظ بطاقة الملاحظة..." : "حفظ بطاقة الملاحظة النمائية (SELS)"}
          </button>
        </form>
      </section>

      {/* Saved Observations List with Optimistic Revision Lock Update */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">
            سجل بطاقات الملاحظة النمائية (مع قفل التحديث المتزامن Revision)
          </h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(observations.length, "observation", numeralMode)}
          </span>
        </div>

        {observations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-600">
            لا توجد بطاقات ملاحظة محفوظة بعد.
          </p>
        ) : (
          <div className="space-y-3">
            {observations.map((obs) => (
              <article
                key={obs.id}
                className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[#0D5C46] px-2 py-0.5 font-mono font-black text-[#F3DFA2]">
                      {obs.childAliasId}
                    </span>
                    <span className="font-black text-slate-900">
                      {KG_LEVEL_LABELS_AR[obs.kgLevel]}
                    </span>
                    <span className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                      Rev #{formatS13Number(obs.revision, numeralMode)}
                    </span>
                    {obs.progress.earlyReferralRecommended && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-black text-amber-950">
                        توصية تدخل مبكر مساند
                      </span>
                    )}
                  </div>
                  <p className="font-bold text-[#0D5C46]">
                    التحقق النمائي: {formatS13Text(obs.progress.statusLabelAr, numeralMode)} · مستبعدة (عدم إتاحة فرصة):{" "}
                    {formatS13Number(obs.progress.noOpportunityCount, numeralMode)}
                  </p>
                  {obs.teacherSummaryAr && (
                    <p className="text-[11px] text-slate-600">{obs.teacherSummaryAr}</p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isUpdating}
                  data-testid={`update-kg-revision-btn-${obs.id}`}
                  onClick={() =>
                    void onUpdateObservation({
                      observationId: obs.id,
                      expectedRevision: obs.revision,
                      indicators: [...obs.indicators],
                      teacherSummaryAr: `${obs.teacherSummaryAr ?? ""} (مراجعة محدثة)`.trim(),
                    })
                  }
                  className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#0D5C46] bg-white px-3.5 text-xs font-black text-[#0D5C46] hover:bg-emerald-50 disabled:opacity-50"
                >
                  {isUpdating ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  حفظ مراجعة #{formatS13Number(obs.revision + 1, numeralMode)}
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

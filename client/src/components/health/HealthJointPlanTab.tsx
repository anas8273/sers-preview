/**
 * Tab 6 — الخطة المشتركة 1448هـ (KS-07)
 * - 1-click «تقرير الصحة الشامل (11 ثانية)» PDF button
 * - All 25 named 1448H programs checklist & pre/post impact tracker
 * - Vaccination QR campaign & parent consents list
 * - 5 Health Committee Minutes studio (HCM-01..HCM-05) with PDF export
 */
import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardList,
  Copy,
  ExternalLink,
  FileDown,
  FileText,
  Save,
  Sparkles,
  Syringe,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  COMMITTEE_MINUTE_STATUSES,
  HEALTH_COMMITTEE_MINUTE_TEMPLATES,
  JOINT_PLAN_1448H_PROGRAMS,
  JOINT_PLAN_PROGRAM_STATUSES,
  type CommitteeMinuteStatus,
  type HealthCommitteeMinuteCode,
  type JointPlanProgramStatus,
} from "@shared/school-health-contracts";
import {
  COMMITTEE_MINUTE_STATUS_LABELS_AR,
  JOINT_PLAN_STATUS_LABELS_AR,
  VACCINATION_DECISION_LABELS_AR,
  buildPublicHealthQrUrl,
  formatHealthCount,
  formatHealthDateAr,
  formatHealthNumber,
  formatHealthPercent,
  formatHealthText,
} from "./health-formatters";
import type {
  CommitteeMinuteView,
  HealthQrCampaignView,
  JointPlanProgramView,
  VaccinationConsentView,
} from "./health-ui-types";

export interface HealthJointPlanTabProps {
  programs: JointPlanProgramView[];
  vaccinationCampaigns: HealthQrCampaignView[];
  vaccinationConsents: VaccinationConsentView[];
  committeeMinutes: CommitteeMinuteView[];
  numeralMode: NumeralMode;
  isExportingReport?: boolean;
  isSeedingPrograms?: boolean;
  savingProgramCode?: string | null;
  isSavingMinute?: boolean;
  downloadingMinuteCode?: string | null;
  onExportElevenSecondReport: () => Promise<void> | void;
  onSeedJointPlan25: () => Promise<void> | void;
  onUpdateProgram: (input: {
    programCode: string;
    status: JointPlanProgramStatus;
    targetBeneficiaries: number;
    reachedBeneficiaries: number;
    preScorePercent?: number | null;
    postScorePercent?: number | null;
    impactNotesAr?: string | null;
  }) => Promise<void> | void;
  onCreateVaccinationCampaign: () => Promise<void> | void;
  onDownloadQrPosterPdf: (campaignId: number) => Promise<void> | void;
  onCopyLink: (url: string) => void;
  onSaveCommitteeMinute: (minute: CommitteeMinuteView) => Promise<void> | void;
  onDownloadCommitteeMinutePdf?: (minuteCode: HealthCommitteeMinuteCode) => Promise<void> | void;
}

export function HealthJointPlanTab({
  programs,
  vaccinationCampaigns,
  vaccinationConsents,
  committeeMinutes,
  numeralMode,
  isExportingReport = false,
  isSeedingPrograms = false,
  savingProgramCode = null,
  isSavingMinute = false,
  downloadingMinuteCode = null,
  onExportElevenSecondReport,
  onSeedJointPlan25,
  onUpdateProgram,
  onCreateVaccinationCampaign,
  onDownloadQrPosterPdf,
  onCopyLink,
  onSaveCommitteeMinute,
  onDownloadCommitteeMinutePdf,
}: HealthJointPlanTabProps) {
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [selectedMinuteCode, setSelectedMinuteCode] =
    useState<HealthCommitteeMinuteCode>("HCM-01");

  // Merge live DB rows with the canonical 25 1448H definitions so all 25 always appear
  const mergedPrograms: JointPlanProgramView[] = useMemo(() => {
    const byCode = new Map(programs.map((p) => [p.programCode, p]));
    return JOINT_PLAN_1448H_PROGRAMS.map((def) => {
      const existing = byCode.get(def.programCode);
      if (existing) return existing;
      return {
        id: def.ordinal,
        programCode: def.programCode,
        ordinal: def.ordinal,
        titleAr: def.titleAr,
        domainAr: def.domainAr,
        targetGroupAr: def.targetGroupAr,
        recommendedTerm: def.recommendedTerm,
        status: "planned",
        targetBeneficiaries: 0,
        reachedBeneficiaries: 0,
        preScorePercent: null,
        postScorePercent: null,
        impactNotesAr: null,
        linkedStandardCodes: [...def.linkedStandardCodes],
      };
    });
  }, [programs]);

  const domains = useMemo(
    () => Array.from(new Set(JOINT_PLAN_1448H_PROGRAMS.map((p) => p.domainAr))),
    [],
  );

  const visiblePrograms = useMemo(
    () =>
      domainFilter === "all"
        ? mergedPrograms
        : mergedPrograms.filter((p) => p.domainAr === domainFilter),
    [mergedPrograms, domainFilter],
  );

  const completedCount = useMemo(
    () =>
      mergedPrograms.filter(
        (p) => p.status === "completed" || p.status === "completed_with_impact",
      ).length,
    [mergedPrograms],
  );
  const completionPct = Math.round((completedCount / JOINT_PLAN_1448H_PROGRAMS.length) * 100);

  // Per-program inline draft state for edits
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        status: JointPlanProgramStatus;
        targetBeneficiaries: number;
        reachedBeneficiaries: number;
        preScorePercent: string;
        postScorePercent: string;
        impactNotesAr: string;
      }
    >
  >({});

  function getProgramDraft(p: JointPlanProgramView) {
    return (
      drafts[p.programCode] ?? {
        status: p.status,
        targetBeneficiaries: p.targetBeneficiaries,
        reachedBeneficiaries: p.reachedBeneficiaries,
        preScorePercent: p.preScorePercent !== null ? String(p.preScorePercent) : "",
        postScorePercent: p.postScorePercent !== null ? String(p.postScorePercent) : "",
        impactNotesAr: p.impactNotesAr ?? "",
      }
    );
  }

  // Committee Minutes Studio state
  const selectedTemplate = useMemo(
    () =>
      HEALTH_COMMITTEE_MINUTE_TEMPLATES.find((t) => t.code === selectedMinuteCode) ??
      HEALTH_COMMITTEE_MINUTE_TEMPLATES[0]!,
    [selectedMinuteCode],
  );

  const savedMinute = useMemo(
    () => committeeMinutes.find((m) => m.minuteCode === selectedMinuteCode),
    [committeeMinutes, selectedMinuteCode],
  );

  const [minuteDrafts, setMinuteDrafts] = useState<
    Partial<
      Record<
        HealthCommitteeMinuteCode,
        {
          meetingDate: string;
          status: CommitteeMinuteStatus;
          agendaText: string;
          decisionsText: string;
        }
      >
    >
  >({});

  const activeMinuteDraft = minuteDrafts[selectedMinuteCode] ?? {
    meetingDate: savedMinute?.meetingDate ?? new Date().toISOString().slice(0, 10),
    status: savedMinute?.status ?? "draft",
    agendaText: (savedMinute?.agendaItems ?? selectedTemplate.defaultAgendaAr).join("\n"),
    decisionsText: (
      savedMinute?.decisions ?? selectedTemplate.defaultDecisionsTemplateAr
    ).join("\n"),
  };

  async function handleSaveMinute(e: React.FormEvent) {
    e.preventDefault();
    const agendaItems = activeMinuteDraft.agendaText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const decisions = activeMinuteDraft.decisionsText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    await onSaveCommitteeMinute({
      id: savedMinute?.id,
      minuteCode: selectedMinuteCode,
      titleAr: selectedTemplate.titleAr,
      meetingDate: activeMinuteDraft.meetingDate,
      status: activeMinuteDraft.status,
      attendees:
        savedMinute?.attendees ??
        selectedTemplate.defaultAttendeeRolesAr.map((roleAr) => ({
          name: roleAr,
          roleAr,
          attended: true,
        })),
      agendaItems,
      decisions,
    });
  }

  return (
    <div className="space-y-6" data-testid="health-joint-plan-tab">
      {/* KS-07 1-Click 11-Second Comprehensive Health Report Hero Strip */}
      <section className="rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 md:flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                الخطة المشتركة 1448هـ (التعليم + الصحة) · KS-07
              </span>
              <span className="rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                {formatHealthNumber(completedCount, numeralMode)} /{" "}
                {formatHealthNumber(JOINT_PLAN_1448H_PROGRAMS.length, numeralMode)} برنامجًا مكتملًا (
                {formatHealthPercent(completionPct, numeralMode)})
              </span>
            </div>
            <h2 className="mt-2.5 text-lg font-black">
              جميع البرامج الـ {formatHealthNumber(25, numeralMode)} المسمّاة + التطعيم QR + المحاضر الـ {formatHealthNumber(5, numeralMode)}
            </h2>
            <p className="mt-1 text-xs leading-6 text-emerald-50/90">
              استخرج تقرير الصحة المدرسية التنفيذي الشامل المنزوع الهوية بضغطة واحدة خلال أقل من 11 ثانية بصيغة A4 PDF جاهز للعرض على مدير أو مديرة المدرسة والزيارة التقويمية.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            {programs.length === 0 && (
              <button
                type="button"
                disabled={isSeedingPrograms}
                onClick={() => void onSeedJointPlan25()}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 text-xs font-black text-white hover:bg-white/20 disabled:opacity-60"
              >
                <ClipboardList className="h-4 w-4" aria-hidden="true" />
                {isSeedingPrograms ? "جارٍ التهيئة..." : "تهيئة الـ 25 برنامجًا"}
              </button>
            )}
            <button
              type="button"
              data-testid="ks07-eleven-second-report-btn"
              disabled={isExportingReport}
              onClick={() => void onExportElevenSecondReport()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#F3DFA2]/50 bg-[#C8A24B] px-5 text-xs font-black text-slate-950 shadow-sm transition hover:bg-[#D5B25E] disabled:opacity-60"
            >
              <FileDown className="h-4 w-4" aria-hidden="true" />
              {isExportingReport
                ? "جارٍ توليد التقرير الشامل..."
                : formatHealthText("تقرير الصحة الشامل (11 ثانية) PDF", numeralMode)}
            </button>
          </div>
        </div>
      </section>

      {/* 25 Named Programs Checklist & Impact Tracker */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-black text-slate-950">
              برامج الخطة المشتركة 1448هـ ({formatHealthNumber(25, numeralMode)} برنامجًا مسمّى)
            </h3>
            <p className="text-xs text-slate-600">
              تحديث حالة التنفيذ والمستفيدين وقياس الأثر القبلي والبعدي لكل برنامج مع الربط بالمعايير.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setDomainFilter("all")}
              className={`min-h-8 rounded-lg px-3 text-xs font-bold ${
                domainFilter === "all"
                  ? "bg-[#0D5C46] text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              الكل ({formatHealthNumber(25, numeralMode)})
            </button>
            {domains.map((dom) => (
              <button
                key={dom}
                type="button"
                onClick={() => setDomainFilter(dom)}
                className={`min-h-8 rounded-lg px-2.5 text-xs font-bold ${
                  domainFilter === dom
                    ? "bg-[#0D5C46] text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {dom}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3" data-testid="joint-plan-25-list">
          {visiblePrograms.map((prog) => {
            const draft = getProgramDraft(prog);
            return (
              <div
                key={prog.programCode}
                className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 space-y-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#0D5C46] px-2 py-0.5 font-mono text-[11px] font-black text-[#F3DFA2]">
                        {prog.programCode}
                      </span>
                      <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                        {prog.domainAr}
                      </span>
                    </div>
                    <h4 className="mt-1.5 text-sm font-black text-slate-950">{prog.titleAr}</h4>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      الفئة المستهدفة: {prog.targetGroupAr}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-black ${
                      prog.status === "completed_with_impact"
                        ? "bg-emerald-100 text-emerald-950"
                        : prog.status === "completed"
                          ? "bg-teal-100 text-teal-950"
                          : prog.status === "in_progress"
                            ? "bg-amber-100 text-amber-950"
                            : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {prog.status === "completed_with_impact" && (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    )}
                    {JOINT_PLAN_STATUS_LABELS_AR[prog.status]}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
                  <label className="text-[11px] font-bold text-slate-700">
                    الحالة
                    <select
                      value={draft.status}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [prog.programCode]: {
                            ...draft,
                            status: e.target.value as JointPlanProgramStatus,
                          },
                        }))
                      }
                      className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold"
                    >
                      {JOINT_PLAN_PROGRAM_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {JOINT_PLAN_STATUS_LABELS_AR[st]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[11px] font-bold text-slate-700">
                    المستهدفون
                    <input
                      type="number"
                      min={0}
                      value={draft.targetBeneficiaries}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [prog.programCode]: {
                            ...draft,
                            targetBeneficiaries: Math.max(0, Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-slate-700">
                    المستفيدون فعليًا
                    <input
                      type="number"
                      min={0}
                      value={draft.reachedBeneficiaries}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [prog.programCode]: {
                            ...draft,
                            reachedBeneficiaries: Math.max(0, Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-slate-700">
                    الأثر القبلي (%)
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={draft.preScorePercent}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [prog.programCode]: { ...draft, preScorePercent: e.target.value },
                        }))
                      }
                      placeholder="—"
                      className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-slate-700">
                    الأثر البعدي (%)
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={draft.postScorePercent}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [prog.programCode]: { ...draft, postScorePercent: e.target.value },
                        }))
                      }
                      placeholder="—"
                      className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs"
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      disabled={savingProgramCode === prog.programCode}
                      onClick={() =>
                        void onUpdateProgram({
                          programCode: prog.programCode,
                          status: draft.status,
                          targetBeneficiaries: draft.targetBeneficiaries,
                          reachedBeneficiaries: draft.reachedBeneficiaries,
                          preScorePercent:
                            draft.preScorePercent !== "" ? Number(draft.preScorePercent) : null,
                          postScorePercent:
                            draft.postScorePercent !== "" ? Number(draft.postScorePercent) : null,
                          impactNotesAr: draft.impactNotesAr.trim() || null,
                        })
                      }
                      className="inline-flex min-h-9 w-full items-center justify-center gap-1 rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      {savingProgramCode === prog.programCode ? "حفظ..." : "حفظ"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Vaccination QR Campaign & Parent Consents */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Syringe className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h3 className="text-base font-black text-slate-950">
                حملات التطعيم وموافقات أولياء الأمور (QR)
              </h3>
              <p className="text-xs text-slate-600">
                إطلاق رابط موافقة التطعيم السريع لأولياء الأمور ورصد الاستجابات مرمّزة وفق PDPL.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onCreateVaccinationCampaign()}
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
          >
            إطلاق حملة موافقة تطعيم QR
          </button>
        </div>

        {vaccinationCampaigns.length > 0 && (
          <div className="space-y-2">
            {vaccinationCampaigns.map((vc) => {
              const url = buildPublicHealthQrUrl("vaccination_consent", vc.publicToken);
              return (
                <div
                  key={vc.id}
                  className="flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-black text-emerald-950">{vc.title}</p>
                    <p className="truncate font-mono text-[11px] text-emerald-900" dir="ltr">
                      {url}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onCopyLink(url)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      نسخ
                    </button>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 text-xs font-bold text-emerald-900"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      فتح
                    </a>
                    <button
                      type="button"
                      onClick={() => void onDownloadQrPosterPdf(vc.id)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-[#C8A24B] px-3 text-xs font-black text-slate-950"
                    >
                      <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ملصق QR
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-right text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <th className="px-3 py-2 font-black">الرمز الطلابي</th>
                <th className="px-3 py-2 font-black">الصف / الشعبة</th>
                <th className="px-3 py-2 font-black">التطعيم</th>
                <th className="px-3 py-2 font-black">قرار ولي الأمر</th>
                <th className="px-3 py-2 font-black">التاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {vaccinationConsents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-5 text-center text-slate-500">
                    لا توجد استجابات موافقات تطعيم مسجلة بعد ({formatHealthCount(0, "consent", numeralMode)}).
                  </td>
                </tr>
              ) : (
                vaccinationConsents.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-mono font-black text-[#0D5C46]">
                      {c.studentAliasCode}
                    </td>
                    <td className="px-3 py-2.5">
                      {c.grade} — {c.section}
                    </td>
                    <td className="px-3 py-2.5 font-semibold">{c.vaccineNameAr}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          c.decision === "consented"
                            ? "bg-emerald-100 text-emerald-900"
                            : c.decision === "declined"
                              ? "bg-rose-100 text-rose-900"
                              : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {VACCINATION_DECISION_LABELS_AR[c.decision]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {formatHealthDateAr(c.submittedAt, numeralMode)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 5 Health Committee Minutes Studio (HCM-01..HCM-05) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h3 className="text-base font-black text-slate-950">
              استوديو محاضر لجنة الصحة المدرسية ({formatHealthCount(5, "minute", numeralMode)})
            </h3>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
            معتمد: {formatHealthNumber(committeeMinutes.filter((m) => m.status === "approved").length, numeralMode)} /{" "}
            {formatHealthNumber(5, numeralMode)}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {HEALTH_COMMITTEE_MINUTE_TEMPLATES.map((tpl) => {
            const exists = committeeMinutes.find((m) => m.minuteCode === tpl.code);
            return (
              <button
                key={tpl.code}
                type="button"
                onClick={() => setSelectedMinuteCode(tpl.code)}
                className={`min-h-10 rounded-xl border px-3.5 text-xs font-bold transition ${
                  selectedMinuteCode === tpl.code
                    ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                    : "border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100"
                }`}
              >
                {tpl.code} · المحضر {formatHealthNumber(tpl.ordinal, numeralMode)}
                {exists?.status === "approved" ? " ✓" : ""}
              </button>
            );
          })}
        </div>

        <form onSubmit={(e) => void handleSaveMinute(e)} className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 space-y-3">
          <div>
            <p className="text-sm font-black text-slate-950">{selectedTemplate.titleAr}</p>
            <p className="text-xs text-slate-600">
              التوقيت المقترح: {selectedTemplate.meetingPeriodAr}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-bold text-slate-700">
              تاريخ الاجتماع
              <input
                type="date"
                value={activeMinuteDraft.meetingDate}
                onChange={(e) =>
                  setMinuteDrafts((prev) => ({
                    ...prev,
                    [selectedMinuteCode]: { ...activeMinuteDraft, meetingDate: e.target.value },
                  }))
                }
                className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              حالة المحضر
              <select
                value={activeMinuteDraft.status}
                onChange={(e) =>
                  setMinuteDrafts((prev) => ({
                    ...prev,
                    [selectedMinuteCode]: {
                      ...activeMinuteDraft,
                      status: e.target.value as CommitteeMinuteStatus,
                    },
                  }))
                }
                className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold"
              >
                {COMMITTEE_MINUTE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {COMMITTEE_MINUTE_STATUS_LABELS_AR[st]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-xs font-bold text-slate-700">
            بنود جدول الأعمال (بند في كل سطر)
            <textarea
              rows={4}
              value={activeMinuteDraft.agendaText}
              onChange={(e) =>
                setMinuteDrafts((prev) => ({
                  ...prev,
                  [selectedMinuteCode]: { ...activeMinuteDraft, agendaText: e.target.value },
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-xs leading-6"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            القرارات والتوصيات (قرار في كل سطر)
            <textarea
              rows={4}
              value={activeMinuteDraft.decisionsText}
              onChange={(e) =>
                setMinuteDrafts((prev) => ({
                  ...prev,
                  [selectedMinuteCode]: { ...activeMinuteDraft, decisionsText: e.target.value },
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-xs leading-6"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="submit"
              disabled={isSavingMinute}
              data-testid="save-committee-minute-btn"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Save className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSavingMinute ? "جارٍ حفظ المحضر..." : `حفظ المحضر (${selectedMinuteCode})`}
            </button>

            {onDownloadCommitteeMinutePdf && (
              <button
                type="button"
                disabled={downloadingMinuteCode === selectedMinuteCode}
                onClick={() => void onDownloadCommitteeMinutePdf(selectedMinuteCode)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#FFFDF5] px-4 text-xs font-black text-slate-900 hover:bg-amber-50 disabled:opacity-60"
              >
                <FileDown className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                {downloadingMinuteCode === selectedMinuteCode
                  ? "جارٍ التوليد..."
                  : "تنزيل المحضر PDF"}
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}

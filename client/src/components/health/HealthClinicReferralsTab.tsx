/**
 * Tab 3 — العيادة وإحالات المركز الصحي
 * - Log clinic visits with explicit `medicationConsentVerified` toggle
 * - Display recent visits + automatic 7-day / 72h pattern alerts
 * - Create & track PHC referrals with live 3-working-day SLA countdown badges
 */
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Hospital,
  Plus,
  ShieldCheck,
  Stethoscope,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CLINIC_VISIT_COMPLAINTS,
  CLINIC_VISIT_DISPOSITIONS,
  CLINIC_VISIT_SEVERITIES,
  CLINIC_VISIT_SOURCE_MODULES,
  PHC_REFERRAL_STATUSES,
  type ClinicVisitComplaint,
  type ClinicVisitDisposition,
  type ClinicVisitSeverity,
  type ClinicVisitSourceModule,
  type PhcReferralStatus,
} from "@shared/school-health-contracts";
import {
  CLINIC_COMPLAINT_LABELS_AR,
  CLINIC_DISPOSITION_LABELS_AR,
  CLINIC_SEVERITY_LABELS_AR,
  CLINIC_SOURCE_LABELS_AR,
  PHC_STATUS_LABELS_AR,
  computePhcSlaCountdown,
  formatHealthCount,
  formatHealthDateAr,
  formatHealthText,
} from "./health-formatters";
import type { ClinicVisitView, PhcReferralView } from "./health-ui-types";

export interface StudentAliasOption {
  id: number;
  studentAliasCode: string;
  grade: string;
  section: string;
}

export interface HealthClinicReferralsTabProps {
  studentAliases: StudentAliasOption[];
  visits: ClinicVisitView[];
  referrals: PhcReferralView[];
  numeralMode: NumeralMode;
  isLoggingVisit?: boolean;
  isCreatingReferral?: boolean;
  updatingReferralId?: number | null;
  onLogClinicVisit: (input: {
    studentAliasId: number;
    sourceModule: ClinicVisitSourceModule;
    complaintCategory: ClinicVisitComplaint;
    severity: ClinicVisitSeverity;
    firstAidAction: string;
    medicationDispensed?: string;
    medicationConsentVerified: boolean;
    disposition: ClinicVisitDisposition;
    guardianNotified: boolean;
  }) => Promise<void> | void;
  onCreatePhcReferral: (input: {
    studentAliasId: number;
    clinicVisitId?: number;
    phcCenterName: string;
    reasonSummary: string;
  }) => Promise<void> | void;
  onUpdatePhcReferralStatus: (input: {
    referralId: number;
    status: PhcReferralStatus;
    phcReplySummary?: string;
    resultedInPeExemption?: boolean;
  }) => Promise<void> | void;
}

export function HealthClinicReferralsTab({
  studentAliases,
  visits,
  referrals,
  numeralMode,
  isLoggingVisit = false,
  isCreatingReferral = false,
  updatingReferralId = null,
  onLogClinicVisit,
  onCreatePhcReferral,
  onUpdatePhcReferralStatus,
}: HealthClinicReferralsTabProps) {
  const firstAliasId = studentAliases[0]?.id ?? 0;
  const [visitAliasId, setVisitAliasId] = useState<number>(firstAliasId);
  const [sourceModule, setSourceModule] = useState<ClinicVisitSourceModule>("SCH-HEALTH");
  const [complaintCategory, setComplaintCategory] =
    useState<ClinicVisitComplaint>("fainting_dizziness");
  const [severity, setSeverity] = useState<ClinicVisitSeverity>("moderate");
  const [firstAidAction, setFirstAidAction] = useState("");
  const [medicationDispensed, setMedicationDispensed] = useState("");
  const [medicationConsentVerified, setMedicationConsentVerified] = useState(false);
  const [disposition, setDisposition] = useState<ClinicVisitDisposition>("clinic_rest");
  const [guardianNotified, setGuardianNotified] = useState(true);

  const [refAliasId, setRefAliasId] = useState<number>(firstAliasId);
  const [phcCenterName, setPhcCenterName] = useState("مركز الرعاية الصحية الأولية بالحي");
  const [reasonSummary, setReasonSummary] = useState("");
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});

  const effectiveVisitAliasId = visitAliasId || firstAliasId;
  const effectiveRefAliasId = refAliasId || firstAliasId;

  async function handleSubmitVisit(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveVisitAliasId || !firstAidAction.trim()) return;
    await onLogClinicVisit({
      studentAliasId: effectiveVisitAliasId,
      sourceModule,
      complaintCategory,
      severity,
      firstAidAction: firstAidAction.trim(),
      medicationDispensed: medicationDispensed.trim() || undefined,
      medicationConsentVerified,
      disposition,
      guardianNotified,
    });
    setFirstAidAction("");
    setMedicationDispensed("");
    setMedicationConsentVerified(false);
  }

  async function handleSubmitReferral(e: React.FormEvent) {
    e.preventDefault();
    if (!effectiveRefAliasId || !phcCenterName.trim() || !reasonSummary.trim()) return;
    await onCreatePhcReferral({
      studentAliasId: effectiveRefAliasId,
      phcCenterName: phcCenterName.trim(),
      reasonSummary: reasonSummary.trim(),
    });
    setReasonSummary("");
  }

  return (
    <div className="space-y-6" data-testid="health-clinic-referrals-tab">
      {/* Log Clinic Visit Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-base font-black text-slate-950">
              تسجيل زيارة عيادة مدرسية (مع الرصد الآلي لأنماط 7 أيام و 72 ساعة)
            </h2>
          </div>
          <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-900">
            {formatHealthCount(visits.length, "visit", numeralMode)}
          </span>
        </div>

        <form onSubmit={(e) => void handleSubmitVisit(e)} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="text-xs font-bold text-slate-700">
            الرمز الطلابي (PDPL)
            <select
              value={effectiveVisitAliasId}
              onChange={(e) => setVisitAliasId(Number(e.target.value))}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
            >
              {studentAliases.length === 0 ? (
                <option value={0}>لا يوجد طلاب مرمّزون بعد — أنشئ حملة QR أولًا</option>
              ) : (
                studentAliases.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.studentAliasCode} — {a.grade} ({a.section})
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700">
            مصدر التحويل للعيادة
            <select
              value={sourceModule}
              onChange={(e) => setSourceModule(e.target.value as ClinicVisitSourceModule)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
            >
              {CLINIC_VISIT_SOURCE_MODULES.map((m) => (
                <option key={m} value={m}>
                  {CLINIC_SOURCE_LABELS_AR[m]}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700">
            تصنيف الشكوى
            <select
              value={complaintCategory}
              onChange={(e) => setComplaintCategory(e.target.value as ClinicVisitComplaint)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
            >
              {CLINIC_VISIT_COMPLAINTS.map((c) => (
                <option key={c} value={c}>
                  {CLINIC_COMPLAINT_LABELS_AR[c]}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700">
            درجة الشدة
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as ClinicVisitSeverity)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
            >
              {CLINIC_VISIT_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {CLINIC_SEVERITY_LABELS_AR[s]}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700">
            الإجراء النهائي
            <select
              value={disposition}
              onChange={(e) => setDisposition(e.target.value as ClinicVisitDisposition)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
            >
              {CLINIC_VISIT_DISPOSITIONS.map((d) => (
                <option key={d} value={d}>
                  {CLINIC_DISPOSITION_LABELS_AR[d]}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700">
            الدواء أو الإسعاف المصروف (اختياري)
            <input
              type="text"
              value={medicationDispensed}
              onChange={(e) => setMedicationDispensed(e.target.value)}
              placeholder="مثال: كمادات باردة / شاش معقم..."
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>

          <label className="text-xs font-bold text-slate-700 md:col-span-3">
            الإجراء الإسعافي المتخذ
            <input
              type="text"
              required
              value={firstAidAction}
              onChange={(e) => setFirstAidAction(e.target.value)}
              placeholder="وصف مختصر للإسعاف الأولي والملاحظة السريرية..."
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>

          <div className="md:col-span-3 flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-black text-emerald-950">
                <input
                  type="checkbox"
                  data-testid="medication-consent-toggle"
                  checked={medicationConsentVerified}
                  onChange={(e) => setMedicationConsentVerified(e.target.checked)}
                  className="h-4 w-4 rounded border-emerald-500 text-[#0D5C46] focus:ring-[#0D5C46]"
                />
                <ShieldCheck className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                تم التحقق من موافقة ولي الأمر المسبقة لصرف الدواء (medicationConsentVerified)
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={guardianNotified}
                  onChange={(e) => setGuardianNotified(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-400 text-[#0D5C46]"
                />
                تم إشعار ولي الأمر
              </label>
            </div>

            <button
              type="submit"
              disabled={isLoggingVisit || !effectiveVisitAliasId}
              data-testid="log-clinic-visit-btn"
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isLoggingVisit ? "جارٍ التسجيل..." : "حفظ زيارة العيادة"}
            </button>
          </div>
        </form>

        {/* Recent Visits Table */}
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-right text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <th className="px-3 py-2.5 font-black">الرمز الطلابي</th>
                <th className="px-3 py-2.5 font-black">الشكوى والمصدر</th>
                <th className="px-3 py-2.5 font-black">الإجراء الإسعافي</th>
                <th className="px-3 py-2.5 font-black">موافقة الدواء</th>
                <th className="px-3 py-2.5 font-black">التنبيهات والتاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visits.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    لا توجد زيارات مسجلة في العيادة بعد.
                  </td>
                </tr>
              ) : (
                visits.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-3 font-mono font-black text-[#0D5C46]">
                      {v.studentAliasCode}
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-bold text-slate-900">
                        {CLINIC_COMPLAINT_LABELS_AR[v.complaintCategory]}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {CLINIC_SOURCE_LABELS_AR[v.sourceModule]} ·{" "}
                        {CLINIC_SEVERITY_LABELS_AR[v.severity]}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <p className="text-slate-800">{v.firstAidAction}</p>
                      <p className="text-[11px] font-semibold text-teal-800">
                        {CLINIC_DISPOSITION_LABELS_AR[v.disposition]}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          v.medicationConsentVerified
                            ? "bg-emerald-100 text-emerald-900"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {v.medicationConsentVerified ? "موافقة موثّقة" : "دون صرف دواء"}
                      </span>
                    </td>
                    <td className="px-3 py-3 space-y-1">
                      <p className="text-[11px] text-slate-500">
                        {formatHealthDateAr(v.visitedAt, numeralMode)}
                      </p>
                      {v.triggeredAlerts.map((al, i) => (
                        <span
                          key={`${v.id}-al-${i}`}
                          className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-900"
                        >
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          {formatHealthText(al.messageAr, numeralMode)}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* PHC Referrals with 3-Day SLA Countdown Badges */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Hospital className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-base font-black text-slate-950">
              إحالات مركز الرعاية الصحية الأولية (متابعة مهلة 3 أيام عمل SLA)
            </h2>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-800">
            {formatHealthCount(referrals.length, "referral", numeralMode)}
          </span>
        </div>

        <form onSubmit={(e) => void handleSubmitReferral(e)} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <label className="text-xs font-bold text-slate-700 md:col-span-3">
            الرمز الطلابي
            <select
              value={effectiveRefAliasId}
              onChange={(e) => setRefAliasId(Number(e.target.value))}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
            >
              {studentAliases.length === 0 ? (
                <option value={0}>لا يوجد طلاب مرمّزون</option>
              ) : (
                studentAliases.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.studentAliasCode} ({a.grade})
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700 md:col-span-4">
            اسم مركز الرعاية الصحية الأولية
            <input
              type="text"
              required
              value={phcCenterName}
              onChange={(e) => setPhcCenterName(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>

          <label className="text-xs font-bold text-slate-700 md:col-span-5">
            سبب الإحالة والتوصية المطلوبة
            <input
              type="text"
              required
              value={reasonSummary}
              onChange={(e) => setReasonSummary(e.target.value)}
              placeholder="مثال: تكرار دوار وإجهاد خلال الأسبوع — يُرجى التقييم وتحديد التوصية"
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
            />
          </label>

          <div className="md:col-span-12 flex justify-end">
            <button
              type="submit"
              disabled={isCreatingReferral || !effectiveRefAliasId}
              data-testid="create-phc-referral-btn"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreatingReferral ? "جارٍ الإصدار..." : "إصدار إحالة مركز صحي (SLA 3 أيام)"}
            </button>
          </div>
        </form>

        <div className="mt-5 space-y-3" data-testid="phc-referrals-list">
          {referrals.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-600">
              لا توجد إحالات مسجلة لمركز الرعاية الصحية الأولية حتى الآن.
            </p>
          ) : (
            referrals.map((ref) => {
              const sla = computePhcSlaCountdown(ref.dueFollowUpAt, ref.status, numeralMode);
              const slaClass =
                sla.tone === "rose"
                  ? "border-rose-300 bg-rose-100 text-rose-950"
                  : sla.tone === "amber"
                    ? "border-amber-300 bg-amber-100 text-amber-950"
                    : sla.tone === "emerald"
                      ? "border-emerald-300 bg-emerald-100 text-emerald-950"
                      : "border-slate-200 bg-slate-100 text-slate-800";

              return (
                <div
                  key={ref.id}
                  className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 space-y-3"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-black text-[#0D5C46]">
                        {ref.referralCode}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-800">
                        {ref.studentAliasCode}
                      </span>
                      <span className="text-xs font-bold text-slate-700">{ref.phcCenterName}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid={`phc-sla-badge-${ref.id}`}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-black ${slaClass}`}
                      >
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {sla.labelAr}
                      </span>
                      <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                        {PHC_STATUS_LABELS_AR[ref.status]}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs leading-6 text-slate-800">{ref.reasonSummary}</p>

                  {ref.phcReplySummary && (
                    <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-950">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                      <span>
                        <strong>رد المركز الصحي: </strong>
                        {ref.phcReplySummary}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={replyDrafts[ref.id] ?? ref.phcReplySummary ?? ""}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({ ...prev, [ref.id]: e.target.value }))
                      }
                      placeholder="توثيق رد المركز الصحي أو ملاحظة متابعة ولي الأمر..."
                      className="min-h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-xs"
                    />
                    <select
                      aria-label={`تحديث حالة الإحالة ${ref.referralCode}`}
                      disabled={updatingReferralId === ref.id}
                      value={ref.status}
                      onChange={(e) =>
                        void onUpdatePhcReferralStatus({
                          referralId: ref.id,
                          status: e.target.value as PhcReferralStatus,
                          phcReplySummary: (replyDrafts[ref.id] ?? "").trim() || undefined,
                        })
                      }
                      className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800"
                    >
                      {PHC_REFERRAL_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {PHC_STATUS_LABELS_AR[st]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

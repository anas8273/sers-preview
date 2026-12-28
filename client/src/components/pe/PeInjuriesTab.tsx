/**
 * Tab 3 — إصابات الملعب والربط الفوري (`PE-SPORTS` -> `SCH-HEALTH` + `SAFE-LOG`)
 * - Logs field injuries with severity and court hazard flag
 * - Live confirmation banner proving automatic `health_clinic_visits` + `SAFE-LOG` creation
 *   and instant notification to مدير المدرسة & الموجه الصحي
 */
import { useState } from "react";
import { Link } from "wouter";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HeartPulse,
  ShieldAlert,
  Stethoscope,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PE_FIELD_INJURY_SEVERITIES,
  PE_FIELD_INJURY_SEVERITY_LABELS_AR,
  PE_FIELD_INJURY_TYPES,
  PE_FIELD_INJURY_TYPE_LABELS_AR,
  shouldEscalateFieldInjuryToSafeLog,
  type PeFieldInjurySeverity,
  type PeFieldInjuryType,
} from "@shared/pe-sports-contracts";
import {
  PE_INJURY_SEVERITY_TONES,
  formatPeCount,
  formatPeDateAr,
  formatPeNumber,
} from "./pe-formatters";
import type { PeFieldInjuryView, PeStudentAliasOption } from "./pe-ui-types";

export interface PeInjuriesTabProps {
  injuries: PeFieldInjuryView[];
  lastReportedInjury: PeFieldInjuryView | null;
  studentAliases: PeStudentAliasOption[];
  numeralMode: NumeralMode;
  isReportingInjury?: boolean;
  onReportInjury: (input: {
    studentAliasId: number;
    injuryType: PeFieldInjuryType;
    severity: PeFieldInjurySeverity;
    courtLocationAr: string;
    courtHazardFlag: boolean;
    firstAidSummaryAr: string;
  }) => void | Promise<void>;
}

export function PeInjuriesTab({
  injuries,
  lastReportedInjury,
  studentAliases,
  numeralMode,
  isReportingInjury = false,
  onReportInjury,
}: PeInjuriesTabProps) {
  const [studentAliasId, setStudentAliasId] = useState<string>("");
  const [injuryType, setInjuryType] = useState<PeFieldInjuryType>("sprain_strain");
  const [severity, setSeverity] = useState<PeFieldInjurySeverity>("moderate");
  const [courtLocationAr, setCourtLocationAr] = useState("الملعب العشبي الرئيسي");
  const [courtHazardFlag, setCourtHazardFlag] = useState(false);
  const [firstAidSummaryAr, setFirstAidSummaryAr] = useState("");

  const willEscalateSafeLog = shouldEscalateFieldInjuryToSafeLog({
    severity,
    courtHazardFlag,
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const resolvedStudentId = Number(studentAliasId) || studentAliases[0]?.id;
    if (!resolvedStudentId || !courtLocationAr.trim() || !firstAidSummaryAr.trim()) return;
    void onReportInjury({
      studentAliasId: resolvedStudentId,
      injuryType,
      severity,
      courtLocationAr: courtLocationAr.trim(),
      courtHazardFlag,
      firstAidSummaryAr: firstAidSummaryAr.trim(),
    });
    setFirstAidSummaryAr("");
    setCourtHazardFlag(false);
  }

  return (
    <div className="space-y-6" data-testid="pe-injuries-tab">
      {/* Live Confirmation of Automatic Clinic Visit + SAFE-LOG Creation */}
      {lastReportedInjury && (
        <section
          role="status"
          aria-live="polite"
          data-testid="pe-injury-linkage-confirmation"
          className="rounded-2xl border-2 border-[#0D5C46] bg-gradient-to-l from-emerald-50 via-white to-amber-50/40 p-4 shadow-sm space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h3 className="text-sm font-black text-slate-950">
                تم توثيق إصابة الملعب والربط الآلي الفوري بنجاح ({lastReportedInjury.studentAliasCode})
              </h3>
            </div>
            <Link
              href="/support/health"
              className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
            >
              فتح بوابة العيادة (SCH-HEALTH)
              <ExternalLink className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
            </Link>
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-black">
            {lastReportedInjury.linkedClinicVisitId !== null && (
              <span
                data-testid="linked-clinic-visit-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-100 px-3 py-1 text-emerald-950"
              >
                <HeartPulse className="h-3.5 w-3.5" aria-hidden="true" />
                زيارة عيادة آلية (health_clinic_visits) #{formatPeNumber(lastReportedInjury.linkedClinicVisitId, numeralMode)}
              </span>
            )}
            {lastReportedInjury.linkedSafeLogRecordId !== null && (
              <span
                data-testid="linked-safe-log-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-amber-950"
              >
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                بلاغ سلامة آلي (SAFE-LOG) #{formatPeNumber(lastReportedInjury.linkedSafeLogRecordId, numeralMode)}
              </span>
            )}
            {(lastReportedInjury.principalNotified || lastReportedInjury.healthCounselorNotified) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-sky-950">
                تم إشعار مدير المدرسة والموجه الصحي فوريًا
              </span>
            )}
          </div>
        </section>
      )}

      {/* Report Field Injury Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                توثيق إصابة ملعب والربط الفوري بالعيادة المدرسية وسجل السلامة (SAFE-LOG)
              </h2>
              <p className="text-xs text-slate-600">
                كل بلاغ إصابة ميدانية يُنشئ تلقائيًا سجل زيارة عيادة (`health_clinic_visits`)، ويصعّد فورًا إلى `SAFE-LOG` عند الشدة المتوسطة/الطارئة أو وجود خطر في أرضية الملعب.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-black text-slate-800">
            {formatPeCount(injuries.length, "injury", numeralMode)}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-700">رمز الطالب (PDPL)</span>
              <select
                value={studentAliasId || String(studentAliases[0]?.id ?? "")}
                onChange={(e) => setStudentAliasId(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
              >
                {studentAliases.length === 0 && <option value="">لا توجد رموز طلاب</option>}
                {studentAliases.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.studentAliasCode} — {st.grade} ({st.section})
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-700">نوع الإصابة الميدانية</span>
              <select
                value={injuryType}
                onChange={(e) => setInjuryType(e.target.value as PeFieldInjuryType)}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
              >
                {PE_FIELD_INJURY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {PE_FIELD_INJURY_TYPE_LABELS_AR[t]}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-700">درجة الشدة</span>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as PeFieldInjurySeverity)}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
              >
                {PE_FIELD_INJURY_SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {PE_FIELD_INJURY_SEVERITY_LABELS_AR[s]}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-bold text-slate-700">موقع الملعب / الصالة</span>
              <input
                type="text"
                required
                value={courtLocationAr}
                onChange={(e) => setCourtLocationAr(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-bold text-slate-700">
              ملخص الإسعاف الأولي الميداني والإجراء المتخذ
            </span>
            <textarea
              rows={2}
              required
              value={firstAidSummaryAr}
              onChange={(e) => setFirstAidSummaryAr(e.target.value)}
              placeholder="مثال: تبريد موضع الالتواء ورفع الطرف ومرافقة الطالب فورًا إلى العيادة المدرسية..."
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
              <input
                type="checkbox"
                checked={courtHazardFlag}
                onChange={(e) => setCourtHazardFlag(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-[#0D5C46]"
              />
              <span>يوجد خطر في أرضية الملعب أو التجهيزات (يُصعّد تلقائيًا لبلاغ صيانة SAFE-LOG)</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {willEscalateSafeLog && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-black text-amber-950">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  سيُنشئ زيارة عيادة + بلاغ SAFE-LOG آليًا
                </span>
              )}
              <button
                type="submit"
                disabled={studentAliases.length === 0 || !firstAidSummaryAr.trim() || isReportingInjury}
                data-testid="report-field-injury-btn"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs hover:bg-[#0A4A38] disabled:opacity-50"
              >
                <HeartPulse className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {isReportingInjury ? "جارٍ التوثيق والربط..." : "توثيق الإصابة والربط الفوري"}
              </button>
            </div>
          </div>
        </form>

        {/* Field Injuries History Table */}
        <div
          tabIndex={0}
          role="region"
          aria-label="سجل إصابات الملعب والربط الآلي بالعيادة وسجل SAFE-LOG"
          className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
        >
          <table
            className="w-full min-w-[680px] border-collapse text-right text-xs"
            data-testid="pe-injuries-table"
          >
            <caption className="sr-only">سجل إصابات الملعب وارتباطها الآلي بسجل العيادة المدرسية وبلاغات السلامة</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr className="border-b border-slate-200">
                <th scope="col" className="px-3 py-2.5 font-black">رمز الطالب</th>
                <th scope="col" className="px-3 py-2.5 font-black">نوع الإصابة والملعب</th>
                <th scope="col" className="px-3 py-2.5 font-black">الشدة</th>
                <th scope="col" className="px-3 py-2.5 font-black">الربط الآلي (العيادة + SAFE-LOG)</th>
                <th scope="col" className="px-3 py-2.5 font-black">التاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {injuries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    لا توجد إصابات ملعب مسجلة — بيئة رياضية آمنة.
                  </td>
                </tr>
              ) : (
                injuries.map((inj) => (
                  <tr key={inj.id} className="hover:bg-slate-50/70">
                    <th scope="row" className="px-3 py-3 font-black text-slate-950">
                      <p>{inj.studentAliasCode}</p>
                      <p className="text-[10px] font-medium text-slate-500">{inj.gradeSectionAr}</p>
                    </th>
                    <td className="px-3 py-3">
                      <p className="font-bold text-slate-900">{PE_FIELD_INJURY_TYPE_LABELS_AR[inj.injuryType]}</p>
                      <p className="text-[11px] text-slate-600">{inj.courtLocationAr}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{inj.firstAidSummaryAr}</p>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-black ${PE_INJURY_SEVERITY_TONES[inj.severity]}`}
                      >
                        {PE_FIELD_INJURY_SEVERITY_LABELS_AR[inj.severity]}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {inj.linkedClinicVisitId !== null && (
                          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-black text-emerald-900">
                            CLINIC #{formatPeNumber(inj.linkedClinicVisitId, numeralMode)}
                          </span>
                        )}
                        {inj.linkedSafeLogRecordId !== null && (
                          <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-black text-amber-950">
                            SAFE-LOG #{formatPeNumber(inj.linkedSafeLogRecordId, numeralMode)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-600">
                      {formatPeDateAr(inj.occurredAtIso, numeralMode)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

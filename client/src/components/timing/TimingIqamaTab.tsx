/**
 * Tab 5 — متابعة الإقامات (`KS-09`)
 * - Non-Saudi staff Iqama dashboard (strictly restricted to active principal/VP/admin)
 * - PDPL privacy: stores masked last-4 digits only (never full Iqama number!)
 * - 90-day / 60-day / 30-day / Expired warning badges + renewal status controls
 */
import { useState } from "react";
import { AlertTriangle, IdCard, Lock, PlusCircle, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  IQAMA_STATUSES,
  maskIqamaLast4,
  type IqamaStatus,
} from "@shared/sch-timing-contracts";
import {
  IQAMA_STATUS_LABELS_AR,
  TIMING_IQAMA_ALERT_STYLE,
  formatTimingCount,
  formatTimingNumber,
  formatTimingText,
} from "./timing-formatters";
import type { TimingStaffIqamaView } from "./timing-ui-types";

export interface TimingIqamaTabProps {
  iqamas: TimingStaffIqamaView[];
  numeralMode: NumeralMode;
  adminForbiddenMessage?: string | null;
  isSavingIqama?: boolean;
  updatingIqamaId?: number | null;
  onSaveIqama: (input: {
    staffNameAr: string;
    jobTitleAr: string;
    nationalityAr: string;
    iqamaLast4: string;
    expiryDateIso: string;
    notesAr?: string;
  }) => void | Promise<void>;
  onUpdateIqamaStatus: (input: {
    iqamaId: number;
    status: IqamaStatus;
    expiryDateIso?: string;
  }) => void | Promise<void>;
}

export function TimingIqamaTab({
  iqamas,
  numeralMode,
  adminForbiddenMessage,
  isSavingIqama = false,
  updatingIqamaId = null,
  onSaveIqama,
  onUpdateIqamaStatus,
}: TimingIqamaTabProps) {
  const [staffNameAr, setStaffNameAr] = useState("");
  const [jobTitleAr, setJobTitleAr] = useState("معلم تربية إسلامية / لغة إنجليزية");
  const [nationalityAr, setNationalityAr] = useState("مصري");
  const [iqamaDigits, setIqamaDigits] = useState("");
  const [expiryDateIso, setExpiryDateIso] = useState(() => {
    const d = new Date(Date.now() + 45 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [notesAr, setNotesAr] = useState("");

  const expiredCount = iqamas.filter((i) => i.alertLevel === "expired").length;
  const urgent30Count = iqamas.filter((i) => i.alertLevel === "urgent_30d").length;
  const warn60Count = iqamas.filter((i) => i.alertLevel === "warn_60d").length;
  const warn90Count = iqamas.filter((i) => i.alertLevel === "warn_90d").length;

  return (
    <div className="space-y-6" data-testid="timing-iqama-tab">
      {/* PDPL Privacy & Admin Gate Banner */}
      <section className="rounded-2xl border border-[#C8A24B]/40 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <IdCard className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                لوحة متابعة إقامات المنسوبين غير السعوديين (KS-09)
              </h2>
              <p className="text-xs text-slate-600">
                تنبيهات آلية مبكرة عند ٩٠ يومًا و٦٠ يومًا و٣٠ يومًا وانتهاء الصلاحية — محصور لمدير المدرسة والوكيل مع حفظ آخر ٤ أرقام فقط وفق PDPL.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            حماية PDPL · آخر ٤ أرقام فقط
          </span>
        </div>

        {adminForbiddenMessage && (
          <div
            role="alert"
            data-testid="iqama-admin-403-banner"
            className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-950"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <div>
              <p className="font-black">وصول مقصور على الإدارة المدرسية (403 FORBIDDEN)</p>
              <p className="mt-0.5">{adminForbiddenMessage}</p>
            </div>
          </div>
        )}

        {/* Alert Tier KPI Cards */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" data-testid="iqama-alert-summary">
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-3">
            <p className="text-[11px] font-bold text-rose-900">منتهية الصلاحية</p>
            <p className="mt-1 text-xl font-black text-rose-800 tabular-nums">
              {formatTimingNumber(expiredCount, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-orange-300 bg-orange-50 p-3">
            <p className="text-[11px] font-bold text-orange-950">حرج (≤ ٣٠ يومًا)</p>
            <p className="mt-1 text-xl font-black text-orange-900 tabular-nums">
              {formatTimingNumber(urgent30Count, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
            <p className="text-[11px] font-bold text-amber-950">تنبيه (≤ ٦٠ يومًا)</p>
            <p className="mt-1 text-xl font-black text-amber-900 tabular-nums">
              {formatTimingNumber(warn60Count, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
            <p className="text-[11px] font-bold text-sky-900">تذكير مبكر (≤ ٩٠ يومًا)</p>
            <p className="mt-1 text-xl font-black text-sky-800 tabular-nums">
              {formatTimingNumber(warn90Count, numeralMode)}
            </p>
          </div>
        </div>

        {/* Add Staff Iqama Form */}
        <form
          className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!staffNameAr.trim() || !iqamaDigits.trim()) return;
            void onSaveIqama({
              staffNameAr: staffNameAr.trim(),
              jobTitleAr: jobTitleAr.trim() || "معلم",
              nationalityAr: nationalityAr.trim() || "غير سعودي",
              iqamaLast4: maskIqamaLast4(iqamaDigits),
              expiryDateIso,
              notesAr: notesAr.trim() || undefined,
            });
            setStaffNameAr("");
            setIqamaDigits("");
            setNotesAr("");
          }}
        >
          <label className="block text-xs font-bold text-slate-700">
            اسم الموظف / المعلم
            <input
              type="text"
              value={staffNameAr}
              onChange={(e) => setStaffNameAr(e.target.value)}
              placeholder="أ. أحمد محمود"
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            المسمى الوظيفي
            <input
              type="text"
              value={jobTitleAr}
              onChange={(e) => setJobTitleAr(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            الجنسية
            <input
              type="text"
              value={nationalityAr}
              onChange={(e) => setNationalityAr(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            آخر ٤ أرقام من الإقامة (فقط)
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={iqamaDigits}
              onChange={(e) => setIqamaDigits(e.target.value.replace(/\D+/g, "").slice(0, 4))}
              placeholder="4821"
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            تاريخ انتهاء الإقامة
            <input
              type="date"
              value={expiryDateIso}
              onChange={(e) => setExpiryDateIso(e.target.value)}
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            ملاحظات المتابعة (اختياري)
            <input
              type="text"
              value={notesAr}
              onChange={(e) => setNotesAr(e.target.value)}
              placeholder="مثال: تم رفع طلب التجديد في أبشر أعمال"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <div className="sm:col-span-2 lg:col-span-3">
            <button
              type="submit"
              disabled={isSavingIqama}
              data-testid="save-iqama-btn"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <PlusCircle className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSavingIqama ? "جارٍ الحفظ..." : "إضافة سجل متابعة إقامة"}
            </button>
          </div>
        </form>
      </section>

      {/* Iqama Records Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-950">
            سجل الإقامات النشطة ({formatTimingCount(iqamas.length, "iqama", numeralMode)})
          </h3>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[720px] border-collapse text-right text-xs" data-testid="iqama-table">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2 font-black">الموظف / الجنسية</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">الإقامة (مقنّعة)</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">تاريخ الانتهاء</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">مستوى التنبيه</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">حالة التجديد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {iqamas.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                    لا توجد سجلات إقامات مضافة بعد.
                  </td>
                </tr>
              ) : (
                iqamas.map((row) => {
                  const style = TIMING_IQAMA_ALERT_STYLE[row.alertLevel];
                  return (
                    <tr key={row.id} className={style.rowClass}>
                      <td className="px-3 py-2.5">
                        <p className="font-bold text-slate-950">{row.staffNameAr}</p>
                        <p className="text-[11px] text-slate-600">
                          {row.jobTitleAr} · {row.nationalityAr}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-800">
                        ••••••{row.iqamaLast4}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-800">
                        {formatTimingNumber(row.expiryDateIso, numeralMode)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          data-testid={`iqama-alert-${row.alertLevel}`}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-black ${style.badgeClass}`}
                        >
                          {(row.alertLevel === "expired" || row.alertLevel === "urgent_30d") && (
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          )}
                          {formatTimingText(row.alertLabelAr || style.shortAr, numeralMode)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <select
                          aria-label={`تحديث حالة إقامة ${row.staffNameAr}`}
                          disabled={updatingIqamaId === row.id}
                          value={row.status}
                          onChange={(e) =>
                            void onUpdateIqamaStatus({
                              iqamaId: row.id,
                              status: e.target.value as IqamaStatus,
                            })
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800"
                        >
                          {IQAMA_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {IQAMA_STATUS_LABELS_AR[st]}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

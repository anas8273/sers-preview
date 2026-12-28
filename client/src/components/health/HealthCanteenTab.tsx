/**
 * Tab 4 — المقصف (م ن 107) والتصعيد
 * - Interactive 32-item MoE `م ن 107` inspection form grouped across 5 official sections
 * - Critical flags, live weighted score %, automatic `SAFE-LOG` escalation badge & PDF download
 */
import { useMemo, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  FileDown,
  ShieldAlert,
  UtensilsCrossed,
  XCircle,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CANTEEN_MN107_CHECKLIST,
  evaluateCanteenChecklist,
  type CanteenChecklistEntry,
} from "@shared/school-health-contracts";
import {
  CANTEEN_ESCALATION_LABELS_AR,
  formatHealthCount,
  formatHealthDateAr,
  formatHealthNumber,
  formatHealthPercent,
} from "./health-formatters";
import type { CanteenInspectionView } from "./health-ui-types";

export interface HealthCanteenTabProps {
  inspections: CanteenInspectionView[];
  numeralMode: NumeralMode;
  isSubmitting?: boolean;
  downloadingInspectionId?: number | null;
  onSubmitInspection: (input: {
    inspectionDate: string;
    operatorName: string;
    operatorAcknowledged: boolean;
    checklistItems: CanteenChecklistEntry[];
  }) => Promise<void> | void;
  onDownloadCanteenPdf: (inspectionId: number) => Promise<void> | void;
}

export function HealthCanteenTab({
  inspections,
  numeralMode,
  isSubmitting = false,
  downloadingInspectionId = null,
  onSubmitInspection,
  onDownloadCanteenPdf,
}: HealthCanteenTabProps) {
  const [inspectionDate, setInspectionDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [operatorName, setOperatorName] = useState("مشغل المقصف المدرسي المعتمد");
  const [operatorAcknowledged, setOperatorAcknowledged] = useState(true);
  const [passedMap, setPassedMap] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(CANTEEN_MN107_CHECKLIST.map((item) => [item.code, true])),
  );
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});

  const entries: CanteenChecklistEntry[] = useMemo(
    () =>
      CANTEEN_MN107_CHECKLIST.map((item) => ({
        code: item.code,
        passed: passedMap[item.code] ?? true,
        isCritical: item.isCritical,
        noteAr: notesMap[item.code]?.trim() || undefined,
      })),
    [passedMap, notesMap],
  );

  const liveEval = useMemo(() => evaluateCanteenChecklist(entries), [entries]);

  const sections = useMemo(() => {
    const grouped = new Map<string, typeof CANTEEN_MN107_CHECKLIST[number][]>();
    for (const item of CANTEEN_MN107_CHECKLIST) {
      const list = grouped.get(item.sectionAr) ?? [];
      list.push(item);
      grouped.set(item.sectionAr, list);
    }
    return Array.from(grouped.entries());
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!operatorName.trim()) return;
    await onSubmitInspection({
      inspectionDate,
      operatorName: operatorName.trim(),
      operatorAcknowledged,
      checklistItems: entries,
    });
  }

  return (
    <div className="space-y-6" data-testid="health-canteen-tab">
      {/* Live Score Summary Strip */}
      <section className="rounded-2xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <UtensilsCrossed className="h-5 w-5 text-[#F3DFA2]" aria-hidden="true" />
              <h2 className="text-base font-black">
                استمارة الفحص اليومي للمقصف المدرسي (م ن 107) — {formatHealthNumber(CANTEEN_MN107_CHECKLIST.length, numeralMode)} بندًا
              </h2>
            </div>
            <p className="mt-1 text-xs leading-6 text-emerald-50/90">
              عند إخفاق أي بند حرج أو تكرار المخالفة ليومين متتاليين يُصعّد البلاغ تلقائيًا إلى سجل الأمن والسلامة (SAFE-LOG) وإشعار مدير أو مديرة المدرسة.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 md:shrink-0">
            <div className="rounded-xl bg-white/12 px-4 py-2 text-center">
              <div className="text-[11px] font-bold text-emerald-100">نسبة الالتزام المباشرة</div>
              <div className="text-2xl font-black text-[#F3DFA2]" data-testid="canteen-live-score">
                {formatHealthPercent(liveEval.scorePercent, numeralMode)}
              </div>
            </div>
            <div className="rounded-xl bg-white/12 px-4 py-2 text-center">
              <div className="text-[11px] font-bold text-emerald-100">مخالفات حرجة</div>
              <div
                className={`text-2xl font-black ${
                  liveEval.criticalFailuresCount > 0 ? "text-rose-300" : "text-emerald-200"
                }`}
                data-testid="canteen-live-critical-count"
              >
                {formatHealthNumber(liveEval.criticalFailuresCount, numeralMode)}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Auto-escalation live preview warning */}
      {liveEval.criticalFailuresCount > 0 && (
        <div
          role="alert"
          data-testid="canteen-safe-log-preview-warning"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-950"
        >
          <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
          <div>
            <p className="font-black">
              تنبيه تصعيد تلقائي إلى سجل الأمن والسلامة (SAFE-LOG)
            </p>
            <p className="mt-0.5 leading-6">
              تم رصد {formatHealthCount(liveEval.criticalFailuresCount, "item", numeralMode)} حرج غير مستوفٍ. عند اعتماد هذه الجولة سيُنشأ بلاغ فوري في سجل SAFE-LOG مع إشعار لمدير أو مديرة المدرسة.
            </p>
          </div>
        </div>
      )}

      {/* Interactive 32-Item Form */}
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="text-xs font-bold text-slate-700">
              تاريخ جولة الفحص
              <input
                type="date"
                required
                value={inspectionDate}
                onChange={(e) => setInspectionDate(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              اسم مشغل / متعهد المقصف
              <input
                type="text"
                required
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs"
              />
            </label>
            <div className="flex items-end">
              <label className="inline-flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={operatorAcknowledged}
                  onChange={(e) => setOperatorAcknowledged(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-400 text-[#0D5C46]"
                />
                اطّلع مشغل المقصف على نتيجة الجولة
              </label>
            </div>
          </div>
        </div>

        {sections.map(([sectionTitle, items]) => (
          <section
            key={sectionTitle}
            className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-3"
          >
            <h3 className="border-b border-slate-100 pb-2 text-sm font-black text-[#0D5C46]">
              {sectionTitle} ({formatHealthCount(items.length, "item", numeralMode)})
            </h3>
            <div className="space-y-2.5">
              {items.map((item) => {
                const isPassed = passedMap[item.code] ?? true;
                return (
                  <div
                    key={item.code}
                    className={`rounded-xl border p-3 transition ${
                      isPassed
                        ? "border-slate-200 bg-[#F8FAF9]"
                        : item.isCritical
                          ? "border-rose-300 bg-rose-50/70"
                          : "border-amber-300 bg-amber-50/70"
                    }`}
                  >
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-black text-slate-500">
                            {item.code}
                          </span>
                          {item.isCritical && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black text-rose-900">
                              بند حرج
                            </span>
                          )}
                          <span className="text-[11px] text-slate-500">
                            الوزن: {formatHealthNumber(item.weight, numeralMode)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold leading-6 text-slate-900">
                          {item.labelAr}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          aria-pressed={isPassed}
                          data-testid={`mn107-pass-${item.code}`}
                          onClick={() =>
                            setPassedMap((prev) => ({ ...prev, [item.code]: true }))
                          }
                          className={`inline-flex min-h-9 items-center gap-1 rounded-lg px-3 text-xs font-bold transition ${
                            isPassed
                              ? "bg-[#0D5C46] text-white"
                              : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          مطابق
                        </button>
                        <button
                          type="button"
                          aria-pressed={!isPassed}
                          data-testid={`mn107-fail-${item.code}`}
                          onClick={() =>
                            setPassedMap((prev) => ({ ...prev, [item.code]: false }))
                          }
                          className={`inline-flex min-h-9 items-center gap-1 rounded-lg px-3 text-xs font-bold transition ${
                            !isPassed
                              ? "bg-rose-700 text-white"
                              : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          مخالف
                        </button>
                      </div>
                    </div>

                    {!isPassed && (
                      <input
                        type="text"
                        value={notesMap[item.code] ?? ""}
                        onChange={(e) =>
                          setNotesMap((prev) => ({ ...prev, [item.code]: e.target.value }))
                        }
                        placeholder="توثيق الملاحظة التصحيحية لهذا البند..."
                        className="mt-2 min-h-9 w-full rounded-lg border border-rose-200 bg-white px-3 text-xs"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting}
            data-testid="submit-canteen-107-btn"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-xs font-black text-white shadow-sm hover:bg-[#0A4A38] disabled:opacity-60"
          >
            {isSubmitting ? "جارٍ حفظ جولة م ن 107..." : "اعتماد جولة المقصف (م ن 107)"}
          </button>
        </div>
      </form>

      {/* Inspection History & SAFE-LOG Escalation Badges */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="text-base font-black text-slate-950">
          سجل جولات المقصف السابقة والتصعيد إلى SAFE-LOG
        </h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[660px] border-collapse text-right text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <th className="px-3 py-2.5 font-black">التاريخ</th>
                <th className="px-3 py-2.5 font-black">المشغل</th>
                <th className="px-3 py-2.5 font-black">الدرجة</th>
                <th className="px-3 py-2.5 font-black">حالة التصعيد (SAFE-LOG)</th>
                <th className="px-3 py-2.5 font-black">التصدير</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {inspections.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    لا توجد جولات فحص مسجلة بعد.
                  </td>
                </tr>
              ) : (
                inspections.map((insp) => (
                  <tr key={insp.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-3 font-bold text-slate-900">
                      {formatHealthDateAr(insp.inspectionDate, numeralMode)}
                    </td>
                    <td className="px-3 py-3 text-slate-800">{insp.operatorName}</td>
                    <td className="px-3 py-3 font-black text-[#0D5C46]">
                      {formatHealthPercent(insp.scorePercent, numeralMode)}
                      {insp.criticalFailuresCount > 0 && (
                        <span className="mr-1.5 text-rose-700">
                          ({formatHealthNumber(insp.criticalFailuresCount, numeralMode)} حرج)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        data-testid={`canteen-escalation-badge-${insp.id}`}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-black ${
                          insp.escalationStatus === "escalated_to_principal"
                            ? "bg-rose-100 text-rose-950"
                            : insp.escalationStatus === "operator_warning"
                              ? "bg-amber-100 text-amber-950"
                              : "bg-emerald-100 text-emerald-950"
                        }`}
                      >
                        {insp.escalationStatus === "escalated_to_principal" && (
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {CANTEEN_ESCALATION_LABELS_AR[insp.escalationStatus]}
                        {insp.linkedSafeLogRecordId
                          ? ` — SAFE-LOG #${formatHealthNumber(insp.linkedSafeLogRecordId, numeralMode)}`
                          : ""}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        disabled={downloadingInspectionId === insp.id}
                        onClick={() => void onDownloadCanteenPdf(insp.id)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60"
                      >
                        <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                        {downloadingInspectionId === insp.id ? "جارٍ التوليد..." : "تنزيل PDF"}
                      </button>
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

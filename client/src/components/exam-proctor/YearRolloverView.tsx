/**
 * SERS v8.2-S12 (`M-06`) — Non-Destructive Academic Year Rollover View
 *
 * Features:
 * - Dry-Run live preview KPIs (Faris/ETEC historical archive counts + operational carryover counts)
 * - Prominent 100% Non-Destructive Faris/ETEC Archive Guarantee banner
 * - Guarded native `<dialog>` confirmation modal opened via `showModal()` (Modern Web Guidance)
 *   requiring exact phrase `ترحيل العام الدراسي وحفظ الأرشيف` with `autoFocus` on Cancel
 * - Historical rollover log with SHA-256 integrity receipts
 */
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  History,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  YEAR_ROLLOVER_CONFIRM_PHRASE,
  formatExamCount,
  formatExamNumber,
  formatExamText,
  type ExtractedExamS12Error,
} from "./exam-proctor-formatters";
import type {
  YearRolloverPreviewView,
  YearRolloverRecordView,
} from "./exam-proctor-ui-types";

export interface ExecuteYearRolloverPayload {
  sourceAcademicYear: string;
  targetAcademicYear: string;
  confirmationPhrase: string;
  resetOperationalDrafts: boolean;
  notesAr?: string;
}

export interface YearRolloverViewProps {
  sourceAcademicYear: string;
  targetAcademicYear: string;
  preview: YearRolloverPreviewView | null;
  history: readonly YearRolloverRecordView[];
  errorAlert: ExtractedExamS12Error | null;
  latestReceipt: YearRolloverRecordView | null;
  numeralMode: NumeralMode;
  isLoadingPreview?: boolean;
  isExecuting?: boolean;
  onChangeYears: (sourceYear: string, targetYear: string) => void;
  onRefreshPreview: () => void;
  onExecuteRollover: (payload: ExecuteYearRolloverPayload) => Promise<boolean> | void;
}

export function YearRolloverView({
  sourceAcademicYear,
  targetAcademicYear,
  preview,
  history,
  errorAlert,
  latestReceipt,
  numeralMode,
  isLoadingPreview = false,
  isExecuting = false,
  onChangeYears,
  onRefreshPreview,
  onExecuteRollover,
}: YearRolloverViewProps) {
  const [resetOperationalDrafts, setResetOperationalDrafts] = useState(false);
  const [notesAr, setNotesAr] = useState("");
  const [confirmPhraseInput, setConfirmPhraseInput] = useState("");
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);

  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = "";
      setIsConfirmModalOpen(false);
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  const openConfirmDialog = () => {
    setConfirmPhraseInput("");
    setIsConfirmModalOpen(true);
    const dialog = confirmDialogRef.current;
    if (dialog && typeof dialog.showModal === "function" && !dialog.open) {
      dialog.showModal();
    }
  };

  const closeConfirmDialog = () => {
    const dialog = confirmDialogRef.current;
    if (dialog && dialog.open) {
      dialog.close("cancel");
    }
    setIsConfirmModalOpen(false);
  };

  const phraseMatches = confirmPhraseInput.trim() === YEAR_ROLLOVER_CONFIRM_PHRASE;

  const handleConfirmExecute = async () => {
    if (!phraseMatches || isExecuting) return;
    const ok = await onExecuteRollover({
      sourceAcademicYear,
      targetAcademicYear,
      confirmationPhrase: confirmPhraseInput.trim(),
      resetOperationalDrafts,
      notesAr: notesAr.trim() || undefined,
    });
    if (ok !== false) {
      closeConfirmDialog();
      setNotesAr("");
      setConfirmPhraseInput("");
    }
  };

  return (
    <div data-testid="year-rollover-view" className="space-y-5">
      {/* Native dialog top-layer scroll containment (Modern Web Guidance) */}
      <style>{`
        dialog.sers-rollover-dialog:modal { overscroll-behavior: contain; }
        dialog.sers-rollover-dialog::backdrop {
          overflow: hidden;
          overscroll-behavior: contain;
          background: rgb(8 44 33 / 0.55);
        }
      `}</style>

      {/* Prominent 100% Non-Destructive Faris / ETEC Archive Guarantee */}
      <section
        data-testid="faris-etec-archive-guarantee"
        aria-label="ضمان الأرشفة غير الإتلافية ١٠٠٪ لنظام فارس وهيئة تقويم التعليم"
        className="rounded-3xl border-2 border-[#0D5C46]/40 bg-gradient-to-l from-emerald-50 to-[#FFFDF7] p-5 shadow-xs"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46] text-[#F3DFA2]">
              <Archive className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-[#0D5C46]">
                ضمان الحفظ غير الإتلافي بنسبة {formatExamNumber(100, numeralMode)}٪ لأرشيف فارس وهيئة تقويم التعليم (ETEC)
              </h2>
              <p className="mt-1 text-xs leading-6 text-slate-700">
                لا يقوم محرك ترحيل العام الدراسي بحذف أي ملف إنجاز، أو عمل تربوي، أو شاهد أداء، أو معيار رسمي، أو سجل تدقيق تاريخي إطلاقًا. تبقى جميع سجلات الأعوام السابقة محفوظة ومختومة ببصمة SHA-256 وقابلة للرجوع والطباعة في أي وقت.
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-[#0D5C46]/30 bg-white px-3 py-1 text-xs font-black text-[#0D5C46]">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            صفر حذف تاريخي (Non-Destructive)
          </span>
        </div>
      </section>

      {/* Error Alert (403 Admin / 409 Duplicate / 400 Phrase) */}
      {errorAlert && (
        <div
          role="alert"
          data-testid={`rollover-error-${errorAlert.kind}`}
          className="flex items-start gap-2.5 rounded-2xl border-2 border-rose-400 bg-rose-50 p-4 text-xs text-rose-950"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
          <div>
            <p className="text-sm font-black text-rose-900">{errorAlert.titleAr}</p>
            <p className="mt-1 leading-6">{formatExamText(errorAlert.messageAr, numeralMode)}</p>
          </div>
        </div>
      )}

      {/* Success Receipt Banner */}
      {latestReceipt && (
        <div
          role="status"
          data-testid="rollover-receipt-banner"
          className="rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-4 text-xs text-emerald-950"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-black text-[#0D5C46]">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              تم ترحيل العام الدراسي ({formatExamText(latestReceipt.sourceAcademicYear, numeralMode)} ←{" "}
              {formatExamText(latestReceipt.targetAcademicYear, numeralMode)}) بنجاح!
            </p>
            <span className="rounded-lg bg-white px-2.5 py-1 font-mono text-xs font-black text-[#0D5C46]">
              {latestReceipt.receiptCode}
            </span>
          </div>
          <p className="mt-1.5 font-mono text-[11px] break-all text-emerald-900">
            SHA-256: {latestReceipt.integrityHashSha256}
          </p>
        </div>
      )}

      {/* Year Pair Controls & Dry-Run Preview */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="rollover-source-year">
                العام الدراسي الحالي (المؤرشف)
              </label>
              <input
                id="rollover-source-year"
                type="text"
                value={sourceAcademicYear}
                onChange={(e) => onChangeYears(e.target.value, targetAcademicYear)}
                className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="rollover-target-year">
                العام الدراسي الجديد (المستهدف)
              </label>
              <input
                id="rollover-target-year"
                type="text"
                value={targetAcademicYear}
                onChange={(e) => onChangeYears(sourceAcademicYear, e.target.value)}
                className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-900"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={isLoadingPreview}
            data-testid="refresh-rollover-preview-btn"
            onClick={onRefreshPreview}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#0D5C46] bg-emerald-50 px-4 text-xs font-black text-[#0D5C46] transition hover:bg-[#0D5C46] hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isLoadingPreview ? "animate-spin" : ""}`} aria-hidden="true" />
            {isLoadingPreview ? "جارٍ فحص الجداول..." : "تشغيل المعاينة الجافة (Dry-Run)"}
          </button>
        </div>

        {/* Dry-Run KPI Cards */}
        {preview && (
          <div data-testid="rollover-dry-run-kpis" className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                <p className="text-[11px] font-bold text-emerald-900">ملفات الإنجاز (محفوظة)</p>
                <p className="mt-1 text-xl font-black text-[#0D5C46] tabular-nums">
                  {formatExamNumber(preview.preservedArchive.portfoliosCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                <p className="text-[11px] font-bold text-emerald-900">الأعمال والتقارير (محفوظة)</p>
                <p className="mt-1 text-xl font-black text-[#0D5C46] tabular-nums">
                  {formatExamNumber(preview.preservedArchive.workItemsCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                <p className="text-[11px] font-bold text-emerald-900">الشواهد المرفوعة (محفوظة)</p>
                <p className="mt-1 text-xl font-black text-[#0D5C46] tabular-nums">
                  {formatExamNumber(preview.preservedArchive.evidenceAssetsCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                <p className="text-[11px] font-bold text-emerald-900">حزم المعايير (محفوظة)</p>
                <p className="mt-1 text-xl font-black text-[#0D5C46] tabular-nums">
                  {formatExamNumber(preview.preservedArchive.standardsFrameworksCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-[#C8A24B]/40 bg-[#FFFDF7] p-3">
                <p className="text-[11px] font-bold text-[#7A5710]">دورات الاختبارات</p>
                <p className="mt-1 text-xl font-black text-slate-950 tabular-nums">
                  {formatExamNumber(preview.carriedOver.examSessionsCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-2xl border border-[#C8A24B]/40 bg-[#FFFDF7] p-3">
                <p className="text-[11px] font-bold text-[#7A5710]">الجداول والمقاعد</p>
                <p className="mt-1 text-xl font-black text-slate-950 tabular-nums">
                  {formatExamNumber(
                    preview.carriedOver.activeTimetablesCount +
                      preview.carriedOver.classroomSeatingPlansCount,
                    numeralMode,
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 text-xs">
              <div className="space-y-1">
                <p className="flex items-center gap-1.5 font-black text-slate-900">
                  <Database className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                  إجمالي السجلات التاريخية المحمية ١٠٠٪:{" "}
                  {formatExamCount(preview.preservedArchive.totalProtectedRecords, "record", numeralMode)}
                </p>
                <p className="text-slate-600">
                  {formatExamText(preview.carriedOver.readinessSummaryAr, numeralMode)}
                </p>
              </div>

              {preview.alreadyRolledOver ? (
                <span className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 font-black text-amber-950">
                  تم ترحيل هذا العام مسبقًا ({preview.existingReceiptCode})
                </span>
              ) : (
                <button
                  type="button"
                  data-testid="open-rollover-confirm-dialog-btn"
                  onClick={openConfirmDialog}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] px-5 text-xs font-black text-white shadow-sm transition hover:opacity-95"
                >
                  <Lock className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  اعتماد وتنفيذ ترحيل العام الدراسي
                </button>
              )}
            </div>

            {/* Optional Draft Reset & Notes */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={resetOperationalDrafts}
                  onChange={(e) => setResetOperationalDrafts(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-slate-900">أرشفة مسودات دورات الاختبارات النشطة فقط</strong>
                  يُغيّر حالة دورات الاختبارات من نشطة إلى مؤرشفة دون المساس بملفات فارس وتقويم التعليم.
                </span>
              </label>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="rollover-notes">
                  ملاحظة رسمية للمحضر (اختياري)
                </label>
                <input
                  id="rollover-notes"
                  type="text"
                  placeholder="مثال: إغلاق عام ١٤٤٨هـ وبدء تهيئة عام ١٤٤٩هـ"
                  value={notesAr}
                  onChange={(e) => setNotesAr(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Historical Rollover Log */}
      <section
        data-testid="rollover-history-section"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-black text-slate-950">
            <History className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            سجل عمليات ترحيل الأعوام الدراسية السابقة
          </h2>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
            {formatExamCount(history.length, "rollover", numeralMode)}
          </span>
        </div>

        {history.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            لا توجد عمليات ترحيل مسجلة لهذه المدرسة حتى الآن.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="px-3 py-2.5 font-black">الانتقال الدراسي</th>
                  <th className="px-3 py-2.5 font-black">رمز الإيصال</th>
                  <th className="px-3 py-2.5 font-black">السجلات المحمية</th>
                  <th className="px-3 py-2.5 font-black">بصمة SHA-256</th>
                  <th className="px-3 py-2.5 font-black">تاريخ التنفيذ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((item) => (
                  <tr key={item.id} data-testid={`rollover-history-row-${item.id}`}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-black text-slate-950">
                      {formatExamText(item.sourceAcademicYear, numeralMode)} ←{" "}
                      {formatExamText(item.targetAcademicYear, numeralMode)}
                    </td>
                    <td className="px-3 py-2.5 font-mono font-bold text-[#0D5C46]">
                      {item.receiptCode}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-800">
                      {formatExamCount(item.preservedArchive.totalProtectedRecords, "record", numeralMode)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[10px] text-slate-600">
                      {item.integrityHashSha256.slice(0, 16)}…
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                      {formatExamText(item.executedAtIso.slice(0, 10), numeralMode)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Native Guarded Modal <dialog> Confirmation (Modern Web Guidance) */}
      <dialog
        ref={confirmDialogRef}
        id="year-rollover-confirm-dialog"
        aria-labelledby="year-rollover-dialog-title"
        data-testid="year-rollover-confirm-dialog"
        className="sers-rollover-dialog m-auto w-[min(92vw,32rem)] rounded-3xl border-2 border-[#C8A24B]/60 bg-white p-0 text-right shadow-2xl"
      >
        <div dir="rtl" className="p-6">
          <h1
            id="year-rollover-dialog-title"
            className="text-lg font-black text-slate-950"
            style={{ fontFamily: "'Tajawal', sans-serif" }}
          >
            تأكيد ترحيل العام الدراسي وحفظ الأرشيف
          </h1>
          <p className="mt-2 text-xs leading-6 text-slate-600">
            أنت على وشك توثيق انتقال المدرسة من العام{" "}
            <strong className="text-[#0D5C46]">{formatExamText(sourceAcademicYear, numeralMode)}</strong>{" "}
            إلى{" "}
            <strong className="text-[#0D5C46]">{formatExamText(targetAcademicYear, numeralMode)}</strong>{" "}
            مع الإبقاء على {formatExamNumber(100, numeralMode)}٪ من شواهد فارس وتقويم التعليم محفوظة بلا أي حذف.
          </p>

          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
            <p className="font-bold">للمتابعة، اكتب عبارة التأكيد الرسمية التالية حرفيًا:</p>
            <p
              data-testid="rollover-required-phrase"
              className="mt-1 select-all rounded-lg bg-white px-3 py-1.5 text-center font-black text-[#0D5C46]"
            >
              {YEAR_ROLLOVER_CONFIRM_PHRASE}
            </p>
          </div>

          <div className="mt-3">
            <label
              htmlFor="rollover-confirm-phrase-input"
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              عبارة التأكيد الرسمية
            </label>
            <input
              id="rollover-confirm-phrase-input"
              type="text"
              data-testid="rollover-confirm-phrase-input"
              value={confirmPhraseInput}
              onChange={(e) => setConfirmPhraseInput(e.target.value)}
              placeholder={YEAR_ROLLOVER_CONFIRM_PHRASE}
              className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-950 focus:border-[#0D5C46] focus:outline-none"
            />
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              autoFocus={isConfirmModalOpen}
              data-testid="cancel-rollover-dialog-btn"
              onClick={closeConfirmDialog}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              إلغاء والعودة
            </button>
            <button
              type="button"
              disabled={!phraseMatches || isExecuting}
              data-testid="execute-rollover-confirm-btn"
              onClick={() => void handleConfirmExecute()}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-45"
            >
              <ShieldCheck className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isExecuting ? "جارٍ التنفيذ والأرشفة..." : "تنفيذ الترحيل وإصدار بصمة SHA-256"}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

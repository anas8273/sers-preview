/**
 * Tab 1 — الجدول وشهادة العدالة (`/100`)
 * - Upload `aSc XML`, `العرف 7 .mdb`, or `Excel` (Matrix / Flat)
 * - 3-Stage Complex Mode selector (`KS-09`: ابتدائي / متوسط / ثانوي)
 * - Fairness Certificate `/100` 5-dimension breakdown + recommendations
 * - One-click PDF export (`شهادة عدالة الجدول /100`)
 * - Clean `MDB_FALLBACK_TO_EXCEL` guidance alert when an encrypted/corrupted `.mdb` is uploaded
 */
import { useState } from "react";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Layers,
  UploadCloud,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  COMPLEX_STAGE_KEYS,
  COMPLEX_STAGE_LABELS_AR,
  IMPORT_SOURCE_KINDS,
  IMPORT_SOURCE_LABELS_AR,
  type ComplexStageKey,
  type ImportSourceKind,
} from "@shared/sch-timing-contracts";
import {
  fileToBase64,
  formatTimingCount,
  formatTimingNumber,
  formatTimingText,
  getFairnessTierStyle,
} from "./timing-formatters";
import type { TimingTimetableView } from "./timing-ui-types";

export interface TimingFairnessTabProps {
  timetables: TimingTimetableView[];
  selectedTimetableId: number | null;
  numeralMode: NumeralMode;
  mdbFallbackMessage?: string | null;
  isImporting?: boolean;
  isExportingPdf?: boolean;
  onSelectTimetable: (id: number) => void;
  onImportTimetable: (input: {
    titleAr: string;
    sourceKind: ImportSourceKind;
    stageKey: ComplexStageKey;
    complexStagesEnabled: ComplexStageKey[];
    fileBase64?: string;
    fileName?: string;
    useSampleData?: boolean;
  }) => void | Promise<void>;
  onExportFairnessPdf: (timetableId: number) => void | Promise<void>;
  onDismissMdbFallback?: () => void;
}

export function TimingFairnessTab({
  timetables,
  selectedTimetableId,
  numeralMode,
  mdbFallbackMessage,
  isImporting = false,
  isExportingPdf = false,
  onSelectTimetable,
  onImportTimetable,
  onExportFairnessPdf,
  onDismissMdbFallback,
}: TimingFairnessTabProps) {
  const [titleAr, setTitleAr] = useState("الجدول المدرسي المعتمد — الفصل الأول ١٤٤٨هـ");
  const [sourceKind, setSourceKind] = useState<ImportSourceKind>("asc_oman_xml");
  const [stageKey, setStageKey] = useState<ComplexStageKey>("primary");
  const [complexEnabled, setComplexEnabled] = useState(false);
  const [complexStages, setComplexStages] = useState<ComplexStageKey[]>(["primary"]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const activeTimetable =
    timetables.find((t) => t.id === selectedTimetableId) ?? timetables[0] ?? null;
  const fairness = activeTimetable?.fairnessReport ?? null;
  const tierStyle = getFairnessTierStyle(activeTimetable?.fairnessScore ?? 0);

  const toggleComplexStage = (stage: ComplexStageKey) => {
    setComplexStages((prev) => {
      if (prev.includes(stage)) {
        return prev.length > 1 ? prev.filter((s) => s !== stage) : prev;
      }
      return [...prev, stage];
    });
  };

  const handleToggleComplexMode = (enabled: boolean) => {
    setComplexEnabled(enabled);
    if (enabled) {
      setComplexStages(["primary", "intermediate", "secondary"]);
    } else {
      setComplexStages([stageKey]);
    }
  };

  const handleSubmitImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setFileError(null);
    const activeStages = complexEnabled ? complexStages : [stageKey];
    if (selectedFile) {
      if (sourceKind === "alurf_mdb" && selectedFile.size > 15 * 1024 * 1024) {
        setFileError("الحد الأقصى لملفات العرف 7 (.mdb) هو 15 ميجابايت.");
        return;
      }
      try {
        const fileBase64 = await fileToBase64(selectedFile);
        await onImportTimetable({
          titleAr: titleAr.trim() || "الجدول المدرسي المستورد",
          sourceKind,
          stageKey,
          complexStagesEnabled: activeStages,
          fileBase64,
          fileName: selectedFile.name,
        });
      } catch (err) {
        setFileError(err instanceof Error ? err.message : "تعذر قراءة ملف الجدول.");
      }
      return;
    }

    await onImportTimetable({
      titleAr: titleAr.trim() || "الجدول المدرسي النموذجي",
      sourceKind,
      stageKey,
      complexStagesEnabled: activeStages,
      useSampleData: true,
    });
  };

  return (
    <div className="space-y-6" data-testid="timing-fairness-tab">
      {/* Self-Serve Import Card + 3-Stage Complex Mode (`KS-09`) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UploadCloud className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                الاستيراد الذاتي للجدول المدرسي ووضع المجمع (KS-09)
              </h2>
              <p className="text-xs text-slate-600">
                ارفع ملف <span className="font-mono font-bold">aSc XML</span> أو قاعدة بيانات{" "}
                <span className="font-bold">العرف 7 (.mdb)</span> أو{" "}
                <span className="font-bold">Excel/CSV</span> — تحليل محلي آمن دون أي كشط للمتصفح.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C8A24B]/40 bg-amber-50 px-3 py-1 text-xs font-black text-amber-950">
            <Layers className="h-3.5 w-3.5 text-[#8A6110]" aria-hidden="true" />
            {complexEnabled
              ? `وضع المجمع (${formatTimingNumber(complexStages.length, numeralMode)} مراحل)`
              : COMPLEX_STAGE_LABELS_AR[stageKey]}
          </span>
        </div>

        {mdbFallbackMessage && (
          <div
            role="alert"
            data-testid="mdb-fallback-alert"
            className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <p className="font-black">تعذر فك تشفير ملف العرف (.mdb) — بديل إكسل الفوري جاهز</p>
                <p className="mt-0.5 leading-5">{mdbFallbackMessage}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSourceKind("excel_matrix");
                  onDismissMdbFallback?.();
                }}
                className="inline-flex min-h-9 items-center rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
              >
                التحويل لمصفوفة Excel
              </button>
              {onDismissMdbFallback && (
                <button
                  type="button"
                  onClick={onDismissMdbFallback}
                  className="inline-flex min-h-9 items-center rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-bold text-amber-900"
                >
                  إغلاق
                </button>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmitImport} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="block text-xs font-bold text-slate-700">
              مسمى الجدول
              <input
                type="text"
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                required
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              مصدر ملف الجدول
              <select
                aria-label="مصدر ملف الجدول"
                value={sourceKind}
                onChange={(e) => setSourceKind(e.target.value as ImportSourceKind)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              >
                {IMPORT_SOURCE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {IMPORT_SOURCE_LABELS_AR[kind]}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-bold text-slate-700">
              المرحلة الدراسية الأساسية
              <select
                aria-label="المرحلة الدراسية الأساسية"
                value={stageKey}
                onChange={(e) => {
                  const next = e.target.value as ComplexStageKey;
                  setStageKey(next);
                  if (!complexEnabled) setComplexStages([next]);
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              >
                {COMPLEX_STAGE_KEYS.map((sk) => (
                  <option key={sk} value={sk}>
                    {COMPLEX_STAGE_LABELS_AR[sk]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* 3-Stage Complex Mode Selector (`KS-09`) */}
          <div
            data-testid="complex-mode-selector"
            className="rounded-xl border border-emerald-200/80 bg-[#F8FAF9] p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-black text-slate-900">
                <input
                  type="checkbox"
                  checked={complexEnabled}
                  onChange={(e) => handleToggleComplexMode(e.target.checked)}
                  className="h-4 w-4 accent-[#0D5C46]"
                />
                تفعيل وضع المجمع المدرسي (٣ مراحل: ابتدائي / متوسط / ثانوي — KS-09)
              </label>
              <span className="text-[11px] font-semibold text-slate-600">
                يوحّد حساب العدالة والجرس وشاشة غرفة المعلمين عبر مراحل المجمع
              </span>
            </div>

            {complexEnabled && (
              <div className="flex flex-wrap gap-2">
                {COMPLEX_STAGE_KEYS.map((sk) => {
                  const checked = complexStages.includes(sk);
                  return (
                    <button
                      key={sk}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleComplexStage(sk)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition ${
                        checked
                          ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:border-[#0D5C46]"
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {COMPLEX_STAGE_LABELS_AR[sk]}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <label className="block min-w-0 flex-1 text-xs font-bold text-slate-700">
              ملف الجدول (اختياري — اتركه فارغًا لاستيراد جدول تجريبي متكامل للاختبار)
              <input
                type="file"
                accept=".xml,.mdb,.xlsx,.xls,.csv"
                onChange={(e) => {
                  setFileError(null);
                  setSelectedFile(e.target.files?.[0] ?? null);
                }}
                className="mt-1 block w-full rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:ml-3 file:rounded-lg file:border-0 file:bg-[#0D5C46] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white"
              />
            </label>

            <button
              type="submit"
              disabled={isImporting}
              data-testid="timing-import-submit"
              className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isImporting
                ? "جارٍ تحليل الملف وحساب العدالة..."
                : selectedFile
                  ? "استيراد الملف وإصدار شهادة العدالة"
                  : "استيراد جدول نموذجي وحساب العدالة /100"}
            </button>
          </div>
          {fileError && (
            <p role="alert" className="text-xs font-bold text-rose-700">
              {fileError}
            </p>
          )}
        </form>
      </section>

      {/* Fairness Certificate `/100` Breakdown Card */}
      <section
        data-testid="fairness-certificate-card"
        className="rounded-2xl border border-[#C8A24B]/40 bg-white p-5 shadow-xs space-y-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46] text-[#F3DFA2]">
              <Award className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-black text-slate-950">
                شهادة عدالة الجدول المدرسي ({formatTimingNumber(100, numeralMode)}/{formatTimingNumber(activeTimetable?.fairnessScore ?? 0, numeralMode)})
              </h2>
              <p className="text-xs text-slate-600">
                تقييم حتمي شفاف من ٥ محاور موزونة (الفراغات، الأولى/الأخيرة وفق النصاب، اليوم الذهبي، التتابع، المناوبة).
              </p>
            </div>
          </div>

          {activeTimetable && (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-black ${tierStyle.badgeClass}`}
              >
                {activeTimetable.fairnessGradeAr || tierStyle.labelAr}
              </span>
              <button
                type="button"
                disabled={isExportingPdf}
                data-testid="export-fairness-pdf-btn"
                onClick={() => void onExportFairnessPdf(activeTimetable.id)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#0D5C46] bg-[#0D5C46] px-4 text-xs font-black text-white transition hover:bg-[#0A4A38] disabled:opacity-60"
              >
                <Download className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {isExportingPdf ? "جارٍ التوليد..." : "تصدير شهادة العدالة PDF"}
              </button>
            </div>
          )}
        </div>

        {activeTimetable && fairness ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                <p className="text-[11px] font-bold text-emerald-900">الدرجة الإجمالية</p>
                <p className="mt-1 text-2xl font-black text-[#0D5C46] tabular-nums">
                  {formatTimingNumber(fairness.totalScore, numeralMode)} / {formatTimingNumber(100, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-bold text-slate-600">المعلمون المشمولون</p>
                <p className="mt-1 text-lg font-black text-slate-950">
                  {formatTimingCount(fairness.teacherCount, "teacher", numeralMode)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-bold text-slate-600">إجمالي الحصص الأسبوعية</p>
                <p className="mt-1 text-lg font-black text-slate-950">
                  {formatTimingCount(fairness.totalSlots, "period", numeralMode)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-bold text-slate-600">المصدر المعتمد</p>
                <p className="mt-1 text-xs font-black text-slate-900">
                  {IMPORT_SOURCE_LABELS_AR[activeTimetable.sourceKind]}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3" data-testid="fairness-dimensions-grid">
              {fairness.dimensions.map((dim) => (
                <div
                  key={dim.key}
                  className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-black text-slate-950">{dim.labelAr}</h3>
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-black text-[#0D5C46] border border-emerald-200 tabular-nums">
                      {formatTimingNumber(dim.score, numeralMode)} / {formatTimingNumber(dim.maxScore, numeralMode)}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full rounded-full transition-all ${tierStyle.barClass}`}
                      style={{ width: `${Math.max(0, Math.min(100, dim.percent))}%` }}
                    />
                  </div>
                  <p className="text-[11px] leading-5 text-slate-600">
                    {formatTimingText(dim.detailAr, numeralMode)}
                  </p>
                </div>
              ))}
            </div>

            {fairness.recommendationsAr.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1.5">
                <p className="text-xs font-black text-amber-950">توصيات تحسين العدالة</p>
                <ul className="list-disc space-y-1 pr-5 text-xs text-amber-900">
                  {fairness.recommendationsAr.map((rec, idx) => (
                    <li key={idx}>{formatTimingText(rec, numeralMode)}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-xs text-slate-600">
            لم يتم استيراد جدول دراسي بعد. ارفع ملف aSc XML أو العرف 7 (.mdb) أو Excel أعلاه لإصدار شهادة العدالة من ١٠٠ فورًا.
          </div>
        )}
      </section>

      {/* Imported Timetables Selector */}
      {timetables.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h3 className="text-sm font-black text-slate-950">
            الجداول المستوردة ({formatTimingNumber(timetables.length, numeralMode)})
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[600px] border-collapse text-right text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">الجدول</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">المصدر</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">المراحل</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">العدالة / ١٠٠</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {timetables.map((tt) => (
                  <tr
                    key={tt.id}
                    className={tt.id === activeTimetable?.id ? "bg-emerald-50/50" : "hover:bg-slate-50/60"}
                  >
                    <td className="px-3 py-2 font-bold text-slate-900">
                      {formatTimingText(tt.titleAr, numeralMode)}
                    </td>
                    <td className="px-3 py-2 text-slate-700">{IMPORT_SOURCE_LABELS_AR[tt.sourceKind]}</td>
                    <td className="px-3 py-2 text-slate-700">
                      {tt.complexStagesEnabled.length > 1
                        ? tt.complexStagesEnabled.map((s) => COMPLEX_STAGE_LABELS_AR[s]).join(" · ")
                        : COMPLEX_STAGE_LABELS_AR[tt.stageKey]}
                    </td>
                    <td className="px-3 py-2 font-black text-[#0D5C46] tabular-nums">
                      {formatTimingNumber(tt.fairnessScore, numeralMode)} / {formatTimingNumber(100, numeralMode)}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onSelectTimetable(tt.id)}
                        className="rounded-lg border border-[#0D5C46] bg-white px-2.5 py-1 text-[11px] font-black text-[#0D5C46] hover:bg-emerald-50"
                      >
                        عرض الشهادة
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

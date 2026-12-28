/**
 * SERS v8.1-S8 (`M-02`) — Weekly Lesson Plan Editor, Cloud Save & Printable RTL A4 PDF Download.
 */
import { useState } from "react";
import { CalendarDays, Download, FileText, Plus, Save, Sparkles } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitText,
  openPrintableHtmlWindow,
} from "./toolkit-formatters";
import type { WeeklyPlanDayRow, WeeklyPlanView } from "./toolkit-ui-types";

export const DEFAULT_WEEKLY_DAYS: readonly WeeklyPlanDayRow[] = [
  {
    dayKey: "sun",
    dayLabelAr: "الأحد",
    lessonTopicAr: "التمهيد ومفاهيم الدرس الأول",
    homeworkAr: "حل تمرين ١ و٢ في كتاب الطالب",
    goalsAr: "أن يميز الطالب المفاهيم الأساسية بدقة",
    notesAr: "تطبيق استراتيجية العصف الذهني",
  },
  {
    dayKey: "mon",
    dayLabelAr: "الاثنين",
    lessonTopicAr: "التطبيق الموجه وحل المسائل",
    homeworkAr: "ورقة عمل إثرائية رقم ١",
    goalsAr: "أن يطبق الطالب الخطوات في أمثلة عملية",
    notesAr: "تعلم تعاوني في مجموعات رباعية",
  },
  {
    dayKey: "tue",
    dayLabelAr: "الثلاثاء",
    lessonTopicAr: "تعميق الفهم والتدريب التفاعلي",
    homeworkAr: "الواجب الإلكتروني على منصة مدرستي",
    goalsAr: "أن يحلل الطالب الحالات المتقدمة",
    notesAr: "تقويم تكويني سريع آخر ٥ دقائق",
  },
  {
    dayKey: "wed",
    dayLabelAr: "الأربعاء",
    lessonTopicAr: "مهارات التفكير العليا والربط بالحياة",
    homeworkAr: "مراجعة الوحدة استعدادًا للتقويم",
    goalsAr: "أن يربط الطالب المعرفة بمواقف واقعية",
    notesAr: "دعم الطلاب ذوي الاحتياج الإضافي",
  },
  {
    dayKey: "thu",
    dayLabelAr: "الخميس",
    lessonTopicAr: "مراجعة أسبوعية وتقويم ختامي قصير",
    homeworkAr: "نشاط إثرائي اختياري للأسر",
    goalsAr: "أن يتقن الطالب نواتج التعلم بنسبة ٨٥% فأكثر",
    notesAr: "إرسال ملخص الإنجاز لولي الأمر",
  },
] as const;

export interface WeeklyPlanTabProps {
  savedPlans: WeeklyPlanView[];
  schoolNameAr: string;
  teacherNameAr: string;
  numeralMode: NumeralMode;
  isSaving?: boolean;
  isExportingPdf?: boolean;
  onSavePlan: (plan: Omit<WeeklyPlanView, "id" | "updatedAtIso"> & { id?: number | string }) => void;
  onExportPdf?: (plan: WeeklyPlanView) => void;
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildWeeklyPlanPrintableHtml(
  plan: Omit<WeeklyPlanView, "id" | "updatedAtIso">,
  schoolNameAr: string,
  teacherNameAr: string,
  numeralMode: NumeralMode,
): string {
  const rows = plan.days
    .map(
      (d) => `<tr>
        <td style="font-weight:800;background:#f0fdf4;color:#0d5c46;">${escapeHtml(d.dayLabelAr)}</td>
        <td>${escapeHtml(formatToolkitText(d.lessonTopicAr, numeralMode))}</td>
        <td>${escapeHtml(formatToolkitText(d.goalsAr, numeralMode))}</td>
        <td>${escapeHtml(formatToolkitText(d.homeworkAr, numeralMode))}</td>
        <td>${escapeHtml(formatToolkitText(d.notesAr, numeralMode))}</td>
      </tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(plan.titleAr)} — الخطة الأسبوعية</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Tajawal', 'Cairo', system-ui, sans-serif; color: #0f172a; margin: 0; }
  header { background: linear-gradient(135deg, #0D5C46, #0A4A38); color: #fff; padding: 14px 18px; border-radius: 14px; border: 2px solid #C8A24B; margin-bottom: 14px; }
  h1 { margin: 0 0 6px; font-size: 20px; }
  .meta { font-size: 12px; color: #f3dfa2; display: flex; flex-wrap: wrap; gap: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 9px 10px; text-align: right; vertical-align: top; line-height: 1.6; }
  th { background: #0D5C46; color: #fff; font-weight: 800; }
  footer { margin-top: 16px; display: flex; justify-content: space-between; font-size: 12px; color: #475569; border-top: 1px dashed #cbd5e1; padding-top: 10px; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(formatToolkitText(plan.titleAr, numeralMode))}</h1>
    <div class="meta">
      <span>المدرسة: ${escapeHtml(schoolNameAr)}</span>
      <span>المعلم/ة: ${escapeHtml(teacherNameAr)}</span>
      <span>المادة: ${escapeHtml(plan.subjectAr)}</span>
      <span>الصف والشعبة: ${escapeHtml(formatToolkitText(plan.gradeSectionAr, numeralMode))}</span>
      <span>الأسبوع: ${escapeHtml(formatToolkitNumber(plan.weekNumber, numeralMode))} (${escapeHtml(formatToolkitText(plan.hijriRangeAr, numeralMode))})</span>
    </div>
  </header>
  <table>
    <thead>
      <tr>
        <th style="width:11%;">اليوم</th>
        <th style="width:24%;">موضوع الدرس</th>
        <th style="width:24%;">أهداف ونواتج التعلم</th>
        <th style="width:22%;">الواجب والتقويم</th>
        <th style="width:19%;">الاستراتيجية والملاحظات</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <footer>
    <span>توقيع المعلم/ة: ${escapeHtml(teacherNameAr)}</span>
    <span>اعتماد مدير المدرسة: ___________________</span>
  </footer>
</body>
</html>`;
}

export function WeeklyPlanTab({
  savedPlans,
  schoolNameAr,
  teacherNameAr,
  numeralMode,
  isSaving = false,
  isExportingPdf = false,
  onSavePlan,
  onExportPdf,
}: WeeklyPlanTabProps) {
  const [editingId, setEditingId] = useState<number | string | undefined>(savedPlans[0]?.id);
  const [titleAr, setTitleAr] = useState<string>(
    savedPlans[0]?.titleAr ?? "الخطة الأسبوعية لمادة الرياضيات — الأسبوع الرابع",
  );
  const [subjectAr, setSubjectAr] = useState<string>(savedPlans[0]?.subjectAr ?? "الرياضيات");
  const [gradeSectionAr, setGradeSectionAr] = useState<string>(
    savedPlans[0]?.gradeSectionAr ?? "الخامس الابتدائي — أ",
  );
  const [weekNumber, setWeekNumber] = useState<number>(savedPlans[0]?.weekNumber ?? 4);
  const [termLabelAr, setTermLabelAr] = useState<string>(
    savedPlans[0]?.termLabelAr ?? "الفصل الدراسي الأول 1448هـ",
  );
  const [hijriRangeAr, setHijriRangeAr] = useState<string>(
    savedPlans[0]?.hijriRangeAr ?? "من ١٢ إلى ١٦ ربيع الأول ١٤٤٨هـ",
  );
  const [days, setDays] = useState<WeeklyPlanDayRow[]>(() =>
    savedPlans[0]?.days?.length ? savedPlans[0].days : DEFAULT_WEEKLY_DAYS.map((d) => ({ ...d })),
  );

  function updateDayField(
    dayKey: WeeklyPlanDayRow["dayKey"],
    field: keyof Omit<WeeklyPlanDayRow, "dayKey" | "dayLabelAr">,
    value: string,
  ) {
    setDays((prev) => prev.map((d) => (d.dayKey === dayKey ? { ...d, [field]: value } : d)));
  }

  function loadSavedPlan(plan: WeeklyPlanView) {
    setEditingId(plan.id);
    setTitleAr(plan.titleAr);
    setSubjectAr(plan.subjectAr);
    setGradeSectionAr(plan.gradeSectionAr);
    setWeekNumber(plan.weekNumber);
    setTermLabelAr(plan.termLabelAr);
    setHijriRangeAr(plan.hijriRangeAr);
    setDays(plan.days.length ? plan.days.map((d) => ({ ...d })) : DEFAULT_WEEKLY_DAYS.map((d) => ({ ...d })));
  }

  function handleResetNewPlan() {
    setEditingId(undefined);
    setTitleAr("خطة أسبوعية جديدة");
    setWeekNumber((w) => Math.min(18, w + 1));
    setDays(DEFAULT_WEEKLY_DAYS.map((d) => ({ ...d })));
  }

  function handleSubmitSave(e: React.FormEvent) {
    e.preventDefault();
    onSavePlan({
      id: editingId,
      titleAr: titleAr.trim() || `الخطة الأسبوعية — الأسبوع ${weekNumber}`,
      subjectAr: subjectAr.trim() || "المادة الدراسية",
      gradeSectionAr: gradeSectionAr.trim() || "الشعبة الدراسية",
      weekNumber,
      termLabelAr: termLabelAr.trim() || "الفصل الدراسي 1448هـ",
      hijriRangeAr: hijriRangeAr.trim() || "الأسبوع الدراسي الحالي",
      days,
    });
  }

  function handlePrintOrExport() {
    const currentPlan: WeeklyPlanView = {
      id: editingId ?? "draft",
      titleAr,
      subjectAr,
      gradeSectionAr,
      weekNumber,
      termLabelAr,
      hijriRangeAr,
      days,
    };
    if (onExportPdf) {
      onExportPdf(currentPlan);
      return;
    }
    openPrintableHtmlWindow(
      buildWeeklyPlanPrintableHtml(currentPlan, schoolNameAr, teacherNameAr, numeralMode),
    );
  }

  const filledLessonsCount = days.filter((d) => d.lessonTopicAr.trim().length > 0).length;

  return (
    <section
      data-testid="weekly-plan-tab"
      aria-label="الخطة الأسبوعية للمعلم"
      className="space-y-5"
    >
      <div className="flex flex-col gap-3 rounded-2xl border border-[#C8A24B]/35 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
              الخطة الأسبوعية المعتمدة (M-02)
            </span>
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">
              {formatToolkitCount(filledLessonsCount, "day", numeralMode)} مكتملة من{" "}
              {formatToolkitNumber(5, numeralMode)}
            </span>
          </div>
          <h2 className="mt-2 text-lg font-black text-slate-950">
            محرر الخطة الأسبوعية القابل للحفظ السحابي وتصدير PDF عربي A4
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetNewPlan}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-800 transition hover:bg-slate-50"
          >
            <Plus className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            خطة جديدة
          </button>
          <button
            type="button"
            data-testid="weekly-plan-export-pdf-btn"
            disabled={isExportingPdf}
            onClick={handlePrintOrExport}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#FFFDF7] px-3.5 text-xs font-black text-[#6E5111] transition hover:bg-amber-50 disabled:opacity-60"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {isExportingPdf ? "جارٍ التصدير..." : "تنزيل A4 PDF"}
          </button>
        </div>
      </div>

      {/* Saved plans quick-load strip */}
      {savedPlans.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
          <p className="mb-2 text-xs font-extrabold text-slate-700">
            الخطط المحفوظة سحابيًا ({formatToolkitCount(savedPlans.length, "plan", numeralMode)}):
          </p>
          <div className="flex flex-wrap gap-2">
            {savedPlans.map((plan) => (
              <button
                key={String(plan.id)}
                type="button"
                onClick={() => loadSavedPlan(plan)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                  editingId === plan.id
                    ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                    : "border-slate-200 bg-slate-50 text-slate-800 hover:border-emerald-300"
                }`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatToolkitText(plan.titleAr, numeralMode)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Editor form */}
      <form
        onSubmit={handleSubmitSave}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">عنوان الخطة الأسبوعية</span>
            <input
              type="text"
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">المادة الدراسية</span>
            <input
              type="text"
              value={subjectAr}
              onChange={(e) => setSubjectAr(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">الصف والشعبة</span>
            <input
              type="text"
              value={gradeSectionAr}
              onChange={(e) => setGradeSectionAr(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">رقم الأسبوع الدراسي</span>
            <input
              type="number"
              min={1}
              max={20}
              value={weekNumber}
              onChange={(e) => setWeekNumber(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">الفصل الدراسي</span>
            <input
              type="text"
              value={termLabelAr}
              onChange={(e) => setTermLabelAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">التاريخ الهجري للأسبوع</span>
            <input
              type="text"
              value={hijriRangeAr}
              onChange={(e) => setHijriRangeAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/20"
            />
          </label>
        </div>

        {/* 5-day structured cards (mobile-safe stacked cards, zero horizontal overflow) */}
        <div className="space-y-3">
          {days.map((day) => (
            <div
              key={day.dayKey}
              className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5"
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D5C46] px-2.5 py-1 text-xs font-black text-white">
                  {day.dayLabelAr}
                </span>
                <span className="text-[11px] font-bold text-slate-500">
                  {formatToolkitText(subjectAr, numeralMode)}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-4">
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-700">موضوع الدرس</span>
                  <input
                    type="text"
                    value={day.lessonTopicAr}
                    onChange={(e) => updateDayField(day.dayKey, "lessonTopicAr", e.target.value)}
                    placeholder="عنوان الدرس..."
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-700">أهداف ونواتج التعلم</span>
                  <input
                    type="text"
                    value={day.goalsAr}
                    onChange={(e) => updateDayField(day.dayKey, "goalsAr", e.target.value)}
                    placeholder="هدف الدرس..."
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-700">الواجب المنزلي</span>
                  <input
                    type="text"
                    value={day.homeworkAr}
                    onChange={(e) => updateDayField(day.dayKey, "homeworkAr", e.target.value)}
                    placeholder="الواجب أو التقويم..."
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-700">الاستراتيجية والملاحظات</span>
                  <input
                    type="text"
                    value={day.notesAr}
                    onChange={(e) => updateDayField(day.dayKey, "notesAr", e.target.value)}
                    placeholder="ملاحظات صفية..."
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
            <Sparkles className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
            تُحفظ الخطة سحابيًا بحسابك ويمكن مشاركتها أو طباعتها بتنسيق A4 رسمي.
          </p>
          <button
            type="submit"
            data-testid="weekly-plan-save-btn"
            disabled={isSaving}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
          >
            <Save className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isSaving ? "جارٍ الحفظ السحابي..." : "حفظ الخطة الأسبوعية سحابيًا"}
          </button>
        </div>
      </form>
    </section>
  );
}

/**
 * SERS v8.1-S8 (`M-03`) — Class Roster Quick-Mark Tracking Sheet (Participation, Homework, Skills)
 * with Cloud Save & Printable RTL A4 PDF Export.
 */
import { useMemo, useState } from "react";
import { ClipboardCheck, Download, Plus, Save, Trash2, Users } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitPercent,
  formatToolkitText,
  openPrintableHtmlWindow,
} from "./toolkit-formatters";
import type {
  TrackingMarkLevel,
  TrackingSheetView,
  TrackingStudentRow,
} from "./toolkit-ui-types";

const MARK_LEVELS: readonly {
  id: TrackingMarkLevel;
  labelAr: string;
  shortAr: string;
  points: number;
  activeClass: string;
}[] = [
  {
    id: "excellent",
    labelAr: "ممتاز",
    shortAr: "م",
    points: 3,
    activeClass: "bg-[#0D5C46] text-white border-[#0D5C46]",
  },
  {
    id: "good",
    labelAr: "جيد",
    shortAr: "ج",
    points: 2,
    activeClass: "bg-amber-600 text-white border-amber-600",
  },
  {
    id: "needs_support",
    labelAr: "دعم",
    shortAr: "د",
    points: 1,
    activeClass: "bg-rose-600 text-white border-rose-600",
  },
  {
    id: "absent",
    labelAr: "غائب",
    shortAr: "غ",
    points: 0,
    activeClass: "bg-slate-600 text-white border-slate-600",
  },
] as const;

export const DEFAULT_TRACKING_STUDENTS: readonly TrackingStudentRow[] = [
  {
    id: "st-1",
    studentCode: "1001",
    studentNameAr: "عبدالله محمد العتيبي",
    participation: "excellent",
    homework: "excellent",
    skills: "excellent",
    score: 10,
    noteAr: "مشاركة متميزة وإجابات دقيقة",
  },
  {
    id: "st-2",
    studentCode: "1002",
    studentNameAr: "فيصل خالد الدوسري",
    participation: "good",
    homework: "excellent",
    skills: "good",
    score: 8.5,
    noteAr: "تحسن ملحوظ في الواجبات",
  },
  {
    id: "st-3",
    studentCode: "1003",
    studentNameAr: "سلمان فهد القحطاني",
    participation: "needs_support",
    homework: "good",
    skills: "good",
    score: 7,
    noteAr: "يحتاج تشجيعًا في المشاركة الشفهية",
  },
  {
    id: "st-4",
    studentCode: "1004",
    studentNameAr: "نواف سعد الغامدي",
    participation: "excellent",
    homework: "good",
    skills: "excellent",
    score: 9.5,
    noteAr: "متعاون مع زملائه في المجموعة",
  },
] as const;

function computeRowScore(row: Pick<TrackingStudentRow, "participation" | "homework" | "skills">): number {
  const lookup = (lvl: TrackingMarkLevel) =>
    MARK_LEVELS.find((m) => m.id === lvl)?.points ?? 0;
  const sum = lookup(row.participation) + lookup(row.homework) + lookup(row.skills);
  return Math.round(((sum / 9) * 10) * 2) / 2;
}

function markLabelAr(lvl: TrackingMarkLevel): string {
  return MARK_LEVELS.find((m) => m.id === lvl)?.labelAr ?? "—";
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildTrackingSheetPrintableHtml(
  sheet: Omit<TrackingSheetView, "id" | "updatedAtIso">,
  schoolNameAr: string,
  teacherNameAr: string,
  numeralMode: NumeralMode,
): string {
  const rowsHtml = sheet.students
    .map(
      (st, idx) => `<tr>
        <td style="text-align:center;font-weight:700;">${escapeHtml(formatToolkitNumber(idx + 1, numeralMode))}</td>
        <td>${escapeHtml(st.studentNameAr)}</td>
        <td style="text-align:center;">${escapeHtml(markLabelAr(st.participation))}</td>
        <td style="text-align:center;">${escapeHtml(markLabelAr(st.homework))}</td>
        <td style="text-align:center;">${escapeHtml(markLabelAr(st.skills))}</td>
        <td style="text-align:center;font-weight:800;color:#0D5C46;">${escapeHtml(formatToolkitNumber(st.score, numeralMode))} / ${escapeHtml(formatToolkitNumber(10, numeralMode))}</td>
        <td>${escapeHtml(st.noteAr)}</td>
      </tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(sheet.titleAr)} — كشف المتابعة اليومية</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Tajawal', 'Cairo', system-ui, sans-serif; color: #0f172a; margin: 0; }
  header { background: linear-gradient(135deg, #0D5C46, #0A4A38); color: #fff; padding: 14px 18px; border-radius: 14px; border: 2px solid #C8A24B; margin-bottom: 14px; }
  h1 { margin: 0 0 6px; font-size: 19px; }
  .meta { font-size: 12px; color: #f3dfa2; display: flex; flex-wrap: wrap; gap: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: right; }
  th { background: #0D5C46; color: #fff; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(formatToolkitText(sheet.titleAr, numeralMode))}</h1>
    <div class="meta">
      <span>المدرسة: ${escapeHtml(schoolNameAr)}</span>
      <span>المعلم/ة: ${escapeHtml(teacherNameAr)}</span>
      <span>المادة: ${escapeHtml(sheet.subjectAr)}</span>
      <span>الفصل: ${escapeHtml(formatToolkitText(sheet.gradeSectionAr, numeralMode))}</span>
      <span>الفترة: ${escapeHtml(formatToolkitText(sheet.weekLabelAr, numeralMode))}</span>
    </div>
  </header>
  <table>
    <thead>
      <tr>
        <th style="width:6%;text-align:center;">م</th>
        <th style="width:26%;">اسم الطالب/ة</th>
        <th style="width:11%;text-align:center;">المشاركة</th>
        <th style="width:11%;text-align:center;">الواجبات</th>
        <th style="width:11%;text-align:center;">المهارات</th>
        <th style="width:11%;text-align:center;">الدرجة</th>
        <th style="width:24%;">ملاحظات المتابعة</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;
}

export interface TrackingSheetTabProps {
  savedSheets: TrackingSheetView[];
  schoolNameAr: string;
  teacherNameAr: string;
  numeralMode: NumeralMode;
  isSaving?: boolean;
  isExportingPdf?: boolean;
  onSaveSheet: (sheet: Omit<TrackingSheetView, "id" | "updatedAtIso"> & { id?: number | string }) => void;
  onExportPdf?: (sheet: TrackingSheetView) => void;
}

export function TrackingSheetTab({
  savedSheets,
  schoolNameAr,
  teacherNameAr,
  numeralMode,
  isSaving = false,
  isExportingPdf = false,
  onSaveSheet,
  onExportPdf,
}: TrackingSheetTabProps) {
  const [editingId, setEditingId] = useState<number | string | undefined>(savedSheets[0]?.id);
  const [titleAr, setTitleAr] = useState<string>(
    savedSheets[0]?.titleAr ?? "كشف متابعة المشاركة والواجبات والمهارات",
  );
  const [subjectAr, setSubjectAr] = useState<string>(savedSheets[0]?.subjectAr ?? "الرياضيات");
  const [gradeSectionAr, setGradeSectionAr] = useState<string>(
    savedSheets[0]?.gradeSectionAr ?? "الخامس — أ",
  );
  const [weekLabelAr, setWeekLabelAr] = useState<string>(
    savedSheets[0]?.weekLabelAr ?? "الأسبوع الرابع — الفصل الأول 1448هـ",
  );
  const [students, setStudents] = useState<TrackingStudentRow[]>(() =>
    savedSheets[0]?.students?.length
      ? savedSheets[0].students.map((s) => ({ ...s }))
      : DEFAULT_TRACKING_STUDENTS.map((s) => ({ ...s })),
  );
  const [newStudentName, setNewStudentName] = useState<string>("");

  const stats = useMemo(() => {
    if (students.length === 0) {
      return { avgScore: 0, excellentCount: 0, needsSupportCount: 0, attendanceRate: 100 };
    }
    const avgScore =
      students.reduce((acc, s) => acc + s.score, 0) / students.length;
    const excellentCount = students.filter((s) => s.score >= 9).length;
    const needsSupportCount = students.filter(
      (s) =>
        s.participation === "needs_support" ||
        s.homework === "needs_support" ||
        s.skills === "needs_support",
    ).length;
    const presentCount = students.filter((s) => s.participation !== "absent").length;
    const attendanceRate = Math.round((presentCount / students.length) * 100);
    return { avgScore, excellentCount, needsSupportCount, attendanceRate };
  }, [students]);

  function setStudentMark(
    id: string,
    field: "participation" | "homework" | "skills",
    level: TrackingMarkLevel,
  ) {
    setStudents((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const next = { ...s, [field]: level };
        return { ...next, score: computeRowScore(next) };
      }),
    );
  }

  function setStudentNote(id: string, noteAr: string) {
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, noteAr } : s)));
  }

  function handleAddStudent() {
    const clean = newStudentName.trim();
    if (!clean) return;
    const nextNum = 1001 + students.length;
    setStudents((prev) => [
      ...prev,
      {
        id: `st-${Date.now()}`,
        studentCode: String(nextNum),
        studentNameAr: clean,
        participation: "excellent",
        homework: "excellent",
        skills: "excellent",
        score: 10,
        noteAr: "",
      },
    ]);
    setNewStudentName("");
  }

  function handleRemoveStudent(id: string) {
    setStudents((prev) => prev.filter((s) => s.id !== id));
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    onSaveSheet({
      id: editingId,
      titleAr: titleAr.trim() || "كشف المتابعة اليومية",
      subjectAr: subjectAr.trim() || "المادة",
      gradeSectionAr: gradeSectionAr.trim() || "الشعبة",
      weekLabelAr: weekLabelAr.trim() || "الأسبوع الحالي",
      students,
    });
  }

  function handleExport() {
    const sheet: TrackingSheetView = {
      id: editingId ?? "draft",
      titleAr,
      subjectAr,
      gradeSectionAr,
      weekLabelAr,
      students,
    };
    if (onExportPdf) {
      onExportPdf(sheet);
      return;
    }
    openPrintableHtmlWindow(
      buildTrackingSheetPrintableHtml(sheet, schoolNameAr, teacherNameAr, numeralMode),
    );
  }

  return (
    <section
      data-testid="tracking-sheet-tab"
      aria-label="كشف المتابعة الصفية"
      className="space-y-5"
    >
      {/* Header + summary KPIs */}
      <div className="rounded-2xl border border-[#C8A24B]/35 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
              <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
              كشف المتابعة الصفية السريع (M-03)
            </span>
            <h2 className="mt-2 text-lg font-black text-slate-950">
              رصد فوري للمشاركة والواجبات والمهارات بنقرة واحدة
            </h2>
          </div>

          <button
            type="button"
            data-testid="tracking-sheet-export-pdf-btn"
            disabled={isExportingPdf}
            onClick={handleExport}
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#FFFDF7] px-3.5 text-xs font-black text-[#6E5111] transition hover:bg-amber-50 disabled:opacity-60"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {isExportingPdf ? "جارٍ تصدير PDF..." : "تصدير كشف PDF عربي"}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
            <p className="text-[11px] font-bold text-emerald-900">إجمالي القائمة</p>
            <p className="mt-1 text-base font-black text-[#0D5C46]">
              {formatToolkitCount(students.length, "student", numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
            <p className="text-[11px] font-bold text-amber-900">متوسط الدرجة</p>
            <p className="mt-1 text-base font-black text-amber-950">
              {formatToolkitNumber(stats.avgScore.toFixed(1), numeralMode)} /{" "}
              {formatToolkitNumber(10, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-white p-3">
            <p className="text-[11px] font-bold text-slate-600">نسبة الحضور</p>
            <p className="mt-1 text-base font-black text-[#0D5C46]">
              {formatToolkitPercent(stats.attendanceRate, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3">
            <p className="text-[11px] font-bold text-rose-900">يحتاجون دعمًا إضافيًا</p>
            <p className="mt-1 text-base font-black text-rose-700">
              {formatToolkitCount(stats.needsSupportCount, "student", numeralMode)}
            </p>
          </div>
        </div>
      </div>

      {/* Metadata + Roster quick-mark form */}
      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">عنوان الكشف</span>
            <input
              type="text"
              value={titleAr}
              onChange={(e) => setTitleAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">المادة</span>
            <input
              type="text"
              value={subjectAr}
              onChange={(e) => setSubjectAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">الفصل والشعبة</span>
            <input
              type="text"
              value={gradeSectionAr}
              onChange={(e) => setGradeSectionAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">الأسبوع / الفترة</span>
            <input
              type="text"
              value={weekLabelAr}
              onChange={(e) => setWeekLabelAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>
        </div>

        {/* Add student bar */}
        <div className="flex flex-col gap-2 rounded-xl border border-dashed border-emerald-300 bg-emerald-50/40 p-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2">
            <Users className="h-4 w-4 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            <input
              type="text"
              value={newStudentName}
              onChange={(e) => setNewStudentName(e.target.value)}
              placeholder="أضف اسم طالب/ة جديد للكشف..."
              aria-label="اسم الطالب الجديد"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleAddStudent}
            className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#0D5C46] px-3.5 text-xs font-bold text-white hover:bg-[#0A4A38]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            إضافة للكشف
          </button>
        </div>

        {/* Mobile-safe roster cards */}
        <div className="space-y-2.5">
          {students.map((student, idx) => (
            <div
              key={student.id}
              className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#0D5C46] px-2 text-[11px] font-black text-white">
                    {formatToolkitNumber(idx + 1, numeralMode)}
                  </span>
                  <span className="text-sm font-black text-slate-950">{student.studentNameAr}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-black text-[#0D5C46]">
                    {formatToolkitNumber(student.score, numeralMode)} /{" "}
                    {formatToolkitNumber(10, numeralMode)}
                  </span>
                  <button
                    type="button"
                    aria-label={`حذف ${student.studentNameAr}`}
                    onClick={() => handleRemoveStudent(student.id)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:border-rose-300 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-3">
                {(
                  [
                    { key: "participation", label: "المشاركة" },
                    { key: "homework", label: "الواجبات" },
                    { key: "skills", label: "المهارات والسلوك" },
                  ] as const
                ).map((axis) => (
                  <div key={axis.key} className="space-y-1">
                    <span className="block text-[11px] font-bold text-slate-700">{axis.label}</span>
                    <div className="grid grid-cols-4 gap-1">
                      {MARK_LEVELS.map((lvl) => {
                        const isActive = student[axis.key] === lvl.id;
                        return (
                          <button
                            key={lvl.id}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => setStudentMark(student.id, axis.key, lvl.id)}
                            className={`min-h-8 rounded-lg border px-1 text-[11px] font-bold transition ${
                              isActive
                                ? lvl.activeClass
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            {lvl.labelAr}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-2.5">
                <input
                  type="text"
                  value={student.noteAr}
                  onChange={(e) => setStudentNote(student.id, e.target.value)}
                  placeholder="ملاحظة متابعة سريعة..."
                  aria-label={`ملاحظة للطالب ${student.studentNameAr}`}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4">
          {savedSheets.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setEditingId(undefined);
                setTitleAr("كشف متابعة أسبوعي جديد");
              }}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              إنشاء نسخة جديدة
            </button>
          )}
          <button
            type="submit"
            data-testid="tracking-sheet-save-btn"
            disabled={isSaving}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
          >
            <Save className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isSaving ? "جارٍ الحفظ..." : "حفظ كشف المتابعة سحابيًا"}
          </button>
        </div>
      </form>
    </section>
  );
}

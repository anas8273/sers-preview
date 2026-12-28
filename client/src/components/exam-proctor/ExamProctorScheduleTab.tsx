/**
 * SERS v8.2-S12 — EXAM-PROCTOR Tab 2: جدول الملاحظة (قفل المادة والأقارب 2026)
 *
 * Features:
 * - Manual proctor assignment with explicit 409 Subject Conflict, 409 Kinship 2026 Conflict,
 *   and 409 Double-Booked alert cards.
 * - 1-click conflict-free fair Auto-Assigner across all committees and periods.
 * - Proctor assignments schedule table with deletion support.
 */
import { useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type {
  ExamProctorCandidateInput,
  ExamProctorRole,
} from "@shared/exam-proctor-contracts";
import {
  EXAM_PROCTOR_ROLES,
  EXAM_PROCTOR_ROLE_LABELS_AR,
  formatExamCount,
  formatExamNumber,
  formatExamText,
  type ExtractedExamS12Error,
} from "./exam-proctor-formatters";
import type {
  ExamCommitteeView,
  ExamProctorAssignmentView,
} from "./exam-proctor-ui-types";

export interface AssignProctorPayload {
  committeeId: number;
  examDateIso: string;
  periodIndex: number;
  subjectNameAr: string;
  proctorKey: string;
  proctorNameAr: string;
  proctorSubjects: string[];
  role: ExamProctorRole;
}

export interface AutoAssignProctorsPayload {
  examDateIso: string;
  periodIndex: number;
  subjectNameAr: string;
  proctorsRequired: number;
  candidates: ExamProctorCandidateInput[];
}

export interface ExamProctorScheduleTabProps {
  sessionId: number | null;
  committees: readonly ExamCommitteeView[];
  assignments: readonly ExamProctorAssignmentView[];
  kinshipDeclarationsCount: number;
  conflictAlert: ExtractedExamS12Error | null;
  autoAssignSummary: {
    assignedCount: number;
    unfilledCount: number;
    maxLoadSpread: number;
  } | null;
  numeralMode: NumeralMode;
  isAssigning?: boolean;
  isAutoAssigning?: boolean;
  deletingAssignmentId?: number | null;
  onAssignProctor: (payload: AssignProctorPayload) => void;
  onAutoAssignProctors: (payload: AutoAssignProctorsPayload) => void;
  onDeleteAssignment?: (assignmentId: number) => void;
  onDismissAlert: () => void;
}

const DEFAULT_CANDIDATES: readonly ExamProctorCandidateInput[] = [
  { proctorKey: "t_math_1", proctorNameAr: "أ. خالد العتيبي", teachingSubjects: ["الرياضيات"] },
  { proctorKey: "t_phys_1", proctorNameAr: "أ. فهد الشمري", teachingSubjects: ["الفيزياء"] },
  { proctorKey: "t_arab_1", proctorNameAr: "أ. سعد القحطاني", teachingSubjects: ["اللغة العربية"] },
  { proctorKey: "t_eng_1", proctorNameAr: "أ. ناصر الحربي", teachingSubjects: ["اللغة الإنجليزية"] },
  { proctorKey: "t_hist_1", proctorNameAr: "أ. طارق الزهراني", teachingSubjects: ["الدراسات الاجتماعية"] },
];

export function ExamProctorScheduleTab({
  sessionId,
  committees,
  assignments,
  kinshipDeclarationsCount,
  conflictAlert,
  autoAssignSummary,
  numeralMode,
  isAssigning = false,
  isAutoAssigning = false,
  deletingAssignmentId = null,
  onAssignProctor,
  onAutoAssignProctors,
  onDeleteAssignment,
  onDismissAlert,
}: ExamProctorScheduleTabProps) {
  const [committeeId, setCommitteeId] = useState<number>(committees[0]?.id ?? 0);
  const [examDateIso, setExamDateIso] = useState("2026-12-28");
  const [periodIndex, setPeriodIndex] = useState(1);
  const [subjectNameAr, setSubjectNameAr] = useState("الرياضيات");
  const [proctorKey, setProctorKey] = useState("t_math_1");
  const [proctorNameAr, setProctorNameAr] = useState("أ. خالد العتيبي");
  const [proctorSubjectsText, setProctorSubjectsText] = useState("الرياضيات");
  const [role, setRole] = useState<ExamProctorRole>("proctor");
  const [proctorsRequired, setProctorsRequired] = useState(1);

  const effectiveCommitteeId =
    committees.some((c) => c.id === committeeId) ? committeeId : (committees[0]?.id ?? 0);

  return (
    <section
      data-testid="exam-proctor-schedule-tab"
      className="space-y-5"
      aria-label="جدول الملاحظة وقفل المادة والأقارب 2026"
    >
      {/* 2026 Rules Guarantee Strip */}
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 text-xs leading-6 text-emerald-950">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-black">
            <ShieldAlert className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            <span>
              حراسة ضوابط الملاحظة السعودية 2026 مفعّلة لحظيًا (HTTP 409):
            </span>
          </div>
          <span className="rounded-full bg-white px-2.5 py-0.5 font-bold text-[#0D5C46]">
            {formatExamCount(kinshipDeclarationsCount, "kinship", numeralMode)} مفعّل
          </span>
        </div>
        <p className="mt-1 text-emerald-900">
          يمنع النظام تلقائيًا: (١) ملاحظة معلم المادة لاختبار مادته، (٢) تكليف أي منسوب في لجنة تضم أحد أقاربه المسجلين بإقرارات 2026، (٣) ازدواجية تكليف الملاحظ في نفس التاريخ والفترة.
        </p>
      </div>

      {/* Explicit 409 Conflict Alert */}
      {conflictAlert && (
        <div
          role="alert"
          data-testid={`proctor-conflict-alert-${conflictAlert.kind}`}
          className="rounded-2xl border-2 border-rose-400 bg-rose-50 p-4 text-xs text-rose-950 shadow-xs"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
              <div>
                <p className="text-sm font-black text-rose-900">{conflictAlert.titleAr}</p>
                <p className="mt-1 leading-6">{formatExamText(conflictAlert.messageAr, numeralMode)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissAlert}
              className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}

      {autoAssignSummary && (
        <div
          role="status"
          data-testid="proctor-auto-assign-summary"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-950"
        >
          <CheckCircle2 className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
          <span>
            التوزيع الآلي العادل: تم تكليف {formatExamCount(autoAssignSummary.assignedCount, "proctor", numeralMode)} بصفر تعارض مادة وصفر تعارض قرابة 2026 (فارق العبء الأقصى:{" "}
            {formatExamNumber(autoAssignSummary.maxLoadSpread, numeralMode)}
            {autoAssignSummary.unfilledCount > 0
              ? ` · فترات تحتاج تغطية إضافية: ${formatExamNumber(autoAssignSummary.unfilledCount, numeralMode)}`
              : ""}
            ).
          </span>
        </div>
      )}

      {/* Manual Assign + 1-Click Auto Assign */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <form
          className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!sessionId || !effectiveCommitteeId) return;
            const subjects = proctorSubjectsText
              .split(/[،,]/)
              .map((s) => s.trim())
              .filter(Boolean);
            onAssignProctor({
              committeeId: effectiveCommitteeId,
              examDateIso,
              periodIndex,
              subjectNameAr: subjectNameAr.trim(),
              proctorKey: proctorKey.trim(),
              proctorNameAr: proctorNameAr.trim(),
              proctorSubjects: subjects,
              role,
            });
          }}
        >
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-base font-black text-slate-950">تكليف ملاحظ على لجنة (فحص 409 فوري)</h2>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-committee">
                اللجنة
              </label>
              <select
                id="proctor-committee"
                value={effectiveCommitteeId}
                onChange={(e) => setCommitteeId(Number(e.target.value))}
                className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-900"
              >
                {committees.length === 0 && <option value={0}>أضف لجنة أولًا</option>}
                {committees.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameAr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-date">
                تاريخ الاختبار
              </label>
              <input
                id="proctor-date"
                type="date"
                value={examDateIso}
                onChange={(e) => setExamDateIso(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-300 px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-period">
                الفترة
              </label>
              <select
                id="proctor-period"
                value={periodIndex}
                onChange={(e) => setPeriodIndex(Number(e.target.value))}
                className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold"
              >
                <option value={1}>الفترة الأولى</option>
                <option value={2}>الفترة الثانية</option>
                <option value={3}>الفترة الثالثة</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-exam-subject">
                مادة الاختبار
              </label>
              <input
                id="proctor-exam-subject"
                type="text"
                required
                value={subjectNameAr}
                onChange={(e) => setSubjectNameAr(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-300 px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-name">
                اسم الملاحظ
              </label>
              <input
                id="proctor-name"
                type="text"
                required
                value={proctorNameAr}
                onChange={(e) => setProctorNameAr(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-300 px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-key">
                المعرّف الوظيفي للملاحظ
              </label>
              <input
                id="proctor-key"
                type="text"
                required
                value={proctorKey}
                onChange={(e) => setProctorKey(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-300 px-2.5 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-subjects">
                المواد التي يدرّسها الملاحظ (مفصولة بفاصلة — لقفل تعارض المادة)
              </label>
              <input
                id="proctor-subjects"
                type="text"
                value={proctorSubjectsText}
                onChange={(e) => setProctorSubjectsText(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-300 px-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="proctor-role">
                الصفة
              </label>
              <select
                id="proctor-role"
                value={role}
                onChange={(e) => setRole(e.target.value as ExamProctorRole)}
                className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold"
              >
                {EXAM_PROCTOR_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {EXAM_PROCTOR_ROLE_LABELS_AR[r]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={!sessionId || !effectiveCommitteeId || isAssigning}
            data-testid="assign-proctor-btn"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
          >
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            {isAssigning ? "جارٍ الفحص والتكليف..." : "اعتماد تكليف الملاحظ"}
          </button>
        </form>

        {/* 1-Click Auto Assign Card */}
        <article className="min-w-0 flex flex-col justify-between rounded-2xl border border-[#C8A24B]/50 bg-gradient-to-b from-[#FFFDF7] to-white p-5 shadow-xs">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[#9A6E14]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">توزيع آلي عادل خالٍ من التعارض</h2>
            </div>
            <p className="mt-2 text-xs leading-6 text-slate-600">
              يوزّع طاقم الملاحظين ({formatExamNumber(DEFAULT_CANDIDATES.length, numeralMode)} معلمين) على جميع اللجان في التاريخ والفترة المحددين مع استبعاد معلمي المادة وأصحاب إقرارات القرابة 2026 تلقائيًا.
            </p>
            <div className="mt-3">
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="auto-proctors-count">
                عدد الملاحظين لكل لجنة
              </label>
              <select
                id="auto-proctors-count"
                value={proctorsRequired}
                onChange={(e) => setProctorsRequired(Number(e.target.value))}
                className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold"
              >
                <option value={1}>ملاحظ واحد لكل لجنة</option>
                <option value={2}>ملاحظان لكل لجنة</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={!sessionId || committees.length === 0 || isAutoAssigning}
            data-testid="auto-assign-proctors-btn"
            onClick={() =>
              onAutoAssignProctors({
                examDateIso,
                periodIndex,
                subjectNameAr: subjectNameAr.trim() || "الرياضيات",
                proctorsRequired,
                candidates: [...DEFAULT_CANDIDATES],
              })
            }
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#C8A24B] px-4 text-xs font-black text-[#082C21] shadow-xs transition hover:bg-[#D9B664] disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            {isAutoAssigning ? "جارٍ التوزيع الآلي..." : "توزيع الملاحظين آليًا بدون تعارض"}
          </button>
        </article>
      </div>

      {/* Proctor Schedule Table */}
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h2 className="text-base font-black text-slate-950">سجل تكليفات الملاحظة المعتمدة</h2>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
            {formatExamCount(assignments.length, "proctor", numeralMode)}
          </span>
        </div>

        {assignments.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            لا توجد تكليفات ملاحظة مسجلة لهذه الدورة بعد. استخدم النموذج أعلاه أو التوزيع الآلي العادل.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="px-3 py-2.5 font-black">التاريخ والفترة</th>
                  <th className="px-3 py-2.5 font-black">اللجنة</th>
                  <th className="px-3 py-2.5 font-black">المادة</th>
                  <th className="px-3 py-2.5 font-black">الملاحظ</th>
                  <th className="px-3 py-2.5 font-black">الصفة</th>
                  {onDeleteAssignment && <th className="px-3 py-2.5 font-black">إجراء</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignments.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-3 py-2.5 font-bold text-slate-900">
                      {formatExamText(row.examDateIso, numeralMode)} · الفترة{" "}
                      {formatExamNumber(row.periodIndex, numeralMode)}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-[#0D5C46]">
                      {row.committeeNameAr ?? `لجنة ${formatExamNumber(row.committeeId, numeralMode)}`}
                    </td>
                    <td className="px-3 py-2.5 text-slate-800">{row.subjectNameAr}</td>
                    <td className="px-3 py-2.5 font-bold text-slate-900">{row.proctorNameAr}</td>
                    <td className="px-3 py-2.5">
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                        {EXAM_PROCTOR_ROLE_LABELS_AR[row.role]}
                      </span>
                    </td>
                    {onDeleteAssignment && (
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          disabled={deletingAssignmentId === row.id}
                          onClick={() => onDeleteAssignment(row.id)}
                          aria-label={`إلغاء تكليف ${row.proctorNameAr}`}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          حذف
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </section>
  );
}

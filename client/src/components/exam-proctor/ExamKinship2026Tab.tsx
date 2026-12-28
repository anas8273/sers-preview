/**
 * SERS v8.2-S12 — EXAM-PROCTOR Tab 5: إقرارات صلة القرابة 2026
 *
 * Committee-only declaration registry powering the strict `409 PROCTOR_KINSHIP_CONFLICT_2026`
 * prohibition on proctor assignment and auto-assignment.
 */
import { useState } from "react";
import { Lock, Plus, ShieldAlert, Trash2 } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type { ExamKinshipRelation } from "@shared/exam-proctor-contracts";
import {
  EXAM_KINSHIP_RELATIONS,
  EXAM_KINSHIP_RELATION_LABELS_AR,
  formatExamCount,
  formatExamText,
} from "./exam-proctor-formatters";
import type { ExamKinshipDeclarationView } from "./exam-proctor-ui-types";

export interface SaveKinshipDeclarationPayload {
  proctorKey: string;
  proctorNameAr: string;
  studentCode: string;
  studentNameAr: string;
  relationCode: ExamKinshipRelation;
  notesAr?: string;
}

export interface ExamKinship2026TabProps {
  declarations: readonly ExamKinshipDeclarationView[];
  adminForbiddenMessage: string | null;
  numeralMode: NumeralMode;
  isSaving?: boolean;
  deletingId?: number | null;
  onSaveDeclaration: (payload: SaveKinshipDeclarationPayload) => void;
  onDeleteDeclaration: (declarationId: number) => void;
}

export function ExamKinship2026Tab({
  declarations,
  adminForbiddenMessage,
  numeralMode,
  isSaving = false,
  deletingId = null,
  onSaveDeclaration,
  onDeleteDeclaration,
}: ExamKinship2026TabProps) {
  const [proctorKey, setProctorKey] = useState("t_phys_1");
  const [proctorNameAr, setProctorNameAr] = useState("أ. فهد الشمري");
  const [studentCode, setStudentCode] = useState("STD-103");
  const [studentNameAr, setStudentNameAr] = useState("نواف سعد الشمري");
  const [relationCode, setRelationCode] = useState<ExamKinshipRelation>("sibling");
  const [notesAr, setNotesAr] = useState("");

  return (
    <section
      data-testid="exam-kinship-2026-tab"
      className="space-y-4"
      aria-label="إقرارات صلة القرابة وفق ضوابط الاختبارات 2026"
    >
      {/* Committee-only confidentiality notice */}
      <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 text-xs leading-6 text-amber-950">
        <div className="flex items-center gap-2 font-black">
          <Lock className="h-4 w-4 text-amber-800" aria-hidden="true" />
          <span>سجل سري خاص بلجنة الاختبارات وإدارة المدرسة (نموذج EXM-21 — ضوابط 2026)</span>
        </div>
        <p className="mt-1">
          يُفعّل كل إقرار نشط قفلًا فوريًا (`409 PROCTOR_KINSHIP_CONFLICT_2026`) يمنع تكليف المنسوب بالملاحظة أو الكنترول داخل أي لجنة يوجد بها الطالب القريب.
        </p>
      </div>

      {adminForbiddenMessage && (
        <div
          role="alert"
          data-testid="kinship-admin-forbidden-alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-950"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
          <div>
            <p className="font-black text-rose-900">صلاحية محصورة بلجنة الاختبارات (403)</p>
            <p className="mt-0.5">{formatExamText(adminForbiddenMessage, numeralMode)}</p>
          </div>
        </div>
      )}

      {/* Declaration Form */}
      <form
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
        onSubmit={(e) => {
          e.preventDefault();
          if (!proctorKey.trim() || !studentCode.trim()) return;
          onSaveDeclaration({
            proctorKey: proctorKey.trim(),
            proctorNameAr: proctorNameAr.trim() || proctorKey.trim(),
            studentCode: studentCode.trim(),
            studentNameAr: studentNameAr.trim() || studentCode.trim(),
            relationCode,
            notesAr: notesAr.trim() || undefined,
          });
          setNotesAr("");
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-black text-slate-950">تسجيل إقرار صلة قرابة 2026</h2>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
            {formatExamCount(declarations.length, "kinship", numeralMode)}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="kinship-proctor-key">
              المعرّف الوظيفي للملاحظ
            </label>
            <input
              id="kinship-proctor-key"
              type="text"
              required
              value={proctorKey}
              onChange={(e) => setProctorKey(e.target.value)}
              className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="kinship-proctor-name">
              اسم المنسوب / الملاحظ
            </label>
            <input
              id="kinship-proctor-name"
              type="text"
              required
              value={proctorNameAr}
              onChange={(e) => setProctorNameAr(e.target.value)}
              className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="kinship-student-code">
              رمز الطالب (المطابق لتوزيع المقاعد)
            </label>
            <input
              id="kinship-student-code"
              type="text"
              required
              value={studentCode}
              onChange={(e) => setStudentCode(e.target.value)}
              className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="kinship-student-name">
              اسم الطالب
            </label>
            <input
              id="kinship-student-name"
              type="text"
              required
              value={studentNameAr}
              onChange={(e) => setStudentNameAr(e.target.value)}
              className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="kinship-relation">
              صلة القرابة النظامية
            </label>
            <select
              id="kinship-relation"
              value={relationCode}
              onChange={(e) => setRelationCode(e.target.value as ExamKinshipRelation)}
              className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold"
            >
              {EXAM_KINSHIP_RELATIONS.map((rel) => (
                <option key={rel} value={rel}>
                  {EXAM_KINSHIP_RELATION_LABELS_AR[rel]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="kinship-notes">
              ملاحظة تنظيمية (اختياري)
            </label>
            <input
              id="kinship-notes"
              type="text"
              placeholder="مثال: مُقرّ قبل بدء الدورة"
              value={notesAr}
              onChange={(e) => setNotesAr(e.target.value)}
              className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isSaving}
          data-testid="save-kinship-declaration-btn"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {isSaving ? "جارٍ حفظ الإقرار..." : "تسجيل الإقرار وتفعيل القفل 2026"}
        </button>
      </form>

      {/* Declarations Table */}
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="text-sm font-black text-slate-950">الإقرارات المسجلة والمفعّلة</h3>
        {declarations.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            لا توجد إقرارات صلة قرابة مسجلة حاليًا.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="px-3 py-2 font-black">المنسوب / الملاحظ</th>
                  <th className="px-3 py-2 font-black">الطالب</th>
                  <th className="px-3 py-2 font-black">صلة القرابة</th>
                  <th className="px-3 py-2 font-black">الحالة</th>
                  <th className="px-3 py-2 font-black">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {declarations.map((row) => (
                  <tr key={row.id} data-testid={`kinship-row-${row.id}`}>
                    <td className="px-3 py-2.5 font-bold text-slate-900">
                      {row.proctorNameAr}
                      <span className="block font-mono text-[10px] font-normal text-slate-500">
                        {row.proctorKey}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900">
                      {row.studentNameAr}
                      <span className="block font-mono text-[10px] font-normal text-slate-500">
                        {row.studentCode}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-900">
                        {EXAM_KINSHIP_RELATION_LABELS_AR[row.relationCode]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                        {row.isActive ? "قفل 409 نشط" : "معطّل"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        disabled={deletingId === row.id}
                        onClick={() => onDeleteDeclaration(row.id)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        حذف
                      </button>
                    </td>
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

/**
 * SERS v8.2-S12 (`M-04`) — Smart Classroom Seating Interactive Studio View
 *
 * Features:
 * - Visual desk grid supporting `rows`, `clusters`, and `u_shape` layouts
 * - Interactive desk swap (click 2 desks to swap) & front-row operational priority badges
 * - Separation-pair manager (zero separated pairs seated adjacent)
 * - Real-time PDPL zero-medical-diagnosis guard (`findClassroomSeatingMedicalLeaks`)
 * - 1-click smart arrange, save/load/delete plans, and A4 PDF export
 */
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Download,
  Grid2X2,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CLASSROOM_SEATING_LAYOUT_MODES,
  findClassroomSeatingMedicalLeaks,
  type ClassroomDeskSeat,
  type ClassroomSeatingLayoutMode,
  type ClassroomSeatingMetrics,
  type SeatingStudentInput,
} from "@shared/exam-proctor-contracts";
import {
  CLASSROOM_SEATING_LAYOUT_LABELS_AR,
  formatExamCount,
  formatExamNumber,
  formatExamText,
} from "./exam-proctor-formatters";
import type { ClassroomSeatingPlanView } from "./exam-proctor-ui-types";

export interface SeatingDraftState {
  planId?: number;
  titleAr: string;
  classNameAr: string;
  academicYear: string;
  layoutMode: ClassroomSeatingLayoutMode;
  rowsCount: number;
  colsCount: number;
  students: SeatingStudentInput[];
  separationPairs: Array<[string, string]>;
  seats: ClassroomDeskSeat[];
  metrics: ClassroomSeatingMetrics | null;
  notesAr: string;
}

export interface ClassroomSeatingViewProps {
  draft: SeatingDraftState;
  savedPlans: readonly ClassroomSeatingPlanView[];
  numeralMode: NumeralMode;
  serverErrorMessage: string | null;
  isArranging?: boolean;
  isSaving?: boolean;
  isExportingPdf?: boolean;
  deletingPlanId?: number | null;
  onChangeDraft: (updater: (prev: SeatingDraftState) => SeatingDraftState) => void;
  onAutoArrange: () => void;
  onSavePlan: () => void;
  onLoadPlan: (plan: ClassroomSeatingPlanView) => void;
  onDeletePlan: (planId: number) => void;
  onExportPdf: (planId?: number) => void;
}

export const SAMPLE_CLASSROOM_STUDENTS: readonly SeatingStudentInput[] = [
  { studentKey: "s1", displayNameAr: "عبدالله العتيبي", frontRowPriority: true, operationalNoteAr: "الصف الأمامي" },
  { studentKey: "s2", displayNameAr: "سلمان القحطاني", frontRowPriority: true, operationalNoteAr: "قرب السبورة" },
  { studentKey: "s3", displayNameAr: "نواف الشمري", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s4", displayNameAr: "فيصل الدوسري", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s5", displayNameAr: "راشد الغامدي", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s6", displayNameAr: "عمر الحربي", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s7", displayNameAr: "بدر السبيعي", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s8", displayNameAr: "ياسر المطيري", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s9", displayNameAr: "معاذ الزهراني", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s10", displayNameAr: "أنس الشهري", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s11", displayNameAr: "زياد العنزي", frontRowPriority: false, operationalNoteAr: null },
  { studentKey: "s12", displayNameAr: "ريان البقمي", frontRowPriority: false, operationalNoteAr: null },
];

export function ClassroomSeatingView({
  draft,
  savedPlans,
  numeralMode,
  serverErrorMessage,
  isArranging = false,
  isSaving = false,
  isExportingPdf = false,
  deletingPlanId = null,
  onChangeDraft,
  onAutoArrange,
  onSavePlan,
  onLoadPlan,
  onDeletePlan,
  onExportPdf,
}: ClassroomSeatingViewProps) {
  const [newStudentName, setNewStudentName] = useState("");
  const [newStudentFront, setNewStudentFront] = useState(false);
  const [newStudentNote, setNewStudentNote] = useState("");
  const [pairA, setPairA] = useState(draft.students[0]?.studentKey ?? "");
  const [pairB, setPairB] = useState(draft.students[1]?.studentKey ?? "");
  const [selectedSwapSeatCode, setSelectedSwapSeatCode] = useState<string | null>(null);

  const clientMedicalLeaks = useMemo(() => {
    return findClassroomSeatingMedicalLeaks([
      { label: "عنوان الخطة", value: draft.titleAr },
      { label: "ملاحظات الخطة", value: draft.notesAr },
      { label: "ملاحظة الطالب الجديد", value: newStudentNote },
      ...draft.students.map((s) => ({
        label: `ملاحظة ${s.displayNameAr}`,
        value: s.operationalNoteAr ?? null,
      })),
    ]);
  }, [draft.titleAr, draft.notesAr, draft.students, newStudentNote]);

  const studentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of draft.students) map.set(s.studentKey, s.displayNameAr);
    return map;
  }, [draft.students]);

  const seatByCoord = useMemo(() => {
    const map = new Map<string, ClassroomDeskSeat>();
    for (const s of draft.seats) {
      map.set(`${s.row}:${s.col}`, s);
    }
    return map;
  }, [draft.seats]);

  const handleDeskClick = (seat: ClassroomDeskSeat) => {
    if (!selectedSwapSeatCode) {
      setSelectedSwapSeatCode(seat.seatCode);
      return;
    }
    if (selectedSwapSeatCode === seat.seatCode) {
      setSelectedSwapSeatCode(null);
      return;
    }
    onChangeDraft((prev) => {
      const idxA = prev.seats.findIndex((s) => s.seatCode === selectedSwapSeatCode);
      const idxB = prev.seats.findIndex((s) => s.seatCode === seat.seatCode);
      if (idxA < 0 || idxB < 0) return prev;
      const nextSeats = [...prev.seats];
      const a = nextSeats[idxA]!;
      const b = nextSeats[idxB]!;
      nextSeats[idxA] = {
        ...a,
        studentKey: b.studentKey,
        displayNameAr: b.displayNameAr,
        frontRowPriority: b.frontRowPriority,
      };
      nextSeats[idxB] = {
        ...b,
        studentKey: a.studentKey,
        displayNameAr: a.displayNameAr,
        frontRowPriority: a.frontRowPriority,
      };
      return { ...prev, seats: nextSeats };
    });
    setSelectedSwapSeatCode(null);
  };

  const handleAddStudent = () => {
    const name = newStudentName.trim();
    if (!name) return;
    const key = `s_${Date.now().toString(36)}_${draft.students.length + 1}`;
    onChangeDraft((prev) => ({
      ...prev,
      students: [
        ...prev.students,
        {
          studentKey: key,
          displayNameAr: name,
          frontRowPriority: newStudentFront,
          operationalNoteAr: newStudentNote.trim() || null,
        },
      ],
    }));
    setNewStudentName("");
    setNewStudentFront(false);
    setNewStudentNote("");
  };

  const handleAddSeparationPair = () => {
    const a = pairA || draft.students[0]?.studentKey || "";
    const b = pairB || draft.students[1]?.studentKey || "";
    if (!a || !b || a === b) return;
    onChangeDraft((prev) => {
      const exists = prev.separationPairs.some(
        ([x, y]) => (x === a && y === b) || (x === b && y === a),
      );
      if (exists) return prev;
      return { ...prev, separationPairs: [...prev.separationPairs, [a, b]] };
    });
  };

  const rowsArray = Array.from({ length: draft.rowsCount }, (_, idx) => idx + 1);
  const colsArray = Array.from({ length: draft.colsCount }, (_, idx) => idx + 1);

  return (
    <div data-testid="classroom-seating-view" className="space-y-5">
      {/* PDPL Privacy Notice + Medical Leak Block */}
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 text-xs leading-6 text-emerald-950">
        <div className="flex items-center gap-2 font-black">
          <ShieldCheck className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
          <span>حماية الخصوصية التشغيلية (PDPL — صفر تشخيصات طبية):</span>
        </div>
        <p className="mt-1">
          يعتمد مخطط المقاعد على إشارات تشغيلية فقط (مثل: «أولوية الصف الأمامي» أو «أزواج الفصل التنظيمي») ويحظر تلقائيًا كتابة أي تشخيص طبي أو اسم دواء.
        </p>
      </div>

      {(clientMedicalLeaks.length > 0 || serverErrorMessage) && (
        <div
          role="alert"
          data-testid="seating-pdpl-alert"
          className="flex items-start gap-2.5 rounded-2xl border-2 border-rose-400 bg-rose-50 p-4 text-xs text-rose-950"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
          <div>
            <p className="font-black text-rose-900">
              تم حظر مصطلح طبي غير مصرح به وفق نظام حماية البيانات الشخصية (PDPL)
            </p>
            <p className="mt-1 leading-6">
              {serverErrorMessage
                ? formatExamText(serverErrorMessage, numeralMode)
                : `يُرجى إزالة المصطلحات الطبية من: ${clientMedicalLeaks.map((l) => l.label).join("، ")} واستبدالها بوصف تشغيلي محايد.`}
            </p>
          </div>
        </div>
      )}

      {/* Plan Settings & Layout Mode Picker */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="seating-title">
              عنوان مخطط المقاعد
            </label>
            <input
              id="seating-title"
              type="text"
              value={draft.titleAr}
              onChange={(e) => onChangeDraft((p) => ({ ...p, titleAr: e.target.value }))}
              className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="seating-class">
              الصف والشعبة
            </label>
            <input
              id="seating-class"
              type="text"
              value={draft.classNameAr}
              onChange={(e) => onChangeDraft((p) => ({ ...p, classNameAr: e.target.value }))}
              className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="seating-rows">
                الصفوف
              </label>
              <input
                id="seating-rows"
                type="number"
                min={2}
                max={8}
                value={draft.rowsCount}
                onChange={(e) =>
                  onChangeDraft((p) => ({
                    ...p,
                    rowsCount: Math.max(2, Math.min(8, Number(e.target.value) || 4)),
                  }))
                }
                className="min-h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="seating-cols">
                الأعمدة
              </label>
              <input
                id="seating-cols"
                type="number"
                min={2}
                max={8}
                value={draft.colsCount}
                onChange={(e) =>
                  onChangeDraft((p) => ({
                    ...p,
                    colsCount: Math.max(2, Math.min(8, Number(e.target.value) || 6)),
                  }))
                }
                className="min-h-10 w-full rounded-xl border border-slate-300 px-2.5 text-sm"
              />
            </div>
          </div>
        </div>

        {/* 3 Layout Mode Buttons (rows / clusters / u_shape) */}
        <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap gap-2" role="group" aria-label="نمط ترتيب مقاعد الفصل">
            {CLASSROOM_SEATING_LAYOUT_MODES.map((mode) => {
              const active = draft.layoutMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  data-testid={`seating-layout-${mode}`}
                  aria-pressed={active}
                  onClick={() => onChangeDraft((p) => ({ ...p, layoutMode: mode }))}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-black transition ${
                    active
                      ? "border-[#0D5C46] bg-[#0D5C46] text-white shadow-xs"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]/50"
                  }`}
                >
                  <Grid2X2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {CLASSROOM_SEATING_LAYOUT_LABELS_AR[mode]}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isArranging || clientMedicalLeaks.length > 0}
              data-testid="smart-arrange-seating-btn"
              onClick={onAutoArrange}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] px-4 text-xs font-black text-white shadow-xs transition hover:opacity-95 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isArranging ? "جارٍ الترتيب الذكي..." : "ترتيب ذكي بنقرة واحدة"}
            </button>
            <button
              type="button"
              disabled={isSaving || clientMedicalLeaks.length > 0}
              data-testid="save-seating-plan-btn"
              onClick={onSavePlan}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#C8A24B] px-4 text-xs font-black text-[#082C21] shadow-xs transition hover:bg-[#D9B664] disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {isSaving ? "جارٍ الحفظ..." : "حفظ المخطط"}
            </button>
            <button
              type="button"
              disabled={isExportingPdf || draft.seats.length === 0 || clientMedicalLeaks.length > 0}
              data-testid="export-seating-pdf-btn"
              onClick={() => onExportPdf(draft.planId)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#0D5C46] bg-white px-3.5 text-xs font-black text-[#0D5C46] transition hover:bg-emerald-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {isExportingPdf ? "جارٍ التصدير..." : "تصدير PDF (A4)"}
            </button>
          </div>
        </div>
      </section>

      {/* Visual Interactive Classroom Desk Grid */}
      <section
        aria-label="الشبكة المرئية لمقاعد الفصل"
        className="rounded-3xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs"
      >
        {/* Teacher Board Banner */}
        <div className="mx-auto mb-5 max-w-md rounded-2xl border-2 border-[#0D5C46] bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] px-4 py-2.5 text-center text-xs font-black text-[#F3DFA2] shadow-xs">
          السبورة ومنصة المعلم — الصف الأمامي (الصف {formatExamNumber(1, numeralMode)})
        </div>

        {draft.metrics && (
          <div
            data-testid="seating-metrics-bar"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs font-bold text-emerald-950"
          >
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              الموزعون: {formatExamCount(draft.metrics.assignedCount, "student", numeralMode)} · أولوية الصف الأمامي:{" "}
              {formatExamNumber(draft.metrics.frontPriorityHonored, numeralMode)} /{" "}
              {formatExamNumber(draft.metrics.frontPriorityTotal, numeralMode)}
            </span>
            <span>
              تعارضات أزواج الفصل:{" "}
              <strong
                className={
                  draft.metrics.separationViolationsCount === 0
                    ? "text-[#0D5C46]"
                    : "text-rose-700"
                }
              >
                {formatExamNumber(draft.metrics.separationViolationsCount, numeralMode)}
              </strong>
            </span>
          </div>
        )}

        <p className="mb-3 flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
          <ArrowLeftRight className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
          {selectedSwapSeatCode
            ? `تم تحديد المقعد (${selectedSwapSeatCode}) — انقر على مقعد آخر لتبديل الطالبين فورًا.`
            : "انقر على أي مقعدين متتاليين لتبديل موقع الطالبين يدويًا بكل سلاسة."}
        </p>

        <div className="overflow-x-auto pb-1">
          <div
            data-testid="classroom-desk-grid"
            className="grid min-w-[320px] gap-2.5"
            style={{
              gridTemplateColumns: `repeat(${Math.max(2, draft.colsCount)}, minmax(0, 1fr))`,
            }}
          >
            {rowsArray.map((r) =>
              colsArray.map((c) => {
                const seat = seatByCoord.get(`${r}:${c}`);
                if (!seat) {
                  return (
                    <div
                      key={`empty-${r}-${c}`}
                      aria-hidden="true"
                      className="min-h-20 rounded-2xl border border-dashed border-slate-200/70 bg-slate-50/40"
                    />
                  );
                }
                const isSelected = selectedSwapSeatCode === seat.seatCode;
                const isOccupied = Boolean(seat.studentKey && seat.displayNameAr);
                return (
                  <button
                    key={seat.seatCode}
                    type="button"
                    data-testid={`desk-seat-${seat.seatCode}`}
                    onClick={() => handleDeskClick(seat)}
                    className={`flex min-h-20 min-w-0 flex-col justify-between rounded-2xl border p-2.5 text-right text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                      isSelected
                        ? "border-[#C8A24B] bg-amber-50 ring-2 ring-[#C8A24B]"
                        : isOccupied
                          ? seat.frontRowPriority
                            ? "border-[#0D5C46] bg-emerald-50/90 text-emerald-950 hover:bg-emerald-100/70"
                            : "border-slate-300 bg-white text-slate-900 hover:border-[#0D5C46]"
                          : "border-dashed border-slate-300 bg-slate-50 text-slate-400 hover:border-slate-400"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1 text-[10px] font-bold">
                      <span className="font-mono text-slate-500">{seat.seatCode}</span>
                      {seat.frontRowPriority && (
                        <span
                          title="أولوية الصف الأمامي"
                          className="inline-flex items-center gap-0.5 rounded bg-[#0D5C46] px-1.5 py-0.5 text-[9px] font-black text-[#F3DFA2]"
                        >
                          <Star className="h-2.5 w-2.5" aria-hidden="true" />
                          أمامي
                        </span>
                      )}
                      {seat.clusterIndex !== undefined && !seat.frontRowPriority && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-black text-amber-900">
                          م{formatExamNumber(seat.clusterIndex, numeralMode)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 truncate font-black">
                      {seat.displayNameAr ?? "مقعد شاغر"}
                    </p>
                  </button>
                );
              }),
            )}
          </div>
        </div>
      </section>

      {/* Bottom Management Row: Students & Front-Row Priority + Separation Pairs + Saved Plans */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Students & Front-Row Operational Priority */}
        <article className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-black text-slate-950">
              <Users className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              قائمة الطلاب وأولوية الصف الأمامي
            </h2>
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
              {formatExamCount(draft.students.length, "student", numeralMode)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              aria-label="اسم الطالب الجديد"
              placeholder="اسم الطالب..."
              value={newStudentName}
              onChange={(e) => setNewStudentName(e.target.value)}
              className="min-h-10 rounded-xl border border-slate-300 px-3 text-xs"
            />
            <input
              type="text"
              aria-label="ملاحظة تشغيلية غير طبية"
              placeholder="ملاحظة تشغيلية (مثال: قرب السبورة)"
              value={newStudentNote}
              onChange={(e) => setNewStudentNote(e.target.value)}
              className="min-h-10 rounded-xl border border-slate-300 px-3 text-xs"
            />
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={newStudentFront}
                  onChange={(e) => setNewStudentFront(e.target.checked)}
                />
                صف أمامي
              </label>
              <button
                type="button"
                onClick={handleAddStudent}
                className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-[#0D5C46] px-3 text-xs font-bold text-white hover:bg-[#0A4A38]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                إضافة
              </button>
            </div>
          </div>

          <div className="max-h-56 space-y-1.5 overflow-y-auto pl-1">
            {draft.students.map((st) => (
              <div
                key={st.studentKey}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-bold text-slate-900">{st.displayNameAr}</span>
                  {st.operationalNoteAr && (
                    <span className="mr-2 text-[10px] text-slate-500">({st.operationalNoteAr})</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeDraft((prev) => ({
                        ...prev,
                        students: prev.students.map((item) =>
                          item.studentKey === st.studentKey
                            ? { ...item, frontRowPriority: !item.frontRowPriority }
                            : item,
                        ),
                      }))
                    }
                    className={`rounded-lg border px-2 py-1 text-[10px] font-bold ${
                      st.frontRowPriority
                        ? "border-[#0D5C46] bg-[#0D5C46] text-[#F3DFA2]"
                        : "border-slate-300 bg-white text-slate-600"
                    }`}
                  >
                    {st.frontRowPriority ? "★ صف أمامي" : "أولوية أمامي"}
                  </button>
                  <button
                    type="button"
                    aria-label={`حذف ${st.displayNameAr}`}
                    onClick={() =>
                      onChangeDraft((prev) => ({
                        ...prev,
                        students: prev.students.filter((i) => i.studentKey !== st.studentKey),
                        separationPairs: prev.separationPairs.filter(
                          ([a, b]) => a !== st.studentKey && b !== st.studentKey,
                        ),
                      }))
                    }
                    className="rounded-lg border border-rose-200 p-1 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </article>

        {/* Separation Pairs & Saved Plans */}
        <div className="space-y-4">
          <article className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-black text-slate-950">
                <UserMinus className="h-4 w-4 text-rose-700" aria-hidden="true" />
                أزواج الفصل التشغيلي (منع التجاور)
              </h2>
              <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-900">
                {formatExamCount(draft.separationPairs.length, "pair", numeralMode)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                aria-label="الطالب الأول في زوج الفصل"
                value={pairA}
                onChange={(e) => setPairA(e.target.value)}
                className="min-h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold"
              >
                {draft.students.map((s) => (
                  <option key={s.studentKey} value={s.studentKey}>
                    {s.displayNameAr}
                  </option>
                ))}
              </select>
              <select
                aria-label="الطالب الثاني في زوج الفصل"
                value={pairB}
                onChange={(e) => setPairB(e.target.value)}
                className="min-h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold"
              >
                {draft.students.map((s) => (
                  <option key={s.studentKey} value={s.studentKey}>
                    {s.displayNameAr}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="add-separation-pair-btn"
                onClick={handleAddSeparationPair}
                className="min-h-10 rounded-xl bg-rose-700 px-3 text-xs font-black text-white hover:bg-rose-800"
              >
                + إضافة زوج فصل
              </button>
            </div>

            {draft.separationPairs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {draft.separationPairs.map(([a, b]) => (
                  <span
                    key={`${a}-${b}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-[11px] font-bold text-rose-900"
                  >
                    {studentNameMap.get(a) ?? a} ≠ {studentNameMap.get(b) ?? b}
                    <button
                      type="button"
                      aria-label="إزالة زوج الفصل"
                      onClick={() =>
                        onChangeDraft((prev) => ({
                          ...prev,
                          separationPairs: prev.separationPairs.filter(
                            ([x, y]) => !(x === a && y === b),
                          ),
                        }))
                      }
                      className="text-rose-700 hover:text-rose-950"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </article>

          {/* Saved Plans */}
          <article className="min-w-0 space-y-2.5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-black text-slate-950">
              المخططات المحفوظة ({formatExamNumber(savedPlans.length, numeralMode)})
            </h2>
            {savedPlans.length === 0 ? (
              <p className="text-xs text-slate-500">لم تُحفظ مخططات مقاعد بعد.</p>
            ) : (
              <div className="space-y-2">
                {savedPlans.map((plan) => (
                  <div
                    key={plan.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onLoadPlan(plan)}
                      className="min-w-0 flex-1 text-right font-bold text-slate-900 hover:text-[#0D5C46]"
                    >
                      <span className="block truncate">{plan.titleAr}</span>
                      <span className="text-[10px] text-slate-500">
                        {plan.classNameAr} · {CLASSROOM_SEATING_LAYOUT_LABELS_AR[plan.layoutMode]}
                      </span>
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onExportPdf(plan.id)}
                        className="rounded-lg border border-emerald-200 bg-white px-2 py-1 text-[10px] font-bold text-[#0D5C46] hover:bg-emerald-50"
                      >
                        PDF
                      </button>
                      <button
                        type="button"
                        disabled={deletingPlanId === plan.id}
                        onClick={() => onDeletePlan(plan.id)}
                        className="rounded-lg border border-rose-200 bg-white px-2 py-1 text-[10px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        حذف
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </article>
        </div>
      </div>
    </div>
  );
}

/**
 * SERS v8.2-S12 — EXAM-PROCTOR Tab 1: اللجان وتوزيع المقاعد المتداخل
 *
 * Allows exam committee admins to:
 * - Create exam sessions & exam committees/rooms
 * - Populate/edit multi-grade student roster (with 1-click sample multi-grade data)
 * - Run 1-click deterministic interleaved multi-grade seat allocation
 * - Inspect per-committee seat grids & adjacent same-grade verification (0 adjacent same grade)
 */
import { useMemo, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Grid3X3,
  Layers,
  Plus,
  Sparkles,
  Users,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type { ExamStudentSeatInput } from "@shared/exam-proctor-contracts";
import {
  EXAM_SESSION_STATUS_LABELS_AR,
  formatExamCount,
  formatExamNumber,
  formatExamText,
  formatFloorLabelAr,
} from "./exam-proctor-formatters";
import type {
  ExamCommitteeView,
  ExamSeatAssignmentView,
  ExamSessionView,
} from "./exam-proctor-ui-types";

export interface CreateExamSessionPayload {
  titleAr: string;
  academicYear: string;
  termLabelAr: string;
  startDateIso?: string;
  endDateIso?: string;
}

export interface SaveExamCommitteePayload {
  committeeNumber: number;
  nameAr: string;
  roomLabelAr?: string;
  floorNumber: number;
  maxSeats: number;
  columnsCount: number;
}

export interface ExamCommitteesSeatsTabProps {
  sessions: readonly ExamSessionView[];
  activeSession: ExamSessionView | null;
  committees: readonly ExamCommitteeView[];
  seats: readonly ExamSeatAssignmentView[];
  adjacentSameGradeCount: number | null;
  numeralMode: NumeralMode;
  isCreatingSession?: boolean;
  isSavingCommittee?: boolean;
  isAllocatingSeats?: boolean;
  onSelectSession: (sessionId: number) => void;
  onCreateSession: (payload: CreateExamSessionPayload) => void;
  onSaveCommittee: (payload: SaveExamCommitteePayload) => void;
  onRunInterleavedAllocation: (students: ExamStudentSeatInput[]) => void;
}

const SAMPLE_MULTI_GRADE_STUDENTS: readonly ExamStudentSeatInput[] = [
  { studentCode: "STD-101", studentNameAr: "عبدالله محمد العتيبي", gradeCode: "G1", gradeLabelAr: "أول ثانوي", sectionLabelAr: "أ" },
  { studentCode: "STD-102", studentNameAr: "سلمان فهد القحطاني", gradeCode: "G1", gradeLabelAr: "أول ثانوي", sectionLabelAr: "أ" },
  { studentCode: "STD-103", studentNameAr: "نواف سعد الشمري", gradeCode: "G1", gradeLabelAr: "أول ثانوي", sectionLabelAr: "ب" },
  { studentCode: "STD-104", studentNameAr: "فيصل خالد الدوسري", gradeCode: "G1", gradeLabelAr: "أول ثانوي", sectionLabelAr: "ب" },
  { studentCode: "STD-201", studentNameAr: "راشد عبدالعزيز الغامدي", gradeCode: "G2", gradeLabelAr: "ثاني ثانوي", sectionLabelAr: "أ" },
  { studentCode: "STD-202", studentNameAr: "عمر ناصر الحربي", gradeCode: "G2", gradeLabelAr: "ثاني ثانوي", sectionLabelAr: "أ" },
  { studentCode: "STD-203", studentNameAr: "بدر إبراهيم السبيعي", gradeCode: "G2", gradeLabelAr: "ثاني ثانوي", sectionLabelAr: "ب" },
  { studentCode: "STD-204", studentNameAr: "ياسر سلطان المطيري", gradeCode: "G2", gradeLabelAr: "ثاني ثانوي", sectionLabelAr: "ب" },
  { studentCode: "STD-301", studentNameAr: "معاذ طارق الزهراني", gradeCode: "G3", gradeLabelAr: "ثالث ثانوي", sectionLabelAr: "أ" },
  { studentCode: "STD-302", studentNameAr: "أنس ماجد الشهري", gradeCode: "G3", gradeLabelAr: "ثالث ثانوي", sectionLabelAr: "أ" },
  { studentCode: "STD-303", studentNameAr: "زياد علي العنزي", gradeCode: "G3", gradeLabelAr: "ثالث ثانوي", sectionLabelAr: "ب" },
  { studentCode: "STD-304", studentNameAr: "ريان حسن البقمي", gradeCode: "G3", gradeLabelAr: "ثالث ثانوي", sectionLabelAr: "ب" },
];

const GRADE_PILL_STYLES: readonly string[] = [
  "border-emerald-300 bg-emerald-50 text-emerald-950",
  "border-amber-300 bg-amber-50 text-amber-950",
  "border-sky-300 bg-sky-50 text-sky-950",
  "border-violet-300 bg-violet-50 text-violet-950",
];

function getGradePillClass(gradeCode: string, gradeOrder: readonly string[]): string {
  const idx = gradeOrder.indexOf(gradeCode);
  return GRADE_PILL_STYLES[(idx >= 0 ? idx : 0) % GRADE_PILL_STYLES.length]!;
}

export function ExamCommitteesSeatsTab({
  sessions,
  activeSession,
  committees,
  seats,
  adjacentSameGradeCount,
  numeralMode,
  isCreatingSession = false,
  isSavingCommittee = false,
  isAllocatingSeats = false,
  onSelectSession,
  onCreateSession,
  onSaveCommittee,
  onRunInterleavedAllocation,
}: ExamCommitteesSeatsTabProps) {
  const [sessionTitle, setSessionTitle] = useState("اختبارات نهاية الفصل الدراسي الثاني — 1448هـ");
  const [academicYear, setAcademicYear] = useState("1448هـ");
  const [termLabel, setTermLabel] = useState("الفصل الدراسي الثاني");
  const [startDateIso, setStartDateIso] = useState("2026-12-28");
  const [endDateIso, setEndDateIso] = useState("2027-01-07");

  const [committeeNumber, setCommitteeNumber] = useState(committees.length + 1);
  const [committeeName, setCommitteeName] = useState("");
  const [roomLabel, setRoomLabel] = useState("قاعة ١٠١");
  const [floorNumber, setFloorNumber] = useState(1);
  const [maxSeats, setMaxSeats] = useState(18);
  const [columnsCount, setColumnsCount] = useState(3);

  const [rosterDraft, setRosterDraft] = useState<ExamStudentSeatInput[]>([
    ...SAMPLE_MULTI_GRADE_STUDENTS,
  ]);
  const [newStudentCode, setNewStudentCode] = useState("");
  const [newStudentName, setNewStudentName] = useState("");
  const [newGradeCode, setNewGradeCode] = useState("G1");
  const [newGradeLabel, setNewGradeLabel] = useState("أول ثانوي");
  const [selectedCommitteeFilter, setSelectedCommitteeFilter] = useState<number | "all">("all");

  const distinctGrades = useMemo(() => {
    const set = new Set<string>();
    for (const s of seats) set.add(s.gradeCode);
    for (const r of rosterDraft) set.add(r.gradeCode);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "en"));
  }, [seats, rosterDraft]);

  const seatsByCommittee = useMemo(() => {
    const map = new Map<number, ExamSeatAssignmentView[]>();
    for (const seat of seats) {
      const list = map.get(seat.committeeId) ?? [];
      list.push(seat);
      map.set(seat.committeeId, list);
    }
    for (const list of Array.from(map.values())) {
      list.sort((a, b) => a.rowIndex - b.rowIndex || a.columnIndex - b.columnIndex);
    }
    return map;
  }, [seats]);

  const visibleCommittees = useMemo(() => {
    if (selectedCommitteeFilter === "all") return committees;
    return committees.filter((c) => c.id === selectedCommitteeFilter);
  }, [committees, selectedCommitteeFilter]);

  const handleAddStudentToDraft = () => {
    const code = newStudentCode.trim();
    const name = newStudentName.trim();
    if (!code || !name) return;
    setRosterDraft((prev) => [
      ...prev.filter((item) => item.studentCode !== code),
      {
        studentCode: code,
        studentNameAr: name,
        gradeCode: newGradeCode.trim() || "G1",
        gradeLabelAr: newGradeLabel.trim() || "أول ثانوي",
        sectionLabelAr: "أ",
      },
    ]);
    setNewStudentCode("");
    setNewStudentName("");
  };

  return (
    <section
      data-testid="exam-committees-seats-tab"
      className="space-y-5"
      aria-label="إدارة اللجان وتوزيع المقاعد المتداخل"
    >
      {/* Row 1: Session Selector / Creator + Committee Creator */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Exam Session Card */}
        <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">
                دورة الاختبارات النشطة
              </h2>
            </div>
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
              {formatExamCount(sessions.length, "session", numeralMode)}
            </span>
          </div>

          {sessions.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {sessions.map((session) => {
                const isSelected = activeSession?.id === session.id;
                return (
                  <button
                    key={session.id}
                    type="button"
                    data-testid={`select-exam-session-${session.id}`}
                    onClick={() => onSelectSession(session.id)}
                    className={`min-h-10 rounded-xl border px-3 py-1.5 text-right text-xs font-bold transition ${
                      isSelected
                        ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-800 hover:border-[#0D5C46]/50"
                    }`}
                  >
                    <span className="block">{formatExamText(session.titleAr, numeralMode)}</span>
                    <span
                      className={`mt-0.5 block text-[10px] ${
                        isSelected ? "text-[#F3DFA2]" : "text-slate-500"
                      }`}
                    >
                      {EXAM_SESSION_STATUS_LABELS_AR[session.status]} ·{" "}
                      {formatExamCount(session.committeesCount, "committee", numeralMode)} ·{" "}
                      {formatExamCount(session.seatsCount, "seat", numeralMode)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <form
            className="mt-4 space-y-3 border-t border-slate-100 pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!sessionTitle.trim()) return;
              onCreateSession({
                titleAr: sessionTitle.trim(),
                academicYear: academicYear.trim() || "1448هـ",
                termLabelAr: termLabel.trim() || "الفصل الدراسي الثاني",
                startDateIso: startDateIso || undefined,
                endDateIso: endDateIso || undefined,
              });
            }}
          >
            <p className="text-xs font-extrabold text-slate-700">إنشاء دورة اختبارات جديدة</p>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="exam-session-title">
                مسمى دورة الاختبارات
              </label>
              <input
                id="exam-session-title"
                type="text"
                required
                value={sessionTitle}
                onChange={(e) => setSessionTitle(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="exam-session-year">
                  العام الدراسي
                </label>
                <input
                  id="exam-session-year"
                  type="text"
                  value={academicYear}
                  onChange={(e) => setAcademicYear(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="exam-session-term">
                  الفصل الدراسي
                </label>
                <input
                  id="exam-session-term"
                  type="text"
                  value={termLabel}
                  onChange={(e) => setTermLabel(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="exam-session-start">
                  تاريخ البداية
                </label>
                <input
                  id="exam-session-start"
                  type="date"
                  value={startDateIso}
                  onChange={(e) => setStartDateIso(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="exam-session-end">
                  تاريخ النهاية
                </label>
                <input
                  id="exam-session-end"
                  type="date"
                  value={endDateIso}
                  onChange={(e) => setEndDateIso(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={isCreatingSession}
              data-testid="create-exam-session-btn"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {isCreatingSession ? "جارٍ إنشاء الدورة..." : "إنشاء دورة اختبارات جديدة"}
            </button>
          </form>
        </article>

        {/* Exam Committee / Room Creator */}
        <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">
                تجهيز اللجان وقاعات الاختبار
              </h2>
            </div>
            <span className="rounded-full border border-[#C8A24B]/50 bg-[#FFFDF7] px-2.5 py-0.5 text-[11px] font-bold text-[#7A5710]">
              {formatExamCount(committees.length, "committee", numeralMode)}
            </span>
          </div>

          <form
            className="mt-3 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!activeSession) return;
              const num = Math.max(1, Number(committeeNumber) || 1);
              onSaveCommittee({
                committeeNumber: num,
                nameAr: committeeName.trim() || `اللجنة رقم ${num}`,
                roomLabelAr: roomLabel.trim() || undefined,
                floorNumber: Math.max(0, Number(floorNumber) || 0),
                maxSeats: Math.max(4, Math.min(60, Number(maxSeats) || 18)),
                columnsCount: Math.max(2, Math.min(6, Number(columnsCount) || 3)),
              });
              setCommitteeNumber(num + 1);
              setCommitteeName("");
            }}
          >
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="committee-number">
                  رقم اللجنة
                </label>
                <input
                  id="committee-number"
                  type="number"
                  min={1}
                  max={99}
                  value={committeeNumber}
                  onChange={(e) => setCommitteeNumber(Number(e.target.value))}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="committee-name">
                  اسم اللجنة
                </label>
                <input
                  id="committee-name"
                  type="text"
                  placeholder="مثال: اللجنة الأولى — الجناح الشرقي"
                  value={committeeName}
                  onChange={(e) => setCommitteeName(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="committee-room">
                  القاعة / الغرفة
                </label>
                <input
                  id="committee-room"
                  type="text"
                  value={roomLabel}
                  onChange={(e) => setRoomLabel(e.target.value)}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="committee-floor">
                  الدور
                </label>
                <select
                  id="committee-floor"
                  value={floorNumber}
                  onChange={(e) => setFloorNumber(Number(e.target.value))}
                  className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                >
                  <option value={0}>الدور الأرضي</option>
                  <option value={1}>الدور الأول</option>
                  <option value={2}>الدور الثاني</option>
                  <option value={3}>الدور الثالث</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="committee-max-seats">
                  السعة القصوى للمقاعد
                </label>
                <input
                  id="committee-max-seats"
                  type="number"
                  min={4}
                  max={60}
                  value={maxSeats}
                  onChange={(e) => setMaxSeats(Number(e.target.value))}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700" htmlFor="committee-cols">
                  عدد الأعمدة في القاعة
                </label>
                <input
                  id="committee-cols"
                  type="number"
                  min={2}
                  max={6}
                  value={columnsCount}
                  onChange={(e) => setColumnsCount(Number(e.target.value))}
                  className="min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={!activeSession || isSavingCommittee}
              data-testid="save-exam-committee-btn"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#C8A24B] bg-[#C8A24B] px-4 text-xs font-black text-[#082C21] shadow-xs transition hover:bg-[#D9B664] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {isSavingCommittee ? "جارٍ حفظ اللجنة..." : "إضافة لجنة اختبار"}
            </button>
          </form>

          {committees.length > 0 && (
            <div className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-2">
              {committees.map((c) => {
                const count = seatsByCommittee.get(c.id)?.length ?? c.assignedCount ?? 0;
                return (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 font-black text-slate-900">
                      <span>{formatExamText(c.nameAr, numeralMode)}</span>
                      <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] text-[#0D5C46] tabular-nums">
                        {formatExamNumber(count, numeralMode)} / {formatExamNumber(c.maxSeats, numeralMode)}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">
                      {c.roomLabelAr ? `${formatExamText(c.roomLabelAr, numeralMode)} · ` : ""}
                      {formatFloorLabelAr(c.floorNumber, numeralMode)} ·{" "}
                      {formatExamCount(c.columnsCount, "column", numeralMode)}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </article>
      </div>

      {/* Row 2: 1-Click Interleaved Multi-Grade Seat Allocator */}
      <article className="rounded-2xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Grid3X3 className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">
                محرك توزيع المقاعد المتداخل بين الصفوف (بنقرة واحدة)
              </h2>
            </div>
            <p className="mt-1 text-xs leading-6 text-slate-600">
              يُرتّب الطلاب بنمط رقعة الشطرنج بين الصفوف الدراسية لمنع تجاور طالبين من نفس الصف أفقيًا، مع ترقيم جلوس سعودي مستقل لكل صف (١٠٠١..، ٢٠٠١..، ٣٠٠١..).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            <button
              type="button"
              onClick={() => setRosterDraft([...SAMPLE_MULTI_GRADE_STUDENTS])}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              تحميل عينة ٣ صفوف ({formatExamNumber(SAMPLE_MULTI_GRADE_STUDENTS.length, numeralMode)})
            </button>
            <button
              type="button"
              disabled={!activeSession || committees.length === 0 || rosterDraft.length === 0 || isAllocatingSeats}
              data-testid="run-interleaved-allocation-btn"
              onClick={() => onRunInterleavedAllocation(rosterDraft)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] px-4 text-xs font-black text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isAllocatingSeats
                ? "جارٍ التوزيع المتداخل..."
                : `توزيع ${formatExamCount(rosterDraft.length, "student", numeralMode)} متداخلًا الآن`}
            </button>
          </div>
        </div>

        {/* Quick add student row */}
        <div className="mt-4 grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-5">
          <input
            type="text"
            aria-label="رمز الطالب"
            placeholder="رمز الطالب (مثال: STD-401)"
            value={newStudentCode}
            onChange={(e) => setNewStudentCode(e.target.value)}
            className="min-h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          />
          <input
            type="text"
            aria-label="اسم الطالب"
            placeholder="اسم الطالب الثلاثي"
            value={newStudentName}
            onChange={(e) => setNewStudentName(e.target.value)}
            className="min-h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-xs sm:col-span-2"
          />
          <select
            aria-label="الصف الدراسي"
            value={`${newGradeCode}|${newGradeLabel}`}
            onChange={(e) => {
              const [gc, gl] = e.target.value.split("|");
              setNewGradeCode(gc || "G1");
              setNewGradeLabel(gl || "أول ثانوي");
            }}
            className="min-h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            <option value="G1|أول ثانوي">أول ثانوي (G1)</option>
            <option value="G2|ثاني ثانوي">ثاني ثانوي (G2)</option>
            <option value="G3|ثالث ثانوي">ثالث ثانوي (G3)</option>
          </select>
          <button
            type="button"
            onClick={handleAddStudentToDraft}
            className="min-h-10 rounded-lg bg-[#0D5C46] px-3 text-xs font-bold text-white hover:bg-[#0A4A38]"
          >
            + إضافة للقائمة
          </button>
        </div>

        {/* Verification banner */}
        {seats.length > 0 && (
          <div
            data-testid="interleaved-allocation-summary"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-950"
          >
            <div className="flex items-center gap-2 font-black">
              <CheckCircle2 className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              <span>
                تم توزيع {formatExamCount(seats.length, "student", numeralMode)} على{" "}
                {formatExamCount(committees.length, "committee", numeralMode)} — تجاور نفس الصف:{" "}
                <strong className="text-[#0D5C46]">
                  {formatExamNumber(adjacentSameGradeCount ?? 0, numeralMode)}
                </strong>
              </span>
            </div>
            {committees.length > 1 && (
              <select
                aria-label="تصفية حسب اللجنة"
                value={selectedCommitteeFilter === "all" ? "all" : String(selectedCommitteeFilter)}
                onChange={(e) =>
                  setSelectedCommitteeFilter(
                    e.target.value === "all" ? "all" : Number(e.target.value),
                  )
                }
                className="min-h-9 rounded-lg border border-emerald-300 bg-white px-2.5 text-xs font-bold text-slate-800"
              >
                <option value="all">جميع اللجان</option>
                {committees.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameAr}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Per-Committee Visual Interleaved Seat Grid */}
        {visibleCommittees.length > 0 && seats.length > 0 && (
          <div className="mt-4 space-y-4">
            {visibleCommittees.map((committee) => {
              const committeeSeats = seatsByCommittee.get(committee.id) ?? [];
              if (committeeSeats.length === 0) return null;
              return (
                <div
                  key={committee.id}
                  data-testid={`committee-seat-grid-${committee.committeeNumber}`}
                  className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-slate-950">
                      {formatExamText(committee.nameAr, numeralMode)} —{" "}
                      {committee.roomLabelAr
                        ? formatExamText(committee.roomLabelAr, numeralMode)
                        : formatFloorLabelAr(committee.floorNumber, numeralMode)}
                    </h3>
                    <span className="text-[11px] font-bold text-slate-600">
                      {formatExamCount(committeeSeats.length, "seat", numeralMode)} موزّع
                    </span>
                  </div>
                  <div
                    className="grid gap-2"
                    style={{
                      gridTemplateColumns: `repeat(${Math.max(2, Math.min(4, committee.columnsCount))}, minmax(0, 1fr))`,
                    }}
                  >
                    {committeeSeats.map((seat) => (
                      <div
                        key={`${seat.committeeId}-${seat.studentCode}`}
                        className={`min-w-0 rounded-xl border p-2.5 text-xs shadow-2xs ${getGradePillClass(
                          seat.gradeCode,
                          distinctGrades,
                        )}`}
                      >
                        <div className="flex items-center justify-between gap-1 font-black">
                          <span className="tabular-nums">
                            جلوس {formatExamNumber(seat.seatNumber, numeralMode)}
                          </span>
                          <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-bold">
                            {seat.gradeLabelAr}
                          </span>
                        </div>
                        <p className="mt-1 truncate font-bold">{seat.studentNameAr}</p>
                        <p className="mt-0.5 text-[10px] opacity-80">
                          صف {formatExamNumber(seat.rowIndex, numeralMode)} · عمود{" "}
                          {formatExamNumber(seat.columnIndex, numeralMode)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </article>
    </section>
  );
}

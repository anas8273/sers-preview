/**
 * Tab 1 — السلوك والمواظبة (100+100) والإنذار المبكر وخريطة الظواهر المجهولة (KS-13)
 * Wired to `trpc.specialistDeep.behCase.*` via SpecialistsDeepPage.
 */
import { useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Lock,
  Plus,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  BEH_ABSENCE_CLASSIFICATIONS,
  BEH_CASE_KINDS,
  BEH_PHENOMENA_CATEGORIES,
  BEH_TRACKS,
  BEH_WEEKDAY_LABELS_AR,
  type BehAbsenceClassification,
  type BehCaseKind,
  type BehPhenomenonCategory,
  type BehTrack,
} from "@shared/specialist-deepening-contracts";
import {
  BEH_ABSENCE_CLASSIFICATION_LABELS_AR,
  BEH_CASE_STATUS_LABELS_AR,
  BEH_PHENOMENA_CATEGORY_LABELS_AR,
  BEH_VIOLATION_DEGREES_5,
  EARLY_WARNING_TONES,
  formatS13Count,
  formatS13Number,
  formatS13Text,
  type ExtractedSpecialistS13Error,
} from "./specialists-v2-formatters";
import type {
  BehCaseRecordView,
  EarlyWarningStudentSummaryView,
  PhenomenaMapView,
} from "./specialists-v2-ui-types";

export interface CreateBehCasePayload {
  studentAliasId: string;
  gradeCode: string;
  gradeLabelAr: string;
  academicTerm: string;
  track: BehTrack;
  caseKind: BehCaseKind;
  violationDegree?: number;
  phenomenonCategory: BehPhenomenonCategory;
  absenceClassification?: BehAbsenceClassification;
  incidentDateIso: string;
  weekdayIndex: number;
  periodSlot: number;
  deductedPoints: number;
  summaryAr: string;
}

export interface RecordCompensationPayload {
  caseId: number;
  points: number;
  programTitleAr: string;
  noteAr?: string;
}

export interface ClassifyAbsencePayload {
  caseId: number;
  classification: "excused" | "unexcused";
  noteAr?: string;
}

export interface BehCaseEarlyWarningTabProps {
  cases: readonly BehCaseRecordView[];
  earlyWarnings: readonly EarlyWarningStudentSummaryView[];
  phenomenaMap: PhenomenaMapView | null;
  errorAlert: ExtractedSpecialistS13Error | null;
  numeralMode: NumeralMode;
  isCreating?: boolean;
  isCompensating?: boolean;
  isClassifying?: boolean;
  onCreateCase: (payload: CreateBehCasePayload) => void | Promise<void>;
  onRecordCompensation: (payload: RecordCompensationPayload) => void | Promise<void>;
  onClassifyAbsence: (payload: ClassifyAbsencePayload) => void | Promise<void>;
  onDismissAlert: () => void;
}

const CASE_KIND_LABELS_AR: Readonly<Record<BehCaseKind, string>> = {
  behavior_violation: "مخالفة سلوكية (درجة 1–5)",
  absence_unclassified: "غياب بانتظار التصنيف (مجمّد تأديبيًا)",
  absence_classified: "غياب مصنّف",
  positive_note: "تعزيز سلوكي إيجابي",
};

export function BehCaseEarlyWarningTab({
  cases,
  earlyWarnings,
  phenomenaMap,
  errorAlert,
  numeralMode,
  isCreating = false,
  isCompensating = false,
  isClassifying = false,
  onCreateCase,
  onRecordCompensation,
  onClassifyAbsence,
  onDismissAlert,
}: BehCaseEarlyWarningTabProps) {
  const [studentAliasId, setStudentAliasId] = useState("STD-BEH-101");
  const [gradeCode, setGradeCode] = useState("G10");
  const [gradeLabelAr, setGradeLabelAr] = useState("الأول الثانوي");
  const [academicTerm, setAcademicTerm] = useState("1448-T2");
  const [track, setTrack] = useState<BehTrack>("behavior");
  const [caseKind, setCaseKind] = useState<BehCaseKind>("behavior_violation");
  const [violationDegree, setViolationDegree] = useState<number>(2);
  const [phenomenonCategory, setPhenomenonCategory] =
    useState<BehPhenomenonCategory>("classroom_disruption");
  const [absenceClassification, setAbsenceClassification] =
    useState<BehAbsenceClassification>("unclassified");
  const [incidentDateIso, setIncidentDateIso] = useState("2026-12-28");
  const [weekdayIndex, setWeekdayIndex] = useState<number>(1);
  const [periodSlot, setPeriodSlot] = useState<number>(3);
  const [deductedPoints, setDeductedPoints] = useState<number>(2);
  const [summaryAr, setSummaryAr] = useState("");

  // Compensation state
  const [compCaseId, setCompCaseId] = useState<number>(cases[0]?.id ?? 0);
  const [compPoints, setCompPoints] = useState<number>(1);
  const [compProgram, setCompProgram] = useState("برنامج الالتزام الصفي والتوجيه الإيجابي");

  const activeCompCaseId = compCaseId || cases[0]?.id || 0;

  return (
    <div className="space-y-6" data-testid="beh-case-early-warning-tab">
      {/* Live 409 Guard Alert Banner (Compensation Cap & Unclassified Absence Block) */}
      {errorAlert && (
        <div
          role="alert"
          data-testid="beh-case-409-alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-rose-950 sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-black">{formatS13Text(errorAlert.titleAr, numeralMode)}</p>
              <p className="mt-1 text-xs leading-6 [overflow-wrap:anywhere]">
                {formatS13Text(errorAlert.messageAr, numeralMode)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissAlert}
            aria-label="إغلاق تنبيه الحراسة السلوكية"
            className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Forms Grid: Create Behavior/Absence Case + Record Compensation */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Form 1: Record Behavior / Absence Case */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-black text-slate-950">
                رصد حالة سلوكية أو غياب (لائحة 1447هـ — 100+100)
              </h2>
              <p className="text-xs text-slate-600">
                يُمنع أي خصم أو إجراء تأديبي على الغياب غير المصنّف (حراسة 409).
              </p>
            </div>
            <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-black text-[#0D5C46]">
              BEH-CASE
            </span>
          </div>

          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void onCreateCase({
                studentAliasId: studentAliasId.trim() || "STD-BEH-101",
                gradeCode: gradeCode.trim() || "G10",
                gradeLabelAr: gradeLabelAr.trim() || "الأول الثانوي",
                academicTerm: academicTerm.trim() || "1448-T2",
                track,
                caseKind,
                violationDegree:
                  caseKind === "behavior_violation" ? violationDegree : undefined,
                phenomenonCategory,
                absenceClassification:
                  track === "attendance" ? absenceClassification : undefined,
                incidentDateIso,
                weekdayIndex,
                periodSlot,
                deductedPoints: Math.max(0, Number(deductedPoints) || 0),
                summaryAr:
                  summaryAr.trim() ||
                  "متابعة سلوكية ومواظبة موثّقة وفق ضوابط 1447هـ.",
              });
            }}
          >
            <label className="text-xs font-bold text-slate-700">
              رمز الطالب المشفّر (PDPL)
              <input
                type="text"
                required
                value={studentAliasId}
                onChange={(e) => setStudentAliasId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>

            <label className="text-xs font-bold text-slate-700">
              الصف الدراسي
              <input
                type="text"
                required
                value={gradeLabelAr}
                onChange={(e) => setGradeLabelAr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>

            <label className="text-xs font-bold text-slate-700">
              رمز الصف
              <input
                type="text"
                value={gradeCode}
                onChange={(e) => setGradeCode(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>

            <label className="text-xs font-bold text-slate-700">
              الفصل الدراسي
              <input
                type="text"
                value={academicTerm}
                onChange={(e) => setAcademicTerm(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>

            <label className="text-xs font-bold text-slate-700">
              المسار (100 سلوك / 100 مواظبة)
              <select
                value={track}
                onChange={(e) => {
                  const next = e.target.value as BehTrack;
                  setTrack(next);
                  if (next === "attendance") {
                    setCaseKind("absence_unclassified");
                    setPhenomenonCategory("unexcused_absence");
                    setDeductedPoints(0);
                  } else {
                    setCaseKind("behavior_violation");
                    setDeductedPoints(2);
                  }
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                {BEH_TRACKS.map((t) => (
                  <option key={t} value={t}>
                    {t === "behavior" ? "مسار السلوك (100 درجة)" : "مسار المواظبة (100 درجة)"}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-bold text-slate-700">
              نوع الواقعة
              <select
                value={caseKind}
                onChange={(e) => setCaseKind(e.target.value as BehCaseKind)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                {BEH_CASE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {CASE_KIND_LABELS_AR[k]}
                  </option>
                ))}
              </select>
            </label>

            {caseKind === "behavior_violation" ? (
              <label className="text-xs font-bold text-slate-700">
                درجة المخالفة (1–5)
                <select
                  value={violationDegree}
                  onChange={(e) => {
                    const deg = Number(e.target.value);
                    setViolationDegree(deg);
                    const meta = BEH_VIOLATION_DEGREES_5.find((d) => d.degree === deg);
                    if (meta) setDeductedPoints(meta.defaultDeductionPoints);
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                >
                  {BEH_VIOLATION_DEGREES_5.map((d) => (
                    <option key={d.degree} value={d.degree}>
                      {d.labelAr} (خصم افتراضي: {formatS13Number(d.defaultDeductionPoints, numeralMode)})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="text-xs font-bold text-slate-700">
                تصنيف الغياب
                <select
                  value={absenceClassification}
                  onChange={(e) =>
                    setAbsenceClassification(e.target.value as BehAbsenceClassification)
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                >
                  {BEH_ABSENCE_CLASSIFICATIONS.map((c) => (
                    <option key={c} value={c}>
                      {BEH_ABSENCE_CLASSIFICATION_LABELS_AR[c]}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="text-xs font-bold text-slate-700">
              الظاهرة السلوكية (لخريطة KS-13)
              <select
                value={phenomenonCategory}
                onChange={(e) => setPhenomenonCategory(e.target.value as BehPhenomenonCategory)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                {BEH_PHENOMENA_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {BEH_PHENOMENA_CATEGORY_LABELS_AR[cat]}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-bold text-slate-700">
              الدرجات المخصومة
              <input
                type="number"
                min={0}
                max={100}
                value={deductedPoints}
                onChange={(e) => setDeductedPoints(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-bold text-slate-700">
                اليوم
                <select
                  value={weekdayIndex}
                  onChange={(e) => setWeekdayIndex(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900"
                >
                  {BEH_WEEKDAY_LABELS_AR.map((day, idx) => (
                    <option key={day} value={idx}>
                      {day}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-bold text-slate-700">
                الحصة
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={periodSlot}
                  onChange={(e) => setPeriodSlot(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-900"
                />
              </label>
            </div>

            <label className="text-xs font-bold text-slate-700 sm:col-span-2">
              التاريخ
              <input
                type="date"
                value={incidentDateIso}
                onChange={(e) => setIncidentDateIso(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
              />
            </label>

            <label className="text-xs font-bold text-slate-700 sm:col-span-2">
              وصف مختصر وإجراء التوجيه
              <textarea
                rows={2}
                value={summaryAr}
                onChange={(e) => setSummaryAr(e.target.value)}
                placeholder="مثال: جلسة توجيه فردي مع الطالب وإشعار ولي الأمر..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </label>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={isCreating}
                data-testid="create-beh-case-btn"
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
              >
                <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {isCreating ? "جارٍ الحفظ والتحقق النظامي..." : "تسجيل الحالة في سجل 100+100"}
              </button>
            </div>
          </form>
        </section>

        {/* Form 2: Behavioral Compensation (with 409 cap guard) */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-black text-slate-950">
                تعويض درجات السلوك (حراسة سقف الخصم 409)
              </h2>
              <p className="text-xs text-slate-600">
                يُسمح بالتعويض فقط بحد أقصى يساوي الدرجات المخصومة فعليًا لكل حالة.
              </p>
            </div>
            <Sparkles className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
          </div>

          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!activeCompCaseId) return;
              void onRecordCompensation({
                caseId: activeCompCaseId,
                points: Math.max(1, Number(compPoints) || 1),
                programTitleAr: compProgram.trim() || "برنامج تعديل السلوك الإيجابي",
              });
            }}
          >
            <label className="block text-xs font-bold text-slate-700">
              اختر الحالة المراد تعويضها
              <select
                value={activeCompCaseId}
                onChange={(e) => setCompCaseId(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                {cases.length === 0 && <option value={0}>لا توجد حالات سلوكية مسجلة بعد</option>}
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{formatS13Number(c.id, numeralMode)} · {c.studentAliasId} — خصم{" "}
                    {formatS13Number(c.deductedPoints, numeralMode)} / تعويض{" "}
                    {formatS13Number(c.compensatedPoints, numeralMode)}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-bold text-slate-700">
                نقاط التعويض المقترحة
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={compPoints}
                  onChange={(e) => setCompPoints(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
                />
              </label>

              <label className="text-xs font-bold text-slate-700">
                برنامج التعويض السلوكي
                <input
                  type="text"
                  required
                  value={compProgram}
                  onChange={(e) => setCompProgram(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={isCompensating || !activeCompCaseId}
              data-testid="record-beh-compensation-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#0D5C46] bg-emerald-50 px-4 py-2.5 text-xs font-black text-[#0D5C46] transition hover:bg-emerald-100 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {isCompensating ? "جارٍ احتساب التعويض..." : "اعتماد نقاط التعويض السلوكي"}
            </button>
          </form>

          {/* Early Warning KS-13 Student Cards */}
          <div className="border-t border-slate-200 pt-4 space-y-2.5" data-testid="early-warning-ks13-list">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-950">
                تنبيهات الإنذار المبكر التربوي (KS-13)
              </h3>
              <span className="text-[11px] font-bold text-slate-600">
                {formatS13Count(earlyWarnings.length, "student", numeralMode)}
              </span>
            </div>

            {earlyWarnings.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-3 text-center text-xs text-slate-600">
                لا توجد تنبيهات إنذار مبكر حاليًا؛ جميع السجلات ضمن النطاق المستقر.
              </p>
            ) : (
              <div className="space-y-2">
                {earlyWarnings.slice(0, 5).map((ew) => (
                  <article
                    key={ew.studentAliasId}
                    className={`rounded-xl border p-3 text-xs ${EARLY_WARNING_TONES[ew.riskLevel]}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-black">
                        {ew.studentAliasId} · {ew.gradeLabelAr}
                      </span>
                      <span className="rounded-full bg-white/80 px-2.5 py-0.5 font-black tabular-nums">
                        {ew.riskLabelAr} ({formatS13Number(ew.riskScore100, numeralMode)}/
                        {formatS13Number(100, numeralMode)})
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] font-bold">
                      السلوك: {formatS13Number(ew.score.behaviorNet, numeralMode)}/
                      {formatS13Number(100, numeralMode)} · المواظبة:{" "}
                      {formatS13Number(ew.score.attendanceNet, numeralMode)}/
                      {formatS13Number(100, numeralMode)} · الإجمالي:{" "}
                      {formatS13Number(ew.score.total200, numeralMode)}/
                      {formatS13Number(200, numeralMode)}
                    </p>
                    {ew.triggersAr.length > 0 && (
                      <p className="mt-1 text-[11px] leading-5">
                        {formatS13Text(ew.triggersAr.join(" · "), numeralMode)}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Ledger Table with 1-Click Absence Classification */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">
            دفتر السلوك والمواظبة (100+100)
          </h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(cases.length, "caseRecord", numeralMode)}
          </span>
        </div>

        {cases.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-600">
            لم تُسجّل حالات سلوكية أو مواظبة بعد لهذه المدرسة.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="p-2.5 font-black">رمز الطالب</th>
                  <th className="p-2.5 font-black">المسار / الظاهرة</th>
                  <th className="p-2.5 font-black">الخصم / التعويض</th>
                  <th className="p-2.5 font-black">الحالة</th>
                  <th className="p-2.5 font-black">إجراء سريع</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cases.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="p-2.5 font-mono font-bold text-slate-900">
                      {row.studentAliasId}
                      <div className="font-sans text-[11px] font-normal text-slate-500">
                        {row.gradeLabelAr} · {formatS13Number(row.incidentDateIso, numeralMode)}
                      </div>
                    </td>
                    <td className="p-2.5">
                      <span className="font-bold text-slate-900">
                        {BEH_PHENOMENA_CATEGORY_LABELS_AR[row.phenomenonCategory]}
                      </span>
                      <div className="text-[11px] text-slate-500">
                        {row.track === "behavior" ? "سلوك" : "مواظبة"}
                        {row.violationDegree
                          ? ` · الدرجة ${formatS13Number(row.violationDegree, numeralMode)}`
                          : ""}
                      </div>
                    </td>
                    <td className="p-2.5 tabular-nums">
                      <span className="font-black text-rose-700">
                        -{formatS13Number(row.deductedPoints, numeralMode)}
                      </span>{" "}
                      /{" "}
                      <span className="font-black text-emerald-700">
                        +{formatS13Number(row.compensatedPoints, numeralMode)}
                      </span>
                    </td>
                    <td className="p-2.5">
                      <span className="inline-flex rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-bold text-slate-800">
                        {BEH_CASE_STATUS_LABELS_AR[row.status]}
                      </span>
                    </td>
                    <td className="p-2.5">
                      {row.absenceClassification === "unclassified" ? (
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={isClassifying}
                            data-testid={`classify-excused-${row.id}`}
                            onClick={() =>
                              void onClassifyAbsence({
                                caseId: row.id,
                                classification: "excused",
                              })
                            }
                            className="min-h-9 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-black text-emerald-900 hover:bg-emerald-100"
                          >
                            تصنيف: بعذر
                          </button>
                          <button
                            type="button"
                            disabled={isClassifying}
                            data-testid={`classify-unexcused-${row.id}`}
                            onClick={() =>
                              void onClassifyAbsence({
                                caseId: row.id,
                                classification: "unexcused",
                              })
                            }
                            className="min-h-9 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-black text-amber-950 hover:bg-amber-100"
                          >
                            تصنيف: بدون عذر
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">مُصنّفة ومكتملة</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Anonymized Behavioral Phenomena Map (PDPL-strict KS-13) */}
      <section
        data-testid="anonymized-phenomena-map"
        className="space-y-4 rounded-2xl border border-[#0D5C46]/25 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h3 className="text-base font-black text-slate-950">
                خريطة الظواهر السلوكية المجهولة (KS-13 — متوافقة مع PDPL)
              </h3>
              <p className="text-xs text-slate-600">
                تجميع إحصائي مجهول الهوية بالكامل دون أي أسماء أو رموز طلابية لدعم القرار الوقائي لمدير المدرسة.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-black text-[#0D5C46]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            مجهولة الهوية 100% (PDPL)
          </span>
        </div>

        {!phenomenaMap || phenomenaMap.totalCases === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-600">
            ستظهر البؤر الزمنية والصفية تلقائيًا عند تسجيل حالات في دفتر السلوك والمواظبة.
          </p>
        ) : (
          <div className="space-y-4">
            {/* Risk Tier Counters */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-center">
                <p className="text-[11px] font-bold text-rose-800">إنذار حرج</p>
                <p className="text-lg font-black text-rose-950 tabular-nums">
                  {formatS13Number(phenomenaMap.earlyWarningCounts.critical, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-center">
                <p className="text-[11px] font-bold text-amber-800">إنذار متوسط</p>
                <p className="text-lg font-black text-amber-950 tabular-nums">
                  {formatS13Number(phenomenaMap.earlyWarningCounts.elevated, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-center">
                <p className="text-[11px] font-bold text-sky-800">متابعة وقائية</p>
                <p className="text-lg font-black text-sky-950 tabular-nums">
                  {formatS13Number(phenomenaMap.earlyWarningCounts.watch, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center">
                <p className="text-[11px] font-bold text-emerald-800">مستقر</p>
                <p className="text-lg font-black text-emerald-950 tabular-nums">
                  {formatS13Number(phenomenaMap.earlyWarningCounts.normal, numeralMode)}
                </p>
              </div>
            </div>

            {/* Category Distribution & Hotspots */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4">
                <h4 className="text-xs font-black text-slate-900">توزيع الظواهر حسب الفئة</h4>
                {phenomenaMap.byCategory.map((cat) => (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800">{cat.categoryAr}</span>
                      <span className="font-black text-[#0D5C46] tabular-nums">
                        {formatS13Number(cat.totalCases, numeralMode)} ({formatS13Number(cat.sharePercent, numeralMode)}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-[#0D5C46]"
                        style={{ width: `${Math.min(100, cat.sharePercent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4">
                <h4 className="text-xs font-black text-slate-900">أبرز البؤر الصفية (Hotspots)</h4>
                <div className="flex flex-wrap gap-2">
                  {phenomenaMap.hotspots.map((h) => (
                    <span
                      key={`${h.gradeCode}-${h.category}`}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold ${
                        h.intensity === "high"
                          ? "border-rose-300 bg-rose-50 text-rose-900"
                          : h.intensity === "medium"
                            ? "border-amber-300 bg-amber-50 text-amber-950"
                            : "border-emerald-200 bg-emerald-50 text-emerald-900"
                      }`}
                    >
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      {h.gradeLabelAr}: {h.categoryAr} ({formatS13Number(h.casesCount, numeralMode)})
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

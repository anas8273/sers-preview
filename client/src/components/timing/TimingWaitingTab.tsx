/**
 * Tab 2 — الانتظار العادل (25 حصة) والاستئذان
 * - Morning absence entry & safe Huduri/Noor/Faris CSV import -> Global 25-period solver
 * - 3-Tier Escalation badges (`tier1_free_teacher`, `tier2_activity_admin_backup`, `tier3_class_merge_vp`)
 * - 9:00 AM Early-Exit Auto-Cascade button & form (`recordEarlyExitPermission`)
 * - Atomic Two-VP Concurrency Race Lock (409 `WAITING_SLOT_ALREADY_ASSIGNED`) alert banner
 * - 0 SAR WhatsApp waiting slip copy + `wa.me` deep link + Faris leave reminder & waiting reason (`KS-10`)
 */
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  FileSpreadsheet,
  MessageCircle,
  ShieldAlert,
  UserMinus,
  Zap,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  WAITING_ESCALATION_TIER_LABELS_AR,
  WAITING_REASON_CODES,
  WAITING_REASON_LABELS_AR,
  type WaitingReasonCode,
} from "@shared/sch-timing-contracts";
import {
  TIMING_ESCALATION_TIER_STYLE,
  formatTimingCount,
  formatTimingNumber,
  formatTimingText,
} from "./timing-formatters";
import type { TimingAbsenceView, TimingWaitingAssignmentView } from "./timing-ui-types";

export interface TimingWaitingTabProps {
  dateIso: string;
  assignments: TimingWaitingAssignmentView[];
  absences: TimingAbsenceView[];
  numeralMode: NumeralMode;
  conflictMessage?: string | null;
  isSolving?: boolean;
  isImportingCsv?: boolean;
  isRecordingEarlyExit?: boolean;
  onChangeDateIso: (next: string) => void;
  onReportAbsenceAndSolve: (input: {
    dateIso: string;
    teacherName: string;
    waitingReasonCode: WaitingReasonCode;
    reasonNoteAr?: string;
    includeFarisLeaveReminder: boolean;
  }) => void | Promise<void>;
  onImportHuduriCsv: (input: { dateIso: string; csvText: string }) => void | Promise<void>;
  onTriggerEarlyExitCascade: (input: {
    dateIso: string;
    teacherName: string;
    effectiveFromTime: string;
    reasonAr: string;
  }) => void | Promise<void>;
  onDismissConflict?: () => void;
}

export function TimingWaitingTab({
  dateIso,
  assignments,
  absences,
  numeralMode,
  conflictMessage,
  isSolving = false,
  isImportingCsv = false,
  isRecordingEarlyExit = false,
  onChangeDateIso,
  onReportAbsenceAndSolve,
  onImportHuduriCsv,
  onTriggerEarlyExitCascade,
  onDismissConflict,
}: TimingWaitingTabProps) {
  const [absentTeacher, setAbsentTeacher] = useState("أ. سعد القحطاني");
  const [waitingReasonCode, setWaitingReasonCode] = useState<WaitingReasonCode>("sick_leave");
  const [reasonNoteAr, setReasonNoteAr] = useState("");
  const [includeFarisReminder, setIncludeFarisReminder] = useState(true);

  const [huduriCsvText, setHuduriCsvText] = useState(
    "اسم المعلم,نوع الحدث,السبب,وقت الخروج\nأ. فهد العتيبي,غياب كامل,إجازة مرضية,\nأ. خالد الشمري,استئذان مبكر,ظرف أسري طارئ,09:00",
  );

  const [earlyExitTeacher, setEarlyExitTeacher] = useState("أ. عبدالله الغامدي");
  const [earlyExitTime, setEarlyExitTime] = useState("09:00");
  const [earlyExitReason, setEarlyExitReason] = useState("استئذان خروج مبكر طارئ (09:00 ص)");
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const tier1Count = assignments.filter((a) => a.escalationTier === "tier1_free_teacher").length;
  const tier2Count = assignments.filter((a) => a.escalationTier === "tier2_activity_admin_backup").length;
  const tier3Count = assignments.filter((a) => a.escalationTier === "tier3_class_merge_vp").length;

  const handleCopySlip = async (item: TimingWaitingAssignmentView) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(item.whatsappSlipText);
      }
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 2000);
    } catch {
      // Safe fallback in restricted clipboard environments
    }
  };

  return (
    <div className="space-y-6" data-testid="timing-waiting-tab">
      {/* 409 Two-VP Concurrency Race Lock Banner (`LOG-15`) */}
      {conflictMessage && (
        <div
          role="alert"
          data-testid="waiting-409-conflict-alert"
          className="flex flex-col gap-2 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
            <div>
              <p className="font-black">حماية السباق الذرّي بين الوكيلين (LOG-15 — 409 CONFLICT)</p>
              <p className="mt-0.5 leading-5">{conflictMessage}</p>
            </div>
          </div>
          {onDismissConflict && (
            <button
              type="button"
              onClick={onDismissConflict}
              className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-rose-300 bg-white px-3 text-xs font-bold text-rose-900"
            >
              فهمت
            </button>
          )}
        </div>
      )}

      {/* Top Date & 3-Tier Summary Bar */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-black text-slate-950">
              محرك الانتظار العادل الشامل (حتى ٢٥+ حصة في تمريرة واحدة)
            </h2>
            <p className="text-xs text-slate-600">
              معادلة العدالة الحتمية + تصعيد تلقائي 3 مستويات + بطاقة واتساب مجانية (0 ر.س) مع سبب الانتظار وتذكير نظام فارس (KS-10).
            </p>
          </div>
          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
            <Clock className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            التاريخ:
            <input
              type="date"
              value={dateIso}
              onChange={(e) => onChangeDateIso(e.target.value)}
              className="bg-transparent text-xs font-black text-slate-950 focus:outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" data-testid="waiting-tier-summary">
          <div className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-3">
            <p className="text-[11px] font-bold text-slate-600">إجمالي حصص الانتظار</p>
            <p className="mt-1 text-lg font-black text-slate-950">
              {formatTimingCount(assignments.length, "waiting", numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
            <p className="text-[11px] font-bold text-emerald-900">المستوى ١ (معلم شاغر)</p>
            <p className="mt-1 text-lg font-black text-[#0D5C46] tabular-nums">
              {formatTimingNumber(tier1Count, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
            <p className="text-[11px] font-bold text-amber-950">المستوى ٢ (نشاط/مصادر)</p>
            <p className="mt-1 text-lg font-black text-amber-900 tabular-nums">
              {formatTimingNumber(tier2Count, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
            <p className="text-[11px] font-bold text-rose-900">المستوى ٣ (دمج/وكيل)</p>
            <p className="mt-1 text-lg font-black text-rose-800 tabular-nums">
              {formatTimingNumber(tier3Count, numeralMode)}
            </p>
          </div>
        </div>
      </section>

      {/* Action Forms Grid: Morning Absence + 9:00 AM Early Exit Auto-Cascade */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Form A: Morning Absence -> Global Solver */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <UserMinus className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h3 className="text-sm font-black text-slate-950">
              رصد غياب صباحي وحل الانتظار الشامل
            </h3>
          </div>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!absentTeacher.trim()) return;
              void onReportAbsenceAndSolve({
                dateIso,
                teacherName: absentTeacher.trim(),
                waitingReasonCode,
                reasonNoteAr: reasonNoteAr.trim() || undefined,
                includeFarisLeaveReminder: includeFarisReminder,
              });
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold text-slate-700">
                اسم المعلم الغائب
                <input
                  type="text"
                  value={absentTeacher}
                  onChange={(e) => setAbsentTeacher(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                سبب الانتظار (KS-10)
                <select
                  aria-label="سبب الانتظار"
                  value={waitingReasonCode}
                  onChange={(e) => setWaitingReasonCode(e.target.value as WaitingReasonCode)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                >
                  {WAITING_REASON_CODES.map((code) => (
                    <option key={code} value={code}>
                      {WAITING_REASON_LABELS_AR[code]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block text-xs font-bold text-slate-700">
              توضيح إضافي (اختياري)
              <input
                type="text"
                value={reasonNoteAr}
                onChange={(e) => setReasonNoteAr(e.target.value)}
                placeholder="مثال: تكليف دورة تدريبية بالإدارة..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-xs font-bold text-emerald-950">
              <input
                type="checkbox"
                checked={includeFarisReminder}
                onChange={(e) => setIncludeFarisReminder(e.target.checked)}
                className="h-4 w-4 accent-[#0D5C46]"
              />
              تضمين تذكير توثيق الإجازة في نظام فارس داخل بطاقة الانتظار (KS-10)
            </label>

            <button
              type="submit"
              disabled={isSolving}
              data-testid="solve-waiting-submit"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSolving ? "جارٍ التوزيع العادل..." : "رصد الغياب وتوزيع الانتظار العادل"}
            </button>
          </form>
        </section>

        {/* Form B: 9:00 AM Early-Exit Permission Auto-Cascade */}
        <section
          data-testid="early-exit-cascade-card"
          className="rounded-2xl border border-[#C8A24B]/50 bg-gradient-to-b from-amber-50/40 to-white p-5 shadow-xs space-y-3"
        >
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-[#8A6110]" aria-hidden="true" />
            <h3 className="text-sm font-black text-slate-950">
              استئذان الخروج المبكر (٩:٠٠ ص) وإعادة التوزيع التلقائي
            </h3>
          </div>
          <p className="text-xs leading-5 text-slate-600">
            يُحوّل فورًا حصص الانتظار التي كان المعلم المستأذن مكلّفًا بها بعد وقت خروجه إلى{" "}
            <span className="font-mono font-bold text-amber-900">reassigned_after_exit</span> ويسند بديلاً فوريًا لحماية الفصل من الفراغ.
          </p>

          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!earlyExitTeacher.trim()) return;
              void onTriggerEarlyExitCascade({
                dateIso,
                teacherName: earlyExitTeacher.trim(),
                effectiveFromTime: earlyExitTime,
                reasonAr: earlyExitReason.trim() || "استئذان خروج مبكر",
              });
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold text-slate-700">
                المعلم المستأذن
                <input
                  type="text"
                  value={earlyExitTeacher}
                  onChange={(e) => setEarlyExitTeacher(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                وقت المغادرة الفعلي
                <input
                  type="time"
                  value={earlyExitTime}
                  onChange={(e) => setEarlyExitTime(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                />
              </label>
            </div>

            <label className="block text-xs font-bold text-slate-700">
              سبب الاستئذان (يُوثق تلقائيًا مع تذكير فارس)
              <input
                type="text"
                value={earlyExitReason}
                onChange={(e) => setEarlyExitReason(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </label>

            <button
              type="submit"
              disabled={isRecordingEarlyExit}
              data-testid="early-exit-cascade-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#8A6110] px-4 text-xs font-black text-white transition hover:bg-[#714F0C] disabled:opacity-60"
            >
              <Zap className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isRecordingEarlyExit
                ? "جارٍ إعادة إسناد الحصص..."
                : "تفعيل استئذان ٩:٠٠ ص وإعادة توزيع الانتظار تلقائيًا"}
            </button>
          </form>
        </section>
      </div>

      {/* Safe Huduri / Noor / Faris CSV Import */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <h3 className="text-sm font-black text-slate-950">
              استيراد غياب حضوري / نور / فارس (CSV آمن بلا كشط)
            </h3>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
            {formatTimingNumber(absences.length, numeralMode)} حالة غياب اليوم
          </span>
        </div>

        <textarea
          rows={3}
          aria-label="نص ملف غياب حضوري CSV"
          value={huduriCsvText}
          onChange={(e) => setHuduriCsvText(e.target.value)}
          className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-[#0D5C46] focus:outline-none"
        />

        <button
          type="button"
          disabled={isImportingCsv || !huduriCsvText.trim()}
          data-testid="import-huduri-csv-btn"
          onClick={() => void onImportHuduriCsv({ dateIso, csvText: huduriCsvText })}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#0D5C46] bg-white px-4 text-xs font-black text-[#0D5C46] transition hover:bg-emerald-50 disabled:opacity-60"
        >
          <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
          {isImportingCsv ? "جارٍ الاستيراد والحل..." : "استيراد كشف حضوري CSV وحل الانتظار"}
        </button>
      </section>

      {/* Live Waiting Board with 3-Tier Badges & 0 SAR WhatsApp Slips */}
      <section
        data-testid="waiting-board-section"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-950">
            لوحة الانتظار اليومي وبطاقات واتساب المجانية (٠ ر.س)
          </h3>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-black text-emerald-900">
            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
            إرسال عبر wa.me مجاني ١٠٠%
          </span>
        </div>

        {assignments.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
            لا توجد حصص انتظار مسندة لهذا التاريخ بعد. سجّل غيابًا صباحيًا أو استورد كشف حضوري CSV لتوزيع الانتظار فورًا.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[760px] border-collapse text-right text-xs" data-testid="waiting-board-table">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">الحصة</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">الفصل / المادة</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">المعلم الغائب والسبب</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">المعلم المكلّف بالانتظار</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">مستوى التصعيد</th>
                  <th className="border-b border-slate-200 px-3 py-2 font-black">بطاقة واتساب (٠ ر.س)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignments.map((row) => {
                  const tierMeta = TIMING_ESCALATION_TIER_STYLE[row.escalationTier];
                  const isReassigned = row.status === "reassigned_after_exit";
                  return (
                    <tr
                      key={row.id}
                      className={isReassigned ? "bg-amber-50/40" : "hover:bg-slate-50/60"}
                    >
                      <td className="px-3 py-2.5 font-black text-[#0D5C46] tabular-nums">
                        الحصة {formatTimingNumber(row.periodIndex, numeralMode)}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-bold text-slate-900">{row.classLabel}</p>
                        <p className="text-[11px] text-slate-600">{row.subjectName}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-slate-900">{row.absentTeacherName}</p>
                        <p className="text-[11px] text-slate-600">
                          السبب: {row.waitingReasonAr || WAITING_REASON_LABELS_AR[row.waitingReasonCode]}
                        </p>
                        {isReassigned && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-black text-amber-950">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            أُعيد إسنادها بعد الاستئذان
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-black text-slate-950">{row.assignedTeacherName}</p>
                        <p className="text-[10px] text-slate-500 tabular-nums">
                          كلفة العدالة: {formatTimingNumber(row.fairnessCost, numeralMode)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          data-testid={`escalation-badge-${row.escalationTier}`}
                          title={WAITING_ESCALATION_TIER_LABELS_AR[row.escalationTier]}
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-black ${tierMeta.badgeClass}`}
                        >
                          {tierMeta.shortAr}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`copy-wa-slip-${row.id}`}
                            onClick={() => void handleCopySlip(row)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-800 hover:bg-slate-50"
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            {copiedId === row.id ? "تم النسخ" : "نسخ البطاقة"}
                          </button>
                          <a
                            href={row.whatsappShareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid={`wa-me-link-${row.id}`}
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-[#0D5C46] px-2.5 text-[11px] font-black text-white hover:bg-[#0A4A38]"
                          >
                            <MessageCircle className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                            واتساب wa.me
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

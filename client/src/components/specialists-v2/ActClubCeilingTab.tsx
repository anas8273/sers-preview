/**
 * Activity & Culture Tab 1 — النشاط الطلابي وسقف الـ 10% (ACT-CLUB)
 * - Live quota meter (`consumedPeriods / maxAllowedPeriods`, utilization %)
 * - Hard `409 ACTIVITY_CEILING_10PCT_EXCEEDED` alert banner displaying 2 practical alternatives
 *   with 1-click apply buttons
 */
import { useState } from "react";
import { AlertTriangle, CheckCircle2, Plus, ShieldAlert, Sparkles, X } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  ACT_CLUB_DOMAINS,
  ACT_SCHEDULED_SLOTS,
  type ActClubDomain,
  type ActScheduledSlot,
} from "@shared/specialist-deepening-contracts";
import {
  ACT_CLUB_DOMAIN_LABELS_AR,
  ACT_SCHEDULED_SLOT_LABELS_AR,
  formatS13Count,
  formatS13Number,
  formatS13Text,
} from "./specialists-v2-formatters";
import type {
  ActClubCeilingConflictAlert,
  ActClubCeilingSummaryView,
  ActClubSessionView,
} from "./specialists-v2-ui-types";

export interface LogClubSessionPayload {
  gradeCode: string;
  gradeLabelAr: string;
  academicTerm: string;
  clubNameAr: string;
  clubDomain: ActClubDomain;
  activityTitleAr: string;
  sessionDateIso: string;
  scheduledSlot: ActScheduledSlot;
  periodsConsumed: number;
  termQuotaPeriods: number;
  participantsCount: number;
  notesAr?: string;
}

export interface ActClubCeilingTabProps {
  sessions: readonly ActClubSessionView[];
  ceilingSummary: ActClubCeilingSummaryView | null;
  ceilingConflict: ActClubCeilingConflictAlert | null;
  numeralMode: NumeralMode;
  isLogging?: boolean;
  onFilterChange?: (gradeCode: string, academicTerm: string) => void;
  onLogSession: (payload: LogClubSessionPayload) => void | Promise<void>;
  onDismissConflict: () => void;
}

export function ActClubCeilingTab({
  sessions,
  ceilingSummary,
  ceilingConflict,
  numeralMode,
  isLogging = false,
  onFilterChange,
  onLogSession,
  onDismissConflict,
}: ActClubCeilingTabProps) {
  const [gradeCode, setGradeCode] = useState(ceilingSummary?.gradeCode ?? "G10");
  const [gradeLabelAr, setGradeLabelAr] = useState("الأول الثانوي");
  const [academicTerm, setAcademicTerm] = useState(ceilingSummary?.academicTerm ?? "1448-T2");
  const [clubNameAr, setClubNameAr] = useState("نادي الابتكار العلمي والروبوت");
  const [clubDomain, setClubDomain] = useState<ActClubDomain>("scientific");
  const [activityTitleAr, setActivityTitleAr] = useState("معرض التجارب العلمية والمهارات");
  const [sessionDateIso, setSessionDateIso] = useState("2026-12-28");
  const [scheduledSlot, setScheduledSlot] = useState<ActScheduledSlot>("class_period");
  const [periodsConsumed, setPeriodsConsumed] = useState<number>(2);
  const [termQuotaPeriods, setTermQuotaPeriods] = useState<number>(
    ceilingSummary?.termQuotaPeriods ?? 420,
  );
  const [participantsCount, setParticipantsCount] = useState<number>(28);
  const [notesAr, setNotesAr] = useState("");

  const maxAllowed = ceilingSummary?.maxAllowedPeriods ?? Math.floor((termQuotaPeriods * 10) / 100);
  const consumed = ceilingSummary?.consumedPeriods ?? 0;
  const remaining = ceilingSummary?.remainingPeriods ?? Math.max(0, maxAllowed - consumed);
  const utilPct =
    ceilingSummary?.utilizationPercent ??
    (maxAllowed > 0 ? Math.round((consumed / maxAllowed) * 1000) / 10 : 0);

  return (
    <div className="space-y-6" data-testid="act-club-ceiling-tab">
      {/* Live 10% Quota Meter Card */}
      <section
        data-testid="act-club-quota-meter"
        className="space-y-3 rounded-2xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-black text-slate-950">
              مؤشر سقف الـ {formatS13Number(10, numeralMode)}% للنشاط الصفي (ACT-CLUB)
            </h2>
            <p className="text-xs text-slate-600">
              يمنع النظام آليًا (409) تجاوز 10% من نصاب الحصص الفصلية للصف مع اقتراح بديلين عمليين فورًا.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-black tabular-nums ${
              utilPct >= 90
                ? "border-rose-300 bg-rose-50 text-rose-900"
                : utilPct >= 70
                  ? "border-amber-300 bg-amber-50 text-amber-950"
                  : "border-emerald-300 bg-emerald-50 text-emerald-900"
            }`}
          >
            {formatS13Number(consumed, numeralMode)} / {formatS13Number(maxAllowed, numeralMode)} حصة (
            {formatS13Number(utilPct, numeralMode)}%)
          </span>
        </div>

        <div
          className="h-3 w-full overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          aria-valuenow={Math.min(100, Math.round(utilPct))}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="نسبة استهلاك سقف النشاط 10%"
        >
          <div
            className={`h-full rounded-full transition-all ${
              utilPct >= 100
                ? "bg-rose-600"
                : utilPct >= 80
                  ? "bg-amber-500"
                  : "bg-[#0D5C46]"
            }`}
            style={{ width: `${Math.min(100, utilPct)}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
          <div className="rounded-xl bg-[#F8FAF9] p-2.5">
            <p className="text-[11px] text-slate-600">نصاب الفصل</p>
            <p className="font-black text-slate-950 tabular-nums">
              {formatS13Count(termQuotaPeriods, "period", numeralMode)}
            </p>
          </div>
          <div className="rounded-xl bg-[#F8FAF9] p-2.5">
            <p className="text-[11px] text-slate-600">السقف المسموح (10%)</p>
            <p className="font-black text-[#0D5C46] tabular-nums">
              {formatS13Count(maxAllowed, "period", numeralMode)}
            </p>
          </div>
          <div className="rounded-xl bg-[#F8FAF9] p-2.5">
            <p className="text-[11px] text-slate-600">المتبقي المتاح</p>
            <p className="font-black text-[#8A6110] tabular-nums">
              {formatS13Count(remaining, "period", numeralMode)}
            </p>
          </div>
        </div>
      </section>

      {/* Hard 409 Ceiling Alert with 2 Practical Alternatives */}
      {ceilingConflict && (
        <div
          role="alert"
          data-testid="act-club-ceiling-409-alert"
          className="space-y-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-rose-950"
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-black">
                  تجاوز سقف الـ {formatS13Number(10, numeralMode)}% للأنشطة الصفية (409 CONFLICT)
                </p>
                <p className="mt-1 text-xs leading-6 [overflow-wrap:anywhere]">
                  {formatS13Text(ceilingConflict.messageAr, numeralMode)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissConflict}
              aria-label="إغلاق تنبيه سقف الـ 10%"
              className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {ceilingConflict.alternatives.length > 0 && (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2" data-testid="act-club-alternatives">
              {ceilingConflict.alternatives.map((alt) => (
                <div
                  key={alt.optionCode}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-amber-300 bg-white p-3 text-xs text-slate-900"
                >
                  <div>
                    <p className="font-black text-[#0D5C46]">{alt.titleAr}</p>
                    <p className="mt-1 text-[11px] leading-5 text-slate-600">
                      {formatS13Text(alt.descriptionAr, numeralMode)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (alt.optionCode === "move_outside_class_hours") {
                        setScheduledSlot("after_school");
                        setPeriodsConsumed(0);
                      } else {
                        setAcademicTerm("1448-T3");
                        onFilterChange?.(gradeCode, "1448-T3");
                      }
                      onDismissConflict();
                    }}
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-[#0D5C46] px-3 text-[11px] font-black text-white hover:bg-[#0A4A38]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                    تطبيق هذا البديل فورًا
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Log Activity Session Form */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">تسجيل فعالية أو لقاء نادٍ طلابي</h3>
          <Sparkles className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
        </div>

        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void onLogSession({
              gradeCode: gradeCode.trim() || "G10",
              gradeLabelAr: gradeLabelAr.trim() || "الأول الثانوي",
              academicTerm: academicTerm.trim() || "1448-T2",
              clubNameAr: clubNameAr.trim() || "النادي الثقافي",
              clubDomain,
              activityTitleAr: activityTitleAr.trim() || "لقاء أسبوعي",
              sessionDateIso,
              scheduledSlot,
              periodsConsumed:
                scheduledSlot === "class_period" ? Math.max(1, Number(periodsConsumed) || 1) : 0,
              termQuotaPeriods: Math.max(10, Number(termQuotaPeriods) || 420),
              participantsCount: Math.max(1, Number(participantsCount) || 1),
              notesAr: notesAr.trim() || undefined,
            });
          }}
        >
          <label className="text-xs font-bold text-slate-700">
            رمز الصف
            <input
              type="text"
              required
              value={gradeCode}
              onChange={(e) => {
                setGradeCode(e.target.value);
                onFilterChange?.(e.target.value, academicTerm);
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            اسم الصف
            <input
              type="text"
              required
              value={gradeLabelAr}
              onChange={(e) => setGradeLabelAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            الفصل الدراسي
            <input
              type="text"
              required
              value={academicTerm}
              onChange={(e) => {
                setAcademicTerm(e.target.value);
                onFilterChange?.(gradeCode, e.target.value);
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>

          <label className="text-xs font-bold text-slate-700">
            اسم النادي الطلابي
            <input
              type="text"
              required
              value={clubNameAr}
              onChange={(e) => setClubNameAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            مجال النشاط
            <select
              value={clubDomain}
              onChange={(e) => setClubDomain(e.target.value as ActClubDomain)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              {ACT_CLUB_DOMAINS.map((d) => (
                <option key={d} value={d}>
                  {ACT_CLUB_DOMAIN_LABELS_AR[d]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">
            عنوان الفعالية
            <input
              type="text"
              required
              value={activityTitleAr}
              onChange={(e) => setActivityTitleAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>

          <label className="text-xs font-bold text-slate-700 sm:col-span-2">
            توقيت التنفيذ
            <select
              value={scheduledSlot}
              onChange={(e) => setScheduledSlot(e.target.value as ActScheduledSlot)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              {ACT_SCHEDULED_SLOTS.map((slot) => (
                <option key={slot} value={slot}>
                  {ACT_SCHEDULED_SLOT_LABELS_AR[slot]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">
            الحصص المستهلكة
            <input
              type="number"
              min={0}
              max={100}
              value={periodsConsumed}
              onChange={(e) => setPeriodsConsumed(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>

          <label className="text-xs font-bold text-slate-700">
            نصاب حصص الفصل
            <input
              type="number"
              min={10}
              max={1000}
              value={termQuotaPeriods}
              onChange={(e) => setTermQuotaPeriods(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            عدد المشاركين
            <input
              type="number"
              min={1}
              max={1000}
              value={participantsCount}
              onChange={(e) => setParticipantsCount(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            التاريخ
            <input
              type="date"
              value={sessionDateIso}
              onChange={(e) => setSessionDateIso(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>

          <label className="text-xs font-bold text-slate-700 sm:col-span-2">
            ملاحظات (اختياري)
            <input
              type="text"
              value={notesAr}
              onChange={(e) => setNotesAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </label>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={isLogging}
              data-testid="log-club-session-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isLogging ? "جارٍ فحص سقف الـ 10%..." : "تسجيل الفعالية"}
            </button>
          </div>
        </form>
      </section>

      {/* Sessions Table */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">سجل فعاليات الأندية الطلابية</h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(sessions.length, "record", numeralMode)}
          </span>
        </div>

        {sessions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-600">
            لا توجد فعاليات مسجلة بعد لهذا الصف والفصل.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="p-2.5 font-black">النادي والفعالية</th>
                  <th className="p-2.5 font-black">المجال</th>
                  <th className="p-2.5 font-black">التوقيت</th>
                  <th className="p-2.5 font-black">الحصص</th>
                  <th className="p-2.5 font-black">المشاركون</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="p-2.5">
                      <p className="font-black text-slate-900">{s.activityTitleAr}</p>
                      <p className="text-[11px] text-slate-500">
                        {s.clubNameAr} · {s.gradeLabelAr} ({formatS13Number(s.sessionDateIso, numeralMode)})
                      </p>
                    </td>
                    <td className="p-2.5 font-bold text-[#0D5C46]">
                      {ACT_CLUB_DOMAIN_LABELS_AR[s.clubDomain]}
                    </td>
                    <td className="p-2.5 text-[11px] text-slate-700">
                      {ACT_SCHEDULED_SLOT_LABELS_AR[s.scheduledSlot]}
                    </td>
                    <td className="p-2.5 font-black tabular-nums text-slate-900">
                      {formatS13Number(s.periodsConsumed, numeralMode)}
                    </td>
                    <td className="p-2.5 font-bold tabular-nums text-slate-700">
                      {formatS13Number(s.participantsCount, numeralMode)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

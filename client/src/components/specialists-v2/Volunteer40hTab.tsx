/**
 * Activity & Culture Tab 2 — التطوع المدرسي (40 ساعة — حد 6/8 ساعات)
 * - 40-hour graduation progress meter & completion badge
 * - Live `409 VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED` banner (6h school day / 8h holiday / time overlap)
 */
import { useState } from "react";
import { Award, Clock, HeartHandshake, Plus, ShieldAlert, X } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  VOLUNTEER_CATEGORIES,
  VOLUNTEER_DAY_TYPES,
  VOLUNTEER_GRADUATION_TARGET_HOURS,
  type VolunteerCategory,
  type VolunteerDayType,
} from "@shared/specialist-deepening-contracts";
import {
  VOLUNTEER_CATEGORY_LABELS_AR,
  VOLUNTEER_DAY_TYPE_LABELS_AR,
  VOLUNTEER_STATUS_LABELS_AR,
  formatMinutesToHHMM,
  formatS13Count,
  formatS13Number,
  formatS13Text,
  parseHHMMToMinutes,
  type ExtractedSpecialistS13Error,
} from "./specialists-v2-formatters";
import type {
  VolunteerLogView,
  VolunteerProgressSummaryView,
} from "./specialists-v2-ui-types";

export interface LogVolunteerHoursPayload {
  studentAliasId: string;
  studentGradeLabelAr?: string;
  academicYear: string;
  opportunityTitleAr: string;
  category: VolunteerCategory;
  activityDateIso: string;
  dayType: VolunteerDayType;
  startMinutes: number;
  endMinutes: number;
  externalPlatformRef?: string;
  notesAr?: string;
}

export interface Volunteer40hTabProps {
  studentAliasFilter: string;
  logs: readonly VolunteerLogView[];
  progress: VolunteerProgressSummaryView | null;
  errorAlert: ExtractedSpecialistS13Error | null;
  numeralMode: NumeralMode;
  isLogging?: boolean;
  onChangeStudentFilter: (studentAliasId: string) => void;
  onLogVolunteerHours: (payload: LogVolunteerHoursPayload) => void | Promise<void>;
  onDismissAlert: () => void;
}

export function Volunteer40hTab({
  studentAliasFilter,
  logs,
  progress,
  errorAlert,
  numeralMode,
  isLogging = false,
  onChangeStudentFilter,
  onLogVolunteerHours,
  onDismissAlert,
}: Volunteer40hTabProps) {
  const [studentAliasId, setStudentAliasId] = useState(studentAliasFilter || "VOL-STD-501");
  const [studentGradeLabelAr, setStudentGradeLabelAr] = useState("الثالث الثانوي");
  const [academicYear, setAcademicYear] = useState("1448هـ");
  const [opportunityTitleAr, setOpportunityTitleAr] = useState(
    "تنظيم معرض الكتاب المدرسي ومساعدة الزوار",
  );
  const [category, setCategory] = useState<VolunteerCategory>("school_service");
  const [activityDateIso, setActivityDateIso] = useState("2026-12-28");
  const [dayType, setDayType] = useState<VolunteerDayType>("school_day");
  const [startHHMM, setStartHHMM] = useState("14:00");
  const [endHHMM, setEndHHMM] = useState("17:00");
  const [externalPlatformRef, setExternalPlatformRef] = useState("");
  const [notesAr, setNotesAr] = useState("");

  const verifiedHours = progress?.verifiedHours ?? 0;
  const progressPercent = progress?.progressPercent ?? 0;
  const remainingHours = progress?.remainingHours ?? VOLUNTEER_GRADUATION_TARGET_HOURS;
  const completed = progress?.graduationCompleted ?? false;

  return (
    <div className="space-y-6" data-testid="volunteer-40h-tab">
      {/* 40-Hour Graduation Progress Tracker Card */}
      <section
        data-testid="volunteer-40h-progress-card"
        className="space-y-3 rounded-2xl border border-[#C8A24B]/50 bg-gradient-to-l from-[#0D5C46]/8 via-white to-white p-5 shadow-xs"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0D5C46] text-[#F3DFA2]">
              <HeartHandshake className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-black text-slate-950">
                متابعة التطوع المدرسي لمتطلب التخرج ({formatS13Number(40, numeralMode)} ساعة)
              </h2>
              <p className="text-xs text-slate-600">
                {progress
                  ? formatS13Text(progress.badgeLabelAr, numeralMode)
                  : "حد يومي 6 ساعات باليوم الدراسي / 8 ساعات بالإجازة مع منع التداخل الزمني (409)."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {completed && (
              <span
                data-testid="volunteer-40h-completed-badge"
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-black text-amber-950"
              >
                <Award className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
                وسام 40 ساعة مكتمل
              </span>
            )}
            <span className="rounded-full bg-[#0D5C46] px-3 py-1 text-xs font-black text-[#F3DFA2] tabular-nums">
              {formatS13Number(verifiedHours, numeralMode)} / {formatS13Number(40, numeralMode)} ساعة (
              {formatS13Number(progressPercent, numeralMode)}%)
            </span>
          </div>
        </div>

        <div
          className="h-3 w-full overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          aria-valuenow={Math.min(100, Math.round(progressPercent))}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="نسبة إنجاز 40 ساعة تطوعية"
        >
          <div
            className="h-full rounded-full bg-gradient-to-l from-[#0D5C46] to-[#C8A24B] transition-all"
            style={{ width: `${Math.min(100, progressPercent)}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
          <div className="rounded-xl border border-slate-200 bg-white p-2.5">
            <p className="text-[11px] text-slate-600">ساعات موثّقة</p>
            <p className="font-black text-[#0D5C46] tabular-nums">
              {formatS13Count(verifiedHours, "hour", numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-2.5">
            <p className="text-[11px] text-slate-600">ساعات متبقية للتخرج</p>
            <p className="font-black text-[#8A6110] tabular-nums">
              {formatS13Count(remainingHours, "hour", numeralMode)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-2.5">
            <p className="text-[11px] text-slate-600">الحد اليومي النظامي</p>
            <p className="font-black text-slate-900 tabular-nums">
              {formatS13Number(6, numeralMode)}س / {formatS13Number(8, numeralMode)}س
            </p>
          </div>
        </div>
      </section>

      {/* Hard 409 Cap/Overlap Guard Banner */}
      {errorAlert && (
        <div
          role="alert"
          data-testid="volunteer-409-alert"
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
            aria-label="إغلاق تنبيه ساعات التطوع"
            className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Log Volunteering Session Form */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">توثيق فرصة تطوعية جديدة</h3>
          <Clock className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
        </div>

        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            const alias = studentAliasId.trim() || "VOL-STD-501";
            onChangeStudentFilter(alias);
            void onLogVolunteerHours({
              studentAliasId: alias,
              studentGradeLabelAr: studentGradeLabelAr.trim() || undefined,
              academicYear: academicYear.trim() || "1448هـ",
              opportunityTitleAr: opportunityTitleAr.trim() || "فرصة تطوع مدرسي",
              category,
              activityDateIso,
              dayType,
              startMinutes: parseHHMMToMinutes(startHHMM),
              endMinutes: parseHHMMToMinutes(endHHMM),
              externalPlatformRef: externalPlatformRef.trim() || undefined,
              notesAr: notesAr.trim() || undefined,
            });
          }}
        >
          <label className="text-xs font-bold text-slate-700">
            رمز الطالب المشفّر (PDPL)
            <input
              type="text"
              required
              value={studentAliasId}
              onChange={(e) => {
                setStudentAliasId(e.target.value);
                onChangeStudentFilter(e.target.value);
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            الصف الدراسي
            <input
              type="text"
              value={studentGradeLabelAr}
              onChange={(e) => setStudentGradeLabelAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            العام الدراسي
            <input
              type="text"
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>

          <label className="text-xs font-bold text-slate-700 sm:col-span-2">
            عنوان الفرصة التطوعية
            <input
              type="text"
              required
              value={opportunityTitleAr}
              onChange={(e) => setOpportunityTitleAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            مجال التطوع
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as VolunteerCategory)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              {VOLUNTEER_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {VOLUNTEER_CATEGORY_LABELS_AR[c]}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs font-bold text-slate-700">
            تاريخ التطوع
            <input
              type="date"
              required
              value={activityDateIso}
              onChange={(e) => setActivityDateIso(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            نوع اليوم (حد 6س / 8س)
            <select
              value={dayType}
              onChange={(e) => setDayType(e.target.value as VolunteerDayType)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
            >
              {VOLUNTEER_DAY_TYPES.map((dt) => (
                <option key={dt} value={dt}>
                  {VOLUNTEER_DAY_TYPE_LABELS_AR[dt]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs font-bold text-slate-700">
              من الساعة
              <input
                type="time"
                required
                value={startHHMM}
                onChange={(e) => setStartHHMM(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="text-xs font-bold text-slate-700">
              إلى الساعة
              <input
                type="time"
                required
                value={endHHMM}
                onChange={(e) => setEndHHMM(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-900"
              />
            </label>
          </div>

          <label className="text-xs font-bold text-slate-700">
            مرجع منصة العمل التطوعي (اختياري)
            <input
              type="text"
              value={externalPlatformRef}
              onChange={(e) => setExternalPlatformRef(e.target.value)}
              placeholder="مثال: NVG-1448-0091"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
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
              data-testid="log-volunteer-hours-btn"
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Plus className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isLogging ? "جارٍ فحص التداخل والحد اليومي..." : "اعتماد ساعات التطوع"}
            </button>
          </div>
        </form>
      </section>

      {/* Logs Table */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-black text-slate-950">سجل الساعات التطوعية الموثّقة</h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-700">
            {formatS13Count(logs.length, "record", numeralMode)}
          </span>
        </div>

        {logs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-600">
            لا توجد ساعات تطوع مسجلة لهذا الطالب بعد.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="p-2.5 font-black">الفرصة والمجال</th>
                  <th className="p-2.5 font-black">التاريخ والنطاق الزمني</th>
                  <th className="p-2.5 font-black">نوع اليوم</th>
                  <th className="p-2.5 font-black">الساعات</th>
                  <th className="p-2.5 font-black">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="p-2.5">
                      <p className="font-black text-slate-900">{log.opportunityTitleAr}</p>
                      <p className="text-[11px] text-slate-500">
                        {log.studentAliasId} · {VOLUNTEER_CATEGORY_LABELS_AR[log.category]}
                      </p>
                    </td>
                    <td className="p-2.5 tabular-nums">
                      {formatS13Number(log.activityDateIso, numeralMode)}
                      <div className="text-[11px] text-slate-500">
                        {formatMinutesToHHMM(log.startMinutes, numeralMode)} –{" "}
                        {formatMinutesToHHMM(log.endMinutes, numeralMode)}
                      </div>
                    </td>
                    <td className="p-2.5 text-[11px] text-slate-700">
                      {log.dayType === "holiday" ? "إجازة (حد 8س)" : "يوم دراسي (حد 6س)"}
                    </td>
                    <td className="p-2.5 font-black text-[#0D5C46] tabular-nums">
                      {formatS13Number(log.hoursDecimal, numeralMode)} س
                    </td>
                    <td className="p-2.5">
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                        {VOLUNTEER_STATUS_LABELS_AR[log.verificationStatus]}
                      </span>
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

/**
 * Tab 4 — المناوبات والإخلاء (`SAFE-DRILL`)
 * - MySQL-backed Duty Rosters (`timing_duty_rosters`) with create & delete
 * - Live Emergency Evacuation Drill launcher (`triggerSafeDrill` -> broadcasts red emergency banner to `/kiosk/:token`)
 * - Drill completion form (`completeSafeDrill` -> persists duration/participants & creates real `SAFE-LOG` record)
 */
import { useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  ClipboardCheck,
  ShieldAlert,
  Trash2,
  UserCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  COMPLEX_STAGE_KEYS,
  COMPLEX_STAGE_LABELS_AR,
  DUTY_KINDS,
  DUTY_KIND_LABELS_AR,
  SAFE_DRILL_TYPES,
  SAFE_DRILL_TYPE_LABELS_AR,
  SAUDI_SCHOOL_DAYS,
  type ComplexStageKey,
  type DutyKind,
  type SafeDrillType,
} from "@shared/sch-timing-contracts";
import {
  formatTimingCount,
  formatTimingNumber,
  formatTimingText,
} from "./timing-formatters";
import type { TimingDutyRosterView, TimingSafeDrillView } from "./timing-ui-types";

export interface TimingDutiesDrillTabProps {
  duties: TimingDutyRosterView[];
  drills: TimingSafeDrillView[];
  numeralMode: NumeralMode;
  isSavingDuty?: boolean;
  isDeletingDutyId?: number | null;
  isTriggeringDrill?: boolean;
  isCompletingDrill?: boolean;
  onSaveDuty: (input: {
    dayOfWeek: number;
    dutyKind: DutyKind;
    staffName: string;
    zoneLabelAr: string;
    stageKey: ComplexStageKey;
    notesAr?: string;
  }) => void | Promise<void>;
  onDeleteDuty: (dutyId: number) => void | Promise<void>;
  onTriggerSafeDrill: (input: {
    drillType: SafeDrillType;
    assemblyPointAr: string;
    instructionsAr: string;
  }) => void | Promise<void>;
  onCompleteSafeDrill: (input: {
    drillId: number;
    durationSeconds: number;
    participantsCount: number;
    notesAr: string;
  }) => void | Promise<void>;
}

export function TimingDutiesDrillTab({
  duties,
  drills,
  numeralMode,
  isSavingDuty = false,
  isDeletingDutyId = null,
  isTriggeringDrill = false,
  isCompletingDrill = false,
  onSaveDuty,
  onDeleteDuty,
  onTriggerSafeDrill,
  onCompleteSafeDrill,
}: TimingDutiesDrillTabProps) {
  // Duty form state
  const [dayOfWeek, setDayOfWeek] = useState<number>(0);
  const [dutyKind, setDutyKind] = useState<DutyKind>("morning_arrival");
  const [staffName, setStaffName] = useState("");
  const [zoneLabelAr, setZoneLabelAr] = useState("البوابة الرئيسية والساحة الشرقية");
  const [stageKey, setStageKey] = useState<ComplexStageKey>("primary");

  // SAFE-DRILL launcher state
  const [drillType, setDrillType] = useState<SafeDrillType>("fire_evacuation");
  const [assemblyPointAr, setAssemblyPointAr] = useState("الساحة الشمالية (نقطة التجمع أ)");
  const [instructionsAr, setInstructionsAr] = useState(
    "إخلاء فوري وهادئ عبر مخارج الطوارئ والتوجه إلى نقطة التجمع وحصر الطلبة.",
  );

  // Active drill completion state
  const activeDrill = drills.find((d) => d.status === "active") ?? null;
  const [durationSeconds, setDurationSeconds] = useState("95");
  const [participantsCount, setParticipantsCount] = useState("420");
  const [completionNotesAr, setCompletionNotesAr] = useState(
    "تم الإخلاء بانضباط تام وفق الزمن القياسي (≤ 120 ثانية) مع حصر جميع الفصول.",
  );

  return (
    <div className="space-y-6" data-testid="timing-duties-drill-tab">
      {/* Live SAFE-DRILL Emergency Launcher & Active Override Card */}
      <section
        data-testid="safe-drill-section"
        className="rounded-2xl border border-rose-200 bg-white p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-rose-700" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                منظومة تجارب الإخلاء الوهمي والطوارئ (SAFE-DRILL → SAFE-LOG)
              </h2>
              <p className="text-xs text-slate-600">
                إطلاق التجربة يُفعّل تنبيه الطوارئ الأحمر فورًا على شاشة غرفة المعلمين (/kiosk)، وعند الإغلاق يُوثّق تلقائيًا في MySQL وسجل SAFE-LOG.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
            {formatTimingCount(drills.length, "drill", numeralMode)} مسجلة
          </span>
        </div>

        {activeDrill ? (
          <div
            role="status"
            data-testid="active-safe-drill-banner"
            className="rounded-2xl border-2 border-rose-500 bg-rose-50 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertOctagon className="h-5 w-5 text-rose-700" aria-hidden="true" />
                <p className="text-sm font-black text-rose-950">
                  تجربة إخلاء نشطة الآن على الشاشات — {activeDrill.drillTypeLabelAr}
                </p>
              </div>
              <span className="rounded-full bg-rose-700 px-3 py-0.5 text-[11px] font-black text-white">
                البث الطارئ مفعل
              </span>
            </div>
            <p className="text-xs text-rose-900">
              نقطة التجمع: <strong>{activeDrill.assemblyPointAr}</strong> · {activeDrill.instructionsAr}
            </p>

            <form
              className="grid grid-cols-1 gap-3 border-t border-rose-200 pt-3 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                void onCompleteSafeDrill({
                  drillId: activeDrill.id,
                  durationSeconds: Math.max(10, Number(durationSeconds) || 95),
                  participantsCount: Math.max(1, Number(participantsCount) || 100),
                  notesAr: completionNotesAr.trim() || "تم إنهاء التجربة بنجاح",
                });
              }}
            >
              <label className="block text-xs font-bold text-rose-950">
                زمن الإخلاء الفعلي (بالثواني)
                <input
                  type="number"
                  min={10}
                  max={1800}
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs"
                />
              </label>
              <label className="block text-xs font-bold text-rose-950">
                عدد المشاركين
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={participantsCount}
                  onChange={(e) => setParticipantsCount(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs"
                />
              </label>
              <label className="block text-xs font-bold text-rose-950">
                ملاحظات التقييم الميداني
                <input
                  type="text"
                  value={completionNotesAr}
                  onChange={(e) => setCompletionNotesAr(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs"
                />
              </label>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={isCompletingDrill}
                  data-testid="complete-safe-drill-btn"
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  {isCompletingDrill
                    ? "جارٍ التوثيق في SAFE-LOG..."
                    : "إنهاء التجربة وتوثيق المحضر تلقائيًا في SAFE-LOG"}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <form
            className="grid grid-cols-1 gap-3 md:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              void onTriggerSafeDrill({
                drillType,
                assemblyPointAr: assemblyPointAr.trim() || "الساحة الشمالية",
                instructionsAr: instructionsAr.trim() || "إخلاء فوري نحو نقطة التجمع",
              });
            }}
          >
            <label className="block text-xs font-bold text-slate-700">
              نوع تجربة الطوارئ
              <select
                aria-label="نوع تجربة الطوارئ"
                value={drillType}
                onChange={(e) => setDrillType(e.target.value as SafeDrillType)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                {SAFE_DRILL_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {SAFE_DRILL_TYPE_LABELS_AR[t]}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-bold text-slate-700">
              نقطة التجمع المعتمدة
              <input
                type="text"
                value={assemblyPointAr}
                onChange={(e) => setAssemblyPointAr(e.target.value)}
                required
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            <label className="block text-xs font-bold text-slate-700">
              تعليمات الشاشة الفورية
              <input
                type="text"
                value={instructionsAr}
                onChange={(e) => setInstructionsAr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={isTriggeringDrill}
                data-testid="launch-safe-drill-btn"
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-rose-700 px-4 text-xs font-black text-white hover:bg-rose-800 disabled:opacity-60"
              >
                <AlertOctagon className="h-4 w-4" aria-hidden="true" />
                {isTriggeringDrill
                  ? "جارٍ إطلاق التنبيه..."
                  : "إطلاق تجربة إخلاء حية (SAFE-DRILL) وبثها على الكشك"}
              </button>
            </div>
          </form>
        )}

        {/* Historical SAFE-DRILL Log Table (Live MySQL) */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[640px] border-collapse text-right text-xs" data-testid="safe-drills-table">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2 font-black">نوع التجربة</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">نقطة التجمع</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">الزمن</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">المشاركون</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">الحالة والربط</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {drills.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-5 text-center text-slate-500">
                    لا توجد تجارب إخلاء مسجلة في قاعدة البيانات بعد.
                  </td>
                </tr>
              ) : (
                drills.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2 font-bold text-slate-900">{d.drillTypeLabelAr}</td>
                    <td className="px-3 py-2 text-slate-700">{d.assemblyPointAr}</td>
                    <td className="px-3 py-2 font-bold text-[#0D5C46] tabular-nums">
                      {d.durationSeconds != null
                        ? formatTimingCount(d.durationSeconds, "second", numeralMode)
                        : "قيد التنفيذ"}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-slate-700">
                      {d.participantsCount != null
                        ? formatTimingNumber(d.participantsCount, numeralMode)
                        : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${
                            d.status === "completed"
                              ? "bg-emerald-100 text-emerald-900"
                              : d.status === "active"
                                ? "bg-rose-100 text-rose-900"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {d.status === "completed"
                            ? "مكتمل"
                            : d.status === "active"
                              ? "نشط الآن"
                              : "ملغى"}
                        </span>
                        {d.linkedSafeLogRecordId && (
                          <span className="rounded bg-teal-50 px-2 py-0.5 font-mono text-[10px] font-bold text-teal-900 border border-teal-200">
                            SAFE-LOG #{formatTimingNumber(d.linkedSafeLogRecordId, numeralMode)}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* MySQL Duty Rosters */}
      <section
        data-testid="duty-rosters-section"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                جداول المناوبة والإشراف اليومي (MySQL)
              </h2>
              <p className="text-xs text-slate-600">
                تُغذّي تلقائيًا معادلة الانتظار العادل لتجنب إثقال المعلم المناوب في يوم مناوبته وتُعرض على شاشة غرفة المعلمين.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-800">
            {formatTimingCount(duties.length, "duty", numeralMode)}
          </span>
        </div>

        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!staffName.trim()) return;
            void onSaveDuty({
              dayOfWeek,
              dutyKind,
              staffName: staffName.trim(),
              zoneLabelAr: zoneLabelAr.trim() || "الساحة الرئيسية",
              stageKey,
            });
            setStaffName("");
          }}
        >
          <label className="block text-xs font-bold text-slate-700">
            اليوم
            <select
              aria-label="يوم المناوبة"
              value={dayOfWeek}
              onChange={(e) => setDayOfWeek(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              {SAUDI_SCHOOL_DAYS.map((d) => (
                <option key={d.dayOfWeek} value={d.dayOfWeek}>
                  {d.labelAr}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-bold text-slate-700">
            نوع المناوبة
            <select
              aria-label="نوع المناوبة"
              value={dutyKind}
              onChange={(e) => setDutyKind(e.target.value as DutyKind)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              {DUTY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DUTY_KIND_LABELS_AR[k]}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-bold text-slate-700">
            اسم المعلم / الموظف
            <input
              type="text"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              placeholder="أ. محمد الدوسري"
              required
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            نطاق الإشراف
            <input
              type="text"
              value={zoneLabelAr}
              onChange={(e) => setZoneLabelAr(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="block text-xs font-bold text-slate-700">
            المرحلة
            <select
              aria-label="مرحلة المناوبة"
              value={stageKey}
              onChange={(e) => setStageKey(e.target.value as ComplexStageKey)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              {COMPLEX_STAGE_KEYS.map((sk) => (
                <option key={sk} value={sk}>
                  {COMPLEX_STAGE_LABELS_AR[sk]}
                </option>
              ))}
            </select>
          </label>

          <div className="sm:col-span-2 lg:col-span-5">
            <button
              type="submit"
              disabled={isSavingDuty}
              data-testid="save-duty-btn"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <ClipboardCheck className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isSavingDuty ? "جارٍ الحفظ..." : "إضافة مناوبة للجدول الأسبوعي"}
            </button>
          </div>
        </form>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[600px] border-collapse text-right text-xs" data-testid="duty-rosters-table">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2 font-black">اليوم</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">نوع المناوبة</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">المكلّف</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">الموقع والمرحلة</th>
                <th className="border-b border-slate-200 px-3 py-2 font-black">حذف</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {duties.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-5 text-center text-slate-500">
                    لم تُضف مناوبات بعد. أضف مناوبات الأسبوع لربطها بمحرك الانتظار العادل والكشك.
                  </td>
                </tr>
              ) : (
                duties.map((duty) => (
                  <tr key={duty.id} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2 font-black text-[#0D5C46]">{duty.dayLabelAr}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800">{duty.dutyKindLabelAr}</td>
                    <td className="px-3 py-2 font-bold text-slate-950">{duty.staffName}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {formatTimingText(duty.zoneLabelAr, numeralMode)} · {COMPLEX_STAGE_LABELS_AR[duty.stageKey]}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        disabled={isDeletingDutyId === duty.id}
                        onClick={() => void onDeleteDuty(duty.id)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        حذف
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/**
 * Tab 2 — محرر التبديل المتراكم (`6×1 Kempe-Chain`)
 * - Interactive RTL Sun–Thu × P1–P7 timetable grid per class or per teacher
 * - Pick source slot & target slot (empty or occupied) -> live Kempe-chain resolution trace preview -> apply!
 * - Follows Modern Web Guidance `responsive-table` (semantic table + role="region" + tabindex="0" + sticky headers)
 */
import { useMemo, useState } from "react";
import {
  ArrowLeftRight,
  CheckCircle2,
  Eye,
  GitBranch,
  Layers,
  Sparkles,
  Users,
  XCircle,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type { SolvedTimetableSlot } from "@shared/hs-tracks-solver-contracts";
import {
  SAUDI_SCHOOL_DAYS,
  formatDayPeriodAr,
  formatSolverCount,
  formatSolverNumber,
  formatSolverText,
} from "./solver-formatters";
import type {
  KempePreviewResultView,
  SolverRunDetailView,
  SolverRunSummaryView,
} from "./solver-ui-types";

export interface SolverKempeGridTabProps {
  runs: SolverRunSummaryView[];
  activeRun: SolverRunDetailView | null;
  kempePreview: KempePreviewResultView | null;
  numeralMode: NumeralMode;
  isPreviewing?: boolean;
  isApplying?: boolean;
  onSelectRun: (runId: number) => void;
  onRunKempeSwap: (input: {
    runId: number;
    sourceSlotId: string;
    targetDayOfWeek: number;
    targetPeriodIndex: number;
    commit: boolean;
  }) => void | Promise<void>;
  onClearPreview?: () => void;
}

const PERIOD_INDICES = [1, 2, 3, 4, 5, 6, 7] as const;

export function SolverKempeGridTab({
  runs,
  activeRun,
  kempePreview,
  numeralMode,
  isPreviewing = false,
  isApplying = false,
  onSelectRun,
  onRunKempeSwap,
  onClearPreview,
}: SolverKempeGridTabProps) {
  const [viewMode, setViewMode] = useState<"class" | "teacher">("class");
  const [selectedEntityKey, setSelectedEntityKey] = useState<string>("");
  const [sourceSlotId, setSourceSlotId] = useState<string>("");
  const [targetCoord, setTargetCoord] = useState<{ dayOfWeek: number; periodIndex: number } | null>(
    null,
  );

  const slots = activeRun?.slots ?? [];

  const classOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const slot of slots) {
      if (!map.has(slot.classKey)) {
        map.set(slot.classKey, slot.classLabel);
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [slots]);

  const teacherOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const slot of slots) {
      if (slot.isActivitySlot) continue;
      if (!map.has(slot.teacherKey)) {
        map.set(slot.teacherKey, slot.teacherName);
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [slots]);

  const entityOptions = viewMode === "class" ? classOptions : teacherOptions;
  const resolvedEntityKey =
    entityOptions.some((e) => e.key === selectedEntityKey)
      ? selectedEntityKey
      : entityOptions[0]?.key ?? "";

  const gridMap = useMemo(() => {
    const map = new Map<string, SolvedTimetableSlot>();
    for (const slot of slots) {
      const matches =
        viewMode === "class"
          ? slot.classKey === resolvedEntityKey
          : slot.teacherKey === resolvedEntityKey;
      if (!matches) continue;
      map.set(`${slot.dayOfWeek}:${slot.periodIndex}`, slot);
    }
    return map;
  }, [slots, viewMode, resolvedEntityKey]);

  const sourceSlot = useMemo(
    () => slots.find((s) => s.slotId === sourceSlotId) ?? null,
    [slots, sourceSlotId],
  );

  const handleCellClick = (dayOfWeek: number, periodIndex: number, cellSlot?: SolvedTimetableSlot) => {
    if (cellSlot?.isActivitySlot) return;

    // First click picks source slot; second click picks target coordinate (different from source)
    if (!sourceSlot || (cellSlot && cellSlot.slotId === sourceSlot.slotId)) {
      if (cellSlot) {
        setSourceSlotId(cellSlot.slotId === sourceSlotId ? "" : cellSlot.slotId);
        setTargetCoord(null);
        onClearPreview?.();
      }
      return;
    }

    if (sourceSlot.dayOfWeek === dayOfWeek && sourceSlot.periodIndex === periodIndex) {
      return;
    }

    setTargetCoord({ dayOfWeek, periodIndex });
    onClearPreview?.();
  };

  const handleTriggerKempe = async (commit: boolean) => {
    if (!activeRun || !sourceSlot || !targetCoord) return;
    await onRunKempeSwap({
      runId: activeRun.id,
      sourceSlotId: sourceSlot.slotId,
      targetDayOfWeek: targetCoord.dayOfWeek,
      targetPeriodIndex: targetCoord.periodIndex,
      commit,
    });
    if (commit) {
      setSourceSlotId("");
      setTargetCoord(null);
    }
  };

  const previewSteps = kempePreview?.output.steps ?? [];
  const previewInvolvedSlotIds = useMemo(
    () => new Set(previewSteps.map((st) => st.slotId)),
    [previewSteps],
  );

  return (
    <div className="space-y-6" data-testid="solver-kempe-tab">
      {/* Control Bar */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-2.5 min-w-0">
            <GitBranch className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-base font-black text-slate-950">
                محرر التبديل المتراكم (6×1 Kempe-Chain)
              </h2>
              <p className="text-xs text-slate-600">
                انقر على الحصة المصدر ثم اختر الخانة الهدف (فارغة أو مشغولة) ليقوم المحرك ببناء سلسلة تبديل متراكمة تلقائيًا بصفر تعارضات صلبة.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="kempe-view-class-btn"
              onClick={() => {
                setViewMode("class");
                setSourceSlotId("");
                setTargetCoord(null);
              }}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-black transition ${
                viewMode === "class"
                  ? "bg-[#0D5C46] text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              جدول الشعبة
            </button>
            <button
              type="button"
              data-testid="kempe-view-teacher-btn"
              onClick={() => {
                setViewMode("teacher");
                setSourceSlotId("");
                setTargetCoord(null);
              }}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-black transition ${
                viewMode === "teacher"
                  ? "bg-[#0D5C46] text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              جدول المعلم
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-black text-slate-800">التشغيلة النشطة</span>
            <select
              aria-label="اختيار تشغيلة الجدول"
              data-testid="kempe-run-select"
              value={activeRun?.id ?? ""}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                if (nextId > 0) {
                  setSourceSlotId("");
                  setTargetCoord(null);
                  onSelectRun(nextId);
                }
              }}
              className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
            >
              {runs.length === 0 && <option value="">لا توجد تشغيلات محفوظة</option>}
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  #{formatSolverNumber(r.id, numeralMode)} — {formatSolverText(r.titleAr, numeralMode)} (عدالة{" "}
                  {formatSolverNumber(r.fairnessScore100, numeralMode)}/100)
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-black text-slate-800">
              {viewMode === "class" ? "اختر الشعبة الدراسية" : "اختر المعلم"}
            </span>
            <select
              aria-label={viewMode === "class" ? "اختيار الشعبة" : "اختيار المعلم"}
              data-testid="kempe-entity-select"
              value={resolvedEntityKey}
              onChange={(e) => {
                setSelectedEntityKey(e.target.value);
                setSourceSlotId("");
                setTargetCoord(null);
              }}
              className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900"
            >
              {entityOptions.length === 0 && <option value="">لا توجد بيانات متاحة</option>}
              {entityOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Selection Status & Action Bar */}
        <div className="flex flex-col gap-3 rounded-xl border border-[#C8A24B]/35 bg-amber-50/40 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-lg bg-white px-2.5 py-1 font-black text-slate-800 border border-slate-200">
              ١. المصدر:{" "}
              {sourceSlot ? (
                <span className="text-[#0D5C46]">
                  {sourceSlot.subjectName} ({formatDayPeriodAr(sourceSlot.dayOfWeek, sourceSlot.periodIndex, numeralMode)})
                </span>
              ) : (
                <span className="text-slate-500">انقر على حصة في الجدول</span>
              )}
            </span>
            <ArrowLeftRight className="h-4 w-4 text-[#8A6110] shrink-0" aria-hidden="true" />
            <span className="rounded-lg bg-white px-2.5 py-1 font-black text-slate-800 border border-slate-200">
              ٢. الوجهة:{" "}
              {targetCoord ? (
                <span className="text-[#8A6110]">
                  {formatDayPeriodAr(targetCoord.dayOfWeek, targetCoord.periodIndex, numeralMode)}
                </span>
              ) : (
                <span className="text-slate-500">اختر الخانة الهدف</span>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!activeRun || !sourceSlot || !targetCoord || isPreviewing}
              data-testid="kempe-preview-btn"
              onClick={() => handleTriggerKempe(false)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#0D5C46] bg-white px-4 text-xs font-black text-[#0D5C46] transition hover:bg-emerald-50 disabled:opacity-50"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              {isPreviewing ? "جارٍ تحليل السلسلة..." : "معاينة سلسلة Kempe"}
            </button>
            <button
              type="button"
              disabled={!activeRun || !sourceSlot || !targetCoord || isApplying}
              data-testid="kempe-apply-btn"
              onClick={() => handleTriggerKempe(true)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isApplying ? "جارٍ تطبيق التبديل..." : "اعتماد التبديل المتراكم"}
            </button>
          </div>
        </div>
      </section>

      {/* Interactive RTL Sun–Thu × P1–P7 Timetable Grid */}
      {activeRun && slots.length > 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="kempe-grid-caption" className="text-sm font-black text-slate-950">
              شبكة الجدول الأسبوعي التفاعلية (الأحد – الخميس × الحصص ١ – ٧)
            </h3>
            <span className="text-[11px] font-bold text-slate-600">
              الأخضر: المصدر · الذهبي: الوجهة · الأزرق: حصص متأثرة بسلسلة Kempe
            </span>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="kempe-grid-caption"
            className="overflow-x-auto rounded-xl border border-slate-200"
            data-testid="kempe-timetable-grid"
          >
            <table className="w-full min-w-[680px] border-separate border-spacing-0 text-right text-xs">
              <thead>
                <tr className="bg-[#0D5C46] text-white">
                  <th
                    scope="col"
                    className="sticky start-0 z-20 border-b border-white/15 bg-[#0D5C46] px-3 py-2.5 text-xs font-black"
                  >
                    اليوم / الحصة
                  </th>
                  {PERIOD_INDICES.map((p) => (
                    <th
                      key={p}
                      scope="col"
                      className="border-b border-white/15 px-2.5 py-2.5 text-center font-black whitespace-nowrap"
                    >
                      الحصة {formatSolverNumber(p, numeralMode)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SAUDI_SCHOOL_DAYS.map((day) => (
                  <tr key={day.dayOfWeek} className="hover:bg-slate-50/40">
                    <th
                      scope="row"
                      className="sticky start-0 z-10 border-b border-l border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-black text-slate-900 whitespace-nowrap"
                    >
                      {day.labelAr}
                    </th>
                    {PERIOD_INDICES.map((period) => {
                      const slot = gridMap.get(`${day.dayOfWeek}:${period}`);
                      const isSource = Boolean(slot && slot.slotId === sourceSlotId);
                      const isTarget =
                        targetCoord?.dayOfWeek === day.dayOfWeek &&
                        targetCoord?.periodIndex === period;
                      const isInChain = Boolean(slot && previewInvolvedSlotIds.has(slot.slotId));
                      const isActivity = Boolean(slot?.isActivitySlot);

                      return (
                        <td
                          key={period}
                          className="border-b border-l border-slate-200 p-1.5 align-top"
                        >
                          <button
                            type="button"
                            disabled={isActivity}
                            data-testid={`kempe-cell-${day.dayOfWeek}-${period}`}
                            onClick={() => handleCellClick(day.dayOfWeek, period, slot)}
                            className={`flex min-h-[70px] w-full flex-col justify-between rounded-lg border p-2 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                              isActivity
                                ? "cursor-not-allowed border-amber-300 bg-amber-50/90 text-amber-950"
                                : isSource
                                  ? "border-[#0D5C46] bg-[#0D5C46] text-white shadow-xs"
                                  : isTarget
                                    ? "border-[#C8A24B] bg-amber-100/80 text-slate-950 ring-2 ring-[#C8A24B]"
                                    : isInChain
                                      ? "border-sky-400 bg-sky-50 text-sky-950"
                                      : slot
                                        ? "border-slate-200 bg-white hover:border-[#0D5C46]/50 hover:bg-emerald-50/40"
                                        : "border-dashed border-slate-200 bg-slate-50/50 text-slate-400 hover:border-[#C8A24B] hover:bg-amber-50/30"
                            }`}
                          >
                            {slot ? (
                              <>
                                <span className="line-clamp-1 text-[11px] font-black">
                                  {slot.subjectName}
                                </span>
                                <span
                                  className={`line-clamp-1 text-[10px] font-bold ${
                                    isSource ? "text-[#F3DFA2]" : "text-slate-600"
                                  }`}
                                >
                                  {viewMode === "class" ? slot.teacherName : slot.classLabel}
                                </span>
                                {slot.roomLabel && (
                                  <span
                                    className={`line-clamp-1 text-[10px] ${
                                      isSource ? "text-emerald-100" : "text-slate-500"
                                    }`}
                                  >
                                    {slot.roomLabel}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="m-auto text-[10px] font-bold">
                                {isTarget ? "وجهة مختارة" : "شاغر"}
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-600">
          أنشئ جدولًا في تبويب «المولد الذكي» أولًا لتفعيل شبكة التبديل المتراكم (6×1 Kempe-Chain).
        </section>
      )}

      {/* Live Kempe-Chain Resolution Trace Preview */}
      {kempePreview && (
        <section
          data-testid="kempe-trace-panel"
          className={`rounded-2xl border p-5 shadow-xs space-y-4 ${
            kempePreview.output.ok
              ? "border-emerald-300 bg-emerald-50/40"
              : "border-rose-300 bg-rose-50/50"
          }`}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              {kempePreview.output.ok ? (
                <CheckCircle2 className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              ) : (
                <XCircle className="h-5 w-5 text-rose-700" aria-hidden="true" />
              )}
              <div>
                <h3 className="text-sm font-black text-slate-950">
                  {kempePreview.committed
                    ? "تم اعتماد سلسلة التبديل المتراكم (Kempe-Chain) بنجاح"
                    : "معاينة أثر سلسلة التبديل المتراكم (Kempe-Chain)"}
                </h3>
                <p className="text-xs text-slate-700">
                  {formatSolverText(
                    kempePreview.output.failureReasonAr ?? kempePreview.output.summaryAr,
                    numeralMode,
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-black">
              <span className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-[#0D5C46]">
                طول السلسلة: {formatSolverCount(kempePreview.output.chainLength, "step", numeralMode)}
              </span>
              <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-slate-800">
                العدالة: {formatSolverNumber(kempePreview.output.beforeFairnessScore100, numeralMode)} ←{" "}
                {formatSolverNumber(kempePreview.output.afterFairnessScore100, numeralMode)}/100
              </span>
              <span className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-emerald-900">
                {formatSolverCount(kempePreview.output.hardConflictsCount, "conflict", numeralMode)}
              </span>
            </div>
          </div>

          {previewSteps.length > 0 && (
            <ol className="space-y-2" data-testid="kempe-steps-list">
              {previewSteps.map((step) => (
                <li
                  key={`${step.stepIndex}-${step.slotId}`}
                  className="flex flex-col gap-1.5 rounded-xl border border-slate-200 bg-white p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0D5C46] text-[11px] font-black text-[#F3DFA2]">
                      {formatSolverNumber(step.stepIndex, numeralMode)}
                    </span>
                    <div className="min-w-0">
                      <p className="font-black text-slate-900">
                        {step.subjectName} — {step.classLabel} ({step.teacherName})
                      </p>
                      <p className="text-[11px] text-slate-600">
                        {formatSolverText(step.reasonAr, numeralMode)}
                      </p>
                    </div>
                  </div>

                  <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-black text-slate-800">
                    {formatDayPeriodAr(step.fromDay, step.fromPeriod, numeralMode)} ←{" "}
                    {formatDayPeriodAr(step.toDay, step.toPeriod, numeralMode)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}

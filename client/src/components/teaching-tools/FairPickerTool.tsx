import { useId, useMemo, useState } from "react";
import { RotateCcw, Save, Shuffle, Sparkles, UserCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { formatArabicCount, formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  createFairPickerState,
  parseRosterText,
  pickNextFairStudent,
  playWebAudioChime,
  resetFairPicker,
  type ClassroomStudent,
  type FairPickerState,
} from "./class-tools-engine";

export interface SavedRosterPreset {
  readonly id: string | number;
  readonly name: string;
  readonly className?: string | null;
  readonly students: readonly ClassroomStudent[];
}

interface FairPickerToolProps {
  students: readonly ClassroomStudent[];
  onStudentsChange: (students: ClassroomStudent[]) => void;
  projectorMode: boolean;
  numeralMode: NumeralMode;
  soundEnabled: boolean;
  savedPresets: readonly SavedRosterPreset[];
  onSavePreset: (name: string, className: string, students: readonly ClassroomStudent[]) => Promise<void> | void;
  savingPreset?: boolean;
}

const WHEEL_COLORS = [
  "#0D5C46",
  "#13755A",
  "#B8924A",
  "#0F6A52",
  "#1D8366",
  "#9F7D3C",
] as const;

export function FairPickerTool({
  students,
  onStudentsChange,
  projectorMode,
  numeralMode,
  soundEnabled,
  savedPresets,
  onSavePreset,
  savingPreset = false,
}: FairPickerToolProps) {
  const [pickerState, setPickerState] = useState<FairPickerState>(() =>
    createFairPickerState(students),
  );
  const [isSpinning, setIsSpinning] = useState(false);
  const [spinDegrees, setSpinDegrees] = useState(0);
  const [rosterInput, setRosterInput] = useState(() =>
    students.map(s => s.name).join("\n"),
  );
  const [showRosterEditor, setShowRosterEditor] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presetClassName, setPresetClassName] = useState("");

  const rosterFieldId = useId();
  const presetNameId = useId();
  const presetClassId = useId();

  // Keep picker synchronized when student list length/names change externally
  const syncedState = useMemo(() => {
    const currentKey = pickerState.students.map(s => `${s.id}:${s.name}`).join("|");
    const nextKey = students.map(s => `${s.id}:${s.name}`).join("|");
    if (currentKey !== nextKey) {
      return createFairPickerState(students);
    }
    return pickerState;
  }, [pickerState, students]);

  const fmt = (text: string | number) => formatNumeralString(text, numeralMode);

  const remainingStudents = useMemo(() => {
    const remSet = new Set(syncedState.remainingIds);
    return syncedState.students.filter(s => remSet.has(s.id));
  }, [syncedState]);

  const wheelSegments = remainingStudents.length > 0 ? remainingStudents : syncedState.students;

  function handlePickStudent() {
    if (syncedState.students.length === 0) {
      toast.error("أضف أسماء الطلاب أولًا قبل تشغيل عجلة الاختيار.");
      return;
    }
    if (isSpinning) return;

    const autoReset = syncedState.remainingIds.length === 0;
    const outcome = pickNextFairStudent(syncedState, { autoReset });
    if (!outcome.picked) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      setPickerState(outcome.state);
      if (soundEnabled) playWebAudioChime("complete");
      if (autoReset) {
        toast.info("بدأت جولة جديدة عادلة بعد اكتمال اختيار جميع الطلاب.");
      }
      return;
    }

    setIsSpinning(true);
    setSpinDegrees(prev => prev + 720 + Math.floor(Math.random() * 360));
    window.setTimeout(() => {
      setPickerState(outcome.state);
      setIsSpinning(false);
      if (soundEnabled) playWebAudioChime("complete");
      if (autoReset) {
        toast.info("بدأت جولة جديدة عادلة بعد اكتمال اختيار جميع الطلاب.");
      }
    }, 680);
  }

  function handleResetCycle() {
    setPickerState(resetFairPicker(syncedState));
    toast.success("تم تصفير الدورة وإعادة جميع الطلاب إلى العجلة.");
  }

  function handleApplyRoster() {
    const parsed = parseRosterText(rosterInput);
    if (parsed.length === 0) {
      toast.error("أدخل اسم طالب واحد على الأقل.");
      return;
    }
    onStudentsChange(parsed);
    setPickerState(createFairPickerState(parsed));
    setShowRosterEditor(false);
    toast.success(`تم تحديث القائمة بعدد ${formatArabicCount(parsed.length, "student_male", numeralMode)}.`);
  }

  async function handleSaveRosterPreset() {
    const cleanName = presetName.trim();
    if (cleanName.length < 2) {
      toast.error("أدخل اسمًا للقائمة قبل الحفظ (حرفين على الأقل).");
      return;
    }
    await onSavePreset(cleanName, presetClassName.trim(), syncedState.students);
    setPresetName("");
    setPresetClassName("");
  }

  function handleLoadPreset(preset: SavedRosterPreset) {
    const list = preset.students.map((s, idx) => ({
      id: s.id || `st-${idx + 1}`,
      name: s.name,
      tier: s.tier ?? "mid",
    }));
    if (list.length === 0) return;
    onStudentsChange(list);
    setRosterInput(list.map(s => s.name).join("\n"));
    setPickerState(createFairPickerState(list));
    toast.success(`تم تحميل قائمة «${preset.name}».`);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.85fr)]">
      {/* Main Wheel & Winner Stage */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 sm:text-xl">
              عجلة الاختيار العادل (دون تكرار)
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              يُختار كل طالب مرة واحدة قبل بدء جولة جديدة لضمان عدالة المشاركة الصفية.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className="rounded-full border border-[#0D5C46]/25 bg-[#0D5C46]/8 px-3 py-1.5 text-[#0D5C46] tabular-nums">
              الجولة {fmt(syncedState.roundNumber)}
            </span>
            <span className="rounded-full border border-[#C8A24B]/40 bg-[#C8A24B]/12 px-3 py-1.5 text-[#7A5B1A] tabular-nums">
              المتبقي {fmt(syncedState.remainingIds.length)} من {fmt(syncedState.students.length)}
            </span>
          </div>
        </div>

        {/* Visual Wheel + Selected Student Display */}
        <div className="mt-6 flex flex-col items-center gap-6">
          <div className="relative flex items-center justify-center">
            {/* Pointer */}
            <div
              aria-hidden="true"
              className="absolute -top-3 z-10 h-0 w-0 border-x-[12px] border-t-[20px] border-x-transparent border-t-[#C8A24B] drop-shadow-xs"
            />
            <svg
              role="img"
              aria-label="عجلة الاختيار العادل للطلاب"
              viewBox="0 0 240 240"
              className={`transition-transform duration-700 ease-out motion-reduce:transition-none ${
                projectorMode ? "h-64 w-64 sm:h-72 sm:w-72" : "h-52 w-52 sm:h-60 sm:w-60"
              }`}
              style={{ transform: `rotate(${spinDegrees}deg)` }}
            >
              <circle cx="120" cy="120" r="114" fill="#F8FAF9" stroke="#C8A24B" strokeWidth="5" />
              {wheelSegments.slice(0, 12).map((seg, idx, arr) => {
                const count = arr.length;
                const startAngle = (idx / count) * Math.PI * 2 - Math.PI / 2;
                const endAngle = ((idx + 1) / count) * Math.PI * 2 - Math.PI / 2;
                const x1 = 120 + 108 * Math.cos(startAngle);
                const y1 = 120 + 108 * Math.sin(startAngle);
                const x2 = 120 + 108 * Math.cos(endAngle);
                const y2 = 120 + 108 * Math.sin(endAngle);
                const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
                const d =
                  count === 1
                    ? "M 120 12 A 108 108 0 1 1 119.99 12 Z"
                    : `M 120 120 L ${x1.toFixed(2)} ${y1.toFixed(2)} A 108 108 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
                const midAngle = (startAngle + endAngle) / 2;
                const tx = 120 + 68 * Math.cos(midAngle);
                const ty = 120 + 68 * Math.sin(midAngle);
                const shortName = seg.name.split(" ")[0] ?? seg.name;
                return (
                  <g key={seg.id}>
                    <path
                      d={d}
                      fill={WHEEL_COLORS[idx % WHEEL_COLORS.length]}
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                    />
                    <text
                      x={tx.toFixed(1)}
                      y={ty.toFixed(1)}
                      fill="#FFFFFF"
                      fontSize={count > 8 ? "9" : "11"}
                      fontWeight="700"
                      textAnchor="middle"
                      dominantBaseline="middle"
                    >
                      {shortName.slice(0, 8)}
                    </text>
                  </g>
                );
              })}
              <circle cx="120" cy="120" r="24" fill="#FFFFFF" stroke="#0D5C46" strokeWidth="4" />
              <circle cx="120" cy="120" r="8" fill="#C8A24B" />
            </svg>
          </div>

          {/* Winner Live Region */}
          <div
            aria-live="polite"
            aria-atomic="true"
            data-testid="fair-picker-result"
            className={`w-full rounded-2xl border-2 px-5 py-4 text-center transition-colors ${
              syncedState.currentPick
                ? "border-[#C8A24B] bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] text-white"
                : "border-dashed border-slate-300 bg-[#F8FAF9] text-slate-600"
            }`}
          >
            {syncedState.currentPick ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  الطالب المختار للمشاركة
                </span>
                <p
                  className={`mt-1 font-black ${
                    projectorMode ? "text-3xl sm:text-5xl" : "text-2xl sm:text-3xl"
                  }`}
                >
                  {syncedState.currentPick.name}
                </p>
              </>
            ) : (
              <p className="text-sm font-bold">
                اضغط «اختيار طالب عشوائي» لبدء الجولة العادلة
              </p>
            )}
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              data-testid="fair-picker-spin-btn"
              onClick={handlePickStudent}
              disabled={isSpinning || syncedState.students.length === 0}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-base font-extrabold text-white shadow-xs transition hover:bg-[#0A4A38] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Shuffle className="h-5 w-5" aria-hidden="true" />
              {syncedState.remainingIds.length === 0
                ? "بدء جولة جديدة واختيار طالب"
                : "اختيار طالب عشوائي"}
            </button>
            <button
              type="button"
              data-testid="fair-picker-reset-btn"
              onClick={handleResetCycle}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              تصفير الدورة
            </button>
            <button
              type="button"
              onClick={() => setShowRosterEditor(prev => !prev)}
              aria-expanded={showRosterEditor}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-[#C8A24B]/50 bg-[#C8A24B]/10 px-4 text-sm font-bold text-[#7A5B1A] transition hover:bg-[#C8A24B]/20"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              تعديل قائمة الطلاب ({fmt(syncedState.students.length)})
            </button>
          </div>
        </div>

        {/* Inline Roster Editor */}
        {showRosterEditor ? (
          <div className="mt-6 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4">
            <label htmlFor={rosterFieldId} className="block text-sm font-bold text-slate-800">
              أسماء الطلاب (اسم في كل سطر — يمكنك إضافة المستوى اختياريًا مثل: أحمد العتيبي | متقدم)
            </label>
            <textarea
              id={rosterFieldId}
              rows={6}
              value={rosterInput}
              onChange={e => setRosterInput(e.target.value)}
              className="mt-2 block w-full rounded-xl border border-slate-300 bg-white p-3 text-base leading-7 text-slate-900"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleApplyRoster}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-sm font-extrabold text-white hover:bg-[#0A4A38]"
              >
                اعتماد القائمة
              </button>
              <button
                type="button"
                onClick={() => setShowRosterEditor(false)}
                className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                إغلاق
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {/* Right Column: Picked History & Saved Presets */}
      <aside className="space-y-5" aria-label="سجل الاختيار والقوائم المحفوظة">
        {/* Picked History */}
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <UserCheck className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            الطلاب المختارون في الجولة الحالية
          </h3>
          {syncedState.pickedHistory.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              لم يُختر أي طالب بعد في هذه الجولة.
            </p>
          ) : (
            <ol className="mt-3 flex flex-wrap gap-2">
              {syncedState.pickedHistory.map((st, idx) => (
                <li
                  key={`${st.id}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-900"
                >
                  <span className="text-xs text-emerald-700 tabular-nums">{fmt(idx + 1)}.</span>
                  <span>{st.name}</span>
                </li>
              ))}
            </ol>
          )}
        </div>

        {/* Save & Load Roster Presets */}
        <div className="rounded-3xl border border-[#C8A24B]/35 bg-white p-5 shadow-xs">
          <h3 className="text-base font-extrabold text-slate-900">
            حفظ قائمة الفصل لاستخدامها لاحقًا
          </h3>
          <div className="mt-3 space-y-3">
            <div>
              <label htmlFor={presetNameId} className="block text-sm font-bold text-slate-800">
                اسم القائمة
              </label>
              <input
                id={presetNameId}
                type="text"
                maxLength={120}
                value={presetName}
                onChange={e => setPresetName(e.target.value)}
                placeholder="مثال: طلاب ثالث ثانوي أ"
                className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
              />
            </div>
            <div>
              <label htmlFor={presetClassId} className="block text-sm font-bold text-slate-800">
                الفصل / المادة (اختياري)
              </label>
              <input
                id={presetClassId}
                type="text"
                maxLength={120}
                value={presetClassName}
                onChange={e => setPresetClassName(e.target.value)}
                placeholder="مثال: رياضيات — الشعبة 2"
                className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
              />
            </div>
            <button
              type="button"
              disabled={savingPreset}
              onClick={() => void handleSaveRosterPreset()}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-sm font-extrabold text-white transition hover:bg-[#0A4A38] disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {savingPreset ? "جارٍ الحفظ..." : "حفظ قائمة الفصل"}
            </button>
          </div>

          {savedPresets.length > 0 ? (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="text-xs font-bold text-slate-600">القوائم المحفوظة:</p>
              <ul className="mt-2 space-y-2">
                {savedPresets.map(preset => (
                  <li key={String(preset.id)}>
                    <button
                      type="button"
                      onClick={() => handleLoadPreset(preset)}
                      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#F8FAF9] px-3 py-2 text-right text-sm font-bold text-slate-800 transition hover:border-[#0D5C46] hover:bg-emerald-50/40"
                    >
                      <span className="truncate">{preset.name}</span>
                      <span className="shrink-0 text-xs text-slate-600 tabular-nums">
                        {formatArabicCount(preset.students.length, "student_male", numeralMode)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

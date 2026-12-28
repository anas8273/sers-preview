import { useEffect, useId, useState } from "react";
import { Pause, Play, Plus, RotateCcw, Timer, Volume2, VolumeX } from "lucide-react";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  computeRingProgress,
  formatTimerClock,
  playWebAudioChime,
  TIMER_PRESETS,
  type TimerMode,
  type TimerPreset,
} from "./class-tools-engine";

interface ClassTimerToolProps {
  projectorMode: boolean;
  numeralMode: NumeralMode;
  soundEnabled: boolean;
  onToggleSound: () => void;
}

const RING_RADIUS = 104;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function ClassTimerTool({
  projectorMode,
  numeralMode,
  soundEnabled,
  onToggleSound,
}: ClassTimerToolProps) {
  const [mode, setMode] = useState<TimerMode>("countdown");
  const [totalSeconds, setTotalSeconds] = useState(300);
  const [remainingSeconds, setRemainingSeconds] = useState(300);
  const [isRunning, setIsRunning] = useState(false);
  const [breakSeconds, setBreakSeconds] = useState(300);
  const [isBreakPhase, setIsBreakPhase] = useState(false);
  const [stationCount, setStationCount] = useState(4);
  const [currentStation, setCurrentStation] = useState(1);
  const [customMinutes, setCustomMinutes] = useState("5");
  const [statusAnnouncement, setStatusAnnouncement] = useState("");

  const customMinId = useId();
  const fmt = (raw: string | number) => formatNumeralString(raw, numeralMode);

  useEffect(() => {
    if (!isRunning) return;
    const id = window.setInterval(() => {
      setRemainingSeconds(prev => {
        if (prev > 1) return prev - 1;

        // Reached 00:00
        if (mode === "pomodoro") {
          const nextIsBreak = !isBreakPhase;
          setIsBreakPhase(nextIsBreak);
          const nextDur = nextIsBreak ? breakSeconds : totalSeconds;
          if (soundEnabled) playWebAudioChime(nextIsBreak ? "complete" : "station");
          setStatusAnnouncement(
            nextIsBreak ? "انتهى وقت التركيز — بدأت الاستراحة القصيرة." : "انتهت الاستراحة — عودة للتركيز.",
          );
          return nextDur;
        }

        if (mode === "stations" && currentStation < stationCount) {
          const nextStation = currentStation + 1;
          setCurrentStation(nextStation);
          if (soundEnabled) playWebAudioChime("station");
          setStatusAnnouncement(`حان وقت الانتقال إلى المحطة رقم ${nextStation}.`);
          return totalSeconds;
        }

        setIsRunning(false);
        if (soundEnabled) playWebAudioChime("complete");
        setStatusAnnouncement("انتهى الوقت المحدّد للنشاط.");
        return 0;
      });
    }, 1000);

    return () => window.clearInterval(id);
  }, [isRunning, mode, isBreakPhase, breakSeconds, totalSeconds, currentStation, stationCount, soundEnabled]);

  const activeDenominator = mode === "pomodoro" && isBreakPhase ? breakSeconds : totalSeconds;
  const progress = computeRingProgress(remainingSeconds, activeDenominator);
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progress);
  const isUrgent = remainingSeconds > 0 && remainingSeconds <= 15;

  function applyPreset(preset: TimerPreset) {
    setIsRunning(false);
    setMode(preset.mode);
    setTotalSeconds(preset.durationSeconds);
    setRemainingSeconds(preset.durationSeconds);
    setBreakSeconds(preset.breakSeconds ?? 300);
    setIsBreakPhase(false);
    setStationCount(preset.stationCount ?? 4);
    setCurrentStation(1);
    setCustomMinutes(String(Math.max(1, Math.round(preset.durationSeconds / 60))));
    setStatusAnnouncement(`تم ضبط المؤقت على ${preset.labelAr}.`);
  }

  function applyCustomMinutes() {
    const mins = Math.min(120, Math.max(1, Number.parseInt(customMinutes, 10) || 5));
    const secs = mins * 60;
    setIsRunning(false);
    setTotalSeconds(secs);
    setRemainingSeconds(secs);
    setIsBreakPhase(false);
    setCurrentStation(1);
    setCustomMinutes(String(mins));
  }

  function handleReset() {
    setIsRunning(false);
    setIsBreakPhase(false);
    setCurrentStation(1);
    setRemainingSeconds(totalSeconds);
    setStatusAnnouncement("تمت إعادة ضبط المؤقت.");
  }

  function handleAddOneMinute() {
    setTotalSeconds(prev => prev + 60);
    setRemainingSeconds(prev => prev + 60);
  }

  const modeTitleAr =
    mode === "pomodoro"
      ? isBreakPhase
        ? "استراحة قصيرة"
        : "جلسة تركيز بومودورو"
      : mode === "stations"
        ? `المحطة ${fmt(currentStation)} من ${fmt(stationCount)}`
        : "مؤقّت الحصة والنشاط";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      {/* Main Visual Ring Timer */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 sm:text-xl">
              مؤقّت الحصة والأنشطة الصفية
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              عدّ تنازلي، بومودورو، وتدوير محطات التعلم التعاوني مع جرس صوتي محلي بلا ملفات خارجية.
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleSound}
            aria-pressed={soundEnabled}
            className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-sm font-bold transition ${
              soundEnabled
                ? "border-[#0D5C46]/30 bg-[#0D5C46]/8 text-[#0D5C46]"
                : "border-slate-300 bg-slate-50 text-slate-600"
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <VolumeX className="h-4 w-4" aria-hidden="true" />
            )}
            {soundEnabled ? "الجرس مفعّل" : "الجرس صامت"}
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="نمط المؤقت">
          {(
            [
              { id: "countdown", label: "عدّ تنازلي" },
              { id: "pomodoro", label: "بومودورو" },
              { id: "stations", label: "محطات تعلم" },
            ] as const
          ).map(item => (
            <button
              key={item.id}
              type="button"
              aria-pressed={mode === item.id}
              onClick={() => {
                setMode(item.id);
                setIsRunning(false);
                setIsBreakPhase(false);
                setCurrentStation(1);
                const defaultSecs = item.id === "pomodoro" ? 1500 : item.id === "stations" ? 360 : 300;
                setTotalSeconds(defaultSecs);
                setRemainingSeconds(defaultSecs);
              }}
              className={`min-h-11 rounded-xl border px-4 text-sm font-extrabold transition ${
                mode === item.id
                  ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                  : "border-slate-200 bg-[#F8FAF9] text-slate-700 hover:border-slate-300"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* SVG Progress Ring */}
        <div className="mt-6 flex flex-col items-center">
          <div className="relative flex items-center justify-center">
            <svg
              role="img"
              aria-label={`الوقت المتبقي ${formatTimerClock(remainingSeconds)}`}
              viewBox="0 0 240 240"
              className={projectorMode ? "h-64 w-64 sm:h-72 sm:w-72" : "h-56 w-56 sm:h-64 sm:w-64"}
            >
              <circle
                cx="120"
                cy="120"
                r={RING_RADIUS}
                fill="none"
                stroke="#E6ECE9"
                strokeWidth="14"
              />
              <circle
                cx="120"
                cy="120"
                r={RING_RADIUS}
                fill="none"
                stroke={isUrgent ? "#BE123C" : isBreakPhase ? "#C8A24B" : "#0D5C46"}
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                transform="rotate(-90 120 120)"
                className="transition-[stroke-dashoffset] duration-500 ease-linear motion-reduce:transition-none"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-xs font-bold text-slate-600">{modeTitleAr}</span>
              <span
                data-testid="class-timer-clock"
                dir="ltr"
                className={`mt-1 font-black tabular-nums tracking-tight ${
                  isUrgent ? "text-rose-700" : "text-slate-950"
                } ${projectorMode ? "text-5xl sm:text-6xl" : "text-4xl sm:text-5xl"}`}
              >
                {fmt(formatTimerClock(remainingSeconds))}
              </span>
            </div>
          </div>

          {/* Live announcement for assistive technology */}
          <p aria-live="polite" className="mt-2 min-h-6 text-sm font-bold text-[#0D5C46]">
            {statusAnnouncement}
          </p>

          {/* Controls */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              data-testid="class-timer-toggle-btn"
              onClick={() => setIsRunning(prev => !prev)}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-base font-extrabold text-white transition hover:bg-[#0A4A38]"
            >
              {isRunning ? (
                <>
                  <Pause className="h-5 w-5" aria-hidden="true" />
                  إيقاف مؤقت
                </>
              ) : (
                <>
                  <Play className="h-5 w-5" aria-hidden="true" />
                  {remainingSeconds === 0 ? "إعادة البدء" : "بدء المؤقّت"}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleAddOneMinute}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#C8A24B]/50 bg-[#C8A24B]/12 px-4 text-sm font-extrabold text-[#7A5B1A] transition hover:bg-[#C8A24B]/20"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              دقيقة إضافية
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              إعادة ضبط
            </button>
          </div>
        </div>
      </section>

      {/* Presets & Custom Duration */}
      <aside className="space-y-5" aria-label="إعدادات المؤقت السريعة">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Timer className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            قوالب زمنية جاهزة للحصة
          </h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            {TIMER_PRESETS.map(preset => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className="flex min-h-11 items-center justify-between rounded-xl border border-slate-200 bg-[#F8FAF9] px-3.5 py-2 text-right text-sm font-bold text-slate-800 transition hover:border-[#0D5C46] hover:bg-emerald-50/40"
              >
                <span>{preset.labelAr}</span>
                <span dir="ltr" className="text-xs font-extrabold text-[#0D5C46] tabular-nums">
                  {fmt(formatTimerClock(preset.durationSeconds))}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-3xl border border-[#C8A24B]/35 bg-white p-5 shadow-xs">
          <label htmlFor={customMinId} className="block text-sm font-extrabold text-slate-900">
            مدة مخصّصة (بالدقائق)
          </label>
          <div className="mt-2 flex items-center gap-2">
            <input
              id={customMinId}
              type="number"
              inputMode="numeric"
              min={1}
              max={120}
              value={customMinutes}
              onChange={e => setCustomMinutes(e.target.value)}
              className="min-h-11 w-28 rounded-xl border border-slate-300 px-3 text-base font-bold tabular-nums"
            />
            <button
              type="button"
              onClick={applyCustomMinutes}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-[#0D5C46] px-4 text-sm font-extrabold text-white hover:bg-[#0A4A38]"
            >
              تطبيق المدة
            </button>
          </div>

          <button
            type="button"
            onClick={() => playWebAudioChime("complete")}
            className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-[#F8FAF9] px-4 text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            <Volume2 className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            تجربة نغمة الجرس الصفي
          </button>
        </div>
      </aside>
    </div>
  );
}

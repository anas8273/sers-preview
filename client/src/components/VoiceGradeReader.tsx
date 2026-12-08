import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Square, Volume2, Gauge } from "lucide-react";

export interface VoiceGradeRow {
  id?: string;
  label: string;
  score: number | null;
}

export interface VoiceGradeReaderProps {
  rows: VoiceGradeRow[];
  maxScore?: number;
  activeIndex?: number | null;
  onActiveIndexChange?: (index: number | null) => void;
  title?: string;
  showRowStrip?: boolean;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;

function pickArabicVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  const voices = synth.getVoices();
  if (!voices.length) return null;
  return (
    voices.find(v => v.lang.toLowerCase() === "ar-sa") ??
    voices.find(v => v.lang.toLowerCase().startsWith("ar")) ??
    null
  );
}

export default function VoiceGradeReader({
  rows,
  maxScore,
  activeIndex: controlledIndex,
  onActiveIndexChange,
  title = "القارئ الصوتي للدرجات (مراجعة نور بدون إجهاد بصري)",
  showRowStrip = true,
}: VoiceGradeReaderProps) {
  const [internalIndex, setInternalIndex] = useState<number | null>(null);
  const [status, setStatus] = useState<"idle" | "playing" | "paused">("idle");
  const [rate, setRate] = useState<number>(1);
  const statusRef = useRef<"idle" | "playing" | "paused">("idle");
  const rateRef = useRef<number>(1);
  const rowsRef = useRef<VoiceGradeRow[]>(rows);
  const currentIdxRef = useRef<number>(0);
  const utteranceTokenRef = useRef<number>(0);

  const isSupported =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";

  const activeIndex = controlledIndex !== undefined ? controlledIndex : internalIndex;

  const setActive = useCallback(
    (idx: number | null) => {
      setInternalIndex(idx);
      onActiveIndexChange?.(idx);
    },
    [onActiveIndexChange],
  );

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    rateRef.current = rate;
  }, [rate]);

  const stopReading = useCallback(() => {
    utteranceTokenRef.current += 1;
    statusRef.current = "idle";
    setStatus("idle");
    currentIdxRef.current = 0;
    setActive(null);
    if (isSupported) {
      window.speechSynthesis.cancel();
    }
  }, [isSupported, setActive]);

  useEffect(() => {
    if (rows.length === 0 && statusRef.current !== "idle") {
      stopReading();
    } else if (activeIndex !== null && activeIndex >= rows.length) {
      stopReading();
    }
  }, [rows.length, activeIndex, stopReading]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const speakAtIndex = useCallback(
    (index: number) => {
      if (!isSupported) return;
      const list = rowsRef.current;
      if (index < 0 || index >= list.length) {
        stopReading();
        return;
      }

      const row = list[index];
      const token = ++utteranceTokenRef.current;
      currentIdxRef.current = index;
      setActive(index);

      const scoreText =
        row.score !== null && Number.isFinite(row.score)
          ? maxScore
            ? `الدرجة ${row.score} من ${maxScore}`
            : `الدرجة ${row.score}`
          : "بدون درجة مسجلة";
      const spokenText = `${row.label}، ${scoreText}`;

      const utterance = new SpeechSynthesisUtterance(spokenText);
      utterance.lang = "ar-SA";
      utterance.rate = rateRef.current;
      const arVoice = pickArabicVoice(window.speechSynthesis);
      if (arVoice) utterance.voice = arVoice;

      utterance.onend = () => {
        if (utteranceTokenRef.current !== token || statusRef.current !== "playing") return;
        const nextIdx = index + 1;
        if (nextIdx < rowsRef.current.length) {
          speakAtIndex(nextIdx);
        } else {
          stopReading();
        }
      };

      utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
        if (utteranceTokenRef.current !== token) return;
        if (event?.error === "canceled" || event?.error === "interrupted") return;
        if (statusRef.current === "playing") {
          stopReading();
        }
      };

      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    },
    [isSupported, maxScore, setActive, stopReading],
  );

  const handlePlayOrResume = () => {
    if (!isSupported || rows.length === 0) return;
    if (status === "paused") {
      statusRef.current = "playing";
      setStatus("playing");
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      } else {
        speakAtIndex(currentIdxRef.current);
      }
      return;
    }
    statusRef.current = "playing";
    setStatus("playing");
    const startIdx = activeIndex !== null && activeIndex >= 0 && activeIndex < rows.length ? activeIndex : 0;
    speakAtIndex(startIdx);
  };

  const handlePause = () => {
    if (!isSupported || status !== "playing") return;
    statusRef.current = "paused";
    setStatus("paused");
    window.speechSynthesis.pause();
  };

  const validCount = useMemo(
    () => rows.filter(r => r.label.trim() || r.score !== null).length,
    [rows],
  );

  const currentRow = activeIndex !== null && rows[activeIndex] ? rows[activeIndex] : null;

  return (
    <div
      dir="rtl"
      className="rounded-2xl border border-teal-200 bg-gradient-to-l from-teal-50/80 via-white to-emerald-50/50 p-3.5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
            <Volume2 className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-xs font-extrabold text-slate-900">{title}</h3>
            <p className="text-[11px] text-slate-600">
              {isSupported
                ? `يقرأ ${validCount} سجل بالتتابع بصوت عربي (ar-SA) لتدقيق الرصد دون إجهاد العين`
                : "المتصفح الحالي لا يدعم ميزة القراءة الصوتية (Web Speech Synthesis)"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {status === "playing" ? (
            <button
              type="button"
              onClick={handlePause}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
            >
              <Pause className="h-3.5 w-3.5" />
              إيقاف مؤقت
            </button>
          ) : (
            <button
              type="button"
              onClick={handlePlayOrResume}
              disabled={!isSupported || rows.length === 0}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {status === "paused" ? "استئناف القراءة" : "تشغيل القراءة الصوتية"}
            </button>
          )}

          <button
            type="button"
            onClick={stopReading}
            disabled={status === "idle"}
            className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Square className="h-3 w-3" />
            إيقاف
          </button>

          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2 py-1">
            <Gauge className="h-3.5 w-3.5 text-slate-500" />
            {SPEED_OPTIONS.map(opt => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  rateRef.current = opt;
                  setRate(opt);
                }}
                className={`rounded-lg px-1.5 py-0.5 text-[11px] font-bold transition ${
                  rate === opt
                    ? "bg-teal-700 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {opt}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {currentRow && activeIndex !== null && (
        <div
          aria-live="polite"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-300 bg-teal-700 px-3.5 py-2 text-xs text-white"
        >
          <div className="flex items-center gap-2 font-bold">
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/20 px-1.5 text-[11px]">
              {activeIndex + 1} / {rows.length}
            </span>
            <span>يُقرأ الآن: {currentRow.label}</span>
          </div>
          <span className="rounded-lg bg-amber-300 px-2.5 py-0.5 font-black text-slate-950">
            {currentRow.score !== null
              ? `${currentRow.score}${maxScore ? ` / ${maxScore}` : ""}`
              : "بدون درجة"}
          </span>
        </div>
      )}

      {showRowStrip && rows.length > 0 && (
        <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
          {rows.slice(0, 40).map((row, idx) => {
            const isCurrent = activeIndex === idx;
            return (
              <button
                key={row.id ?? `${row.label}-${idx}`}
                type="button"
                onClick={() => {
                  if (!isSupported) return;
                  statusRef.current = "playing";
                  setStatus("playing");
                  speakAtIndex(idx);
                }}
                className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                  isCurrent
                    ? "border-teal-600 bg-teal-600 text-white shadow-xs"
                    : "border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:bg-teal-50"
                }`}
              >
                <span>{row.label}</span>
                <span className={`mr-1.5 ${isCurrent ? "text-amber-200" : "text-teal-700"}`}>
                  {row.score !== null ? row.score : "—"}
                </span>
              </button>
            );
          })}
          {rows.length > 40 && (
            <span className="inline-flex shrink-0 items-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-600">
              +{rows.length - 40} سجل إضافي (تستمر القراءة تلقائياً)
            </span>
          )}
        </div>
      )}
    </div>
  );
}

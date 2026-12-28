/**
 * SERS v8.1-S9 (`VIS-08, 23` + `LOG-15`) — Offline Bell & Staff Room TV Screen (`/kiosk/:token`)
 *
 * Full-bleed high-contrast TV/Smartboard signage (`dir="rtl"`, luxury Diriyah dark emerald & gold aesthetic):
 * - 100% offline-resilient via IndexedDB (`sers-kiosk-offline-v1` + memory fallback)
 * - 100% offline synthesized WebAudio school bell, Adhan alert, and SAFE-DRILL evacuation chimes (zero MP3 CDN)
 * - 3-stage Complex Mode (`ابتدائي / متوسط / ثانوي`) header badges (`KS-09`)
 * - Giant live Saudi clock (`Asia/Riyadh`), active period countdown (`MM:SS`), Saudi city Adhan badge (`KS-10`)
 * - Today's Fair Waiting Board (`جدول الانتظار اليومي`), Today's Duties, and pauseable announcements ticker
 * - Full-screen high-contrast `SAFE-DRILL` Emergency Evacuation Override banner + live elapsed timer
 * - Mobile / Tablet / TV responsive with `0` horizontal overflow on `1440 / 768 / 390`
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRoute } from "wouter";
import {
  AlertTriangle,
  Bell,
  BellRing,
  Building2,
  Clock,
  Maximize2,
  Minimize2,
  MoonStar,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  BELL_SCHEDULE_MODE_LABELS_AR,
  COMPLEX_STAGE_LABELS_AR,
  WAITING_ESCALATION_TIER_LABELS_AR,
  type ComplexStageKey,
  type KioskWaitingBoardItem,
  type PublicKioskSnapshot,
} from "@shared/sch-timing-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  computeKioskClockState,
  formatElapsedTimer,
  loadKioskOfflineSnapshot,
  playOfflineBellChime,
  saveKioskOfflineSnapshot,
  shouldTriggerBellChime,
  type KioskClockState,
} from "@/components/timing/kiosk-offline-engine";

const WAITING_COUNT_FORMS: ArabicCountForms = {
  one: "حصة انتظار واحدة",
  singular: "حصة انتظار",
  dual: "حصتا انتظار",
  plural: "حصص انتظار",
  accusativeSingular: "حصة انتظار",
  zero: "لا توجد حصص انتظار",
};

const DUTY_COUNT_FORMS: ArabicCountForms = {
  one: "مناوبة واحدة",
  singular: "مناوبة",
  dual: "مناوبتان",
  plural: "مناوبات",
  accusativeSingular: "مناوبةً",
  zero: "لا توجد مناوبات مسجلة",
};

const WAITING_STATUS_LABELS_AR: Readonly<Record<string, string>> = Object.freeze({
  assigned: "مُسند",
  accepted: "مقبول",
  declined: "معتذر",
  reassigned_after_exit: "بديل بعد استئذان",
  completed: "منفّذ",
  cancelled: "ملغى",
});

function formatKioskDigits(value: string | number, mode: NumeralMode): string {
  return formatNumeralString(value, mode, { smartPreserve: false });
}

function getTierBadgeStyle(tier: KioskWaitingBoardItem["escalationTier"]): string {
  switch (tier) {
    case "tier1_free_teacher":
      return "border-emerald-400/40 bg-emerald-500/20 text-emerald-100";
    case "tier2_activity_admin_backup":
      return "border-amber-400/45 bg-amber-500/20 text-amber-100";
    case "tier3_class_merge_vp":
      return "border-rose-400/50 bg-rose-500/25 text-rose-100";
    default:
      return "border-white/20 bg-white/10 text-white";
  }
}

function getShortTierLabelAr(tier: KioskWaitingBoardItem["escalationTier"]): string {
  switch (tier) {
    case "tier1_free_teacher":
      return "المستوى 1 · انتظار عادل";
    case "tier2_activity_admin_backup":
      return "المستوى 2 · مساندة";
    case "tier3_class_merge_vp":
      return "المستوى 3 · دمج / وكيل";
    default:
      return WAITING_ESCALATION_TIER_LABELS_AR[tier] ?? "تغطية انتظار";
  }
}

function computeElapsedEvacuationSeconds(startedAtIso: string, nowMs: number): number {
  const startMs = Date.parse(startedAtIso);
  if (!Number.isFinite(startMs)) return 0;
  return Math.max(0, Math.floor((nowMs - startMs) / 1000));
}

export interface KioskDisplayViewProps {
  snapshot: PublicKioskSnapshot;
  nowMs?: number;
  isOfflineCache?: boolean;
  offlineSavedAtIso?: string | null;
  numeralMode?: NumeralMode;
  onNumeralModeChange?: (mode: NumeralMode) => void;
  isMuted?: boolean;
  onToggleMute?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onTestChime?: () => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

/**
 * Pure SSR-safe & TV/Tablet/Mobile responsive presentation view for `/kiosk/:token`.
 * Exported separately so Vitest SSR tests can verify normal, offline, 3-stage complex,
 * and `SAFE-DRILL` emergency evacuation override states deterministically.
 */
export function KioskDisplayView({
  snapshot,
  nowMs,
  isOfflineCache = false,
  offlineSavedAtIso = null,
  numeralMode: controlledNumeralMode,
  onNumeralModeChange,
  isMuted = false,
  onToggleMute,
  isFullscreen = false,
  onToggleFullscreen,
  onTestChime,
  onRefresh,
  isRefreshing = false,
}: KioskDisplayViewProps) {
  const [localNumeralMode, setLocalNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [tickerPaused, setTickerPaused] = useState(false);
  const [activeTickerIndex, setActiveTickerIndex] = useState(0);

  const numeralMode = controlledNumeralMode ?? localNumeralMode;
  const handleNumeralChange = onNumeralModeChange ?? setLocalNumeralMode;

  const effectiveNowMs = nowMs ?? Date.now();
  const clockState: KioskClockState = useMemo(
    () => computeKioskClockState(snapshot.bellProfile, snapshot.adhan, effectiveNowMs),
    [snapshot.bellProfile, snapshot.adhan, effectiveNowMs],
  );

  const emergencyDrill = snapshot.activeEmergencyDrill;
  const evacuationElapsedSec = emergencyDrill
    ? computeElapsedEvacuationSeconds(emergencyDrill.startedAtIso, effectiveNowMs)
    : 0;

  const tickerMessages = useMemo(() => {
    const clean = (snapshot.tickerMessagesAr ?? []).map((m) => m.trim()).filter(Boolean);
    if (clean.length > 0) return clean;
    return [
      `أهلاً بمنسوبي ${snapshot.schoolNameAr} — نظام الجرس وشاشة الانتظار العادل يعمل بكفاءة محلية عالية.`,
      `مواقيت الصلاة اليوم لمدينة ${snapshot.adhan.cityNameAr}: الظهر ${snapshot.adhan.dhuhrTime} · العصر ${snapshot.adhan.asrTime}.`,
    ];
  }, [snapshot.tickerMessagesAr, snapshot.schoolNameAr, snapshot.adhan.cityNameAr, snapshot.adhan.dhuhrTime, snapshot.adhan.asrTime]);

  // Gently cycle ticker messages every 8 seconds unless paused or user prefers reduced motion
  useEffect(() => {
    if (tickerPaused || tickerMessages.length <= 1) return;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const timer = setInterval(() => {
      setActiveTickerIndex((prev) => (prev + 1) % tickerMessages.length);
    }, 8000);
    return () => clearInterval(timer);
  }, [tickerPaused, tickerMessages.length]);

  const stagesEnabled: ComplexStageKey[] =
    snapshot.complexStagesEnabled && snapshot.complexStagesEnabled.length > 0
      ? snapshot.complexStagesEnabled
      : [snapshot.bellProfile.stageKey];
  const isComplexMode = stagesEnabled.length > 1;
  const bellModeLabelAr =
    BELL_SCHEDULE_MODE_LABELS_AR[snapshot.bellProfile.mode] ?? snapshot.bellProfile.nameAr;

  const phaseStyle =
    clockState.phase === "prayer"
      ? "border-amber-300/60 bg-amber-400/20 text-amber-100"
      : clockState.phase === "break"
        ? "border-sky-300/50 bg-sky-400/20 text-sky-100"
        : clockState.phase === "dismissed"
          ? "border-slate-300/40 bg-slate-400/20 text-slate-100"
          : "border-[#D4AF37]/60 bg-[#D4AF37]/20 text-[#F8E7A6]";

  const lastSyncLabel = useMemo(() => {
    const rawIso = isOfflineCache ? offlineSavedAtIso ?? snapshot.syncedAtIso : snapshot.syncedAtIso;
    const parsed = Date.parse(rawIso);
    if (!Number.isFinite(parsed)) return snapshot.dateIso;
    const shifted = new Date(parsed + 180 * 60_000);
    const hh = String(shifted.getUTCHours()).padStart(2, "0");
    const mm = String(shifted.getUTCMinutes()).padStart(2, "0");
    return formatKioskDigits(`${hh}:${mm}`, numeralMode);
  }, [isOfflineCache, offlineSavedAtIso, snapshot.syncedAtIso, snapshot.dateIso, numeralMode]);

  return (
    <div
      dir="rtl"
      lang="ar"
      data-kiosk-offline={isOfflineCache ? "true" : "false"}
      data-kiosk-emergency={emergencyDrill ? "true" : "false"}
      className="min-h-screen w-full max-w-full overflow-x-clip bg-gradient-to-br from-[#041B18] via-[#072C26] to-[#0B3D35] text-white selection:bg-[#D4AF37] selection:text-[#041B18]"
    >
      {/* Full-Screen High-Contrast SAFE-DRILL Emergency Evacuation Override Banner */}
      {emergencyDrill && (
        <section
          role="alert"
          aria-live="assertive"
          aria-label="تنبيه طوارئ وإخلاء فوري SAFE-DRILL"
          className="relative z-40 border-b-4 border-amber-300 bg-gradient-to-r from-[#8B0000] via-[#B91C1C] to-[#991B1B] px-4 py-6 text-white shadow-2xl sm:px-6 lg:px-10"
        >
          <div className="mx-auto max-w-7xl space-y-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex min-w-0 items-start gap-3.5">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border-2 border-amber-300 bg-amber-400/20 text-amber-200">
                  <ShieldAlert className="h-8 w-8" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-300 px-3 py-1 text-xs font-black text-red-950">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      وضع الطوارئ والإخلاء الفوري · SAFE-DRILL
                    </span>
                    <span className="rounded-full border border-white/30 bg-white/10 px-3 py-1 text-xs font-bold text-white">
                      {emergencyDrill.drillTypeLabelAr}
                    </span>
                  </div>
                  <h2 className="text-balance text-2xl font-black tracking-tight text-white sm:text-3xl lg:text-4xl">
                    تنبيه إخلاء فوري — يُرجى التوجه بهدوء ونظام إلى نقطة التجمع
                  </h2>
                </div>
              </div>

              {/* Live Evacuation Elapsed Timer */}
              <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl border-2 border-amber-300/80 bg-black/40 px-6 py-3 text-center">
                <span className="text-xs font-bold text-amber-200">الزمن المنقضي للإخلاء</span>
                <bdi
                  dir="ltr"
                  className="font-mono text-3xl font-black tabular-nums tracking-wider text-amber-300 sm:text-4xl"
                >
                  {formatKioskDigits(formatElapsedTimer(evacuationElapsedSec), numeralMode)}
                </bdi>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="min-w-0 rounded-2xl border border-amber-300/50 bg-black/30 p-4">
                <p className="text-xs font-bold text-amber-200">نقطة التجمع المعتمدة</p>
                <p className="mt-1 text-lg font-black text-white sm:text-xl">
                  {emergencyDrill.assemblyPointAr}
                </p>
              </div>
              <div className="min-w-0 rounded-2xl border border-white/25 bg-black/25 p-4">
                <p className="text-xs font-bold text-amber-200">تعليمات الإخلاء والسلامة</p>
                <p className="mt-1 text-sm font-bold leading-relaxed text-white/95 sm:text-base">
                  {emergencyDrill.instructionsAr}
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Top School Signage Header */}
      <header className="border-b border-[#D4AF37]/25 bg-[#041F1B]/85 px-4 py-4 backdrop-blur-md sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* School & Complex Identity */}
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#D4AF37]/45 bg-gradient-to-br from-[#D4AF37]/25 to-[#0D5C46]/50 text-[#F3D97D]">
              <Building2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-balance text-xl font-black text-white sm:text-2xl lg:text-3xl">
                  {snapshot.schoolNameAr}
                </h1>
                <span className="rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3 py-0.5 text-xs font-bold text-[#F3D97D]">
                  {snapshot.displayNameAr || "شاشة غرفة المعلمين والجرس الذكي"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-100/90">
                <span className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-bold">
                  <Bell className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
                  {bellModeLabelAr}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-semibold">
                  <bdi dir="ltr">{formatKioskDigits(snapshot.dateIso, numeralMode)}</bdi>
                </span>

                {/* 3-Stage Complex Mode Indicator (`KS-09`) */}
                {isComplexMode ? (
                  <div
                    role="group"
                    aria-label="مراحل المجمع المدرسي"
                    className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2 py-0.5"
                  >
                    <span className="px-1 text-[11px] font-black text-[#F3D97D]">
                      وضع المجمع المدرسي:
                    </span>
                    {stagesEnabled.map((stage) => {
                      const isCurrent = stage === snapshot.bellProfile.stageKey;
                      return (
                        <span
                          key={stage}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                            isCurrent
                              ? "bg-[#D4AF37] text-[#1A1404]"
                              : "bg-white/10 text-emerald-100"
                          }`}
                        >
                          {COMPLEX_STAGE_LABELS_AR[stage]}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <span className="rounded-lg border border-emerald-400/25 bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-100">
                    {COMPLEX_STAGE_LABELS_AR[snapshot.bellProfile.stageKey]}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Kiosk Controls & Online/Offline Status */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Live Online / Offline Badge (`LOG-15`) */}
            <div
              role="status"
              aria-live="polite"
              className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-black ${
                isOfflineCache
                  ? "border-amber-300/70 bg-amber-500/25 text-amber-100"
                  : "border-emerald-400/45 bg-emerald-500/20 text-emerald-100"
              }`}
            >
              {isOfflineCache ? (
                <>
                  <WifiOff className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>وضع العمل المحلي بلا إنترنت</span>
                  <span className="text-[11px] font-semibold text-amber-200/90">
                    (مزامنة {lastSyncLabel})
                  </span>
                </>
              ) : (
                <>
                  <Wifi className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                  <span>متصل ومزامَن حياً</span>
                  <span className="text-[11px] font-semibold text-emerald-200/85">
                    ({lastSyncLabel})
                  </span>
                </>
              )}
            </div>

            <NumeralModeToggle
              value={numeralMode}
              onChange={handleNumeralChange}
              tone="dark"
            />

            <button
              type="button"
              aria-pressed={isMuted}
              onClick={onToggleMute}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4 text-rose-300" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              )}
              <span>{isMuted ? "الصوت مكتوم" : "صوت الجرس مفعّل"}</span>
            </button>

            <button
              type="button"
              onClick={onTestChime}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#D4AF37]/45 bg-[#D4AF37]/15 px-3 text-xs font-bold text-[#F8E7A6] transition hover:bg-[#D4AF37]/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              <BellRing className="h-4 w-4" aria-hidden="true" />
              <span>تجربة الجرس</span>
            </button>

            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={isRefreshing}
                aria-label="تحديث بيانات الشاشة"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/15 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
              >
                <RefreshCw
                  className={`h-4 w-4 ${isRefreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                  aria-hidden="true"
                />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? "إنهاء ملء الشاشة" : "تفعيل ملء الشاشة"}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {isFullscreen ? "إنهاء ملء الشاشة" : "ملء الشاشة"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main TV / Smartboard Signage Grid */}
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Column 1: Giant Saudi Live Clock, Active Period Countdown & City Adhan (`KS-10`) */}
          <section
            aria-label="الساعة الحية والعد التنازلي للجرس وأذان المدينة"
            className="min-w-0 space-y-5 lg:col-span-5"
          >
            {/* Giant Clock + Countdown Card */}
            <div className="rounded-3xl border border-[#D4AF37]/35 bg-gradient-to-b from-[#08352E]/95 to-[#05231E]/95 p-5 shadow-xl sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-200">
                  <Clock className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
                  توقيت المملكة العربية السعودية
                </span>
                <span className={`rounded-full border px-3 py-1 text-xs font-black ${phaseStyle}`}>
                  {clockState.phaseLabelAr}
                </span>
              </div>

              {/* Giant Live Clock */}
              <div className="mt-4 text-center">
                <bdi
                  dir="ltr"
                  data-testid="kiosk-live-clock"
                  className="block font-mono text-5xl font-black tabular-nums tracking-tight text-white sm:text-6xl xl:text-7xl"
                >
                  {formatKioskDigits(clockState.saudiTimeHHMMSS, numeralMode)}
                </bdi>
              </div>

              {/* Active Period Countdown + Progress Bar */}
              <div className="mt-5 rounded-2xl border border-white/15 bg-black/25 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-emerald-200/90">
                      {clockState.currentEvent ? "الوقت المتبقي على الجرس" : "الحالة الزمنية"}
                    </p>
                    <p className="mt-0.5 text-base font-black text-white sm:text-lg">
                      {clockState.currentEvent?.labelAr ?? clockState.phaseLabelAr}
                    </p>
                  </div>
                  <bdi
                    dir="ltr"
                    data-testid="kiosk-countdown"
                    className="font-mono text-3xl font-black tabular-nums text-[#F3D97D] sm:text-4xl"
                  >
                    {formatKioskDigits(clockState.countdownMMSS, numeralMode)}
                  </bdi>
                </div>

                {/* Progress Bar */}
                <div
                  role="progressbar"
                  aria-label="نسبة انقضاء الفترة الحالية"
                  aria-valuenow={clockState.progressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="mt-3 h-3 w-full overflow-hidden rounded-full bg-white/10"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-l from-[#D4AF37] to-emerald-400 transition-[width] duration-500"
                    style={{ width: `${clockState.progressPercent}%` }}
                  />
                </div>

                {clockState.nextEvent && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-xs text-emerald-100/90">
                    <span className="font-bold">
                      الجرس القادم: <strong className="text-white">{clockState.nextEvent.labelAr}</strong>
                    </span>
                    <bdi dir="ltr" className="font-mono font-bold text-[#F3D97D]">
                      {formatKioskDigits(clockState.nextEvent.startTime, numeralMode)}
                    </bdi>
                  </div>
                )}
              </div>
            </div>

            {/* Saudi City Adhan Prayer Badge (`KS-10`) */}
            <div
              data-testid="kiosk-adhan-card"
              className={`rounded-3xl border p-5 shadow-lg ${
                clockState.activeAdhanAlert
                  ? "border-amber-300 bg-gradient-to-br from-amber-600/35 to-[#08352E] text-white"
                  : "border-[#D4AF37]/30 bg-[#072B25]/90 text-white"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MoonStar className="h-5 w-5 text-[#F3D97D]" aria-hidden="true" />
                  <h2 className="text-base font-black text-white">
                    مواقيت الأذان — مدينة {snapshot.adhan.cityNameAr}
                  </h2>
                </div>
                <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-100">
                  {snapshot.adhan.regionAr}
                </span>
              </div>

              {clockState.activeAdhanAlert && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-3 rounded-xl border border-amber-300/70 bg-amber-400/20 px-3.5 py-2 text-xs font-black text-amber-100"
                >
                  حان الآن موعد {clockState.activeAdhanAlert.labelAr} حسب توقيت{" "}
                  {clockState.activeAdhanAlert.cityNameAr}
                </div>
              )}

              <div className="mt-3.5 grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-white/15 bg-black/25 p-3 text-center">
                  <p className="text-xs font-bold text-emerald-200">أذان الظهر</p>
                  <bdi
                    dir="ltr"
                    className="mt-1 block font-mono text-2xl font-black tabular-nums text-[#F3D97D]"
                  >
                    {formatKioskDigits(snapshot.adhan.dhuhrTime, numeralMode)}
                  </bdi>
                </div>
                <div className="rounded-2xl border border-white/15 bg-black/25 p-3 text-center">
                  <p className="text-xs font-bold text-emerald-200">أذان العصر</p>
                  <bdi
                    dir="ltr"
                    className="mt-1 block font-mono text-2xl font-black tabular-nums text-emerald-200"
                  >
                    {formatKioskDigits(snapshot.adhan.asrTime, numeralMode)}
                  </bdi>
                </div>
              </div>
            </div>

            {/* Compact Daily Bell Timeline */}
            <div className="rounded-3xl border border-white/15 bg-[#062621]/90 p-5 shadow-lg">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-black text-[#F3D97D]">
                  جدول الجرس اليومي ({snapshot.bellProfile.nameAr})
                </h2>
                <span className="text-[11px] font-bold text-emerald-200/80">
                  {formatKioskDigits(snapshot.bellProfile.periods.length, numeralMode)} فترات
                </span>
              </div>
              <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {snapshot.bellProfile.periods.map((period) => {
                  const isActive =
                    clockState.currentEvent?.startTime === period.startTime &&
                    clockState.currentEvent?.labelAr === period.labelAr;
                  return (
                    <li
                      key={`${period.order}-${period.startTime}`}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                        isActive
                          ? "border-[#D4AF37] bg-[#D4AF37]/20 font-black text-white"
                          : "border-white/10 bg-white/5 text-emerald-100/90"
                      }`}
                    >
                      <span className="min-w-0 truncate">{period.labelAr}</span>
                      <bdi dir="ltr" className="shrink-0 font-mono text-[11px] text-[#F3D97D]">
                        {formatKioskDigits(`${period.startTime}–${period.endTime}`, numeralMode)}
                      </bdi>
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>

          {/* Column 2: Today's Fair Waiting Board (`جدول الانتظار اليومي`) + Today's Duties */}
          <section
            aria-label="جدول الانتظار اليومي وجدول المناوبات"
            className="min-w-0 space-y-5 lg:col-span-7"
          >
            {/* Fair Waiting Board */}
            <div className="rounded-3xl border border-[#D4AF37]/30 bg-[#062621]/90 p-5 shadow-xl sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#D4AF37]/20 text-[#F3D97D]">
                    <Users className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white sm:text-xl">
                      جدول الانتظار اليومي
                    </h2>
                    <p className="text-xs text-emerald-200/85">
                      تغطية عادلة فورية للحصص الشاغرة دون كشف بيانات حساسة
                    </p>
                  </div>
                </div>
                <span className="rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3.5 py-1 text-xs font-black text-[#F8E7A6]">
                  {formatArabicCount(snapshot.waitingBoard.length, WAITING_COUNT_FORMS, numeralMode)}
                </span>
              </div>

              {snapshot.waitingBoard.length === 0 ? (
                <div className="mt-5 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-6 text-center">
                  <p className="text-base font-black text-emerald-100">
                    لا توجد حصص انتظار مسجّلة اليوم
                  </p>
                  <p className="mt-1 text-xs text-emerald-200/80">
                    جميع الحصص الدراسية منتظمة ومغطاة بالكامل بحمد الله.
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {snapshot.waitingBoard.map((item, idx) => (
                    <article
                      key={`${item.periodIndex}-${item.classLabel}-${idx}`}
                      className="flex flex-col gap-2.5 rounded-2xl border border-white/15 bg-white/[0.06] p-3.5 transition hover:border-[#D4AF37]/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#F8E7A6]">
                          <span className="text-[10px] font-bold">حصة</span>
                          <span className="text-lg font-black leading-none tabular-nums">
                            {formatKioskDigits(item.periodIndex, numeralMode)}
                          </span>
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-black text-white">
                              الفصل {formatKioskDigits(item.classLabel, numeralMode)}
                            </span>
                            <span className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-bold text-emerald-100">
                              {item.subjectName}
                            </span>
                          </div>
                          <p className="text-xs text-emerald-200/90">
                            المعلم المنتظر:{" "}
                            <strong className="text-[#F8E7A6]">{item.assignedTeacherName}</strong>
                            {item.absentTeacherName ? (
                              <span className="text-emerald-200/75">
                                {" "}
                                · بدلاً عن: {item.absentTeacherName}
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                        <span
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${getTierBadgeStyle(item.escalationTier)}`}
                        >
                          {getShortTierLabelAr(item.escalationTier)}
                        </span>
                        <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-bold text-white">
                          {WAITING_STATUS_LABELS_AR[item.status] ?? item.status}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            {/* Today's Duty & Supervision Roster */}
            <aside
              aria-label="جدول المناوبة والإشراف اليومي"
              className="rounded-3xl border border-white/15 bg-[#062621]/90 p-5 shadow-lg"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                <h2 className="text-base font-black text-white">
                  جدول المناوبة والإشراف اليومي
                </h2>
                <span className="text-xs font-bold text-emerald-200/85">
                  {formatArabicCount(snapshot.todayDuties.length, DUTY_COUNT_FORMS, numeralMode)}
                </span>
              </div>

              {snapshot.todayDuties.length === 0 ? (
                <p className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-emerald-200/80">
                  لم تُسجّل مناوبات نشطة لهذا اليوم بعد.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {snapshot.todayDuties.map((duty, idx) => (
                    <div
                      key={`${duty.dutyKind}-${duty.staffName}-${idx}`}
                      className="min-w-0 rounded-2xl border border-white/15 bg-white/[0.06] p-3"
                    >
                      <p className="text-[11px] font-bold text-[#F3D97D]">
                        {duty.dutyKindLabelAr}
                      </p>
                      <p className="mt-1 text-sm font-black text-white">{duty.staffName}</p>
                      <p className="mt-0.5 text-xs text-emerald-200/80">
                        الموقع: {duty.zoneLabelAr}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </aside>
          </section>
        </div>
      </main>

      {/* Scrolling Announcements Ticker (`footer` with WCAG 2.2.2 Pause/Resume button) */}
      <footer className="mt-4 border-t border-[#D4AF37]/30 bg-[#031815]/95 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="shrink-0 rounded-lg bg-[#D4AF37] px-2.5 py-1 text-xs font-black text-[#1A1404]">
              تنويهات اليوم
            </span>
            <p
              role="status"
              aria-live="off"
              className="min-w-0 flex-1 text-pretty text-sm font-bold text-emerald-50"
            >
              {tickerMessages[activeTickerIndex % tickerMessages.length]}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {tickerMessages.length > 1 && (
              <button
                type="button"
                onClick={() => setTickerPaused((prev) => !prev)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
              >
                {tickerPaused ? (
                  <>
                    <Play className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
                    <span>تشغيل الشريط</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5 text-[#D4AF37]" aria-hidden="true" />
                    <span>إيقاف الشريط</span>
                  </>
                )}
              </button>
            )}
            <span className="text-[11px] font-semibold text-emerald-200/75">
              منصة سيرس SERS · جرس محلي بلا إنترنت
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function KioskDisplayPage() {
  const [, params] = useRoute("/kiosk/:token");
  const token = (params?.token ?? "").trim();

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [cachedSnapshot, setCachedSnapshot] = useState<PublicKioskSnapshot | null>(null);
  const [cachedSavedAtIso, setCachedSavedAtIso] = useState<string | null>(null);
  const [cacheHydrated, setCacheHydrated] = useState(false);

  const prevClockStateRef = useRef<KioskClockState | null>(null);
  const firedBoundariesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    document.title = "شاشة الجرس والانتظار العادل | منصة سيرس SERS";
  }, []);

  // Hydrate offline IndexedDB cache immediately so even a cold offline reload works
  useEffect(() => {
    let active = true;
    if (!token) {
      setCacheHydrated(true);
      return;
    }
    void loadKioskOfflineSnapshot(token).then((record) => {
      if (!active) return;
      if (record) {
        setCachedSnapshot(record.snapshot);
        setCachedSavedAtIso(record.savedAtIso);
      }
      setCacheHydrated(true);
    });
    return () => {
      active = false;
    };
  }, [token]);

  // Listen to browser online/offline transitions
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Track native Fullscreen API state
  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  // Live 1-second local clock tick (never stops when offline!)
  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const snapshotQuery = trpc.schTiming.getPublicKioskSnapshot.useQuery(
    { token },
    {
      enabled: token.length >= 6 && browserOnline,
      retry: 1,
      refetchInterval: browserOnline ? 20_000 : false,
      refetchOnWindowFocus: true,
    },
  );

  // Persist every fresh online snapshot into IndexedDB (`sers-kiosk-offline-v1`)
  useEffect(() => {
    const fresh = snapshotQuery.data;
    if (!fresh || !token) return;
    setCachedSnapshot(fresh);
    void saveKioskOfflineSnapshot(token, fresh).then((rec) => {
      setCachedSavedAtIso(rec.savedAtIso);
    });
  }, [snapshotQuery.data, token]);

  const activeSnapshot: PublicKioskSnapshot | null = snapshotQuery.data ?? cachedSnapshot;
  const isOfflineCache = Boolean(
    activeSnapshot && (!browserOnline || snapshotQuery.isError || !snapshotQuery.data),
  );

  // Offline Bell / Adhan / Evacuation boundary trigger loop (WebAudio API, exact once per boundary)
  useEffect(() => {
    if (!activeSnapshot) return;
    const nextState = computeKioskClockState(
      activeSnapshot.bellProfile,
      activeSnapshot.adhan,
      nowMs,
    );
    const drill = activeSnapshot.activeEmergencyDrill;
    const decision = shouldTriggerBellChime(
      prevClockStateRef.current,
      nextState,
      firedBoundariesRef.current,
      {
        isMuted,
        isEvacuationActive: Boolean(drill),
        evacuationKey: drill ? `evacuation|${drill.drillId}|${drill.startedAtIso}` : undefined,
      },
    );
    prevClockStateRef.current = nextState;

    if (decision.trigger && decision.kind) {
      playOfflineBellChime(decision.kind);
    }
  }, [activeSnapshot, nowMs, isMuted]);

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const handleTestChime = useCallback(() => {
    if (!activeSnapshot) {
      playOfflineBellChime("period");
      return;
    }
    playOfflineBellChime(activeSnapshot.activeEmergencyDrill ? "evacuation" : "period");
  }, [activeSnapshot]);

  const handleRefresh = useCallback(() => {
    if (browserOnline) {
      void snapshotQuery.refetch();
    }
  }, [browserOnline, snapshotQuery]);

  if (!activeSnapshot && (snapshotQuery.isLoading || !cacheHydrated)) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#041B18] px-4 py-12 text-white"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-[#D4AF37]/30 border-t-[#D4AF37] motion-reduce:animate-none" />
          <p className="text-sm font-bold text-emerald-100">
            جارٍ تهيئة شاشة الجرس والانتظار العادل...
          </p>
        </div>
      </main>
    );
  }

  if (!activeSnapshot) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#041B18] px-4 py-12 text-white"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-[#D4AF37]/40 bg-[#072B25] p-6 text-center shadow-xl">
          <WifiOff className="mx-auto h-10 w-10 text-amber-300" aria-hidden="true" />
          <h1 className="text-lg font-black text-white">تعذّر الاتصال بشاشة العرض</h1>
          <p className="text-xs leading-6 text-emerald-100/85">
            {snapshotQuery.error?.message ||
              "رمز شاشة الجرس غير صحيح أو لا توجد نسخة محلية مخزّنة مسبقاً في هذا المتصفح. يُرجى التحقق من الرابط من لوحة التوقيت والانتظار."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <KioskDisplayView
      snapshot={activeSnapshot}
      nowMs={nowMs}
      isOfflineCache={isOfflineCache}
      offlineSavedAtIso={cachedSavedAtIso}
      numeralMode={numeralMode}
      onNumeralModeChange={setNumeralMode}
      isMuted={isMuted}
      onToggleMute={() => setIsMuted((m) => !m)}
      isFullscreen={isFullscreen}
      onToggleFullscreen={handleToggleFullscreen}
      onTestChime={handleTestChime}
      onRefresh={handleRefresh}
      isRefreshing={snapshotQuery.isFetching}
    />
  );
}

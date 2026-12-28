/**
 * SERS v8.1-S9 (`VIS-08, 23` + `LOG-15`) — 100% Offline Kiosk Bell, Countdown, WebAudio & IndexedDB Engine
 *
 * Strictly IndexedDB (`sers-kiosk-offline-v1` with in-memory fallback) for offline resilience,
 * zero external audio CDN dependencies (synthesizes school bell, Adhan alert, and evacuation chimes via WebAudio API),
 * and 100% SSR / headless-safe.
 */

import type {
  BellPeriodItem,
  BellScheduleMode,
  ComplexStageKey,
  PublicKioskSnapshot,
  SaudiCityPrayerTimesResult,
} from "@shared/sch-timing-contracts";

export type OfflineBellChimeKind = "period" | "adhan" | "evacuation";

export type KioskClockPhase =
  | "pre_school"
  | "assembly"
  | "period"
  | "break"
  | "prayer"
  | "exam"
  | "dismissed";

export type KioskStageKey = ComplexStageKey;

export interface KioskBellPeriodItem {
  order?: number;
  index?: number;
  periodIndex?: number | null;
  kind?: BellPeriodItem["kind"] | string;
  labelAr: string;
  startTime: string; // "HH:MM" or "HH:MM:SS"
  endTime: string; // "HH:MM" or "HH:MM:SS"
  durationMinutes?: number;
  stageKey?: ComplexStageKey;
  chimeKind?: BellPeriodItem["chimeKind"];
  isMuted?: boolean;
}

export interface KioskBellProfileInput {
  id?: number | string;
  nameAr: string;
  mode: BellScheduleMode | string;
  stageKey?: ComplexStageKey;
  periods: readonly KioskBellPeriodItem[];
}

export interface KioskAdhanInput {
  cityId?: string;
  cityNameAr: string;
  regionAr?: string;
  dhuhrTime: string; // "HH:MM"
  asrTime: string; // "HH:MM"
  enabled?: boolean;
}

export type KioskOfflineSnapshotPayload = PublicKioskSnapshot;

export interface KioskOfflineSnapshotRecord {
  token: string;
  savedAtIso: string;
  snapshot: PublicKioskSnapshot;
}

export type { PublicKioskSnapshot, SaudiCityPrayerTimesResult };

export interface KioskAdhanStatus {
  prayer: "dhuhr" | "asr";
  labelAr: string;
  timeHHMM: string;
  cityNameAr: string;
  isNow: boolean;
  secondsUntil: number;
}

export interface KioskNextEventInfo {
  labelAr: string;
  kind: string;
  startTime: string;
  endTime: string;
  startsInSeconds: number;
  chimeKind: OfflineBellChimeKind;
}

export interface KioskClockState {
  dateIso: string;
  saudiTimeHHMMSS: string;
  saudiTimeHHMM: string;
  nowSecondsOfDay: number;
  phase: KioskClockPhase;
  phaseLabelAr: string;
  currentEvent: KioskBellPeriodItem | null;
  nextEvent: KioskNextEventInfo | null;
  countdownSeconds: number;
  countdownMMSS: string;
  progressPercent: number;
  activeAdhanAlert: KioskAdhanStatus | null;
  nextAdhan: KioskAdhanStatus | null;
  boundaryKey: string | null;
  boundaryChimeKind: OfflineBellChimeKind | null;
  secondsIntoCurrentEvent: number | null;
}

export interface ComputeClockOptions {
  /** Minutes east of UTC. Defaults to 180 (Asia/Riyadh, UTC+03:00 — no DST). */
  utcOffsetMinutes?: number;
  /** Duration in seconds that an Adhan alert remains highlighted as active (default 120s). */
  adhanAlertWindowSeconds?: number;
}

export const SAUDI_UTC_OFFSET_MINUTES = 180;
export const KIOSK_OFFLINE_DB_NAME = "sers-kiosk-offline-v1";
export const KIOSK_OFFLINE_DB_VERSION = 1;
export const KIOSK_OFFLINE_STORE_NAME = "kiosk_snapshots";

/** Pads a non-negative integer to at least 2 ASCII digits. */
function pad2(n: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  return safe < 10 ? `0${safe}` : String(safe);
}

/** Converts Arabic-Indic digits in a time string to Western ASCII digits. */
function normalizeTimeDigits(raw: string): string {
  return raw
    .trim()
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * Parses `"HH:MM"` or `"HH:MM:SS"` into seconds since midnight `[0, 86400]`.
 * Returns `null` for malformed inputs.
 */
export function parseTimeToSeconds(timeStr: string | null | undefined): number | null {
  if (!timeStr) return null;
  const normalized = normalizeTimeDigits(timeStr);
  const match = normalized.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);
  const seconds = match[3] ? Number.parseInt(match[3], 10) : 0;
  if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds;
}

/** Formats seconds into exact `MM:SS` (e.g. `05:30`, `45:00`, `125:00`). */
export function formatCountdownMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

/** Formats elapsed seconds (e.g. for SAFE-DRILL evacuation timer) as `MM:SS` or `HH:MM:SS`. */
export function formatElapsedTimer(elapsedSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

/** Extracts Saudi wall-clock components (`dateIso`, `HH:MM:SS`, `secondsOfDay`) deterministically without host TZ drift. */
export function extractSaudiWallClock(
  now: Date | number | string = new Date(),
  utcOffsetMinutes: number = SAUDI_UTC_OFFSET_MINUTES,
): { dateIso: string; hhmmss: string; hhmm: string; secondsOfDay: number } {
  const dateObj = now instanceof Date ? now : new Date(now);
  const ms = Number.isFinite(dateObj.getTime()) ? dateObj.getTime() : Date.now();
  const shifted = new Date(ms + utcOffsetMinutes * 60_000);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const seconds = shifted.getUTCSeconds();
  return {
    dateIso: `${year}-${month}-${day}`,
    hhmmss: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
    hhmm: `${pad2(hours)}:${pad2(minutes)}`,
    secondsOfDay: hours * 3600 + minutes * 60 + seconds,
  };
}

function classifyPeriodKind(item: KioskBellPeriodItem, profileMode: string): KioskClockPhase {
  const kind = (item.kind ?? "").toLowerCase();
  const label = item.labelAr ?? "";
  if (kind === "prayer" || label.includes("صلاة") || label.includes("أذان")) {
    return "prayer";
  }
  if (kind === "break" || kind === "recess" || label.includes("فسحة") || label.includes("استراحة")) {
    return "break";
  }
  if (kind === "assembly" || kind === "arrival_duty" || label.includes("اصطفاف") || label.includes("طابور")) {
    return "assembly";
  }
  if (kind === "dismissal" || label.includes("انصراف")) {
    return "dismissed";
  }
  if (kind === "exam_session" || kind === "exam_warning" || profileMode === "exam") {
    return "exam";
  }
  return "period";
}

function chimeKindForPhase(phase: KioskClockPhase): OfflineBellChimeKind {
  if (phase === "prayer") return "adhan";
  return "period";
}

interface NormalizedBellEvent {
  item: KioskBellPeriodItem;
  startSec: number;
  endSec: number;
  phase: KioskClockPhase;
}

/**
 * Pure offline bell & countdown engine (`LOG-15`).
 * Computes current phase (pre-school, assembly, period, break, prayer, exam, dismissed),
 * exact `MM:SS` countdown, next bell event, Saudi city Adhan alert, and deterministic boundary key.
 */
export function computeKioskClockState(
  bellProfile: KioskBellProfileInput | null | undefined,
  adhan: KioskAdhanInput | null | undefined,
  now: Date | number | string = new Date(),
  options: ComputeClockOptions = {},
): KioskClockState {
  const utcOffsetMinutes = options.utcOffsetMinutes ?? SAUDI_UTC_OFFSET_MINUTES;
  const adhanAlertWindowSeconds = options.adhanAlertWindowSeconds ?? 120;
  const clock = extractSaudiWallClock(now, utcOffsetMinutes);

  const normalizedEvents: NormalizedBellEvent[] = (bellProfile?.periods ?? [])
    .map((item) => {
      const startSec = parseTimeToSeconds(item.startTime);
      const endSec = parseTimeToSeconds(item.endTime);
      if (startSec === null || endSec === null || endSec <= startSec) return null;
      return {
        item,
        startSec,
        endSec,
        phase: classifyPeriodKind(item, bellProfile?.mode ?? "winter"),
      };
    })
    .filter((entry): entry is NormalizedBellEvent => entry !== null)
    .sort((a, b) => a.startSec - b.startSec);

  // Compute Adhan prayer statuses (Dhuhr & Asr)
  const adhanEnabled = Boolean(adhan && adhan.enabled !== false);
  const adhanEntries: KioskAdhanStatus[] = [];
  if (adhanEnabled && adhan) {
    const dhuhrSec = parseTimeToSeconds(adhan.dhuhrTime);
    if (dhuhrSec !== null) {
      const diff = dhuhrSec - clock.secondsOfDay;
      const isNow = clock.secondsOfDay >= dhuhrSec && clock.secondsOfDay < dhuhrSec + adhanAlertWindowSeconds;
      adhanEntries.push({
        prayer: "dhuhr",
        labelAr: "أذان الظهر",
        timeHHMM: adhan.dhuhrTime.slice(0, 5),
        cityNameAr: adhan.cityNameAr,
        isNow,
        secondsUntil: Math.max(0, diff),
      });
    }
    const asrSec = parseTimeToSeconds(adhan.asrTime);
    if (asrSec !== null) {
      const diff = asrSec - clock.secondsOfDay;
      const isNow = clock.secondsOfDay >= asrSec && clock.secondsOfDay < asrSec + adhanAlertWindowSeconds;
      adhanEntries.push({
        prayer: "asr",
        labelAr: "أذان العصر",
        timeHHMM: adhan.asrTime.slice(0, 5),
        cityNameAr: adhan.cityNameAr,
        isNow,
        secondsUntil: Math.max(0, diff),
      });
    }
  }

  const activeAdhanAlert = adhanEntries.find((e) => e.isNow) ?? null;
  const nextAdhan =
    adhanEntries
      .filter((e) => !e.isNow && e.secondsUntil > 0)
      .sort((a, b) => a.secondsUntil - b.secondsUntil)[0] ?? null;

  if (normalizedEvents.length === 0) {
    if (activeAdhanAlert) {
      return {
        dateIso: clock.dateIso,
        saudiTimeHHMMSS: clock.hhmmss,
        saudiTimeHHMM: clock.hhmm,
        nowSecondsOfDay: clock.secondsOfDay,
        phase: "prayer",
        phaseLabelAr: `${activeAdhanAlert.labelAr} — ${activeAdhanAlert.cityNameAr}`,
        currentEvent: null,
        nextEvent: null,
        countdownSeconds: 0,
        countdownMMSS: "00:00",
        progressPercent: 100,
        activeAdhanAlert,
        nextAdhan,
        boundaryKey: `${clock.dateIso}|adhan|${activeAdhanAlert.prayer}|${activeAdhanAlert.timeHHMM}`,
        boundaryChimeKind: "adhan",
        secondsIntoCurrentEvent: 0,
      };
    }
    return {
      dateIso: clock.dateIso,
      saudiTimeHHMMSS: clock.hhmmss,
      saudiTimeHHMM: clock.hhmm,
      nowSecondsOfDay: clock.secondsOfDay,
      phase: "pre_school",
      phaseLabelAr: "بانتظار تفعيل جدول الجرس",
      currentEvent: null,
      nextEvent: null,
      countdownSeconds: 0,
      countdownMMSS: "00:00",
      progressPercent: 0,
      activeAdhanAlert: null,
      nextAdhan,
      boundaryKey: null,
      boundaryChimeKind: null,
      secondsIntoCurrentEvent: null,
    };
  }

  const firstEvent = normalizedEvents[0];
  const lastEvent = normalizedEvents[normalizedEvents.length - 1];

  // Check if currently inside an event
  const activeIdx = normalizedEvents.findIndex(
    (ev) => clock.secondsOfDay >= ev.startSec && clock.secondsOfDay < ev.endSec,
  );

  if (activeIdx >= 0) {
    const active = normalizedEvents[activeIdx];
    const upcoming = normalizedEvents[activeIdx + 1] ?? null;
    const totalDuration = Math.max(1, active.endSec - active.startSec);
    const elapsed = clock.secondsOfDay - active.startSec;
    const remaining = Math.max(0, active.endSec - clock.secondsOfDay);
    const progressPercent = Math.min(100, Math.max(0, Math.round((elapsed / totalDuration) * 100)));

    const isAdhanPriority = Boolean(activeAdhanAlert);
    const effectivePhase: KioskClockPhase = isAdhanPriority ? "prayer" : active.phase;
    const effectiveLabel = isAdhanPriority
      ? `${activeAdhanAlert!.labelAr} — ${activeAdhanAlert!.cityNameAr}`
      : active.item.labelAr;
    const boundaryKey = isAdhanPriority
      ? `${clock.dateIso}|adhan|${activeAdhanAlert!.prayer}|${activeAdhanAlert!.timeHHMM}`
      : `${clock.dateIso}|${active.phase}|${active.item.startTime}|${active.item.labelAr}`;
    const itemChime = active.item.chimeKind;
    const boundaryChimeKind: OfflineBellChimeKind | null = isAdhanPriority
      ? "adhan"
      : itemChime === "none"
        ? null
        : itemChime === "adhan" || itemChime === "evacuation" || itemChime === "period"
          ? itemChime
          : chimeKindForPhase(active.phase);

    return {
      dateIso: clock.dateIso,
      saudiTimeHHMMSS: clock.hhmmss,
      saudiTimeHHMM: clock.hhmm,
      nowSecondsOfDay: clock.secondsOfDay,
      phase: effectivePhase,
      phaseLabelAr: effectiveLabel,
      currentEvent: active.item,
      nextEvent: upcoming
        ? {
            labelAr: upcoming.item.labelAr,
            kind: upcoming.phase,
            startTime: upcoming.item.startTime.slice(0, 5),
            endTime: upcoming.item.endTime.slice(0, 5),
            startsInSeconds: Math.max(0, upcoming.startSec - clock.secondsOfDay),
            chimeKind: chimeKindForPhase(upcoming.phase),
          }
        : {
            labelAr: "انصراف نهاية الدوام",
            kind: "dismissed",
            startTime: active.item.endTime.slice(0, 5),
            endTime: active.item.endTime.slice(0, 5),
            startsInSeconds: remaining,
            chimeKind: "period",
          },
      countdownSeconds: remaining,
      countdownMMSS: formatCountdownMMSS(remaining),
      progressPercent,
      activeAdhanAlert,
      nextAdhan,
      boundaryKey,
      boundaryChimeKind,
      secondsIntoCurrentEvent: elapsed,
    };
  }

  // Before first event of the day
  if (clock.secondsOfDay < firstEvent.startSec) {
    const waitSeconds = firstEvent.startSec - clock.secondsOfDay;
    return {
      dateIso: clock.dateIso,
      saudiTimeHHMMSS: clock.hhmmss,
      saudiTimeHHMM: clock.hhmm,
      nowSecondsOfDay: clock.secondsOfDay,
      phase: activeAdhanAlert ? "prayer" : "pre_school",
      phaseLabelAr: activeAdhanAlert
        ? `${activeAdhanAlert.labelAr} — ${activeAdhanAlert.cityNameAr}`
        : "قبل بداية الدوام المدرسي",
      currentEvent: null,
      nextEvent: {
        labelAr: firstEvent.item.labelAr,
        kind: firstEvent.phase,
        startTime: firstEvent.item.startTime.slice(0, 5),
        endTime: firstEvent.item.endTime.slice(0, 5),
        startsInSeconds: waitSeconds,
        chimeKind: chimeKindForPhase(firstEvent.phase),
      },
      countdownSeconds: waitSeconds,
      countdownMMSS: formatCountdownMMSS(waitSeconds),
      progressPercent: 0,
      activeAdhanAlert,
      nextAdhan,
      boundaryKey: activeAdhanAlert
        ? `${clock.dateIso}|adhan|${activeAdhanAlert.prayer}|${activeAdhanAlert.timeHHMM}`
        : null,
      boundaryChimeKind: activeAdhanAlert ? "adhan" : null,
      secondsIntoCurrentEvent: null,
    };
  }

  // Between two events (short transition gap)
  const nextScheduled = normalizedEvents.find((ev) => ev.startSec > clock.secondsOfDay);
  if (nextScheduled) {
    const gapSeconds = nextScheduled.startSec - clock.secondsOfDay;
    return {
      dateIso: clock.dateIso,
      saudiTimeHHMMSS: clock.hhmmss,
      saudiTimeHHMM: clock.hhmm,
      nowSecondsOfDay: clock.secondsOfDay,
      phase: activeAdhanAlert ? "prayer" : "break",
      phaseLabelAr: activeAdhanAlert
        ? `${activeAdhanAlert.labelAr} — ${activeAdhanAlert.cityNameAr}`
        : "فترة انتقال بين الحصص",
      currentEvent: null,
      nextEvent: {
        labelAr: nextScheduled.item.labelAr,
        kind: nextScheduled.phase,
        startTime: nextScheduled.item.startTime.slice(0, 5),
        endTime: nextScheduled.item.endTime.slice(0, 5),
        startsInSeconds: gapSeconds,
        chimeKind: chimeKindForPhase(nextScheduled.phase),
      },
      countdownSeconds: gapSeconds,
      countdownMMSS: formatCountdownMMSS(gapSeconds),
      progressPercent: 0,
      activeAdhanAlert,
      nextAdhan,
      boundaryKey: activeAdhanAlert
        ? `${clock.dateIso}|adhan|${activeAdhanAlert.prayer}|${activeAdhanAlert.timeHHMM}`
        : `${clock.dateIso}|transition|before|${nextScheduled.item.startTime}`,
      boundaryChimeKind: activeAdhanAlert ? "adhan" : "period",
      secondsIntoCurrentEvent: null,
    };
  }

  // After last event of the day -> dismissed
  const secondsSinceDismissal = Math.max(0, clock.secondsOfDay - lastEvent.endSec);
  return {
    dateIso: clock.dateIso,
    saudiTimeHHMMSS: clock.hhmmss,
    saudiTimeHHMM: clock.hhmm,
    nowSecondsOfDay: clock.secondsOfDay,
    phase: activeAdhanAlert ? "prayer" : "dismissed",
    phaseLabelAr: activeAdhanAlert
      ? `${activeAdhanAlert.labelAr} — ${activeAdhanAlert.cityNameAr}`
      : "انتهى الدوام المدرسي — انصراف آمن",
    currentEvent: null,
    nextEvent: null,
    countdownSeconds: 0,
    countdownMMSS: "00:00",
    progressPercent: 100,
    activeAdhanAlert,
    nextAdhan,
    boundaryKey: activeAdhanAlert
      ? `${clock.dateIso}|adhan|${activeAdhanAlert.prayer}|${activeAdhanAlert.timeHHMM}`
      : `${clock.dateIso}|dismissed|${lastEvent.item.endTime}`,
    boundaryChimeKind: activeAdhanAlert ? "adhan" : "period",
    secondsIntoCurrentEvent: secondsSinceDismissal,
  };
}

export interface ChimeTriggerResult {
  trigger: boolean;
  kind: OfflineBellChimeKind | null;
  boundaryKey: string | null;
}

/**
 * Pure boundary deduplication guard (`LOG-15`).
 * Guarantees each bell/Adhan/evacuation boundary chimes EXACTLY ONCE and never spams across 1s ticks.
 */
export function shouldTriggerBellChime(
  prevState: KioskClockState | null,
  nextState: KioskClockState,
  firedBoundaryKeys: Set<string>,
  options: { isEvacuationActive?: boolean; isMuted?: boolean; evacuationKey?: string } = {},
): ChimeTriggerResult {
  if (options.isMuted) {
    return { trigger: false, kind: null, boundaryKey: null };
  }

  if (options.isEvacuationActive) {
    const evacKey = options.evacuationKey ?? `${nextState.dateIso}|evacuation|active`;
    if (!firedBoundaryKeys.has(evacKey)) {
      firedBoundaryKeys.add(evacKey);
      return { trigger: true, kind: "evacuation", boundaryKey: evacKey };
    }
    return { trigger: false, kind: null, boundaryKey: null };
  }

  if (!nextState.boundaryKey || !nextState.boundaryChimeKind) {
    return { trigger: false, kind: null, boundaryKey: null };
  }

  if (nextState.currentEvent?.isMuted && nextState.boundaryChimeKind !== "adhan") {
    return { trigger: false, kind: null, boundaryKey: null };
  }

  if (firedBoundaryKeys.has(nextState.boundaryKey)) {
    return { trigger: false, kind: null, boundaryKey: null };
  }

  // Trigger on transition from a previous state, OR on exact boundary second (t === 0) on initial tick
  const transitioned =
    prevState !== null
      ? prevState.boundaryKey !== nextState.boundaryKey
      : nextState.secondsIntoCurrentEvent === 0 || Boolean(nextState.activeAdhanAlert?.isNow);

  if (!transitioned) {
    return { trigger: false, kind: null, boundaryKey: null };
  }

  firedBoundaryKeys.add(nextState.boundaryKey);
  return {
    trigger: true,
    kind: nextState.boundaryChimeKind,
    boundaryKey: nextState.boundaryKey,
  };
}

// ============================================================================
// Synthesized 100% Offline WebAudio Bell & Adhan Chime (Zero External CDN/MP3)
// ============================================================================

let sharedAudioContext: AudioContext | null = null;

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Synthesizes an offline school bell, Adhan alert chime, or emergency evacuation tone
 * using native WebAudio API oscillators. 100% offline, zero external MP3 downloads,
 * safe no-op in SSR / Node / headless environments.
 */
export function playOfflineBellChime(kind: OfflineBellChimeKind): boolean {
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return false;

  try {
    if (!sharedAudioContext || sharedAudioContext.state === "closed") {
      sharedAudioContext = new AudioCtx();
    }
    const ctx = sharedAudioContext;
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      void ctx.resume().catch(() => {
        // Ignore browser autoplay policy rejection until first user gesture
      });
    }

    const baseTime = ctx.currentTime + 0.02;

    const scheduleNote = (
      freqHz: number,
      startOffsetSec: number,
      durationSec: number,
      gainPeak: number,
      waveform: OscillatorType,
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = waveform;
      osc.frequency.setValueAtTime(freqHz, baseTime + startOffsetSec);

      gain.gain.setValueAtTime(0.0001, baseTime + startOffsetSec);
      gain.gain.exponentialRampToValueAtTime(gainPeak, baseTime + startOffsetSec + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, baseTime + startOffsetSec + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(baseTime + startOffsetSec);
      osc.stop(baseTime + startOffsetSec + durationSec + 0.04);
    };

    if (kind === "period") {
      // Pleasant Westminster-style 4-tone school bell chime (C5 -> E5 -> G5 -> C6)
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        scheduleNote(freq, idx * 0.24, 0.72, 0.16, "triangle");
        scheduleNote(freq * 2, idx * 0.24, 0.35, 0.04, "sine");
      });
      return true;
    }

    if (kind === "adhan") {
      // Calm, dignified Hijaz-inspired harmonic alert chime (D5 -> Eb5 -> F#5 -> G5)
      const notes = [587.33, 622.25, 739.99, 783.99];
      notes.forEach((freq, idx) => {
        scheduleNote(freq, idx * 0.38, 0.95, 0.14, "sine");
      });
      return true;
    }

    // "evacuation": Clear high-priority alternating safety alert cadence (3 pulses)
    for (let pulse = 0; pulse < 3; pulse++) {
      const offset = pulse * 0.52;
      scheduleNote(880, offset, 0.22, 0.22, "sawtooth");
      scheduleNote(659.25, offset + 0.24, 0.22, 0.2, "sawtooth");
    }
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// IndexedDB Offline Snapshot Store (`sers-kiosk-offline-v1` + Memory Fallback)
// Uses IndexedDB exclusively with safe SSR/in-memory fallback!
// ============================================================================

const memorySnapshotStore = new Map<string, KioskOfflineSnapshotRecord>();

function hasIndexedDb(): boolean {
  return typeof globalThis !== "undefined" && typeof globalThis.indexedDB !== "undefined";
}

function openKioskOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error("INDEXEDDB_UNAVAILABLE"));
      return;
    }
    try {
      const request = globalThis.indexedDB.open(KIOSK_OFFLINE_DB_NAME, KIOSK_OFFLINE_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(KIOSK_OFFLINE_STORE_NAME)) {
          db.createObjectStore(KIOSK_OFFLINE_STORE_NAME, { keyPath: "token" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("INDEXEDDB_OPEN_FAILED"));
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Persists a kiosk snapshot into IndexedDB (`sers-kiosk-offline-v1`) with transparent
 * in-memory fallback for SSR / headless / restricted environments.
 */
export async function saveKioskOfflineSnapshot(
  token: string,
  snapshot: KioskOfflineSnapshotPayload,
): Promise<KioskOfflineSnapshotRecord> {
  const cleanToken = token.trim();
  const record: KioskOfflineSnapshotRecord = {
    token: cleanToken,
    savedAtIso: new Date().toISOString(),
    snapshot,
  };
  memorySnapshotStore.set(cleanToken, record);

  if (!hasIndexedDb()) {
    return record;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openKioskOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(KIOSK_OFFLINE_STORE_NAME, "readwrite");
      const store = tx.objectStore(KIOSK_OFFLINE_STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("INDEXEDDB_WRITE_FAILED"));
      tx.onabort = () => reject(tx.error ?? new Error("INDEXEDDB_WRITE_ABORTED"));
    });
  } catch {
    // Graceful fallback to memory store — never crash offline kiosk rendering
  } finally {
    db?.close();
  }

  return record;
}

/**
 * Loads the most recent offline snapshot for `token` from IndexedDB (`sers-kiosk-offline-v1`),
 * transparently falling back to the in-memory store when IndexedDB is unavailable.
 */
export async function loadKioskOfflineSnapshot(
  token: string,
): Promise<KioskOfflineSnapshotRecord | null> {
  const cleanToken = token.trim();
  if (!cleanToken) return null;

  if (hasIndexedDb()) {
    let db: IDBDatabase | null = null;
    try {
      db = await openKioskOfflineDb();
      const fromDb = await new Promise<KioskOfflineSnapshotRecord | null>((resolve, reject) => {
        const tx = db!.transaction(KIOSK_OFFLINE_STORE_NAME, "readonly");
        const store = tx.objectStore(KIOSK_OFFLINE_STORE_NAME);
        const req = store.get(cleanToken);
        req.onsuccess = () => resolve((req.result as KioskOfflineSnapshotRecord | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error("INDEXEDDB_READ_FAILED"));
      });
      if (fromDb) {
        memorySnapshotStore.set(cleanToken, fromDb);
        return fromDb;
      }
    } catch {
      // Fall through to memory store
    } finally {
      db?.close();
    }
  }

  return memorySnapshotStore.get(cleanToken) ?? null;
}

/** Clears cached offline kiosk snapshot(s) from IndexedDB and memory fallback. */
export async function clearKioskOfflineSnapshot(token?: string): Promise<void> {
  if (token) {
    memorySnapshotStore.delete(token.trim());
  } else {
    memorySnapshotStore.clear();
  }

  if (!hasIndexedDb()) return;

  let db: IDBDatabase | null = null;
  try {
    db = await openKioskOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(KIOSK_OFFLINE_STORE_NAME, "readwrite");
      const store = tx.objectStore(KIOSK_OFFLINE_STORE_NAME);
      if (token) {
        store.delete(token.trim());
      } else {
        store.clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("INDEXEDDB_CLEAR_FAILED"));
    });
  } catch {
    // Ignore cleanup errors in restricted environments
  } finally {
    db?.close();
  }
}

// ============================================================================
// Privacy-Preserving Voter Identifier Hashing (`C-06` Staff QR Vote)
// ============================================================================

/**
 * Normalizes a staff voter identifier (employee code / email / mobile suffix) and
 * produces a deterministic SHA-256 hex digest scoped to the poll token so raw PII
 * never needs to be persisted on the client or stored raw in poll votes.
 */
export async function hashStaffVoterIdentifier(
  rawIdentifier: string,
  pollToken: string,
): Promise<string> {
  const normalized = normalizeTimeDigits(rawIdentifier)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  const salted = `sers-staff-vote-v1::${pollToken.trim()}::${normalized}`;

  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    try {
      const bytes = new TextEncoder().encode(salted);
      const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      // Fallback below
    }
  }

  // Deterministic 64-hex pure-JS fallback when WebCrypto subtle is unavailable (e.g. non-HTTPS dev HTTP)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < salted.length; i++) {
    const ch = salted.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ ((ch << 3) ^ i), 0x27d4eb2f) >>> 0;
  }
  const part = (n: number) => n.toString(16).padStart(8, "0");
  return `${part(h1)}${part(h2)}${part(h3)}${part(h4)}${part(h1 ^ h3)}${part(h2 ^ h4)}${part(h1 ^ h4)}${part(h2 ^ h3)}`;
}

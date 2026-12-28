/**
 * SERS v8.0-S5 (M-08) — Guided role tours: pure engine + per-user persistence.
 *
 * Lightweight, dependency-free. Kept React-free so it is unit-testable in the
 * Node Vitest environment (`client/src/components/tours/tour-engine.test.ts`).
 *
 * Storage alignment (S3 convention):
 *   - Signed-in users persist tour completion inside the encrypted per-user
 *     `privateLocalStorage` vault whenever it is unlocked.
 *   - Guests (e.g. `/demo`) or locked states fall back cleanly to `sessionStorage`
 *     (ephemeral session-scoped fallback, never touching raw `localStorage`).
 */
import { privateLocalStorage } from "@/lib/private-browser-storage";

export const TOUR_STORAGE_PREFIX = "sers:tour:v1" as const;
/** M-08: every role tour must be completable in ~30 seconds. */
export const TOUR_TARGET_DURATION_MS = 30_000;
export const TOUR_MAX_STEPS = 6;

export interface TourStep {
  readonly id: string;
  /** Value of the `data-tour` attribute on the highlighted element (when `selector` is omitted). */
  readonly target: string;
  /** Optional explicit CSS selector (e.g. `[data-testid="workspace-nav-work"]`) for app-wide tours. */
  readonly selector?: string;
  readonly titleAr: string;
  readonly bodyAr: string;
}

export interface TourDefinition {
  readonly id: string;
  readonly titleAr: string;
  readonly steps: readonly TourStep[];
}

export type TourOutcome = "completed" | "skipped";

export interface TourState {
  readonly index: number;
  readonly total: number;
  readonly finished: TourOutcome | null;
}

export type TourAction =
  | { type: "next" }
  | { type: "prev" }
  | { type: "skip" }
  | { type: "goto"; index: number };

export function initialTourState(tour: TourDefinition): TourState {
  return { index: 0, total: tour.steps.length, finished: tour.steps.length === 0 ? "completed" : null };
}

export function tourReducer(state: TourState, action: TourAction): TourState {
  if (state.finished) return state;
  switch (action.type) {
    case "next":
      return state.index + 1 >= state.total
        ? { ...state, finished: "completed" }
        : { ...state, index: state.index + 1 };
    case "prev":
      return { ...state, index: Math.max(0, state.index - 1) };
    case "skip":
      return { ...state, finished: "skipped" };
    case "goto":
      return Number.isInteger(action.index) && action.index >= 0 && action.index < state.total
        ? { ...state, index: action.index }
        : state;
    default:
      return state;
  }
}

/** Per-step budget so the whole tour fits the 30-second M-08 target. */
export function stepDurationMs(tour: TourDefinition): number {
  return Math.floor(TOUR_TARGET_DURATION_MS / Math.max(1, tour.steps.length));
}

/**
 * Maps a keyboard key to a tour action. RTL-aware: in Arabic the "forward"
 * direction is visually leftwards, so ArrowLeft advances and ArrowRight goes back.
 */
export function keyToTourAction(key: string, dir: "rtl" | "ltr" = "rtl"): TourAction | null {
  if (key === "Escape") return { type: "skip" };
  if (key === "Enter") return { type: "next" };
  const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
  const backward = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
  if (key === forward) return { type: "next" };
  if (key === backward) return { type: "prev" };
  return null;
}

export type TourStorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function safeScope(userScope: string | number | null | undefined): string {
  if (userScope === null || userScope === undefined || userScope === "") return "guest";
  return String(userScope).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "guest";
}

export function tourStorageKey(userScope: string | number | null | undefined, tourId: string): string {
  return `${TOUR_STORAGE_PREFIX}:${safeScope(userScope)}:${tourId}`;
}

function getSessionFallback(): TourStorageLike | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * S3-aligned storage adapter: prefers the encrypted per-user `privateLocalStorage`
 * vault when unlocked, and falls back safely to `sessionStorage` for guests or
 * locked states (never touches raw `localStorage`).
 */
export function createDefaultTourStorage(
  vault: { activeScope: string | null } & TourStorageLike = privateLocalStorage,
  fallback: TourStorageLike | null = getSessionFallback(),
): TourStorageLike | null {
  return {
    getItem(key: string): string | null {
      if (vault.activeScope) {
        try {
          const v = vault.getItem(key);
          if (v !== null) return v;
        } catch {
          /* fall through to session fallback */
        }
      }
      try {
        return fallback?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      if (vault.activeScope) {
        try {
          vault.setItem(key, value);
          return;
        } catch {
          /* fall through to session fallback */
        }
      }
      try {
        fallback?.setItem(key, value);
      } catch {
        /* storage unavailable (private mode) — the tour simply shows again */
      }
    },
    removeItem(key: string): void {
      if (vault.activeScope) {
        try {
          vault.removeItem(key);
        } catch {
          /* ignore */
        }
      }
      try {
        fallback?.removeItem(key);
      } catch {
        /* ignore */
      }
    },
  };
}

export function readTourOutcome(
  userScope: string | number | null | undefined,
  tourId: string,
  storage: TourStorageLike | null = createDefaultTourStorage(),
): TourOutcome | null {
  try {
    const value = storage?.getItem(tourStorageKey(userScope, tourId));
    return value === "completed" || value === "skipped" ? value : null;
  } catch {
    return null;
  }
}

export function hasSeenTour(
  userScope: string | number | null | undefined,
  tourId: string,
  storage: TourStorageLike | null = createDefaultTourStorage(),
): boolean {
  return readTourOutcome(userScope, tourId, storage) !== null;
}

export function rememberTourOutcome(
  userScope: string | number | null | undefined,
  tourId: string,
  outcome: TourOutcome,
  storage: TourStorageLike | null = createDefaultTourStorage(),
): void {
  try {
    storage?.setItem(tourStorageKey(userScope, tourId), outcome);
  } catch {
    /* storage unavailable (private mode) — the tour simply shows again */
  }
}

export function resetTour(
  userScope: string | number | null | undefined,
  tourId: string,
  storage: TourStorageLike | null = createDefaultTourStorage(),
): void {
  try {
    storage?.removeItem(tourStorageKey(userScope, tourId));
  } catch {
    /* ignore */
  }
}

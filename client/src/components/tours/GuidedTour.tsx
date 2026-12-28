/**
 * SERS v8.0-S5 (M-08) — Lightweight in-house guided tour (no third-party deps).
 *
 * - Non-modal tour card (`role="dialog"`, `aria-modal="false"`) docked as a bottom
 *   sheet so it never needs anchor positioning and never hides the highlighted element.
 * - Highlights the element whose `data-tour` matches the current step.
 * - Keyboard: Enter / ← next (RTL), → previous, Esc skips. Focus moves into the card
 *   when the user opens the tour and returns to the previous element when it closes.
 * - Optional auto-advance sized to the 30-second M-08 budget, pausable (WCAG 2.2.1),
 *   off by default for `prefers-reduced-motion`.
 * - Outcome (completed/skipped) is remembered per user via `rememberTourOutcome`.
 */
import { useCallback, useEffect, useId, useReducer, useRef, useState } from "react";
import {
  hasSeenTour,
  initialTourState,
  keyToTourAction,
  rememberTourOutcome,
  resetTour,
  stepDurationMs,
  tourReducer,
  type TourDefinition,
  type TourOutcome,
} from "./tour-engine";

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const toArabicDigits = (n: number) => String(n).replace(/\d/g, d => ARABIC_DIGITS[Number(d)] ?? d);

function prefersReducedMotion() {
  try {
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

interface GuidedTourProps {
  readonly tour: TourDefinition;
  readonly userScope: string | number | null | undefined;
  readonly onClose: (outcome: TourOutcome) => void;
}

export function GuidedTour({ tour, userScope, onClose }: GuidedTourProps) {
  const [state, dispatch] = useReducer(tourReducer, tour, initialTourState);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const titleId = useId();
  const bodyId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const step = tour.steps[state.index];
  const isLast = state.index === state.total - 1;

  // Focus management: enter on open, restore on close.
  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    nextRef.current?.focus({ preventScroll: true });
    return () => {
      previousFocusRef.current?.focus?.({ preventScroll: true });
    };
  }, []);

  // Persist the outcome and notify the host once finished.
  useEffect(() => {
    if (!state.finished) return;
    rememberTourOutcome(userScope, tour.id, state.finished);
    onClose(state.finished);
  }, [state.finished, userScope, tour.id, onClose]);

  // Highlight the current target.
  useEffect(() => {
    if (!step || state.finished) return;
    const selector = step.selector ?? `[data-tour="${CSS.escape(step.target)}"]`;
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) return;
    el.setAttribute("data-tour-active", "true");
    el.scrollIntoView?.({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    return () => el.removeAttribute("data-tour-active");
  }, [step, state.finished]);

  // Auto-advance within the 30-second budget.
  useEffect(() => {
    if (!playing || state.finished) return;
    const timer = window.setTimeout(() => dispatch({ type: "next" }), stepDurationMs(tour));
    return () => window.clearTimeout(timer);
  }, [playing, state.index, state.finished, tour]);

  // Keyboard navigation.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const insideCard = cardRef.current?.contains(event.target as Node) ?? false;
      if (isTypingTarget(event.target) && !insideCard) return;
      // Enter on a focused button inside the card activates that button natively.
      if (event.key === "Enter" && insideCard && event.target instanceof HTMLButtonElement) return;
      const dir = (document.documentElement.getAttribute("dir") ?? "rtl") === "ltr" ? "ltr" : "rtl";
      const action = keyToTourAction(event.key, dir);
      if (!action) return;
      event.preventDefault();
      setPlaying(false);
      dispatch(action);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!step || state.finished) return null;

  return (
    <>
      <style>{`[data-tour-active="true"]{outline:3px solid #b8860b;outline-offset:4px;border-radius:14px;box-shadow:0 0 0 8px rgba(184,134,11,.18);position:relative;z-index:1;transition:outline-color .2s}@media (prefers-reduced-motion: reduce){[data-tour-active="true"]{transition:none}}`}</style>
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        dir="rtl"
        data-testid="guided-tour"
        className="no-print fixed inset-x-3 bottom-20 z-[90] mx-auto max-w-lg rounded-2xl border border-amber-300 bg-white p-4 shadow-2xl sm:inset-x-auto sm:end-6 sm:bottom-6 sm:mx-0 sm:w-[24rem]"
        style={{ fontFamily: "'Tajawal', sans-serif" }}
      >
        <div className="mb-2 flex items-center justify-between gap-2 text-xs text-slate-600">
          <span>{tour.titleAr}</span>
          <span aria-live="polite">
            الخطوة {toArabicDigits(state.index + 1)} من {toArabicDigits(state.total)}
          </span>
        </div>
        <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
          <div
            className="h-full rounded-full bg-gradient-to-l from-emerald-600 to-amber-500"
            style={{ width: `${((state.index + 1) / state.total) * 100}%` }}
          />
        </div>
        <h2 id={titleId} className="text-base font-bold text-slate-900">{step.titleAr}</h2>
        <p id={bodyId} className="mt-1 text-sm leading-7 text-slate-700">{step.bodyAr}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            ref={nextRef}
            type="button"
            onClick={() => { setPlaying(false); dispatch({ type: "next" }); }}
            className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            {isLast ? "إنهاء الجولة" : "التالي"}
          </button>
          <button
            type="button"
            onClick={() => { setPlaying(false); dispatch({ type: "prev" }); }}
            disabled={state.index === 0}
            className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm text-slate-800 disabled:opacity-40"
          >
            السابق
          </button>
          <button
            type="button"
            onClick={() => setPlaying(p => !p)}
            aria-pressed={playing}
            className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-slate-800"
          >
            {playing ? "إيقاف التقدم التلقائي" : "تقدم تلقائي"}
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "skip" })}
            className="ms-auto min-h-11 rounded-xl px-3 text-sm font-medium text-slate-600 underline underline-offset-4 hover:text-slate-900"
          >
            تخطي الجولة
          </button>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          لوحة المفاتيح: Enter أو ← للتالي، → للسابق، Esc للتخطي.
        </p>
      </div>
    </>
  );
}

/**
 * Hook that auto-opens a tour once per user (unless already completed/skipped)
 * and exposes a `replay` action for a «إعادة الجولة» button.
 */
export function useRememberedTour(tour: TourDefinition | null, userScope: string | number | null | undefined, enabled = true) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!tour || !enabled) {
      setOpen(false);
      return;
    }
    setOpen(!hasSeenTour(userScope, tour.id));
  }, [tour, userScope, enabled]);
  const close = useCallback(() => setOpen(false), []);
  const replay = useCallback(() => {
    if (!tour) return;
    resetTour(userScope, tour.id);
    setOpen(false);
    // Remount to restart from step one.
    window.setTimeout(() => setOpen(true), 0);
  }, [tour, userScope]);
  return { open, close, replay };
}

export default GuidedTour;

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/utils";

export type ArabicKineticMode = "words" | "lines";
export type HeadlineAccentVariant = "diriyah-gold" | "emerald-wave" | "none";

export interface ArabicKineticSegment {
  readonly index: number;
  readonly text: string;
  readonly delayMs: number;
  readonly mode: ArabicKineticMode;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Splits Arabic text strictly into COMPLETE words separated by whitespace.
 * NEVER splits individual Arabic characters so cursive shaping, Lam-Alef ligatures (لا),
 * and Arabic diacritics (تشكيل) stay 100% intact.
 */
export function splitArabicWordsOnly(text: string): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  return normalized.split(/\s+/).filter(Boolean);
}

/**
 * Splits Arabic text strictly into COMPLETE lines separated by explicit line breaks.
 * Preserves every Arabic word, cursive ligature, and diacritic sequence unbroken.
 */
export function splitArabicLinesOnly(text: string): string[] {
  if (!text.trim()) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function buildArabicKineticSegments(
  text: string,
  mode: ArabicKineticMode = "words",
  staggerMs: number = 70,
  baseDelayMs: number = 0,
): ArabicKineticSegment[] {
  const parts = mode === "lines" ? splitArabicLinesOnly(text) : splitArabicWordsOnly(text);
  const safeStagger = Math.max(0, Math.min(400, Math.round(staggerMs)));
  const safeBaseDelay = Math.max(0, Math.round(baseDelayMs));

  return parts.map((part, index) => ({
    index,
    text: part,
    delayMs: safeBaseDelay + index * safeStagger,
    mode,
  }));
}

/**
 * Verifies that kinetic segments preserve complete Arabic words/lines without
 * breaking any Arabic word into isolated character fragments.
 */
export function assertPreservesArabicLigatures(
  original: string,
  segments: readonly string[],
  mode: ArabicKineticMode = "words",
): boolean {
  const expectedWords = splitArabicWordsOnly(original);
  if (expectedWords.length === 0) return segments.length === 0;

  if (mode === "words") {
    if (segments.length !== expectedWords.length) return false;
    return segments.every((seg, i) => seg === expectedWords[i]);
  }

  // In "lines" mode, every segment must contain only complete words matching the original word order.
  const reconstructedWords = segments.flatMap((line) => splitArabicWordsOnly(line));
  if (reconstructedWords.length !== expectedWords.length) return false;
  return reconstructedWords.every((word, i) => word === expectedWords[i]);
}

type MatchMediaLike = (query: string) => Pick<MediaQueryList, "matches">;

export function prefersReducedMotion(matchMediaFn?: MatchMediaLike): boolean {
  const matcher =
    matchMediaFn ??
    (typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia.bind(window)
      : undefined);
  if (!matcher) return false;
  try {
    return matcher(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

export interface AnimatedHeadlineSvgProps {
  /** Arabic headline text to reveal by complete words or complete lines (never by character). */
  text: string;
  /** Optional Arabic subtitle rendered beneath the kinetic headline. */
  subtitle?: string;
  /** Semantic heading or paragraph element (defaults to "h1"). */
  as?: "h1" | "h2" | "h3" | "p";
  /** Animation unit: "words" (default) or "lines" — strictly preserves Arabic ligatures. */
  mode?: ArabicKineticMode;
  /** Stagger step delay in milliseconds between complete words/lines (defaults to 70ms). */
  staggerMs?: number;
  /** Base animation delay in milliseconds (defaults to 0ms). */
  baseDelayMs?: number;
  /** Compositor animation duration in milliseconds (defaults to 480ms). */
  durationMs?: number;
  /** Decorative Diriyah SVG flourish below the headline (defaults to "diriyah-gold"). */
  accentVariant?: HeadlineAccentVariant;
  className?: string;
  headingClassName?: string;
  subtitleClassName?: string;
  testId?: string;
  /** Deterministic override for reduced-motion fallback (primarily for tests or calm UI presets). */
  forceReducedMotion?: boolean;
}

export function AnimatedHeadlineSvg({
  text,
  subtitle,
  as: HeadingTag = "h1",
  mode = "words",
  staggerMs = 70,
  baseDelayMs = 0,
  durationMs = 480,
  accentVariant = "diriyah-gold",
  className = "",
  headingClassName = "",
  subtitleClassName = "",
  testId = "sers-animated-headline-svg",
  forceReducedMotion,
}: AnimatedHeadlineSvgProps) {
  const gradientId = useId().replace(/:/g, "");
  const rootRef = useRef<HTMLDivElement>(null);

  const [systemReducedMotion, setSystemReducedMotion] = useState<boolean>(() =>
    prefersReducedMotion(),
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    setSystemReducedMotion(mq.matches);

    const onChange = (event: MediaQueryListEvent) => {
      setSystemReducedMotion(event.matches);
    };

    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
    return undefined;
  }, []);

  const reducedMotion = forceReducedMotion ?? systemReducedMotion;
  const safeDurationMs = Math.max(120, Math.min(1400, Math.round(durationMs)));
  const safeStaggerMs = Math.max(0, Math.min(400, Math.round(staggerMs)));
  const safeBaseDelayMs = Math.max(0, Math.round(baseDelayMs));

  const segments = useMemo(
    () => buildArabicKineticSegments(text, mode, safeStaggerMs, safeBaseDelayMs),
    [text, mode, safeStaggerMs, safeBaseDelayMs],
  );

  const accentDelayMs = useMemo(() => {
    if (segments.length === 0) return safeBaseDelayMs;
    const last = segments[segments.length - 1];
    return (last?.delayMs ?? 0) + Math.round(safeStaggerMs * 1.2);
  }, [segments, safeBaseDelayMs, safeStaggerMs]);

  // Progressive WAAPI enhancement when reduced motion is OFF and browser supports Element.animate.
  useEffect(() => {
    if (reducedMotion) return;
    const root = rootRef.current;
    if (!root) return;
    const svgPath = root.querySelector<SVGPathElement>("[data-kinetic-svg-path='true']");
    if (!svgPath || typeof svgPath.animate !== "function") return;

    const anim = svgPath.animate(
      [
        { strokeDashoffset: "240", opacity: 0.2 },
        { strokeDashoffset: "0", opacity: 1 },
      ],
      {
        duration: safeDurationMs + 140,
        delay: accentDelayMs,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "both",
      },
    );

    return () => {
      try {
        anim.cancel();
      } catch {
        // Ignore cleanup errors on detached nodes
      }
    };
  }, [reducedMotion, safeDurationMs, accentDelayMs, text, mode]);

  const rootStyle = {
    "--sers-kinetic-duration": `${safeDurationMs}ms`,
    "--sers-stagger-step": `${safeStaggerMs}ms`,
    "--sers-base-delay": `${safeBaseDelayMs}ms`,
    "--sers-accent-delay": `${accentDelayMs}ms`,
  } as React.CSSProperties;

  return (
    <div
      ref={rootRef}
      dir="rtl"
      lang="ar"
      data-testid={testId}
      data-kinetic-mode={mode}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      data-segment-count={segments.length}
      style={rootStyle}
      className={`sers-kinetic-root ${className}`}
    >
      <HeadingTag
        className={cn(
          "font-black leading-snug tracking-normal text-slate-950 dark:text-[#F6F4EC]",
          headingClassName,
        )}
        style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
      >
        {segments.map((seg, idx) => {
          const segStyle = {
            "--sers-stagger-index": seg.index,
          } as React.CSSProperties;

          if (mode === "lines") {
            return (
              <span
                key={`${seg.index}-${seg.text}`}
                data-kinetic-segment="line"
                data-segment-index={seg.index}
                style={segStyle}
                className={reducedMotion ? "block" : "sers-kinetic-segment block"}
              >
                {seg.text}
              </span>
            );
          }

          return (
            <React.Fragment key={`${seg.index}-${seg.text}`}>
              <span
                data-kinetic-segment="word"
                data-segment-index={seg.index}
                style={segStyle}
                className={reducedMotion ? "inline-block" : "sers-kinetic-segment inline-block"}
              >
                {seg.text}
              </span>
              {idx < segments.length - 1 ? " " : null}
            </React.Fragment>
          );
        })}
      </HeadingTag>

      {accentVariant !== "none" && (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 240 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          data-testid={`${testId}-svg`}
          className={`mt-2 h-3.5 w-44 max-w-full ${reducedMotion ? "" : "sers-kinetic-accent"}`}
        >
          <defs>
            <linearGradient id={gradientId} x1="240" y1="8" x2="0" y2="8" gradientUnits="userSpaceOnUse">
              {accentVariant === "diriyah-gold" ? (
                <>
                  <stop offset="0%" stopColor="var(--diriyah-emerald, #0D5C46)" />
                  <stop offset="52%" stopColor="var(--diriyah-gold, #C8A24A)" />
                  <stop offset="100%" stopColor="var(--diriyah-gold, #C8A24A)" stopOpacity="0.18" />
                </>
              ) : (
                <>
                  <stop offset="0%" stopColor="var(--diriyah-emerald, #0D5C46)" />
                  <stop offset="60%" stopColor="#14B8A6" />
                  <stop offset="100%" stopColor="var(--diriyah-gold, #C8A24A)" stopOpacity="0.2" />
                </>
              )}
            </linearGradient>
          </defs>
          <path
            data-kinetic-svg-path="true"
            d={
              accentVariant === "diriyah-gold"
                ? "M236 8 H22 L12 8"
                : "M236 10 C196 3, 152 14, 112 7 C76 2, 42 12, 8 8"
            }
            stroke={`url(#${gradientId})`}
            strokeWidth="2.75"
            strokeLinecap="round"
            strokeDasharray="240"
            strokeDashoffset="0"
          />
          <polygon
            points="232,4 236,8 232,12 228,8"
            fill="var(--diriyah-gold, #C8A24A)"
          />
        </svg>
      )}

      {subtitle ? (
        <p
          className={cn(
            "mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-emerald-100/80",
            subtitleClassName,
          )}
        >
          {subtitle}
        </p>
      ) : null}
    </div>
  );
}

export default AnimatedHeadlineSvg;

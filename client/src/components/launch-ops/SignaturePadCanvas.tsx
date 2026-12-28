/**
 * SERS v8.1-S10a (`KS-06`) — Accessible Finger-Signature HTML5 Canvas Pad
 *
 * Features:
 * - Smooth Pointer/Touch HTML5 Canvas drawing with quadratic Bezier interpolation & HiDPI scaling
 * - Exports clean sanitized SVG (`<svg viewBox="0 0 600 200">`) and SVG path data (`d="..."`)
 * - Clear + Undo stroke controls with 44px touch targets
 * - Full keyboard-accessible typed-signature fallback mode (WCAG 2.2 AA) producing a clean SVG
 * - Strictly SSR-safe, zero browser storage access, luxury Diriyah Emerald/Gold RTL styling
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CheckCircle2, Eraser, Keyboard, PenTool, Undo2 } from "lucide-react";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";

export interface SignaturePoint {
  x: number;
  y: number;
}

export type SignatureStroke = readonly SignaturePoint[];

export type SignatureInputMode = "draw" | "typed";

export interface SignaturePadOutput {
  svg: string;
  pathData: string;
  mode: SignatureInputMode;
  strokeCount: number;
  typedName?: string;
}

export interface SignaturePadCanvasProps {
  labelAr?: string;
  helperTextAr?: string;
  defaultSignerName?: string;
  numeralMode?: NumeralMode;
  disabled?: boolean;
  strokeColor?: string;
  value?: SignaturePadOutput | null;
  onChange: (output: SignaturePadOutput | null) => void;
  testIdPrefix?: string;
}

const CANVAS_VIEWBOX_WIDTH = 600;
const CANVAS_VIEWBOX_HEIGHT = 200;
const DEFAULT_INK_COLOR = "#0B3B2E";

function roundCoord(n: number): number {
  return Math.round(n * 10) / 10;
}

function escapeXmlText(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Converts pointer strokes into a smooth SVG `<path d="...">` string using
 * quadratic midpoint interpolation so finger signatures look crisp on PDF receipts.
 */
export function strokesToSvgPath(strokes: readonly SignatureStroke[]): string {
  const segments: string[] = [];
  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    const first = stroke[0]!;
    if (stroke.length === 1) {
      const x = roundCoord(first.x);
      const y = roundCoord(first.y);
      segments.push(`M ${x} ${y} L ${roundCoord(x + 0.5)} ${roundCoord(y + 0.5)}`);
      continue;
    }
    const parts: string[] = [`M ${roundCoord(first.x)} ${roundCoord(first.y)}`];
    for (let i = 1; i < stroke.length - 1; i++) {
      const cur = stroke[i]!;
      const next = stroke[i + 1]!;
      const midX = roundCoord((cur.x + next.x) / 2);
      const midY = roundCoord((cur.y + next.y) / 2);
      parts.push(`Q ${roundCoord(cur.x)} ${roundCoord(cur.y)} ${midX} ${midY}`);
    }
    const last = stroke[stroke.length - 1]!;
    parts.push(`L ${roundCoord(last.x)} ${roundCoord(last.y)}`);
    segments.push(parts.join(" "));
  }
  return segments.join(" ");
}

/**
 * Builds a self-contained sanitized SVG string from captured finger strokes.
 */
export function strokesToCleanSvg(
  strokes: readonly SignatureStroke[],
  width = CANVAS_VIEWBOX_WIDTH,
  height = CANVAS_VIEWBOX_HEIGHT,
  strokeColor = DEFAULT_INK_COLOR,
): string {
  const pathData = strokesToSvgPath(strokes);
  if (!pathData) return "";
  const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(strokeColor) ? strokeColor : DEFAULT_INK_COLOR;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="توقيع إلكتروني">`,
    `<path d="${pathData}" fill="none" stroke="${safeColor}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />`,
    `</svg>`,
  ].join("");
}

/**
 * Builds a clean accessible SVG signature from a keyboard-typed full name
 * with a subtle calligraphic baseline flourish.
 */
export function typedSignatureToSvg(
  typedName: string,
  width = CANVAS_VIEWBOX_WIDTH,
  height = CANVAS_VIEWBOX_HEIGHT,
  strokeColor = DEFAULT_INK_COLOR,
): { svg: string; pathData: string } {
  const cleaned = typedName.trim().slice(0, 80);
  if (cleaned.length < 2) {
    return { svg: "", pathData: "" };
  }
  const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(strokeColor) ? strokeColor : DEFAULT_INK_COLOR;
  const escaped = escapeXmlText(cleaned);
  const pathData = "M 110 144 Q 300 124 490 142 Q 390 156 210 154";
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="توقيع إلكتروني نصي">`,
    `<text x="${Math.round(width / 2)}" y="108" text-anchor="middle" direction="rtl" fill="${safeColor}" font-family="'Amiri','Tajawal',serif" font-size="40" font-style="italic" font-weight="700">${escaped}</text>`,
    `<path d="${pathData}" fill="none" stroke="#C8A24B" stroke-width="2.4" stroke-linecap="round" />`,
    `</svg>`,
  ].join("");
  return { svg, pathData };
}

export function isSignatureSvgNonEmpty(svg: string | null | undefined): boolean {
  if (!svg) return false;
  const trimmed = svg.trim();
  return trimmed.startsWith("<svg") && trimmed.endsWith("</svg>") && (trimmed.includes("<path ") || trimmed.includes("<text "));
}

export function SignaturePadCanvas({
  labelAr = "التوقيع الإلكتروني لولي الأمر",
  helperTextAr = "وقّع بإصبعك أو القلم داخل الإطار أدناه، أو استخدم خيار التوقيع النصي بلوحة المفاتيح.",
  defaultSignerName = "",
  numeralMode = "arabic_indic",
  disabled = false,
  strokeColor = DEFAULT_INK_COLOR,
  value,
  onChange,
  testIdPrefix = "signature-pad",
}: SignaturePadCanvasProps) {
  const idPrefix = useId();
  const typedInputId = `${idPrefix}-typed-signature`;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<SignaturePoint[] | null>(null);
  const isDrawingRef = useRef(false);

  const [mode, setMode] = useState<SignatureInputMode>("draw");
  const [strokes, setStrokes] = useState<SignatureStroke[]>([]);
  const [typedName, setTypedName] = useState<string>(defaultSignerName);

  const drawStrokesOnCanvas = useCallback(
    (allStrokes: readonly SignatureStroke[], liveStroke: readonly SignaturePoint[] | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
      const targetW = Math.round(CANVAS_VIEWBOX_WIDTH * dpr);
      const targetH = Math.round(CANVAS_VIEWBOX_HEIGHT * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, CANVAS_VIEWBOX_WIDTH, CANVAS_VIEWBOX_HEIGHT);

      // Subtle guide baseline for RTL signatures
      ctx.strokeStyle = "rgba(13, 92, 70, 0.14)";
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(36, 152);
      ctx.lineTo(CANVAS_VIEWBOX_WIDTH - 36, 152);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      const renderList = liveStroke ? [...allStrokes, liveStroke] : allStrokes;
      for (const stroke of renderList) {
        if (stroke.length === 0) continue;
        ctx.beginPath();
        const first = stroke[0]!;
        ctx.moveTo(first.x, first.y);
        if (stroke.length === 1) {
          ctx.lineTo(first.x + 0.5, first.y + 0.5);
        } else {
          for (let i = 1; i < stroke.length - 1; i++) {
            const cur = stroke[i]!;
            const next = stroke[i + 1]!;
            ctx.quadraticCurveTo(cur.x, cur.y, (cur.x + next.x) / 2, (cur.y + next.y) / 2);
          }
          const last = stroke[stroke.length - 1]!;
          ctx.lineTo(last.x, last.y);
        }
        ctx.stroke();
      }
      ctx.restore();
    },
    [strokeColor],
  );

  useEffect(() => {
    if (mode === "draw") {
      drawStrokesOnCanvas(strokes, null);
    }
  }, [drawStrokesOnCanvas, mode, strokes]);

  const emitDrawnOutput = useCallback(
    (nextStrokes: readonly SignatureStroke[]) => {
      if (nextStrokes.length === 0) {
        onChange(null);
        return;
      }
      const pathData = strokesToSvgPath(nextStrokes);
      const svg = strokesToCleanSvg(nextStrokes, CANVAS_VIEWBOX_WIDTH, CANVAS_VIEWBOX_HEIGHT, strokeColor);
      onChange({
        svg,
        pathData,
        mode: "draw",
        strokeCount: nextStrokes.length,
      });
    },
    [onChange, strokeColor],
  );

  const emitTypedOutput = useCallback(
    (name: string) => {
      const { svg, pathData } = typedSignatureToSvg(name, CANVAS_VIEWBOX_WIDTH, CANVAS_VIEWBOX_HEIGHT, strokeColor);
      if (!svg) {
        onChange(null);
        return;
      }
      onChange({
        svg,
        pathData,
        mode: "typed",
        strokeCount: 1,
        typedName: name.trim(),
      });
    },
    [onChange, strokeColor],
  );

  const getRelativeCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): SignaturePoint => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? CANVAS_VIEWBOX_WIDTH / rect.width : 1;
    const scaleY = rect.height > 0 ? CANVAS_VIEWBOX_HEIGHT / rect.height : 1;
    return {
      x: Math.max(0, Math.min(CANVAS_VIEWBOX_WIDTH, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(CANVAS_VIEWBOX_HEIGHT, (e.clientY - rect.top) * scaleY)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || mode !== "draw") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const point = getRelativeCanvasPoint(e);
    isDrawingRef.current = true;
    activeStrokeRef.current = [point];
    drawStrokesOnCanvas(strokes, activeStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current || disabled) return;
    const point = getRelativeCanvasPoint(e);
    const prev = activeStrokeRef.current[activeStrokeRef.current.length - 1];
    if (prev) {
      const dx = point.x - prev.x;
      const dy = point.y - prev.y;
      if (dx * dx + dy * dy < 2.25) return;
    }
    activeStrokeRef.current.push(point);
    drawStrokesOnCanvas(strokes, activeStrokeRef.current);
  };

  const finalizeStroke = () => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const finished = activeStrokeRef.current;
    isDrawingRef.current = false;
    activeStrokeRef.current = null;
    if (finished.length > 0) {
      const next = [...strokes, finished];
      setStrokes(next);
      emitDrawnOutput(next);
    }
  };

  const handleUndo = () => {
    if (disabled || strokes.length === 0) return;
    const next = strokes.slice(0, -1);
    setStrokes(next);
    emitDrawnOutput(next);
  };

  const handleClear = () => {
    if (disabled) return;
    if (mode === "draw") {
      setStrokes([]);
      activeStrokeRef.current = null;
      isDrawingRef.current = false;
      drawStrokesOnCanvas([], null);
      onChange(null);
    } else {
      setTypedName("");
      onChange(null);
    }
  };

  const handleSwitchMode = (nextMode: SignatureInputMode) => {
    setMode(nextMode);
    if (nextMode === "draw") {
      emitDrawnOutput(strokes);
    } else {
      emitTypedOutput(typedName);
    }
  };

  const typedPreview = useMemo(
    () => typedSignatureToSvg(typedName, CANVAS_VIEWBOX_WIDTH, CANVAS_VIEWBOX_HEIGHT, strokeColor),
    [strokeColor, typedName],
  );

  const hasValidSignature = isSignatureSvgNonEmpty(value?.svg);
  const formattedStrokeCount = formatNumeralString(strokes.length, numeralMode, { smartPreserve: false });

  return (
    <div
      dir="rtl"
      data-testid={testIdPrefix}
      className="space-y-3 rounded-2xl border border-[#0D5C46]/25 bg-white p-4 shadow-xs"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-black text-slate-950">{labelAr}</p>
          <p className="mt-0.5 text-xs leading-5 text-slate-600">{helperTextAr}</p>
        </div>

        {/* Mode Switcher (Touch Canvas vs Accessible Keyboard Typed Fallback) */}
        <div
          role="tablist"
          aria-label="طريقة التوقيع الإلكتروني"
          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "draw"}
            disabled={disabled}
            data-testid={`${testIdPrefix}-mode-draw`}
            onClick={() => handleSwitchMode("draw")}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
              mode === "draw"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-white"
            }`}
          >
            <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
            توقيع بالإصبع
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "typed"}
            disabled={disabled}
            data-testid={`${testIdPrefix}-mode-typed`}
            onClick={() => handleSwitchMode("typed")}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
              mode === "typed"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-white"
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            توقيع نصي (لوحة المفاتيح)
          </button>
        </div>
      </div>

      {mode === "draw" ? (
        <div className="space-y-2.5">
          <div className="relative overflow-hidden rounded-2xl border-2 border-dashed border-[#0D5C46]/35 bg-[#F9FBF9]">
            <canvas
              ref={canvasRef}
              aria-label="لوحة التوقيع بالإصبع أو القلم"
              data-testid={`${testIdPrefix}-canvas`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finalizeStroke}
              onPointerCancel={finalizeStroke}
              className="block h-44 w-full cursor-crosshair touch-none select-none sm:h-48"
            />
            {strokes.length === 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center text-slate-400"
              >
                <PenTool className="h-5 w-5 text-[#0D5C46]/40" />
                <span className="text-xs font-bold text-slate-500">
                  ارسم توقيعك هنا بالإصبع أو القلم
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={disabled || strokes.length === 0}
                data-testid={`${testIdPrefix}-undo`}
                onClick={handleUndo}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                تراجع
              </button>
              <button
                type="button"
                disabled={disabled || strokes.length === 0}
                data-testid={`${testIdPrefix}-clear`}
                onClick={handleClear}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-bold text-rose-800 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                مسح التوقيع
              </button>
            </div>

            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                hasValidSignature
                  ? "bg-emerald-50 text-[#0D5C46]"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {hasValidSignature ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  التوقيع جاهز ({formattedStrokeCount} حركة)
                </>
              ) : (
                "لم يُرسم التوقيع بعد"
              )}
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-3" data-testid={`${testIdPrefix}-typed-panel`}>
          <div>
            <label htmlFor={typedInputId} className="block text-xs font-bold text-slate-700">
              اكتب الاسم الكامل لتوليد التوقيع الإلكتروني (متاح بالكامل للوحة المفاتيح وقارئات الشاشة)
            </label>
            <input
              id={typedInputId}
              type="text"
              disabled={disabled}
              value={typedName}
              data-testid={`${testIdPrefix}-typed-input`}
              onChange={(e) => {
                const nextName = e.target.value;
                setTypedName(nextName);
                emitTypedOutput(nextName);
              }}
              placeholder="مثال: عبدالله بن محمد القحطاني"
              className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
            />
          </div>

          <div
            aria-label="معاينة التوقيع النصي"
            className="flex min-h-28 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#C8A24B]/55 bg-[#FCFBF7] px-4 py-5 text-center"
          >
            {typedPreview.svg ? (
              <div className="space-y-1.5">
                <p
                  className="text-2xl font-bold italic text-[#0B3B2E] sm:text-3xl"
                  style={{ fontFamily: "'Amiri', 'Tajawal', serif" }}
                >
                  {typedName.trim()}
                </p>
                <div className="mx-auto h-0.5 w-44 rounded-full bg-gradient-to-l from-transparent via-[#C8A24B] to-transparent" />
                <p className="text-[11px] font-bold text-[#0D5C46]">
                  توقيع إلكتروني نصي معتمد بصيغة SVG
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                اكتب حرفين على الأقل لمعاينة التوقيع النصي المعتمد.
              </p>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={disabled || !typedName.trim()}
              onClick={handleClear}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-bold text-rose-800 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
              مسح الاسم
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

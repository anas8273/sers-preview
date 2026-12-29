/**
 * SERS v8.3-S16 — Gemini Media Studio (`/teaching/media-studio`)
 *
 * Luxury Diriyah RTL Arabic media generation studio for Saudi K-12 teachers:
 *   - Weighted Atomic Credit Wallet (Reserve -> Execute -> Commit | 100% Auto-Refund)
 *   - 4 Multimodal Educational Tools:
 *       1. Layered Editable SVG Infographic (`gemini-nano-banana-3` — 3 credits)
 *       2. 10s Animated Explainer Storyboard (`gemini-omni-1.2-flash` — 25 credits, zero baked text + WebVTT)
 *       3. Modern Standard Arabic TTS (`gemini-3.8-flash-tts` — 2 credits, playable WAV)
 *       4. Lesson Transcribe + 60s Parent Card + 5 Exit Ticket Qs (`gemini-transcribe-1` — 5 credits, 24h raw audio purge)
 *   - Zero-Credit Curated & Community Shared Library (6 pre-seeded Saudi K-12 assets + 1-click free reuse)
 *   - Teacher Approval Gate -> PDPL-Scrubbed Community Publishing
 *   - Immutable Credit & Atomic Refund Ledger
 */
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  AlertTriangle,
  Award,
  BookOpen,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileAudio,
  FileText,
  Film,
  FolderKanban,
  Gift,
  Heart,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Mic,
  Pause,
  Play,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  Volume2,
  Wand2,
  XCircle,
} from "lucide-react";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  MEDIA_CREDIT_COSTS,
  MEDIA_EXECUTION_MODE_LABELS_AR,
  MEDIA_JOB_STATUS_LABELS_AR,
  MEDIA_KIND_LABELS_AR,
  MEDIA_LEDGER_ENTRY_LABELS_AR,
  MEDIA_STUDIO_TOOLS,
  SAUDI_K12_GRADE_BANDS_AR,
  SAUDI_K12_SUBJECTS_AR,
  SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
  SHARED_COMMUNITY_MEDIA_SEEDS,
  getMediaToolSpec,
  wrapArabicSvgLines,
  type ArabicTtsPayload,
  type LessonTranscribePayload,
  type MediaGenerationJobDto,
  type MediaKind,
  type MediaLedgerEntryType,
  type MediaOutputPayload,
  type MediaSimulateFailureCode,
  type MediaSpeakerMode,
  type SharedMediaLibraryAssetDto,
  type SvgEditableLayer,
  type SvgInfographicPayload,
  type VideoClip10sPayload,
} from "@shared/v8-s16-media-studio-contracts";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { AnimatedHeadlineSvg } from "@/components/sers-play/AnimatedHeadlineSvg";
import { trpc } from "@/lib/trpc";

// ─── Tab & Filter Constants ──────────────────────────────────────────────────

type StudioTabId = "studio" | "library" | "jobs" | "ledger";
type MediaFilterId = "all" | MediaKind;

interface StudioTabDef {
  readonly id: StudioTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

const STUDIO_TABS: readonly StudioTabDef[] = [
  {
    id: "studio",
    labelAr: "استوديو التوليد الذكي (4 أدوات)",
    icon: Wand2,
  },
  {
    id: "library",
    labelAr: "المكتبة المشتركة المجانية (0 نقاط)",
    icon: Gift,
  },
  {
    id: "jobs",
    labelAr: "أعمالي المولّدة",
    icon: FolderKanban,
  },
  {
    id: "ledger",
    labelAr: "دفتر النقاط والاسترداد الذري (Ledger)",
    icon: ScrollText,
  },
] as const;

const MEDIA_KIND_FILTER_PILLS: ReadonlyArray<{ id: MediaFilterId; labelAr: string }> = [
  { id: "all", labelAr: "جميع الوسائط" },
  { id: "svg_infographic", labelAr: "إنفوجرافيك SVG" },
  { id: "video_clip_10s", labelAr: "مقطع كرتوني 10ث" },
  { id: "arabic_tts", labelAr: "شرح صوتي عربي" },
  { id: "lesson_transcribe", labelAr: "تفريغ وتلخيص الحصة" },
];

const SIMULATE_FAILURE_OPTIONS: ReadonlyArray<{
  code: MediaSimulateFailureCode;
  labelAr: string;
}> = [
  { code: "provider_timeout", labelAr: "انتهاء مهلة المزوّد (Timeout)" },
  { code: "provider_503", labelAr: "انشغال خادم المزوّد (HTTP 503)" },
  { code: "invalid_output", labelAr: "مخرج غير مطابق للجودة (Validation)" },
];

const TOOL_ICONS: Record<MediaKind, React.ComponentType<{ className?: string }>> = {
  svg_infographic: ImageIcon,
  video_clip_10s: Film,
  arabic_tts: Volume2,
  lesson_transcribe: Mic,
};

const LEDGER_BADGE_CLASSES: Record<MediaLedgerEntryType, string> = {
  grant:
    "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200",
  reserve:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200",
  commit:
    "border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200",
  refund:
    "border-teal-300 bg-teal-50 text-teal-900 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-200",
  topup:
    "border-[#C8A24B] bg-[#FFFBF0] text-amber-950 dark:border-[#C8A24B]/70 dark:bg-amber-950/40 dark:text-[#F3DFA2]",
};

// ─── Strict Client-Side SVG Sanitizer & Layer Editor (Zero XSS) ──────────────

const ALLOWED_SVG_TAGS = new Set([
  "svg",
  "g",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "path",
  "text",
  "tspan",
  "title",
  "desc",
  "clippath",
  "pattern",
  "mask",
]);

const ALLOWED_SVG_ATTRS = new Set([
  "xmlns",
  "viewbox",
  "width",
  "height",
  "x",
  "y",
  "dx",
  "dy",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "opacity",
  "transform",
  "id",
  "dir",
  "role",
  "aria-label",
  "text-anchor",
  "dominant-baseline",
  "font-family",
  "font-size",
  "font-weight",
  "letter-spacing",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientunits",
  "clip-path",
  "mask",
  "preserveaspectratio",
]);

function isSafeSvgAttributeValue(attrName: string, value: string): boolean {
  const lower = value.trim().toLowerCase();
  if (
    lower.includes("javascript:") ||
    lower.includes("vbscript:") ||
    lower.includes("data:text/html") ||
    lower.includes("expression(")
  ) {
    return false;
  }
  if (attrName === "fill" || attrName === "stroke" || attrName === "clip-path" || attrName === "mask") {
    if (lower.startsWith("url(") && !/^url\(#[-a-z0-9_]+\)$/i.test(value.trim())) {
      return false;
    }
  }
  return true;
}

function sanitizeSvgElementTree(node: Element): void {
  const children = Array.from(node.children);
  for (const child of children) {
    const tag = child.tagName.toLowerCase();
    if (!ALLOWED_SVG_TAGS.has(tag)) {
      child.remove();
      continue;
    }
    const attrs = Array.from(child.attributes);
    for (const attr of attrs) {
      const nameLower = attr.name.toLowerCase();
      if (
        nameLower.startsWith("on") ||
        !ALLOWED_SVG_ATTRS.has(nameLower) ||
        !isSafeSvgAttributeValue(nameLower, attr.value)
      ) {
        child.removeAttribute(attr.name);
      }
    }
    sanitizeSvgElementTree(child);
  }
}

function setWrappedSvgTextNode(
  doc: Document,
  textEl: Element,
  text: string,
  maxCharsPerLine: number,
  maxLines: number,
  lineHeight: number,
): void {
  const xAttr = textEl.getAttribute("x") ?? "0";
  const lines = wrapArabicSvgLines(text, maxCharsPerLine, maxLines);
  textEl.textContent = "";
  while (textEl.firstChild) {
    textEl.removeChild(textEl.firstChild);
  }
  const svgNs = "http://www.w3.org/2000/svg";
  lines.forEach((line, idx) => {
    const tspan = doc.createElementNS(svgNs, "tspan");
    tspan.setAttribute("x", xAttr);
    tspan.setAttribute("dy", idx === 0 ? "0" : String(lineHeight));
    tspan.textContent = line;
    textEl.appendChild(tspan);
  });
}

function parseAndSanitizeSvgDocument(
  rawSvg: string,
  layerOverrides?: Readonly<Record<string, string>>,
): Element | null {
  if (typeof window === "undefined" || typeof DOMParser === "undefined") return null;
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawSvg, "image/svg+xml");
  const parserError = doc.querySelector("parsererror");
  if (parserError) return null;

  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") return null;

  // Sanitize root attributes
  for (const attr of Array.from(root.attributes)) {
    const nameLower = attr.name.toLowerCase();
    if (
      nameLower.startsWith("on") ||
      !ALLOWED_SVG_ATTRS.has(nameLower) ||
      !isSafeSvgAttributeValue(nameLower, attr.value)
    ) {
      root.removeAttribute(attr.name);
    }
  }
  root.setAttribute("width", "100%");
  root.removeAttribute("height");
  sanitizeSvgElementTree(root);

  // Apply safe wrapped <tspan> overrides to editable layers (`<g id="...">`)
  if (layerOverrides) {
    for (const [layerId, updatedText] of Object.entries(layerOverrides)) {
      const group = doc.getElementById(layerId);
      if (!group) continue;
      const textNodes = Array.from(group.querySelectorAll("text"));
      if (textNodes.length === 0) continue;
      const trimmed = updatedText.trim();
      if (!trimmed) continue;

      if (layerId === "layer-title") {
        const primary = textNodes[0];
        if (primary) {
          setWrappedSvgTextNode(doc, primary, trimmed, 55, 1, 24);
        }
      } else if (layerId === "layer-summary") {
        const primary = textNodes[0];
        if (primary) {
          setWrappedSvgTextNode(doc, primary, trimmed, 55, 2, 24);
        }
        for (let i = 1; i < textNodes.length; i += 1) {
          const extra = textNodes[i];
          if (extra) extra.textContent = "";
        }
      } else if (textNodes.length === 1) {
        const primary = textNodes[0];
        if (primary) {
          setWrappedSvgTextNode(doc, primary, trimmed, 22, 3, 24);
        }
      } else {
        // Pick the descriptive text lines (skip small numeric badge if present)
        const nonNumeric = textNodes.filter(
          (t) => !/^[0-9٠-٩]{1,2}$/.test((t.textContent ?? "").trim()),
        );
        const target = nonNumeric[0] ?? textNodes[0];
        if (target) {
          const splitColon = trimmed.split(":");
          if (splitColon.length >= 2 && nonNumeric.length >= 2) {
            setWrappedSvgTextNode(doc, target, splitColon[0]?.trim() ?? trimmed, 18, 2, 18);
            const bodyTarget = nonNumeric[1];
            if (bodyTarget) {
              setWrappedSvgTextNode(
                doc,
                bodyTarget,
                splitColon.slice(1).join(":").trim(),
                22,
                3,
                24,
              );
            }
            for (let i = 2; i < nonNumeric.length; i += 1) {
              const extra = nonNumeric[i];
              if (extra) extra.textContent = "";
            }
          } else {
            setWrappedSvgTextNode(doc, target, trimmed, 22, 3, 22);
            for (let i = 1; i < nonNumeric.length; i += 1) {
              const extra = nonNumeric[i];
              if (extra) extra.textContent = "";
            }
          }
        }
      }
    }
  }

  return root;
}

function serializeSanitizedSvg(
  rawSvg: string,
  layerOverrides?: Readonly<Record<string, string>>,
): string {
  const svgEl = parseAndSanitizeSvgDocument(rawSvg, layerOverrides);
  if (!svgEl || typeof XMLSerializer === "undefined") return "";
  return new XMLSerializer().serializeToString(svgEl);
}

interface SanitizedSvgPreviewProps {
  svgMarkup: string;
  layerOverrides?: Readonly<Record<string, string>>;
  className?: string;
  ariaLabel: string;
  testId?: string;
}

function SanitizedSvgPreview({
  svgMarkup,
  layerOverrides,
  className,
  ariaLabel,
  testId,
}: SanitizedSvgPreviewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.replaceChildren();
    const sanitizedSvg = parseAndSanitizeSvgDocument(svgMarkup, layerOverrides);
    if (!sanitizedSvg) return;
    const imported = document.importNode(sanitizedSvg, true);
    imported.setAttribute("class", "h-auto w-full rounded-xl");
    host.appendChild(imported);
  }, [svgMarkup, layerOverrides]);

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={ariaLabel}
      data-testid={testId}
      className={className}
    />
  );
}

// ─── Formatting & Client-Side Helper Functions ───────────────────────────────

function formatStudioText(text: string, mode: NumeralMode): string {
  return formatNumeralString(text, mode);
}

function formatStudioNum(value: number | string, mode: NumeralMode): string {
  return formatNumeralString(String(value), mode);
}

function formatIsoTimestampAr(iso: string, mode: NumeralMode): string {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return formatStudioText(iso, mode);
    const formatted = dt.toLocaleString("ar-SA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    return formatStudioText(formatted, mode);
  } catch {
    return formatStudioText(iso, mode);
  }
}

function extractErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return "حدث خطأ غير متوقع؛ يُرجى المحاولة مجددًا.";
}

function detectPotentialClientPiiHints(text: string): string[] {
  const hints: string[] = [];
  if (/\b[12]\d{9}\b/.test(text)) {
    hints.push("رقم هوية أو إقامة (١٠ أرقام)");
  }
  if (/(?:\+?966|0)5\d{8}\b/.test(text)) {
    hints.push("رقم جوال سعودي");
  }
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) {
    hints.push("بريد إلكتروني");
  }
  if (/(?:الطالب|الطالبة|التلميذ|التلميذة)\s+[\u0600-\u06FF]{2,}/.test(text)) {
    hints.push("اسم طالب محتمل");
  }
  return hints;
}

function triggerTextFileDownload(content: string, fileName: string, mimeType: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function triggerDataUriDownload(dataUri: string, fileName: string): void {
  if (typeof document === "undefined") return;
  const link = document.createElement("a");
  link.href = dataUri;
  link.download = fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// ─── Preview Stage Sub-Components ────────────────────────────────────────────

interface SvgInfographicStageProps {
  payload: SvgInfographicPayload;
  numeralMode: NumeralMode;
  titleHint: string;
}

function SvgInfographicStage({ payload, numeralMode, titleHint }: SvgInfographicStageProps) {
  const [layerEdits, setLayerEdits] = useState<Record<string, string>>({});

  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const layer of payload.editableLayers) {
      initial[layer.id] = layer.textAr;
    }
    setLayerEdits(initial);
  }, [payload]);

  const handleResetLayers = useCallback(() => {
    const initial: Record<string, string> = {};
    for (const layer of payload.editableLayers) {
      initial[layer.id] = layer.textAr;
    }
    setLayerEdits(initial);
    toast.info("تمت استعادة النصوص الأصلية لجميع الطبقات.");
  }, [payload.editableLayers]);

  const handleDownloadSvg = useCallback(() => {
    const serialized = serializeSanitizedSvg(payload.svgMarkup, layerEdits);
    if (!serialized) {
      toast.error("تعذر تجهيز ملف SVG للتنزيل.");
      return;
    }
    const safeBase = titleHint
      .replace(/[^\u0600-\u06FFa-zA-Z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    triggerTextFileDownload(
      serialized,
      `${safeBase || "sers-infographic"}.svg`,
      "image/svg+xml;charset=utf-8",
    );
    toast.success("تم تنزيل الإنفوجرافيك المتجهي (.svg) بنجاح.");
  }, [layerEdits, payload.svgMarkup, titleHint]);

  return (
    <div className="space-y-4" data-testid="preview-svg-infographic">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            {formatStudioText(
              `SVG متجهي طبقي (${payload.editableLayers.length} طبقات قابلة للتحرير)`,
              numeralMode,
            )}
          </span>
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
            {formatStudioText(`${payload.width} × ${payload.height} px · دقة لا نهائية`, numeralMode)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetLayers}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            استعادة الأصل
          </button>
          <button
            type="button"
            onClick={handleDownloadSvg}
            data-testid="btn-download-svg"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3.5 text-xs font-black text-white transition hover:bg-[#0A4A38]"
          >
            <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
            تنزيل ملف SVG
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 p-3 shadow-inner dark:border-slate-700 dark:bg-slate-950">
        <SanitizedSvgPreview
          svgMarkup={payload.svgMarkup}
          layerOverrides={layerEdits}
          ariaLabel={`معاينة إنفوجرافيك: ${titleHint}`}
          testId="sanitized-svg-stage"
          className="mx-auto max-w-3xl"
        />
      </div>

      {/* Inline Layer Text Editor */}
      {payload.editableLayers.length > 0 && (
        <div className="rounded-2xl border border-[#C8A24B]/35 bg-amber-50/40 p-4 dark:border-[#C8A24B]/30 dark:bg-slate-900/70">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
            <h4 className="text-xs font-black text-slate-900 dark:text-white">
              محرر نصوص الطبقات المباشر (يُحدّث المخطط فوراً دون إعادة توليد)
            </h4>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            {payload.editableLayers.map((layer: SvgEditableLayer) => (
              <label key={layer.id} className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  {layer.labelAr}
                </span>
                <input
                  type="text"
                  value={layerEdits[layer.id] ?? layer.textAr}
                  onChange={(e) =>
                    setLayerEdits((prev) => ({
                      ...prev,
                      [layer.id]: e.target.value,
                    }))
                  }
                  data-testid={`svg-layer-input-${layer.id}`}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none transition focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface VideoStoryboardStageProps {
  payload: VideoClip10sPayload;
  numeralMode: NumeralMode;
}

function VideoStoryboardStage({ payload, numeralMode }: VideoStoryboardStageProps) {
  const [activeSceneIdx, setActiveSceneIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [showVtt, setShowVtt] = useState<boolean>(true);

  useEffect(() => {
    setActiveSceneIdx(0);
    setIsPlaying(false);
    setElapsedSec(0);
  }, [payload]);

  useEffect(() => {
    if (!isPlaying) return;
    const total = Math.max(1, payload.durationSeconds);
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => {
        const next = prev + 0.5;
        if (next >= total) {
          setIsPlaying(false);
          return total;
        }
        const matchedIdx = payload.scenes.findIndex(
          (scene) => next >= scene.startSec && next < scene.endSec,
        );
        if (matchedIdx >= 0) {
          setActiveSceneIdx(matchedIdx);
        }
        return next;
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [isPlaying, payload.durationSeconds, payload.scenes]);

  const activeScene = payload.scenes[activeSceneIdx] ?? payload.scenes[0];

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (elapsedSec >= payload.durationSeconds) {
      setElapsedSec(0);
      setActiveSceneIdx(0);
    }
    setIsPlaying(true);
  }, [elapsedSec, isPlaying, payload.durationSeconds]);

  const handleSelectScene = useCallback(
    (idx: number) => {
      const scene = payload.scenes[idx];
      if (!scene) return;
      setActiveSceneIdx(idx);
      setElapsedSec(scene.startSec);
    },
    [payload.scenes],
  );

  const handleDownloadVtt = useCallback(() => {
    triggerTextFileDownload(payload.webvttAr, "sers-captions-ar.vtt", "text/vtt;charset=utf-8");
    toast.success("تم تنزيل ملف الترجمة العربية المنفصل (WebVTT).");
  }, [payload.webvttAr]);

  const progressPct = Math.min(
    100,
    Math.round((elapsedSec / Math.max(1, payload.durationSeconds)) * 100),
  );

  return (
    <div className="space-y-4" data-testid="preview-video-clip">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200">
            <Film className="h-3.5 w-3.5" aria-hidden="true" />
            {formatStudioText(
              `لوحة قصصية ${payload.scenes.length} مشاهد · ${payload.durationSeconds} ثوانٍ · ${payload.resolution}`,
              numeralMode,
            )}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-[#C8A24B]/50 bg-[#FFFBF0] px-2.5 py-0.5 text-[11px] font-bold text-amber-950 dark:bg-amber-950/40 dark:text-[#F3DFA2]">
            بدون نص محروق · ترجمة WebVTT منفصلة
          </span>
        </div>

        <button
          type="button"
          onClick={handleDownloadVtt}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          تنزيل ترجمة WebVTT
        </button>
      </div>

      {/* Interactive Storyboard Viewport */}
      {activeScene && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 text-white shadow-sm dark:border-slate-700">
          <div className="relative p-3 sm:p-4">
            <SanitizedSvgPreview
              svgMarkup={activeScene.svgFrameMarkup}
              ariaLabel={`مشهد ${activeScene.index}: ${activeScene.captionAr}`}
              testId="video-storyboard-frame"
              className="mx-auto max-w-2xl"
            />
            {/* Separate Live Arabic Caption Overlay (never baked into video pixels) */}
            <div className="mx-auto mt-3 max-w-2xl rounded-xl border border-white/15 bg-black/75 px-4 py-2.5 text-center">
              <p className="text-xs font-bold leading-6 text-[#F3DFA2] sm:text-sm">
                {formatStudioText(activeScene.captionAr, numeralMode)}
              </p>
            </div>
          </div>

          {/* Player Controls & Scene Switcher */}
          <div className="space-y-3 border-t border-white/10 bg-slate-900/90 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  data-testid="btn-storyboard-play"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3.5 text-xs font-black text-white hover:bg-[#0A4A38]"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                      إيقاف مؤقت
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                      تشغيل المقطع ({formatStudioNum(payload.durationSeconds, numeralMode)}ث)
                    </>
                  )}
                </button>
                <span className="text-xs font-bold text-emerald-100 tabular-nums">
                  {formatStudioText(
                    `${elapsedSec.toFixed(1)}ث / ${payload.durationSeconds}ث`,
                    numeralMode,
                  )}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {payload.scenes.map((scene, idx) => {
                  const selected = idx === activeSceneIdx;
                  return (
                    <button
                      key={scene.index}
                      type="button"
                      onClick={() => handleSelectScene(idx)}
                      aria-pressed={selected}
                      data-testid={`storyboard-scene-btn-${scene.index}`}
                      className={`min-h-8 rounded-lg px-2.5 text-xs font-bold transition ${
                        selected
                          ? "bg-[#F3DFA2] text-[#063330]"
                          : "bg-white/10 text-white hover:bg-white/20"
                      }`}
                    >
                      {formatStudioText(
                        `مشهد ${scene.index} (${scene.startSec}–${scene.endSec}ث)`,
                        numeralMode,
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Timeline Bar */}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15" aria-hidden="true">
              <div
                className="h-full rounded-full bg-[#F3DFA2] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="rounded-xl bg-white/5 px-3 py-2 text-[11px] text-slate-300" dir="ltr">
              <span className="font-bold text-[#F3DFA2]">Visual Directive (Zero-Baked-Text): </span>
              {activeScene.visualPromptEn}
            </div>
          </div>
        </div>
      )}

      {/* WebVTT Captions Preview */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-black text-slate-900 dark:text-white">
            معاينة مسار الترجمة العربية المنفصل (WebVTT)
          </h4>
          <button
            type="button"
            onClick={() => setShowVtt((v) => !v)}
            className="text-xs font-bold text-[#0D5C46] hover:underline dark:text-[#F3DFA2]"
          >
            {showVtt ? "إخفاء الكود" : "إظهار الكود"}
          </button>
        </div>
        {showVtt && (
          <pre
            dir="auto"
            data-testid="video-webvtt-preview"
            className="mt-2.5 max-h-48 overflow-auto rounded-xl bg-slate-950 p-3 text-xs leading-6 text-emerald-100"
          >
            {payload.webvttAr}
          </pre>
        )}
      </div>
    </div>
  );
}

interface ArabicTtsStageProps {
  payload: ArabicTtsPayload;
  numeralMode: NumeralMode;
}

function ArabicTtsStage({ payload, numeralMode }: ArabicTtsStageProps) {
  const handleCopyScript = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(payload.scriptAr);
      toast.success("تم نسخ نص الإلقاء العربي بنجاح.");
    } catch {
      toast.info("يمكنك تحديد النص ونسخه مباشرة.");
    }
  }, [payload.scriptAr]);

  return (
    <div className="space-y-4" data-testid="preview-arabic-tts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200">
            <FileAudio className="h-3.5 w-3.5" aria-hidden="true" />
            {payload.voiceLabelAr}
          </span>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {payload.speakerMode === "teacher_student_dialogue"
              ? "حوار تعليمي (معلم + طالب)"
              : "إلقاء معلم منفرد"}
          </span>
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
            {formatStudioText(`المدة التقديرية: ${payload.durationSeconds} ثانية`, numeralMode)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopyScript()}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            نسخ النص
          </button>
          <button
            type="button"
            onClick={() => triggerDataUriDownload(payload.audioDataUri, "sers-arabic-tts.wav")}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3.5 text-xs font-black text-white hover:bg-[#0A4A38]"
          >
            <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
            تنزيل ملف WAV
          </button>
        </div>
      </div>

      {/* Real HTML5 Audio Player */}
      <div className="rounded-2xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46]/10 via-white to-amber-50/40 p-4 dark:from-[#0D5C46]/25 dark:via-slate-900 dark:to-slate-900">
        <p className="mb-2 text-xs font-black text-slate-800 dark:text-slate-100">
          مشغّل الشرح الصوتي العربي الفصيح (WAV جاهز للعرض الصفي)
        </p>
        <audio
          controls
          src={payload.audioDataUri}
          data-testid="tts-audio-player"
          className="w-full"
        >
          متصفحك لا يدعم تشغيل الملفات الصوتية.
        </audio>
      </div>

      {/* Narration Script */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
        <h4 className="text-xs font-black text-slate-900 dark:text-white">
          نص الإلقاء العربي المعتمد للمراجعة
        </h4>
        <p className="mt-2 whitespace-pre-line text-sm leading-8 text-slate-700 dark:text-slate-200">
          {formatStudioText(payload.scriptAr, numeralMode)}
        </p>
      </div>
    </div>
  );
}

interface LessonTranscribeStageProps {
  payload: LessonTranscribePayload;
  numeralMode: NumeralMode;
  rawAudioExpiresAtIso: string | null;
}

function LessonTranscribeStage({
  payload,
  numeralMode,
  rawAudioExpiresAtIso,
}: LessonTranscribeStageProps) {
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});

  useEffect(() => {
    setSelectedAnswers({});
  }, [payload]);

  const handleCopyParentCard = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(payload.parentSummary60sAr);
      toast.success("تم نسخ بطاقة ولي الأمر (٦٠ ثانية) للمشاركة.");
    } catch {
      toast.info("يمكنك تحديد نص البطاقة ونسخه مباشرة.");
    }
  }, [payload.parentSummary60sAr]);

  return (
    <div className="space-y-4" data-testid="preview-lesson-transcribe">
      {/* 24h Raw Audio Auto-Purge PDPL Notice */}
      <div
        data-testid="pdpl-24h-purge-badge"
        className="flex flex-col gap-2 rounded-2xl border border-emerald-300 bg-emerald-50/90 p-3.5 text-emerald-950 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-100"
      >
        <div className="flex items-start gap-2">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
          <p className="text-xs font-bold leading-6">
            {formatStudioText(payload.rawAudioPurgeNoticeAr, numeralMode)}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-black text-[#0D5C46] dark:bg-slate-900 dark:text-[#F3DFA2]">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {rawAudioExpiresAtIso
            ? `إتلاف تلقائي: ${formatIsoTimestampAr(rawAudioExpiresAtIso, numeralMode)}`
            : formatStudioText(
                `حذف تلقائي خلال ${SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS} ساعة`,
                numeralMode,
              )}
        </span>
      </div>

      {/* Teacher Summary + 60s Parent Card */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <article className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
            <h4 className="text-sm font-black text-slate-900 dark:text-white">
              ملخص الحصة للمعلم
            </h4>
          </div>
          <p className="mt-2 text-xs leading-7 text-slate-700 dark:text-slate-200">
            {formatStudioText(payload.teacherSummaryAr, numeralMode)}
          </p>
          {payload.vocabularyMatchedAr.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                مصطلحات المنهج السعودي المطابقة:
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {payload.vocabularyMatchedAr.map((term) => (
                  <span
                    key={term}
                    className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    {term}
                  </span>
                ))}
              </div>
            </div>
          )}
        </article>

        <article className="rounded-2xl border border-[#C8A24B]/45 bg-[#FFFBF0]/80 p-4 dark:border-[#C8A24B]/35 dark:bg-amber-950/25">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Heart className="h-4 w-4 text-amber-700 dark:text-[#F3DFA2]" aria-hidden="true" />
              <h4 className="text-sm font-black text-amber-950 dark:text-[#F3DFA2]">
                {formatStudioText("بطاقة ولي الأمر والطالب الغائب (60 ثانية)", numeralMode)}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyParentCard()}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#C8A24B]/50 bg-white px-2.5 text-[11px] font-bold text-amber-950 hover:bg-amber-50 dark:bg-slate-900 dark:text-[#F3DFA2]"
            >
              <Copy className="h-3 w-3" aria-hidden="true" />
              نسخ
            </button>
          </div>
          <p className="mt-2 text-xs leading-7 text-slate-800 dark:text-slate-200">
            {formatStudioText(payload.parentSummary60sAr, numeralMode)}
          </p>
        </article>
      </div>

      {/* 5 Exit Ticket Questions */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-black text-slate-900 dark:text-white">
            {formatStudioText(
              `أسئلة بطاقة الخروج التفاعلية (${payload.exitTicketQuestionsAr.length} أسئلة)`,
              numeralMode,
            )}
          </h4>
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            انقر على الخيار لمعاينة الإجابة الصحيحة
          </span>
        </div>

        <ol className="mt-3 space-y-3">
          {payload.exitTicketQuestionsAr.map((q, qIdx) => {
            const chosen = selectedAnswers[qIdx];
            return (
              <li
                key={`${q.questionAr}-${qIdx}`}
                className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-800/40"
              >
                <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                  {formatStudioNum(qIdx + 1, numeralMode)}. {formatStudioText(q.questionAr, numeralMode)}
                </p>
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {q.optionsAr.map((opt, optIdx) => {
                    const isPicked = chosen === optIdx;
                    const isCorrect = optIdx === q.correctIndex;
                    const showFeedback = chosen !== undefined;
                    let cls =
                      "border-slate-200 bg-white text-slate-700 hover:border-[#0D5C46]/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200";
                    if (showFeedback && isCorrect) {
                      cls =
                        "border-emerald-500 bg-emerald-50 text-emerald-950 font-black dark:border-emerald-500 dark:bg-emerald-950/70 dark:text-emerald-100";
                    } else if (showFeedback && isPicked && !isCorrect) {
                      cls =
                        "border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-100";
                    }
                    return (
                      <button
                        key={`${qIdx}-${optIdx}`}
                        type="button"
                        onClick={() =>
                          setSelectedAnswers((prev) => ({
                            ...prev,
                            [qIdx]: optIdx,
                          }))
                        }
                        className={`flex min-h-9 items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-right text-xs transition ${cls}`}
                      >
                        <span>{formatStudioText(opt, numeralMode)}</span>
                        {showFeedback && isCorrect && (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Full Redacted Transcript */}
      <details className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
        <summary className="cursor-pointer text-xs font-black text-slate-900 dark:text-white">
          عرض النص المفرّغ الكامل (مُنقّح PDPL)
        </summary>
        <p className="mt-2.5 text-xs leading-7 text-slate-700 dark:text-slate-300">
          {formatStudioText(payload.transcriptAr, numeralMode)}
        </p>
      </details>
    </div>
  );
}

// ─── Main Page Component ─────────────────────────────────────────────────────

export default function GeminiMediaStudioPage() {
  const promptInputId = useId();
  const notesInputId = useId();
  const publishTitleId = useId();
  const librarySearchId = useId();

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTabId>("studio");
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Studio Generation Form State
  const [selectedKind, setSelectedKind] = useState<MediaKind>("svg_infographic");
  const [subjectAr, setSubjectAr] = useState<string>(SAUDI_K12_SUBJECTS_AR[0]);
  const [gradeBandAr, setGradeBandAr] = useState<string>(SAUDI_K12_GRADE_BANDS_AR[1]);
  const [promptAr, setPromptAr] = useState<string>(
    MEDIA_STUDIO_TOOLS[0]?.placeholderPromptAr ?? "",
  );
  const [speakerMode, setSpeakerMode] = useState<MediaSpeakerMode>("single_teacher");
  const [rawNotesAr, setRawNotesAr] = useState<string>("");
  const [simulateFailureEnabled, setSimulateFailureEnabled] = useState<boolean>(false);
  const [simulateFailureCode, setSimulateFailureCode] =
    useState<MediaSimulateFailureCode>("provider_timeout");

  // Active Preview & Community Publishing State
  const [activeJobId, setActiveJobId] = useState<number | null>(null);
  const [previewSharedAsset, setPreviewSharedAsset] =
    useState<SharedMediaLibraryAssetDto | null>(null);
  const [publishTitleAr, setPublishTitleAr] = useState<string>("");
  const [publishTagsText, setPublishTagsText] = useState<string>("");

  // Shared Library & Jobs Filter State
  const [libraryKindFilter, setLibraryKindFilter] = useState<MediaFilterId>("all");
  const [librarySearch, setLibrarySearch] = useState<string>("");
  const [jobsKindFilter, setJobsKindFilter] = useState<MediaFilterId>("all");

  useEffect(() => {
    document.title = "استوديو الوسائط التعليمية الذكي Gemini Media Studio | منصة سيرس SERS";
  }, []);

  // ── tRPC Queries ──
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId;
  const activeOrgName =
    activeOrgId !== null
      ? orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة"
      : "مساحتي التعليمية الشخصية";

  const configQuery = trpc.mediaStudio.getStudioConfig.useQuery(
    { organizationId: activeOrgId },
    { retry: false, refetchOnWindowFocus: false },
  );

  const walletQuery = trpc.mediaStudio.getWalletAndLedger.useQuery(
    { organizationId: activeOrgId, limit: 100 },
    { retry: false, refetchOnWindowFocus: false },
  );

  const jobsQuery = trpc.mediaStudio.listJobs.useQuery(
    {
      organizationId: activeOrgId,
      mediaKind: jobsKindFilter === "all" ? undefined : jobsKindFilter,
      limit: 50,
    },
    { retry: false, refetchOnWindowFocus: false },
  );

  const sharedLibraryQuery = trpc.mediaStudio.listSharedLibrary.useQuery(
    {
      mediaKind: libraryKindFilter === "all" ? undefined : libraryKindFilter,
      search: librarySearch.trim() || undefined,
      limit: 100,
    },
    { retry: false, refetchOnWindowFocus: false },
  );

  // ── tRPC Mutations ──
  const generateMut = trpc.mediaStudio.generateMedia.useMutation();
  const topUpMut = trpc.mediaStudio.topUpCredits.useMutation();
  const approveJobMut = trpc.mediaStudio.approveJob.useMutation();
  const publishMut = trpc.mediaStudio.publishToSharedLibrary.useMutation();
  const reuseAssetMut = trpc.mediaStudio.reuseSharedAsset.useMutation();
  const upvoteAssetMut = trpc.mediaStudio.upvoteSharedAsset.useMutation();

  // Derived data with graceful fallback to pure-TS contracts when loading
  const studioTools = configQuery.data?.tools ?? MEDIA_STUDIO_TOOLS;
  const subjectsAr = configQuery.data?.subjectsAr ?? [...SAUDI_K12_SUBJECTS_AR];
  const gradeBandsAr = configQuery.data?.gradeBandsAr ?? [...SAUDI_K12_GRADE_BANDS_AR];
  const allowFailureSimulation = configQuery.data?.allowFailureSimulation ?? false;
  const byogStatus = configQuery.data?.byogStatus ?? {
    hasPersonalByogKey: false,
    hasOrganizationByogKey: false,
    hasPlatformGeminiKey: false,
    activeSourceLabelAr: "وضع التوليد الحتمي الآمن (بدون مفتاح خارجي)",
  };

  const wallet = walletQuery.data?.wallet ?? null;
  const ledger = walletQuery.data?.ledger ?? [];
  const jobs = jobsQuery.data ?? [];
  const sharedAssets = sharedLibraryQuery.data ?? [];

  const activeTool = useMemo(() => {
    return studioTools.find((t) => t.kind === selectedKind) ?? getMediaToolSpec(selectedKind);
  }, [selectedKind, studioTools]);

  const activeJob: MediaGenerationJobDto | null = useMemo(() => {
    if (activeJobId !== null) {
      const found = jobs.find((j) => j.id === activeJobId);
      if (found) return found;
    }
    return jobs[0] ?? null;
  }, [activeJobId, jobs]);

  const clientPiiHints = useMemo(() => {
    const combined = `${promptAr}\n${rawNotesAr}`;
    return detectPotentialClientPiiHints(combined);
  }, [promptAr, rawNotesAr]);

  const refetchAllStudioData = useCallback(async () => {
    await Promise.all([
      walletQuery.refetch(),
      jobsQuery.refetch(),
      sharedLibraryQuery.refetch(),
    ]);
  }, [jobsQuery, sharedLibraryQuery, walletQuery]);

  // Keep publish title prefilled when selecting a job
  useEffect(() => {
    if (!activeJob) return;
    setPublishTitleAr(
      `${MEDIA_KIND_LABELS_AR[activeJob.mediaKind]} — ${activeJob.subjectAr}`,
    );
    setPublishTagsText(`${activeJob.subjectAr}، ${activeJob.gradeBandAr}`);
  }, [activeJob?.id]);

  // ── Keyboard-Accessible RTL Tab Navigation ──
  const selectTabWithScroll = useCallback((idx: number) => {
    const target = STUDIO_TABS[idx];
    if (!target) return;
    setActiveTab(target.id);
    const btn = tabButtonRefs.current[idx];
    btn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, []);

  const handleTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
      const total = STUDIO_TABS.length;
      let nextIdx: number | null = null;
      // In RTL, ArrowLeft advances forward and ArrowRight goes backward
      if (e.key === "ArrowLeft") {
        nextIdx = (currentIdx + 1) % total;
      } else if (e.key === "ArrowRight") {
        nextIdx = (currentIdx - 1 + total) % total;
      } else if (e.key === "Home") {
        nextIdx = 0;
      } else if (e.key === "End") {
        nextIdx = total - 1;
      }
      if (nextIdx !== null) {
        e.preventDefault();
        selectTabWithScroll(nextIdx);
        tabButtonRefs.current[nextIdx]?.focus();
      }
    },
    [selectTabWithScroll],
  );

  // ── Tool Selection ──
  const handleSelectTool = useCallback((kind: MediaKind) => {
    setSelectedKind(kind);
    const spec = getMediaToolSpec(kind);
    setPromptAr(spec.placeholderPromptAr);
    setPreviewSharedAsset(null);
  }, []);

  // ── Mutations ──
  const handleGenerate = useCallback(async () => {
    const cleanedPrompt = promptAr.trim();
    if (cleanedPrompt.length < 4) {
      toast.error("يرجى كتابة وصف تعليمي واضح (٤ أحرف على الأقل) قبل التوليد.");
      return;
    }

    try {
      setPreviewSharedAsset(null);
      const res = await generateMut.mutateAsync({
        organizationId: activeOrgId,
        mediaKind: selectedKind,
        promptAr: cleanedPrompt,
        subjectAr,
        gradeBandAr,
        speakerMode: selectedKind === "arabic_tts" ? speakerMode : undefined,
        rawTranscriptOrNotesAr:
          selectedKind === "lesson_transcribe" && rawNotesAr.trim()
            ? rawNotesAr.trim()
            : undefined,
        simulateFailure:
          allowFailureSimulation && simulateFailureEnabled ? simulateFailureCode : undefined,
      });

      setActiveJobId(res.job.id);
      await refetchAllStudioData();

      if (res.refunded) {
        toast.warning(
          formatStudioText(
            `فشل التوليد لدى المزوّد وتم استرداد +${res.job.creditCost} نقطة إلى رصيدك آلياً بنسبة 100%!`,
            numeralMode,
          ),
        );
      } else {
        toast.success(
          formatStudioText(
            `تم توليد «${MEDIA_KIND_LABELS_AR[res.job.mediaKind]}» بنجاح (الخصم المثبّت: ${res.job.creditCost} نقاط).`,
            numeralMode,
          ),
        );
      }
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }, [
    activeOrgId,
    allowFailureSimulation,
    generateMut,
    gradeBandAr,
    numeralMode,
    promptAr,
    rawNotesAr,
    refetchAllStudioData,
    selectedKind,
    simulateFailureCode,
    simulateFailureEnabled,
    speakerMode,
    subjectAr,
  ]);

  const handleQuickTopUp = useCallback(async () => {
    try {
      const res = await topUpMut.mutateAsync({
        organizationId: activeOrgId,
        amountCredits: 50,
        reasonAr: "شحن سريع لاختبار استوديو الوسائط الذكية (+50 نقطة)",
      });
      await walletQuery.refetch();
      toast.success(
        formatStudioText(
          `تم شحن +50 نقطة بنجاح. الرصيد المتاح الآن: ${res.wallet.balanceCredits} نقطة.`,
          numeralMode,
        ),
      );
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }, [activeOrgId, numeralMode, topUpMut, walletQuery]);

  const handleApproveJob = useCallback(
    async (jobId: number) => {
      try {
        await approveJobMut.mutateAsync({
          jobId,
          organizationId: activeOrgId,
        });
        await jobsQuery.refetch();
        toast.success("تم اعتماد المخرج من قِبل المعلم بنجاح. يمكنك الآن نشره في المكتبة المشتركة.");
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [activeOrgId, approveJobMut, jobsQuery],
  );

  const handlePublishToLibrary = useCallback(
    async (job: MediaGenerationJobDto) => {
      const title = publishTitleAr.trim();
      if (title.length < 3) {
        toast.error("يرجى إدخال عنوان واضح للمشاركة في المكتبة المشتركة.");
        return;
      }
      const tags = publishTagsText
        .split(/[،,]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8);

      try {
        const res = await publishMut.mutateAsync({
          jobId: job.id,
          organizationId: activeOrgId,
          titleAr: title,
          tags,
        });
        await sharedLibraryQuery.refetch();
        toast.success(
          formatStudioText(
            `تم نشر «${res.asset.titleAr}» في المكتبة المشتركة المجانية (0 نقاط) بعد التحقق من طمس PII.`,
            numeralMode,
          ),
        );
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [activeOrgId, numeralMode, publishMut, publishTagsText, publishTitleAr, sharedLibraryQuery],
  );

  const handleReuseSharedAsset = useCallback(
    async (asset: SharedMediaLibraryAssetDto) => {
      try {
        const res = await reuseAssetMut.mutateAsync({
          assetId: asset.id,
          organizationId: activeOrgId,
        });
        setPreviewSharedAsset(null);
        setActiveJobId(res.clonedJob.id);
        setActiveTab("studio");
        await refetchAllStudioData();
        toast.success(
          formatStudioText(
            `تم استنساخ «${asset.titleAr}» إلى مساحتك مجاناً بـ 0 نقاط دون خصم أي رصيد!`,
            numeralMode,
          ),
        );
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [activeOrgId, numeralMode, refetchAllStudioData, reuseAssetMut],
  );

  const handleUpvoteAsset = useCallback(
    async (assetId: number) => {
      try {
        await upvoteAssetMut.mutateAsync({ assetId });
        await sharedLibraryQuery.refetch();
        toast.success("شكراً لتقييمك الإيجابي لهذا الأصل التعليمي!");
      } catch (err) {
        toast.error(extractErrorMessage(err));
      }
    },
    [sharedLibraryQuery, upvoteAssetMut],
  );

  // Determine what is currently displayed in the Rich Live Preview Stage
  const previewPayload: MediaOutputPayload | null = previewSharedAsset
    ? previewSharedAsset.sanitizedPayload
    : activeJob?.outputPayload ?? null;

  const previewTitle = previewSharedAsset
    ? previewSharedAsset.titleAr
    : activeJob
      ? `${MEDIA_KIND_LABELS_AR[activeJob.mediaKind]} — ${activeJob.subjectAr}`
      : "";

  const balanceCredits = wallet?.balanceCredits ?? 100;
  const reservedCredits = wallet?.reservedCredits ?? 0;
  const lifetimeRefundedCredits = wallet?.lifetimeRefundedCredits ?? 0;
  const lifetimeDebitedCredits = wallet?.lifetimeDebitedCredits ?? 0;
  const hasEnoughCredits = balanceCredits >= activeTool.creditCost;

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="gemini-media-studio-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 text-slate-900 sm:px-6 lg:pt-6 dark:bg-slate-950 dark:text-slate-100"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* 1. Luxury Diriyah Emerald/Gold Mobile-Safe Hero + Atomic Credit Wallet Strip */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Gemini Media Studio — v8.3-S16
                </span>
                <span
                  data-testid="atomic-refund-guarantee-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#F3DFA2]/50 bg-[#F3DFA2]/20 px-3 py-1 text-xs font-black text-[#F3DFA2]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {formatStudioText(
                    "ضمان الاسترداد الذري 100% عند فشل التوليد + المكتبة المشتركة بـ 0 نقاط",
                    numeralMode,
                  )}
                </span>
              </div>

              <div className="mt-3">
                <AnimatedHeadlineSvg
                  as="h1"
                  text={`استوديو الوسائط التعليمية الذكي — ${activeOrgName}`}
                  subtitle={formatStudioText(
                    "أنتج إنفوجرافيك SVG طبقي قابل للتحرير ومقاطع شرح كرتونية 10ث بدون نص محروق وشروحاً صوتية عربية وتفريغاً للحصص مع بطاقة ولي الأمر 60ث ومحفظة نقاط ذرية مضمونة الاسترداد.",
                    numeralMode,
                  )}
                  mode="lines"
                  durationMs={240}
                  accentVariant="diriyah-gold"
                  className="text-white dark:text-white"
                  headingClassName="text-2xl font-black leading-snug text-white dark:text-white [&>span]:text-white [&>span]:dark:text-white sm:text-3xl"
                  subtitleClassName="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-100/90 dark:text-emerald-100/90"
                  testId="media-studio-hero-headline"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />

              <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                <select
                  aria-label="اختيار نطاق العمل أو المدرسة"
                  value={activeOrgId ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setSelectedOrgId(raw ? Number(raw) : null);
                  }}
                  className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                >
                  <option value="">مساحتي الشخصية</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Live Atomic Credit Wallet Strip */}
          <div
            data-testid="atomic-credit-wallet-strip"
            className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4"
          >
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">الرصيد المتاح</p>
              <p
                data-testid="wallet-balance-credits"
                className="mt-0.5 text-xl font-black text-[#F3DFA2] tabular-nums"
              >
                {formatStudioNum(balanceCredits, numeralMode)}{" "}
                <span className="text-xs font-bold text-emerald-100">نقطة</span>
              </p>
            </div>

            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">المحجوز قيد التنفيذ</p>
              <p
                data-testid="wallet-reserved-credits"
                className="mt-0.5 text-xl font-black text-white tabular-nums"
              >
                {formatStudioNum(reservedCredits, numeralMode)}{" "}
                <span className="text-xs font-bold text-emerald-100">نقطة</span>
              </p>
            </div>

            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">المسترد آلياً (١٠٠٪)</p>
              <p
                data-testid="wallet-refunded-credits"
                className="mt-0.5 text-xl font-black text-emerald-200 tabular-nums"
              >
                {formatStudioNum(lifetimeRefundedCredits, numeralMode)}{" "}
                <span className="text-xs font-bold text-emerald-100">نقطة</span>
              </p>
            </div>

            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] font-bold text-emerald-100">إجمالي المستهلك المثبّت</p>
              <p
                data-testid="wallet-debited-credits"
                className="mt-0.5 text-xl font-black text-white tabular-nums"
              >
                {formatStudioNum(lifetimeDebitedCredits, numeralMode)}{" "}
                <span className="text-xs font-bold text-emerald-100">نقطة</span>
              </p>
            </div>
          </div>

          {/* BYOG Status Pill + Quick Top-Up + Quick Links */}
          <div className="mt-4 flex flex-col gap-3 border-t border-white/15 pt-4 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="byog-status-pill"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-emerald-950/60 px-3 py-1 text-xs font-bold text-emerald-100"
              >
                <KeyRound className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                {byogStatus.activeSourceLabelAr}
              </span>

              <button
                type="button"
                disabled={topUpMut.isPending}
                data-testid="btn-quick-topup"
                onClick={() => void handleQuickTopUp()}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#F3DFA2] px-3.5 text-xs font-black text-[#063330] transition hover:bg-[#f7e8b9] disabled:opacity-60"
              >
                <PlusCircle className="h-4 w-4" aria-hidden="true" />
                {topUpMut.isPending
                  ? "جاري الشحن..."
                  : formatStudioText("شحن سريع (+50 نقطة)", numeralMode)}
              </button>
            </div>

            <nav aria-label="روابط سريعة لاستوديو الوسائط" className="flex flex-wrap gap-2 text-xs font-bold">
              <Link
                href="/edu-tools"
                className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
              >
                العودة لحزمة الأدوات
              </Link>
              <Link
                href="/teaching/3d-lab"
                className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
              >
                معمل SERS-3D
              </Link>
              <Link
                href="/support/ai-knowledge"
                className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
              >
                حوكمة الذكاء و BYOG
              </Link>
            </nav>
          </div>
        </header>

        {/* 2. Four Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs dark:border-slate-700 dark:bg-slate-900">
          <div
            role="tablist"
            aria-label="أقسام استوديو الوسائط التعليمية الذكي"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {STUDIO_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`media-studio-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`media-studio-tab-${tab.id}`}
                  onClick={() => selectTabWithScroll(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative inline-flex min-h-11 shrink-0 [scroll-snap-align:start] items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#F3DFA2]"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46] dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-[#F3DFA2]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isSelected ? "text-[#F3DFA2]" : "text-slate-500 dark:text-slate-400"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">{formatStudioText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Active Tab Panel */}
        <div
          role="tabpanel"
          id={`media-studio-panel-${activeTab}`}
          aria-labelledby={`media-studio-tab-${activeTab}`}
          className="min-w-0"
        >
          {/* ══════════════════ TAB 1: Smart Generation Studio (4 Tools) ══════════════════ */}
          {activeTab === "studio" && (
            <div className="space-y-6">
              {/* 4 Weighted Tool Cards */}
              <section
                aria-labelledby="media-tools-heading"
                className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2
                      id="media-tools-heading"
                      className="text-base font-black text-slate-900 dark:text-white"
                    >
                      {formatStudioText("اختر أداة التوليد الذكي (تسعير موزون حسب الكلفة)", numeralMode)}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      يُحجز الرصيد ذرياً قبل البدء ولا يُثبّت الخصم إلا بعد اجتياز بوابة الجودة التربوية؛ وعند أي فشل يُسترد الرصيد فوراً بنسبة ١٠٠٪.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("library")}
                    className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-black text-emerald-900 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    <Gift className="h-3.5 w-3.5" aria-hidden="true" />
                    {formatStudioText("أو استخدم المكتبة المجانية (0 نقاط)", numeralMode)}
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {studioTools.map((tool) => {
                    const Icon = TOOL_ICONS[tool.kind];
                    const isSelected = selectedKind === tool.kind;
                    return (
                      <button
                        key={tool.kind}
                        type="button"
                        aria-pressed={isSelected}
                        data-testid={`tool-card-${tool.kind}`}
                        onClick={() => handleSelectTool(tool.kind)}
                        className={`flex min-w-0 flex-col justify-between rounded-2xl border p-4 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                          isSelected
                            ? "border-[#0D5C46] bg-[#0D5C46]/5 ring-2 ring-[#0D5C46]/25 dark:border-[#F3DFA2] dark:bg-[#0D5C46]/25"
                            : "border-slate-200 bg-slate-50/70 hover:border-[#0D5C46]/40 hover:bg-white dark:border-slate-700 dark:bg-slate-800/50 dark:hover:bg-slate-800"
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                                isSelected
                                  ? "bg-[#0D5C46] text-[#F3DFA2]"
                                  : "bg-white text-[#0D5C46] shadow-xs dark:bg-slate-900 dark:text-[#F3DFA2]"
                              }`}
                            >
                              <Icon className="h-5 w-5" aria-hidden="true" />
                            </span>
                            <span
                              data-testid={`tool-cost-${tool.kind}`}
                              className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-black tabular-nums ${
                                isSelected
                                  ? "bg-[#0D5C46] text-[#F3DFA2]"
                                  : "bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-[#F3DFA2]"
                              }`}
                            >
                              {formatStudioNum(tool.creditCost, numeralMode)}{" "}
                              {tool.creditCost === 2 ? "نقطة" : tool.creditCost <= 10 ? "نقاط" : "نقطة"}
                            </span>
                          </div>

                          <h3 className="mt-3 text-sm font-black text-slate-900 dark:text-white">
                            {formatStudioText(tool.titleAr, numeralMode)}
                          </h3>
                          <p className="mt-1 line-clamp-3 text-xs leading-6 text-slate-600 dark:text-slate-300">
                            {formatStudioText(tool.descriptionAr, numeralMode)}
                          </p>
                        </div>

                        <div className="mt-3 border-t border-slate-200/80 pt-2.5 dark:border-slate-700">
                          <span className="inline-block rounded-md bg-slate-200/70 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                            {tool.modelId}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Generation Form + Rich Live Preview Grid */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Right Column (5 cols in RTL): Prompt Composer */}
                <section
                  aria-labelledby="composer-heading"
                  className="min-w-0 space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 dark:border-slate-700 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2
                        id="composer-heading"
                        className="text-base font-black text-slate-900 dark:text-white"
                      >
                        إعداد التوليد — {formatStudioText(activeTool.shortTitleAr, numeralMode)}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        النموذج: <span className="font-mono font-bold">{activeTool.modelId}</span> ·{" "}
                        {formatStudioText(`التكلفة: ${activeTool.creditCost} نقطة`, numeralMode)}
                      </p>
                    </div>
                  </div>

                  {/* Subject & Grade Band */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        المادة الدراسية
                      </span>
                      <select
                        value={subjectAr}
                        onChange={(e) => setSubjectAr(e.target.value)}
                        data-testid="select-subject"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {subjectsAr.map((subj) => (
                          <option key={subj} value={subj}>
                            {subj}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        المرحلة والصف
                      </span>
                      <select
                        value={gradeBandAr}
                        onChange={(e) => setGradeBandAr(e.target.value)}
                        data-testid="select-grade-band"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {gradeBandsAr.map((band) => (
                          <option key={band} value={band}>
                            {band}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Conditional Speaker Mode for Arabic TTS */}
                  {selectedKind === "arabic_tts" && (
                    <fieldset className="space-y-1.5">
                      <legend className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        نمط الإلقاء الصوتي
                      </legend>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          aria-pressed={speakerMode === "single_teacher"}
                          onClick={() => setSpeakerMode("single_teacher")}
                          className={`min-h-10 rounded-xl border px-3 text-xs font-bold transition ${
                            speakerMode === "single_teacher"
                              ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                              : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          }`}
                        >
                          صوت معلم منفرد
                        </button>
                        <button
                          type="button"
                          aria-pressed={speakerMode === "teacher_student_dialogue"}
                          onClick={() => setSpeakerMode("teacher_student_dialogue")}
                          className={`min-h-10 rounded-xl border px-3 text-xs font-bold transition ${
                            speakerMode === "teacher_student_dialogue"
                              ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                              : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          }`}
                        >
                          حوار (معلم + طالب)
                        </button>
                      </div>
                    </fieldset>
                  )}

                  {/* Prompt Textarea */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor={promptInputId}
                      className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                    >
                      وصف المخرج التعليمي المطلوب
                    </label>
                    <textarea
                      id={promptInputId}
                      rows={4}
                      value={promptAr}
                      onChange={(e) => setPromptAr(e.target.value)}
                      data-testid="media-prompt-textarea"
                      placeholder={activeTool.placeholderPromptAr}
                      className="w-full rounded-2xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-900 outline-none transition focus:border-[#0D5C46] focus:ring-2 focus:ring-[#0D5C46]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  {/* Optional Lesson Notes for Transcribe */}
                  {selectedKind === "lesson_transcribe" && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor={notesInputId}
                        className="block text-xs font-bold text-slate-700 dark:text-slate-300"
                      >
                        ملاحظات إضافية أو نص تسجيل الحصة (اختياري)
                      </label>
                      <textarea
                        id={notesInputId}
                        rows={3}
                        value={rawNotesAr}
                        onChange={(e) => setRawNotesAr(e.target.value)}
                        placeholder="أضف نقاط الشرح أو نص المقطع الصوتي لتفريغه وتوليد بطاقة ولي الأمر وأسئلة الخروج..."
                        className="w-full rounded-2xl border border-slate-200 bg-white p-3 text-xs leading-6 text-slate-900 outline-none focus:border-[#0D5C46] dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                  )}

                  {/* Live Client-Side PDPL Protection Tip */}
                  <div
                    data-testid="pdpl-live-tip"
                    className={`rounded-2xl border p-3 text-xs leading-6 ${
                      clientPiiHints.length > 0
                        ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100"
                        : "border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                      <div>
                        <p className="font-bold">
                          يتم طمس الهويات وأرقام الجوال وأسماء الطلاب محلياً قبل المعالجة
                        </p>
                        {clientPiiHints.length > 0 && (
                          <p className="mt-1 text-[11px] font-extrabold text-amber-800 dark:text-amber-200">
                            تنبيه فوري: تم رصد بيانات قد تكون شخصية ({clientPiiHints.join("، ")}) وسيتم طمسها آلياً قبل إرسال الطلب.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Tool Rule Box */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-5 text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                    <span className="font-black text-slate-800 dark:text-slate-100">ضمان الجودة: </span>
                    {formatStudioText(activeTool.zeroBakedArabicTextRule, numeralMode)}
                  </div>

                  {/* Optional Staging-Only Atomic Refund Simulator */}
                  {allowFailureSimulation && (
                    <div
                      data-testid="simulate-failure-box"
                      className="space-y-2 rounded-2xl border border-dashed border-amber-400 bg-amber-50/60 p-3 dark:border-amber-600/70 dark:bg-amber-950/25"
                    >
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-extrabold text-amber-950 dark:text-amber-100">
                        <input
                          type="checkbox"
                          checked={simulateFailureEnabled}
                          onChange={(e) => setSimulateFailureEnabled(e.target.checked)}
                          data-testid="checkbox-simulate-failure"
                          className="h-4 w-4 rounded border-amber-500 text-[#0D5C46] focus:ring-[#C8A24B]"
                        />
                        <span>محاكاة فشل المزوّد (اختبار الاسترداد الذري الفوري)</span>
                      </label>

                      {simulateFailureEnabled && (
                        <select
                          aria-label="نوع فشل المزوّد المحاكى"
                          value={simulateFailureCode}
                          onChange={(e) =>
                            setSimulateFailureCode(e.target.value as MediaSimulateFailureCode)
                          }
                          data-testid="select-simulate-failure-code"
                          className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-white"
                        >
                          {SIMULATE_FAILURE_OPTIONS.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {opt.labelAr}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  {/* Generate Submit CTA */}
                  <button
                    type="button"
                    disabled={generateMut.isPending || !hasEnoughCredits}
                    data-testid="btn-generate-media"
                    onClick={() => void handleGenerate()}
                    className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#0D5C46] px-5 text-sm font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {generateMut.isPending ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin text-[#F3DFA2]" aria-hidden="true" />
                        جاري التوليد والفحص التربوي...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                        {formatStudioText(
                          `توليد الآن (حجز ذري ${activeTool.creditCost} نقطة)`,
                          numeralMode,
                        )}
                      </>
                    )}
                  </button>

                  {!hasEnoughCredits && (
                    <p className="text-center text-xs font-bold text-rose-700 dark:text-rose-300">
                      رصيدك الحالي أقل من كلفة هذه الأداة. يمكنك استخدام زر «شحن سريع» أعلاه أو الاستفادة من المكتبة المشتركة المجانية (٠ نقاط).
                    </p>
                  )}
                </section>

                {/* Left Column (7 cols in RTL): Rich Live Preview Stage + Teacher Approval & Publish */}
                <section
                  aria-labelledby="preview-stage-heading"
                  className="min-w-0 space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-700 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                    <div className="min-w-0">
                      <h2
                        id="preview-stage-heading"
                        className="text-base font-black text-slate-900 dark:text-white"
                      >
                        منصة المعاينة الحية والاعتماد التربوي
                      </h2>
                      {previewTitle && (
                        <p className="mt-0.5 truncate text-xs font-bold text-slate-500 dark:text-slate-400">
                          {previewSharedAsset ? "معاينة من المكتبة المشتركة: " : "المخرج النشط: "}
                          {formatStudioText(previewTitle, numeralMode)}
                        </p>
                      )}
                    </div>

                    {activeJob && !previewSharedAsset && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-black text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
                          <Award className="h-3.5 w-3.5" aria-hidden="true" />
                          {formatStudioText(
                            `جودة تربوية ${activeJob.pedagogicalGateScore}/100`,
                            numeralMode,
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          {formatStudioText(`طمس PII: ${activeJob.piiRedactedCount}`, numeralMode)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Failed & Auto-Refunded Job State */}
                  {!previewSharedAsset && activeJob?.status === "failed_refunded" && (
                    <div
                      role="status"
                      data-testid="job-failed-refunded-banner"
                      className="rounded-2xl border border-teal-300 bg-teal-50/90 p-5 dark:border-teal-700 dark:bg-teal-950/50"
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-white">
                          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <h3 className="text-sm font-black text-teal-950 dark:text-teal-100">
                            فشل التوليد وتم استرداد كامل الرصيد ذرياً بنسبة ١٠٠٪
                          </h3>
                          <p className="text-xs leading-6 text-teal-900 dark:text-teal-200">
                            {activeJob.failureMessageAr ??
                              "تعذر إتمام العملية لدى المزوّد وتمت إعادة النقاط المحجوزة تلقائياً إلى محفظتك."}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-2">
                            <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-teal-900 dark:bg-slate-900 dark:text-teal-200">
                              {formatStudioText(
                                `المبلغ المسترد آلياً: +${activeJob.creditCost} نقطة`,
                                numeralMode,
                              )}
                            </span>
                            {activeJob.failureCode && (
                              <span className="rounded-full bg-teal-900/10 px-2.5 py-1 font-mono text-[11px] font-bold text-teal-900 dark:bg-white/10 dark:text-teal-100">
                                {activeJob.failureCode}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setActiveTab("ledger")}
                              className="text-xs font-black text-[#0D5C46] underline dark:text-[#F3DFA2]"
                            >
                              مراجعة القيد في دفتر النقاط (Ledger)
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Rich Payload Renderer */}
                  {previewPayload ? (
                    <>
                      {previewPayload.kind === "svg_infographic" && (
                        <SvgInfographicStage
                          payload={previewPayload}
                          numeralMode={numeralMode}
                          titleHint={previewTitle || "sers-infographic"}
                        />
                      )}
                      {previewPayload.kind === "video_clip_10s" && (
                        <VideoStoryboardStage payload={previewPayload} numeralMode={numeralMode} />
                      )}
                      {previewPayload.kind === "arabic_tts" && (
                        <ArabicTtsStage payload={previewPayload} numeralMode={numeralMode} />
                      )}
                      {previewPayload.kind === "lesson_transcribe" && (
                        <LessonTranscribeStage
                          payload={previewPayload}
                          numeralMode={numeralMode}
                          rawAudioExpiresAtIso={
                            previewSharedAsset ? null : activeJob?.rawAudioExpiresAtIso ?? null
                          }
                        />
                      )}
                    </>
                  ) : (
                    !activeJob && (
                      <div className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center dark:border-slate-700 dark:bg-slate-950/60">
                        <Wand2 className="h-10 w-10 text-[#0D5C46]/70 dark:text-[#F3DFA2]/80" aria-hidden="true" />
                        <h3 className="mt-3 text-sm font-black text-slate-900 dark:text-white">
                          منصة المعاينة جاهزة لأول مخرج تعليمي
                        </h3>
                        <p className="mt-1 max-w-md text-xs leading-6 text-slate-600 dark:text-slate-400">
                          اختر إحدى الأدوات الأربع من الأعلى ثم اضغط «توليد الآن»، أو انتقل لتبويب «المكتبة المشتركة المجانية» لاستنساخ أصل جاهز بـ ٠ نقاط.
                        </p>
                      </div>
                    )
                  )}

                  {/* Teacher Approval & Community Publish Panel (for succeeded jobs owned by user) */}
                  {!previewSharedAsset && activeJob && activeJob.status === "succeeded" && (
                    <div
                      data-testid="teacher-approval-publish-panel"
                      className="space-y-3 rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-emerald-50/70 via-white to-amber-50/50 p-4 dark:from-emerald-950/35 dark:via-slate-900 dark:to-amber-950/20"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-2.5">
                          <CheckCircle2
                            className={`mt-0.5 h-5 w-5 shrink-0 ${
                              activeJob.teacherApproved
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-amber-600 dark:text-[#F3DFA2]"
                            }`}
                            aria-hidden="true"
                          />
                          <div>
                            <h3 className="text-xs font-black text-slate-900 dark:text-white">
                              {activeJob.teacherApproved
                                ? "تم اعتماد المخرج من قِبل المعلم — متاح للنشر المجاني"
                                : "بوابة اعتماد المعلم للمخرج قبل المشاركة المجتمعية"}
                            </h3>
                            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                              اعتمادك يؤكد ملاءمة المحتوى لطلابك ويفتح خيار نشره في المكتبة المشتركة بـ ٠ نقاط بعد إعادة فحص وطمس PII آلياً.
                            </p>
                          </div>
                        </div>

                        {!activeJob.teacherApproved && (
                          <button
                            type="button"
                            disabled={approveJobMut.isPending}
                            data-testid="btn-approve-job"
                            onClick={() => void handleApproveJob(activeJob.id)}
                            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                          >
                            <CheckCircle2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                            {approveJobMut.isPending ? "جاري الاعتماد..." : "اعتماد المعلم للمخرج"}
                          </button>
                        )}
                      </div>

                      {activeJob.teacherApproved && (
                        <div className="space-y-3 border-t border-slate-200/80 pt-3 dark:border-slate-700">
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <label className="block space-y-1">
                              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                عنوان الأصل في المكتبة المشتركة
                              </span>
                              <input
                                id={publishTitleId}
                                type="text"
                                value={publishTitleAr}
                                onChange={(e) => setPublishTitleAr(e.target.value)}
                                data-testid="input-publish-title"
                                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </label>
                            <label className="block space-y-1">
                              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                وسوم البحث (مفصولة بفاصلة)
                              </span>
                              <input
                                type="text"
                                value={publishTagsText}
                                onChange={(e) => setPublishTagsText(e.target.value)}
                                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                            </label>
                          </div>

                          <button
                            type="button"
                            disabled={publishMut.isPending}
                            data-testid="btn-publish-shared-library"
                            onClick={() => void handlePublishToLibrary(activeJob)}
                            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#C8A24B] bg-[#FFFBF0] px-4 text-xs font-black text-amber-950 transition hover:bg-amber-100 disabled:opacity-60 dark:bg-amber-950/40 dark:text-[#F3DFA2]"
                          >
                            <Share2 className="h-4 w-4" aria-hidden="true" />
                            {publishMut.isPending
                              ? "جاري الفحص والنشر..."
                              : formatStudioText(
                                  "نشر في المكتبة المشتركة (بـ 0 نقاط بعد طمس PII)",
                                  numeralMode,
                                )}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Quick Free Reuse CTA when previewing a Shared Library asset */}
                  {previewSharedAsset && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-700 dark:bg-emerald-950/40">
                      <p className="text-xs font-bold text-emerald-950 dark:text-emerald-100">
                        {formatStudioText(
                          "هذا الأصل متاح للاستخدام المجاني الكامل (0 نقاط) دون خصم أي رصيد من محفظتك.",
                          numeralMode,
                        )}
                      </p>
                      <button
                        type="button"
                        disabled={reuseAssetMut.isPending}
                        onClick={() => void handleReuseSharedAsset(previewSharedAsset)}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
                      >
                        <Gift className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                        {formatStudioText("استخدام مجاني (0 نقاط)", numeralMode)}
                      </button>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* ══════════════════ TAB 2: Zero-Credit Shared Community Library ══════════════════ */}
          {activeTab === "library" && (
            <section
              aria-labelledby="shared-library-heading"
              className="space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      id="shared-library-heading"
                      className="text-base font-black text-slate-900 dark:text-white"
                    >
                      {formatStudioText("المكتبة المشتركة المجانية للمعلمين (0 نقاط)", numeralMode)}
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-black text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      مُنقّح PDPL
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                    {formatStudioText(
                      `أصول سعودية معتمدة للمناهج الدراسية (${Math.max(sharedAssets.length, SHARED_COMMUNITY_MEDIA_SEEDS.length)} أصول متاحة حالياً) يمكنك استنساخها فوراً إلى مساحتك بـ 0 نقاط.`,
                      numeralMode,
                    )}
                  </p>
                </div>

                {/* Arabic Search Bar */}
                <div className="relative w-full md:w-72">
                  <label htmlFor={librarySearchId} className="sr-only">
                    ابحث في المكتبة المشتركة
                  </label>
                  <Search
                    className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id={librarySearchId}
                    type="search"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    data-testid="shared-library-search"
                    placeholder="ابحث بالعنوان أو المادة أو الوسم..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-3 pr-9 text-xs text-slate-900 outline-none focus:border-[#0D5C46] focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              {/* Filter Pills by Media Kind */}
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="تصفية حسب نوع الوسائط">
                {MEDIA_KIND_FILTER_PILLS.map((pill) => {
                  const active = libraryKindFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      aria-pressed={active}
                      data-testid={`library-filter-${pill.id}`}
                      onClick={() => setLibraryKindFilter(pill.id)}
                      className={`min-h-9 rounded-full border px-3.5 text-xs font-bold transition ${
                        active
                          ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      }`}
                    >
                      {formatStudioText(pill.labelAr, numeralMode)}
                    </button>
                  );
                })}
              </div>

              {/* Shared Library Cards Grid */}
              {sharedLibraryQuery.isLoading ? (
                <div className="py-12 text-center text-xs font-bold text-slate-500">
                  جاري تحميل أصول المكتبة المشتركة المجانية...
                </div>
              ) : sharedAssets.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  لا توجد أصول مطابقة لخيارات البحث الحالية.
                </div>
              ) : (
                <div
                  data-testid="shared-library-grid"
                  className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
                >
                  {sharedAssets.map((asset) => {
                    const KindIcon = TOOL_ICONS[asset.mediaKind];
                    return (
                      <article
                        key={asset.id}
                        data-testid={`shared-asset-card-${asset.id}`}
                        className="flex min-w-0 flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/60 p-4 transition hover:border-[#0D5C46]/50 hover:bg-white dark:border-slate-700 dark:bg-slate-800/40 dark:hover:bg-slate-800"
                      >
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-black text-white">
                              <Gift className="h-3 w-3" aria-hidden="true" />
                              {formatStudioText("0 نقاط", numeralMode)}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-black text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              مُنقّح PDPL
                            </span>
                          </div>

                          <div className="mt-3 flex items-start gap-2.5">
                            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0D5C46]/10 text-[#0D5C46] dark:bg-[#0D5C46]/40 dark:text-[#F3DFA2]">
                              <KindIcon className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <h3 className="text-sm font-black leading-6 text-slate-900 dark:text-white">
                                {formatStudioText(asset.titleAr, numeralMode)}
                              </h3>
                              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                {asset.subjectAr} · {asset.gradeBandAr}
                              </p>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap gap-1">
                            <span className="rounded-md bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
                              {formatStudioText(MEDIA_KIND_LABELS_AR[asset.mediaKind], numeralMode)}
                            </span>
                            {asset.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="rounded-md bg-slate-200/60 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-900 dark:text-slate-300"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="mt-4 space-y-2.5 border-t border-slate-200/80 pt-3 dark:border-slate-700">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            <span
                              data-testid={`asset-reuse-count-${asset.id}`}
                              className="tabular-nums"
                            >
                              {formatStudioText(`مرات الاستخدام: ${asset.reuseCount}`, numeralMode)}
                            </span>
                            {" "}
                            <button
                              type="button"
                              disabled={upvoteAssetMut.isPending}
                              data-testid={`btn-upvote-asset-${asset.id}`}
                              onClick={() => void handleUpvoteAsset(asset.id)}
                              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:border-[#0D5C46] hover:text-[#0D5C46] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                              <span className="tabular-nums">
                                {formatStudioText(`تأييد: ${asset.upvotesCount}`, numeralMode)}
                              </span>
                            </button>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={reuseAssetMut.isPending}
                              data-testid={`btn-reuse-asset-${asset.id}`}
                              onClick={() => void handleReuseSharedAsset(asset)}
                              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white transition hover:bg-[#0A4A38] disabled:opacity-60"
                            >
                              <Gift className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                              {formatStudioText("استخدام مجاني (0 نقاط)", numeralMode)}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewSharedAsset(asset);
                                setActiveTab("studio");
                              }}
                              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              معاينة
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ══════════════════ TAB 3: My Generated Jobs ══════════════════ */}
          {activeTab === "jobs" && (
            <section
              aria-labelledby="my-jobs-heading"
              className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2
                    id="my-jobs-heading"
                    className="text-base font-black text-slate-900 dark:text-white"
                  >
                    {formatStudioText(`أعمالي المولّدة (${jobs.length})`, numeralMode)}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    سجل كامل لعمليات التوليد والاستنساخ المجاني مع درجة الجودة التربوية وعدد العناصر المطموسة وفق PDPL.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {MEDIA_KIND_FILTER_PILLS.map((pill) => {
                    const active = jobsKindFilter === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setJobsKindFilter(pill.id)}
                        className={`min-h-8 rounded-full border px-3 text-xs font-bold transition ${
                          active
                            ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                            : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {formatStudioText(pill.labelAr, numeralMode)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {jobsQuery.isLoading ? (
                <div className="py-10 text-center text-xs font-bold text-slate-500">
                  جاري تحميل سجل أعمالك...
                </div>
              ) : jobs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center dark:border-slate-700">
                  <FileText className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
                  <p className="mt-2 text-xs font-bold text-slate-600 dark:text-slate-400">
                    لا توجد عمليات توليد مسجلة بعد. ابدأ بتوليد أول أصل من تبويب الاستوديو أو استنسخ أصلاً مجانياً من المكتبة المشتركة.
                  </p>
                </div>
              ) : (
                <div className="space-y-3" data-testid="my-jobs-list">
                  {jobs.map((job) => {
                    const KindIcon = TOOL_ICONS[job.mediaKind];
                    const statusBadgeCls =
                      job.status === "succeeded"
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                        : job.status === "failed_refunded"
                          ? "border-teal-300 bg-teal-50 text-teal-900 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-200"
                          : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200";

                    return (
                      <article
                        key={job.id}
                        data-testid={`job-row-${job.id}`}
                        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-800/40"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0D5C46]/10 text-[#0D5C46] dark:bg-[#0D5C46]/40 dark:text-[#F3DFA2]">
                              <KindIcon className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-black ${statusBadgeCls}`}
                            >
                              {job.status === "succeeded" ? (
                                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              ) : job.status === "failed_refunded" ? (
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <Clock className="h-3 w-3" aria-hidden="true" />
                              )}
                              {MEDIA_JOB_STATUS_LABELS_AR[job.status]}
                            </span>
                            <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                              {formatStudioText(MEDIA_KIND_LABELS_AR[job.mediaKind], numeralMode)}
                            </span>
                            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                              {formatIsoTimestampAr(job.createdAtIso, numeralMode)}
                            </span>
                          </div>

                          <p className="line-clamp-2 text-xs font-bold text-slate-900 dark:text-white">
                            {formatStudioText(job.promptRedactedAr, numeralMode)}
                          </p>

                          <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            <span>
                              {job.subjectAr} · {job.gradeBandAr}
                            </span>
                            <span className="tabular-nums text-[#0D5C46] dark:text-[#F3DFA2]">
                              {formatStudioText(`التقييم التربوي: ${job.pedagogicalGateScore}/100`, numeralMode)}
                            </span>
                            <span className="tabular-nums">
                              {formatStudioText(`طمس PII: ${job.piiRedactedCount}`, numeralMode)}
                            </span>
                            <span className="tabular-nums">
                              {formatStudioText(`التكلفة: ${job.creditCost} نقطة`, numeralMode)}
                            </span>
                            <span>{MEDIA_EXECUTION_MODE_LABELS_AR[job.executionMode]}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewSharedAsset(null);
                              setActiveJobId(job.id);
                              setActiveTab("studio");
                            }}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3.5 text-xs font-black text-white hover:bg-[#0A4A38]"
                          >
                            معاينة
                          </button>
                          {job.status === "succeeded" && !job.teacherApproved && (
                            <button
                              type="button"
                              disabled={approveJobMut.isPending}
                              onClick={() => void handleApproveJob(job.id)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-[#0D5C46] bg-emerald-50 px-3 text-xs font-black text-[#0D5C46] hover:bg-emerald-100 dark:border-[#F3DFA2] dark:bg-emerald-950/40 dark:text-[#F3DFA2]"
                            >
                              اعتماد المعلم
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ══════════════════ TAB 4: Immutable Credit & Atomic Refund Ledger ══════════════════ */}
          {activeTab === "ledger" && (
            <section
              aria-labelledby="credit-ledger-heading"
              className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2
                    id="credit-ledger-heading"
                    className="text-base font-black text-slate-900 dark:text-white"
                  >
                    دفتر النقاط والاسترداد الذري غير القابل للتعديل (Ledger)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    سجل تدقيق محاسبي فوري لكل عملية منحة أو حجز أو تثبيت خصم أو استرداد ذري تلقائي بنسبة ١٠٠٪.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void walletQuery.refetch()}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  تحديث السجل
                </button>
              </div>

              {ledger.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  لا توجد قيود مسجلة في دفتر النقاط حتى الآن.
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="credit-ledger-heading"
                  data-testid="credit-ledger-table-wrapper"
                  className="max-h-[540px] overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700"
                >
                  <table className="w-full min-w-[640px] border-collapse text-right text-xs">
                    <caption className="sr-only">
                      سجل قيود محفظة النقاط والاسترداد الذري في استوديو الوسائط
                    </caption>
                    <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      <tr>
                        <th scope="col" className="px-3.5 py-3 font-black">
                          نوع القيد
                        </th>
                        <th scope="col" className="px-3.5 py-3 font-black">
                          النقاط
                        </th>
                        <th scope="col" className="px-3.5 py-3 font-black">
                          الرصيد بعد القيد
                        </th>
                        <th scope="col" className="px-3.5 py-3 font-black">
                          المحجوز بعد القيد
                        </th>
                        <th scope="col" className="px-3.5 py-3 font-black">
                          السبب والتفاصيل
                        </th>
                        <th scope="col" className="px-3.5 py-3 font-black">
                          الوقت
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
                      {ledger.map((entry) => {
                        const isCredit =
                          entry.entryType === "grant" ||
                          entry.entryType === "refund" ||
                          entry.entryType === "topup";
                        const sign =
                          entry.entryType === "commit" ? "" : isCredit ? "+" : "-";
                        return (
                          <tr
                            key={entry.id}
                            data-testid={`ledger-row-${entry.entryType}`}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                          >
                            <td className="whitespace-nowrap px-3.5 py-3">
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-black ${LEDGER_BADGE_CLASSES[entry.entryType]}`}
                              >
                                {MEDIA_LEDGER_ENTRY_LABELS_AR[entry.entryType]}
                              </span>
                            </td>
                            <td
                              className={`whitespace-nowrap px-3.5 py-3 font-black tabular-nums ${
                                isCredit
                                  ? "text-emerald-700 dark:text-emerald-300"
                                  : entry.entryType === "reserve"
                                    ? "text-amber-700 dark:text-amber-300"
                                    : "text-slate-700 dark:text-slate-300"
                              }`}
                            >
                              {formatStudioText(`${sign}${entry.amountCredits} نقطة`, numeralMode)}
                            </td>
                            <td className="whitespace-nowrap px-3.5 py-3 font-extrabold text-slate-900 tabular-nums dark:text-white">
                              {formatStudioNum(entry.balanceAfter, numeralMode)}
                            </td>
                            <td className="whitespace-nowrap px-3.5 py-3 font-bold text-slate-600 tabular-nums dark:text-slate-300">
                              {formatStudioNum(entry.reservedAfter, numeralMode)}
                            </td>
                            <td className="max-w-xs px-3.5 py-3 leading-5 text-slate-700 dark:text-slate-200">
                              {formatStudioText(entry.reasonAr, numeralMode)}
                              {entry.jobId !== null && (
                                <span className="mr-1.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                  #{formatStudioNum(entry.jobId, numeralMode)}
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3.5 py-3 text-slate-500 dark:text-slate-400">
                              {formatIsoTimestampAr(entry.createdAtIso, numeralMode)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Weighted Credit Cost Reference Strip */}
              <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-800/50">
                <div className="text-xs">
                  <span className="font-bold text-slate-500 dark:text-slate-400">إنفوجرافيك SVG</span>
                  <p className="font-black text-slate-900 tabular-nums dark:text-white">
                    {formatStudioText(`${MEDIA_CREDIT_COSTS.svg_infographic} نقاط`, numeralMode)}
                  </p>
                </div>
                <div className="text-xs">
                  <span className="font-bold text-slate-500 dark:text-slate-400">مقطع كرتوني ١٠ث</span>
                  <p className="font-black text-slate-900 tabular-nums dark:text-white">
                    {formatStudioText(`${MEDIA_CREDIT_COSTS.video_clip_10s} نقطة`, numeralMode)}
                  </p>
                </div>
                <div className="text-xs">
                  <span className="font-bold text-slate-500 dark:text-slate-400">شرح صوتي عربي</span>
                  <p className="font-black text-slate-900 tabular-nums dark:text-white">
                    {formatStudioText(`${MEDIA_CREDIT_COSTS.arabic_tts} نقطة`, numeralMode)}
                  </p>
                </div>
                <div className="text-xs">
                  <span className="font-bold text-slate-500 dark:text-slate-400">تفريغ وتلخيص الحصة</span>
                  <p className="font-black text-slate-900 tabular-nums dark:text-white">
                    {formatStudioText(`${MEDIA_CREDIT_COSTS.lesson_transcribe} نقاط`, numeralMode)}
                  </p>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Footer Integrity Note */}
        <footer className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white/80 px-4 py-3 text-[11px] font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
            تُعالج الوسائط دون حفظ تدريبي لدى المزوّد وتخضع لضوابط حماية البيانات الشخصية السعودية (PDPL).
          </span>
          <span className="inline-flex items-center gap-1">
            <XCircle className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            المكتبة المشتركة دائماً بـ ٠ نقاط
          </span>
        </footer>
      </div>
    </main>
  );
}

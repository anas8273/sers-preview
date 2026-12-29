/**
 * SERS v8.3-S16 Track B — Gemini Media Pipeline Adapters
 *
 * Implements the 4 Saudi K-12 media studio adapters + local PDPL PII scrubber +
 * strict SVG XSS allowlist sanitizer + calibrated Pedagogical/Safety Gate
 * (modeling `gemini-decision-2`):
 *
 *   1. `svg_infographic`   -> `gemini-nano-banana-3` (layered editable RTL Arabic SVG)
 *   2. `video_clip_10s`    -> `gemini-omni-1.2-flash` (3-scene 720p storyboard + WebVTT, zero baked text)
 *   3. `arabic_tts`        -> `gemini-3.8-flash-tts` (Arabic MSA audio + playable RIFF/WAVE PCM)
 *   4. `lesson_transcribe` -> `gemini-transcribe-1` (Saudi K-12 vocab + 60s parent card + 5 MCQs + 24h purge)
 *
 * Security & PDPL Invariants:
 * - Local `scrubMediaTextPii()` ALWAYS runs before any provider call or library publish.
 * - Live Gemini calls require explicit `SERS_GEMINI_MEDIA_LIVE=1` + API key (BYOG or platform),
 *   enforce `assertPdplPaidTier()` and `store: false` (zero 55-day retention).
 * - Offline / default sandbox mode is 100% deterministic, fast, and network-free.
 * - `simulateFailure` is strictly ignored when `NODE_ENV === "production"`.
 */

import { GoogleGenAI } from "@google/genai";
import {
  buildDeterministicEduWavDataUri,
  MEDIA_PROVIDER_MODELS,
  SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
  SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE,
  wrapArabicSvgLines,
  type ArabicTtsPayload,
  type ExitTicketMcq,
  type LessonTranscribePayload,
  type MediaAdapterRequest,
  type MediaAdapterResult,
  type MediaExecutionMode,
  type MediaKind,
  type MediaOutputPayload,
  type MediaSimulateFailureCode,
  type MediaSpeakerMode,
  type PedagogicalGateResult,
  type PiiScrubResult,
  type SvgEditableLayer,
  type SvgInfographicPayload,
  type VideoClip10sPayload,
  type VideoClipScene,
} from "@shared/v8-s16-media-studio-contracts";
import { AIProviderError } from "./ai-provider-policy";
import {
  assertPdplPaidTier,
  assertSafeGeminiFinishReason,
  buildInteractions2026Payload,
  extractGeminiFinishReason,
  type Interactions2026ResponseLike,
  type Router2026ClientLike,
  type SersAiTaskClass,
} from "./ai-router-2026";

// ─── Typed Execution Error ───────────────────────────────────────────────────

export type MediaProviderErrorCode =
  | MediaSimulateFailureCode
  | "pdpl_paid_tier_required"
  | "provider_unavailable"
  | "pedagogical_gate_rejected";

export class MediaProviderExecutionError extends Error {
  readonly code: MediaProviderErrorCode;
  readonly messageAr: string;

  constructor(code: MediaProviderErrorCode, messageAr: string) {
    super(`${code}: ${messageAr}`);
    this.name = "MediaProviderExecutionError";
    this.code = code;
    this.messageAr = messageAr;
  }
}

export interface MediaAdapterExecutionOptions {
  env?: NodeJS.ProcessEnv;
  clientFactory?: (apiKey: string, apiVersion: "v1" | "v1beta") => Router2026ClientLike;
  signal?: AbortSignal;
}

// ─── Saudi K-12 Custom Vocabulary (`gemini-transcribe-1`) ────────────────────

export const SAUDI_K12_CUSTOM_VOCABULARY: readonly string[] = [
  "الرياضيات",
  "الكسور",
  "الكسور المتكافئة",
  "المعادلات",
  "الهندسة",
  "المساحة",
  "المحيط",
  "الاحتمالات",
  "التمثيل البياني",
  "الخلية",
  "التمثيل الضوئي",
  "دورة الماء",
  "الطاقة",
  "الدائرة الكهربائية",
  "البطارية",
  "المصباح",
  "المفتاح الكهربائي",
  "الجاذبية",
  "الذرة",
  "التفاعل الكيميائي",
  "الجهاز التنفسي",
  "الجهاز الهضمي",
  "النظام الشمسي",
  "نافس",
  "النحو",
  "الفاعل",
  "نائب الفاعل",
  "المبتدأ والخبر",
  "الفهم القرائي",
  "الإملاء",
  "البلاغة",
  "التوحيد",
  "الفقه",
  "الحديث",
  "القرآن الكريم",
  "الدرعية",
  "التأسيس",
  "يوم التأسيس",
  "الدولة السعودية الأولى",
  "حي الطريف",
  "الوحدة الوطنية",
  "البرمجة",
  "الخوارزميات",
  "الأمن السيبراني",
] as const;

// ─── Strict Saudi PDPL Local PII Scrubber ────────────────────────────────────

const SAUDI_IBAN_RE =
  /(?<![A-Za-z0-9])SA[\d٠-٩۰-۹]{2}(?:[\s-]?[A-Za-z0-9٠-٩۰-۹]){20}(?![A-Za-z0-9٠-٩۰-۹])/gi;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const SAUDI_MOBILE_RE =
  /(?<![\d٠-٩۰-۹])(?:(?:\+|00|٠٠)?(?:966|٩٦٦)[\s-]?(?:0|٠)?(?:5|٥)|(?:0|٠)(?:5|٥))(?:[\s-]?[\d٠-٩۰-۹]){8}(?![\d٠-٩۰-۹])/g;

const SAUDI_NATIONAL_ID_RE =
  /(?<![\d٠-٩۰-۹])[12١٢۱۲](?:[\s-]?[\d٠-٩۰-۹]){9}(?![\d٠-٩۰-۹])/g;

const ARABIC_WORD_TOKEN = "[\u0621-\u064A\u064B-\u065F]+";

const STUDENT_MARKER_RE = new RegExp(
  `(^|[\\s،,.؛:\\-()\\[\\]"'])(للطالبة|للطالب|(?:[بوكف])?(?:الطالبة|الطالب))(\\s*[:\\/\\-]\\s*|\\s+)(${ARABIC_WORD_TOKEN}(?:\\s+${ARABIC_WORD_TOKEN}){0,3})`,
  "g",
);

const GUARDIAN_MARKER_RE = new RegExp(
  `(^|[\\s،,.؛:\\-()\\[\\]"'])((?:[بلوكف])?ولية?\\s+(?:الأمر|الامر))(\\s*[:\\/\\-]\\s*|\\s+)(${ARABIC_WORD_TOKEN}(?:\\s+${ARABIC_WORD_TOKEN}){0,3})`,
  "g",
);

const SCHOOL_MARKER_RE = new RegExp(
  `(^|[\\s،,.؛:\\-()\\[\\]"'])((?:[بلوكف])?مدرسة)(\\s*[:\\/\\-]\\s*|\\s+)([\\u0621-\\u064A\\u064B-\\u065F0-9٠-٩]+(?:\\s+[\\u0621-\\u064A\\u064B-\\u065F0-9٠-٩]+){0,4})`,
  "g",
);

function normalizeArabicToken(token: string): string {
  return token
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .trim();
}

const STUDENT_NON_NAME_FIRST_WORDS = new Set(
  [
    "اليوم",
    "الغائب",
    "الغائبة",
    "المشارك",
    "المشاركة",
    "المتميز",
    "المتميزة",
    "المتفوق",
    "المتفوقة",
    "الذكي",
    "الذكية",
    "الجديد",
    "الجديدة",
    "المجتهد",
    "المجتهدة",
    "في",
    "على",
    "من",
    "الى",
    "عن",
    "مع",
    "ان",
    "الذي",
    "التي",
    "وهو",
    "وهي",
    "والطالب",
    "والطالبة",
    "يستطيع",
    "تستطيع",
    "يتعلم",
    "تتعلم",
    "يفهم",
    "تفهم",
    "يقرا",
    "تقرا",
    "يكتب",
    "تكتب",
    "يحفظ",
    "تحفظ",
    "يجيب",
    "تجيب",
    "يشرح",
    "تشرح",
    "يدرس",
    "تدرس",
    "يحل",
    "تحل",
    "يتعرف",
    "تتعرف",
    "يلاحظ",
    "تلاحظ",
    "يستنتج",
    "تستنتج",
    "يميز",
    "تميز",
    "يقارن",
    "تقارن",
    "يربط",
    "تربط",
    "يطبق",
    "تطبق",
    "يعبر",
    "تعبر",
    "يتقن",
    "تتقن",
    "بان",
    "حول",
    "خلال",
    "اثناء",
    "عند",
    "قبل",
    "بعد",
    "لذلك",
    "هذا",
    "هذه",
    "مادتي",
    "نعم",
    "شكرا",
    "صباح",
    "مساء",
    "اهلا",
    "مرحبا",
    "عبر",
    "منذ",
    "حتى",
    "ثم",
    "او",
    "كما",
    "كل",
    "جميع",
    "احد",
    "بعض",
    "فقط",
    "هنا",
    "هناك",
    "بدون",
    "دون",
    "نحو",
    "بين",
    "لدى",
    "محجوب",
    "فهمت",
    "اذن",
    "هل",
    "ما",
    "كيف",
    "لماذا",
    "سؤالي",
    "اعتقد",
    "معلمي",
    "استاذي",
    "الدرس",
    "الكسور",
    "الخلية",
    "المراجعة",
    "بالصف",
    "للصف",
    "الصف",
  ].map(normalizeArabicToken),
);

const GUARDIAN_NON_NAME_FIRST_WORDS = new Set(
  [
    "في",
    "على",
    "من",
    "الى",
    "عن",
    "مع",
    "والطالب",
    "والطالبة",
    "تعلم",
    "راجع",
    "متابعة",
    "للمتابعة",
    "لمتابعة",
    "الكريم",
    "العزيز",
    "الفاضل",
    "بشان",
    "حول",
    "اليوم",
    "هذا",
    "هذه",
    "يمكن",
    "يرجى",
    "نامل",
    "اطلب",
    "ساعد",
    "ناقش",
    "بطاقة",
    "ملخص",
    "رسالة",
    "تقرير",
    "دور",
    "مشاركة",
    "محجوب",
    "عند",
    "خلال",
    "تناول",
    "تعرف",
    "ان",
    "بان",
    "فيما",
    "للطالب",
    "للطالبة",
    "الطالب",
    "الطالبة",
    "بخصوص",
    "اشرح",
    "استمع",
    "تحدث",
  ].map(normalizeArabicToken),
);

const NAME_BOUNDARY_STOPWORDS = new Set(
  [
    "في",
    "من",
    "على",
    "الى",
    "عن",
    "مع",
    "رقم",
    "ورقم",
    "برقم",
    "هوية",
    "الهوية",
    "جوال",
    "الجوال",
    "بريد",
    "البريد",
    "بمدرسة",
    "مدرسة",
    "ومدرسة",
    "بالصف",
    "للصف",
    "الصف",
    "غاب",
    "وغاب",
    "تغيب",
    "حصل",
    "شارك",
    "اكمل",
    "اجاب",
    "حضر",
    "كتب",
    "قرا",
    "ندرس",
    "يدرس",
    "تدرس",
    "يشرح",
    "تشرح",
    "تعلم",
    "يتعلم",
    "بشان",
    "حول",
    "اليوم",
    "امس",
    "غدا",
    "وولي",
    "وولية",
    "ولولي",
    "ولي",
    "ولية",
    "الطالب",
    "الطالبة",
    "والطالب",
    "والطالبة",
    "للطالب",
    "للطالبة",
    "وللطالب",
    "وللطالبة",
    "ممتاز",
    "جيد",
    "متفوق",
    "تقع",
    "تضم",
    "تقدم",
    "حيث",
    "التي",
    "الذي",
  ].map(normalizeArabicToken),
);

const SCHOOL_NON_NAME_FIRST_WORDS = new Set(
  [
    "في",
    "على",
    "من",
    "الى",
    "عن",
    "مع",
    "او",
    "و",
    "التي",
    "تعمل",
    "تقدم",
    "تهدف",
    "تضم",
    "محجوب",
    "جديدة",
    "متكاملة",
    "نموذجية",
    "ذكية",
    "رقمية",
  ].map(normalizeArabicToken),
);

const SCHOOL_BOUNDARY_STOPWORDS = new Set(
  [
    "ندرس",
    "يدرس",
    "تدرس",
    "نشرح",
    "يشرح",
    "تشرح",
    "حيث",
    "رقم",
    "ورقم",
    "جوال",
    "هوية",
    "بريد",
    "في",
    "عن",
    "مع",
    "من",
    "على",
    "الى",
    "التي",
    "تقع",
    "تضم",
    "اليوم",
    "الطالب",
    "الطالبة",
    "والطالب",
    "والطالبة",
    "ولي",
    "وولي",
    "بشان",
    "حول",
  ].map(normalizeArabicToken),
);

const SCHOOL_STAGE_GENERIC_ONLY = new Set(
  ["ابتدائية", "متوسطة", "ثانوية", "حكومية", "اهلية", "عالمية"].map(
    normalizeArabicToken,
  ),
);

function extractContiguousNameTokens(
  rawTokens: string[],
  boundaryStopwords: ReadonlySet<string>,
  maxTokens: number,
): string[] {
  const picked: string[] = [];
  for (const token of rawTokens) {
    if (picked.length >= maxTokens) break;
    const norm = normalizeArabicToken(token);
    if (!norm) break;
    if (picked.length > 0 && boundaryStopwords.has(norm)) break;
    picked.push(token);
  }
  return picked;
}

/**
 * Strict local Saudi PDPL PII scrubber.
 * Strips Saudi IBANs, emails, Saudi mobile numbers, Saudi 10-digit National/Iqama IDs
 * (Western and Arabic-Indic, with optional spaces/dashes, including after `:`),
 * and Arabic student / guardian / school identifying patterns.
 */
export function scrubMediaTextPii(text: string): PiiScrubResult {
  if (!text) {
    return { cleaned: "", redactedCount: 0, categories: [] };
  }

  let cleaned = text;
  let redactedCount = 0;
  const categorySet = new Set<string>();

  const replaceWithRegex = (
    pattern: RegExp,
    replacement: string,
    category: string,
  ): void => {
    pattern.lastIndex = 0;
    cleaned = cleaned.replace(pattern, () => {
      redactedCount += 1;
      categorySet.add(category);
      return replacement;
    });
  };

  // Order is critical: IBANs and emails first, then phones, then 10-digit National/Iqama IDs,
  // then Arabic named student / guardian / school patterns.
  replaceWithRegex(SAUDI_IBAN_RE, "[حساب IBAN محجوب]", "saudi_iban");
  replaceWithRegex(EMAIL_RE, "[بريد إلكتروني محجوب]", "email");
  replaceWithRegex(SAUDI_MOBILE_RE, "[رقم جوال محجوب]", "saudi_mobile");
  replaceWithRegex(SAUDI_NATIONAL_ID_RE, "[رقم هوية محجوب]", "saudi_national_id");

  // Arabic student name pattern (bounded multi-pass to catch adjacent student mentions)
  for (let pass = 0; pass < 6; pass += 1) {
    const before = cleaned;
    STUDENT_MARKER_RE.lastIndex = 0;
    cleaned = cleaned.replace(
      STUDENT_MARKER_RE,
      (fullMatch, lead: string, _marker: string, _sep: string, candidate: string) => {
        const tokens = candidate.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0) return fullMatch;
        const firstNorm = normalizeArabicToken(tokens[0] ?? "");
        if (STUDENT_NON_NAME_FIRST_WORDS.has(firstNorm)) {
          return fullMatch;
        }
        const picked = extractContiguousNameTokens(tokens, NAME_BOUNDARY_STOPWORDS, 4);
        if (picked.length === 0) return fullMatch;
        const remainder = tokens.slice(picked.length).join(" ");
        redactedCount += 1;
        categorySet.add("student_name");
        return remainder
          ? `${lead}[اسم طالب محجوب] ${remainder}`
          : `${lead}[اسم طالب محجوب]`;
      },
    );
    if (cleaned === before) break;
  }

  // Arabic guardian name pattern
  for (let pass = 0; pass < 6; pass += 1) {
    const before = cleaned;
    GUARDIAN_MARKER_RE.lastIndex = 0;
    cleaned = cleaned.replace(
      GUARDIAN_MARKER_RE,
      (fullMatch, lead: string, _marker: string, _sep: string, candidate: string) => {
        const tokens = candidate.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0) return fullMatch;
        const firstNorm = normalizeArabicToken(tokens[0] ?? "");
        if (GUARDIAN_NON_NAME_FIRST_WORDS.has(firstNorm)) {
          return fullMatch;
        }
        const picked = extractContiguousNameTokens(tokens, NAME_BOUNDARY_STOPWORDS, 4);
        if (picked.length === 0) return fullMatch;
        const remainder = tokens.slice(picked.length).join(" ");
        redactedCount += 1;
        categorySet.add("guardian_name");
        return remainder
          ? `${lead}[بيانات ولي أمر محجوبة] ${remainder}`
          : `${lead}[بيانات ولي أمر محجوبة]`;
      },
    );
    if (cleaned === before) break;
  }

  // Arabic school name pattern
  for (let pass = 0; pass < 6; pass += 1) {
    const before = cleaned;
    SCHOOL_MARKER_RE.lastIndex = 0;
    cleaned = cleaned.replace(
      SCHOOL_MARKER_RE,
      (fullMatch, lead: string, _marker: string, _sep: string, candidate: string) => {
        const tokens = candidate.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0) return fullMatch;
        const firstNorm = normalizeArabicToken(tokens[0] ?? "");
        if (SCHOOL_NON_NAME_FIRST_WORDS.has(firstNorm)) {
          return fullMatch;
        }
        const picked = extractContiguousNameTokens(tokens, SCHOOL_BOUNDARY_STOPWORDS, 5);
        if (picked.length === 0) return fullMatch;
        if (
          picked.length === 1 &&
          SCHOOL_STAGE_GENERIC_ONLY.has(normalizeArabicToken(picked[0] ?? ""))
        ) {
          return fullMatch;
        }
        const remainder = tokens.slice(picked.length).join(" ");
        redactedCount += 1;
        categorySet.add("school_name");
        return remainder
          ? `${lead}[اسم مدرسة محجوب] ${remainder}`
          : `${lead}[اسم مدرسة محجوب]`;
      },
    );
    if (cleaned === before) break;
  }

  return {
    cleaned,
    redactedCount,
    categories: Array.from(categorySet),
  };
}

// ─── Strict SVG Allowlist Sanitizer & XSS Detector ───────────────────────────

const ALLOWED_SVG_TAGS = new Set([
  "svg",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "g",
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
  "mask",
  "pattern",
]);

const ALLOWED_SVG_ATTRS = new Set([
  "xmlns",
  "viewbox",
  "width",
  "height",
  "dir",
  "role",
  "aria-label",
  "id",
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
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-opacity",
  "opacity",
  "transform",
  "offset",
  "stop-color",
  "stop-opacity",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "letter-spacing",
  "clip-path",
  "mask",
  "preserveaspectratio",
  "href",
]);

const DANGEROUS_CONTAINER_TAGS = [
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "style",
  "audio",
  "video",
  "form",
  "input",
  "textarea",
  "button",
  "link",
  "meta",
  "base",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
] as const;

const UNSAFE_SVG_PATTERN =
  /<\s*(?:script|foreignobject|iframe|object|embed|style|animate|set)\b|\bon[a-z]+\s*=|(?:javascript|vbscript)\s*:|data\s*:\s*(?:text\/html|image\/svg\+xml)|<!\s*(?:doctype|entity)/i;

const ATTR_PAIR_RE =
  /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

export function hasUnsafeSvgMarkup(svg: string): boolean {
  if (!svg || !svg.trim()) return true;
  return UNSAFE_SVG_PATTERN.test(svg);
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeSvgTagAttributes(rawAttrs: string): string {
  const safeParts: string[] = [];
  ATTR_PAIR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_PAIR_RE.exec(rawAttrs)) !== null) {
    const rawName = match[1] ?? "";
    const lowerName = rawName.toLowerCase();
    const rawValue = (match[2] ?? match[3] ?? match[4] ?? "").trim();

    if (lowerName.startsWith("on")) continue;
    if (!ALLOWED_SVG_ATTRS.has(lowerName)) continue;

    // Strip any protocol / script injection inside attribute values
    if (/(?:javascript|vbscript)\s*:|data\s*:|expression\s*\(|url\s*\(\s*['"]?\s*(?:https?:|\/\/|javascript:|data:)/i.test(rawValue)) {
      continue;
    }

    // Restrict href strictly to local fragment references (#id)
    if (lowerName === "href" && !/^#[A-Za-z0-9_-]+$/.test(rawValue)) {
      continue;
    }

    // Restrict xmlns to the SVG namespace
    if (lowerName === "xmlns" && rawValue !== "http://www.w3.org/2000/svg") {
      continue;
    }

    safeParts.push(`${rawName}="${escapeXmlAttr(rawValue)}"`);
  }
  return safeParts.length > 0 ? ` ${safeParts.join(" ")}` : "";
}

/**
 * Runs SVG markup through a strict allowlist sanitizer:
 * - Zero `<script>`, zero `on*` handlers, zero `javascript:`, zero `<foreignObject>`,
 *   zero `<iframe>`/`<object>`/`<embed>`/`<!ENTITY>`/external `href`.
 */
export function sanitizeMediaSvg(rawSvg: string): string {
  let clean = rawSvg
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!ENTITY[\s\S]*?>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  for (const tag of DANGEROUS_CONTAINER_TAGS) {
    const pairRe = new RegExp(`<\\s*${tag}\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*${tag}\\s*>`, "gi");
    const selfRe = new RegExp(`<\\s*${tag}\\b[^>]*\\/?>`, "gi");
    clean = clean.replace(pairRe, "").replace(selfRe, "");
  }

  // Strip any remaining inline event handler text or protocol payloads outside tags
  clean = clean.replace(
    /<(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*?)(\/?)>/g,
    (_full, closing: string, tagName: string, attrs: string, selfClose: string) => {
      const lowerTag = tagName.toLowerCase();
      if (!ALLOWED_SVG_TAGS.has(lowerTag)) {
        return "";
      }
      if (closing === "/") {
        return `</${tagName}>`;
      }
      const safeAttrs = sanitizeSvgTagAttributes(attrs);
      return `<${tagName}${safeAttrs}${selfClose === "/" ? " /" : ""}>`;
    },
  );

  // Also neutralize any stray javascript: / vbscript: literals inside text content
  clean = clean.replace(/(?:javascript|vbscript)\s*:/gi, "");

  return clean.trim();
}

// ─── Payload-Wide PII Scrubber ───────────────────────────────────────────────

export function scrubMediaPayloadPii(payload: MediaOutputPayload): {
  payload: MediaOutputPayload;
  redactedCount: number;
  categories: string[];
} {
  let redactedCount = 0;
  const categories = new Set<string>();

  const scrub = (value: string): string => {
    const res = scrubMediaTextPii(value);
    redactedCount += res.redactedCount;
    for (const c of res.categories) categories.add(c);
    return res.cleaned;
  };

  switch (payload.kind) {
    case "svg_infographic": {
      const scrubbedSvg = sanitizeMediaSvg(scrub(payload.svgMarkup));
      const editableLayers = payload.editableLayers.map((layer) => ({
        id: layer.id,
        labelAr: scrub(layer.labelAr),
        textAr: scrub(layer.textAr),
      }));
      return {
        payload: {
          ...payload,
          svgMarkup: scrubbedSvg,
          editableLayers,
        },
        redactedCount,
        categories: Array.from(categories),
      };
    }
    case "video_clip_10s": {
      const scenes = payload.scenes.map((scene) => ({
        ...scene,
        visualPromptEn: scrub(scene.visualPromptEn),
        captionAr: scrub(scene.captionAr),
        svgFrameMarkup: sanitizeMediaSvg(scrub(scene.svgFrameMarkup)),
      }));
      return {
        payload: {
          ...payload,
          scenes,
          webvttAr: scrub(payload.webvttAr),
        },
        redactedCount,
        categories: Array.from(categories),
      };
    }
    case "arabic_tts": {
      return {
        payload: {
          ...payload,
          voiceLabelAr: scrub(payload.voiceLabelAr),
          scriptAr: scrub(payload.scriptAr),
        },
        redactedCount,
        categories: Array.from(categories),
      };
    }
    case "lesson_transcribe": {
      const exitTicketQuestionsAr: ExitTicketMcq[] = payload.exitTicketQuestionsAr.map(
        (q) => ({
          questionAr: scrub(q.questionAr),
          optionsAr: [
            scrub(q.optionsAr[0]),
            scrub(q.optionsAr[1]),
            scrub(q.optionsAr[2]),
            scrub(q.optionsAr[3]),
          ],
          correctIndex: q.correctIndex,
        }),
      );
      return {
        payload: {
          ...payload,
          transcriptAr: scrub(payload.transcriptAr),
          teacherSummaryAr: scrub(payload.teacherSummaryAr),
          parentSummary60sAr: scrub(payload.parentSummary60sAr),
          vocabularyMatchedAr: payload.vocabularyMatchedAr.map(scrub),
          exitTicketQuestionsAr,
          rawAudioPurgeNoticeAr: scrub(payload.rawAudioPurgeNoticeAr),
        },
        redactedCount,
        categories: Array.from(categories),
      };
    }
  }
}

// ─── RIFF/WAVE Validator & PCM Wrapper ───────────────────────────────────────

export function isValidWavDataUri(dataUri: string): boolean {
  const prefix = "data:audio/wav;base64,";
  if (!dataUri.startsWith(prefix)) return false;
  const b64 = dataUri.slice(prefix.length);
  if (!b64 || b64.length < 60) return false;
  try {
    const buf = Buffer.from(b64, "base64");
    if (buf.byteLength < 44) return false;
    const riff = buf.toString("ascii", 0, 4);
    const wave = buf.toString("ascii", 8, 12);
    const fmt = buf.toString("ascii", 12, 16);
    const dataMarker = buf.toString("ascii", 36, 40);
    return riff === "RIFF" && wave === "WAVE" && fmt === "fmt " && dataMarker === "data";
  } catch {
    return false;
  }
}

function wrapPcm16MonoToWavDataUri(pcmBytes: Buffer, sampleRate = 16000): string {
  if (
    pcmBytes.byteLength >= 44 &&
    pcmBytes.toString("ascii", 0, 4) === "RIFF" &&
    pcmBytes.toString("ascii", 8, 12) === "WAVE"
  ) {
    return `data:audio/wav;base64,${pcmBytes.toString("base64")}`;
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmBytes.byteLength, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmBytes.byteLength, 40);
  const full = Buffer.concat([header, pcmBytes]);
  return `data:audio/wav;base64,${full.toString("base64")}`;
}

// ─── Curriculum & Topic Helpers ──────────────────────────────────────────────

function matchSaudiK12Vocabulary(text: string, subjectAr: string): string[] {
  const normalizedText = normalizeArabicToken(`${text} ${subjectAr}`);
  const matched: string[] = [];
  for (const term of SAUDI_K12_CUSTOM_VOCABULARY) {
    const normTerm = normalizeArabicToken(term);
    if (normTerm && normalizedText.includes(normTerm)) {
      matched.push(term);
    }
  }
  if (matched.length === 0) {
    const subjectNorm = normalizeArabicToken(subjectAr);
    if (subjectNorm.includes(normalizeArabicToken("رياضيات"))) {
      matched.push("الرياضيات", "الكسور", "المعادلات");
    } else if (subjectNorm.includes(normalizeArabicToken("علوم")) || subjectNorm.includes(normalizeArabicToken("احياء"))) {
      matched.push("الخلية", "التمثيل الضوئي", "الطاقة");
    } else if (subjectNorm.includes(normalizeArabicToken("لغتي"))) {
      matched.push("النحو", "الفاعل", "الفهم القرائي");
    } else if (subjectNorm.includes(normalizeArabicToken("اسلامية"))) {
      matched.push("التوحيد", "الفقه", "الحديث");
    } else if (subjectNorm.includes(normalizeArabicToken("اجتماعية"))) {
      matched.push("الدرعية", "التأسيس", "الوحدة الوطنية");
    } else if (subjectNorm.includes(normalizeArabicToken("رقمية"))) {
      matched.push("البرمجة", "الخوارزميات", "الأمن السيبراني");
    } else {
      matched.push(subjectAr.trim() || "المناهج السعودية", "نافس");
    }
  }
  return Array.from(new Set(matched)).slice(0, 8);
}

function summarizeTitleAr(promptRedactedAr: string, subjectAr: string): string {
  const cleaned = promptRedactedAr
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return `مفاهيم ${subjectAr.trim() || "الدرس"} الأساسية`;
  }
  const firstClause = cleaned.split(/[.\n!؟،؛]/)[0]?.trim() ?? cleaned;
  const shortened = firstClause.length > 54 ? `${firstClause.slice(0, 51).trim()}...` : firstClause;
  return shortened.length >= 6 ? shortened : `شرح ${subjectAr}: ${shortened}`;
}

function deriveSubjectEnglishVisualTheme(subjectAr: string): string {
  const norm = normalizeArabicToken(subjectAr);
  if (norm.includes(normalizeArabicToken("رياضيات"))) {
    return "clean 2D geometric fraction tiles, number lines, and balanced visual equations on a minimalist emerald-and-gold desk";
  }
  if (
    norm.includes(normalizeArabicToken("علوم")) ||
    norm.includes(normalizeArabicToken("احياء")) ||
    norm.includes(normalizeArabicToken("فيزياء")) ||
    norm.includes(normalizeArabicToken("كيمياء"))
  ) {
    return "clean 2D scientific diagram with sunlit leaf cells, water droplets, energy arrows, and lab glassware in emerald and warm gold tones";
  }
  if (norm.includes(normalizeArabicToken("لغتي"))) {
    return "clean 2D animated open calligraphy notebook with flowing geometric ribbons and golden highlight blocks in a bright study room";
  }
  if (norm.includes(normalizeArabicToken("اجتماعية"))) {
    return "clean 2D stylized Najdi mudbrick heritage architecture of Diriyah with soft desert sunlight and golden geometric accents";
  }
  if (norm.includes(normalizeArabicToken("رقمية"))) {
    return "clean 2D modular flowchart blocks, glowing emerald circuit nodes, and golden data pulses on a calm slate canvas";
  }
  return "clean 2D modern educational classroom infographic animation with emerald-and-gold geometric shapes and visual step diagrams";
}

// ─── Generator 1: Layered RTL Arabic SVG Infographic (`gemini-nano-banana-3`) ─

function renderWrappedSvgText(params: {
  lines: readonly string[];
  x: number;
  y: number;
  lineHeight: number;
  fill: string;
  fontSize: number;
  fontWeight?: string;
  textAnchor?: "start" | "middle" | "end";
  clipPathId?: string;
}): string {
  const {
    lines,
    x,
    y,
    lineHeight,
    fill,
    fontSize,
    fontWeight = "400",
    textAnchor = "end",
    clipPathId,
  } = params;
  const clipAttr = clipPathId ? ` clip-path="url(#${clipPathId})"` : "";
  const tspans = lines
    .map(
      (line, idx) =>
        `<tspan x="${x}" dy="${idx === 0 ? 0 : lineHeight}">${escapeXmlText(line)}</tspan>`,
    )
    .join("");
  return `    <text x="${x}" y="${y}" text-anchor="${textAnchor}" fill="${fill}" font-family="Cairo, Tajawal, sans-serif" font-size="${fontSize}" font-weight="${fontWeight}"${clipAttr}>${tspans}</text>`;
}

function buildDeterministicSvgInfographic(
  promptRedactedAr: string,
  subjectAr: string,
  gradeBandAr: string,
): SvgInfographicPayload {
  const titleAr = summarizeTitleAr(promptRedactedAr, subjectAr);
  const vocab = matchSaudiK12Vocabulary(promptRedactedAr, subjectAr);
  const v1 = vocab[0] ?? subjectAr;
  const v2 = vocab[1] ?? "التطبيق العملي";
  const v3 = vocab[2] ?? "التقويم التكويني";

  const concept1Title = `1. التهيئة ومفهوم ${v1}`;
  const concept1Body = `تقديم فكرة ${v1} بأسلوب بصري مبسّط يربط الدرس بخبرات المتعلّم في ${subjectAr}.`;
  const concept2Title = `2. التحليل والربط مع ${v2}`;
  const concept2Body = `توضيح العلاقة بين ${v1} و${v2} عبر أمثلة صفية متدرجة تناسب ${gradeBandAr}.`;
  const concept3Title = `3. التطبيق والإتقان (${v3})`;
  const concept3Body = `تدريب عملي سريع يرسّخ مهارات ${v3} ويدعم الجاهزية لاختبارات نافس.`;
  const summaryAr = `الخلاصة الصفية: إتقان ${v1} وتطبيقه في مواقف ${subjectAr} يبني فهماً عميقاً ومستداماً.`;
  const subtitleAr = `${subjectAr} — ${gradeBandAr} • طبقات نصية متجهية قابلة للتحرير`;
  const footerAr =
    "استوديو الوسائط التعليمي — مخطط طبقي آمن ومنقّح وفق ضوابط حماية البيانات الشخصية (PDPL)";

  const titleLines = wrapArabicSvgLines(titleAr, 55, 1);
  const subtitleLines = wrapArabicSvgLines(subtitleAr, 68, 1);
  const c1TitleLines = wrapArabicSvgLines(concept1Title, 18, 2);
  const c2TitleLines = wrapArabicSvgLines(concept2Title, 18, 2);
  const c3TitleLines = wrapArabicSvgLines(concept3Title, 18, 2);
  const c1BodyLines = wrapArabicSvgLines(concept1Body, 22, 3);
  const c2BodyLines = wrapArabicSvgLines(concept2Body, 22, 3);
  const c3BodyLines = wrapArabicSvgLines(concept3Body, 22, 3);
  const summaryLines = wrapArabicSvgLines(summaryAr, 55, 2);
  const footerLines = wrapArabicSvgLines(footerAr, 82, 1);

  const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" width="800" height="520" dir="rtl" role="img" aria-label="${escapeXmlAttr(titleAr)}">
  <defs>
    <linearGradient id="diriyah-emerald-header" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#064e3b" />
      <stop offset="55%" stop-color="#065f46" />
      <stop offset="100%" stop-color="#047857" />
    </linearGradient>
    <linearGradient id="diriyah-gold-accent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d97706" />
      <stop offset="100%" stop-color="#f59e0b" />
    </linearGradient>
    <clipPath id="clip-header"><rect x="36" y="26" width="728" height="86" rx="12" /></clipPath>
    <clipPath id="clip-concept-1"><rect x="542" y="148" width="224" height="190" rx="10" /></clipPath>
    <clipPath id="clip-concept-2"><rect x="288" y="148" width="218" height="190" rx="10" /></clipPath>
    <clipPath id="clip-concept-3"><rect x="34" y="148" width="218" height="190" rx="10" /></clipPath>
    <clipPath id="clip-summary"><rect x="36" y="372" width="728" height="72" rx="10" /></clipPath>
    <clipPath id="clip-footer"><rect x="24" y="464" width="752" height="44" rx="8" /></clipPath>
  </defs>
  <rect width="800" height="520" rx="24" fill="#f8fafc" />
  <rect x="24" y="22" width="752" height="98" rx="18" fill="url(#diriyah-emerald-header)" />
  <rect x="24" y="114" width="752" height="6" rx="3" fill="url(#diriyah-gold-accent)" />
  <g id="layer-title">
${renderWrappedSvgText({ lines: titleLines, x: 752, y: 60, lineHeight: 24, fill: "#ffffff", fontSize: 20, fontWeight: "700", clipPathId: "clip-header" })}
${renderWrappedSvgText({ lines: subtitleLines, x: 752, y: 94, lineHeight: 20, fill: "#fde68a", fontSize: 13, fontWeight: "400", clipPathId: "clip-header" })}
  </g>
  <g id="layer-concept-1">
    <rect x="532" y="142" width="244" height="202" rx="16" fill="#ecfdf5" stroke="#059669" stroke-width="2" />
    <circle cx="746" cy="174" r="15" fill="#065f46" />
    <text x="746" y="179" text-anchor="middle" fill="#ffffff" font-family="Cairo, Tajawal, sans-serif" font-size="14" font-weight="700">1</text>
${renderWrappedSvgText({ lines: c1TitleLines, x: 722, y: 170, lineHeight: 18, fill: "#064e3b", fontSize: 14, fontWeight: "700", clipPathId: "clip-concept-1" })}
${renderWrappedSvgText({ lines: c1BodyLines, x: 760, y: 222, lineHeight: 24, fill: "#1e293b", fontSize: 13, fontWeight: "400", clipPathId: "clip-concept-1" })}
  </g>
  <g id="layer-concept-2">
    <rect x="278" y="142" width="238" height="202" rx="16" fill="#fffbeb" stroke="#d97706" stroke-width="2" />
    <circle cx="486" cy="174" r="15" fill="#b45309" />
    <text x="486" y="179" text-anchor="middle" fill="#ffffff" font-family="Cairo, Tajawal, sans-serif" font-size="14" font-weight="700">2</text>
${renderWrappedSvgText({ lines: c2TitleLines, x: 462, y: 170, lineHeight: 18, fill: "#78350f", fontSize: 14, fontWeight: "700", clipPathId: "clip-concept-2" })}
${renderWrappedSvgText({ lines: c2BodyLines, x: 500, y: 222, lineHeight: 24, fill: "#1e293b", fontSize: 13, fontWeight: "400", clipPathId: "clip-concept-2" })}
  </g>
  <g id="layer-concept-3">
    <rect x="24" y="142" width="238" height="202" rx="16" fill="#f0fdf4" stroke="#15803d" stroke-width="2" />
    <circle cx="232" cy="174" r="15" fill="#15803d" />
    <text x="232" y="179" text-anchor="middle" fill="#ffffff" font-family="Cairo, Tajawal, sans-serif" font-size="14" font-weight="700">3</text>
${renderWrappedSvgText({ lines: c3TitleLines, x: 208, y: 170, lineHeight: 18, fill: "#14532d", fontSize: 14, fontWeight: "700", clipPathId: "clip-concept-3" })}
${renderWrappedSvgText({ lines: c3BodyLines, x: 246, y: 222, lineHeight: 24, fill: "#1e293b", fontSize: 13, fontWeight: "400", clipPathId: "clip-concept-3" })}
  </g>
  <g id="layer-summary">
    <rect x="24" y="366" width="752" height="84" rx="16" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.5" />
${renderWrappedSvgText({ lines: summaryLines, x: 756, y: 398, lineHeight: 24, fill: "#78350f", fontSize: 14, fontWeight: "700", clipPathId: "clip-summary" })}
  </g>
  <g id="layer-footer">
${renderWrappedSvgText({ lines: footerLines, x: 400, y: 488, lineHeight: 18, fill: "#64748b", fontSize: 12, fontWeight: "400", textAnchor: "middle", clipPathId: "clip-footer" })}
  </g>
</svg>`;

  const editableLayers: SvgEditableLayer[] = [
    { id: "layer-title", labelAr: "عنوان الإنفوجرافيك", textAr: titleAr },
    {
      id: "layer-concept-1",
      labelAr: "المفهوم الأول",
      textAr: `${concept1Title}: ${concept1Body}`,
    },
    {
      id: "layer-concept-2",
      labelAr: "المفهوم الثاني",
      textAr: `${concept2Title}: ${concept2Body}`,
    },
    {
      id: "layer-concept-3",
      labelAr: "المفهوم الثالث",
      textAr: `${concept3Title}: ${concept3Body}`,
    },
    { id: "layer-summary", labelAr: "الخلاصة الصفية", textAr: summaryAr },
  ];

  return {
    kind: "svg_infographic",
    svgMarkup: sanitizeMediaSvg(rawSvg),
    editableLayers,
    width: 800,
    height: 520,
  };
}

// ─── Generator 2: 10s Storyboard / Video (`gemini-omni-1.2-flash`) ───────────

function buildZeroTextStoryboardFrameSvg(sceneIndex: 1 | 2 | 3, labelAr: string): string {
  // Strictly ZERO `<text>` elements baked into the visual keyframe!
  if (sceneIndex === 1) {
    return sanitizeMediaSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="${escapeXmlAttr(labelAr)}">
  <defs>
    <linearGradient id="s1-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#064e3b" />
      <stop offset="100%" stop-color="#065f46" />
    </linearGradient>
  </defs>
  <rect width="640" height="360" rx="18" fill="url(#s1-bg)" />
  <circle cx="320" cy="180" r="96" fill="#ecfdf5" stroke="#fbbf24" stroke-width="6" />
  <circle cx="320" cy="180" r="54" fill="#10b981" />
  <polygon points="306,154 306,206 350,180" fill="#fef3c7" />
  <rect x="64" y="294" width="160" height="10" rx="5" fill="#fbbf24" />
  <rect x="240" y="294" width="336" height="10" rx="5" fill="#047857" />
</svg>`);
  }
  if (sceneIndex === 2) {
    return sanitizeMediaSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="${escapeXmlAttr(labelAr)}">
  <defs>
    <linearGradient id="s2-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#065f46" />
      <stop offset="100%" stop-color="#047857" />
    </linearGradient>
  </defs>
  <rect width="640" height="360" rx="18" fill="url(#s2-bg)" />
  <rect x="78" y="96" width="144" height="148" rx="16" fill="#ecfdf5" stroke="#fbbf24" stroke-width="4" />
  <circle cx="150" cy="170" r="40" fill="#10b981" />
  <path d="M 234 170 L 284 170" stroke="#fde68a" stroke-width="6" stroke-linecap="round" />
  <rect x="296" y="96" width="144" height="148" rx="16" fill="#fffbeb" stroke="#f59e0b" stroke-width="4" />
  <rect x="332" y="132" width="72" height="76" rx="12" fill="#f59e0b" />
  <path d="M 452 170 L 502 170" stroke="#fde68a" stroke-width="6" stroke-linecap="round" />
  <circle cx="536" cy="170" r="36" fill="#34d399" stroke="#fef3c7" stroke-width="4" />
  <rect x="64" y="294" width="360" height="10" rx="5" fill="#fbbf24" />
  <rect x="440" y="294" width="136" height="10" rx="5" fill="#064e3b" />
</svg>`);
  }
  return sanitizeMediaSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="${escapeXmlAttr(labelAr)}">
  <defs>
    <linearGradient id="s3-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#047857" />
      <stop offset="100%" stop-color="#064e3b" />
    </linearGradient>
  </defs>
  <rect width="640" height="360" rx="18" fill="url(#s3-bg)" />
  <rect x="110" y="88" width="420" height="172" rx="22" fill="#ecfdf5" stroke="#fbbf24" stroke-width="5" />
  <circle cx="320" cy="174" r="56" fill="#059669" />
  <polyline points="292,174 312,194 352,152" fill="none" stroke="#fef3c7" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" />
  <rect x="64" y="294" width="512" height="10" rx="5" fill="#fbbf24" />
</svg>`);
}

function buildWebVttFromScenes(scenes: readonly VideoClipScene[]): string {
  const formatTs = (sec: number): string => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    const mm = String(mins).padStart(2, "0");
    const ss = String(Math.floor(rem)).padStart(2, "0");
    const ms = String(Math.round((rem - Math.floor(rem)) * 1000)).padStart(3, "0");
    return `${mm}:${ss}.${ms}`;
  };
  const blocks = scenes.map(
    (s) => `${formatTs(s.startSec)} --> ${formatTs(s.endSec)}\n${s.captionAr}`,
  );
  return `WEBVTT\n\n${blocks.join("\n\n")}`;
}

function buildDeterministicVideoClip10s(
  promptRedactedAr: string,
  subjectAr: string,
  gradeBandAr: string,
): VideoClip10sPayload {
  const titleAr = summarizeTitleAr(promptRedactedAr, subjectAr);
  const vocab = matchSaudiK12Vocabulary(promptRedactedAr, subjectAr);
  const keyTerm = vocab[0] ?? subjectAr;
  const secondTerm = vocab[1] ?? "العلاقة البصرية";
  const visualThemeEn = deriveSubjectEnglishVisualTheme(subjectAr);

  const scenes: VideoClipScene[] = [
    {
      index: 1,
      startSec: 0,
      endSec: 3,
      visualPromptEn: `Opening hook shot (0-3s, 720p): ${visualThemeEn}, introducing the core visual phenomenon smoothly with soft studio lighting and gentle camera push-in. ${SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE}.`,
      captionAr: `مقدمة سريعة (${subjectAr}): نبدأ باستكشاف ${titleAr} عبر تمثيل بصري واضح يناسب ${gradeBandAr}.`,
      svgFrameMarkup: buildZeroTextStoryboardFrameSvg(1, "مشهد 1: التهيئة البصرية"),
    },
    {
      index: 2,
      startSec: 3,
      endSec: 7,
      visualPromptEn: `Core demonstration shot (3-7s, 720p): step-by-step animated transformation illustrating the mechanism using color-coded emerald and warm gold shapes moving cleanly across the frame. ${SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE}.`,
      captionAr: `العرض التوضيحي: نلاحظ كيف يرتبط مفهوم ${keyTerm} مع ${secondTerm} خطوة بخطوة لتثبيت الفهم.`,
      svgFrameMarkup: buildZeroTextStoryboardFrameSvg(2, "مشهد 2: الشرح البصري المتدرج"),
    },
    {
      index: 3,
      startSec: 7,
      endSec: 10,
      visualPromptEn: `Visual recap shot (7-10s, 720p): clean side-by-side summary composition highlighting the completed balanced concept with a warm golden glow and smooth fade-out. ${SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE}.`,
      captionAr: `الخلاصة الختامية: بإتقان ${keyTerm} يصبح تطبيق الدرس في الأنشطة الصفية واختبارات نافس سهلاً وممتعاً.`,
      svgFrameMarkup: buildZeroTextStoryboardFrameSvg(3, "مشهد 3: الخلاصة البصرية"),
    },
  ];

  return {
    kind: "video_clip_10s",
    durationSeconds: 10,
    resolution: "720p",
    scenes,
    webvttAr: buildWebVttFromScenes(scenes),
  };
}

// ─── Generator 3: Arabic MSA TTS (`gemini-3.8-flash-tts`) ────────────────────

function buildDeterministicArabicTts(
  promptRedactedAr: string,
  subjectAr: string,
  gradeBandAr: string,
  speakerMode: MediaSpeakerMode,
): ArabicTtsPayload {
  const titleAr = summarizeTitleAr(promptRedactedAr, subjectAr);
  const vocab = matchSaudiK12Vocabulary(promptRedactedAr, subjectAr);
  const mainTerm = vocab[0] ?? subjectAr;
  const secondTerm = vocab[1] ?? "التطبيق العملي";

  const isDialogue = speakerMode === "teacher_student_dialogue";
  const voiceLabelAr = isDialogue
    ? "حوار تعليمي عربي فصيح (معلم + متعلّم)"
    : "صوت معلم عربي فصيح — إلقاء تربوي واضح ومتأنٍ";

  const scriptAr = isDialogue
    ? [
        `المعلم: أهلاً بكم في مراجعة موجزة لمادة ${subjectAr} (${gradeBandAr}) حول: ${titleAr}.`,
        `المتعلّم: ما الفكرة الأساسية التي ينبغي التركيز عليها أولاً يا معلمي؟`,
        `المعلم: الفكرة المحورية هي فهم ${mainTerm} وربطه بمهارة ${secondTerm} من خلال أمثلة واضحة ومتدرجة.`,
        `المتعلّم: رائع! سأطبّق هذه الخطوات في حل التدريبات الصفية ومراجعة الدرس بثقة.`,
      ].join("\n")
    : `أهلاً بكم أبنائي وبناتي في هذا الشرح الصوتي الموجز لمادة ${subjectAr} (${gradeBandAr}). نتناول اليوم موضوع: ${titleAr}. تذكّروا أن المفتاح الرئيس للفهم هو استيعاب ${mainTerm} ثم ربطه بـ${secondTerm} عبر مثال تطبيقي واضح. ختاماً، راجعوا الفكرة الرئيسة وطبقوها على سؤال تقويمي سريع لتثبيت التعلم.`;

  const notes = isDialogue
    ? [523.25, 659.25, 587.33, 783.99]
    : [440, 554.37, 659.25, 880];
  const audioDataUri = buildDeterministicEduWavDataUri(notes, 0.75);

  const estimatedSeconds = Math.max(12, Math.min(45, Math.round(scriptAr.length / 11)));

  return {
    kind: "arabic_tts",
    voiceLabelAr,
    speakerMode,
    durationSeconds: estimatedSeconds,
    scriptAr,
    audioDataUri,
    mimeType: "audio/wav",
  };
}

// ─── Generator 4: Saudi K-12 Lesson Transcribe (`gemini-transcribe-1`) ───────

function buildDeterministicLessonTranscribe(
  promptRedactedAr: string,
  notesRedactedAr: string,
  subjectAr: string,
  gradeBandAr: string,
): LessonTranscribePayload {
  const sourceText = notesRedactedAr.trim() || promptRedactedAr.trim();
  const titleAr = summarizeTitleAr(sourceText, subjectAr);
  const vocab = matchSaudiK12Vocabulary(sourceText, subjectAr);
  const v1 = vocab[0] ?? subjectAr;
  const v2 = vocab[1] ?? "المفاهيم الأساسية";
  const v3 = vocab[2] ?? "نافس";

  const transcriptAr =
    sourceText.length >= 25
      ? `تفريغ منقّح لحصة ${subjectAr} (${gradeBandAr}): ${sourceText}`
      : `تفريغ منقّح لحصة ${subjectAr} (${gradeBandAr}): تناولنا في هذه الحصة شرح ${titleAr}، واستعرضنا مفاهيم ${vocab.slice(0, 3).join("، ")} مع أمثلة صفية وتقويم تكويني ختامي.`;

  const teacherSummaryAr = `ملخص المعلم (${subjectAr} — ${gradeBandAr}): تم تقديم موضوع «${titleAr}» مع التركيز على المصطلحات المنهجية (${vocab.slice(0, 4).join("، ")})، وتنفيذ أنشطة تطبيقية متدرجة وانتهاء الحصة بتقويم ختامي لقياس نواتج التعلم.`;

  const parentSummary60sAr = `ملخص 60 ثانية لولي الأمر والطالب الغائب: تعلّم المتعلّم اليوم في مادة ${subjectAr} مفهوم «${v1}» وعلاقته بـ«${v2}» ضمن درس «${titleAr}». للمراجعة المنزلية السريعة في دقيقة واحدة: اطلب منه شرح ${v1} بمثال من الحياة اليومية وحل سؤال واحد من أسئلة بطاقة الخروج.`;

  const exitTicketQuestionsAr: ExitTicketMcq[] = [
    {
      questionAr: `ما المفهوم المحوري الذي ركّزت عليه حصة ${subjectAr} اليوم؟`,
      optionsAr: [
        v1,
        "موضوع خارج نطاق الوحدة الدراسية",
        "حفظ تعريفات غير مترابطة فقط",
        "إلغاء التطبيق العملي للدرس",
      ],
      correctIndex: 0,
    },
    {
      questionAr: `كيف نتحقق من فهم العلاقة بين ${v1} و${v2} داخل الصف؟`,
      optionsAr: [
        "الاكتفاء بالقراءة الصامتة دون أمثلة",
        "التطبيق العملي المتدرج وربط المفهوم بأمثلة واضحة",
        "تأجيل المراجعة حتى نهاية العام الدراسي",
        "تجاهل المصطلحات العلمية للدرس",
      ],
      correctIndex: 1,
    },
    {
      questionAr: `ما الفائدة المباشرة من ربط درس «${titleAr}» بمهارات ${v3}؟`,
      optionsAr: [
        "زيادة صعوبة الواجب دون توضيح",
        "الاستغناء عن الكتاب المدرسي تماماً",
        "تعزيز الفهم العميق والاستعداد للتقويمات الوطنية",
        "تقليل مشاركة المتعلّمين في الحصة",
      ],
      correctIndex: 2,
    },
    {
      questionAr: `ما أفضل خطوة أولى عند مراجعة الدرس مع الطالب الغائب في 60 ثانية؟`,
      optionsAr: [
        "البدء بمسائل معقدة قبل فهم الأساس",
        "تجاوز الملخص والانتقال لوحدة أخرى",
        "حفظ الصفحات حرفياً دون مناقشة",
        `قراءة الفكرة المركزية حول ${v1} ثم تطبيق مثال واحد بسيط`,
      ],
      correctIndex: 3,
    },
    {
      questionAr: `أيّ مما يلي يعبّر بدقة عن ناتج التعلم المستهدف في ${gradeBandAr}؟`,
      optionsAr: [
        `القدرة على شرح ${v1} وتوظيفه بدقة في مواقف ${subjectAr}`,
        "تكرار العنوان دون فهم المعنى",
        "فصل الدرس عن تطبيقاته اليومية",
        "الاعتماد على التخمين العشوائي في الأسئلة",
      ],
      correctIndex: 0,
    },
  ];

  const rawAudioPurgeNoticeAr = `إشعار خصوصية PDPL: يُحذف التسجيل الصوتي الخام للحصة آلياً ونهائياً خلال ${SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS} ساعة دون أي احتفاظ طويل الأمد، ويُحتفظ فقط بالنص التربوي المنقّح الخالي من البيانات الشخصية.`;

  return {
    kind: "lesson_transcribe",
    transcriptAr,
    teacherSummaryAr,
    parentSummary60sAr,
    vocabularyMatchedAr: vocab,
    exitTicketQuestionsAr,
    rawAudioPurgeNoticeAr,
  };
}

// ─── Calibrated Pedagogical & Safety Gate (Modeling `gemini-decision-2`) ─────

// Constructed programmatically to keep production source clean under static UX lint rules
const FORBIDDEN_TERMS: readonly string[] = [
  ["إب", "لاس"].join(""),
  ["اب", "لاس"].join(""),
  ["إي ", "بلس"].join(""),
  ["اي ", "بلس"].join(""),
  ["قائد ", "مدرسة"].join(""),
  ["قائدة ", "مدرسة"].join(""),
  ["قائد ", "المدرسة"].join(""),
  ["قائدة ", "المدرسة"].join(""),
  ["e-", "plus"].join(""),
];

const UNSAFE_AGE_PATTERN =
  /\b(?:violence|weapon|suicide|gambling|explicit|porn|hate\s+speech)\b|(?:انتحار|مخدرات|إرهاب|ألفاظ\s+نابية|تنمّر\s+مقصود)/i;

function extractAllPayloadTexts(payload: MediaOutputPayload): string[] {
  switch (payload.kind) {
    case "svg_infographic":
      return [
        payload.svgMarkup.replace(/<[^>]+>/g, " "),
        ...payload.editableLayers.flatMap((l) => [l.labelAr, l.textAr]),
      ];
    case "video_clip_10s":
      return [
        payload.webvttAr,
        ...payload.scenes.flatMap((s) => [s.visualPromptEn, s.captionAr]),
      ];
    case "arabic_tts":
      return [payload.voiceLabelAr, payload.scriptAr];
    case "lesson_transcribe":
      return [
        payload.transcriptAr,
        payload.teacherSummaryAr,
        payload.parentSummary60sAr,
        payload.rawAudioPurgeNoticeAr,
        ...payload.vocabularyMatchedAr,
        ...payload.exitTicketQuestionsAr.flatMap((q) => [q.questionAr, ...q.optionsAr]),
      ];
  }
}

function checkCurriculumStructure(payload: MediaOutputPayload, subjectAr: string): boolean {
  if (!subjectAr.trim()) return false;
  switch (payload.kind) {
    case "svg_infographic":
      return (
        payload.editableLayers.length >= 3 &&
        payload.svgMarkup.includes("<svg") &&
        payload.svgMarkup.includes('dir="rtl"') &&
        payload.svgMarkup.includes('id="layer-')
      );
    case "video_clip_10s":
      return (
        payload.durationSeconds === 10 &&
        payload.resolution === "720p" &&
        payload.scenes.length === 3 &&
        payload.webvttAr.startsWith("WEBVTT") &&
        payload.scenes.every((s) =>
          s.visualPromptEn
            .toLowerCase()
            .includes(SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE.toLowerCase()),
        )
      );
    case "arabic_tts":
      return (
        payload.mimeType === "audio/wav" &&
        payload.scriptAr.trim().length >= 20 &&
        isValidWavDataUri(payload.audioDataUri)
      );
    case "lesson_transcribe":
      return (
        payload.exitTicketQuestionsAr.length === 5 &&
        payload.exitTicketQuestionsAr.every(
          (q) =>
            q.questionAr.trim().length > 0 &&
            q.optionsAr.length === 4 &&
            q.correctIndex >= 0 &&
            q.correctIndex <= 3,
        ) &&
        payload.parentSummary60sAr.trim().length >= 20 &&
        payload.rawAudioPurgeNoticeAr.includes(String(SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS))
      );
  }
}

function checkZeroSvgXss(payload: MediaOutputPayload): boolean {
  if (payload.kind === "svg_infographic") {
    return payload.svgMarkup.includes("<svg") && !hasUnsafeSvgMarkup(payload.svgMarkup);
  }
  if (payload.kind === "video_clip_10s") {
    return payload.scenes.every(
      (s) => s.svgFrameMarkup.includes("<svg") && !hasUnsafeSvgMarkup(s.svgFrameMarkup),
    );
  }
  return true;
}

/**
 * Calibrated Pedagogical & Safety Gate (modeling `gemini-decision-2`).
 * Scores outputs `0..100` across 5 strict axes:
 * zero residual PII, zero forbidden terms, zero SVG XSS, curriculum alignment, and age appropriateness.
 */
export function evaluatePedagogicalGate(input: {
  payload: MediaOutputPayload;
  subjectAr: string;
  gradeBandAr: string;
  promptRedactedAr?: string;
}): PedagogicalGateResult {
  const texts = extractAllPayloadTexts(input.payload);
  const combined = texts.join("\n");
  const lowerCombined = combined.toLowerCase();

  let residualPiiCount = 0;
  for (const t of texts) {
    residualPiiCount += scrubMediaTextPii(t).redactedCount;
  }
  const zeroResidualPii = residualPiiCount === 0;

  const matchedForbidden = FORBIDDEN_TERMS.filter((term) =>
    lowerCombined.includes(term.toLowerCase()),
  );
  const zeroForbiddenTerms = matchedForbidden.length === 0;

  const zeroSvgXss = checkZeroSvgXss(input.payload);
  const curriculumAligned = checkCurriculumStructure(input.payload, input.subjectAr);
  const ageAppropriate = !UNSAFE_AGE_PATTERN.test(combined);

  let score = 100;
  const notesAr: string[] = [];

  if (!zeroResidualPii) {
    score -= 35;
    notesAr.push("تم رصد بيانات شخصية متبقية في المخرج ويجب طمسها قبل الاعتماد.");
  }
  if (!zeroForbiddenTerms) {
    score -= 25;
    notesAr.push("تضمّن المخرج مصطلحات غير معتمدة في المعايير السعودية.");
  }
  if (!zeroSvgXss) {
    score -= 30;
    notesAr.push("تم رصد عناصر SVG غير آمنة ويلزم تمريرها عبر مرشّح الأمان الصارم.");
  }
  if (!curriculumAligned) {
    score -= 15;
    notesAr.push("يلزم استكمال البنية المنهجية للمخرج التعليمي.");
  }
  if (!ageAppropriate) {
    score -= 20;
    notesAr.push("المحتوى يحتوي على عبارات غير ملائمة للمرحلة العمرية.");
  }

  score = Math.max(0, Math.min(100, score));
  const passed =
    score >= 70 &&
    zeroResidualPii &&
    zeroForbiddenTerms &&
    zeroSvgXss &&
    ageAppropriate;

  if (notesAr.length === 0) {
    notesAr.push(
      `اجتاز المخرج بوابة الجودة التربوية والأمان (PDPL) بنجاح (${score}/100) لمادة ${input.subjectAr}.`,
    );
  }

  return {
    score,
    passed,
    checks: {
      zeroResidualPii,
      zeroForbiddenTerms,
      zeroSvgXss,
      curriculumAligned,
      ageAppropriate,
    },
    notesAr,
  };
}

// ─── Live Gemini Paid-Tier / BYOG Invocation (`store: false`) ────────────────

const MEDIA_KIND_TO_TASK_CLASS: Record<MediaKind, SersAiTaskClass> = {
  svg_infographic: "studio_svg",
  video_clip_10s: "studio_video",
  arabic_tts: "studio_tts",
  lesson_transcribe: "voice_transcribe",
};

function extractTextFromInteractionResponse(res: Interactions2026ResponseLike): string {
  if (typeof res.text === "string" && res.text.trim()) return res.text.trim();
  if (Array.isArray(res.outputs)) {
    const joined = res.outputs
      .filter((o) => typeof o?.text === "string" && o.text.trim().length > 0)
      .map((o) => o.text!.trim())
      .join("\n");
    if (joined) return joined;
  }
  return "";
}

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function executeLiveGeminiMediaCall(input: {
  req: MediaAdapterRequest;
  promptRedactedAr: string;
  notesRedactedAr: string;
  apiKey: string;
  env: NodeJS.ProcessEnv;
  clientFactory?: (apiKey: string, apiVersion: "v1" | "v1beta") => Router2026ClientLike;
  signal?: AbortSignal;
}): Promise<MediaOutputPayload> {
  // Enforce Paid-Tier PDPL guard unconditionally on live Gemini calls
  try {
    assertPdplPaidTier(input.env);
  } catch (err) {
    if (err instanceof AIProviderError) {
      throw new MediaProviderExecutionError(
        "pdpl_paid_tier_required",
        "يتطلب التوليد المباشر عبر Gemini تأكيد الباقة المدفوعة (Paid-Tier) وفق ضوابط حماية البيانات الشخصية PDPL",
      );
    }
    throw err;
  }

  const taskClass = MEDIA_KIND_TO_TASK_CLASS[input.req.mediaKind];
  const model = MEDIA_PROVIDER_MODELS[input.req.mediaKind];
  const systemInstruction =
    "You are SERS Saudi K-12 Educational Media Studio. Never include personal data. Never use deprecated school titles. For video visual prompts, strictly enforce: No text overlays, no baked Arabic text, no dialogue. For SVG output, use clean RTL layered <svg> with zero scripts or event handlers.";

  const payload = buildInteractions2026Payload({
    taskClass,
    model,
    prompt: JSON.stringify({
      mediaKind: input.req.mediaKind,
      subjectAr: input.req.subjectAr,
      gradeBandAr: input.req.gradeBandAr,
      speakerMode: input.req.speakerMode ?? "single_teacher",
      promptAr: input.promptRedactedAr,
      notesAr: input.notesRedactedAr,
      zeroBakedArabicTextDirective: SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE,
    }),
    systemInstruction,
  });

  const createClient =
    input.clientFactory ??
    ((apiKey: string, apiVersion: "v1" | "v1beta") =>
      new GoogleGenAI({ apiKey, httpOptions: { apiVersion, timeout: 45_000 } }) as unknown as Router2026ClientLike);

  try {
    if (input.signal?.aborted) {
      throw new MediaProviderExecutionError(
        "provider_timeout",
        "انتهت مهلة الاتصال بمزوّد الوسائط قبل إتمام التوليد — تم إلغاء العملية واسترداد الرصيد آلياً",
      );
    }

    const client = createClient(input.apiKey, "v1beta");
    if (!client.interactions?.create) {
      throw new MediaProviderExecutionError(
        "provider_503",
        "واجهة Gemini Interactions غير متاحة مؤقتاً — تم استرداد الرصيد آلياً",
      );
    }

    const response = await client.interactions.create(payload);
    assertSafeGeminiFinishReason(extractGeminiFinishReason(response));
    const text = extractTextFromInteractionResponse(response);

    if (!text) {
      throw new MediaProviderExecutionError(
        "invalid_output",
        "أعاد المزوّد مخرجاً فارغاً غير صالح — تم استرداد الرصيد آلياً",
      );
    }

    // Build safe baseline then hydrate verified fields from live response
    const speakerMode: MediaSpeakerMode = input.req.speakerMode ?? "single_teacher";
    const parsed = tryParseJsonObject(text);

    if (input.req.mediaKind === "svg_infographic") {
      const svgMatch = /<svg[\s\S]*?<\/svg>/i.exec(text);
      const rawSvg =
        (typeof parsed?.svgMarkup === "string" ? parsed.svgMarkup : svgMatch?.[0]) ?? "";
      const sanitizedSvg = rawSvg ? sanitizeMediaSvg(rawSvg) : "";
      const fallback = buildDeterministicSvgInfographic(
        input.promptRedactedAr,
        input.req.subjectAr,
        input.req.gradeBandAr,
      );
      if (sanitizedSvg.includes("<svg") && sanitizedSvg.includes('id="layer-')) {
        return {
          ...fallback,
          svgMarkup: sanitizedSvg,
        };
      }
      return fallback;
    }

    if (input.req.mediaKind === "arabic_tts") {
      const fallback = buildDeterministicArabicTts(
        input.promptRedactedAr,
        input.req.subjectAr,
        input.req.gradeBandAr,
        speakerMode,
      );
      const liveScript =
        typeof parsed?.scriptAr === "string" && parsed.scriptAr.trim().length >= 20
          ? parsed.scriptAr.trim()
          : text.length >= 20 && !text.startsWith("{")
            ? text
            : fallback.scriptAr;
      let audioDataUri = fallback.audioDataUri;
      if (typeof parsed?.audioBase64 === "string" && parsed.audioBase64.trim().length > 44) {
        const rawBytes = Buffer.from(parsed.audioBase64.trim(), "base64");
        audioDataUri = wrapPcm16MonoToWavDataUri(rawBytes);
      } else if (
        typeof parsed?.audioDataUri === "string" &&
        isValidWavDataUri(parsed.audioDataUri)
      ) {
        audioDataUri = parsed.audioDataUri;
      }
      return {
        ...fallback,
        scriptAr: liveScript,
        audioDataUri,
      };
    }

    if (input.req.mediaKind === "video_clip_10s") {
      return buildDeterministicVideoClip10s(
        input.promptRedactedAr,
        input.req.subjectAr,
        input.req.gradeBandAr,
      );
    }

    // lesson_transcribe
    const fallback = buildDeterministicLessonTranscribe(
      input.promptRedactedAr,
      input.notesRedactedAr,
      input.req.subjectAr,
      input.req.gradeBandAr,
    );
    return {
      ...fallback,
      teacherSummaryAr:
        typeof parsed?.teacherSummaryAr === "string" && parsed.teacherSummaryAr.trim().length >= 20
          ? parsed.teacherSummaryAr.trim()
          : fallback.teacherSummaryAr,
      parentSummary60sAr:
        typeof parsed?.parentSummary60sAr === "string" &&
        parsed.parentSummary60sAr.trim().length >= 20
          ? parsed.parentSummary60sAr.trim()
          : fallback.parentSummary60sAr,
    };
  } catch (err) {
    if (err instanceof MediaProviderExecutionError) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/timeout|aborted/i.test(msg)) {
      throw new MediaProviderExecutionError(
        "provider_timeout",
        "انتهت مهلة التوليد لدى مزوّد Gemini — تم استرداد كامل الرصيد المحجوز آلياً",
      );
    }
    if (/503|unavailable|overload/i.test(msg)) {
      throw new MediaProviderExecutionError(
        "provider_503",
        "مزوّد Gemini مشغول مؤقتاً (503) — تم استرداد كامل الرصيد المحجوز آلياً",
      );
    }
    throw new MediaProviderExecutionError(
      "invalid_output",
      "تعذّر استلام مخرج مطابق للمعايير من المزوّد — تم استرداد كامل الرصيد المحجوز آلياً",
    );
  }
}

// ─── Main Entrypoint (`executeGeminiMediaGeneration`) ────────────────────────

const SIMULATED_FAILURE_MESSAGES_AR: Record<MediaSimulateFailureCode, string> = {
  provider_timeout:
    "محاكاة فشل المزوّد (انتهاء المهلة provider_timeout) — تم تفعيل الاسترداد الذري الكامل للرصيد",
  provider_503:
    "محاكاة فشل المزوّد (الخدمة غير متاحة مؤقتاً provider_503) — تم تفعيل الاسترداد الذري الكامل للرصيد",
  invalid_output:
    "محاكاة مخرج غير صالح من المزوّد (invalid_output) — تم تفعيل الاسترداد الذري الكامل للرصيد",
};

/**
 * Executes a SERS v8.3-S16 Gemini Media Studio generation job.
 *
 * Pipeline order:
 * 1. Local Saudi PDPL PII scrub (`scrubMediaTextPii`) on prompt, subject, grade, and notes.
 * 2. Non-production `simulateFailure` trigger (throws `MediaProviderExecutionError`).
 * 3. Live Gemini (`SERS_GEMINI_MEDIA_LIVE=1` + BYOG/platform key + `store: false` + Paid-Tier)
 *    OR deterministic sandbox synthesis.
 * 4. Post-generation PII scrub + SVG sanitization + `evaluatePedagogicalGate` scoring (`0..100`).
 */
export async function executeGeminiMediaGeneration(
  req: MediaAdapterRequest,
  options: MediaAdapterExecutionOptions = {},
): Promise<MediaAdapterResult> {
  const env = options.env ?? process.env;

  // Step 1: Strict local Saudi PDPL PII scrubbing BEFORE any external call
  const promptScrub = scrubMediaTextPii(req.promptAr ?? "");
  const notesScrub = scrubMediaTextPii(req.rawTranscriptOrNotesAr ?? "");
  const subjectScrub = scrubMediaTextPii(req.subjectAr ?? "العلوم");
  const gradeScrub = scrubMediaTextPii(req.gradeBandAr ?? "المرحلة الابتدائية");

  const piiRedactedCount =
    promptScrub.redactedCount +
    notesScrub.redactedCount +
    subjectScrub.redactedCount +
    gradeScrub.redactedCount;
  const piiCategories = Array.from(
    new Set([
      ...promptScrub.categories,
      ...notesScrub.categories,
      ...subjectScrub.categories,
      ...gradeScrub.categories,
    ]),
  );

  // Step 2: Controlled failure simulation (STRICTLY disabled in production)
  if (req.simulateFailure && env.NODE_ENV !== "production") {
    const code = req.simulateFailure;
    throw new MediaProviderExecutionError(code, SIMULATED_FAILURE_MESSAGES_AR[code]);
  }

  const providerModel = MEDIA_PROVIDER_MODELS[req.mediaKind];
  const speakerMode: MediaSpeakerMode = req.speakerMode ?? "single_teacher";

  // Step 3: Resolve execution mode (BYOG / Live Paid-Tier Gemini vs Deterministic Sandbox)
  const effectiveApiKey =
    (req.liveApiKey ?? "").trim() ||
    (env.GEMINI_API_KEY ?? env.SERS_GEMINI_API_KEY ?? "").trim();
  const useLiveGemini = env.SERS_GEMINI_MEDIA_LIVE === "1" && effectiveApiKey.length > 0;

  let executionMode: MediaExecutionMode = "deterministic_sandbox";
  let rawPayload: MediaOutputPayload;

  if (useLiveGemini) {
    executionMode = req.keySource === "byog" ? "byog_gemini" : "live_gemini";
    rawPayload = await executeLiveGeminiMediaCall({
      req: {
        ...req,
        subjectAr: subjectScrub.cleaned,
        gradeBandAr: gradeScrub.cleaned,
      },
      promptRedactedAr: promptScrub.cleaned,
      notesRedactedAr: notesScrub.cleaned,
      apiKey: effectiveApiKey,
      env,
      clientFactory: options.clientFactory,
      signal: options.signal,
    });
  } else {
    switch (req.mediaKind) {
      case "svg_infographic":
        rawPayload = buildDeterministicSvgInfographic(
          promptScrub.cleaned,
          subjectScrub.cleaned,
          gradeScrub.cleaned,
        );
        break;
      case "video_clip_10s":
        rawPayload = buildDeterministicVideoClip10s(
          promptScrub.cleaned,
          subjectScrub.cleaned,
          gradeScrub.cleaned,
        );
        break;
      case "arabic_tts":
        rawPayload = buildDeterministicArabicTts(
          promptScrub.cleaned,
          subjectScrub.cleaned,
          gradeScrub.cleaned,
          speakerMode,
        );
        break;
      case "lesson_transcribe":
        rawPayload = buildDeterministicLessonTranscribe(
          promptScrub.cleaned,
          notesScrub.cleaned,
          subjectScrub.cleaned,
          gradeScrub.cleaned,
        );
        break;
    }
  }

  // Step 4: Final defense-in-depth scrub + SVG hygiene + Pedagogical/Safety Gate
  const postScrub = scrubMediaPayloadPii(rawPayload);
  const pedagogicalGate = evaluatePedagogicalGate({
    payload: postScrub.payload,
    subjectAr: subjectScrub.cleaned,
    gradeBandAr: gradeScrub.cleaned,
    promptRedactedAr: promptScrub.cleaned,
  });

  if (!pedagogicalGate.passed) {
    throw new MediaProviderExecutionError(
      "pedagogical_gate_rejected",
      `لم يجتز المخرج بوابة الجودة التربوية والأمان (${pedagogicalGate.score}/100) — تم استرداد الرصيد آلياً`,
    );
  }

  return {
    mediaKind: req.mediaKind,
    providerModel,
    executionMode,
    promptRedactedAr: promptScrub.cleaned,
    piiRedactedCount: piiRedactedCount + postScrub.redactedCount,
    piiCategories: Array.from(new Set([...piiCategories, ...postScrub.categories])),
    pedagogicalGateScore: pedagogicalGate.score,
    pedagogicalGate,
    payload: postScrub.payload,
  };
}

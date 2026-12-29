/**
 * SERS v8.3-S16 — Gemini Media Studio Shared Contracts
 *
 * Pure TypeScript types, weighted credit constants, provider model mappings,
 * 4-tool studio catalog, discriminated output payloads, 6 curated Saudi K-12
 * zero-credit community library seeds, and adapter/DTO contracts.
 *
 * Zero `any`, zero Node-only imports (safe for both client and server).
 */

// ─── Core Enums & Constants ──────────────────────────────────────────────────

export const MEDIA_KIND_VALUES = [
  "svg_infographic",
  "video_clip_10s",
  "arabic_tts",
  "lesson_transcribe",
] as const;

export type MediaKind = (typeof MEDIA_KIND_VALUES)[number];

export const MEDIA_EXECUTION_MODE_VALUES = [
  "live_gemini",
  "byog_gemini",
  "deterministic_sandbox",
] as const;

export type MediaExecutionMode = (typeof MEDIA_EXECUTION_MODE_VALUES)[number];

export const MEDIA_JOB_STATUS_VALUES = [
  "reserved",
  "generating",
  "succeeded",
  "failed_refunded",
] as const;

export type MediaJobStatus = (typeof MEDIA_JOB_STATUS_VALUES)[number];

export const MEDIA_LEDGER_ENTRY_TYPE_VALUES = [
  "grant",
  "reserve",
  "commit",
  "refund",
  "topup",
] as const;

export type MediaLedgerEntryType = (typeof MEDIA_LEDGER_ENTRY_TYPE_VALUES)[number];

export const SHARED_MEDIA_MODERATION_STATUS_VALUES = [
  "approved",
  "pending",
  "rejected",
] as const;

export type SharedMediaModerationStatus =
  (typeof SHARED_MEDIA_MODERATION_STATUS_VALUES)[number];

export const MEDIA_SIMULATE_FAILURE_VALUES = [
  "provider_timeout",
  "provider_503",
  "invalid_output",
] as const;

export type MediaSimulateFailureCode =
  (typeof MEDIA_SIMULATE_FAILURE_VALUES)[number];

export const MEDIA_SPEAKER_MODE_VALUES = [
  "single_teacher",
  "teacher_student_dialogue",
] as const;

export type MediaSpeakerMode = (typeof MEDIA_SPEAKER_MODE_VALUES)[number];

export const MEDIA_CREDIT_COSTS: Record<MediaKind, number> = {
  svg_infographic: 3,
  video_clip_10s: 25,
  arabic_tts: 2,
  lesson_transcribe: 5,
};

export const MEDIA_PROVIDER_MODELS: Record<MediaKind, string> = {
  svg_infographic: "gemini-nano-banana-3",
  video_clip_10s: "gemini-omni-1.2-flash",
  arabic_tts: "gemini-3.8-flash-tts",
  lesson_transcribe: "gemini-transcribe-1",
};

export const SERS_MEDIA_STARTER_CREDITS = 100;
export const SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS = 24;
export const SERS_MEDIA_MAX_TOPUP_CREDITS = 500;
export const SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE =
  "No text overlays, no baked Arabic text, no dialogue";

export const MEDIA_KIND_LABELS_AR: Record<MediaKind, string> = {
  svg_infographic: "إنفوجرافيك SVG طبقي",
  video_clip_10s: "مقطع شرح كرتوني 10ث",
  arabic_tts: "شرح صوتي عربي فصيح",
  lesson_transcribe: "تفريغ وتلخيص الحصة",
};

export const MEDIA_JOB_STATUS_LABELS_AR: Record<MediaJobStatus, string> = {
  reserved: "محجوز للبدء",
  generating: "قيد التوليد",
  succeeded: "مكتمل",
  failed_refunded: "فشل وتم استرداد الرصيد آلياً",
};

export const MEDIA_LEDGER_ENTRY_LABELS_AR: Record<MediaLedgerEntryType, string> = {
  grant: "منحة رصيد ترحيبية",
  reserve: "حجز ذري للعملية",
  commit: "تثبيت خصم بعد النجاح",
  refund: "استرداد ذري تلقائي 100%",
  topup: "شحن رصيد إضافي",
};

export const MEDIA_EXECUTION_MODE_LABELS_AR: Record<MediaExecutionMode, string> = {
  live_gemini: "Gemini Paid-Tier (مباشر)",
  byog_gemini: "مفتاحك الخاص BYOG",
  deterministic_sandbox: "وضع التوليد الحتمي الآمن",
};

export const SAUDI_K12_SUBJECTS_AR = [
  "العلوم",
  "الرياضيات",
  "لغتي الخالدة",
  "الدراسات الإسلامية",
  "اللغة الإنجليزية",
  "الدراسات الاجتماعية",
  "الفيزياء",
  "الكيمياء",
  "الأحياء",
  "المهارات الرقمية",
] as const;

export const SAUDI_K12_GRADE_BANDS_AR = [
  "المرحلة الابتدائية — الصفوف الأولية",
  "المرحلة الابتدائية — الصفوف العليا",
  "المرحلة المتوسطة",
  "المرحلة الثانوية — المسار العام",
  "المرحلة الثانوية — مسار علوم الحاسب والهندسة",
] as const;

// ─── Tool Catalog Spec ───────────────────────────────────────────────────────

export interface MediaToolSpec {
  kind: MediaKind;
  titleAr: string;
  shortTitleAr: string;
  descriptionAr: string;
  creditCost: number;
  modelId: string;
  zeroBakedArabicTextRule: string;
  pdplNoteAr: string;
  placeholderPromptAr: string;
  estimatedSeconds: number;
}

export const MEDIA_STUDIO_TOOLS: readonly MediaToolSpec[] = [
  {
    kind: "svg_infographic",
    titleAr: "إنفوجرافيك SVG طبقي قابل للتحرير",
    shortTitleAr: "إنفوجرافيك SVG",
    descriptionAr:
      "توليد مخطط تعليمي متجهي عربي RTL منظم بطبقات نصية حقيقية قابلة للتعديل والتنزيل بدقة لا نهائية دون أي نص محروق في صورة نقطية.",
    creditCost: MEDIA_CREDIT_COSTS.svg_infographic,
    modelId: MEDIA_PROVIDER_MODELS.svg_infographic,
    zeroBakedArabicTextRule:
      "تُبنى جميع النصوص العربية كعقد <text> متجهية منفصلة داخل طبقات <g> قابلة للتعديل الفوري.",
    pdplNoteAr:
      "يُفحص النص محلياً لطمس الهويات وأرقام الجوال وأسماء الطلاب قبل التوليد، وتُمرر مخرجات SVG على مرشّح أمان صارم.",
    placeholderPromptAr:
      "صمّم إنفوجرافيك يشرح مراحل التمثيل الضوئي في النبات مع 3 مفاهيم رئيسة وملخص ختامي لطلاب الصف الخامس.",
    estimatedSeconds: 4,
  },
  {
    kind: "video_clip_10s",
    titleAr: "مقطع شرح كرتوني 10ث بدون نص محروق",
    shortTitleAr: "مقطع كرتوني 10ث",
    descriptionAr:
      "إعداد لوحة قصصية متحركة من 3 مشاهد بدقة 720p لمدة 10 ثوانٍ بأوامر بصرية خالية تماماً من النص المحروق، مع ترجمة عربية منفصلة بصيغة WebVTT.",
    creditCost: MEDIA_CREDIT_COSTS.video_clip_10s,
    modelId: MEDIA_PROVIDER_MODELS.video_clip_10s,
    zeroBakedArabicTextRule:
      "تُفرض قاعدة «No text overlays, no baked Arabic text, no dialogue» على المشاهد البصرية، وتُفصل التسميات العربية في ملف WebVTT مستقل.",
    pdplNoteAr:
      "تُطمس البيانات الشخصية قبل إعداد أوامر المشاهد، وتُمنع أي وجوه حقيقية لطلاب أو إشارات مدرسية محددة.",
    placeholderPromptAr:
      "اشرح مفهوم الكسور المتكافئة عبر 3 مشاهد بصرية بسيطة تبدأ بمثال مألوف ثم تمثيل مقسم فخلاصة مركّزة.",
    estimatedSeconds: 10,
  },
  {
    kind: "arabic_tts",
    titleAr: "شرح صوتي عربي فصيح",
    shortTitleAr: "شرح صوتي عربي",
    descriptionAr:
      "تحويل فكرة الدرس إلى نص إلقاء عربي فصيح متقن (صوت معلم منفرد أو حوار تعليمي بين معلم وطالب) مع ملف صوتي WAV قابل للتشغيل والتنزيل فوراً.",
    creditCost: MEDIA_CREDIT_COSTS.arabic_tts,
    modelId: MEDIA_PROVIDER_MODELS.arabic_tts,
    zeroBakedArabicTextRule:
      "يُفصل نص الإلقاء العربي القابل للمراجعة عن المسار الصوتي ليتمكن المعلم من اعتماده قبل العرض الصفي.",
    pdplNoteAr:
      "يُجرى التوليد بسياسة عدم الاحتفاظ (store: false) مع طمس كامل لأسماء الطلاب وبياناتهم قبل المعالجة.",
    placeholderPromptAr:
      "أعدّ شرحاً صوتياً موجزاً يوضح الفرق بين الفاعل ونائب الفاعل مع مثالين واضحين لطلاب الأول المتوسط.",
    estimatedSeconds: 5,
  },
  {
    kind: "lesson_transcribe",
    titleAr: "تفريغ وتلخيص الحصة + بطاقة ولي الأمر 60ث",
    shortTitleAr: "تفريغ وتلخيص الحصة",
    descriptionAr:
      "تفريغ شرح الحصة بمطابقة مصطلحات المناهج السعودية، واستخراج ملخص المعلم وبطاقة مراجعة لولي الأمر والطالب الغائب في 60 ثانية و5 أسئلة خروج.",
    creditCost: MEDIA_CREDIT_COSTS.lesson_transcribe,
    modelId: MEDIA_PROVIDER_MODELS.lesson_transcribe,
    zeroBakedArabicTextRule:
      "تُنتج جميع المخرجات كنصوص عربية مهيكلة قابلة للمراجعة والطباعة والمشاركة الآمنة.",
    pdplNoteAr:
      "يُحذف التسجيل الصوتي الخام آلياً خلال 24 ساعة وفق ضوابط حماية البيانات الشخصية (PDPL)، وتُطمس أسماء الطلاب تلقائياً.",
    placeholderPromptAr:
      "اليوم شرحنا الدائرة الكهربائية البسيطة وتعرفنا على البطارية والأسلاك والمصباح والمفتاح الكهربائي وربطناها باختبارات نافس.",
    estimatedSeconds: 6,
  },
] as const;

export function getMediaToolSpec(kind: MediaKind): MediaToolSpec {
  const found = MEDIA_STUDIO_TOOLS.find((tool) => tool.kind === kind);
  return found ?? MEDIA_STUDIO_TOOLS[0];
}

// ─── Discriminated Output Payloads ───────────────────────────────────────────

export interface SvgEditableLayer {
  id: string;
  labelAr: string;
  textAr: string;
}

export interface SvgInfographicPayload {
  kind: "svg_infographic";
  svgMarkup: string;
  editableLayers: SvgEditableLayer[];
  width: number;
  height: number;
}

export interface VideoClipScene {
  index: number;
  startSec: number;
  endSec: number;
  visualPromptEn: string;
  captionAr: string;
  svgFrameMarkup: string;
}

export interface VideoClip10sPayload {
  kind: "video_clip_10s";
  durationSeconds: number;
  resolution: "720p";
  scenes: VideoClipScene[];
  webvttAr: string;
}

export interface ArabicTtsPayload {
  kind: "arabic_tts";
  voiceLabelAr: string;
  speakerMode: MediaSpeakerMode;
  durationSeconds: number;
  scriptAr: string;
  audioDataUri: string;
  mimeType: "audio/wav";
}

export interface ExitTicketMcq {
  questionAr: string;
  optionsAr: [string, string, string, string];
  correctIndex: number;
}

export interface LessonTranscribePayload {
  kind: "lesson_transcribe";
  transcriptAr: string;
  teacherSummaryAr: string;
  parentSummary60sAr: string;
  vocabularyMatchedAr: string[];
  exitTicketQuestionsAr: ExitTicketMcq[];
  rawAudioPurgeNoticeAr: string;
}

export type MediaOutputPayload =
  | SvgInfographicPayload
  | VideoClip10sPayload
  | ArabicTtsPayload
  | LessonTranscribePayload;

// ─── Adapter & Gate Contracts (Shared between Track A & Track B) ─────────────

export interface PiiScrubResult {
  cleaned: string;
  redactedCount: number;
  categories: string[];
}

export interface PedagogicalGateResult {
  score: number;
  passed: boolean;
  checks: {
    zeroResidualPii: boolean;
    zeroForbiddenTerms: boolean;
    zeroSvgXss: boolean;
    curriculumAligned: boolean;
    ageAppropriate: boolean;
  };
  notesAr: string[];
}

export interface MediaAdapterRequest {
  mediaKind: MediaKind;
  promptAr: string;
  subjectAr: string;
  gradeBandAr: string;
  speakerMode?: MediaSpeakerMode;
  rawTranscriptOrNotesAr?: string;
  liveApiKey?: string | null;
  keySource?: "byog" | "platform" | "none";
  simulateFailure?: MediaSimulateFailureCode;
}

export interface MediaAdapterResult {
  mediaKind: MediaKind;
  providerModel: string;
  executionMode: MediaExecutionMode;
  promptRedactedAr: string;
  piiRedactedCount: number;
  piiCategories: string[];
  pedagogicalGateScore: number;
  pedagogicalGate: PedagogicalGateResult;
  payload: MediaOutputPayload;
}

// ─── DTO Contracts (Shared between Track A & Track C) ────────────────────────

export interface MediaCreditWalletDto {
  id: number;
  userId: number;
  organizationId: number;
  balanceCredits: number;
  reservedCredits: number;
  lifetimeDebitedCredits: number;
  lifetimeRefundedCredits: number;
  updatedAtIso: string;
}

export interface MediaCreditLedgerEntryDto {
  id: number;
  accountId: number;
  jobId: number | null;
  entryType: MediaLedgerEntryType;
  amountCredits: number;
  balanceAfter: number;
  reservedAfter: number;
  reasonAr: string;
  idempotencyKey: string;
  createdAtIso: string;
}

export interface MediaGenerationJobDto {
  id: number;
  ownerUserId: number;
  organizationId: number | null;
  accountId: number;
  mediaKind: MediaKind;
  providerModel: string;
  executionMode: MediaExecutionMode;
  promptRedactedAr: string;
  subjectAr: string;
  gradeBandAr: string;
  creditCost: number;
  status: MediaJobStatus;
  piiRedactedCount: number;
  pedagogicalGateScore: number;
  outputPayload: MediaOutputPayload | null;
  failureCode: string | null;
  failureMessageAr: string | null;
  teacherApproved: boolean;
  rawAudioExpiresAtIso: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface SharedMediaLibraryAssetDto {
  id: number;
  sourceJobId: number | null;
  contributorUserId: number | null;
  seedKey: string | null;
  mediaKind: MediaKind;
  titleAr: string;
  subjectAr: string;
  gradeBandAr: string;
  tags: string[];
  sanitizedPayload: MediaOutputPayload;
  piiScrubbedVerified: boolean;
  moderationStatus: SharedMediaModerationStatus;
  reuseCount: number;
  upvotesCount: number;
  creditCost: number;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface MediaStudioConfigDto {
  tools: MediaToolSpec[];
  creditCosts: Record<MediaKind, number>;
  providerModels: Record<MediaKind, string>;
  starterCredits: number;
  rawAudioRetentionHours: number;
  maxTopUpCredits: number;
  zeroBakedTextDirective: string;
  allowFailureSimulation: boolean;
  subjectsAr: string[];
  gradeBandsAr: string[];
  byogStatus: {
    hasPersonalByogKey: boolean;
    hasOrganizationByogKey: boolean;
    hasPlatformGeminiKey: boolean;
    activeSourceLabelAr: string;
  };
}

// ─── Pure-TS Playable RIFF/WAVE Builder (Zero Node Dependencies) ─────────────

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeBytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : "=";
    out += i + 2 < bytes.length ? BASE64_ALPHABET[triple & 0x3f] : "=";
  }
  return out;
}

/**
 * Generates a valid, compact 16-bit mono 16kHz RIFF/WAVE PCM chime melody
 * encoded as `data:audio/wav;base64,...` using pure Uint8Array math.
 */
export function buildDeterministicEduWavDataUri(
  notesHz: readonly number[] = [523.25, 659.25, 783.99],
  durationSeconds = 0.6,
): string {
  const sampleRate = 16000;
  const clampedDuration = Math.max(0.25, Math.min(2.0, durationSeconds));
  const numSamples = Math.floor(sampleRate * clampedDuration);
  const dataSize = numSamples * 2;
  const buffer = new Uint8Array(44 + dataSize);
  const view = new DataView(buffer.buffer);

  // "RIFF" chunk descriptor
  buffer[0] = 0x52;
  buffer[1] = 0x49;
  buffer[2] = 0x46;
  buffer[3] = 0x46;
  view.setUint32(4, 36 + dataSize, true);
  // "WAVE"
  buffer[8] = 0x57;
  buffer[9] = 0x41;
  buffer[10] = 0x56;
  buffer[11] = 0x45;
  // "fmt " subchunk
  buffer[12] = 0x66;
  buffer[13] = 0x6d;
  buffer[14] = 0x74;
  buffer[15] = 0x20;
  view.setUint32(16, 16, true); // PCM header length
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  // "data" subchunk
  buffer[36] = 0x64;
  buffer[37] = 0x61;
  buffer[38] = 0x74;
  buffer[39] = 0x61;
  view.setUint32(40, dataSize, true);

  const safeNotes = notesHz.length > 0 ? notesHz : [523.25];
  const samplesPerNote = Math.max(1, Math.floor(numSamples / safeNotes.length));

  for (let i = 0; i < numSamples; i++) {
    const noteIdx = Math.min(safeNotes.length - 1, Math.floor(i / samplesPerNote));
    const freq = safeNotes[noteIdx] ?? 523.25;
    const localIdx = i - noteIdx * samplesPerNote;
    const tNote = localIdx / samplesPerNote;
    const envelope = Math.sin(Math.PI * Math.min(1, Math.max(0, tNote)));
    const sampleVal =
      Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.28 * envelope;
    const int16 = Math.max(-32767, Math.min(32767, Math.round(sampleVal * 32767)));
    view.setInt16(44 + i * 2, int16, true);
  }

  return `data:audio/wav;base64,${encodeBytesToBase64(buffer)}`;
}

// ─── Bounded Arabic SVG Line Wrapper (Shared Client & Server) ────────────────

/**
 * Wraps Arabic text into bounded lines suitable for SVG `<tspan x="..." dy="...">`
 * nodes, guaranteeing every line fits within `maxCharsPerLine` and appends a clean
 * single ellipsis (`…`) when truncated beyond `maxLines`.
 */
export function wrapArabicSvgLines(
  text: string,
  maxCharsPerLine = 22,
  maxLines = 3,
): string[] {
  const safeMaxChars = Math.max(6, Math.floor(maxCharsPerLine));
  const safeMaxLines = Math.max(1, Math.floor(maxLines));
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [""];

  const rawWords = normalized.split(" ").filter(Boolean);
  const words: string[] = [];
  for (const word of rawWords) {
    if (word.length <= safeMaxChars) {
      words.push(word);
    } else {
      for (let i = 0; i < word.length; i += safeMaxChars - 1) {
        words.push(word.slice(i, i + safeMaxChars - 1));
      }
    }
  }

  const lines: string[] = [];
  let current = "";
  let truncated = false;

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] ?? "";
    const isLastLine = lines.length === safeMaxLines - 1;
    const candidate = current ? `${current} ${word}` : word;

    if (!isLastLine) {
      if (candidate.length <= safeMaxChars || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    } else {
      const hasMoreAfter = i < words.length - 1;
      const limit = hasMoreAfter ? safeMaxChars - 1 : safeMaxChars;
      if (candidate.length <= limit) {
        current = candidate;
      } else {
        if (!current) {
          current = word.slice(0, Math.max(1, safeMaxChars - 1)).trim();
        }
        truncated = true;
        break;
      }
    }
  }

  if (current && lines.length < safeMaxLines) {
    if (truncated) {
      const trimmed = current
        .slice(0, Math.max(1, safeMaxChars - 1))
        .replace(/[\s،,.؛:]+$/, "")
        .trim();
      lines.push(`${trimmed}…`);
    } else {
      lines.push(current);
    }
  }

  return lines.length > 0 ? lines.slice(0, safeMaxLines) : [""];
}

// ─── Curated Zero-Credit Shared Community Library Seeds (6 Saudi K-12 Assets) ─

export interface SharedCommunityMediaSeed {
  seedKey: string;
  mediaKind: MediaKind;
  titleAr: string;
  subjectAr: string;
  gradeBandAr: string;
  tags: string[];
  creditCost: 0;
  sanitizedPayload: MediaOutputPayload;
}

const SEED_SCIENCE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500" dir="rtl" role="img" aria-label="دورة الماء في الطبيعة والتمثيل الضوئي">
  <defs>
    <linearGradient id="diriyah-bg-sci" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#064e3b" />
      <stop offset="100%" stop-color="#065f46" />
    </linearGradient>
    <clipPath id="seed-sci-clip-header"><rect x="36" y="28" width="728" height="84" rx="12" /></clipPath>
    <clipPath id="seed-sci-clip-c1"><rect x="536" y="146" width="230" height="178" rx="10" /></clipPath>
    <clipPath id="seed-sci-clip-c2"><rect x="285" y="146" width="215" height="178" rx="10" /></clipPath>
    <clipPath id="seed-sci-clip-c3"><rect x="34" y="146" width="215" height="178" rx="10" /></clipPath>
    <clipPath id="seed-sci-clip-summary"><rect x="36" y="360" width="728" height="60" rx="10" /></clipPath>
  </defs>
  <rect width="800" height="500" rx="24" fill="#f8fafc" />
  <rect x="24" y="24" width="752" height="92" rx="18" fill="url(#diriyah-bg-sci)" />
  <g id="layer-title" clip-path="url(#seed-sci-clip-header)">
    <text x="748" y="62" text-anchor="end" fill="#ffffff" font-family="Cairo, Tajawal, sans-serif" font-size="22" font-weight="700"><tspan x="748" dy="0">دورة الماء والتمثيل الضوئي في الطبيعة</tspan></text>
    <text x="748" y="96" text-anchor="end" fill="#fde68a" font-family="Cairo, Tajawal, sans-serif" font-size="13"><tspan x="748" dy="0">العلوم — المرحلة الابتدائية (الصف الخامس) • مخطط طبقي قابل للتحرير</tspan></text>
  </g>
  <g id="layer-concept-1">
    <rect x="526" y="140" width="250" height="190" rx="16" fill="#ecfdf5" stroke="#10b981" stroke-width="2" />
    <circle cx="744" cy="174" r="15" fill="#059669" />
    <text x="744" y="179" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">1</text>
    <text x="718" y="178" text-anchor="end" fill="#064e3b" font-family="Cairo, Tajawal, sans-serif" font-size="15" font-weight="700" clip-path="url(#seed-sci-clip-c1)"><tspan x="718" dy="0">التبخر والتكثف</tspan></text>
    <text x="756" y="220" text-anchor="end" fill="#334155" font-family="Cairo, Tajawal, sans-serif" font-size="13" clip-path="url(#seed-sci-clip-c1)"><tspan x="756" dy="0">تسخن الشمس المياه</tspan><tspan x="756" dy="24">فيتصاعد البخار ويتكثف</tspan><tspan x="756" dy="24">في السحب ثم يهطل مطراً.</tspan></text>
  </g>
  <g id="layer-concept-2">
    <rect x="275" y="140" width="235" height="190" rx="16" fill="#fffbeb" stroke="#d97706" stroke-width="2" />
    <circle cx="480" cy="174" r="15" fill="#d97706" />
    <text x="480" y="179" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">2</text>
    <text x="454" y="172" text-anchor="end" fill="#78350f" font-family="Cairo, Tajawal, sans-serif" font-size="14" font-weight="700" clip-path="url(#seed-sci-clip-c2)"><tspan x="454" dy="0">امتصاص الجذور</tspan><tspan x="454" dy="18">والضوء</tspan></text>
    <text x="492" y="220" text-anchor="end" fill="#334155" font-family="Cairo, Tajawal, sans-serif" font-size="13" clip-path="url(#seed-sci-clip-c2)"><tspan x="492" dy="0">يمتص النبات الماء عبر</tspan><tspan x="492" dy="24">الجذور ويستقبل ضوء</tspan><tspan x="492" dy="24">الشمس وثاني أكسيد…</tspan></text>
  </g>
  <g id="layer-concept-3">
    <rect x="24" y="140" width="235" height="190" rx="16" fill="#f0fdf4" stroke="#16a34a" stroke-width="2" />
    <circle cx="229" cy="174" r="15" fill="#15803d" />
    <text x="229" y="179" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">3</text>
    <text x="203" y="172" text-anchor="end" fill="#14532d" font-family="Cairo, Tajawal, sans-serif" font-size="14" font-weight="700" clip-path="url(#seed-sci-clip-c3)"><tspan x="203" dy="0">إنتاج الغذاء</tspan><tspan x="203" dy="18">والأكسجين</tspan></text>
    <text x="241" y="220" text-anchor="end" fill="#334155" font-family="Cairo, Tajawal, sans-serif" font-size="13" clip-path="url(#seed-sci-clip-c3)"><tspan x="241" dy="0">تصنع الأوراق السكر</tspan><tspan x="241" dy="24">كغذاء للنبات وتطلق</tspan><tspan x="241" dy="24">الأكسجين للتنفس.</tspan></text>
  </g>
  <g id="layer-summary">
    <rect x="24" y="354" width="752" height="72" rx="14" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.5" />
    <text x="752" y="386" text-anchor="end" fill="#78350f" font-family="Cairo, Tajawal, sans-serif" font-size="14" font-weight="700" clip-path="url(#seed-sci-clip-summary)"><tspan x="752" dy="0">الخلاصة الصفية: تكامل الشمس والماء والهواء</tspan><tspan x="752" dy="22">يحفظ التوازن الحيوي على كوكب الأرض.</tspan></text>
  </g>
  <g id="layer-footer">
    <text x="400" y="468" text-anchor="middle" fill="#64748b" font-family="Cairo, Tajawal, sans-serif" font-size="12">المكتبة المشتركة المجانية (0 نقاط) — محتوى تعليمي منقّح ومطابق لضوابط حماية البيانات</text>
  </g>
</svg>`;

const SEED_ISLAMIC_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500" dir="rtl" role="img" aria-label="آداب طلب العلم وقيم الإتقان">
  <defs>
    <clipPath id="seed-isl-clip-header"><rect x="36" y="28" width="728" height="84" rx="12" /></clipPath>
    <clipPath id="seed-isl-clip-c1"><rect x="536" y="146" width="230" height="178" rx="10" /></clipPath>
    <clipPath id="seed-isl-clip-c2"><rect x="285" y="146" width="215" height="178" rx="10" /></clipPath>
    <clipPath id="seed-isl-clip-c3"><rect x="34" y="146" width="215" height="178" rx="10" /></clipPath>
    <clipPath id="seed-isl-clip-summary"><rect x="36" y="360" width="728" height="60" rx="10" /></clipPath>
  </defs>
  <rect width="800" height="500" rx="24" fill="#fcfbf7" />
  <rect x="24" y="24" width="752" height="92" rx="18" fill="#064e3b" />
  <g id="layer-title" clip-path="url(#seed-isl-clip-header)">
    <text x="748" y="62" text-anchor="end" fill="#ffffff" font-family="Cairo, Tajawal, sans-serif" font-size="22" font-weight="700"><tspan x="748" dy="0">آداب طلب العلم وقيم الإتقان</tspan></text>
    <text x="748" y="96" text-anchor="end" fill="#fde68a" font-family="Cairo, Tajawal, sans-serif" font-size="13"><tspan x="748" dy="0">الدراسات الإسلامية — المرحلة الابتدائية (الصفوف الأولية)</tspan></text>
  </g>
  <g id="layer-concept-1">
    <rect x="526" y="140" width="250" height="190" rx="16" fill="#ecfdf5" stroke="#059669" stroke-width="2" />
    <text x="752" y="178" text-anchor="end" fill="#064e3b" font-family="Cairo, Tajawal, sans-serif" font-size="15" font-weight="700" clip-path="url(#seed-isl-clip-c1)"><tspan x="752" dy="0">1. إخلاص النية</tspan></text>
    <text x="752" y="220" text-anchor="end" fill="#334155" font-family="Cairo, Tajawal, sans-serif" font-size="13" clip-path="url(#seed-isl-clip-c1)"><tspan x="752" dy="0">أطلب العلم ابتغاء الأجر</tspan><tspan x="752" dy="24">ونفع النفس وخدمة الوطن</tspan><tspan x="752" dy="24">والمجتمع بإحسان.</tspan></text>
  </g>
  <g id="layer-concept-2">
    <rect x="275" y="140" width="235" height="190" rx="16" fill="#fffbeb" stroke="#b45309" stroke-width="2" />
    <text x="492" y="172" text-anchor="end" fill="#78350f" font-family="Cairo, Tajawal, sans-serif" font-size="15" font-weight="700" clip-path="url(#seed-isl-clip-c2)"><tspan x="492" dy="0">2. احترام المعلم</tspan><tspan x="492" dy="18">والإنصات</tspan></text>
    <text x="492" y="220" text-anchor="end" fill="#334155" font-family="Cairo, Tajawal, sans-serif" font-size="13" clip-path="url(#seed-isl-clip-c2)"><tspan x="492" dy="0">أنصت لشرح معلمي</tspan><tspan x="492" dy="24">وأستأذن قبل الحديث</tspan><tspan x="492" dy="24">وأحافظ على كتبي.</tspan></text>
  </g>
  <g id="layer-concept-3">
    <rect x="24" y="140" width="235" height="190" rx="16" fill="#f0fdf4" stroke="#15803d" stroke-width="2" />
    <text x="241" y="172" text-anchor="end" fill="#14532d" font-family="Cairo, Tajawal, sans-serif" font-size="15" font-weight="700" clip-path="url(#seed-isl-clip-c3)"><tspan x="241" dy="0">3. العمل بالعلم</tspan><tspan x="241" dy="18">ونشره</tspan></text>
    <text x="241" y="220" text-anchor="end" fill="#334155" font-family="Cairo, Tajawal, sans-serif" font-size="13" clip-path="url(#seed-isl-clip-c3)"><tspan x="241" dy="0">أطبّق ما تعلمته في</tspan><tspan x="241" dy="24">سلوكي اليومي وأتعاون</tspan><tspan x="241" dy="24">مع زملائي في الخير.</tspan></text>
  </g>
  <g id="layer-summary">
    <rect x="24" y="354" width="752" height="72" rx="14" fill="#fef3c7" stroke="#d97706" stroke-width="1.5" />
    <text x="752" y="386" text-anchor="end" fill="#78350f" font-family="Cairo, Tajawal, sans-serif" font-size="14" font-weight="700" clip-path="url(#seed-isl-clip-summary)"><tspan x="752" dy="0">نشاط ختامي: اذكر موقفاً يومياً يظهر فيه</tspan><tspan x="752" dy="22">أدب الإنصات والعمل بما تعلمت.</tspan></text>
  </g>
  <g id="layer-footer">
    <text x="400" y="468" text-anchor="middle" fill="#64748b" font-family="Cairo, Tajawal, sans-serif" font-size="12">المكتبة المشتركة المجانية (0 نقاط) — قابل للتحرير المباشر في الاستوديو</text>
  </g>
</svg>`;

const SEED_MATH_FRAME_1 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="مشهد 1: تمثيل النصف">
  <rect width="640" height="360" rx="18" fill="#064e3b" />
  <circle cx="320" cy="180" r="105" fill="#ecfdf5" stroke="#fbbf24" stroke-width="6" />
  <path d="M 320 75 A 105 105 0 0 1 320 285 Z" fill="#10b981" />
  <line x1="320" y1="75" x2="320" y2="285" stroke="#064e3b" stroke-width="4" />
</svg>`;

const SEED_MATH_FRAME_2 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="مشهد 2: تقسيم النصف إلى ربعين">
  <rect width="640" height="360" rx="18" fill="#065f46" />
  <circle cx="320" cy="180" r="105" fill="#ecfdf5" stroke="#fbbf24" stroke-width="6" />
  <path d="M 320 75 A 105 105 0 0 1 320 285 Z" fill="#f59e0b" />
  <line x1="320" y1="75" x2="320" y2="285" stroke="#064e3b" stroke-width="4" />
  <line x1="215" y1="180" x2="425" y2="180" stroke="#064e3b" stroke-width="4" />
</svg>`;

const SEED_MATH_FRAME_3 = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="مشهد 3: تساوي الكسرين بصرياً">
  <rect width="640" height="360" rx="18" fill="#047857" />
  <rect x="90" y="110" width="200" height="140" rx="14" fill="#ecfdf5" stroke="#fbbf24" stroke-width="4" />
  <rect x="90" y="110" width="100" height="140" rx="10" fill="#10b981" />
  <rect x="350" y="110" width="200" height="140" rx="14" fill="#ecfdf5" stroke="#fbbf24" stroke-width="4" />
  <rect x="350" y="110" width="50" height="140" fill="#f59e0b" />
  <rect x="400" y="110" width="50" height="140" fill="#fbbf24" />
  <line x1="400" y1="110" x2="400" y2="250" stroke="#064e3b" stroke-width="3" />
  <line x1="450" y1="110" x2="450" y2="250" stroke="#064e3b" stroke-width="3" />
  <line x1="500" y1="110" x2="500" y2="250" stroke="#064e3b" stroke-width="3" />
</svg>`;

export const SHARED_COMMUNITY_MEDIA_SEEDS: readonly SharedCommunityMediaSeed[] = [
  {
    seedKey: "seed-k12-science-water-photosynthesis-svg",
    mediaKind: "svg_infographic",
    titleAr: "دورة الماء والتمثيل الضوئي في الطبيعة",
    subjectAr: "العلوم",
    gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
    tags: ["العلوم", "التمثيل الضوئي", "دورة الماء", "نافس"],
    creditCost: 0,
    sanitizedPayload: {
      kind: "svg_infographic",
      svgMarkup: SEED_SCIENCE_SVG,
      editableLayers: [
        {
          id: "layer-title",
          labelAr: "عنوان الإنفوجرافيك",
          textAr: "دورة الماء والتمثيل الضوئي في الطبيعة",
        },
        {
          id: "layer-concept-1",
          labelAr: "المفهوم الأول",
          textAr: "التبخر والتكثف: تسخن الشمس المياه فيتصاعد البخار ويتكثف في السحب ثم يهطل مطراً.",
        },
        {
          id: "layer-concept-2",
          labelAr: "المفهوم الثاني",
          textAr: "امتصاص الجذور والضوء: يمتص النبات الماء عبر الجذور ويستقبل ضوء الشمس وثاني أكسيد الكربون.",
        },
        {
          id: "layer-concept-3",
          labelAr: "المفهوم الثالث",
          textAr: "إنتاج الغذاء والأكسجين: تصنع الأوراق السكر كغذاء للنبات وتطلق الأكسجين اللازم للتنفس.",
        },
        {
          id: "layer-summary",
          labelAr: "الخلاصة الصفية",
          textAr: "تكامل الشمس والماء والهواء يحفظ التوازن الحيوي على كوكب الأرض.",
        },
      ],
      width: 800,
      height: 500,
    },
  },
  {
    seedKey: "seed-k12-math-equivalent-fractions-video",
    mediaKind: "video_clip_10s",
    titleAr: "مقارنة الكسور المتكافئة وتمثيلها البصري",
    subjectAr: "الرياضيات",
    gradeBandAr: "المرحلة الابتدائية — الصفوف العليا",
    tags: ["الرياضيات", "الكسور", "نافس", "تمثيل بصري"],
    creditCost: 0,
    sanitizedPayload: {
      kind: "video_clip_10s",
      durationSeconds: 10,
      resolution: "720p",
      scenes: [
        {
          index: 1,
          startSec: 0,
          endSec: 3,
          visualPromptEn:
            "Clean 2D flat educational animation of a circular fraction wheel split into two equal emerald and cream halves on a bright classroom desk. No text overlays, no baked Arabic text, no dialogue.",
          captionAr: "تأمل الدائرة المقسّمة إلى جزأين متساويين: الجزء المظلّل يمثل النصف (1/2).",
          svgFrameMarkup: SEED_MATH_FRAME_1,
        },
        {
          index: 2,
          startSec: 3,
          endSec: 7,
          visualPromptEn:
            "Smooth geometric animation subdividing the same circular wheel with a horizontal cut into four equal quarters while highlighting two adjacent gold quarters covering the exact same half area. No text overlays, no baked Arabic text, no dialogue.",
          captionAr: "عند تقسيم الدائرة نفسها إلى أربعة أجزاء متساوية نجد أن ربعين (2/4) يغطيان المساحة ذاتها.",
          svgFrameMarkup: SEED_MATH_FRAME_2,
        },
        {
          index: 3,
          startSec: 7,
          endSec: 10,
          visualPromptEn:
            "Side-by-side comparison of two equal rectangular fraction bars showing half shaded emerald and two quarters shaded gold aligning perfectly at the center line. No text overlays, no baked Arabic text, no dialogue.",
          captionAr: "إذن الكسران متكافئان لأن لهما القيمة نفسها رغم اختلاف عدد الأجزاء.",
          svgFrameMarkup: SEED_MATH_FRAME_3,
        },
      ],
      webvttAr: [
        "WEBVTT",
        "",
        "00:00.000 --> 00:03.000",
        "تأمل الدائرة المقسّمة إلى جزأين متساويين: الجزء المظلّل يمثل النصف (1/2).",
        "",
        "00:03.000 --> 00:07.000",
        "عند تقسيم الدائرة نفسها إلى أربعة أجزاء متساوية نجد أن ربعين (2/4) يغطيان المساحة ذاتها.",
        "",
        "00:07.000 --> 00:10.000",
        "إذن الكسران متكافئان لأن لهما القيمة نفسها رغم اختلاف عدد الأجزاء.",
      ].join("\n"),
    },
  },
  {
    seedKey: "seed-k12-arabic-subject-grammar-tts",
    mediaKind: "arabic_tts",
    titleAr: "الفاعل ونائب الفاعل — شرح صوتي فصيح",
    subjectAr: "لغتي الخالدة",
    gradeBandAr: "المرحلة المتوسطة",
    tags: ["لغتي الخالدة", "النحو", "الفاعل", "شرح صوتي"],
    creditCost: 0,
    sanitizedPayload: {
      kind: "arabic_tts",
      voiceLabelAr: "صوت معلم عربي فصيح — إلقاء واضح ومتأنٍ",
      speakerMode: "single_teacher",
      durationSeconds: 18,
      scriptAr:
        "أهلاً بكم أبنائي وبناتي في مراجعة نحوية سريعة. الفاعل اسمٌ مرفوع يدل على من قام بالفعل، مثل: كتبَ المعلمُ الدرسَ. أما نائب الفاعل فيحل محل الفاعل عند بناء الفعل للمجهول ويأخذ حكمه الإعرابي وهو الرفع، مثل: كُتِبَ الدرسُ.",
      audioDataUri: buildDeterministicEduWavDataUri([440, 554.37, 659.25], 0.6),
      mimeType: "audio/wav",
    },
  },
  {
    seedKey: "seed-k12-islamic-seeking-knowledge-svg",
    mediaKind: "svg_infographic",
    titleAr: "آداب طلب العلم وقيم الإتقان",
    subjectAr: "الدراسات الإسلامية",
    gradeBandAr: "المرحلة الابتدائية — الصفوف الأولية",
    tags: ["الدراسات الإسلامية", "القيم", "آداب العلم"],
    creditCost: 0,
    sanitizedPayload: {
      kind: "svg_infographic",
      svgMarkup: SEED_ISLAMIC_SVG,
      editableLayers: [
        {
          id: "layer-title",
          labelAr: "العنوان الرئيس",
          textAr: "آداب طلب العلم وقيم الإتقان",
        },
        {
          id: "layer-concept-1",
          labelAr: "الأدب الأول",
          textAr: "إخلاص النية: أطلب العلم ابتغاء الأجر ونفع النفس وخدمة الوطن والمجتمع بإحسان.",
        },
        {
          id: "layer-concept-2",
          labelAr: "الأدب الثاني",
          textAr: "احترام المعلم والإنصات: أنصت لشرح معلمي وأستأذن قبل الحديث وأحافظ على كتبي.",
        },
        {
          id: "layer-concept-3",
          labelAr: "الأدب الثالث",
          textAr: "العمل بالعلم ونشره: أطبّق ما تعلمته في سلوكي اليومي وأتعاون مع زملائي في الخير.",
        },
        {
          id: "layer-summary",
          labelAr: "النشاط الختامي",
          textAr: "اذكر موقفاً يومياً يظهر فيه أدب الإنصات والعمل بما تعلمت.",
        },
      ],
      width: 800,
      height: 500,
    },
  },
  {
    seedKey: "seed-k12-english-classroom-dialogue-tts",
    mediaKind: "arabic_tts",
    titleAr: "حوار صفّي: الترحيب والتعريف بالمواد الدراسية",
    subjectAr: "اللغة الإنجليزية",
    gradeBandAr: "المرحلة المتوسطة",
    tags: ["اللغة الإنجليزية", "حوار صفي", "الاستماع"],
    creditCost: 0,
    sanitizedPayload: {
      kind: "arabic_tts",
      voiceLabelAr: "حوار تعليمي ثنائي (معلم + طالب)",
      speakerMode: "teacher_student_dialogue",
      durationSeconds: 22,
      scriptAr:
        "المعلم: صباح الخير، سنتدرّب اليوم على جمل التعريف بالمواد المفضلة. Good morning! What is your favorite subject? الطالب: مادتي المفضلة هي العلوم والرياضيات. My favorite subjects are Science and Math because I enjoy experiments.",
      audioDataUri: buildDeterministicEduWavDataUri([523.25, 659.25, 783.99, 659.25], 0.7),
      mimeType: "audio/wav",
    },
  },
  {
    seedKey: "seed-k12-social-diriyah-founding-transcribe",
    mediaKind: "lesson_transcribe",
    titleAr: "التأسيس والدرعية التاريخية — ملخص الحصة وبطاقة ولي الأمر",
    subjectAr: "الدراسات الاجتماعية",
    gradeBandAr: "المرحلة الثانوية — المسار العام",
    tags: ["الدراسات الاجتماعية", "الدرعية", "يوم التأسيس", "بطاقة ولي الأمر"],
    creditCost: 0,
    sanitizedPayload: {
      kind: "lesson_transcribe",
      transcriptAr:
        "تناولنا في حصة اليوم تأسيس الدولة السعودية الأولى عام 1139هـ / 1727م على يد الإمام محمد بن سعود في الدرعية، واستعرضنا مقومات الاستقرار والازدهار العلمي والعمراني في حي الطريف التاريخي وأثرها في وحدة الجزيرة العربية.",
      teacherSummaryAr:
        "تم شرح الجذور التاريخية لتأسيس الدولة السعودية الأولى في الدرعية (1727م)، وأبرز مظاهر الأمن والاستقرار والتنظيم الاقتصادي والعمراني، مع ربط المفاهيم بخط زمني تفاعلي وتقويم تكويني ختامي.",
      parentSummary60sAr:
        "ملخص 60 ثانية لولي الأمر: تعلّم الطالب اليوم قصة تأسيس الدولة السعودية الأولى في الدرعية عام 1727م على يد الإمام محمد بن سعود، وأهمية الاستقرار والوحدة. للمراجعة المنزلية السريعة: اطلب منه ذكر عام التأسيس وأبرز معلم تاريخي في الدرعية.",
      vocabularyMatchedAr: [
        "الدولة السعودية الأولى",
        "الدرعية",
        "حي الطريف",
        "التأسيس",
        "الوحدة الوطنية",
      ],
      exitTicketQuestionsAr: [
        {
          questionAr: "في أي عام ميلادي تأسست الدولة السعودية الأولى في الدرعية؟",
          optionsAr: ["1727م", "1818م", "1902م", "1932م"],
          correctIndex: 0,
        },
        {
          questionAr: "من هو مؤسس الدولة السعودية الأولى؟",
          optionsAr: [
            "الإمام محمد بن سعود",
            "الإمام تركي بن عبدالله",
            "الملك عبدالعزيز بن عبدالرحمن",
            "الإمام فيصل بن تركي",
          ],
          correctIndex: 0,
        },
        {
          questionAr: "ما الحي التاريخي الشهير في الدرعية والمسجّل في التراث العالمي؟",
          optionsAr: ["حي الطريف", "حي السفارات", "حي الشاطئ", "حي الحمراء"],
          correctIndex: 0,
        },
        {
          questionAr: "ما أبرز أثر مباشر لتأسيس الدولة السعودية الأولى في المنطقة؟",
          optionsAr: [
            "تحقيق الأمن والاستقرار والازدهار العلمي",
            "توقف طرق التجارة المحلية",
            "انقسام المدن والقرى",
            "إلغاء الأنشطة الزراعية",
          ],
          correctIndex: 0,
        },
        {
          questionAr: "ما الهدف الرئيس من ربط الدرس بخط زمني تاريخي؟",
          optionsAr: [
            "استيعاب تسلسل الأحداث والربط بين الأسباب والنتائج",
            "حفظ أرقام متفرقة دون سياق",
            "استبدال الخرائط الجغرافية كلياً",
            "تقليل زمن النقاش الصفي",
          ],
          correctIndex: 0,
        },
      ],
      rawAudioPurgeNoticeAr:
        "تنبيه خصوصية PDPL: لا يُحتفظ بأي تسجيل صوتي خام في المكتبة المشتركة، وتُحذف التسجيلات الخام للجلسات تلقائياً خلال 24 ساعة.",
    },
  },
] as const;

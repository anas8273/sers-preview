import { createHash } from "node:crypto";
import JSZip from "jszip";
import PptxGenJSModule from "pptxgenjs";
import {
  OFFICIAL_MOE_ED2_MODELS,
  type OfficialPerformanceModelKey,
} from "../shared/teacher-performance-model";
import {
  getVisualThemeById,
  type VisualThemeDefinition,
  type VisualThemeId,
} from "../shared/visual-themes-registry";
import { validateAiImageDataUrl } from "./ai-inline-image";
import { requireActive, ResourceLimitError } from "./bounded-work";
import { RENDER_LIMITS, withDocumentRenderBudget } from "./render-limits";

export const MAX_PPTX_BYTES = 16 * 1024 * 1024;
export const PPTX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export type PptxOrientation = "portrait" | "landscape";

export const PPTX_ORIENTATION_DIMENSIONS: Readonly<
  Record<PptxOrientation, { readonly layoutName: string; readonly widthIn: number; readonly heightIn: number }>
> = {
  portrait: { layoutName: "SERS_A4_PORTRAIT", widthIn: 8.27, heightIn: 11.69 },
  landscape: { layoutName: "SERS_WIDESCREEN_16X9", widthIn: 13.333, heightIn: 7.5 },
};

export class PptxExportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PptxExportValidationError";
  }
}

export type PptxEvidenceCardInput = {
  title: string;
  body: string;
  meta?: string;
  badge?: string;
};

export type PptxSlideInput = {
  title: string;
  subtitle?: string;
  bullets?: string[];
  evidenceCards?: PptxEvidenceCardInput[];
  layout?: "standard" | "evidence-grid";
  notes?: string;
  imageDataUrl?: string;
  isAnswerKey?: boolean;
  trainerOnly?: boolean;
};

export type StructuredPptxInput = {
  title: string;
  subtitle?: string;
  schoolName?: string;
  educationDepartment?: string;
  academicYear?: string;
  presenter?: string;
  kind?: "report" | "TRN-DECK" | "workshop" | "portfolio";
  orientation?: PptxOrientation;
  themeId?: VisualThemeId | string;
  moeModelKey?: OfficialPerformanceModelKey;
  confidential?: boolean;
  slides?: PptxSlideInput[];
  filename?: string;
  // Accepted as optional input fields only to guarantee strict stripping/exclusion:
  trainerAnswerKey?: unknown;
  answerKey?: unknown;
};

export type StructuredPptxResult = {
  buffer: Buffer;
  base64: string;
  sha256: string;
  filename: string;
  mimeType: typeof PPTX_MIME_TYPE;
  slideCount: number;
  orientation: PptxOrientation;
  themeId: VisualThemeId;
  moeModelKey?: OfficialPerformanceModelKey;
};

export interface MoePortfolioPptxEvidenceItem {
  title: string;
  practice: string;
  executionDate?: string;
  impact?: string;
  statusLabel?: string;
  imageDataUrl?: string;
}

export interface MoePortfolioPptxCriterionInput {
  ordinal?: number;
  criterionKey?: string;
  titleAr?: string;
  weightPct?: number;
  evidences: MoePortfolioPptxEvidenceItem[];
}

export interface MoePortfolioPptxInput {
  modelKey: OfficialPerformanceModelKey;
  orientation?: PptxOrientation;
  themeId?: VisualThemeId | string;
  schoolName?: string;
  educationDepartment?: string;
  ownerName?: string;
  academicYear?: string;
  subtitle?: string;
  confidential?: boolean;
  criteria?: MoePortfolioPptxCriterionInput[];
  filename?: string;
}

const ARABIC_DIACRITICS_REGEX =
  /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED]/g;
const ZERO_WIDTH_AND_FORMAT_REGEX =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const TATWEEL_REGEX = /\u0640+/g;

export function normalizePptxAnswerKeyText(
  raw: string,
  options?: { zeroWidthAsSpace?: boolean },
): string {
  const zwReplacement = options?.zeroWidthAsSpace ? " " : "";
  return raw
    .normalize("NFKC")
    .replace(ZERO_WIDTH_AND_FORMAT_REGEX, zwReplacement)
    .replace(TATWEEL_REGEX, "")
    .replace(ARABIC_DIACRITICS_REGEX, "")
    .replace(/ة([\u0621-\u064A])/g, "ة $1")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/([a-z0-9])['’]s\b/gi, "$1")
    .replace(/([a-z0-9]s)['’](?!\w)/gi, "$1")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-zA-Z0-9])([\u0621-\u064A])/g, "$1 $2")
    .replace(/([\u0621-\u064A])([a-zA-Z0-9])/g, "$1 $2")
    .replace(/([a-zA-Z])([0-9])/g, "$1 $2")
    .replace(/([0-9])([a-zA-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9\u0621-\u064A\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      const cp = parseInt(hex, 16);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    })
    .replace(/&#(\d+);/g, (m, dec) => {
      const cp = parseInt(dec, 10);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'");
}

const AR_ANSWER_KEY_PREFIX = String.raw`(?:^|\s)(?:[وف]?[بك]?(?:ال|لل)|[وف]?[بكل]|[وف])?`;
const AR_TRAINER_GRADER = String.raw`(?:مدرب(?:[هة]|ين|ون|ات)?|مصحح(?:[هة]|ين|ون|ات)?)`;

export const NORMALIZED_ANSWER_KEY_PATTERN = new RegExp(
  [
    String.raw`\b(?:(?:trainers?|instructors?|teachers?|facilitators?|model|solution|official)\s+)?answer\s*keys?\b`,
    String.raw`\b(?:trainers?|instructors?|facilitators?|teachers?|model)\s+answers?\b`,
    String.raw`\b(?:solutions?\s+(?:key|guide|manual)|(?:trainers?|instructors?|facilitators?)\s+(?:guide|key|manual|only))\b`,
    String.raw`${AR_ANSWER_KEY_PREFIX}(?:مفاتيح|مفتاح)\s+(?:ال|لل)?(?:اجاب(?:[هة]|ات)|اجوب(?:[هة]|ات)|حل(?:ول)?|تصحيح)(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}(?:نماذج|نموذج)\s+(?:(?:ال|لل)?(?:اجاب(?:[هة]|ات)|اجوب(?:[هة]|ات)|حل(?:ول)?|تصحيح)|(?:خاص(?:[هة])?\s+)?(?:بال|ال|ل|لل)?${AR_TRAINER_GRADER})(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}(?:اجاب(?:[هة]|ات)|اجوب(?:[هة]|ات)|جواب|حل(?:ول)?)\s+(?:(?:ال)?نموذجي(?:[هة])?|(?:خاص(?:[هة])?\s+)?(?:بال|ال|ل|لل)?${AR_TRAINER_GRADER})(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}(?:دليل|نسخ(?:[هة])?|قسم|شريح(?:[هة])?|شرائح|ملحق|ملاحق|مفاتيح|مفتاح)\s+(?:خاص(?:[هة])?\s+)?(?:بال|ال|ل|لل)?${AR_TRAINER_GRADER}(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}خاص(?:[هة])?\s+(?:بال|ب|ل|لل)(?:${AR_TRAINER_GRADER}|معلم(?:[هة]|ين|ون|ات)?)(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}(?:مفاتيح|مفتاح|نماذج|نموذج|اجاب(?:[هة]|ات)|اجوب(?:[هة]|ات)|جواب|حل(?:ول)?)\s+(?:ال)?معلم(?:[هة]|ين|ون|ات)?(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}(?:نسخ(?:[هة])?|قسم|شريح(?:[هة])?|شرائح|ملحق|ملاحق)\s+(?:ال|لل)(?:اجاب(?:[هة]|ات)|اجوب(?:[هة]|ات)|تصحيح)(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}دليل\s+(?:ال|لل)?(?:اجاب(?:[هة]|ات)|اجوب(?:[هة]|ات)|حل(?:ول)?|تصحيح)(?=\s|\d|$)`,
    String.raw`${AR_ANSWER_KEY_PREFIX}(?:${AR_TRAINER_GRADER}|(?:ال)?معلم(?:[هة]|ين|ون|ات)?)\s+فقط(?=\s|\d|$)`,
  ].join("|"),
  "i",
);

export function containsAnswerKeyText(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  return (
    NORMALIZED_ANSWER_KEY_PATTERN.test(normalizePptxAnswerKeyText(value)) ||
    NORMALIZED_ANSWER_KEY_PATTERN.test(normalizePptxAnswerKeyText(value, { zeroWidthAsSpace: true }))
  );
}

export function scrubAnswerKeyLines(value: string): string {
  const lines = value
    .split(/\r?\n+/)
    .map(line => line.trim())
    .filter(line => line.length > 0);
  const firstKeyIdx = lines.findIndex(line => containsAnswerKeyText(line));
  let safeLines = firstKeyIdx === -1 ? lines : lines.slice(0, firstKeyIdx);
  for (let end = 0; end < safeLines.length; end += 1) {
    if (containsAnswerKeyText(safeLines.slice(0, end + 1).join(" "))) {
      let start = end;
      while (start > 0 && !containsAnswerKeyText(safeLines.slice(start, end + 1).join(" "))) {
        start -= 1;
      }
      safeLines = safeLines.slice(0, start);
      break;
    }
  }
  return safeLines.join("\n");
}

function sanitizePptxText(value: unknown, max = 4000): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function safePptxFilename(raw?: string): string {
  const cleaned = (raw ?? "sers-presentation")
    .normalize("NFKC")
    .replace(/[\\/]+/g, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9\u0600-\u06FF\u0750-\u077F._ -]+/g, "")
    .trim()
    .slice(0, 100);
  const base =
    !cleaned || containsAnswerKeyText(raw) || containsAnswerKeyText(cleaned)
      ? "sers-presentation"
      : cleaned;
  return base.toLowerCase().endsWith(".pptx") ? base : `${base}.pptx`;
}

function resolvePptxConstructor(): typeof PptxGenJSModule {
  const mod = PptxGenJSModule as unknown as { default?: typeof PptxGenJSModule };
  return typeof PptxGenJSModule === "function" ? PptxGenJSModule : mod.default!;
}

function stripHex(hex: string, fallback = "006D5E"): string {
  const cleaned = hex.trim().replace(/^#/, "");
  return /^[0-9A-Fa-f]{6}$/.test(cleaned) ? cleaned.toUpperCase() : fallback;
}

function splitBulletsForSlides(bullets: string[], maxPerSlide = 6, maxCharsPerSlide = 550): string[][] {
  if (bullets.length <= maxPerSlide && bullets.join("\n").length <= maxCharsPerSlide) {
    return bullets.length > 0 ? [bullets] : [[]];
  }
  const pages: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const bullet of bullets) {
    const wouldOverflowCount = current.length >= maxPerSlide;
    const wouldOverflowChars = current.length > 0 && chars + bullet.length > maxCharsPerSlide;
    if (wouldOverflowCount || wouldOverflowChars) {
      pages.push(current);
      current = [];
      chars = 0;
    }
    current.push(bullet);
    chars += bullet.length;
  }
  if (current.length > 0) pages.push(current);
  return pages.length > 0 ? pages : [[]];
}

function renderEvidenceCardsOnSlide(
  slide: ReturnType<InstanceType<typeof PptxGenJSModule>["addSlide"]>,
  pres: InstanceType<typeof PptxGenJSModule>,
  cards: PptxEvidenceCardInput[],
  dims: { widthIn: number; heightIn: number },
  isPortrait: boolean,
  theme: VisualThemeDefinition,
  bodyTop: number,
  bodyBottom: number,
): void {
  const primary = stripHex(theme.palette.primary, "006D5E");
  const primaryDark = stripHex(theme.palette.primaryDark, "004D42");
  const surfaceMuted = stripHex(theme.palette.surfaceMuted, "F0FAF8");
  const border = stripHex(theme.palette.border, "99D5CB");
  const textPrimary = stripHex(theme.palette.textPrimary, "0F172A");
  const textSecondary = stripHex(theme.palette.textSecondary, "334155");

  const marginX = isPortrait ? 0.55 : 0.7;
  const usableW = dims.widthIn - marginX * 2;
  const usableH = Math.max(2.0, bodyBottom - bodyTop);
  const cols = isPortrait ? 1 : cards.length === 1 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(cards.length / cols));
  const gapX = 0.25;
  const gapY = 0.22;
  const cardW = (usableW - gapX * (cols - 1)) / cols;
  const cardH = Math.min(isPortrait ? 2.15 : 2.35, (usableH - gapY * (rows - 1)) / rows);

  cards.forEach((card, idx) => {
    const row = Math.floor(idx / cols);
    // In RTL, place first card on the RIGHT column when cols === 2
    const logicalCol = idx % cols;
    const visualCol = cols === 2 ? (logicalCol === 0 ? 1 : 0) : 0;
    const x = marginX + visualCol * (cardW + gapX);
    const y = bodyTop + row * (cardH + gapY);

    slide.addShape(pres.ShapeType.roundRect, {
      x,
      y,
      w: cardW,
      h: cardH,
      fill: { color: surfaceMuted },
      line: { color: border, pt: 1 },
      rectRadius: 0.08,
    });
    // Right accent strip (RTL anchor)
    slide.addShape(pres.ShapeType.rect, {
      x: x + cardW - 0.1,
      y: y + 0.06,
      w: 0.08,
      h: Math.max(0.2, cardH - 0.12),
      fill: { color: primary },
      line: { type: "none" },
    });

    const cardTitle = card.badge ? `${card.title}  [${card.badge}]` : card.title;
    slide.addText(cardTitle, {
      x: x + 0.14,
      y: y + 0.1,
      w: cardW - 0.34,
      h: 0.42,
      fontSize: isPortrait ? 13 : 13.5,
      bold: true,
      color: primaryDark,
      align: "right",
      rtlMode: true,
      lang: "ar-SA",
      fontFace: "Cairo",
      fit: "shrink",
      valign: "top",
    });

    const bodyH = Math.max(0.45, cardH - (card.meta ? 0.92 : 0.62));
    slide.addText(card.body, {
      x: x + 0.14,
      y: y + 0.52,
      w: cardW - 0.34,
      h: bodyH,
      fontSize: isPortrait ? 11.5 : 12,
      color: textPrimary,
      align: "right",
      rtlMode: true,
      lang: "ar-SA",
      fontFace: "Cairo",
      fit: "shrink",
      valign: "top",
    });

    if (card.meta) {
      slide.addText(card.meta, {
        x: x + 0.14,
        y: y + cardH - 0.36,
        w: cardW - 0.34,
        h: 0.28,
        fontSize: 10,
        color: textSecondary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
        valign: "bottom",
      });
    }
  });
}

export async function exportStructuredPptx(input: StructuredPptxInput): Promise<StructuredPptxResult> {
  const title = scrubAnswerKeyLines(sanitizePptxText(input.title, 255)) || "عرض تقديمي";
  const subtitle = scrubAnswerKeyLines(sanitizePptxText(input.subtitle, 500));
  const schoolName = scrubAnswerKeyLines(sanitizePptxText(input.schoolName, 200));
  const educationDepartment = scrubAnswerKeyLines(sanitizePptxText(input.educationDepartment, 200));
  const academicYear = scrubAnswerKeyLines(sanitizePptxText(input.academicYear, 80));
  const presenter = scrubAnswerKeyLines(sanitizePptxText(input.presenter, 200));
  const orientation: PptxOrientation = input.orientation === "portrait" ? "portrait" : "landscape";
  const dims = PPTX_ORIENTATION_DIMENSIONS[orientation];
  const isPortrait = orientation === "portrait";
  const theme = getVisualThemeById(input.themeId);
  const moeModel = input.moeModelKey ? OFFICIAL_MOE_ED2_MODELS[input.moeModelKey] : undefined;

  const primary = stripHex(theme.palette.primary, "006D5E");
  const primaryDark = stripHex(theme.palette.primaryDark, "004D42");
  const accent = stripHex(theme.palette.accent, "C8A951");
  const surface = stripHex(theme.palette.surface, "FFFFFF");
  const surfaceMuted = stripHex(theme.palette.surfaceMuted, "F8FAFC");
  const border = stripHex(theme.palette.border, "CBD5E1");
  const textPrimary = stripHex(theme.palette.textPrimary, "0F172A");
  const textSecondary = stripHex(theme.palette.textSecondary, "334155");
  const onPrimary = stripHex(theme.palette.onPrimary, "FFFFFF");

  // Strip trainer answer keys and trainer-only slides from trainee/public PPTX decks
  const rawSlides = Array.isArray(input.slides) ? input.slides : [];
  const filteredSlides = rawSlides.filter(slide => {
    if (!slide || slide.isAnswerKey || slide.trainerOnly) return false;
    if (containsAnswerKeyText(slide.title)) {
      return false;
    }
    return true;
  });

  if (filteredSlides.length > 60) {
    throw new ResourceLimitError("عدد الشرائح يتجاوز الحد المسموح (60 شريحة)", 413);
  }

  for (const slide of filteredSlides) {
    if (slide.imageDataUrl && !validateAiImageDataUrl(slide.imageDataUrl)) {
      throw new PptxExportValidationError("صورة الشريحة غير صالحة؛ يُسمح بصور PNG أو JPEG المضمّنة فقط");
    }
  }

  // Pre-expand content slides cleanly (splitting dense >6 bullet slides or >4 card grids without overlap)
  type ExpandedSlide = {
    title: string;
    subtitle?: string;
    bullets: string[];
    evidenceCards: PptxEvidenceCardInput[];
    layout: "standard" | "evidence-grid";
    imageDataUrl?: string;
    notes?: string;
  };
  const expandedSlides: ExpandedSlide[] = [];

  for (const item of filteredSlides) {
    const baseTitle = scrubAnswerKeyLines(sanitizePptxText(item.title, 255)) || "شريحة";
    const slideSubtitle = scrubAnswerKeyLines(sanitizePptxText(item.subtitle, 260));
    const safeNotes = scrubAnswerKeyLines(sanitizePptxText(item.notes, 2000));

    const bullets: string[] = [];
    for (const rawBullet of item.bullets ?? []) {
      const sanitizedBullet = sanitizePptxText(rawBullet, 1200);
      if (!sanitizedBullet) continue;
      const normalizedBulletLines = sanitizedBullet
        .split(/\r?\n+/)
        .map(line => line.trim())
        .filter(line => line.length > 0)
        .join("\n");
      if (!normalizedBulletLines) continue;
      const scrubbedBullet = scrubAnswerKeyLines(normalizedBulletLines);
      const bulletTruncated =
        containsAnswerKeyText(normalizedBulletLines) ||
        scrubbedBullet !== normalizedBulletLines;
      const prevBullet = bullets[bullets.length - 1];
      const boundaryTriggered = Boolean(
        prevBullet &&
          (containsAnswerKeyText(`${prevBullet} ${normalizedBulletLines}`) ||
            (scrubbedBullet && containsAnswerKeyText(`${prevBullet} ${scrubbedBullet}`))),
      );
      if (bulletTruncated || boundaryTriggered) {
        if (!boundaryTriggered && scrubbedBullet && !containsAnswerKeyText(scrubbedBullet)) {
          bullets.push(scrubbedBullet);
        }
        break;
      }
      bullets.push(scrubbedBullet);
    }

    const safeCards: PptxEvidenceCardInput[] = [];
    for (const card of item.evidenceCards ?? []) {
      const cTitle = scrubAnswerKeyLines(sanitizePptxText(card.title, 180));
      const cBody = scrubAnswerKeyLines(sanitizePptxText(card.body, 420));
      const cMeta = scrubAnswerKeyLines(sanitizePptxText(card.meta, 180));
      const cBadge = scrubAnswerKeyLines(sanitizePptxText(card.badge, 80));
      if (!cTitle && !cBody) continue;
      if (containsAnswerKeyText(`${cTitle} ${cBody} ${cMeta}`)) continue;
      safeCards.push({ title: cTitle || "شاهد", body: cBody, meta: cMeta || undefined, badge: cBadge || undefined });
    }

    if (safeCards.length > 0 || item.layout === "evidence-grid") {
      const maxCardsPerSlide = isPortrait ? 4 : 4;
      const cardPages: PptxEvidenceCardInput[][] = [];
      for (let i = 0; i < safeCards.length; i += maxCardsPerSlide) {
        cardPages.push(safeCards.slice(i, i + maxCardsPerSlide));
      }
      if (cardPages.length === 0) cardPages.push([]);
      cardPages.forEach((cardsChunk, pageIdx) => {
        const contSuffix = cardPages.length > 1 ? ` (تابع ${pageIdx + 1}/${cardPages.length})` : "";
        expandedSlides.push({
          title: `${baseTitle}${contSuffix}`,
          subtitle: slideSubtitle || undefined,
          bullets: pageIdx === 0 ? bullets.slice(0, 2) : [],
          evidenceCards: cardsChunk,
          layout: "evidence-grid",
          imageDataUrl: pageIdx === 0 ? item.imageDataUrl : undefined,
          notes: pageIdx === 0 && safeNotes && !containsAnswerKeyText(safeNotes) ? safeNotes : undefined,
        });
      });
    } else {
      const bulletChunks = splitBulletsForSlides(bullets, 6, 550);
      bulletChunks.forEach((chunk, pageIdx) => {
        const contSuffix = bulletChunks.length > 1 ? ` (تابع ${pageIdx + 1}/${bulletChunks.length})` : "";
        expandedSlides.push({
          title: `${baseTitle}${contSuffix}`,
          subtitle: slideSubtitle || undefined,
          bullets: chunk,
          evidenceCards: [],
          layout: "standard",
          imageDataUrl: pageIdx === 0 ? item.imageDataUrl : undefined,
          notes: pageIdx === 0 && safeNotes && !containsAnswerKeyText(safeNotes) ? safeNotes : undefined,
        });
      });
    }
  }

  if (expandedSlides.length > 60) {
    throw new ResourceLimitError("عدد الشرائح يتجاوز الحد المسموح (60 شريحة)", 413);
  }

  return withDocumentRenderBudget(async signal => {
    requireActive(signal);
    const PptxGenJS = resolvePptxConstructor();
    const pres = new PptxGenJS();
    pres.defineLayout({
      name: dims.layoutName,
      width: dims.widthIn,
      height: dims.heightIn,
    });
    pres.layout = dims.layoutName;
    pres.rtlMode = true;
    pres.title = title;
    pres.author = presenter || "SERS";
    pres.subject = moeModel ? `${moeModel.roleAr} — ${moeModel.sourceEdition}` : theme.nameAr;

    const totalSlides = 1 + expandedSlides.length;
    const marginX = isPortrait ? 0.6 : 0.75;
    const contentW = dims.widthIn - marginX * 2;

    // ── Slide 1: Themed RTL Cover Slide (Zero Text Overlap) ──
    const coverSlide = pres.addSlide();
    coverSlide.background = { color: surfaceMuted };

    // Top ministerial brand band + gold/accent rule
    coverSlide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0,
      w: dims.widthIn,
      h: isPortrait ? 0.42 : 0.32,
      fill: { color: primaryDark },
      line: { type: "none" },
    });
    coverSlide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: isPortrait ? 0.42 : 0.32,
      w: dims.widthIn,
      h: 0.08,
      fill: { color: accent },
      line: { type: "none" },
    });
    // Right vertical identity anchor bar
    coverSlide.addShape(pres.ShapeType.rect, {
      x: dims.widthIn - 0.18,
      y: isPortrait ? 0.5 : 0.4,
      w: 0.18,
      h: dims.heightIn - (isPortrait ? 0.95 : 0.8),
      fill: { color: primary },
      line: { type: "none" },
    });

    if (input.confidential) {
      coverSlide.addShape(pres.ShapeType.roundRect, {
        x: marginX,
        y: isPortrait ? 0.72 : 0.62,
        w: 1.5,
        h: 0.42,
        fill: { color: "FEE2E2" },
        line: { color: "B91C1C", pt: 1.2 },
        rectRadius: 0.08,
      });
      coverSlide.addText("«سري»", {
        x: marginX,
        y: isPortrait ? 0.74 : 0.64,
        w: 1.5,
        h: 0.38,
        fontSize: 13,
        bold: true,
        color: "B91C1C",
        align: "center",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
      });
    }

    const institutionalLines = [
      "المملكة العربية السعودية · وزارة التعليم",
      educationDepartment,
      schoolName,
    ].filter(Boolean);
    coverSlide.addText(institutionalLines.join("\n"), {
      x: marginX + (input.confidential ? 1.7 : 0),
      y: isPortrait ? 0.72 : 0.62,
      w: contentW - (input.confidential ? 1.7 : 0),
      h: isPortrait ? 1.2 : 1.0,
      fontSize: isPortrait ? 14 : 15,
      bold: true,
      color: primaryDark,
      align: "right",
      rtlMode: true,
      lang: "ar-SA",
      fontFace: "Cairo",
      fit: "shrink",
      valign: "top",
    });

    // Cover center panel (distinct framed card preventing any overlap)
    const panelY = isPortrait ? 2.55 : 1.9;
    const panelH = isPortrait ? 4.4 : 3.25;
    coverSlide.addShape(pres.ShapeType.roundRect, {
      x: marginX,
      y: panelY,
      w: contentW,
      h: panelH,
      fill: { color: surface },
      line: { color: border, pt: 1.2 },
      rectRadius: 0.12,
    });

    if (moeModel) {
      coverSlide.addText(
        `نموذج الأداء الوظيفي رقم (${moeModel.modelNumber}) · ${moeModel.roleAr} (${moeModel.criteria.length} معيارًا — 100%)`,
        {
          x: marginX + 0.3,
          y: panelY + 0.22,
          w: contentW - 0.6,
          h: 0.45,
          fontSize: 13,
          bold: true,
          color: primary,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
          fit: "shrink",
        },
      );
    }

    const titleFontSize = title.length > 110 ? 22 : title.length > 70 ? 25 : isPortrait ? 28 : 30;
    coverSlide.addText(title, {
      x: marginX + 0.3,
      y: panelY + (moeModel ? 0.78 : 0.4),
      w: contentW - 0.6,
      h: isPortrait ? 1.9 : 1.45,
      fontSize: titleFontSize,
      bold: true,
      color: textPrimary,
      align: "right",
      rtlMode: true,
      lang: "ar-SA",
      fontFace: "Cairo",
      fit: "shrink",
      valign: "middle",
    });

    if (subtitle) {
      coverSlide.addText(subtitle, {
        x: marginX + 0.3,
        y: panelY + (isPortrait ? 2.85 : 2.1),
        w: contentW - 0.6,
        h: isPortrait ? 1.1 : 0.85,
        fontSize: 15,
        color: textSecondary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
        valign: "top",
      });
    }

    // Cover metadata strip at bottom
    const metaLines: string[] = [];
    if (presenter) metaLines.push(`إعداد: ${presenter}`);
    if (academicYear) metaLines.push(`العام الدراسي: ${academicYear}`);
    if (metaLines.length > 0) {
      coverSlide.addText(metaLines.join("   ·   "), {
        x: marginX,
        y: isPortrait ? 7.6 : 5.55,
        w: contentW,
        h: 0.6,
        fontSize: 14,
        bold: true,
        color: primaryDark,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
      });
    }

    // Cover bottom footer strip
    coverSlide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: dims.heightIn - 0.45,
      w: dims.widthIn,
      h: 0.45,
      fill: { color: primary },
      line: { type: "none" },
    });
    coverSlide.addText(`SERS · ${theme.nameAr} · شريحة 1 من ${totalSlides}`, {
      x: marginX,
      y: dims.heightIn - 0.39,
      w: contentW,
      h: 0.32,
      fontSize: 10.5,
      bold: true,
      color: onPrimary,
      align: "right",
      rtlMode: true,
      lang: "ar-SA",
      fontFace: "Cairo",
    });

    // ── Content Slides ──
    for (let sIdx = 0; sIdx < expandedSlides.length; sIdx += 1) {
      requireActive(signal);
      const item = expandedSlides[sIdx]!;
      const slide = pres.addSlide();
      slide.background = { color: surface };

      // Header band
      const headerH = isPortrait ? 0.92 : 0.82;
      slide.addShape(pres.ShapeType.rect, {
        x: 0,
        y: 0,
        w: dims.widthIn,
        h: headerH,
        fill: { color: primary },
        line: { type: "none" },
      });
      slide.addShape(pres.ShapeType.rect, {
        x: 0,
        y: headerH,
        w: dims.widthIn,
        h: 0.06,
        fill: { color: accent },
        line: { type: "none" },
      });

      if (input.confidential) {
        slide.addText("«سري»", {
          x: marginX,
          y: 0.2,
          w: 1.15,
          h: 0.4,
          fontSize: 11,
          bold: true,
          color: "FEE2E2",
          align: "center",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
        });
      }

      slide.addText(item.title, {
        x: marginX + (input.confidential ? 1.25 : 0),
        y: 0.12,
        w: contentW - (input.confidential ? 1.25 : 0),
        h: headerH - 0.2,
        fontSize: item.title.length > 70 ? 17 : 20,
        bold: true,
        color: onPrimary,
        align: "right",
        rtlMode: true,
        lang: "ar-SA",
        fontFace: "Cairo",
        fit: "shrink",
        valign: "middle",
      });

      let bodyTop = headerH + 0.24;
      const bodyBottom = dims.heightIn - 0.62;

      if (item.subtitle) {
        slide.addText(item.subtitle, {
          x: marginX,
          y: bodyTop,
          w: contentW,
          h: 0.42,
          fontSize: 12.5,
          bold: true,
          color: primaryDark,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
          fit: "shrink",
        });
        bodyTop += 0.48;
      }

      if (item.layout === "evidence-grid" && item.evidenceCards.length > 0) {
        renderEvidenceCardsOnSlide(slide, pres, item.evidenceCards, dims, isPortrait, theme, bodyTop, bodyBottom);
      } else {
        const hasImage = Boolean(item.imageDataUrl);
        const hasBullets = item.bullets.length > 0;
        const bodyH = Math.max(2.0, bodyBottom - bodyTop);

        if (hasBullets) {
          const textBox = hasImage
            ? isPortrait
              ? { x: marginX, y: bodyTop, w: contentW, h: bodyH * 0.52 }
              : { x: marginX + contentW * 0.4 + 0.25, y: bodyTop, w: contentW * 0.6 - 0.25, h: bodyH }
            : { x: marginX, y: bodyTop, w: contentW, h: bodyH };

          slide.addText(
            item.bullets.map(bulletText => ({
              text: bulletText,
              options: {
                bullet: true,
                rtlMode: true,
                align: "right" as const,
                breakLine: true,
                paraSpaceAfter: 8,
              },
            })),
            {
              x: textBox.x,
              y: textBox.y,
              w: textBox.w,
              h: textBox.h,
              fontSize: isPortrait ? 14 : 15,
              color: textPrimary,
              align: "right",
              rtlMode: true,
              lang: "ar-SA",
              fontFace: "Cairo",
              valign: "top",
              fit: "shrink",
            },
          );
        }

        if (item.imageDataUrl) {
          const imgBox = hasBullets
            ? isPortrait
              ? { x: marginX + 0.4, y: bodyTop + bodyH * 0.56, w: contentW - 0.8, h: bodyH * 0.42 }
              : { x: marginX, y: bodyTop + 0.1, w: contentW * 0.38, h: bodyH - 0.2 }
            : { x: marginX + contentW * 0.12, y: bodyTop + 0.1, w: contentW * 0.76, h: bodyH - 0.2 };

          slide.addImage({
            data: item.imageDataUrl,
            x: imgBox.x,
            y: imgBox.y,
            w: imgBox.w,
            h: imgBox.h,
            sizing: { type: "contain", w: imgBox.w, h: imgBox.h },
          });
        }
      }

      // Slide footer bar
      slide.addShape(pres.ShapeType.line, {
        x: marginX,
        y: dims.heightIn - 0.5,
        w: contentW,
        h: 0,
        line: { color: border, pt: 0.75 },
      });
      slide.addText(
        `${schoolName || title}  ·  شريحة ${sIdx + 2} من ${totalSlides}`,
        {
          x: marginX,
          y: dims.heightIn - 0.44,
          w: contentW,
          h: 0.32,
          fontSize: 9.5,
          color: textSecondary,
          align: "right",
          rtlMode: true,
          lang: "ar-SA",
          fontFace: "Cairo",
          fit: "shrink",
        },
      );

      if (item.notes) {
        slide.addNotes(item.notes);
      }
    }

    const out = await pres.write({ outputType: "nodebuffer" });
    const buffer = Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
    if (buffer.byteLength > MAX_PPTX_BYTES) {
      throw new ResourceLimitError("حجم ملف العرض التقديمي يتجاوز الحد المسموح (16 ميغابايت)", 413);
    }

    // Structural, orientation & answer-key leak validation via JSZip across ALL XML entries
    const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    const allXmlFiles = Object.keys(zip.files).filter(
      name => /\.xml$/i.test(name) && !zip.files[name]?.dir,
    );
    const slideFiles = allXmlFiles.filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    if (!zip.file("[Content_Types].xml") || !zip.file("ppt/presentation.xml") || slideFiles.length === 0) {
      throw new PptxExportValidationError("بنية ملف PPTX الناتج غير مكتملة");
    }

    const presentationXml = await zip.file("ppt/presentation.xml")!.async("string");
    const sizeMatch = /<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(presentationXml);
    if (!sizeMatch) {
      throw new PptxExportValidationError("ملف PPTX يفتقر إلى أبعاد الشريحة (p:sldSz)");
    }
    const cx = Number(sizeMatch[1]);
    const cy = Number(sizeMatch[2]);
    if (orientation === "portrait" && !(cy > cx)) {
      throw new PptxExportValidationError("أبعاد العرض الطولي (Portrait) غير متوافقة");
    }
    if (orientation === "landscape" && !(cx > cy)) {
      throw new PptxExportValidationError("أبعاد العرض الأفقي (Landscape) غير متوافقة");
    }

    const xmlTexts = await Promise.all(
      allXmlFiles.map(name => zip.file(name)!.async("string")),
    );
    for (const xml of xmlTexts) {
      const strippedXmlText = decodeXmlEntities(xml.replace(/<[^>]+>/g, " "));
      if (containsAnswerKeyText(strippedXmlText)) {
        throw new PptxExportValidationError("تعذر تصدير العرض التقديمي لاحتوائه على نص مفتاح إجابة محظور");
      }
    }

    return {
      buffer,
      base64: buffer.toString("base64"),
      sha256: createHash("sha256").update(buffer).digest("hex"),
      filename: safePptxFilename(input.filename ?? title),
      mimeType: PPTX_MIME_TYPE,
      slideCount: slideFiles.length,
      orientation,
      themeId: theme.id,
      ...(input.moeModelKey ? { moeModelKey: input.moeModelKey } : {}),
    };
  }, RENDER_LIMITS.pdfTimeoutMs);
}

/**
 * Builds a structured RTL PPTX deck for ANY of the 8 official MoE Ed.2
 * performance portfolio models (`OFFICIAL_MOE_ED2_MODELS`) in either
 * Portrait (A4 8.27x11.69 in) or Landscape (16:9 13.333x7.5 in) orientation.
 */
export function buildMoePortfolioPptxInput(input: MoePortfolioPptxInput): StructuredPptxInput {
  const model = OFFICIAL_MOE_ED2_MODELS[input.modelKey];
  if (!model) {
    throw new PptxExportValidationError(`نموذج الأداء الوظيفي غير معروف: ${String(input.modelKey)}`);
  }

  const criteriaInputByKey = new Map<string, MoePortfolioPptxCriterionInput>();
  const criteriaInputByOrdinal = new Map<number, MoePortfolioPptxCriterionInput>();
  for (const item of input.criteria ?? []) {
    if (item.criterionKey) criteriaInputByKey.set(item.criterionKey, item);
    if (item.ordinal !== undefined) criteriaInputByOrdinal.set(item.ordinal, item);
  }

  const slides: PptxSlideInput[] = [];

  // Overview slides listing all official criteria & MoE weights (chunked 6 per slide -> zero overlap)
  const chunkSize = 6;
  for (let i = 0; i < model.criteria.length; i += chunkSize) {
    const chunk = model.criteria.slice(i, i + chunkSize);
    const pageNum = Math.floor(i / chunkSize) + 1;
    const totalOverview = Math.ceil(model.criteria.length / chunkSize);
    slides.push({
      title: `معايير الأداء الوظيفي — ${model.roleAr}${totalOverview > 1 ? ` (${pageNum}/${totalOverview})` : ""}`,
      subtitle: `${model.sourceEdition} · ص ${model.sourcePage}`,
      bullets: chunk.map(c => {
        const matched = criteriaInputByKey.get(c.key) ?? criteriaInputByOrdinal.get(c.ordinal);
        const evCount = matched?.evidences.length ?? 0;
        return `${c.ordinal}. ${c.titleAr} (الوزن النسبي: ${c.weightPct}% · الشواهد الموثقة: ${evCount})`;
      }),
    });
  }

  // Evidence grid slides for populated criteria
  for (const c of model.criteria) {
    const matched = criteriaInputByKey.get(c.key) ?? criteriaInputByOrdinal.get(c.ordinal);
    if (!matched || matched.evidences.length === 0) continue;
    slides.push({
      title: `المعيار ${c.ordinal}: ${matched.titleAr || c.titleAr}`,
      subtitle: `الوزن النسبي: ${matched.weightPct ?? c.weightPct}% · عدد الشواهد: ${matched.evidences.length}`,
      layout: "evidence-grid",
      evidenceCards: matched.evidences.map(ev => ({
        title: ev.title,
        body: ev.practice,
        meta: [
          ev.executionDate ? `التاريخ: ${ev.executionDate}` : "",
          ev.impact ? `الأثر: ${ev.impact}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
        badge: ev.statusLabel,
      })),
      imageDataUrl: matched.evidences.find(e => e.imageDataUrl)?.imageDataUrl,
    });
  }

  return {
    title: `ملف شواهد الأداء الوظيفي — ${model.roleAr}`,
    subtitle: input.subtitle || `${model.sourceEdition} · إجمالي المعايير: ${model.criteria.length} (100%)`,
    schoolName: input.schoolName,
    educationDepartment: input.educationDepartment,
    academicYear: input.academicYear,
    presenter: input.ownerName,
    kind: "portfolio",
    orientation: input.orientation ?? "landscape",
    themeId: input.themeId,
    moeModelKey: input.modelKey,
    confidential: input.confidential,
    slides,
    filename: input.filename || `portfolio-${model.roleKey}-${input.orientation ?? "landscape"}.pptx`,
  };
}

export async function exportMoePortfolioPptx(
  input: MoePortfolioPptxInput,
): Promise<StructuredPptxResult> {
  return exportStructuredPptx(buildMoePortfolioPptxInput(input));
}

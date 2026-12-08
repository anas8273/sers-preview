import { createHash } from "node:crypto";
import JSZip from "jszip";
import PptxGenJSModule from "pptxgenjs";
import { validateAiImageDataUrl } from "./ai-inline-image";
import { requireActive, ResourceLimitError } from "./bounded-work";
import { RENDER_LIMITS, withDocumentRenderBudget } from "./render-limits";

export const MAX_PPTX_BYTES = 16 * 1024 * 1024;
export const PPTX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export class PptxExportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PptxExportValidationError";
  }
}

export type PptxSlideInput = {
  title: string;
  bullets?: string[];
  notes?: string;
  imageDataUrl?: string;
  isAnswerKey?: boolean;
  trainerOnly?: boolean;
};

export type StructuredPptxInput = {
  title: string;
  subtitle?: string;
  schoolName?: string;
  presenter?: string;
  kind?: "report" | "TRN-DECK" | "workshop";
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
};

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

export async function exportStructuredPptx(input: StructuredPptxInput): Promise<StructuredPptxResult> {
  const title = scrubAnswerKeyLines(sanitizePptxText(input.title, 255)) || "عرض تقديمي";
  const subtitle = scrubAnswerKeyLines(sanitizePptxText(input.subtitle, 500));
  const schoolName = scrubAnswerKeyLines(sanitizePptxText(input.schoolName, 200));
  const presenter = scrubAnswerKeyLines(sanitizePptxText(input.presenter, 200));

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

  return withDocumentRenderBudget(async signal => {
    requireActive(signal);
    const PptxGenJS = resolvePptxConstructor();
    const pres = new PptxGenJS();
    pres.layout = "LAYOUT_16x9";
    pres.rtlMode = true;
    pres.title = title;
    pres.author = presenter || "SERS";

    // Slide 1: Cover
    const coverSlide = pres.addSlide();
    coverSlide.background = { color: "F8FAFC" };
    if (schoolName) {
      coverSlide.addText(schoolName, {
        x: 0.7,
        y: 0.6,
        w: 8.6,
        h: 0.5,
        fontSize: 16,
        bold: true,
        color: "0F766E",
        align: "right",
        rtlMode: true,
        fontFace: "Cairo",
      });
    }
    coverSlide.addText(title, {
      x: 0.7,
      y: 1.8,
      w: 8.6,
      h: 1.4,
      fontSize: 28,
      bold: true,
      color: "0F172A",
      align: "right",
      rtlMode: true,
      fontFace: "Cairo",
    });
    if (subtitle) {
      coverSlide.addText(subtitle, {
        x: 0.7,
        y: 3.4,
        w: 8.6,
        h: 0.8,
        fontSize: 16,
        color: "334155",
        align: "right",
        rtlMode: true,
        fontFace: "Cairo",
      });
    }
    if (presenter) {
      coverSlide.addText(`إعداد: ${presenter}`, {
        x: 0.7,
        y: 4.5,
        w: 8.6,
        h: 0.5,
        fontSize: 14,
        color: "475569",
        align: "right",
        rtlMode: true,
        fontFace: "Cairo",
      });
    }

    // Content Slides
    for (const item of filteredSlides) {
      requireActive(signal);
      const slide = pres.addSlide();
      slide.background = { color: "FFFFFF" };
      const slideTitle = scrubAnswerKeyLines(sanitizePptxText(item.title, 255)) || "شريحة";
      slide.addText(slideTitle, {
        x: 0.6,
        y: 0.4,
        w: 8.8,
        h: 0.7,
        fontSize: 22,
        bold: true,
        color: "0F766E",
        align: "right",
        rtlMode: true,
        fontFace: "Cairo",
      });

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

      const hasImage = Boolean(item.imageDataUrl);
      if (bullets.length > 0) {
        slide.addText(
          bullets.map(text => ({
            text,
            options: { bullet: true, rtlMode: true, align: "right" as const, breakLine: true },
          })),
          {
            x: hasImage ? 4.3 : 0.6,
            y: 1.3,
            w: hasImage ? 5.1 : 8.8,
            h: 3.8,
            fontSize: 15,
            color: "1E293B",
            align: "right",
            rtlMode: true,
            fontFace: "Cairo",
            valign: "top",
          },
        );
      }

      if (item.imageDataUrl) {
        slide.addImage({
          data: item.imageDataUrl,
          x: 0.6,
          y: 1.4,
          w: 3.4,
          h: 3.2,
          sizing: { type: "contain", w: 3.4, h: 3.2 },
        });
      }

      const safeNotes = scrubAnswerKeyLines(sanitizePptxText(item.notes, 2000));
      if (safeNotes && !containsAnswerKeyText(safeNotes)) {
        slide.addNotes(safeNotes);
      }
    }

    const out = await pres.write({ outputType: "nodebuffer" });
    const buffer = Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
    if (buffer.byteLength > MAX_PPTX_BYTES) {
      throw new ResourceLimitError("حجم ملف العرض التقديمي يتجاوز الحد المسموح (16 ميغابايت)", 413);
    }

    // Structural & answer-key leak validation via JSZip across ALL XML entries
    const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    const allXmlFiles = Object.keys(zip.files).filter(
      name => /\.xml$/i.test(name) && !zip.files[name]?.dir,
    );
    const slideFiles = allXmlFiles.filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    if (!zip.file("[Content_Types].xml") || slideFiles.length === 0) {
      throw new PptxExportValidationError("بنية ملف PPTX الناتج غير مكتملة");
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
    };
  }, RENDER_LIMITS.pdfTimeoutMs);
}

/**
 * محرك تصدير Word (.docx) - SERS v8.0-S3
 * النهج: يبني مستند Word نصي عربي RTL أصيل قابل للتعديل مباشرة
 * مع دعم BiDi الغني افتراضيًا (useRichBidi: true)، وتحويل WebP→PNG التلقائي،
 * وتضمين خط Cairo، وشعار الوزارة/المدرسة، ورمز QR بترميز UTF-8، والعلامة السرية «سري».
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  Document,
  ExternalHyperlink,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  TableLayoutType,
  WidthType,
  AlignmentType,
  PageOrientation,
  BorderStyle,
  ImageRun,
  ShadingType,
  UnderlineType,
  VerticalAlign,
  Header,
  Footer,
  convertInchesToTwip,
} from "docx";
import JSZip from "jszip";
import QRCode from "qrcode";
import { z } from "zod";
import {
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  assertNoUnresolvedTruthSlots,
  resolveConfidentialWatermarkPolicy,
  type ConfidentialDocumentMeta,
} from "../shared/truth-slots";
import {
  getVisualThemeById,
  type VisualThemeId,
} from "../shared/visual-themes-registry";
import { sanitizeEvidenceImage } from "./work-version-inline-image";
import { reportFontAssets, reportInstitutionLogos } from "./work-version-report-assets";

/** R7.5 L732 fix: Rich Arabic BiDi run isolation is ALWAYS enabled by default. */
export const DEFAULT_DOCX_USE_RICH_BIDI = true;

// ===== WebP Detection & Automatic WebP -> PNG Conversion =====
const DOCX_PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const DOCX_JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const DOCX_MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const DOCX_MAX_IMAGE_DIMENSION = 1_600;
const DOCX_MAX_IMAGE_PIXELS = 1_000_000;

export function isWebpBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

export function isWebpDataUrl(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  return /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/i.test(raw.trim());
}

async function runBinaryPipeConverter(
  command: string,
  args: string[],
  input: Buffer,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      command,
      args,
      {
        encoding: "buffer",
        maxBuffer: DOCX_MAX_IMAGE_BYTES * 2,
        timeout: 10_000,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
        if (outBuf.length < 33 || !outBuf.subarray(0, 8).equals(DOCX_PNG_SIGNATURE)) {
          reject(new Error(`${command} produced invalid PNG output`));
          return;
        }
        resolve(outBuf);
      },
    );
    if (!child.stdin) {
      reject(new Error(`${command} stdin unavailable`));
      return;
    }
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

async function convertWebpToPngViaChromium(webpBytes: Buffer): Promise<Buffer> {
  const puppeteer = await import("puppeteer");
  const browser = await puppeteer.default.launch({
    headless: true,
    timeout: 15_000,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  });
  try {
    const page = await browser.newPage();
    try {
      await page.setRequestInterception(true);
      page.on("request", req => {
        const url = req.url();
        if (url === "about:blank" || url.startsWith("data:")) {
          void req.continue().catch(() => undefined);
        } else {
          void req.abort("blockedbyclient").catch(() => undefined);
        }
      });
      const dataUrl = `data:image/webp;base64,${webpBytes.toString("base64")}`;
      const pngDataUrl = await page.evaluate(async (src: string) => {
        const img = new Image();
        await new Promise<void>((res, rej) => {
          img.onload = () => res();
          img.onerror = () => rej(new Error("WebP decode failed"));
          img.src = src;
        });
        const w = Math.min(1600, Math.max(1, img.naturalWidth || img.width));
        const h = Math.min(1600, Math.max(1, img.naturalHeight || img.height));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas context unavailable");
        ctx.drawImage(img, 0, 0, w, h);
        return canvas.toDataURL("image/png");
      }, dataUrl);
      const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(pngDataUrl);
      if (!match) throw new Error("Chromium WebP conversion failed");
      return Buffer.from(match[1]!, "base64");
    } finally {
      await page.close().catch(() => undefined);
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/**
 * Converts a WebP image buffer into a clean, bounded, sanitized 8-bit RGBA PNG
 * buffer suitable for native OOXML DOCX embedding (preventing blank boxes in Word & LibreOffice).
 * Uses fast local `ffmpeg` -> ImageMagick `convert` -> Chromium canvas fallback.
 */
export async function convertWebpToPngBuffer(webpBytes: Uint8Array): Promise<Buffer> {
  const input = Buffer.isBuffer(webpBytes) ? webpBytes : Buffer.from(webpBytes);
  if (input.length < 12 || input.length > DOCX_MAX_IMAGE_BYTES || !isWebpBuffer(input)) {
    throw new Error("Invalid WebP image buffer");
  }

  let rawPng: Buffer | null = null;
  const attempts: Array<() => Promise<Buffer>> = [
    () =>
      runBinaryPipeConverter(
        "ffmpeg",
        ["-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"],
        input,
      ),
    () => runBinaryPipeConverter("convert", ["webp:-", "png:-"], input),
    () => convertWebpToPngViaChromium(input),
  ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    try {
      rawPng = await attempt();
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!rawPng) {
    throw new Error(
      `Failed to convert WebP to PNG: ${lastErr instanceof Error ? lastErr.message : "unknown error"}`,
    );
  }
  const sanitized = sanitizeEvidenceImage(rawPng, "image/png");
  return sanitized.bytes;
}

/**
 * Accepts a PNG, JPEG, or WebP Buffer or data URL, automatically converting WebP (or JPEG)
 * to a sanitized metadata-free PNG ready for DOCX ImageRun embedding.
 */
export async function normalizeDocxImageToPng(
  input: Buffer | string,
): Promise<{ bytes: Buffer; width: number; height: number; convertedFromWebp: boolean }> {
  let rawBytes: Buffer;
  let declaredMime: string | null = null;

  if (typeof input === "string") {
    const trimmed = input.trim();
    const dataMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(trimmed);
    if (dataMatch) {
      declaredMime = dataMatch[1]!.toLowerCase();
      rawBytes = Buffer.from(dataMatch[2]!, "base64");
    } else if (/^[A-Za-z0-9+/=]+$/.test(trimmed)) {
      rawBytes = Buffer.from(trimmed, "base64");
    } else {
      throw new Error("Unsupported DOCX image data URL");
    }
  } else {
    rawBytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  }

  if (rawBytes.length < 12 || rawBytes.length > DOCX_MAX_IMAGE_BYTES) {
    throw new Error("DOCX image exceeds allowed bounds");
  }

  if (isWebpBuffer(rawBytes) || declaredMime === "image/webp") {
    const pngBytes = await convertWebpToPngBuffer(rawBytes);
    const sanitized = sanitizeEvidenceImage(pngBytes, "image/png");
    return {
      bytes: sanitized.bytes,
      width: sanitized.width,
      height: sanitized.height,
      convertedFromWebp: true,
    };
  }

  if (rawBytes.subarray(0, 8).equals(DOCX_PNG_SIGNATURE)) {
    const sanitized = sanitizeEvidenceImage(rawBytes, "image/png");
    return {
      bytes: sanitized.bytes,
      width: sanitized.width,
      height: sanitized.height,
      convertedFromWebp: false,
    };
  }

  if (rawBytes.subarray(0, 3).equals(DOCX_JPEG_SIGNATURE)) {
    const sanitized = sanitizeEvidenceImage(rawBytes, "image/jpeg");
    return {
      bytes: sanitized.bytes,
      width: sanitized.width,
      height: sanitized.height,
      convertedFromWebp: false,
    };
  }

  throw new Error("Unsupported DOCX image format");
}

/**
 * Generates a PNG QR code preserving full UTF-8 byte encoding so Arabic names,
 * titles, and internationalized URLs never corrupt into Latin-1 mojibake.
 */
export async function generateUtf8QrPngBuffer(
  payload: string,
  width = 220,
): Promise<Buffer> {
  const hasNonAscii = /[^\x00-\x7f]/.test(payload);
  if (hasNonAscii) {
    const utf8Bytes = Buffer.from(payload, "utf8");
    return QRCode.toBuffer(
      [{ data: new Uint8ClampedArray(utf8Bytes), mode: "byte" }],
      { type: "png", width, margin: 1, errorCorrectionLevel: "M" },
    );
  }
  return QRCode.toBuffer(payload, {
    type: "png",
    width,
    margin: 1,
    errorCorrectionLevel: "M",
  });
}

// ===== Types =====
interface DocxField {
  label: string;
  value: string;
}

interface DocxEvidence {
  fileName?: string;
  fileUrl?: string;
  imageDataUrl?: string;
  displayAs?: "image" | "qr";
  type?: string;
  text?: string;
  link?: string;
}

interface DocxSubEvidence {
  title: string;
  fields: DocxField[];
  evidences: DocxEvidence[];
}

interface DocxCriterion {
  title: string;
  subEvidences: DocxSubEvidence[];
}

export interface DocxExportData {
  personalInfo: {
    name: string;
    school: string;
    department: string;
    year: string;
    semester: string;
    evaluator: string;
    evaluatorRole: string;
    date: string;
    reportTitle: string;
  };
  criteria: DocxCriterion[];
  themeColor?: string;
  themeId?: VisualThemeId | string;
  mode: "single" | "full";
  singleTitle?: string;
  /** Defaults to `true` (fixes R7.5 L732 BiDi regression). */
  useRichBidi?: boolean;
  /** Optional school logo image (PNG, JPEG, or WebP — auto-converted to PNG). */
  schoolLogoDataUrl?: string;
  /** Embed official local MoE emblem in header (defaults to true). */
  includeMinistryLogo?: boolean;
  /** Optional UTF-8 QR code block (supports Arabic text & verification URLs). */
  qrCode?: {
    data: string;
    label?: string;
  };
  /** Optional M-12 «سري» red confidential header & banner. */
  confidential?: boolean | ConfidentialDocumentMeta;
  /** Optional numeral mode (western 123 vs arabic_indic ١٢٣). */
  numeralMode?: NumeralMode;
  /** When true, throws TruthSlotConflictError (HTTP 409) on unresolved [[SLOT]] tokens. */
  enforceTruthSlots?: boolean;
}

const boundedText = z.string().max(10_000);
const confidentialMetaSchema = z.union([
  z.boolean(),
  z.object({
    domain: z.string().max(120).nullable().optional(),
    moduleCode: z.string().max(120).nullable().optional(),
    documentCode: z.string().max(120).nullable().optional(),
    confidentialDefault: z.boolean().optional(),
    isConfidential: z.boolean().optional(),
    privacyLevel: z.string().max(64).nullable().optional(),
  }),
]);
const docxExportSchema = z.object({
  personalInfo: z.object({
    name: boundedText, school: boundedText, department: boundedText, year: boundedText,
    semester: boundedText, evaluator: boundedText, evaluatorRole: boundedText,
    date: boundedText, reportTitle: boundedText,
  }).strict(),
  criteria: z.array(z.object({
    title: boundedText,
    subEvidences: z.array(z.object({
      title: boundedText,
      fields: z.array(z.object({ label: boundedText, value: boundedText }).strict()).max(200),
      evidences: z.array(z.object({
        fileName: z.string().max(512).optional(),
        fileUrl: z.string().max(2_048).optional(),
        imageDataUrl: z.string().max(8_500_000).optional(),
        displayAs: z.enum(["image", "qr"]).optional(),
        type: z.string().max(64).optional(),
        text: boundedText.optional(),
        link: z.string().max(2_048).optional(),
      }).strict()).max(200),
    }).strict()).max(100),
  }).strict()).max(100),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  themeId: z.string().max(64).optional(),
  mode: z.enum(["single", "full"]),
  singleTitle: boundedText.optional(),
  useRichBidi: z.boolean().optional(),
  schoolLogoDataUrl: z.string().max(8_500_000).optional(),
  includeMinistryLogo: z.boolean().optional(),
  qrCode: z.object({
    data: z.string().min(1).max(2_048),
    label: z.string().max(255).optional(),
  }).optional(),
  confidential: confidentialMetaSchema.optional(),
  numeralMode: z.enum(["arabic_indic", "western"]).optional(),
  enforceTruthSlots: z.boolean().optional(),
}).strict();

/** Validate untrusted structured export data before building a document. */
export function validateStructuredDocxData(input: unknown): DocxExportData {
  const parsed = docxExportSchema.safeParse(input);
  if (!parsed.success) throw new Error("Invalid structured DOCX data");
  return parsed.data;
}

// ===== Helper functions =====
function hexToRgb(hex: string): string {
  const h = hex.replace("#", "");
  return /^[0-9A-Fa-f]{6}$/.test(h) ? h.toUpperCase() : "006D5E";
}

function lightenHex(hex: string, mix = 0.85): string {
  const clean = hexToRgb(hex);
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  const lr = Math.round(r + (255 - r) * mix);
  const lg = Math.round(g + (255 - g) * mix);
  const lb = Math.round(b + (255 - b) * mix);
  return (
    lr.toString(16).padStart(2, "0") +
    lg.toString(16).padStart(2, "0") +
    lb.toString(16).padStart(2, "0")
  ).toUpperCase();
}

const EXISTING_HONORIFIC_PREFIX_RE =
  /^(?:أ\.|أ\/|ا\.|ا\/|د\.|د\/|م\.|م\/|أ\.د\.|الأستاذة|الأستاذ|الدكتورة|الدكتور|المهندسة|المهندس|الشيخ)(?:\s|$)/;

/**
 * Formats a DOCX signatory name cleanly without ever duplicating an existing
 * Saudi Arabic honorific prefix (e.g. `أ. سعد الدوسري` stays `أ. سعد الدوسري`,
 * never `أ/ أ. سعد الدوسري`).
 */
export function formatDocxSignerName(raw?: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "..........................";
  if (EXISTING_HONORIFIC_PREFIX_RE.test(trimmed)) {
    return trimmed;
  }
  return `أ/ ${trimmed}`;
}

function safeDocxHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

const CAIRO_FONT = { ascii: "Cairo", hAnsi: "Cairo", cs: "Cairo" } as const;
const NUMERIC_RANGE_RE = /^[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+$/;
const RICH_BIDI_SPLIT_RE =
  /([0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+|[A-Za-z0-9]+(?:[ \t]+[A-Za-z0-9._-]+|[.,:%/_-][A-Za-z0-9.,:%/_-]*|%)*)/g;

/**
 * Builds Arabic-first Cairo TextRuns with complex-script `w:cs="Cairo"` and `<w:rtl/>`.
 * When `useRichBidi` is true (default), isolates numeric ranges (`1448-1449`, `3/11`) and
 * Latin tokens in explicit LTR runs so Word/LibreOffice never invert ratios or codes.
 */
export function buildArabicDocxRuns(
  value: string,
  options: {
    bold?: boolean;
    size?: number;
    color?: string;
    useRichBidi?: boolean;
    numeralMode?: NumeralMode;
    breakBefore?: number;
  } = {},
): TextRun[] {
  const useRichBidi = options.useRichBidi ?? DEFAULT_DOCX_USE_RICH_BIDI;
  const numeralMode = normalizeNumeralMode(options.numeralMode);
  const formatted =
    numeralMode === "arabic_indic"
      ? formatNumeralString(value, "arabic_indic", { smartPreserve: true })
      : value;
  const size = options.size ?? 20;
  const color = options.color ?? "1A1A1A";

  if (!useRichBidi || !formatted) {
    return [
      new TextRun({
        text: formatted,
        font: CAIRO_FONT,
        size,
        sizeComplexScript: size,
        bold: options.bold,
        boldComplexScript: options.bold,
        color,
        rightToLeft: true,
        language: { value: "ar-SA", bidirectional: "ar-SA" },
        break: options.breakBefore,
      }),
    ];
  }

  const parts = formatted.split(RICH_BIDI_SPLIT_RE).filter(Boolean);
  if (parts.length === 0) {
    return [
      new TextRun({
        text: formatted,
        font: CAIRO_FONT,
        size,
        sizeComplexScript: size,
        bold: options.bold,
        boldComplexScript: options.bold,
        color,
        rightToLeft: true,
        language: { value: "ar-SA", bidirectional: "ar-SA" },
        break: options.breakBefore,
      }),
    ];
  }

  return parts.map((part, idx) => {
    const isRange = NUMERIC_RANGE_RE.test(part);
    const isLtrNumber = /^[0-9][0-9.,:%/–—_-]+$/.test(part);
    const isLtrToken = isRange || /^[A-Za-z0-9]/.test(part);
    const runText = isRange
      ? `\u202d${part}\u202c`
      : isLtrNumber
        ? `\u200e${part}\u200e`
        : part;
    return new TextRun({
      text: runText,
      font: CAIRO_FONT,
      size,
      sizeComplexScript: size,
      bold: options.bold,
      boldComplexScript: options.bold,
      color,
      rightToLeft: !isLtrToken,
      language: { value: "ar-SA", bidirectional: "ar-SA" },
      break: idx === 0 ? options.breakBefore : undefined,
    });
  });
}

function buildActiveDocxLink(url: string, label?: string, size = 18): ExternalHyperlink {
  const display = label?.trim() || url;
  return new ExternalHyperlink({
    link: url,
    children: [
      new TextRun({
        text: `\u200e${display}\u200e`,
        font: CAIRO_FONT,
        size,
        sizeComplexScript: size,
        color: "0563C1",
        underline: { type: UnderlineType.SINGLE, color: "0563C1" },
        rightToLeft: false,
      }),
    ],
  });
}

function createBorder(color: string, size = 6) {
  return {
    top: { style: BorderStyle.SINGLE, size, color },
    bottom: { style: BorderStyle.SINGLE, size, color },
    left: { style: BorderStyle.SINGLE, size, color },
    right: { style: BorderStyle.SINGLE, size, color },
  };
}

function noBorder() {
  return {
    top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  };
}

type PreparedMedia = {
  ministryLogo?: { bytes: Buffer; width: number; height: number; alt: string };
  schoolLogo?: { bytes: Buffer; width: number; height: number };
  qrPng?: Buffer;
  evidenceImages: Map<string, { bytes: Buffer; width: number; height: number }>;
  evidenceQrPngs: Map<string, Buffer>;
};

async function prepareStructuredMedia(data: DocxExportData): Promise<PreparedMedia> {
  const media: PreparedMedia = {
    evidenceImages: new Map(),
    evidenceQrPngs: new Map(),
  };

  if (data.includeMinistryLogo !== false) {
    const logos = reportInstitutionLogos({ ministryLogo: true, schoolLogo: "" });
    if (logos[0]) {
      media.ministryLogo = logos[0];
    }
  }

  if (data.schoolLogoDataUrl) {
    const normalized = await normalizeDocxImageToPng(data.schoolLogoDataUrl);
    media.schoolLogo = {
      bytes: normalized.bytes,
      width: normalized.width,
      height: normalized.height,
    };
  }

  if (data.qrCode?.data) {
    media.qrPng = await generateUtf8QrPngBuffer(data.qrCode.data, 200);
  }

  for (let cIdx = 0; cIdx < data.criteria.length; cIdx += 1) {
    const crit = data.criteria[cIdx]!;
    for (let sIdx = 0; sIdx < crit.subEvidences.length; sIdx += 1) {
      const sub = crit.subEvidences[sIdx]!;
      for (let eIdx = 0; eIdx < sub.evidences.length; eIdx += 1) {
        const ev = sub.evidences[eIdx]!;
        const key = `${cIdx}:${sIdx}:${eIdx}`;
        const rawImage =
          ev.imageDataUrl ||
          (ev.displayAs === "image" && ev.fileUrl?.startsWith("data:image/") ? ev.fileUrl : undefined);
        if (rawImage) {
          const converted = await normalizeDocxImageToPng(rawImage);
          media.evidenceImages.set(key, {
            bytes: converted.bytes,
            width: converted.width,
            height: converted.height,
          });
        }
        if (ev.displayAs === "qr") {
          const qrTarget = ev.link || ev.fileUrl || ev.text;
          if (qrTarget) {
            media.evidenceQrPngs.set(key, await generateUtf8QrPngBuffer(qrTarget, 180));
          }
        }
      }
    }
  }

  return media;
}

/** إنشاء ترويسة رسمية RTL أصيلة - المملكة + وزارة التعليم + شعار الوزارة/المدرسة + المعلومات */
function buildOfficialHeader(
  pi: DocxExportData["personalInfo"],
  color: string,
  media: PreparedMedia,
  opts: { useRichBidi: boolean; numeralMode: NumeralMode; confidential: boolean },
): (Paragraph | Table)[] {
  const elements: (Paragraph | Table)[] = [];
  const deptLines = (pi.department || "").split("\n").filter(l => l.trim());
  const runOpts = { useRichBidi: opts.useRichBidi, numeralMode: opts.numeralMode };

  if (opts.confidential) {
    elements.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        spacing: { after: 80 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "FEE2E2" },
        border: createBorder("B91C1C", 8),
        children: buildArabicDocxRuns("«سري» — وثيقة محمية الخصوصية للتداول الرسمي المقيّد فقط", {
          ...runOpts,
          bold: true,
          size: 20,
          color: "B91C1C",
        }),
      }),
    );
  }

  // شريط علوي ملون
  elements.push(
    new Paragraph({
      bidirectional: true,
      spacing: { after: 0 },
      shading: { type: ShadingType.SOLID, color },
      children: [new TextRun({ text: " ", font: CAIRO_FONT, size: 6, sizeComplexScript: 6 })],
    }),
  );

  // جدول الترويسة RTL (visuallyRightToLeft: true): عمود 1 = يمين، عمود 2 = وسط (الشعارات)، عمود 3 = يسار
  const rightCellChildren: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.START,
      bidirectional: true,
      spacing: { before: 80, after: 20 },
      children: buildArabicDocxRuns("المملكة العربية السعودية", {
        ...runOpts,
        size: 20,
        bold: true,
        color,
      }),
    }),
    new Paragraph({
      alignment: AlignmentType.START,
      bidirectional: true,
      spacing: { before: 20, after: 20 },
      children: buildArabicDocxRuns("وزارة التعليم", {
        ...runOpts,
        size: 20,
        bold: true,
        color,
      }),
    }),
    ...deptLines.map(
      line =>
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { before: 20, after: 20 },
          children: buildArabicDocxRuns(line.trim(), {
            ...runOpts,
            size: 18,
            bold: true,
            color,
          }),
        }),
    ),
  ];
  if (pi.school) {
    rightCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        spacing: { before: 20, after: 40 },
        children: buildArabicDocxRuns(pi.school, {
          ...runOpts,
          size: 18,
          bold: true,
          color,
        }),
      }),
    );
  }

  const centerLogoRuns: Array<ImageRun | TextRun> = [];
  if (media.ministryLogo) {
    const scale = Math.min(72 / media.ministryLogo.width, 46 / media.ministryLogo.height);
    centerLogoRuns.push(
      new ImageRun({
        type: "png",
        data: media.ministryLogo.bytes,
        transformation: {
          width: Math.max(1, Math.round(media.ministryLogo.width * scale)),
          height: Math.max(1, Math.round(media.ministryLogo.height * scale)),
        },
        altText: { name: "docx-ministry-logo", title: media.ministryLogo.alt },
      }),
    );
  }
  if (media.schoolLogo) {
    if (centerLogoRuns.length > 0) {
      centerLogoRuns.push(new TextRun({ text: "  ", font: CAIRO_FONT, size: 12 }));
    }
    const scale = Math.min(54 / media.schoolLogo.width, 46 / media.schoolLogo.height);
    centerLogoRuns.push(
      new ImageRun({
        type: "png",
        data: media.schoolLogo.bytes,
        transformation: {
          width: Math.max(1, Math.round(media.schoolLogo.width * scale)),
          height: Math.max(1, Math.round(media.schoolLogo.height * scale)),
        },
        altText: { name: "docx-school-logo", title: pi.school || "شعار المدرسة" },
      }),
    );
  }
  if (centerLogoRuns.length === 0) {
    centerLogoRuns.push(
      ...buildArabicDocxRuns("وزارة التعليم", { ...runOpts, size: 22, bold: true, color }),
    );
  }

  const headerRow = new TableRow({
    cantSplit: true,
    children: [
      new TableCell({
        width: { size: 40, type: WidthType.PERCENTAGE },
        borders: noBorder(),
        verticalAlign: VerticalAlign.CENTER,
        children: rightCellChildren,
      }),
      new TableCell({
        width: { size: 24, type: WidthType.PERCENTAGE },
        borders: noBorder(),
        verticalAlign: VerticalAlign.CENTER,
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            bidirectional: true,
            spacing: { before: 40, after: 40 },
            children: centerLogoRuns,
          }),
        ],
      }),
      new TableCell({
        width: { size: 36, type: WidthType.PERCENTAGE },
        borders: noBorder(),
        verticalAlign: VerticalAlign.CENTER,
        children: [
          ...(pi.semester
            ? [
                new Paragraph({
                  alignment: AlignmentType.END,
                  bidirectional: true,
                  spacing: { before: 40, after: 20 },
                  children: buildArabicDocxRuns(`الفصل الدراسي: ${pi.semester}`, {
                    ...runOpts,
                    size: 18,
                    color,
                  }),
                }),
              ]
            : []),
          ...(pi.year
            ? [
                new Paragraph({
                  alignment: AlignmentType.END,
                  bidirectional: true,
                  spacing: { before: 20, after: 20 },
                  children: buildArabicDocxRuns(`العام الدراسي: ${pi.year}`, {
                    ...runOpts,
                    size: 18,
                    color,
                  }),
                }),
              ]
            : []),
          ...(pi.date
            ? [
                new Paragraph({
                  alignment: AlignmentType.END,
                  bidirectional: true,
                  spacing: { before: 20, after: 40 },
                  children: buildArabicDocxRuns(`التاريخ: ${pi.date}`, {
                    ...runOpts,
                    size: 17,
                    color: "475569",
                  }),
                }),
              ]
            : []),
        ],
      }),
    ],
  });

  elements.push(
    new Table({
      visuallyRightToLeft: true,
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      rows: [headerRow],
    }),
  );

  // خط فاصل
  elements.push(
    new Paragraph({
      bidirectional: true,
      spacing: { before: 60, after: 120 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 8, color } },
      children: [],
    }),
  );

  return elements;
}

/** إنشاء فوتر رسمي بترقيم صفحات PAGE من NUMPAGES */
function buildFooter(color: string, opts: { useRichBidi: boolean; numeralMode: NumeralMode }): Footer {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        shading: { type: ShadingType.SOLID, color },
        children: [
          ...buildArabicDocxRuns("SERS - نظام السجلات التعليمية الذكي  ·  صفحة ", {
            ...opts,
            size: 16,
            bold: true,
            color: "FFFFFF",
          }),
          new TextRun({ children: [PageNumber.CURRENT], font: CAIRO_FONT, size: 16, bold: true, color: "FFFFFF" }),
          ...buildArabicDocxRuns(" من ", { ...opts, size: 16, bold: true, color: "FFFFFF" }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], font: CAIRO_FONT, size: 16, bold: true, color: "FFFFFF" }),
        ],
      }),
    ],
  });
}

/** إنشاء header مع شارة «سري» الاختيارية */
function buildHeaderElement(
  color: string,
  opts: { confidential: boolean; useRichBidi: boolean; numeralMode: NumeralMode },
): Header {
  if (opts.confidential) {
    return new Header({
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          bidirectional: true,
          spacing: { after: 20 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "B91C1C" } },
          children: buildArabicDocxRuns("«سري» · وثيقة رسمية مقيدة التداول", {
            useRichBidi: opts.useRichBidi,
            numeralMode: opts.numeralMode,
            size: 16,
            bold: true,
            color: "B91C1C",
          }),
        }),
      ],
    });
  }
  return new Header({
    children: [
      new Paragraph({
        bidirectional: true,
        spacing: { after: 0 },
        shading: { type: ShadingType.SOLID, color },
        children: [new TextRun({ text: " ", font: CAIRO_FONT, size: 4, sizeComplexScript: 4 })],
      }),
    ],
  });
}

function buildQrBlockElements(
  qrCode: { data: string; label?: string },
  qrPng: Buffer,
  color: string,
  opts: { useRichBidi: boolean; numeralMode: NumeralMode },
): (Paragraph | Table)[] {
  const validUrl = safeDocxHttpUrl(qrCode.data);
  const label = qrCode.label?.trim() || "رمز التحقق الرقمي (QR)";
  return [
    new Paragraph({ spacing: { before: 120 }, children: [] }),
    new Table({
      visuallyRightToLeft: true,
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: createBorder(color, 6),
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 78, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 80, bottom: 80, left: 120, right: 120 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.START,
                  bidirectional: true,
                  spacing: { after: 40 },
                  children: buildArabicDocxRuns(label, { ...opts, bold: true, size: 19, color }),
                }),
                new Paragraph({
                  alignment: AlignmentType.START,
                  bidirectional: true,
                  spacing: { after: 0 },
                  children: validUrl
                    ? [buildActiveDocxLink(validUrl, validUrl, 16)]
                    : buildArabicDocxRuns(qrCode.data, { ...opts, size: 16, color: "334155" }),
                }),
              ],
            }),
            new TableCell({
              width: { size: 22, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 60, bottom: 60, left: 60, right: 60 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 0 },
                  children: [
                    new ImageRun({
                      type: "png",
                      data: qrPng,
                      transformation: { width: 88, height: 88 },
                      altText: { name: "docx-utf8-qr", title: label },
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ];
}

function appendEvidenceElements(
  target: (Paragraph | Table)[],
  evidences: DocxEvidence[],
  cIdx: number,
  sIdx: number,
  media: PreparedMedia,
  opts: { useRichBidi: boolean; numeralMode: NumeralMode; fontSize: number },
): void {
  for (let eIdx = 0; eIdx < evidences.length; eIdx += 1) {
    const ev = evidences[eIdx]!;
    const key = `${cIdx}:${sIdx}:${eIdx}`;
    const embeddedImage = media.evidenceImages.get(key);
    const embeddedQr = media.evidenceQrPngs.get(key);

    if (embeddedImage) {
      const scale = Math.min(1, 380 / embeddedImage.width, 260 / embeddedImage.height);
      if (ev.fileName) {
        target.push(
          new Paragraph({
            alignment: AlignmentType.START,
            bidirectional: true,
            keepNext: true,
            spacing: { before: 60, after: 30 },
            children: buildArabicDocxRuns(`شاهد مصوّر: ${ev.fileName}`, {
              useRichBidi: opts.useRichBidi,
              numeralMode: opts.numeralMode,
              bold: true,
              size: opts.fontSize,
              color: "1E293B",
            }),
          }),
        );
      }
      target.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 40, after: 80 },
          children: [
            new ImageRun({
              type: "png",
              data: embeddedImage.bytes,
              transformation: {
                width: Math.max(32, Math.round(embeddedImage.width * scale)),
                height: Math.max(32, Math.round(embeddedImage.height * scale)),
              },
              altText: {
                name: `evidence-img-${cIdx}-${sIdx}-${eIdx}`,
                title: ev.fileName || "شاهد مصوّر",
              },
            }),
          ],
        }),
      );
      continue;
    }

    if (embeddedQr) {
      const qrLabel = ev.fileName || ev.text || "رمز التحقق للشاهد";
      const validLink = safeDocxHttpUrl(ev.link || ev.fileUrl);
      target.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          bidirectional: true,
          keepNext: true,
          spacing: { before: 60, after: 30 },
          children: buildArabicDocxRuns(qrLabel, {
            useRichBidi: opts.useRichBidi,
            numeralMode: opts.numeralMode,
            bold: true,
            size: opts.fontSize,
            color: "1E293B",
          }),
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 20, after: 40 },
          children: [
            new ImageRun({
              type: "png",
              data: embeddedQr,
              transformation: { width: 92, height: 92 },
              altText: { name: `evidence-qr-${cIdx}-${sIdx}-${eIdx}`, title: qrLabel },
            }),
          ],
        }),
      );
      if (validLink) {
        target.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 60 },
            children: [buildActiveDocxLink(validLink, validLink, 16)],
          }),
        );
      }
      continue;
    }

    if (ev.type === "text" && ev.text) {
      target.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { before: 50, after: 50 },
          bullet: { level: 0 },
          children: buildArabicDocxRuns(ev.text, {
            useRichBidi: opts.useRichBidi,
            numeralMode: opts.numeralMode,
            size: opts.fontSize,
            color: "333333",
          }),
        }),
      );
    } else if (ev.type === "link" && ev.link) {
      const validLink = safeDocxHttpUrl(ev.link);
      target.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { before: 50, after: 50 },
          bullet: { level: 0 },
          children: [
            ...buildArabicDocxRuns("رابط الشاهد: ", {
              useRichBidi: opts.useRichBidi,
              numeralMode: opts.numeralMode,
              size: opts.fontSize,
              bold: true,
              color: "0F172A",
            }),
            validLink
              ? buildActiveDocxLink(validLink, validLink, opts.fontSize)
              : new TextRun({
                  text: ev.link,
                  font: CAIRO_FONT,
                  size: opts.fontSize,
                  sizeComplexScript: opts.fontSize,
                  color: "0563C1",
                }),
          ],
        }),
      );
    } else if (ev.fileName) {
      const validFileUrl = safeDocxHttpUrl(ev.fileUrl);
      target.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { before: 50, after: 50 },
          bullet: { level: 0 },
          children: buildArabicDocxRuns(`ملف مرفق: ${ev.fileName}`, {
            useRichBidi: opts.useRichBidi,
            numeralMode: opts.numeralMode,
            size: opts.fontSize,
            color: "333333",
          }),
        }),
      );
      if (ev.fileUrl) {
        target.push(
          new Paragraph({
            alignment: AlignmentType.START,
            bidirectional: true,
            spacing: { before: 20, after: 50 },
            indent: { right: convertInchesToTwip(0.35) },
            children: [
              validFileUrl
                ? buildActiveDocxLink(validFileUrl, validFileUrl, 18)
                : new TextRun({
                    text: ev.fileUrl,
                    font: CAIRO_FONT,
                    size: 18,
                    sizeComplexScript: 18,
                    color: "0563C1",
                  }),
            ],
          }),
        );
      }
    }
  }
}

async function embedCairoFontsInDocxArchive(packed: Buffer): Promise<Buffer> {
  const cairoFonts = reportFontAssets("Cairo");
  if (!cairoFonts) return packed;
  const zip = await JSZip.loadAsync(packed);
  const part = "word/fontTable.xml";
  const relsPart = "word/_rels/fontTable.xml.rels";
  const fontTable = await zip.file(part)?.async("string");
  const rels = await zip.file(relsPart)?.async("string");
  if (fontTable && rels && fontTable.endsWith("/>") && rels.endsWith("/>") && !fontTable.includes("<w:font ")) {
    const entries = Object.entries(cairoFonts).map(([weight, source], index) => {
      const id = `rId${index + 1}`;
      const target = `fonts/report-${weight}.odttf`;
      const guid = createHash("sha256").update(source).digest().subarray(0, 16);
      guid[6] = (guid[6]! & 0x0f) | 0x40;
      guid[8] = (guid[8]! & 0x3f) | 0x80;
      const hex = guid.toString("hex").toUpperCase();
      const key = `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}}`;
      const bytes = Buffer.from(source);
      const mask = Buffer.from(hex, "hex").reverse();
      for (let i = 0; i < 32; i++) bytes[i] = bytes[i]! ^ mask[i % 16]!;
      zip.file(`word/${target}`, bytes);
      return {
        reference: `<w:embed${weight === "regular" ? "Regular" : "Bold"} r:id="${id}" w:fontKey="${key}"/>`,
        relationship: `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="${target}"/>`,
      };
    });
    zip.file(part, `${fontTable.slice(0, -2)}><w:font w:name="Cairo">${entries.map(e => e.reference).join("")}</w:font></w:fonts>`);
    zip.file(relsPart, `${rels.slice(0, -2)}>${entries.map(e => e.relationship).join("")}</Relationships>`);
    const settings = await zip.file("word/settings.xml")?.async("string");
    if (settings && !settings.includes("<w:embedTrueTypeFonts")) {
      zip.file("word/settings.xml", settings.replace("<w:evenAndOddHeaders", "<w:embedTrueTypeFonts/><w:evenAndOddHeaders"));
    }
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

// ===== تصدير شاهد مفرد =====
function buildSingleEvidenceDoc(
  data: DocxExportData,
  media: PreparedMedia,
  opts: { color: string; useRichBidi: boolean; numeralMode: NumeralMode; confidential: boolean },
): Document {
  const { color, useRichBidi, numeralMode, confidential } = opts;
  const runOpts = { useRichBidi, numeralMode };
  const pi = data.personalInfo;
  const criterion = data.criteria[0];
  const sub = criterion?.subEvidences[0];

  const children: (Paragraph | Table)[] = [];

  // ===== الترويسة الرسمية =====
  children.push(...buildOfficialHeader(pi, color, media, opts));

  // عنوان البند - شريط ملون
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: true,
      spacing: { before: 160, after: 160 },
      shading: { type: ShadingType.SOLID, color },
      children: buildArabicDocxRuns(data.singleTitle || criterion?.title || "شاهد الأداء", {
        ...runOpts,
        size: 26,
        bold: true,
        color: "FFFFFF",
      }),
    }),
  );

  // ===== جدول الحقول (RTL أصيل) =====
  if (sub && sub.fields.length > 0) {
    const tableRows: TableRow[] = sub.fields.map(
      field =>
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 28, type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.SOLID, color },
              verticalAlign: VerticalAlign.CENTER,
              borders: createBorder(color),
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 60, after: 60 },
                  children: buildArabicDocxRuns(field.label, {
                    ...runOpts,
                    size: 20,
                    bold: true,
                    color: "FFFFFF",
                  }),
                }),
              ],
            }),
            new TableCell({
              width: { size: 72, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              borders: createBorder(color),
              children: [
                new Paragraph({
                  alignment: AlignmentType.START,
                  bidirectional: true,
                  spacing: { before: 60, after: 60 },
                  indent: { right: 120 },
                  children: buildArabicDocxRuns(field.value || ".....................", {
                    ...runOpts,
                    size: 20,
                    color: field.value ? "1A1A1A" : "999999",
                  }),
                }),
              ],
            }),
          ],
        }),
    );

    children.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: tableRows,
      }),
    );
  }

  // ===== الشواهد المرفقة =====
  if (sub && sub.evidences.length > 0) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        keepNext: true,
        spacing: { before: 240, after: 100 },
        children: buildArabicDocxRuns("الشواهد المرفقة:", {
          ...runOpts,
          size: 22,
          bold: true,
          color,
        }),
      }),
    );
    appendEvidenceElements(children, sub.evidences, 0, 0, media, {
      useRichBidi,
      numeralMode,
      fontSize: 20,
    });
  }

  if (data.qrCode && media.qrPng) {
    children.push(...buildQrBlockElements(data.qrCode, media.qrPng, color, runOpts));
  }

  // ===== التوقيعات (RTL أصيل) =====
  children.push(new Paragraph({ spacing: { before: 400 }, children: [] }));
  children.push(
    new Table({
      visuallyRightToLeft: true,
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: noBorder(),
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  children: buildArabicDocxRuns("التنفيذ:", { ...runOpts, size: 22, bold: true, color }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 80 },
                  children: buildArabicDocxRuns(formatDocxSignerName(pi.name), {
                    ...runOpts,
                    size: 20,
                    color: pi.name ? "333333" : "999999",
                  }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 120 },
                  children: buildArabicDocxRuns("التوقيع: ..........................", {
                    ...runOpts,
                    size: 20,
                    color: "64748B",
                  }),
                }),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: noBorder(),
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  children: buildArabicDocxRuns(`${pi.evaluatorRole || "مدير المدرسة"}:`, {
                    ...runOpts,
                    size: 22,
                    bold: true,
                    color,
                  }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 80 },
                  children: buildArabicDocxRuns(formatDocxSignerName(pi.evaluator), {
                    ...runOpts,
                    size: 20,
                    color: pi.evaluator ? "333333" : "999999",
                  }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 120 },
                  children: buildArabicDocxRuns("التوقيع: ..........................", {
                    ...runOpts,
                    size: 20,
                    color: "64748B",
                  }),
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  );

  return new Document({
    creator: "SERS",
    title: data.singleTitle || pi.reportTitle || "شاهد الأداء",
    styles: {
      default: {
        document: {
          run: {
            font: CAIRO_FONT,
            size: 22,
            sizeComplexScript: 22,
            language: { value: "ar-SA", bidirectional: "ar-SA" },
          },
          paragraph: { alignment: AlignmentType.START },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: PageOrientation.PORTRAIT },
            margin: { top: 450, right: 720, bottom: 600, left: 720 },
          },
        },
        headers: { default: buildHeaderElement(color, { confidential, useRichBidi, numeralMode }) },
        footers: { default: buildFooter(color, runOpts) },
        children,
      },
    ],
  });
}

// ===== تصدير تقرير كامل =====
function buildFullReportDoc(
  data: DocxExportData,
  media: PreparedMedia,
  opts: { color: string; useRichBidi: boolean; numeralMode: NumeralMode; confidential: boolean },
): Document {
  const { color, useRichBidi, numeralMode, confidential } = opts;
  const runOpts = { useRichBidi, numeralMode };
  const pi = data.personalInfo;
  const lightColor = lightenHex(color, 0.9);

  // ===== القسم الأول: صفحة الغلاف =====
  const coverChildren: (Paragraph | Table)[] = [];
  if (confidential) {
    coverChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        spacing: { after: 160 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "FEE2E2" },
        border: createBorder("B91C1C", 8),
        children: buildArabicDocxRuns("«سري» — وثيقة محمية الخصوصية للتداول الرسمي المقيّد فقط", {
          ...runOpts,
          bold: true,
          size: 22,
          color: "B91C1C",
        }),
      }),
    );
  }

  coverChildren.push(new Paragraph({ spacing: { before: 400 }, children: [] }));

  if (media.ministryLogo || media.schoolLogo) {
    const logoChildren: Array<ImageRun | TextRun> = [];
    if (media.ministryLogo) {
      const s = Math.min(115 / media.ministryLogo.width, 76 / media.ministryLogo.height);
      logoChildren.push(
        new ImageRun({
          type: "png",
          data: media.ministryLogo.bytes,
          transformation: {
            width: Math.max(1, Math.round(media.ministryLogo.width * s)),
            height: Math.max(1, Math.round(media.ministryLogo.height * s)),
          },
          altText: { name: "cover-ministry-logo", title: media.ministryLogo.alt },
        }),
      );
    }
    if (media.schoolLogo) {
      if (logoChildren.length > 0) logoChildren.push(new TextRun({ text: "      ", font: CAIRO_FONT }));
      const s = Math.min(90 / media.schoolLogo.width, 76 / media.schoolLogo.height);
      logoChildren.push(
        new ImageRun({
          type: "png",
          data: media.schoolLogo.bytes,
          transformation: {
            width: Math.max(1, Math.round(media.schoolLogo.width * s)),
            height: Math.max(1, Math.round(media.schoolLogo.height * s)),
          },
          altText: { name: "cover-school-logo", title: pi.school || "شعار المدرسة" },
        }),
      );
    }
    coverChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: logoChildren,
      }),
    );
  }

  const deptLines = (pi.department || "").split("\n").filter(l => l.trim());
  if (deptLines.length > 0) {
    coverChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        spacing: { after: 200 },
        children: deptLines.flatMap((line, i) =>
          buildArabicDocxRuns(line.trim(), {
            ...runOpts,
            size: 24,
            bold: true,
            color,
            breakBefore: i > 0 ? 1 : undefined,
          }),
        ),
      }),
    );
  }

  coverChildren.push(
    new Paragraph({
      bidirectional: true,
      spacing: { before: 100, after: 100 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 12, color } },
      children: [],
    }),
  );

  coverChildren.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: true,
      spacing: { before: 320, after: 200 },
      shading: { type: ShadingType.SOLID, color },
      children: buildArabicDocxRuns(pi.reportTitle || "شواهد الأداء الوظيفي", {
        ...runOpts,
        size: 38,
        bold: true,
        color: "FFFFFF",
      }),
    }),
  );

  const infoFields = [
    { label: "اسم المعلم/ة", value: pi.name },
    { label: "المدرسة", value: pi.school },
    { label: "العام الدراسي", value: pi.year },
    { label: "الفصل الدراسي", value: pi.semester },
  ].filter(f => f.value);

  if (infoFields.length > 0) {
    coverChildren.push(new Paragraph({ spacing: { before: 240 }, children: [] }));
    const infoRows = infoFields.map(
      f =>
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 30, type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.SOLID, color: lightColor },
              borders: createBorder(color, 4),
              verticalAlign: VerticalAlign.CENTER,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 60, after: 60 },
                  children: buildArabicDocxRuns(f.label, { ...runOpts, size: 22, bold: true, color }),
                }),
              ],
            }),
            new TableCell({
              width: { size: 70, type: WidthType.PERCENTAGE },
              borders: createBorder(color, 4),
              verticalAlign: VerticalAlign.CENTER,
              children: [
                new Paragraph({
                  alignment: AlignmentType.START,
                  bidirectional: true,
                  spacing: { before: 60, after: 60 },
                  indent: { right: 120 },
                  children: buildArabicDocxRuns(f.value, { ...runOpts, size: 22, color: "1A1A1A" }),
                }),
              ],
            }),
          ],
        }),
    );

    coverChildren.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: infoRows,
      }),
    );
  }

  // ===== أقسام البنود =====
  const contentSections = data.criteria.map((criterion, cIdx) => {
    const sectionChildren: (Paragraph | Table)[] = [];
    sectionChildren.push(...buildOfficialHeader(pi, color, media, opts));
    sectionChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        spacing: { before: 160, after: 240 },
        shading: { type: ShadingType.SOLID, color },
        children: buildArabicDocxRuns(criterion.title, {
          ...runOpts,
          size: 26,
          bold: true,
          color: "FFFFFF",
        }),
      }),
    );

    criterion.subEvidences.forEach((sub, sIdx) => {
      sectionChildren.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          keepNext: true,
          spacing: { before: 240, after: 120 },
          shading: { type: ShadingType.SOLID, color: lightColor },
          border: { right: { style: BorderStyle.SINGLE, size: 18, color } },
          children: buildArabicDocxRuns(`  ${sub.title}`, {
            ...runOpts,
            size: 22,
            bold: true,
            color,
          }),
        }),
      );

      if (sub.fields.length > 0) {
        const fieldRows = sub.fields.map(
          field =>
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: 28, type: WidthType.PERCENTAGE },
                  shading: { type: ShadingType.SOLID, color },
                  verticalAlign: VerticalAlign.CENTER,
                  borders: createBorder(color),
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      bidirectional: true,
                      spacing: { before: 50, after: 50 },
                      children: buildArabicDocxRuns(field.label, {
                        ...runOpts,
                        size: 20,
                        bold: true,
                        color: "FFFFFF",
                      }),
                    }),
                  ],
                }),
                new TableCell({
                  width: { size: 72, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  borders: createBorder(color),
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.START,
                      bidirectional: true,
                      spacing: { before: 50, after: 50 },
                      indent: { right: 120 },
                      children: buildArabicDocxRuns(field.value || ".....................", {
                        ...runOpts,
                        size: 20,
                        color: field.value ? "1A1A1A" : "999999",
                      }),
                    }),
                  ],
                }),
              ],
            }),
        );

        sectionChildren.push(
          new Table({
            visuallyRightToLeft: true,
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            rows: fieldRows,
          }),
        );
      }

      if (sub.evidences.length > 0) {
        sectionChildren.push(
          new Paragraph({
            alignment: AlignmentType.START,
            bidirectional: true,
            keepNext: true,
            spacing: { before: 180, after: 80 },
            children: buildArabicDocxRuns("الشواهد المرفقة:", {
              ...runOpts,
              size: 20,
              bold: true,
              color,
            }),
          }),
        );
        appendEvidenceElements(sectionChildren, sub.evidences, cIdx, sIdx, media, {
          useRichBidi,
          numeralMode,
          fontSize: 18,
        });
      }
    });

    return {
      properties: {
        page: {
          size: { width: 11906, height: 16838, orientation: PageOrientation.PORTRAIT },
          margin: { top: 450, right: 720, bottom: 600, left: 720 },
        },
      },
      headers: { default: buildHeaderElement(color, { confidential, useRichBidi, numeralMode }) },
      footers: { default: buildFooter(color, runOpts) },
      children: sectionChildren,
    };
  });

  // ===== القسم الأخير: التوقيعات وQR =====
  const signChildren: (Paragraph | Table)[] = [];
  signChildren.push(...buildOfficialHeader(pi, color, media, opts));
  signChildren.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: true,
      spacing: { before: 200, after: 260 },
      shading: { type: ShadingType.SOLID, color },
      children: buildArabicDocxRuns("التوقيعات والاعتماد", {
        ...runOpts,
        size: 26,
        bold: true,
        color: "FFFFFF",
      }),
    }),
  );

  if (data.qrCode && media.qrPng) {
    signChildren.push(...buildQrBlockElements(data.qrCode, media.qrPng, color, runOpts));
  }

  signChildren.push(new Paragraph({ spacing: { before: 240 }, children: [] }));
  signChildren.push(
    new Table({
      visuallyRightToLeft: true,
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: createBorder(color, 4),
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 120 },
                  children: buildArabicDocxRuns("التنفيذ:", { ...runOpts, size: 22, bold: true, color }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 100 },
                  children: buildArabicDocxRuns(formatDocxSignerName(pi.name), {
                    ...runOpts,
                    size: 20,
                    color: pi.name ? "333333" : "999999",
                  }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 160, after: 120 },
                  children: buildArabicDocxRuns("التوقيع: ..........................", {
                    ...runOpts,
                    size: 20,
                    color: "64748B",
                  }),
                }),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: createBorder(color, 4),
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 120 },
                  children: buildArabicDocxRuns(`${pi.evaluatorRole || "مدير المدرسة"}:`, {
                    ...runOpts,
                    size: 22,
                    bold: true,
                    color,
                  }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 100 },
                  children: buildArabicDocxRuns(formatDocxSignerName(pi.evaluator), {
                    ...runOpts,
                    size: 20,
                    color: pi.evaluator ? "333333" : "999999",
                  }),
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { before: 160, after: 120 },
                  children: buildArabicDocxRuns("التوقيع: ..........................", {
                    ...runOpts,
                    size: 20,
                    color: "64748B",
                  }),
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  );

  return new Document({
    creator: "SERS",
    title: pi.reportTitle || "شواهد الأداء الوظيفي",
    styles: {
      default: {
        document: {
          run: {
            font: CAIRO_FONT,
            size: 22,
            sizeComplexScript: 22,
            language: { value: "ar-SA", bidirectional: "ar-SA" },
          },
          paragraph: { alignment: AlignmentType.START },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: PageOrientation.PORTRAIT },
            margin: { top: 720, right: 720, bottom: 600, left: 720 },
          },
        },
        headers: { default: buildHeaderElement(color, { confidential, useRichBidi, numeralMode }) },
        footers: { default: buildFooter(color, runOpts) },
        children: coverChildren,
      },
      ...contentSections,
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: PageOrientation.PORTRAIT },
            margin: { top: 450, right: 720, bottom: 600, left: 720 },
          },
        },
        headers: { default: buildHeaderElement(color, { confidential, useRichBidi, numeralMode }) },
        footers: { default: buildFooter(color, runOpts) },
        children: signChildren,
      },
    ],
  });
}

// ===== Main export function =====
export async function renderStructuredDocx(data: DocxExportData): Promise<Buffer> {
  const validated = validateStructuredDocxData(data);
  if (validated.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(validated);
  }
  const useRichBidi = validated.useRichBidi ?? DEFAULT_DOCX_USE_RICH_BIDI;
  const numeralMode = normalizeNumeralMode(validated.numeralMode);
  const resolvedTheme = validated.themeId ? getVisualThemeById(validated.themeId) : null;
  const color = hexToRgb(
    resolvedTheme?.palette.primary || validated.themeColor || "#006D5E",
  );
  const watermarkPolicy = validated.confidential
    ? resolveConfidentialWatermarkPolicy(
        validated.confidential === true ? { isConfidential: true } : validated.confidential,
      )
    : null;
  const confidential = Boolean(watermarkPolicy?.required);
  const media = await prepareStructuredMedia(validated);
  const buildOpts = { color, useRichBidi, numeralMode, confidential };

  const doc =
    validated.mode === "single"
      ? buildSingleEvidenceDoc(validated, media, buildOpts)
      : buildFullReportDoc(validated, media, buildOpts);

  const packed = Buffer.from(await Packer.toBuffer(doc));
  return embedCairoFontsInDocxArchive(packed);
}

// ===== Legacy: keep old function for backward compatibility (zero external Google Fonts!) =====
export async function renderHtmlToDocx(htmlContent: string): Promise<Buffer> {
  const puppeteer = await import("puppeteer");

  const browserInstance = await puppeteer.default.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    protocolTimeout: 120000,
  });

  const page = await browserInstance.newPage();
  try {
    await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
    const cairoAssets = reportFontAssets("Cairo");
    const localFontsCss = cairoAssets
      ? `@font-face { font-family: 'Cairo'; src: url(data:font/ttf;base64,${cairoAssets.regular.toString("base64")}) format('truetype'); font-weight: 400; }\n@font-face { font-family: 'Cairo'; src: url(data:font/ttf;base64,${cairoAssets.bold.toString("base64")}) format('truetype'); font-weight: 700; }`
      : "";

    const fullHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <style>
    ${localFontsCss}
    @page { size: A4; margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { font-family: 'Cairo', 'Tajawal', 'Arial', sans-serif; direction: rtl; background: white; }
    body { width: 210mm; min-height: 275mm; }
    .pdf-page { width: 210mm; min-height: 275mm; page-break-after: always; display: flex; flex-direction: column; }
    button, [data-no-print] { display: none !important; }
    img { max-width: 100%; }
    table { border-collapse: collapse; width: 100%; }
  </style>
</head>
<body>${htmlContent}</body>
</html>`;

    await page.setContent(fullHtml, { waitUntil: "load", timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);

    const screenshot = await page.screenshot({ type: "png", fullPage: true, omitBackground: false });
    const screenshotBuffer = Buffer.from(screenshot);

    const { Document: Doc, Packer: Pack, Paragraph: Para, ImageRun: ImgRun, AlignmentType: Align, PageOrientation: Orient } = await import("docx");

    const doc = new Doc({
      sections: [{
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: Orient.PORTRAIT },
            margin: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
        children: [
          new Para({
            alignment: Align.CENTER,
            spacing: { before: 0, after: 0 },
            children: [new ImgRun({ data: screenshotBuffer, transformation: { width: 595, height: 842 }, type: "png" })],
          }),
        ],
      }],
    });

    const buffer = await Pack.toBuffer(doc);
    return Buffer.from(buffer);
  } finally {
    await page.close();
    await browserInstance.close();
  }
}

// ===== Convert base64 image (PNG or auto-converted WebP) to Word =====
export async function renderImageToDocx(
  imageBase64: string,
  canvasWidth?: number,
  canvasHeight?: number,
): Promise<Buffer> {
  let imageBuffer: Buffer;
  if (isWebpDataUrl(imageBase64)) {
    const match = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/i.exec(imageBase64.trim());
    if (!match) throw new Error("Invalid DOCX WebP image payload");
    const pngBytes = await convertWebpToPngBuffer(Buffer.from(match[1]!, "base64"));
    imageBuffer = validateDocxImageInput(pngBytes.toString("base64"), canvasWidth, canvasHeight);
  } else {
    imageBuffer = validateDocxImageInput(imageBase64, canvasWidth, canvasHeight);
  }

  const a4WidthPt = 595;
  const a4HeightPt = 842;

  let imgWidth = a4WidthPt;
  let imgHeight = a4HeightPt;

  if (canvasWidth && canvasHeight) {
    const aspectRatio = canvasHeight / canvasWidth;
    imgHeight = Math.round(imgWidth * aspectRatio);

    if (imgHeight > a4HeightPt * 1.5) {
      imgWidth = a4WidthPt;
      imgHeight = Math.round(imgWidth * aspectRatio);
    }
  }

  const doc = new Document({
    sections: [{
      properties: {
        page: {
          size: {
            width: 11906,
            height: 16838,
            orientation: PageOrientation.PORTRAIT,
          },
          margin: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0 },
          children: [
            new ImageRun({
              data: imageBuffer,
              transformation: { width: imgWidth, height: imgHeight },
              type: "png",
            }),
          ],
        }),
      ],
    }],
  });

  const buffer = await Packer.toBuffer(doc);
  return Buffer.from(buffer);
}

const docxPngCrcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function docxPngCrc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index++) {
    const byte = bytes[index];
    crc = docxPngCrcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Check the complete PNG container before invoking pngjs. This preflight is
 * important because a valid signature/IHDR does not prove that chunks fit in
 * the input or that their CRCs and compressed raster are safe to decode.
 */
function validateBoundedDocxPng(imageBuffer: Buffer): { width: number; height: number } {
  if (imageBuffer.length < 33 || imageBuffer.length > DOCX_MAX_IMAGE_BYTES || !imageBuffer.subarray(0, 8).equals(DOCX_PNG_SIGNATURE)) {
    throw new Error("Invalid DOCX PNG image");
  }

  let offset = 8;
  let chunkCount = 0;
  let width = 0;
  let height = 0;
  let sawHeader = false;
  let sawImageData = false;
  let sawEnd = false;
  while (offset < imageBuffer.length) {
    if (++chunkCount > 128 || offset + 12 > imageBuffer.length) throw new Error("Invalid DOCX PNG chunks");
    const length = imageBuffer.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > imageBuffer.length) throw new Error("Invalid DOCX PNG chunk length");
    const type = imageBuffer.toString("ascii", offset + 4, offset + 8);
    const body = imageBuffer.subarray(offset + 8, end - 4);
    if (docxPngCrc32(imageBuffer.subarray(offset + 4, end - 4)) !== imageBuffer.readUInt32BE(end - 4)) {
      throw new Error("Invalid DOCX PNG checksum");
    }
    if (sawEnd) throw new Error("Invalid DOCX PNG trailing data");

    if (type === "IHDR") {
      if (sawHeader || chunkCount !== 1 || length !== 13) throw new Error("Invalid DOCX PNG header");
      sawHeader = true;
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const bitDepth = body[8];
      const colorType = body[9];
      if (!width || !height || width > DOCX_MAX_IMAGE_DIMENSION || height > DOCX_MAX_IMAGE_DIMENSION
        || width * height > DOCX_MAX_IMAGE_PIXELS || bitDepth !== 8 || ![0, 2, 3, 4, 6].includes(colorType)
        || body[10] !== 0 || body[11] !== 0 || body[12] !== 0) {
        throw new Error("Unsupported DOCX PNG dimensions or encoding");
      }
    } else {
      if (!sawHeader) throw new Error("Missing DOCX PNG header");
      if (type === "IDAT") sawImageData = true;
      else if (type === "IEND") {
        if (length !== 0 || !sawImageData || end !== imageBuffer.length) throw new Error("Invalid DOCX PNG end");
        sawEnd = true;
      } else if (/^[A-Z]/.test(type) && !["PLTE", "tRNS"].includes(type)) {
        throw new Error("Unsupported DOCX PNG format");
      }
    }
    offset = end;
  }
  if (!sawHeader || !sawImageData || !sawEnd) throw new Error("Incomplete DOCX PNG");
  return { width, height };
}

function validateDocxCanvasDimension(value: unknown): asserts value is number | undefined {
  if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || !Number.isSafeInteger(value)
    || value < 1 || value > DOCX_MAX_IMAGE_DIMENSION)) throw new Error("Invalid DOCX canvas dimensions");
}

/**
 * Legacy image export only emits PNG ImageRun data. Accept strict canonical
 * base64 with an exact PNG MIME, fully validate the PNG, and pass only the
 * bounded metadata-free PNG returned by the existing evidence sanitizer to
 * ImageRun. No header-only or truncated image is accepted.
 */
export function validateDocxImageInput(imageBase64: unknown, canvasWidth?: unknown, canvasHeight?: unknown): Buffer {
  if (typeof imageBase64 !== "string" || imageBase64.length > 1_400_000) throw new Error("Invalid DOCX image payload");
  const raw = imageBase64.match(/^data:(image\/png);base64,([A-Za-z0-9+/]+={0,2})$/);
  const base64Data = raw ? raw[2] : imageBase64;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64Data)
    || base64Data.length % 4 !== 0) throw new Error("Invalid DOCX image encoding");
  const imageBuffer = Buffer.from(base64Data, "base64");
  if (imageBuffer.toString("base64") !== base64Data) throw new Error("Invalid DOCX image encoding");
  const dimensions = validateBoundedDocxPng(imageBuffer);
  validateDocxCanvasDimension(canvasWidth);
  validateDocxCanvasDimension(canvasHeight);
  if (canvasWidth !== undefined && canvasHeight !== undefined && canvasWidth * canvasHeight > DOCX_MAX_IMAGE_PIXELS) {
    throw new Error("DOCX canvas dimensions exceed the pixel limit");
  }

  const sanitized = sanitizeEvidenceImage(imageBuffer, "image/png");
  if (sanitized.width !== dimensions.width || sanitized.height !== dimensions.height || sanitized.bytes.length > DOCX_MAX_IMAGE_BYTES) {
    throw new Error("Invalid DOCX sanitized PNG");
  }
  return sanitized.bytes;
}

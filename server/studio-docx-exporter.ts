import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  type IBorderOptions,
  type ParagraphChild,
} from "docx";
import { z } from "zod";

const HEX6_RE = /^[0-9A-Fa-f]{6}$/;

const studioDocxPhotoSchema = z.object({
  slotIndex: z.number().int().min(1).max(12),
  caption: z.string().max(400),
  alt: z.string().max(400).optional(),
  roleLabel: z.string().max(120).optional(),
  dataUrl: z.string().max(3_500_000),
  displayMode: z.enum(["contain", "manual-crop"]).optional(),
});

const studioDocxOfficialHeaderSchema = z.object({
  educationDepartment: z.string().trim().max(200).optional(),
  schoolName: z.string().trim().max(200).optional(),
  hijriDate: z.string().trim().max(120).optional(),
  academicTerm: z.string().trim().max(120).optional(),
  formCode: z.string().trim().max(64).optional(),
  showMinistryLogo: z.boolean().optional(),
});

const studioDocxMetaPairSchema = z.object({
  label: z.string().trim().min(1).max(200),
  value: z.string().max(1000),
});

const studioDocxSignerSchema = z.object({
  order: z.number().int().min(1).max(12).optional(),
  roleTitle: z.string().trim().min(1).max(200),
  name: z.string().max(200),
});

const studioDocxLinkSchema = z.object({
  label: z.string().trim().min(1).max(200),
  url: z.string().trim().min(1).max(2000),
  description: z.string().trim().max(400).optional(),
});

export const studioDocxInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).optional(),
  schoolName: z.string().trim().max(160).optional(),
  author: z.string().trim().max(160).optional(),
  formCode: z.string().trim().max(64).optional(),
  layout: z.enum(["compact-1page", "photo-grid-2", "photo-grid-4", "photo-appendix-6", "cover"]).optional(),
  grayscalePrint: z.boolean().optional(),
  themePrimaryHex: z.string().trim().regex(HEX6_RE).optional(),
  themePrimaryDarkHex: z.string().trim().regex(HEX6_RE).optional(),
  themeSoftBgHex: z.string().trim().regex(HEX6_RE).optional(),
  themeBorderHex: z.string().trim().regex(HEX6_RE).optional(),
  themeAccentTextHex: z.string().trim().regex(HEX6_RE).optional(),
  officialHeader: studioDocxOfficialHeaderSchema.optional(),
  metaPairs: z.array(studioDocxMetaPairSchema).max(40).optional(),
  signers: z.array(studioDocxSignerSchema).max(8).optional(),
  qrReference: studioDocxLinkSchema.optional(),
  links: z.array(studioDocxLinkSchema).max(20).optional(),
  photos: z.array(studioDocxPhotoSchema).max(12).optional(),
  sections: z
    .array(
      z.object({
        heading: z.string().trim().min(1).max(200),
        paragraphs: z.array(z.string().max(4000)).max(40).optional(),
        bullets: z.array(z.string().max(1500)).max(60).optional(),
        table: z
          .object({
            headers: z.array(z.string().max(200)).min(1).max(8),
            rows: z.array(z.array(z.string().max(1000)).max(8)).max(100),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(30),
});

export type StudioDocxInput = z.infer<typeof studioDocxInputSchema>;

const A4_WIDTH_DXA = 11906;
const A4_HEIGHT_DXA = 16838;
const MARGIN_LR_DXA = 600;
const MARGIN_TOP_DXA = 480;
const MARGIN_BOTTOM_DXA = 440;
const CONTENT_WIDTH_DXA = A4_WIDTH_DXA - MARGIN_LR_DXA * 2; // 10706 DXA

const URL_SPLIT_RE = /(https?:\/\/[^\s<>)"']+)/gi;
const NUMERIC_RANGE_RE = /^[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+$/;
const BIDI_TOKEN_RE =
  /([0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+|[A-Za-z0-9]+(?:[ \t]+[A-Za-z0-9._-]+|[.,:%/_-][A-Za-z0-9.,:%/_-]*|%)*)/g;

const NONE_BORDER: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

function solidBorder(color: string, size = 4): IBorderOptions {
  return { style: BorderStyle.SINGLE, size, color };
}

function allBorders(color: string, size = 4) {
  const b = solidBorder(color, size);
  return { top: b, bottom: b, left: b, right: b, insideHorizontal: b, insideVertical: b };
}

function cellBorders(color: string, size = 4) {
  const b = solidBorder(color, size);
  return { top: b, bottom: b, left: b, right: b };
}

function noTableBorders() {
  return {
    top: NONE_BORDER,
    bottom: NONE_BORDER,
    left: NONE_BORDER,
    right: NONE_BORDER,
    insideHorizontal: NONE_BORDER,
    insideVertical: NONE_BORDER,
  };
}

function validateHttpUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/[.,،؛:!?]+$/, "");
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function bidiTextRuns(
  value: string,
  opts: { bold?: boolean; size?: number; color?: string; italic?: boolean } = {},
): TextRun[] {
  const clean = value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
  if (!clean) return [];
  const size = opts.size ?? 18;
  const color = opts.color ?? "0F172A";
  return clean
    .split(BIDI_TOKEN_RE)
    .filter(Boolean)
    .map(part => {
      const isRange = NUMERIC_RANGE_RE.test(part);
      const isLtr = isRange || /^[A-Za-z0-9]/.test(part);
      const displayText = isRange ? `\u202d${part}\u202c` : part;
      return new TextRun({
        text: displayText,
        font: { ascii: "Cairo", hAnsi: "Cairo", cs: "Cairo" },
        bold: opts.bold,
        boldComplexScript: opts.bold,
        italics: opts.italic,
        size,
        sizeComplexScript: size,
        color,
        rightToLeft: !isLtr,
        language: { value: "ar-SA", bidirectional: "ar-SA" },
      });
    });
}

function createActiveHyperlink(url: string, displayText?: string, opts: { size?: number; color?: string } = {}): ExternalHyperlink {
  const size = opts.size ?? 16;
  const color = opts.color ?? "0563C1";
  const label = displayText?.trim() || url;
  const isArabicLabel = /[\u0600-\u06FF]/.test(label);
  return new ExternalHyperlink({
    link: url,
    children: [
      new TextRun({
        text: isArabicLabel ? label : `\u200e${label}\u200e`,
        font: { ascii: "Cairo", hAnsi: "Cairo", cs: "Cairo" },
        size,
        sizeComplexScript: size,
        color,
        underline: { type: UnderlineType.SINGLE, color },
        rightToLeft: isArabicLabel,
        language: { value: "ar-SA", bidirectional: "ar-SA" },
      }),
    ],
  });
}

/**
 * Emits bidi Arabic text runs and converts any inline http(s):// URL into a real OOXML ExternalHyperlink
 * (<w:hyperlink r:id="..."> + external hyperlink relationship in word/_rels/document.xml.rels).
 */
function buildRichParagraphChildren(
  text: string,
  opts: { bold?: boolean; size?: number; color?: string; linkColor?: string } = {},
): ParagraphChild[] {
  const parts = text.split(URL_SPLIT_RE);
  const children: ParagraphChild[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (/^https?:\/\//i.test(part)) {
      const trailingMatch = /([.,،؛:!?]+)$/.exec(part);
      const trailing = trailingMatch ? trailingMatch[1] : "";
      const candidate = trailing ? part.slice(0, -trailing.length) : part;
      const validUrl = validateHttpUrl(candidate);
      if (validUrl) {
        children.push(
          createActiveHyperlink(validUrl, candidate, {
            size: opts.size ?? 18,
            color: opts.linkColor ?? "0563C1",
          }),
        );
        if (trailing) {
          children.push(...bidiTextRuns(trailing, opts));
        }
        continue;
      }
    }
    children.push(...bidiTextRuns(part, opts));
  }
  return children.length > 0 ? children : bidiTextRuns(text, opts);
}

function safeDocxFilename(title: string): string {
  const clean = title
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  return `${clean || "sers-studio-document"}.docx`;
}

function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height || width > 16_000 || height > 16_000) return null;
  return { width, height };
}

function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) break;
    const marker = buf[offset + 1];
    const length = buf.readUInt16BE(offset + 2);
    if (length < 2) break;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      if (width > 0 && height > 0 && width <= 16_000 && height <= 16_000) {
        return { width, height };
      }
      return null;
    }
    offset += 2 + length;
  }
  return null;
}

function decodeInlinePhotoForDocx(
  dataUrl: string,
  maxW: number,
  maxH: number,
): {
  type: "png" | "jpg";
  data: Buffer;
  width: number;
  height: number;
} | null {
  const match = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const kind = match[1].toLowerCase() === "png" ? "png" : "jpg";
  const data = Buffer.from(match[2], "base64");
  if (data.length === 0) return null;

  const rawDims = kind === "png" ? readPngDimensions(data) : readJpegDimensions(data);
  const origW = rawDims?.width ?? 400;
  const origH = rawDims?.height ?? 260;

  // Strictly preserve original aspect ratio without cropping any corner markers (A45)
  const scale = Math.min(maxW / origW, maxH / origH, 1);
  const width = Math.max(32, Math.round(origW * scale));
  const height = Math.max(32, Math.round(origH * scale));
  return { type: kind, data, width, height };
}

function buildOfficialHeaderTable(
  header: z.infer<typeof studioDocxOfficialHeaderSchema>,
  colors: { primaryHex: string; primaryDarkHex: string; borderHex: string },
): Table {
  const rightParas: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.START,
      bidirectional: true,
      spacing: { before: 0, after: 20, line: 230 },
      children: bidiTextRuns("المملكة العربية السعودية", { bold: true, size: 17, color: colors.primaryDarkHex }),
    }),
    new Paragraph({
      alignment: AlignmentType.START,
      bidirectional: true,
      spacing: { before: 0, after: 20, line: 230 },
      children: bidiTextRuns("وزارة التعليم", { bold: true, size: 17, color: colors.primaryDarkHex }),
    }),
  ];
  if (header.educationDepartment) {
    rightParas.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        spacing: { before: 0, after: 20, line: 230 },
        children: bidiTextRuns(header.educationDepartment, { bold: true, size: 16, color: colors.primaryDarkHex }),
      }),
    );
  }
  if (header.schoolName) {
    rightParas.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        spacing: { before: 0, after: 0, line: 230 },
        children: bidiTextRuns(header.schoolName, { bold: true, size: 16, color: "0F172A" }),
      }),
    );
  }

  const leftParas: Paragraph[] = [];
  if (header.formCode) {
    leftParas.push(
      new Paragraph({
        alignment: AlignmentType.END,
        bidirectional: true,
        spacing: { before: 0, after: 20, line: 230 },
        children: [
          ...bidiTextRuns("رقم النموذج: ", { bold: true, size: 16, color: colors.primaryDarkHex }),
          ...bidiTextRuns(header.formCode, { size: 16, color: "334155" }),
        ],
      }),
    );
  }
  if (header.hijriDate) {
    leftParas.push(
      new Paragraph({
        alignment: AlignmentType.END,
        bidirectional: true,
        spacing: { before: 0, after: 20, line: 230 },
        children: [
          ...bidiTextRuns("التاريخ: ", { bold: true, size: 16, color: colors.primaryDarkHex }),
          ...bidiTextRuns(header.hijriDate, { size: 16, color: "334155" }),
        ],
      }),
    );
  }
  if (header.academicTerm) {
    leftParas.push(
      new Paragraph({
        alignment: AlignmentType.END,
        bidirectional: true,
        spacing: { before: 0, after: 0, line: 230 },
        children: [
          ...bidiTextRuns("الفصل: ", { bold: true, size: 16, color: colors.primaryDarkHex }),
          ...bidiTextRuns(header.academicTerm, { size: 16, color: "334155" }),
        ],
      }),
    );
  }
  if (leftParas.length === 0) {
    leftParas.push(new Paragraph({ spacing: { before: 0, after: 0 }, children: [] }));
  }

  const colWidths = [4600, 1506, 4600];
  return new Table({
    visuallyRightToLeft: true,
    width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
    columnWidths: colWidths,
    layout: TableLayoutType.FIXED,
    borders: {
      top: NONE_BORDER,
      left: NONE_BORDER,
      right: NONE_BORDER,
      insideHorizontal: NONE_BORDER,
      insideVertical: NONE_BORDER,
      bottom: solidBorder(colors.primaryHex, 12),
    },
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: colWidths[0], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 20, bottom: 70, left: 40, right: 40 },
            children: rightParas,
          }),
          new TableCell({
            width: { size: colWidths[1], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 20, bottom: 70, left: 40, right: 40 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                bidirectional: true,
                spacing: { before: 0, after: 0 },
                children: header.showMinistryLogo
                  ? bidiTextRuns("وزارة التعليم", { bold: true, size: 17, color: colors.primaryHex })
                  : [],
              }),
            ],
          }),
          new TableCell({
            width: { size: colWidths[2], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 20, bottom: 70, left: 40, right: 40 },
            children: leftParas,
          }),
        ],
      }),
    ],
  });
}

function buildTitleBannerTable(
  title: string,
  colors: { primaryHex: string; grayscale: boolean },
): Table {
  return new Table({
    visuallyRightToLeft: true,
    width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
    columnWidths: [CONTENT_WIDTH_DXA],
    layout: TableLayoutType.FIXED,
    borders: allBorders(colors.primaryHex, colors.grayscale ? 8 : 4),
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
            shading: {
              type: ShadingType.CLEAR,
              color: "auto",
              fill: colors.grayscale ? "F1F5F9" : colors.primaryHex,
            },
            margins: { top: 55, bottom: 55, left: 100, right: 100 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                bidirectional: true,
                keepNext: true,
                spacing: { before: 0, after: 0, line: 240 },
                children: bidiTextRuns(title, {
                  bold: true,
                  size: 22,
                  color: colors.grayscale ? "111827" : "FFFFFF",
                }),
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

function buildFourColumnMetaTable(
  metaPairs: ReadonlyArray<{ label: string; value: string }>,
  colors: { softBgHex: string; borderHex: string; accentTextHex: string; grayscale: boolean },
): Table {
  const widths = [1927, 3426, 1927, 3426]; // Sum = 10706 DXA (18% / 32% / 18% / 32%)
  const rows: TableRow[] = [];

  for (let i = 0; i < metaPairs.length; i += 2) {
    const p1 = metaPairs[i]!;
    const p2 = metaPairs[i + 1];
    const makeLabelCell = (text: string, width: number) =>
      new TableCell({
        width: { size: width, type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        shading: {
          type: ShadingType.CLEAR,
          color: "auto",
          fill: colors.grayscale ? "F8FAFC" : colors.softBgHex,
        },
        margins: { top: 40, bottom: 40, left: 70, right: 70 },
        children: [
          new Paragraph({
            alignment: AlignmentType.START,
            bidirectional: true,
            spacing: { before: 0, after: 0, line: 230 },
            children: bidiTextRuns(text, {
              bold: true,
              size: 16,
              color: colors.grayscale ? "111827" : colors.accentTextHex,
            }),
          }),
        ],
      });
    const makeValueCell = (text: string, width: number) =>
      new TableCell({
        width: { size: width, type: WidthType.DXA },
        verticalAlign: VerticalAlign.CENTER,
        margins: { top: 40, bottom: 40, left: 70, right: 70 },
        children: [
          new Paragraph({
            alignment: AlignmentType.START,
            bidirectional: true,
            spacing: { before: 0, after: 0, line: 230 },
            children: buildRichParagraphChildren(text || "—", { size: 16, color: "0F172A" }),
          }),
        ],
      });

    rows.push(
      new TableRow({
        cantSplit: true,
        children: p2
          ? [
              makeLabelCell(p1.label, widths[0]!),
              makeValueCell(p1.value, widths[1]!),
              makeLabelCell(p2.label, widths[2]!),
              makeValueCell(p2.value, widths[3]!),
            ]
          : [
              makeLabelCell(p1.label, widths[0]!),
              makeValueCell(p1.value, widths[1]!),
              new TableCell({
                columnSpan: 2,
                width: { size: widths[2]! + widths[3]!, type: WidthType.DXA },
                margins: { top: 40, bottom: 40, left: 70, right: 70 },
                children: [new Paragraph({ spacing: { before: 0, after: 0 }, children: [] })],
              }),
            ],
      }),
    );
  }

  return new Table({
    visuallyRightToLeft: true,
    width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    borders: allBorders(colors.borderHex, 4),
    rows,
  });
}

function buildPhotoGridElements(
  photos: ReadonlyArray<z.infer<typeof studioDocxPhotoSchema>>,
  opts: {
    formCode?: string;
    layout?: StudioDocxInput["layout"];
    colors: { primaryHex: string; softBgHex: string; borderHex: string; accentTextHex: string; grayscale: boolean };
    compactOfficialMode: boolean;
  },
): Array<Paragraph | Table> {
  if (photos.length === 0) return [];
  const count = photos.length;
  const isHeroSecondary = opts.formCode === "MOE-RPT-02" && count === 2;
  const cols = count === 1 ? 1 : count >= 5 || opts.layout === "photo-appendix-6" ? 3 : 2;
  const colWidths =
    cols === 1
      ? [CONTENT_WIDTH_DXA]
      : cols === 3
        ? [3568, 3569, 3569]
        : isHeroSecondary
          ? [6100, 4606]
          : [5353, 5353];

  // Tight height budgets keep 2-, 4-, and 6-photo official forms on 1 single A4 page in Word 16
  // while preserving 100% aspect ratio and unclipped corners (A45).
  const maxW = cols === 1 ? 300 : cols === 3 ? 152 : 220;
  const maxH =
    cols === 1
      ? 155
      : cols === 3
        ? 122
        : count <= 2
          ? (opts.compactOfficialMode ? 128 : 155)
          : 112;

  const headingPara = new Paragraph({
    heading: HeadingLevel.HEADING_2,
    alignment: AlignmentType.START,
    bidirectional: true,
    keepNext: true,
    spacing: { before: 80, after: 35, line: 230 },
    shading: {
      type: ShadingType.CLEAR,
      color: "auto",
      fill: opts.colors.grayscale ? "F8FAFC" : opts.colors.softBgHex,
    },
    border: {
      top: solidBorder(opts.colors.borderHex, 4),
      left: solidBorder(opts.colors.borderHex, 4),
      right: solidBorder(opts.colors.borderHex, 4),
      bottom: solidBorder(opts.colors.borderHex, 4),
    },
    children: bidiTextRuns(`الشواهد المصوّرة (${count})`, {
      bold: true,
      size: 17,
      color: opts.colors.grayscale ? "111827" : opts.colors.accentTextHex,
    }),
  });

  const rows: TableRow[] = [];
  for (let i = 0; i < count; i += cols) {
    const rowCells: TableCell[] = [];
    for (let c = 0; c < cols; c++) {
      const photo = photos[i + c];
      const cellWidth = colWidths[c]!;
      if (!photo) {
        rowCells.push(
          new TableCell({
            width: { size: cellWidth, type: WidthType.DXA },
            borders: noTableBorders(),
            children: [new Paragraph({ spacing: { before: 0, after: 0 }, children: [] })],
          }),
        );
        continue;
      }

      const cellMaxW = isHeroSecondary && c === 0 ? 250 : maxW;
      const cellMaxH = isHeroSecondary && c === 0 ? 138 : maxH;
      const decoded = decodeInlinePhotoForDocx(photo.dataUrl, cellMaxW, cellMaxH);
      const cellChildren: Paragraph[] = [];
      if (decoded) {
        cellChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            keepNext: true,
            spacing: { before: 30, after: 25 },
            children: [
              new ImageRun({
                type: decoded.type,
                data: decoded.data,
                transformation: {
                  width: decoded.width,
                  height: decoded.height,
                },
                altText: {
                  name: `slot-${photo.slotIndex}`,
                  title: photo.caption || `شاهد ${photo.slotIndex}`,
                  description: photo.alt || photo.caption || `شاهد مصور رقم ${photo.slotIndex}`,
                },
              }),
            ],
          }),
        );
      }

      const rolePrefix = photo.roleLabel ? `[${photo.roleLabel}] ` : "";
      const captionText = `${rolePrefix}شاهد رقم ${photo.slotIndex}: ${photo.caption || `شاهد ${photo.slotIndex}`}`;
      cellChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          bidirectional: true,
          spacing: { before: 0, after: 25, line: 215 },
          children: bidiTextRuns(captionText, { size: 15, color: "334155" }),
        }),
      );

      rowCells.push(
        new TableCell({
          width: { size: cellWidth, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          borders: cellBorders("E2E8F0", 4),
          shading: { type: ShadingType.CLEAR, color: "auto", fill: "F8FAFC" },
          margins: { top: 40, bottom: 35, left: 55, right: 55 },
          children: cellChildren,
        }),
      );
    }

    rows.push(
      new TableRow({
        cantSplit: true,
        children: rowCells,
      }),
    );
  }

  return [
    headingPara,
    new Table({
      visuallyRightToLeft: true,
      width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
      columnWidths: colWidths,
      layout: TableLayoutType.FIXED,
      borders: allBorders(opts.colors.borderHex, 4),
      rows,
    }),
  ];
}

function buildVerificationLinksStrip(
  links: ReadonlyArray<z.infer<typeof studioDocxLinkSchema>>,
  opts: {
    colors: { primaryHex: string; primaryDarkHex: string; softBgHex: string; borderHex: string; grayscale: boolean };
    keepWithNext: boolean;
  },
): Table | null {
  const validLinks = links
    .map(item => {
      const href = validateHttpUrl(item.url);
      return href ? { ...item, href } : null;
    })
    .filter((item): item is z.infer<typeof studioDocxLinkSchema> & { href: string } => Boolean(item));
  if (validLinks.length === 0) return null;

  const cellParagraphs: Paragraph[] = [];
  validLinks.forEach((item, idx) => {
    const isLast = idx === validLinks.length - 1;
    cellParagraphs.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        keepNext: true,
        spacing: { before: idx === 0 ? 0 : 40, after: 15, line: 220 },
        children: [
          ...bidiTextRuns(item.label, {
            bold: true,
            size: 16,
            color: opts.colors.grayscale ? "111827" : opts.colors.primaryDarkHex,
          }),
          ...(item.description
            ? bidiTextRuns(` — ${item.description}`, { size: 15, color: "475569" })
            : bidiTextRuns(" — رابط قابل للنقر للتحقق من الشواهد المرفقة", { size: 15, color: "475569" })),
        ],
      }),
    );
    cellParagraphs.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        bidirectional: false,
        keepNext: isLast ? opts.keepWithNext : false,
        spacing: { before: 0, after: isLast ? 0 : 25, line: 220 },
        children: [
          createActiveHyperlink(item.href, item.href, {
            size: 15,
            color: opts.colors.grayscale ? "111827" : "0563C1",
          }),
        ],
      }),
    );
  });

  const borderStyle: IBorderOptions = {
    style: BorderStyle.DASHED,
    size: 6,
    color: opts.colors.grayscale ? "334155" : opts.colors.primaryHex,
  };

  return new Table({
    visuallyRightToLeft: true,
    width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
    columnWidths: [CONTENT_WIDTH_DXA],
    layout: TableLayoutType.FIXED,
    borders: {
      top: borderStyle,
      bottom: borderStyle,
      left: borderStyle,
      right: borderStyle,
      insideHorizontal: NONE_BORDER,
      insideVertical: NONE_BORDER,
    },
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
            shading: {
              type: ShadingType.CLEAR,
              color: "auto",
              fill: opts.colors.grayscale ? "F8FAFC" : opts.colors.softBgHex,
            },
            margins: { top: 45, bottom: 45, left: 90, right: 90 },
            children: cellParagraphs,
          }),
        ],
      }),
    ],
  });
}

function buildHorizontalSignersTable(
  signers: ReadonlyArray<z.infer<typeof studioDocxSignerSchema>>,
  colors: { primaryDarkHex: string; borderHex: string; grayscale: boolean },
): Table | null {
  if (signers.length === 0) return null;
  const colWidth = Math.floor(CONTENT_WIDTH_DXA / signers.length);
  const colWidths = signers.map((_, i) =>
    i === signers.length - 1 ? CONTENT_WIDTH_DXA - colWidth * (signers.length - 1) : colWidth,
  );

  const cells = signers.map(
    (signer, idx) =>
      new TableCell({
        width: { size: colWidths[idx]!, type: WidthType.DXA },
        verticalAlign: VerticalAlign.TOP,
        borders: {
          top: solidBorder(colors.borderHex, 6),
          bottom: NONE_BORDER,
          left: NONE_BORDER,
          right: NONE_BORDER,
        },
        margins: { top: 55, bottom: 25, left: 60, right: 60 },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            bidirectional: true,
            keepNext: true,
            spacing: { before: 0, after: 25, line: 220 },
            children: bidiTextRuns(signer.roleTitle || `التوقيع ${idx + 1}`, {
              bold: true,
              size: 16,
              color: colors.grayscale ? "111827" : colors.primaryDarkHex,
            }),
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            bidirectional: true,
            keepNext: true,
            spacing: { before: 0, after: 45, line: 220 },
            children: bidiTextRuns(signer.name?.trim() || "........................", {
              size: 16,
              color: "0F172A",
            }),
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 0, line: 200 },
            children: bidiTextRuns("____________________", { size: 14, color: "94A3B8" }),
          }),
        ],
      }),
  );

  return new Table({
    visuallyRightToLeft: true,
    width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
    columnWidths: colWidths,
    layout: TableLayoutType.FIXED,
    borders: {
      top: solidBorder(colors.borderHex, 6),
      bottom: NONE_BORDER,
      left: NONE_BORDER,
      right: NONE_BORDER,
      insideHorizontal: NONE_BORDER,
      insideVertical: NONE_BORDER,
    },
    rows: [
      new TableRow({
        cantSplit: true,
        children: cells,
      }),
    ],
  });
}

function buildSectionElements(
  section: StudioDocxInput["sections"][number],
  colors: { primaryHex: string; softBgHex: string; borderHex: string; accentTextHex: string; grayscale: boolean },
  compactOfficialMode: boolean,
): Array<Paragraph | Table> {
  const out: Array<Paragraph | Table> = [];
  const paragraphs = (section.paragraphs ?? []).map(p => p.trim()).filter(Boolean);
  const bullets = (section.bullets ?? []).map(b => b.trim()).filter(Boolean);
  const totalChars =
    paragraphs.reduce((acc, p) => acc + p.length, 0) +
    bullets.reduce((acc, b) => acc + b.length, 0);

  // In official A4 mode, render short narrative boxes as clean framed cards matching Direct PDF (.box)
  const useFramedCard =
    compactOfficialMode &&
    !section.table &&
    bullets.length <= 4 &&
    paragraphs.length <= 4 &&
    totalChars <= 550;

  if (useFramedCard) {
    const bodyChildren: Paragraph[] = [];
    for (const para of paragraphs) {
      bodyChildren.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          widowControl: true,
          spacing: { before: 0, after: 30, line: 245 },
          children: buildRichParagraphChildren(para, { size: 17, color: "0F172A" }),
        }),
      );
    }
    for (const bullet of bullets) {
      bodyChildren.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          widowControl: true,
          spacing: { before: 0, after: 25, line: 240 },
          indent: { right: 200 },
          children: buildRichParagraphChildren(`•  ${bullet}`, { size: 17, color: "0F172A" }),
        }),
      );
    }
    if (bodyChildren.length === 0) {
      bodyChildren.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { before: 0, after: 0 },
          children: bidiTextRuns("—", { size: 17, color: "64748B" }),
        }),
      );
    }

    out.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
        columnWidths: [CONTENT_WIDTH_DXA],
        layout: TableLayoutType.FIXED,
        borders: allBorders(colors.borderHex, 4),
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
                shading: {
                  type: ShadingType.CLEAR,
                  color: "auto",
                  fill: colors.grayscale ? "F8FAFC" : colors.softBgHex,
                },
                margins: { top: 35, bottom: 35, left: 85, right: 85 },
                children: [
                  new Paragraph({
                    heading: HeadingLevel.HEADING_2,
                    alignment: AlignmentType.START,
                    bidirectional: true,
                    keepNext: true,
                    spacing: { before: 0, after: 0, line: 225 },
                    children: bidiTextRuns(section.heading, {
                      bold: true,
                      size: 17,
                      color: colors.grayscale ? "111827" : colors.accentTextHex,
                    }),
                  }),
                ],
              }),
            ],
          }),
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
                margins: { top: 45, bottom: 45, left: 85, right: 85 },
                children: bodyChildren,
              }),
            ],
          }),
        ],
      }),
    );
    return out;
  }

  // Flowing section (supports long multi-paragraph text and multi-page tables without truncation/clipping)
  out.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      alignment: AlignmentType.START,
      bidirectional: true,
      keepNext: true,
      spacing: { before: compactOfficialMode ? 80 : 140, after: 45, line: 240 },
      shading: {
        type: ShadingType.CLEAR,
        color: "auto",
        fill: colors.grayscale ? "F8FAFC" : colors.softBgHex,
      },
      border: compactOfficialMode
        ? {
            top: solidBorder(colors.borderHex, 4),
            bottom: solidBorder(colors.borderHex, 4),
            left: solidBorder(colors.borderHex, 4),
            right: solidBorder(colors.borderHex, 4),
          }
        : undefined,
      children: bidiTextRuns(section.heading, {
        bold: true,
        size: compactOfficialMode ? 18 : 22,
        color: colors.grayscale ? "111827" : colors.primaryHex,
      }),
    }),
  );

  for (const para of paragraphs) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        widowControl: true,
        spacing: { before: 0, after: compactOfficialMode ? 45 : 70, line: compactOfficialMode ? 255 : 290 },
        children: buildRichParagraphChildren(para, { size: compactOfficialMode ? 17 : 20, color: "0F172A" }),
      }),
    );
  }

  for (const bullet of bullets) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        widowControl: true,
        spacing: { before: 0, after: compactOfficialMode ? 35 : 55, line: compactOfficialMode ? 250 : 280 },
        indent: { right: 240 },
        children: buildRichParagraphChildren(`•  ${bullet}`, { size: compactOfficialMode ? 17 : 20, color: "0F172A" }),
      }),
    );
  }

  if (section.table && section.table.headers.length > 0) {
    const colCount = section.table.headers.length;
    const baseCol = Math.floor(CONTENT_WIDTH_DXA / colCount);
    const colWidths = section.table.headers.map((_, idx) =>
      idx === colCount - 1 ? CONTENT_WIDTH_DXA - baseCol * (colCount - 1) : baseCol,
    );

    const headerRow = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: section.table.headers.map(
        (header, idx) =>
          new TableCell({
            width: { size: colWidths[idx]!, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            shading: {
              type: ShadingType.CLEAR,
              color: "auto",
              fill: colors.grayscale ? "E2E8F0" : colors.primaryHex,
            },
            margins: { top: 45, bottom: 45, left: 70, right: 70 },
            children: [
              new Paragraph({
                alignment: AlignmentType.START,
                bidirectional: true,
                spacing: { before: 0, after: 0, line: 230 },
                children: bidiTextRuns(header, {
                  bold: true,
                  size: compactOfficialMode ? 16 : 18,
                  color: colors.grayscale ? "111827" : "FFFFFF",
                }),
              }),
            ],
          }),
      ),
    });

    const bodyRows = section.table.rows.map(
      (row, rowIdx) =>
        new TableRow({
          cantSplit: true,
          children: Array.from({ length: colCount }, (_, idx) => {
            const cellText = row[idx] ?? "—";
            return new TableCell({
              width: { size: colWidths[idx]!, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              shading:
                rowIdx % 2 === 1
                  ? { type: ShadingType.CLEAR, color: "auto", fill: "F8FAFC" }
                  : undefined,
              margins: { top: 40, bottom: 40, left: 70, right: 70 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.START,
                  bidirectional: true,
                  spacing: { before: 0, after: 0, line: 235 },
                  children: buildRichParagraphChildren(cellText, {
                    size: compactOfficialMode ? 16 : 18,
                    color: "0F172A",
                  }),
                }),
              ],
            });
          }),
        }),
    );

    out.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
        columnWidths: colWidths,
        layout: TableLayoutType.FIXED,
        borders: allBorders(colors.borderHex, 4),
        rows: [headerRow, ...bodyRows],
      }),
    );
  }

  return out;
}

export async function exportStudioDocx(input: StudioDocxInput): Promise<{
  base64: string;
  filename: string;
  mimeType: string;
}> {
  const parsed = studioDocxInputSchema.parse(input);
  const grayscale = parsed.grayscalePrint === true;
  const primaryHex = grayscale ? "1E293B" : (parsed.themePrimaryHex ?? "0F766E").toUpperCase();
  const primaryDarkHex = grayscale
    ? "0F172A"
    : (parsed.themePrimaryDarkHex ?? primaryHex).toUpperCase();
  const softBgHex = grayscale ? "F8FAFC" : (parsed.themeSoftBgHex ?? "F0FDFA").toUpperCase();
  const borderHex = grayscale ? "CBD5E1" : (parsed.themeBorderHex ?? "CBD5E1").toUpperCase();
  const accentTextHex = grayscale
    ? "111827"
    : (parsed.themeAccentTextHex ?? primaryDarkHex).toUpperCase();

  const colors = { primaryHex, primaryDarkHex, softBgHex, borderHex, accentTextHex, grayscale };
  const isOfficialMode = Boolean(
    parsed.officialHeader || parsed.metaPairs?.length || parsed.signers?.length || parsed.qrReference,
  );
  const isCoverLayout = isOfficialMode && parsed.layout === "cover";
  const children: Array<Paragraph | Table> = [];

  const spacer = (afterTwips = 55) =>
    new Paragraph({ spacing: { before: 0, after: afterTwips, line: 120 }, children: [] });

  if (isOfficialMode) {
    // 1. Official 3-Column RTL Institutional Header
    children.push(
      buildOfficialHeaderTable(
        parsed.officialHeader ?? {
          schoolName: parsed.schoolName,
          formCode: parsed.formCode,
        },
        colors,
      ),
    );
    children.push(spacer(55));

    if (isCoverLayout) {
      // Cover layout card on 1 clean A4 page
      const coverChildren: Array<Paragraph | Table> = [];
      if (parsed.formCode) {
        coverChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            bidirectional: true,
            spacing: { before: 120, after: 120 },
            children: bidiTextRuns(`نموذج رسمي موحّد · ${parsed.formCode}`, {
              bold: true,
              size: 18,
              color: primaryHex,
            }),
          }),
        );
      }
      coverChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          bidirectional: true,
          spacing: { before: 180, after: 140, line: 280 },
          children: bidiTextRuns(parsed.title, { bold: true, size: 38, color: primaryDarkHex }),
        }),
      );
      if (parsed.subtitle) {
        coverChildren.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            bidirectional: true,
            spacing: { before: 0, after: 220, line: 260 },
            children: bidiTextRuns(parsed.subtitle, { size: 20, color: "475569" }),
          }),
        );
      }
      if (parsed.metaPairs && parsed.metaPairs.length > 0) {
        coverChildren.push(
          buildFourColumnMetaTable(parsed.metaPairs, colors),
        );
        coverChildren.push(spacer(140));
      }
      for (const section of parsed.sections) {
        coverChildren.push(...buildSectionElements(section, colors, true));
        coverChildren.push(spacer(70));
      }

      const doubleBorder: IBorderOptions = {
        style: BorderStyle.DOUBLE,
        size: 10,
        color: primaryHex,
      };
      children.push(
        new Table({
          visuallyRightToLeft: true,
          width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
          columnWidths: [CONTENT_WIDTH_DXA],
          layout: TableLayoutType.FIXED,
          borders: {
            top: doubleBorder,
            bottom: doubleBorder,
            left: doubleBorder,
            right: doubleBorder,
            insideHorizontal: NONE_BORDER,
            insideVertical: NONE_BORDER,
          },
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: CONTENT_WIDTH_DXA, type: WidthType.DXA },
                  shading: { type: ShadingType.CLEAR, color: "auto", fill: softBgHex },
                  margins: { top: 260, bottom: 260, left: 260, right: 260 },
                  children: coverChildren,
                }),
              ],
            }),
          ],
        }),
      );
    } else {
      // 2. Colored Title Banner Bar
      children.push(buildTitleBannerTable(parsed.title, { primaryHex, grayscale }));
      children.push(spacer(50));

      // 3. Compact 4-Column RTL Paired Metadata Grid
      if (parsed.metaPairs && parsed.metaPairs.length > 0) {
        children.push(buildFourColumnMetaTable(parsed.metaPairs, colors));
        children.push(spacer(55));
      }

      // 4. Content Sections
      for (const section of parsed.sections) {
        children.push(...buildSectionElements(section, colors, true));
        children.push(spacer(50));
      }

      // 5. Side-by-Side Photo Evidence Grid (atomic heading + cantSplit rows)
      if (parsed.photos && parsed.photos.length > 0) {
        children.push(
          ...buildPhotoGridElements(parsed.photos, {
            formCode: parsed.formCode,
            layout: parsed.layout,
            colors,
            compactOfficialMode: true,
          }),
        );
        children.push(spacer(55));
      }
    }

    // 6. Active Clickable Verification / QR Link Strip
    const allLinks: Array<z.infer<typeof studioDocxLinkSchema>> = [
      ...(parsed.qrReference ? [parsed.qrReference] : []),
      ...(parsed.links ?? []),
    ];
    const hasSigners = Boolean(parsed.signers && parsed.signers.length > 0);
    const linkStrip = buildVerificationLinksStrip(allLinks, {
      colors,
      keepWithNext: hasSigners,
    });
    if (linkStrip) {
      if (isCoverLayout) children.push(spacer(90));
      children.push(linkStrip);
      children.push(spacer(55));
    }

    // 7. Horizontal 1-Row Signatures Block (cantSplit, never orphaned)
    if (parsed.signers && parsed.signers.length > 0) {
      const signersTable = buildHorizontalSignersTable(parsed.signers, colors);
      if (signersTable) {
        if (isCoverLayout && !linkStrip) children.push(spacer(90));
        children.push(signersTable);
      }
    }
  } else {
    // Generic Studio Document Mode (e.g., AI worksheets, selective performance portfolio exports)
    children.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        keepNext: true,
        spacing: { after: 90 },
        border: {
          bottom: { color: primaryHex, space: 6, style: BorderStyle.SINGLE, size: 12 },
        },
        children: bidiTextRuns(parsed.title, { bold: true, size: 32, color: primaryHex }),
      }),
    );

    if (parsed.subtitle || parsed.schoolName || parsed.author || parsed.formCode) {
      const metaParts = [
        parsed.formCode ? `النموذج: ${parsed.formCode}` : undefined,
        parsed.subtitle,
        parsed.schoolName ? `المدرسة: ${parsed.schoolName}` : undefined,
        parsed.author ? `إعداد: ${parsed.author}` : undefined,
      ].filter(Boolean);
      children.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { after: 160 },
          children: bidiTextRuns(metaParts.join("  •  "), { size: 18, color: "475569" }),
        }),
      );
    }

    for (const section of parsed.sections) {
      children.push(...buildSectionElements(section, colors, false));
    }

    if (parsed.photos && parsed.photos.length > 0) {
      children.push(
        ...buildPhotoGridElements(parsed.photos, {
          formCode: parsed.formCode,
          layout: parsed.layout,
          colors,
          compactOfficialMode: false,
        }),
      );
    }

    if (parsed.links && parsed.links.length > 0) {
      const linkStrip = buildVerificationLinksStrip(parsed.links, {
        colors,
        keepWithNext: false,
      });
      if (linkStrip) {
        children.push(spacer(80));
        children.push(linkStrip);
      }
    }
  }

  const doc = new Document({
    creator: "SERS",
    lastModifiedBy: "SERS",
    title: parsed.title,
    styles: {
      default: {
        document: {
          run: {
            font: { ascii: "Cairo", hAnsi: "Cairo", cs: "Cairo" },
            size: isOfficialMode ? 18 : 20,
            sizeComplexScript: isOfficialMode ? 18 : 20,
            language: { value: "ar-SA", bidirectional: "ar-SA" },
          },
          paragraph: {
            alignment: AlignmentType.START,
            spacing: { after: isOfficialMode ? 40 : 80, line: isOfficialMode ? 245 : 290 },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: A4_WIDTH_DXA, height: A4_HEIGHT_DXA },
            margin: {
              top: isOfficialMode ? MARGIN_TOP_DXA : 720,
              right: isOfficialMode ? MARGIN_LR_DXA : 720,
              bottom: isOfficialMode ? MARGIN_BOTTOM_DXA : 720,
              left: isOfficialMode ? MARGIN_LR_DXA : 720,
            },
          },
        },
        children,
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return {
    base64: buffer.toString("base64"),
    filename: safeDocxFilename(parsed.title),
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
}

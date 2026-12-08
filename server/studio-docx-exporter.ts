import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { z } from "zod";

export const studioDocxInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).optional(),
  schoolName: z.string().trim().max(160).optional(),
  author: z.string().trim().max(160).optional(),
  sections: z
    .array(
      z.object({
        heading: z.string().trim().min(1).max(200),
        paragraphs: z.array(z.string().max(4000)).max(40).optional(),
        bullets: z.array(z.string().max(1500)).max(60).optional(),
        table: z
          .object({
            headers: z.array(z.string().max(200)).min(1).max(8),
            rows: z.array(z.array(z.string().max(1000)).max(8)).max(50),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(30),
});

export type StudioDocxInput = z.infer<typeof studioDocxInputSchema>;

function rtlRun(text: string, opts: { bold?: boolean; size?: number; color?: string } = {}) {
  return new TextRun({
    text,
    font: "Cairo",
    bold: opts.bold,
    size: opts.size ?? 22,
    color: opts.color ?? "0F172A",
    rightToLeft: true,
  });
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

export async function exportStudioDocx(input: StudioDocxInput): Promise<{
  base64: string;
  filename: string;
  mimeType: string;
}> {
  const parsed = studioDocxInputSchema.parse(input);
  const children: Array<Paragraph | Table> = [];

  // Header Banner
  children.push(
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      bidirectional: true,
      spacing: { after: 120 },
      border: {
        bottom: { color: "0F766E", space: 6, style: BorderStyle.SINGLE, size: 12 },
      },
      children: [rtlRun(parsed.title, { bold: true, size: 34, color: "0F766E" })],
    }),
  );

  if (parsed.subtitle || parsed.schoolName || parsed.author) {
    const metaParts = [
      parsed.subtitle,
      parsed.schoolName ? `المدرسة: ${parsed.schoolName}` : undefined,
      parsed.author ? `إعداد: ${parsed.author}` : undefined,
    ].filter(Boolean);
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        bidirectional: true,
        spacing: { after: 220 },
        children: [rtlRun(metaParts.join("  •  "), { size: 20, color: "475569" })],
      }),
    );
  }

  for (const section of parsed.sections) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        alignment: AlignmentType.RIGHT,
        bidirectional: true,
        spacing: { before: 220, after: 100 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "F0FDFA" },
        children: [rtlRun(section.heading, { bold: true, size: 26, color: "115E59" })],
      }),
    );

    for (const para of section.paragraphs ?? []) {
      const trimmed = para.trim();
      if (!trimmed) continue;
      children.push(
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          bidirectional: true,
          spacing: { after: 100, line: 340 },
          children: [rtlRun(trimmed, { size: 22 })],
        }),
      );
    }

    for (const bullet of section.bullets ?? []) {
      const trimmed = bullet.trim();
      if (!trimmed) continue;
      children.push(
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          bidirectional: true,
          spacing: { after: 70, line: 320 },
          indent: { right: 320 },
          children: [rtlRun(`•  ${trimmed}`, { size: 22 })],
        }),
      );
    }

    if (section.table && section.table.headers.length > 0) {
      const colCount = section.table.headers.length;
      const colWidth = Math.floor(100 / colCount);
      const headerRow = new TableRow({
        tableHeader: true,
        children: section.table.headers.map(
          header =>
            new TableCell({
              width: { size: colWidth, type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.CLEAR, color: "auto", fill: "0F766E" },
              children: [
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  bidirectional: true,
                  children: [rtlRun(header, { bold: true, size: 20, color: "FFFFFF" })],
                }),
              ],
            }),
        ),
      });

      const bodyRows = section.table.rows.map(
        row =>
          new TableRow({
            children: Array.from({ length: colCount }, (_, idx) => {
              const cellText = row[idx] ?? "—";
              return new TableCell({
                width: { size: colWidth, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    bidirectional: true,
                    children: [rtlRun(cellText, { size: 20 })],
                  }),
                ],
              });
            }),
          }),
      );

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          visuallyRightToLeft: true,
          rows: [headerRow, ...bodyRows],
        }),
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 900, right: 900, bottom: 900, left: 900 },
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

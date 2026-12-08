import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { jsPDF } from "jspdf";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { describe, expect, it, vi } from "vitest";
import {
  assets,
  assetStandardLinks,
  memberships,
  standardVersions,
  workAssetLinks,
  workItems,
} from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import { shareGrants } from "../drizzle/school-modules";
import { plainXml, validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { isSupportingMaterialAssetMetadata } from "../shared/evidence-readiness";
import { hasForbiddenMinistryClaim, normalizeReportIdentity, REPORT_IDENTITY_VERSION } from "../shared/report-appearance";
import { sanitizeSpreadsheetFormulaCell, UNMEASURED_IMPACT_LABEL } from "../shared/report-assistant";
import { projectReportDocument, REPORT_SCHEMA_VERSION, REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";
import { buildSmartEvidenceCoverage, OFFICIAL_SAUDI_STANDARD_SEEDS } from "../shared/saudi-standards-packs";
import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import { ResourceLimitError } from "./bounded-work";
import { linkAssetToWorkForUser } from "./domain-db";
import { extractDigitalPdfProvenance, MAX_PDF_IMPORT_BYTES, PdfImportValidationError } from "./pdf-import-reader";
import {
  exportStructuredPptx,
  normalizePptxAnswerKeyText,
  decodeXmlEntities,
  scrubAnswerKeyLines,
} from "./pptx-exporter";
import { projectReportSnapshot } from "./public-output-service";
import { reportAssistantRouter } from "./report-assistant-router";
import {
  fillSchoolFormFromDocx,
  inspireTemplateFromReference,
  prepareAssistantDraft,
  stripReportAssistantPii,
  transferDataWithConfirmation,
} from "./report-assistant-service";
import { sanitizeStudentPiiText } from "./share-grant-db";
import { checkSmartEvidenceUrlSafety, smartEvidenceRouter } from "./smart-evidence-router";
import { standardsRouter } from "./standards-router";
import { exportStructuredXlsx, MAX_XLSX_ROWS } from "./xlsx-exporter";

function tinyPngDataUrl(): string {
  const png = new PNG({ width: 4, height: 4 });
  png.data.fill(180);
  return `data:image/png;base64,${PNG.sync.write(png).toString("base64")}`;
}

function buildTextPdf(lines: string[][]): Buffer {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  lines.forEach((pageLines, pageIndex) => {
    if (pageIndex > 0) doc.addPage();
    pageLines.forEach((line, lineIndex) => {
      doc.text(line, 60, 80 + lineIndex * 28);
    });
  });
  return Buffer.from(doc.output("arraybuffer"));
}

function buildUnicodePdfWithText(unicodeText: string, asciiSuffix = ""): Buffer {
  const utf16Hex = Array.from(unicodeText)
    .reverse()
    .map(ch => ch.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("");
  const cmap = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<00> <FF>",
    "endcodespacerange",
    "1 beginbfchar",
    `<41> <${utf16Hex}>`,
    "endbfchar",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
  const contentStream = asciiSuffix
    ? `BT /F1 12 Tf 50 750 Td (A) Tj 200 0 Td (${asciiSuffix}) Tj ET`
    : "BT /F1 12 Tf 50 750 Td (A) Tj ET";
  const widths = Array.from({ length: 127 - 32 + 1 }, () => 600).join(" ");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 127 /Widths [${widths}] /ToUnicode 6 0 R >>\nendobj\n`,
    `5 0 obj\n<< /Length ${Buffer.byteLength(contentStream, "latin1")} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    `6 0 obj\n<< /Length ${Buffer.byteLength(cmap, "latin1")} >>\nstream\n${cmap}\nendstream\nendobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function buildMultiLineUnicodePdf(line1: string, line2: string, asciiSuffix = "attendance 8/12"): Buffer {
  const toUtf16Hex = (txt: string) =>
    Array.from(txt)
      .reverse()
      .map(ch => ch.charCodeAt(0).toString(16).padStart(4, "0"))
      .join("");
  const cmap = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<00> <FF>",
    "endcodespacerange",
    "2 beginbfchar",
    `<41> <${toUtf16Hex(line1)}>`,
    `<42> <${toUtf16Hex(line2)}>`,
    "endbfchar",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
  const contentStream = `BT /F1 12 Tf 50 750 Td (A) Tj 0 -30 Td (B) Tj 0 -30 Td (${asciiSuffix}) Tj ET`;
  const widths = Array.from({ length: 127 - 32 + 1 }, () => 600).join(" ");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 127 /Widths [${widths}] /ToUnicode 6 0 R >>\nendobj\n`,
    `5 0 obj\n<< /Length ${Buffer.byteLength(contentStream, "latin1")} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    `6 0 obj\n<< /Length ${Buffer.byteLength(cmap, "latin1")} >>\nstream\n${cmap}\nendstream\nendobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function buildImageOnlyPdf(): Buffer {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  doc.addImage(tinyPngDataUrl(), "PNG", 40, 40, 120, 80);
  return Buffer.from(doc.output("arraybuffer"));
}

async function buildSampleSchoolDocx(): Promise<Buffer> {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            bidirectional: true,
            children: [new TextRun({ text: "نموذج المدرسة: {{subject}}", rightToLeft: true })],
          }),
          new Table({
            visuallyRightToLeft: true,
            rows: [
              new TableRow({
                tableHeader: true,
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: 4500, type: WidthType.DXA },
                    children: [new Paragraph({ bidirectional: true, children: [new TextRun({ text: "تاريخ التنفيذ", rightToLeft: true })] })],
                  }),
                  new TableCell({
                    width: { size: 4500, type: WidthType.DXA },
                    children: [new Paragraph({ bidirectional: true, children: [new TextRun({ text: "{{executionDate}}", rightToLeft: true })] })],
                  }),
                ],
              }),
              new TableRow({
                cantSplit: true,
                children: [
                  new TableCell({
                    width: { size: 4500, type: WidthType.DXA },
                    children: [new Paragraph({ bidirectional: true, children: [new TextRun({ text: "الملخص", rightToLeft: true })] })],
                  }),
                  new TableCell({
                    width: { size: 4500, type: WidthType.DXA },
                    children: [new Paragraph({ bidirectional: true, children: [new TextRun({ text: "{{summary}}", rightToLeft: true })] })],
                  }),
                ],
              }),
            ],
          }),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

describe("M6 contracts — Digital PDF Provenance Reader (M6.1)", () => {
  it("extracts coordinates, raw snippets, and computes 8/12 -> 66.7% from digital PDFs", async () => {
    const pdf = buildTextPdf([["Attendance 8/12 students on 2026-11-18"]]);
    const res = await extractDigitalPdfProvenance({ buffer: pdf, fileSizeBytes: pdf.byteLength });
    expect(res.textRuns).toBeGreaterThan(0);
    expect(res.requiresOcrFallback).toBe(false);
    expect(res.ocrRequired).toBe(false);
    expect(res.pageCount).toBe(1);
    expect(res.metrics.length).toBeGreaterThan(0);
    expect(res.metrics[0]).toMatchObject({
      numerator: 8,
      denominator: 12,
      percent: 66.7,
    });
    expect(res.metrics[0]!.provenance.page).toBe(1);
    expect(res.metrics[0]!.provenance.x).toBeGreaterThanOrEqual(0);
    expect(res.metrics[0]!.provenance.y).toBeGreaterThanOrEqual(0);
    expect(res.metrics[0]!.provenance.rawSnippet).toContain("8/12");
    expect(res.detectedDates.map(d => d.isoDate)).toContain("2026-11-18");
  });

  it("normalizes Arabic-Indic numerals (٨/١٢ and ٨ من أصل ١٢) while preserving rawSnippet", async () => {
    const res = await extractDigitalPdfProvenance({
      snippet: "حضر ٨ من أصل ١٢ طالبة في ورشة القراءة بتاريخ ٢٠٢٦-١١-١٨",
    });
    expect(res.requiresOcrFallback).toBe(false);
    expect(res.metrics[0]).toMatchObject({
      key: "attendance_ratio",
      numerator: 8,
      denominator: 12,
      percent: 66.7,
    });
    expect(res.metrics[0]!.provenance.rawSnippet).toContain("٨ من أصل ١٢");
    expect(res.detectedDates.map(d => d.isoDate)).toContain("2026-11-18");
  });

  it("flags cross-page numeric conflicts rather than silently overwriting", async () => {
    const pdf = buildTextPdf([
      ["Attendance 8/12 students"],
      ["Attendance 10/12 students"],
    ]);
    const res = await extractDigitalPdfProvenance({ buffer: pdf, fileSizeBytes: pdf.byteLength });
    expect(res.conflicts.length).toBeGreaterThan(0);
    expect(res.metrics[0]!.conflicts?.length).toBeGreaterThan(0);
  });

  it("returns honest scanned PDF fallback with zero hallucinated provenance tokens when textRuns === 0", async () => {
    const scanned = buildImageOnlyPdf();
    const res = await extractDigitalPdfProvenance({ buffer: scanned, fileSizeBytes: scanned.byteLength });
    expect(res.textRuns).toBe(0);
    expect(res.requiresOcrFallback).toBe(true);
    expect(res.ocrRequired).toBe(true);
    expect(res.manualFallback).toBe(true);
    expect(res.provenanceTokens).toEqual([]);
    expect(res.metrics).toEqual([]);
  });

  it("rejects non-PDF, corrupt/truncated PDF, and oversized >16 MiB payloads cleanly", async () => {
    await expect(
      extractDigitalPdfProvenance({ buffer: Buffer.from("not a pdf"), fileSizeBytes: 9 }),
    ).rejects.toThrow(PdfImportValidationError);

    await expect(
      extractDigitalPdfProvenance({ buffer: Buffer.from("%PDF-1.7\n%corrupt-truncated"), fileSizeBytes: 27 }),
    ).rejects.toThrow(PdfImportValidationError);

    await expect(
      extractDigitalPdfProvenance({
        buffer: Buffer.from("%PDF-1.7"),
        fileSizeBytes: MAX_PDF_IMPORT_BYTES + 1,
      }),
    ).rejects.toThrow(ResourceLimitError);
  });

  it("splits multiline snippet input on newlines before sanitizing each line", async () => {
    const res = await extractDigitalPdfProvenance({
      snippet: "حضور 8/12\nالمجموع 10/12",
    });
    expect(res.textRuns).toBe(2);
    expect(res.snippets.map(s => s.rawSnippet)).toEqual(["حضور 8/12", "المجموع 10/12"]);
    expect(res.provenanceTokens.map(p => p.rawSnippet)).toEqual(["حضور 8/12", "المجموع 10/12"]);
  });
});

describe("M6 contracts — XLSX & PPTX Structured Exporters (M6.2)", () => {
  it("neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and sets RTL in XLSX", async () => {
    expect(sanitizeSpreadsheetFormulaCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeSpreadsheetFormulaCell("  +1+1")).toBe("'  +1+1");
    expect(sanitizeSpreadsheetFormulaCell("-SUM(A1:A2)")).toBe("'-SUM(A1:A2)");
    expect(sanitizeSpreadsheetFormulaCell("@A1")).toBe("'@A1");
    expect(sanitizeSpreadsheetFormulaCell("\t=1")).toBe("'\t=1");

    const xlsx = await exportStructuredXlsx({
      title: "تحليل الدرجات",
      kind: "grade-analysis",
      columns: [
        { header: "الاسم", key: "name" },
        { header: "الدرجة", key: "score" },
        { header: "ملاحظة", key: "note" },
      ],
      rows: [
        { name: "طالبة ١", score: 18, note: "=CMD|'calc'" },
        { name: "طالبة ٢", score: 20, note: "+HYPERLINK()" },
      ],
    });

    const zip = await JSZip.loadAsync(xlsx.buffer, { checkCRC32: true });
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    const sharedStringsXml = zip.file("xl/sharedStrings.xml") ? await zip.file("xl/sharedStrings.xml")!.async("string") : "";
    const combinedText = plainXml(`${sheetXml}\n${sharedStringsXml}`);
    expect(sheetXml).toContain('rightToLeft="1"');
    expect(sheetXml).not.toContain("<f>");
    expect(combinedText).toContain("'=CMD|'calc'");
    expect(combinedText).toContain("'+HYPERLINK()");
    expect(combinedText).not.toMatch(/#REF!|#DIV\/0!|#VALUE!/);
  });

  it("rejects XLSX exports exceeding 5000 rows with ResourceLimitError (413)", async () => {
    const rows = Array.from({ length: MAX_XLSX_ROWS + 1 }, (_, i) => ({ item: `row-${i}`, value: i }));
    await expect(exportStructuredXlsx({ title: "كبير", rows })).rejects.toThrow(ResourceLimitError);
  });

  it("generates RTL PPTX and strictly strips trainerAnswerKey & answer-key slides, bullets, and notes across slides and notesSlides XML", async () => {
    const pptx = await exportStructuredPptx({
      title: "حقيبة تدريبية للمتدربين",
      kind: "TRN-DECK",
      trainerAnswerKey: "SECRET_TRAINER_ANSWER_42",
      answerKey: "SECRET_KEY_99",
      slides: [
        {
          title: "الجلسة الأولى: أهداف الورشة",
          bullets: [
            "التعرف على المعايير",
            "مفتاح الإجابة: الفقرة ب",
            "نموذج إجابة المدرب: الفقرة ج",
            "إجابة نموذجية: الفقرة د",
            "answerKey: LEAK_BULLET_ANSWER_KEY",
            "تطبيق عملي",
          ],
          notes: "ملاحظة عامة للمدرب\nمفتاح الإجابة: الفقرة أ\nنموذج إجابة المدرب: د\nanswerKey: LEAK_NOTES_ANSWER_KEY\nإجابة نموذجية: هـ",
          imageDataUrl: tinyPngDataUrl(),
        },
        { title: "مفتاح الإجابة للمدرب", bullets: ["SECRET_SLIDE_ANSWER"], isAnswerKey: true },
        { title: "ملاحظات المدرب الخاصة", bullets: ["SECRET_TRAINER_ONLY"], trainerOnly: true },
        { title: "إجابة نموذجية للنشاط", bullets: ["SECRET_AR_TITLE_KEY"] },
      ],
    });

    const zip = await JSZip.loadAsync(pptx.buffer, { checkCRC32: true });
    const slideFiles = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    const notesFiles = Object.keys(zip.files).filter(n => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n));
    expect(slideFiles).toHaveLength(2); // Cover + 1 non-trainer slide
    const allSlideXml = (await Promise.all(slideFiles.map(f => zip.file(f)!.async("string")))).join("\n");
    const allNotesXml = (await Promise.all(notesFiles.map(f => zip.file(f)!.async("string")))).join("\n");
    const combinedXml = `${allSlideXml}\n${allNotesXml}`;

    expect(combinedXml).toContain("التعرف على المعايير");
    expect(combinedXml).toContain("ملاحظة عامة للمدرب");
    for (const forbidden of [
      "SECRET_TRAINER_ANSWER_42",
      "SECRET_KEY_99",
      "SECRET_SLIDE_ANSWER",
      "SECRET_TRAINER_ONLY",
      "SECRET_AR_TITLE_KEY",
      "LEAK_BULLET_ANSWER_KEY",
      "LEAK_NOTES_ANSWER_KEY",
      "مفتاح الإجابة",
      "نموذج إجابة المدرب",
      "إجابة نموذجية",
      "answerKey",
    ]) {
      expect(combinedXml).not.toContain(forbidden);
    }
  });
});

describe("M6 contracts — Report Assistant, AI Separation, Ordering & Ministry Guard (M6.3)", () => {
  it("distinguishes workshop plan from execution report and keeps unmeasured impact as 'لم يُقَس'", async () => {
    const plan = await prepareAssistantDraft(1, {
      promptText: "نخطط لورشة قراءة الأسبوع القادم",
      manualFallback: true,
    });
    expect(plan.documentKind).toBe("workshop_plan");
    expect(plan.templateId).toBe("workshop-plan");
    expect(plan.fields.impact).toBe(UNMEASURED_IMPACT_LABEL);
    expect(plan.impactStatus).toBe("unmeasured");

    const exec = await prepareAssistantDraft(1, {
      promptText: "نفّذنا ورشة قراءة لطالبات الصف السادس",
      manualFallback: true,
    });
    expect(exec.documentKind).toBe("execution_report");
    expect(exec.templateId).toBe("workshop-report");
    expect(exec.fields.impact).toBe(UNMEASURED_IMPACT_LABEL);
    expect(exec.missingQuestions.some(q => q.key === "executionDate")).toBe(true);
  });

  it("strips prior school names, student names, and signatures in inspireTemplate", async () => {
    const rawRef = "تقرير مدرسة الرواد السابقة، الطالبة رهف السالم، توقيع المديرة: نورة القحطاني، الجوال ٠٥٥١٢٣٤٥٦٧";
    const stripped = stripReportAssistantPii(rawRef);
    expect(stripped.summary.strippedCount).toBeGreaterThan(0);
    expect(stripped.sanitized).not.toContain("الرواد السابقة");
    expect(stripped.sanitized).not.toContain("رهف السالم");
    expect(stripped.sanitized).not.toContain("نورة القحطاني");
    expect(stripped.sanitized).not.toContain("٠٥٥١٢٣٤٥٦٧");

    const inspired = await inspireTemplateFromReference(1, {
      referenceText: rawRef,
      targetTopic: "ورشة قراءة",
      manualFallback: true,
    });
    const serialized = JSON.stringify(inspired.proposal);
    expect(serialized).not.toContain("مدرسة الرواد السابقة");
    expect(serialized).not.toContain("رهف السالم");
    expect(serialized).not.toContain("نورة القحطاني");
  });

  it("recovers gracefully to manualFallback on simulated 429 and 503 outages", async () => {
    const r429 = await prepareAssistantDraft(1, { promptText: "نفّذنا ورشة قراءة", simulateError: "429" });
    expect(r429.manualFallback).toBe(true);
    expect(r429.aiMode).toBe("manual");
    expect(r429.warningAr).toContain("429");

    const r503 = await prepareAssistantDraft(1, { promptText: "نفّذنا ورشة قراءة", simulateError: "503" });
    expect(r503.manualFallback).toBe(true);
    expect(r503.aiMode).toBe("manual");
    expect(r503.warningAr).toContain("503");
  });

  it("preserves school DOCX tables/headers when filling form fields", async () => {
    const templateDocx = await buildSampleSchoolDocx();
    const filled = await fillSchoolFormFromDocx({
      docxBase64: templateDocx.toString("base64"),
      fields: {
        subject: "ورشة قراءة",
        executionDate: "2026-11-18",
        summary: "تنفيذ ورشة قراءة تفاعلية",
      },
    });
    expect(filled.templatePreserved).toBe(true);
    expect(filled.validation.valid).toBe(true);
    expect(filled.validation.nativeTables).toBe(1);
    const outZip = await JSZip.loadAsync(Buffer.from(filled.filledDocxBase64, "base64"));
    const xml = await outZip.file("word/document.xml")!.async("string");
    expect(xml).toContain("ورشة قراءة");
    expect(xml).toContain("2026-11-18");
    const check = await validateDocxStructure(Buffer.from(filled.filledDocxBase64, "base64"), { expectTableHeader: true, expectCantSplit: true });
    expect(check.valid).toBe(true);
  });

  it("enforces strict 2-phase confirmation in transferDataWithConfirmation", async () => {
    const res = await transferDataWithConfirmation(1, {
      snippet: "حضر 8 من أصل 12 طالباً",
      confirmApply: false,
    });
    expect(res.requiresConfirmation).toBe(true);
    expect(res.applied).toBe(false);
    expect(res.provenance.metrics[0]?.percent).toBe(66.7);
  });

  it("rejects 'معتمد من الوزارة' and 'معتمد من وزارة التعليم' in normalizeReportIdentity and assistant (including audience, impactNote, referenceReportText) and maps malformed reportIdentity to BAD_REQUEST", async () => {
    expect(hasForbiddenMinistryClaim("تقرير معتمد من الوزارة")).toBe(true);
    expect(hasForbiddenMinistryClaim("تقرير معتمد من وزارة التعليم")).toBe(true);
    expect(() =>
      normalizeReportIdentity({
        version: REPORT_IDENTITY_VERSION,
        schoolName: "معتمد من وزارة التعليم",
      }),
    ).toThrow(/معتمد من الوزارة/);

    const caller = reportAssistantRouter.createCaller({
      user: { id: 1, openId: "u1", name: "معلم", role: "user" } as any,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    await expect(
      caller.prepareDraft({ promptText: "ورشة قراءة", audience: "معتمد من الوزارة" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.prepareDraft({ promptText: "ورشة قراءة", impactNote: "معتمد من وزارة التعليم" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.prepareDraft({ promptText: "ورشة قراءة", referenceReportText: "تقرير معتمد من الوزارة" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.prepareDraft({ promptText: "ورشة قراءة", reportIdentity: { version: "99" } }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const piiClean = await caller.prepareDraft({
      promptText: "نفّذنا ورشة قراءة",
      audience: "الطالب خالد، الجوال 0551234567",
      impactNote: "توقيع: أحمد العلي، تحسن الأداء",
      manualFallback: true,
    });
    expect(String(piiClean.fields.audience)).not.toContain("خالد");
    expect(String(piiClean.fields.audience)).not.toContain("0551234567");
    expect(String(piiClean.fields.impact)).not.toContain("أحمد العلي");
  });

  it("strips colon-prefixed school names and 'التوقيع:' without double-bracketing [[...]] and remains idempotent", () => {
    const raw = "المدرسة: المتميزة الأهلية\nاسم المدرسة: الثانوية الأولى\nالتوقيع: أحمد العلي\nمدير المدرسة: سعد الشهراني";
    const first = stripReportAssistantPii(raw);
    expect(first.sanitized).not.toContain("المتميزة الأهلية");
    expect(first.sanitized).not.toContain("الثانوية الأولى");
    expect(first.sanitized).not.toContain("أحمد العلي");
    expect(first.sanitized).not.toContain("سعد الشهراني");
    expect(first.sanitized).not.toContain("[[");
    expect(first.sanitized).not.toContain("]]");
    expect(first.sanitized).toContain("[اسم مدرسة سابقة محجوب]");
    expect(first.sanitized).toContain("[توقيع سابق محجوب]");
    expect(first.summary.categories).toEqual(expect.arrayContaining(["school_name", "signature"]));

    const second = stripReportAssistantPii(first.sanitized);
    expect(second.sanitized).toBe(first.sanitized);
    expect(second.summary.strippedCount).toBe(0);
  });

  it("preserves swapped evidenceAssetIds ordering in projectReportDocument and projectReportSnapshot", () => {
    const draft = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: "workshop-report",
      templateVersionId: "workshop-report@1",
      themeId: "classic",
      fontFamily: "Cairo",
      fields: { summary: "ورشة قراءة" },
      evidenceAssetIds: [20, 10],
      fieldDefinitions: REPORT_TEMPLATE_DEFINITIONS["workshop-report"].fields,
    };
    const assets = [
      { id: 10, title: "صورة ١", kind: "file" },
      { id: 20, title: "صورة ٢", kind: "file" },
    ];
    const model = projectReportDocument({ reportDraft: draft, assets });
    expect(model.evidence.map(a => a.id)).toEqual([20, 10]);

    const pub = projectReportSnapshot({
      kind: "report",
      work: { title: "ورشة قراءة" },
      reportDraft: draft,
      assets,
    });
    expect(pub?.evidence.map(e => e.title)).toEqual(["صورة ٢", "صورة ١"]);
  });
});

describe("M6 contracts — Smart Evidence URL Safety & M5b Follow-ups (M6.4 & M6.5)", () => {
  it("blocks unsafe URL schemes and flags unreachable/local hosts", async () => {
    await expect(checkSmartEvidenceUrlSafety("javascript:alert(1)")).rejects.toThrow();
    const localRes = await checkSmartEvidenceUrlSafety("http://invalid.local/not-found");
    expect(localRes.reachable).toBe(false);
    expect(localRes.valid).toBe(false);
  });

  it("sanitizes Arabic-Indic digits and colonless single/multi-word student mentions while preserving non-PII Arabic prose", () => {
    const res = sanitizeStudentPiiText(
      "الطالب محمد الأحمد هويته ١٠٩٨٧٦٥٤٣٢ وجواله ٠٥٥١٢٣٤٥٦٧ وولي الأمر سعد الدوسري",
    );
    expect(res.hadPii).toBe(true);
    expect(res.sanitized).not.toContain("محمد الأحمد");
    expect(res.sanitized).not.toContain("١٠٩٨٧٦٥٤٣٢");
    expect(res.sanitized).not.toContain("٠٥٥١٢٣٤٥٦٧");
    expect(res.sanitized).not.toContain("سعد الدوسري");

    const singleStudent = sanitizeStudentPiiText("الطالب خالد، تم تكريمه");
    expect(singleStudent.hadPii).toBe(true);
    expect(singleStudent.sanitized).not.toContain("خالد");

    const singleGuardian = sanitizeStudentPiiText("ولي الأمر فهد، تم التواصل معه");
    expect(singleGuardian.hadPii).toBe(true);
    expect(singleGuardian.sanitized).not.toContain("فهد");

    const nonPii1 = sanitizeStudentPiiText("حضور الطالب في الصف الثالث الابتدائي");
    expect(nonPii1.hadPii).toBe(false);
    expect(nonPii1.sanitized).toBe("حضور الطالب في الصف الثالث الابتدائي");

    const nonPii2 = sanitizeStudentPiiText("مشاركة الطالب أثناء الحصة");
    expect(nonPii2.hadPii).toBe(false);
    expect(nonPii2.sanitized).toBe("مشاركة الطالب أثناء الحصة");
  });

  it("keeps coveredStandards at 0 when smartEvidence.commitLink uses role='supporting_material'", async () => {
    const teacherSeed = OFFICIAL_SAUDI_STANDARD_SEEDS.find(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId && s.version === TEACHER_PERFORMANCE_MODEL.version,
    )!;
    const directSupportingMatrix = buildSmartEvidenceCoverage({
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      standards: [
        {
          id: 501,
          standardKey: teacherSeed.standardKey,
          version: TEACHER_PERFORMANCE_MODEL.version,
          title: teacherSeed.title,
          data: { packId: teacherSeed.packId, weightPercent: teacherSeed.weightPercent },
        },
      ],
      assets: [{ id: 800, title: "ورقة عمل مساندة", kind: "text" }],
      links: [{ assetId: 800, standardVersionId: 501, role: "supporting_material", note: "مادة مساندة" }],
    });
    expect(directSupportingMatrix.coveredStandards).toBe(0);
    expect(directSupportingMatrix.weightedCoveragePercent).toBe(0);

    const insertedLinks: Array<Record<string, unknown>> = [];
    const makeChain = (rows: unknown[]) => {
      const chain: any = {
        innerJoin: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        for: () => Promise.resolve(rows),
        then: (resolveFn: (v: unknown) => void, rejectFn?: (e: unknown) => void) =>
          Promise.resolve(rows).then(resolveFn, rejectFn),
      };
      return chain;
    };
    const assetRow = {
      id: 800,
      creatorUserId: 2,
      ownerType: "personal",
      ownerUserId: 2,
      ownerOrganizationId: null,
      kind: "text",
      title: "مادة مساندة",
      mimeType: null,
      fileSize: null,
      externalUrl: null,
      metadata: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    };
    const fakeDb: any = {
      select: (fields?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          if (table === assets) {
            return makeChain(
              fields && "asset" in fields
                ? [{ asset: assetRow, intentState: null, intentTombstonedAt: null, scanCompletedAt: null, scanEngineVersion: null }]
                : [assetRow],
            );
          }
          if (table === standardVersions) {
            return makeChain([
              {
                id: 501,
                standardKey: teacherSeed.standardKey,
                version: TEACHER_PERFORMANCE_MODEL.version,
                title: teacherSeed.title,
                data: { packId: teacherSeed.packId, weightPercent: teacherSeed.weightPercent },
                isActive: true,
              },
            ]);
          }
          if (table === assetStandardLinks) return makeChain(insertedLinks);
          if (table === memberships || table === shareGrants) return makeChain([]);
          return makeChain([]);
        },
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === assetStandardLinks) insertedLinks.push(vals);
          return Promise.resolve([{ insertId: 1 }]);
        },
      }),
      transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
    };

    mockGetDb.mockResolvedValue(fakeDb);
    try {
      const callerCtx = { user: { id: 2, openId: "u2", name: "معلم", role: "user" } as any, req: { ip: "127.0.0.1" } as any, res: {} as any };
      const se = smartEvidenceRouter.createCaller(callerCtx);
      const stds = standardsRouter.createCaller(callerCtx);

      const commitRes = await se.commitLink({
        assetId: 800,
        standardVersionId: 501,
        role: "supporting_material",
        note: "مادة مساندة مرتبطة",
      });
      expect(commitRes.countsAsExecutionProof).toBe(false);
      expect(commitRes.observedAt).toBeNull();

      const matrix = await stds.coverageMatrix({ packId: TEACHER_PERFORMANCE_MODEL.packId });
      expect(matrix.coveredStandards).toBe(0);
      expect(insertedLinks).toHaveLength(0);
    } finally {
      mockGetDb.mockResolvedValue(null);
    }
  });

  it("guards template-history rollback buttons & handler on assignmentBlocked in WorkReportEditor.tsx", () => {
    const editorSrc = readFileSync(resolve("client/src/pages/WorkReportEditor.tsx"), "utf8");
    expect(editorSrc).toContain("if (!session || !isCurrent(session) || conflict.current || assignmentBlocked) return;");
    expect(editorSrc).toMatch(/disabled=\{assignmentBlocked \|\| rollbackTemplateMutation\.isPending\}/);
    expect(editorSrc).toMatch(/disabled=\{assignmentBlocked \|\| rollbackTemplateMutation\.isPending \|\| saveState === "conflict"\}/);
  });

  it("mounts dedicated bounded body parsers before trpcBodyParser for M6 payload routes", () => {
    const serverIndex = readFileSync(resolve("server/_core/index.ts"), "utf8");
    expect(serverIndex).toContain('app.use("/api/trpc/domain.pdfImport.extractProvenance", pdfImportTrpcBodyParser)');
    expect(serverIndex).toContain('app.use("/api/trpc/domain.reportAssistant.prepareDraft", pdfImportTrpcBodyParser)');
    expect(serverIndex).toContain('app.use("/api/trpc/domain.reportAssistant.fillSchoolForm", pdfImportTrpcBodyParser)');
    expect(serverIndex).toContain('app.use("/api/trpc/domain.reportAssistant.transferData", pdfImportTrpcBodyParser)');
    expect(serverIndex).toContain('app.use("/api/trpc/domain.export.pptx", exportPptxTrpcBodyParser)');
  });
});

describe("M6 Iteration 3 contracts — Holistic Supporting-Material Isolation, PPTX Normalization, Arabic Grammar PII & Ministry-Claim Guards", () => {
  it("blocks supporting_material assets in standards.linkAsset, smartEvidence.commitLink, and rejectAndAttachManual, and enforces read-time defense-in-depth", async () => {
    expect(isSupportingMaterialAssetMetadata({ materialRole: "supporting_material" })).toBe(true);
    expect(isSupportingMaterialAssetMetadata({ countsAsExecutionProof: false })).toBe(true);
    expect(isSupportingMaterialAssetMetadata({ text: "عادي" })).toBe(false);
    expect(isSupportingMaterialAssetMetadata(null)).toBe(false);

    const teacherSeed = OFFICIAL_SAUDI_STANDARD_SEEDS.find(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId && s.version === TEACHER_PERFORMANCE_MODEL.version,
    )!;
    const insertedLinks: Array<Record<string, unknown>> = [];
    const supportingAssetRow = {
      id: 801,
      creatorUserId: 2,
      ownerType: "personal",
      ownerUserId: 2,
      ownerOrganizationId: null,
      kind: "text",
      title: "مادة مساندة مستقبلية",
      mimeType: null,
      fileSize: null,
      externalUrl: null,
      metadata: { text: "خطة مستقبلية", materialRole: "supporting_material", countsAsExecutionProof: false },
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    };
    const legacySeededLinks = [
      {
        assetId: 801,
        standardVersionId: 501,
        note: "رابط قديم لمادة مساندة",
        verificationStatus: "verified",
        verifiedByName: "مراجع",
        verifiedAt: new Date(),
        observedAt: null,
      },
    ];
    const makeChain = (rows: unknown[]) => {
      const chain: any = {
        innerJoin: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        for: () => Promise.resolve(rows),
        then: (resolveFn: (v: unknown) => void, rejectFn?: (e: unknown) => void) =>
          Promise.resolve(rows).then(resolveFn, rejectFn),
      };
      return chain;
    };
    const fakeDb: any = {
      select: (fields?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          if (table === assets) {
            return makeChain(
              fields && "asset" in fields
                ? [{ asset: supportingAssetRow, intentState: null, intentTombstonedAt: null, scanCompletedAt: null, scanEngineVersion: null }]
                : [supportingAssetRow],
            );
          }
          if (table === standardVersions) {
            return makeChain([
              {
                id: 501,
                standardKey: teacherSeed.standardKey,
                version: TEACHER_PERFORMANCE_MODEL.version,
                title: teacherSeed.title,
                data: { packId: teacherSeed.packId, weightPercent: teacherSeed.weightPercent },
                isActive: true,
              },
            ]);
          }
          if (table === users) return makeChain([{ id: 2 }]);
          if (table === assetStandardLinks) return makeChain(legacySeededLinks);
          if (table === memberships || table === shareGrants) return makeChain([]);
          return makeChain([]);
        },
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === assetStandardLinks) insertedLinks.push(vals);
          return Promise.resolve([{ insertId: 1 }]);
        },
      }),
      transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
    };

    mockGetDb.mockResolvedValue(fakeDb);
    try {
      const callerCtx = { user: { id: 2, openId: "u2", name: "معلم", role: "user" } as any, req: { ip: "127.0.0.1" } as any, res: {} as any };
      const se = smartEvidenceRouter.createCaller(callerCtx);
      const stds = standardsRouter.createCaller(callerCtx);

      await expect(
        stds.linkAsset({ assetId: 801, standardVersionId: 501 }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      await expect(
        se.commitLink({ assetId: 801, standardVersionId: 501, role: "execution_proof" }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      await expect(
        se.rejectAndAttachManual({ assetId: 801, standardVersionId: 501, role: "execution_proof" }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      expect(insertedLinks).toHaveLength(0);

      // Even with a pre-existing legacy asset_standard_links row, read-time defense-in-depth yields 0 coverage
      const matrix = await stds.coverageMatrix({ packId: TEACHER_PERFORMANCE_MODEL.packId });
      expect(matrix.coveredStandards).toBe(0);
      expect(matrix.verifiedStandards).toBe(0);
      expect(matrix.weightedCoveragePercent).toBe(0);
    } finally {
      mockGetDb.mockResolvedValue(null);
    }
  });

  it("normalizes and strips all Arabic/English PPTX answer-key variants across all XML entries while preserving 'ملاحظة عامة للمدرب'", async () => {
    expect(normalizePptxAnswerKeyText("مِفْتَـــاحُ\u200F الإِجَابَةِ")).toBe("مفتاح الاجابه");
    expect(scrubAnswerKeyLines("الجلسة الأولى\nنموذج الإجابة")).toBe("الجلسة الأولى");

    const pptx = await exportStructuredPptx({
      title: "حقيبة تدريبية للمتدربين",
      subtitle: "نموذج الإجابة: سري\nمحتوى العرض",
      schoolName: "دليل المدرب: سري\nالمدرسة الأولى",
      presenter: "إجابات نموذجية\nأحمد",
      filename: "مفتاح الإجابة",
      kind: "TRN-DECK",
      slides: [
        {
          title: "الجلسة الأولى",
          bullets: [
            "دليل المعلم الإرشادي",
            "نموذج الإجابة: فقرة ١",
            "نموذج الاجابه: فقرة ٢",
            "نموذج المدرب: فقرة ٣",
            "إجابة المدرب: فقرة ٤",
            "إجابات نموذجية: فقرة ٥",
            "الإجابات النموذجية: فقرة ٦",
            "حلول نموذجية: فقرة ٧",
            "مفتاح الاجابه: فقرة ٨",
            "مِفْتَاحُ الإِجَابَةِ: فقرة ٩",
            "مفتـــاح الإجابـة: فقرة ١٠",
            "مفتاح\u200F الإجابة: فقرة ١١",
          ],
          notes: "ملاحظة عامة للمدرب\nنموذج الإجابة: ج\nإجابات نموذجية: د\nللمدرب فقط: سري",
        },
        {
          title: "ملخص المتدرب",
          bullets: [
            "نقطة سليمة للمتدرب\nAnswer-Key: SECRET_DASH\nSECRET_AFTER_KEY_BODY",
          ],
        },
        { title: "نموذج الإجابة للوحدة", bullets: ["LEAK_AR_VARIANT_TITLE_1"] },
        { title: "الإجابات النموذجية", bullets: ["LEAK_AR_VARIANT_TITLE_2"] },
        { title: "دليل المدرب", bullets: ["LEAK_AR_VARIANT_TITLE_3"] },
      ],
    });

    expect(pptx.filename).toBe("sers-presentation.pptx");
    const zip = await JSZip.loadAsync(pptx.buffer, { checkCRC32: true });
    const allXmlNames = Object.keys(zip.files).filter(n => /\.xml$/i.test(n) && !zip.files[n]?.dir);
    expect(allXmlNames.length).toBeGreaterThan(2);

    const allDecodedText = (
      await Promise.all(allXmlNames.map(async name => decodeXmlEntities(await zip.file(name)!.async("string"))))
    ).join("\n");

    expect(allDecodedText).toContain("حقيبة تدريبية للمتدربين");
    expect(allDecodedText).toContain("دليل المعلم الإرشادي");
    expect(allDecodedText).toContain("نقطة سليمة للمتدرب");
    expect(allDecodedText).toContain("ملاحظة عامة للمدرب");

    for (const leak of [
      "LEAK_AR_VARIANT_TITLE_1",
      "LEAK_AR_VARIANT_TITLE_2",
      "LEAK_AR_VARIANT_TITLE_3",
      "SECRET_DASH",
      "SECRET_AFTER_KEY_BODY",
      "فقرة ١",
      "فقرة ٢",
      "فقرة ٣",
      "فقرة ٤",
      "فقرة ٥",
      "فقرة ٦",
      "فقرة ٧",
      "فقرة ٨",
      "فقرة ٩",
      "فقرة ١٠",
      "فقرة ١١",
      "نموذج الإجابة",
      "إجابات نموذجية",
      "حلول نموذجية",
      "دليل المدرب",
      "للمدرب فقط",
    ]) {
      expect(allDecodedText).not.toContain(leak);
    }
  });

  it("enforces Arabic grammar-aware student PII redaction without false positives on definite educational prose", () => {
    const mustRedact = [
      { input: "الطالب خالد، تم تكريمه", forbidden: ["خالد"] },
      { input: "ولي الأمر فهد، تم التواصل معه", forbidden: ["فهد"] },
      { input: "الطالبة سارة، حصلت على تقدير ممتاز", forbidden: ["سارة"] },
      { input: "الطالب محمد الأحمد", forbidden: ["محمد الأحمد"] },
      { input: "ولي الأمر سعد بن فهد الدوسري", forbidden: ["سعد", "الدوسري"] },
      { input: "وولي الأمر سعد الدوسري", forbidden: ["سعد الدوسري"] },
      { input: "الطالب عبد الله العتيبي", forbidden: ["عبد الله", "العتيبي"] },
      { input: "الطّالب خالِد", forbidden: ["خالِد"] },
      { input: "للطالب خالد", forbidden: ["خالد"] },
      { input: "الطالب: محمد الأحمد", forbidden: ["محمد الأحمد"] },
      { input: "الطالبة العنود الدوسري", forbidden: ["العنود", "الدوسري"] },
      { input: "الطالب الوليد العتيبي", forbidden: ["الوليد", "العتيبي"] },
    ];
    for (const tc of mustRedact) {
      const res = sanitizeStudentPiiText(tc.input);
      expect(res.hadPii, tc.input).toBe(true);
      for (const token of tc.forbidden) {
        expect(res.sanitized, tc.input).not.toContain(token);
      }
      expect(res.sanitized, tc.input).toContain("[بيانات طالب محجوبة]");
    }

    const mustPreserve = [
      "حضور الطالب في الصف الثالث الابتدائي",
      "مشاركة الطالب أثناء الحصة",
      "تفاعل المتعلم حول النشاط",
      "توجيه الطالب نحو القراءة",
      "أداء الطالب الدراسي خلال الفصل",
      "مستوى الطالب التحصيلي ممتاز",
      "تحفيز الطالب المبدع في الصف",
      "تقدير ولي الأمر الكريم للدور التربوي",
      "تقييم الطالب المستمر",
      "دعم الطالب المتعثر دراسياً",
      "أبدى الطالب تفاعلاً ملحوظاً",
      "حضور ولي الأمر مهم لمتابعة التقدم",
      "اسم الطالب الكامل",
    ];
    for (const prose of mustPreserve) {
      const res = sanitizeStudentPiiText(prose);
      expect(res.hadPii, prose).toBe(false);
      expect(res.sanitized, prose).toBe(prose);
    }
  });

  it("strips colonless 'المدرسة ...' without stray 'ال' prefix, preserves 'التوقيع الإلكتروني', and counts step-4 redactions", () => {
    const school = stripReportAssistantPii("المدرسة المتميزة الأهلية");
    expect(school.sanitized).toBe("[اسم مدرسة سابقة محجوب]");
    expect(school.sanitized).not.toContain("ال[");
    expect(stripReportAssistantPii(school.sanitized).summary.strippedCount).toBe(0);

    const elecSig = stripReportAssistantPii("التوقيع الإلكتروني معتمد للنظام الداخلي");
    expect(elecSig.sanitized).toBe("التوقيع الإلكتروني معتمد للنظام الداخلي");
    expect(elecSig.summary.strippedCount).toBe(0);

    const namedSig = stripReportAssistantPii("توقيع المديرة نورة القحطاني");
    expect(namedSig.sanitized).toBe("[توقيع سابق محجوب]");
    expect(namedSig.sanitized).not.toContain("نورة القحطاني");

    const step4Phone = stripReportAssistantPii("للتواصل +1-555-234-5678");
    expect(step4Phone.sanitized).toContain("[بيانات حساسة محجوبة]");
    expect(step4Phone.summary.strippedCount).toBeGreaterThan(0);
  });

  it("canonicalizes ministry-claim checks and guards all 5 reportAssistant endpoints holistically", async () => {
    for (const forbiddenClaim of [
      "خطة معتمدة من الوزارة",
      "تقرير معتمد\u200F من الوزارة",
      "معتـمد من الوزارة",
      "مُعْتَمَدٌ مِنَ الوِزَارَةِ",
      "معتمد لدى وزارة التعليم",
      "المعتمدة من وزاره التعليم",
    ]) {
      expect(hasForbiddenMinistryClaim(forbiddenClaim), forbiddenClaim).toBe(true);
    }
    for (const permitted of [
      "وزارة التعليم",
      "شعار وزارة التعليم",
      "النظام المعتمد من إدارة المدرسة",
    ]) {
      expect(hasForbiddenMinistryClaim(permitted), permitted).toBe(false);
    }

    const caller = reportAssistantRouter.createCaller({
      user: { id: 1, openId: "u1", name: "معلم", role: "user" } as any,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    await expect(
      caller.prepareDraft({ promptText: "ورشة", executionDate: "معتمد من الوزارة" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.prepareDraft({ promptText: "ورشة", pdfTextSnippet: "معتـمد من الوزارة" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const pdfWithMinistryClaim = buildUnicodePdfWithText("معتمد من الوزارة");
    await expect(
      caller.prepareDraft({ promptText: "ورشة", pdfBase64: pdfWithMinistryClaim.toString("base64") }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const pdfWithPii = buildUnicodePdfWithText("الطالب خالد", "0551234567 8/12");
    const pdfPiiCleaned = await caller.transferData({
      pdfBase64: pdfWithPii.toString("base64"),
      confirmApply: false,
    });
    expect(pdfPiiCleaned.provenance.textRuns).toBeGreaterThan(0);
    expect(JSON.stringify(pdfPiiCleaned.provenance)).not.toContain("خالد");
    expect(JSON.stringify(pdfPiiCleaned.provenance)).not.toContain("0551234567");

    const dateClean = await caller.prepareDraft({
      promptText: "نفّذنا ورشة قراءة",
      executionDate: "الطالب خالد 0551234567",
      manualFallback: true,
    });
    expect(String(dateClean.fields.workshopDate ?? "")).not.toContain("خالد");
    expect(String(dateClean.fields.workshopDate ?? "")).not.toContain("0551234567");

    const sampleDocx = await buildSampleSchoolDocx();
    await expect(
      caller.fillSchoolForm({
        docxBase64: sampleDocx.toString("base64"),
        fields: { "معتمد من الوزارة": "تأكيد" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const filledKeyClean = await caller.fillSchoolForm({
      docxBase64: sampleDocx.toString("base64"),
      fields: { "الطالب خالد": "ملخص سليم" },
    });
    expect(JSON.stringify(filledKeyClean.mappedFields)).not.toContain("خالد");

    await expect(
      caller.transferData({
        snippet: "ورشة معتمد من الوزارة\nحضور 8/12",
        confirmApply: false,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.transferData({
        snippet: "ورشة معتمدة\u200F من الوزارة\nحضور 8/12",
        confirmedItemIds: ["attendance_ratio"],
        confirmApply: true,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.transferData({
        snippet: "حضور 8/12",
        overrides: { "معتمد من الوزارة": "8/12" },
        confirmedItemIds: ["attendance_ratio"],
        confirmApply: true,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const transferPhase1 = await caller.transferData({
      snippet: "الطالب خالد 0551234567 حضور 8/12",
      confirmApply: false,
    });
    expect(JSON.stringify(transferPhase1.provenance)).not.toContain("خالد");
    expect(JSON.stringify(transferPhase1.provenance)).not.toContain("0551234567");

    const transferPhase2 = await caller.transferData({
      snippet: "الطالب خالد 0551234567 حضور 8/12",
      overrides: { attendance_ratio: "الطالبة سارة 0551234567" },
      confirmedItemIds: ["attendance_ratio"],
      confirmApply: true,
    });
    expect(JSON.stringify(transferPhase2.proposedFields)).not.toContain("خالد");
    expect(JSON.stringify(transferPhase2.proposedFields)).not.toContain("سارة");
    expect(JSON.stringify(transferPhase2.proposedFields)).not.toContain("0551234567");

    await expect(
      caller.inspireTemplate({ referenceText: "خطة معتمدة من الوزارة", targetTopic: "ورشة" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.manualDraft({
        promptText: "ورشة",
        executionDate: "معتـمد من الوزارة",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.manualDraft({
        promptText: "ورشة",
        fieldsOverride: { "معتمد من الوزارة": "قيمة" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.manualDraft({
        promptText: "ورشة",
        createWork: { title: "تقرير معتمد من الوزارة", ownerType: "personal" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("blocks PPTX proclitic/plural/facilitator answer keys while preserving benign trainer/teacher/student phrases", async () => {
    const pptx = await exportStructuredPptx({
      title: "حقيبة تدريبية للمتدربين",
      kind: "TRN-DECK",
      slides: [
        {
          title: "الجلسة التدريبية",
          bullets: [
            "ملاحظة عامة للمدرب",
            "دليل المعلم الإرشادي",
            "إجابة الطالب على النشاط",
            "ونموذج الإجابة: سري_WAW_NAMOOTHAJ",
            "للإجابة النموذجية: سري_LAM_IJABA",
            "ومفتاح الإجابة: سري_WAW_MIFTAH",
            "ودليل المدرب: سري_WAW_DALEEL",
            "بإجابة نموذجية: سري_BA_IJABA",
            "دليل المدربين: سري_MODARREBEEN",
            "نموذج المدربين: سري_NAMOOTHAJ_MODARREBEEN",
            "Facilitator Guide: سري_FACILITATOR_GUIDE",
            "Facilitator Only: سري_FACILITATOR_ONLY",
          ],
          notes: "ملاحظة عامة للمدرب\nللمدربين فقط: سري_NOTES_MODARREBEEN",
        },
      ],
    });

    const zip = await JSZip.loadAsync(pptx.buffer, { checkCRC32: true });
    const allXmlNames = Object.keys(zip.files).filter(n => /\.xml$/i.test(n) && !zip.files[n]?.dir);
    const allDecodedText = (
      await Promise.all(allXmlNames.map(async name => decodeXmlEntities(await zip.file(name)!.async("string"))))
    ).join("\n");

    expect(allDecodedText).toContain("ملاحظة عامة للمدرب");
    expect(allDecodedText).toContain("دليل المعلم الإرشادي");
    expect(allDecodedText).toContain("حقيبة تدريبية للمتدربين");
    expect(allDecodedText).toContain("إجابة الطالب على النشاط");

    for (const leak of [
      "سري_WAW_NAMOOTHAJ",
      "سري_LAM_IJABA",
      "سري_WAW_MIFTAH",
      "سري_WAW_DALEEL",
      "سري_BA_IJABA",
      "سري_MODARREBEEN",
      "سري_NAMOOTHAJ_MODARREBEEN",
      "سري_FACILITATOR_GUIDE",
      "سري_FACILITATOR_ONLY",
      "سري_NOTES_MODARREBEEN",
    ]) {
      expect(allDecodedText).not.toContain(leak);
    }
  });

  it("rejects split-line PDF ministry claims and intervening connectors while allowing school-level approval", async () => {
    for (const claim of [
      "معتمد من قبل الوزارة",
      "معتمد من قِبل وزارة التعليم",
      "معتمد رسمياً من الوزارة",
      "معتمد من: الوزارة",
      "معتمد من طرف الوزارة",
    ]) {
      expect(hasForbiddenMinistryClaim(claim), claim).toBe(true);
    }
    for (const allowed of [
      "وزارة التعليم",
      "المعتمد من إدارة المدرسة",
      "التقرير المعتمد رسمياً من إدارة المدرسة",
    ]) {
      expect(hasForbiddenMinistryClaim(allowed), allowed).toBe(false);
    }

    const caller = reportAssistantRouter.createCaller({
      user: { id: 1, openId: "u1", name: "معلم", role: "user" } as any,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });
    const splitLinePdf = buildMultiLineUnicodePdf("تقرير معتمد", "من الوزارة");

    await expect(
      caller.transferData({
        pdfBase64: splitLinePdf.toString("base64"),
        confirmApply: false,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.transferData({
        pdfBase64: splitLinePdf.toString("base64"),
        confirmedItemIds: ["attendance_ratio"],
        confirmApply: true,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.prepareDraft({
        promptText: "ورشة",
        pdfBase64: splitLinePdf.toString("base64"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("handles indefinite educational prose, 'والطالب' spans, definite/homograph names, and prepositional school/role PII", () => {
    const indefiniteMustPreserve = [
      "تقييم الطالب مستمر خلال العام",
      "الطالب نشيط ومثابر في الفصل",
      "الطالب مجتهد في أداء واجباته",
      "الطالب نفسه أبدى رغبة في المشاركة",
      "حضور الطالبة حصة الرياضيات الأولى",
    ];
    for (const prose of indefiniteMustPreserve) {
      const res = sanitizeStudentPiiText(prose);
      expect(res.hadPii, prose).toBe(false);
      expect(res.sanitized, prose).toBe(prose);
    }

    const dualRedacted = sanitizeStudentPiiText("الطالب خالد والطالب فهد حصلا على جائزة");
    expect(dualRedacted.hadPii).toBe(true);
    expect(dualRedacted.sanitized).not.toContain("خالد");
    expect(dualRedacted.sanitized).not.toContain("فهد");
    expect(dualRedacted.sanitized).toContain("حصلا على جائزة");

    for (const tc of [
      { input: "الطالب الزبير الدوسري", forbidden: ["الزبير", "الدوسري"] },
      { input: "الطالبة الجازي العتيبي", forbidden: ["الجازي", "العتيبي"] },
      { input: "الطالبة الدانة القحطاني", forbidden: ["الدانة", "القحطاني"] },
      { input: "الطالبة حصة بنت سلطان الدوسري", forbidden: ["حصة", "سلطان", "الدوسري"] },
    ]) {
      const res = sanitizeStudentPiiText(tc.input);
      expect(res.hadPii, tc.input).toBe(true);
      for (const word of tc.forbidden) {
        expect(res.sanitized, tc.input).not.toContain(word);
      }
      expect(res.sanitized, tc.input).toContain("[بيانات طالب محجوبة]");
    }

    const prepSchool = stripReportAssistantPii("نفذنا الورشة بمدرسة الرواد الأهلية");
    expect(prepSchool.sanitized).toBe("نفذنا الورشة [اسم مدرسة سابقة محجوب]");
    expect(prepSchool.summary.strippedCount).toBeGreaterThan(0);
    expect(stripReportAssistantPii(prepSchool.sanitized).summary.strippedCount).toBe(0);

    const deputySig = stripReportAssistantPii("توقيع الوكيل سعد العتيبي");
    expect(deputySig.sanitized).toBe("[توقيع سابق محجوب]");
    expect(deputySig.summary.strippedCount).toBeGreaterThan(0);
  });

  it("coerces supporting_material work_asset_links to role='supporting_material' and observedAt=null", async () => {
    const insertedWorkLinks: Array<Record<string, unknown>> = [];
    const updatedWorkLinks: Array<Record<string, unknown>> = [];
    let existingLinks: Array<Record<string, unknown>> = [];
    const makeChain = (rows: any[]) => {
      const chain: any = {
        from: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        for: () => Promise.resolve(rows),
        then: (resolve: (v: any) => void) => resolve(rows),
      };
      return chain;
    };
    const fakeDb = {
      select: () => ({
        from: (table: unknown) => {
          if (table === users) return makeChain([{ id: 2 }]);
          if (table === workItems) {
            return makeChain([
              {
                id: 300,
                type: "report",
                ownerType: "personal",
                ownerUserId: 2,
                ownerOrganizationId: null,
                assignmentId: null,
                status: "draft",
                deletedAt: null,
                metadata: null,
              },
            ]);
          }
          if (table === assets) {
            return makeChain([
              {
                id: 820,
                ownerType: "personal",
                ownerUserId: 2,
                ownerOrganizationId: null,
                deletedAt: null,
                metadata: { materialRole: "supporting_material", countsAsExecutionProof: false },
              },
            ]);
          }
          if (table === workAssetLinks) return makeChain(existingLinks);
          return makeChain([]);
        },
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === workAssetLinks) insertedWorkLinks.push(vals);
          return Promise.resolve([{ insertId: 1 }]);
        },
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => {
            if (table === workAssetLinks) updatedWorkLinks.push(vals);
            return Promise.resolve([{ affectedRows: 1 }]);
          },
        }),
      }),
      transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
    };

    mockGetDb.mockResolvedValue(fakeDb);
    try {
      const res = await linkAssetToWorkForUser(2, {
        workItemId: 300,
        assetId: 820,
        role: "execution_proof",
        observedAt: new Date("2026-11-20T00:00:00Z"),
      });
      expect(res?.role).toBe("supporting_material");
      expect(insertedWorkLinks).toHaveLength(1);
      expect(insertedWorkLinks[0]?.role).toBe("supporting_material");
      expect(insertedWorkLinks[0]?.observedAt).toBeNull();

      existingLinks = [
        {
          id: 12,
          workItemId: 300,
          assetId: 820,
          role: "execution_proof",
          caption: null,
          observedAt: new Date("2026-11-20T00:00:00Z"),
          verificationStatus: "pending_review",
        },
      ];
      const updatedRes = await linkAssetToWorkForUser(2, {
        workItemId: 300,
        assetId: 820,
        role: "execution_proof",
      });
      expect(updatedRes?.role).toBe("supporting_material");
      expect(updatedWorkLinks).toHaveLength(1);
      expect(updatedWorkLinks[0]?.role).toBe("supporting_material");
      expect(updatedWorkLinks[0]?.observedAt).toBeNull();
    } finally {
      mockGetDb.mockResolvedValue(null);
    }
  });
});

describe("M6 Iteration 5 contracts — Homograph PII Matrix, PPTX Structural Boundaries & Ministry/Signature Hardening", () => {
  it("redacts homograph and personal given-name PII matrices while preserving subjects, ordinals, prose prepositions, and end-of-clause mentions", async () => {
    const mustRedact: Array<{ input: string; forbidden: string[]; preserve?: string[] }> = [
      { input: "الطالبة حصة الدوسري", forbidden: ["حصة", "الدوسري"] },
      { input: "الطالبة حصة العتيبي", forbidden: ["حصة", "العتيبي"] },
      { input: "الطالب سعيد القحطاني", forbidden: ["سعيد", "القحطاني"] },
      { input: "الطالب سعيد الغامدي", forbidden: ["سعيد", "الغامدي"] },
      { input: "الطالبة سعيدة الزهراني", forbidden: ["سعيدة", "الزهراني"] },
      { input: "الطالبة أمل الدوسري", forbidden: ["أمل", "الدوسري"] },
      { input: "الطالبة امل الدوسري", forbidden: ["امل", "الدوسري"] },
      { input: "الطالب فرح الغامدي", forbidden: ["فرح", "الغامدي"] },
      { input: "الطالبة نور القحطاني", forbidden: ["نور", "القحطاني"] },
      { input: "الطالب صالح العتيبي", forbidden: ["صالح", "العتيبي"] },
      { input: "الطالب عادل الحربي", forbidden: ["عادل", "الحربي"] },
      { input: "الطالب سالم السبيعي", forbidden: ["سالم", "السبيعي"] },
      { input: "الطالب كريم الشمري", forbidden: ["كريم", "الشمري"] },
      { input: "الطالب مبارك الشهراني", forbidden: ["مبارك", "الشهراني"] },
      { input: "الطالب منصور المطيري", forbidden: ["منصور", "المطيري"] },
      { input: "الطالب ناجح العنزي", forbidden: ["ناجح", "العنزي"] },
      { input: "الطالب بدر المالكي", forbidden: ["بدر", "المالكي"] },
      { input: "الطالبة نجاح الجهني", forbidden: ["نجاح", "الجهني"] },
      { input: "الطالبة رجاء البقمي", forbidden: ["رجاء", "البقمي"] },
      { input: "الطالبة هدى السالم", forbidden: ["هدى", "السالم"] },
      { input: "الطالبة إيمان الأحمد", forbidden: ["إيمان", "الأحمد"] },
      { input: "الطالبة ايمان السالم", forbidden: ["ايمان", "السالم"] },
      { input: "الطالبة حصة بنت سلطان الدوسري", forbidden: ["حصة", "سلطان", "الدوسري"] },
      { input: "الطالب سعيد بن مبارك الغامدي", forbidden: ["سعيد", "مبارك", "الغامدي"] },
      { input: "الطالب الزبير الدوسري", forbidden: ["الزبير", "الدوسري"] },
      { input: "الطالبة الجازي العتيبي", forbidden: ["الجازي", "العتيبي"] },
      { input: "الطالبة الدانة القحطاني", forbidden: ["الدانة", "القحطاني"] },
      { input: "الطالبة العنود الدوسري", forbidden: ["العنود", "الدوسري"] },
      { input: "الطالبة البندري العتيبي", forbidden: ["البندري", "العتيبي"] },
      { input: "الطالبة الجوهرة القحطاني", forbidden: ["الجوهرة", "القحطاني"] },
      { input: "الطالب الوليد الغامدي", forbidden: ["الوليد", "الغامدي"] },
      { input: "الطالب باسم الدوسري", forbidden: ["باسم", "الدوسري"] },
      { input: "الطالب بشار العتيبي", forbidden: ["بشار", "العتيبي"] },
      { input: "الطالب بشير الغامدي", forbidden: ["بشير", "الغامدي"] },
      { input: "الطالب كمال الحربي", forbidden: ["كمال", "الحربي"] },
      { input: "الطالب لطيف القحطاني", forbidden: ["لطيف", "القحطاني"] },
      { input: "الطالب: سعيد القحطاني؛ حضور ممتاز", forbidden: ["سعيد", "القحطاني"], preserve: ["حضور ممتاز"] },
    ];

    for (const tc of mustRedact) {
      const res = sanitizeStudentPiiText(tc.input);
      expect(res.hadPii, tc.input).toBe(true);
      expect(res.sanitized, tc.input).toContain("[بيانات طالب محجوبة]");
      for (const word of tc.forbidden) {
        expect(res.sanitized, tc.input).not.toContain(word);
      }
      for (const keep of tc.preserve ?? []) {
        expect(res.sanitized, tc.input).toContain(keep);
      }
    }

    const mustPreserve = [
      "حضور الطالبة حصة الرياضيات الأولى",
      "حضور الطالبة حصة العلوم التطبيقية",
      "حضور الطالبة حصة النشاط الإثرائية",
      "حضور الطالبة حصة الرياضيات الاولى",
      "حضور الطالبة حصة النشاط الاثرائية",
      "الطالب سعيد بمشاركته الفاعلة",
      "الطالبة سعيدة بالنتيجة",
      "الطالب فرح بالإنجاز",
      "الطالب ناجح في الاختبار",
      "الطالب صالح للعمل الجماعي",
      "الطالب كريم الأخلاق",
      "الطالبة أمل في التفوق",
      "الطالب سعيد أم غاب؟",
      "الطالب سعيد.",
      "الطالبة سعيدة، تم تكريمها",
      "تقييم الطالب مستمر خلال العام",
      "الطالب نشيط ومثابر في الفصل",
      "الطالب نفسه أبدى رغبة في المشاركة",
    ];
    for (const prose of mustPreserve) {
      const res = sanitizeStudentPiiText(prose);
      expect(res.hadPii, prose).toBe(false);
      expect(res.sanitized, prose).toBe(prose);
    }

    const caller = reportAssistantRouter.createCaller({
      user: { id: 1, openId: "u1", name: "معلم", role: "user" } as any,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });
    const draft = await caller.prepareDraft({
      promptText: "ورشة قراءة بمشاركة الطالبة حصة الدوسري والطالب سعيد القحطاني",
      manualFallback: true,
    });
    expect(draft.piiStripSummary.strippedCount).toBeGreaterThan(0);
    const summaryText = String(draft.fields.summary ?? "");
    expect(summaryText).not.toContain("حصة الدوسري");
    expect(summaryText).not.toContain("سعيد القحطاني");
  });

  it("blocks adversarial PPTX answer-key boundaries, ZW/dash/numeral/XML tricks, and hardens ministry claims & dash signatures while preserving benign prose", async () => {
    const secretCases = [
      { line: "نسخة للمدرب: سر_1", secret: "سر_1" },
      { line: "ملحق للمدربين: سر_2", secret: "سر_2" },
      { line: "نموذج الإجابة—سر_3", secret: "سر_3" },
      { line: "نموذج الإجابة–سر_4", secret: "سر_4" },
      { line: "نموذج الإجابة1: سر_5", secret: "سر_5" },
      { line: "نموذج الإجابة١: سر_6", secret: "سر_6" },
      { line: "نموذج الإجابةv1: سر_7", secret: "سر_7" },
      { line: "answer\u200BKey: سر_8", secret: "سر_8" },
      { line: "answerkey: سر_9", secret: "سر_9" },
      { line: "Answer Key—سر_10", secret: "سر_10" },
      { line: "•نموذج الإجابة• سر_11", secret: "سر_11" },
      { line: "نموذج الإجابة؟ سر_12", secret: "سر_12" },
      { line: "نموذج <الإجابة>: سر_13", secret: "سر_13" },
      { line: "وبالإجابة النموذجية: سر_14", secret: "سر_14" },
      { line: "دليل المدربة: سر_15", secret: "سر_15" },
      { line: "للمدربات فقط: سر_16", secret: "سر_16" },
      { line: "المدربون فقط: سر_17", secret: "سر_17" },
      { line: "نسخة خاصة بالمدرب: سر_18", secret: "سر_18" },
      { line: "ملحق الإجابات: سر_19", secret: "سر_19" },
    ];

    const benignPhrases = [
      "ملاحظة عامة للمدرب",
      "توجيهات عامة للمدرب أثناء التطبيق",
      "دليل المعلم الإرشادي",
      "دليل المعلم في القراءة السريعة",
      "حقيبة تدريبية للمتدربين",
      "إجابة الطالب على النشاط",
      "إجابة المتعلم عن السؤال الأول",
      "شرح المدرب للمفهوم",
      "شريحة إجابة الطالب",
      "قسم الحلول المقترحة",
      "نموذج تقييم المدرب",
    ];

    const pptx = await exportStructuredPptx({
      title: "حقيبة تدريبية للمتدربين",
      filename: "نموذج الإجابة—سر",
      kind: "TRN-DECK",
      slides: [
        {
          title: "محاور الورشة",
          bullets: [
            ...benignPhrases.slice(1),
            ...secretCases.slice(0, 10).map(c => c.line),
          ],
          notes: [
            "ملاحظة عامة للمدرب",
            ...secretCases.slice(10).map(c => c.line),
          ].join("\n"),
        },
      ],
    });

    expect(pptx.filename).toBe("sers-presentation.pptx");
    const zip = await JSZip.loadAsync(pptx.buffer, { checkCRC32: true });
    const allXmlNames = Object.keys(zip.files).filter(n => /\.xml$/i.test(n) && !zip.files[n]?.dir);
    const allDecodedText = (
      await Promise.all(allXmlNames.map(async name => decodeXmlEntities(await zip.file(name)!.async("string"))))
    ).join("\n");

    for (const phrase of benignPhrases) {
      expect(allDecodedText, phrase).toContain(phrase);
    }
    for (const tc of secretCases) {
      expect(allDecodedText, tc.line).not.toContain(tc.secret);
    }

    for (const claim of [
      "معتمد—من—الوزارة",
      "معتمد - من الوزارة",
      "تقريراً معتمداً من الوزارة",
      "معت\u00ADمد من الوزارة",
    ]) {
      expect(hasForbiddenMinistryClaim(claim), claim).toBe(true);
    }
    for (const allowed of [
      "المعتمد من إدارة المدرسة",
      "التقرير المعتمد من الإدارة، وزارة التعليم",
      "شعار وزارة التعليم",
    ]) {
      expect(hasForbiddenMinistryClaim(allowed), allowed).toBe(false);
    }

    const dashSig = stripReportAssistantPii("توقيع المديرة — نورة القحطاني");
    expect(dashSig.sanitized).toBe("[توقيع سابق محجوب]");
    expect(dashSig.sanitized).not.toContain("نورة القحطاني");

    const dashSchool = stripReportAssistantPii("مدرسة — الرواد الأهلية");
    expect(dashSchool.sanitized).toBe("[اسم مدرسة سابقة محجوب]");
    expect(dashSchool.sanitized).not.toContain("الرواد الأهلية");

    const zwSig = stripReportAssistantPii("توقيع\u200B المديرة: نورة القحطاني");
    expect(zwSig.sanitized).toBe("[توقيع سابق محجوب]");
  });
});

describe("M6 Iteration 6 contracts — Multi-line PPTX Truncation, Soft-Hyphen PII, ZW-as-Space & Homograph/Subject Refinements", () => {
  it("truncates multi-line PPTX bullets/notes from the first answer-key line onward and blocks ZW-as-space, attached-ta-marbuta, trainers', and teacher-solution variants", async () => {
    expect(scrubAnswerKeyLines("نموذج الإجابة\nسر_N11")).toBe("");
    expect(scrubAnswerKeyLines("نموذج الإجابة:\nس1: الإجابة ج_N13")).toBe("");
    expect(
      scrubAnswerKeyLines("ملاحظة عامة للمدرب\nنموذج الإجابة:\nس1: الإجابة ج\nس2: الإجابة د"),
    ).toBe("ملاحظة عامة للمدرب");
    expect(scrubAnswerKeyLines("ملاحظة عامة للمدرب\nنموذج\nالإجابة: سر_SPLIT")).toBe("ملاحظة عامة للمدرب");

    const secrets = [
      { line: "نموذج الإجابة\nسر_N11", leak: "سر_N11" },
      { line: "نموذج الإجابة: س1: أ\nسر_N12", leak: "سر_N12" },
      { line: "نموذج\u00ADالإجابة: سر_N01", leak: "سر_N01" },
      { line: "نموذج\u200Bالإجابة: سر_N01B", leak: "سر_N01B" },
      { line: "نموذج الإجابةأ: سر_N02", leak: "سر_N02" },
      { line: "trainers' guide: سر_N05", leak: "سر_N05" },
      { line: "instructors' key: سر_N05B", leak: "سر_N05B" },
      { line: "خاص بالمدرب: سر_N06", leak: "سر_N06" },
      { line: "خاصة بالمدرب: سر_N07", leak: "سر_N07" },
      { line: "إجابات المعلم: سر_N08", leak: "سر_N08" },
      { line: "حلول المعلم: سر_N09", leak: "سر_N09" },
    ];
    const benign = [
      "دليل المعلم الإرشادي",
      "دليل المعلم في القراءة السريعة",
      "ملاحظة عامة للمدرب",
      "حقيبة تدريبية للمتدربين",
    ];

    const pptx = await exportStructuredPptx({
      title: "حقيبة تدريبية للمتدربين",
      kind: "TRN-DECK",
      slides: [
        {
          title: "الجلسة الأولى",
          bullets: [...benign.slice(0, 2), ...secrets.map(s => s.line)],
          notes: "نموذج الإجابة:\nس1: الإجابة ج_N13",
        },
        {
          title: "الجلسة الثانية",
          bullets: ["تطبيق عملي"],
          notes: "ملاحظة عامة للمدرب\nنموذج الإجابة:\nس1: الإجابة ج_N14",
        },
      ],
    });

    const zip = await JSZip.loadAsync(pptx.buffer, { checkCRC32: true });
    const allXmlNames = Object.keys(zip.files).filter(n => /\.xml$/i.test(n) && !zip.files[n]?.dir);
    const allDecodedText = (
      await Promise.all(allXmlNames.map(async name => decodeXmlEntities(await zip.file(name)!.async("string"))))
    ).join("\n");

    for (const phrase of benign) {
      expect(allDecodedText, phrase).toContain(phrase);
    }
    for (const tc of secrets) {
      expect(allDecodedText, tc.line).not.toContain(tc.leak);
    }
    expect(allDecodedText).not.toContain("الإجابة ج_N13");
    expect(allDecodedText).not.toContain("الإجابة ج_N14");
  });

  it("handles soft-hyphen/Mongolian vowel separator in sanitizeStudentPiiText, redacts 'بدور'/'حسن'/'صادق'/'راضي' with surnames, and preserves benign subject/character prose", () => {
    const mustRedact: Array<{ input: string; forbidden: string[] }> = [
      { input: "الطالبة حص\u00ADة الدوسري", forbidden: ["حصة", "\u00ADة", "الدوسري"] },
      { input: "الطالب خال\u00ADد الدوسري", forbidden: ["خالد", "\u00ADد", "الدوسري"] },
      { input: "ال\u00ADطالب سعيد القحطاني", forbidden: ["سعيد", "القحطاني", "ال\u00ADطالب"] },
      { input: "ال\u180Eطالب سعيد القحطاني", forbidden: ["سعيد", "القحطاني"] },
      { input: "ال\u00ADطالب: سعيد القحطاني", forbidden: ["سعيد", "القحطاني"] },
      { input: "الطالبة بدور الدوسري", forbidden: ["بدور", "الدوسري"] },
      { input: "الطالبة بدور بنت محمد الدوسري", forbidden: ["بدور", "محمد", "الدوسري"] },
      { input: "الطالب حسن القحطاني", forbidden: ["حسن", "القحطاني"] },
      { input: "الطالب صادق الدوسري", forbidden: ["صادق", "الدوسري"] },
      { input: "الطالب راضي الغامدي", forbidden: ["راضي", "الغامدي"] },
    ];
    for (const tc of mustRedact) {
      const res = sanitizeStudentPiiText(tc.input);
      expect(res.hadPii, tc.input).toBe(true);
      expect(res.sanitized, tc.input).toBe("[بيانات طالب محجوبة]");
      for (const frag of tc.forbidden) {
        expect(res.sanitized, tc.input).not.toContain(frag);
      }
    }

    const mustPreserve = [
      "الطالبة بدور.",
      "الطالبة بدور في النشاط",
      "حضور الطالبة حصة البرمجة",
      "حضور الطالبة حصة الدراسات الإسلامية",
      "حضور الطالبة حصة التفكير الناقد",
      "حضور الطالبة حصة الهندسة",
      "حضور الطالبة حصة الجبر",
      "حضور الطالبة حصة الإحصاء",
      "حضور الطالبة حصة الإملاء",
      "الطالب حسن السلوك",
      "الطالب حسن الأداء",
      "الطالب حسن الخلق",
      "الطالب حسن الأخلاق",
      "الطالب صادق في قوله",
      "الطالب راضي عن مستواه",
    ];
    for (const prose of mustPreserve) {
      const res = sanitizeStudentPiiText(prose);
      expect(res.hadPii, prose).toBe(false);
      expect(res.sanitized, prose).toBe(prose);
    }
  });
});

describe("M6 Iteration 7 contracts — PPTX Bullet-Array Truncation, Teacher-Only Keys, Spaced ZW/SHY PII & Subject/كمال Refinements", () => {
  it("truncates PPTX item.bullets array at the first answer-key bullet or split boundary and blocks teacher-only phrasings while preserving benign prose", async () => {
    const pptx = await exportStructuredPptx({
      title: "حقيبة تدريبية للمتدربين",
      kind: "TRN-DECK",
      slides: [
        {
          title: "اختبار اقتطاع مصفوفة النقاط",
          bullets: [
            "نقطة تمهيدية للمتدرب",
            "نموذج الإجابة:",
            "س1: الإجابة الصحيحة ج_ARRAY_LEAK",
            "نقطة لاحقة_AFTER_LEAK",
          ],
        },
        {
          title: "اختبار اقتطاع سطر داخل النقطة مع نقطة لاحقة",
          bullets: [
            "مقدمة آمنة\nنموذج الإجابة:\nس1: سر_MULTILINE_HEAD",
            "س2: سر_AFTER_MULTILINE_ARRAY_LEAK",
          ],
        },
        {
          title: "اختبار انقسام العنوان بين نقطتين متجاورتين",
          bullets: [
            "تمهيد آمن",
            "نموذج",
            "الإجابة:",
            "س1: سر_SPLIT_ADJACENT_LEAK",
          ],
        },
        {
          title: "عبارات المعلم المحظورة مقابل السليمة",
          bullets: [
            "دليل المعلم الإرشادي",
            "دليل المعلم في القراءة السريعة",
            "ملاحظة عامة للمدرب",
            "إجابة الطالب على النشاط",
            "خاص بالمعلم: سر_TEACHER_1",
            "خاصة بالمعلم: سر_TEACHER_2",
            "خاص للمعلم: سر_TEACHER_3",
            "للمعلم فقط: سر_TEACHER_4",
            "المعلم فقط: سر_TEACHER_5",
          ],
        },
      ],
    });

    const zip = await JSZip.loadAsync(pptx.buffer, { checkCRC32: true });
    const allXmlNames = Object.keys(zip.files).filter(n => /\.xml$/i.test(n) && !zip.files[n]?.dir);
    const allDecodedText = (
      await Promise.all(allXmlNames.map(async name => decodeXmlEntities(await zip.file(name)!.async("string"))))
    ).join("\n");

    for (const keep of [
      "نقطة تمهيدية للمتدرب",
      "مقدمة آمنة",
      "تمهيد آمن",
      "دليل المعلم الإرشادي",
      "دليل المعلم في القراءة السريعة",
      "ملاحظة عامة للمدرب",
      "حقيبة تدريبية للمتدربين",
      "إجابة الطالب على النشاط",
    ]) {
      expect(allDecodedText, keep).toContain(keep);
    }

    for (const leak of [
      "ARRAY_LEAK",
      "AFTER_LEAK",
      "سر_MULTILINE_HEAD",
      "سر_AFTER_MULTILINE_ARRAY_LEAK",
      "سر_SPLIT_ADJACENT_LEAK",
      "سر_TEACHER_1",
      "سر_TEACHER_2",
      "سر_TEACHER_3",
      "سر_TEACHER_4",
      "سر_TEACHER_5",
      "خاص بالمعلم",
      "خاصة بالمعلم",
      "خاص للمعلم",
      "للمعلم فقط",
      "المعلم فقط",
    ]) {
      expect(allDecodedText, leak).not.toContain(leak);
    }
  });

  it("handles space-delimited zero-width/SHY tokens, 'التجويد'/'الخط' subject exclusions, and 'كمال' homograph in sanitizeStudentPiiText", () => {
    const mustRedact: Array<{ input: string; forbidden: string[] }> = [
      { input: "الطالبة حصة \u00AD الدوسري", forbidden: ["حصة", "الدوسري"] },
      { input: "الطالبة \u200B سارة الدوسري", forbidden: ["سارة", "الدوسري"] },
      { input: "الطالب كمال الحربي", forbidden: ["كمال", "الحربي"] },
    ];
    for (const tc of mustRedact) {
      const res = sanitizeStudentPiiText(tc.input);
      expect(res.hadPii, tc.input).toBe(true);
      expect(res.sanitized, tc.input).toBe("[بيانات طالب محجوبة]");
      for (const frag of tc.forbidden) {
        expect(res.sanitized, tc.input).not.toContain(frag);
      }
    }

    const mustPreserve = [
      "حضور الطالبة حصة التجويد",
      "حضور الطالبة حصة الخط",
      "حضور الطالبة \u00AD حصة التجويد",
      "الطالب كمال في أدائه",
    ];
    for (const prose of mustPreserve) {
      const res = sanitizeStudentPiiText(prose);
      expect(res.hadPii, prose).toBe(false);
      expect(res.sanitized, prose).toBe(prose);
    }
  });
});

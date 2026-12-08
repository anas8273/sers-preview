import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { appRouter } from "./root-router";
import { studioInputSchemas } from "./studio-router";
import { exportStudioDocx } from "./studio-docx-exporter";
import { evaluateAiDataPolicy } from "./ai-data-policy";
import { canonicalizeOnlineExamQuestions } from "./online-exam-admission";
import { adaptNafsQuestionsToOnlineExam } from "../shared/nafs-exam-adapter";
import {
  getReportTemplate,
  normalizeReportDraft,
  REPORT_TEMPLATE_DEFINITIONS,
} from "../shared/report-projection";
import {
  analyzeGradeRows,
  normalizeArabicDigits,
  parseDelimitedRowsLocally,
  parseXlsxRowsLocally,
} from "../client/src/lib/browser-xlsx-parser";

describe("Wave 4 P0-1: Studio PDF/Image Media Schemas & KG Weekly Plan", () => {
  const validPdf = "data:application/pdf;base64,JVBERi0xLjQK";
  const validImg = "data:image/png;base64,iVBORw0KGgo=";
  const invalidPdf = "data:text/html;base64,PGh0bWw+";

  it("accepts pdfDataUrl and imageDataUrl across all 4 studio schemas and rejects invalid mime types", () => {
    expect(
      studioInputSchemas.lessonPlanInputSchema.safeParse({
        subject: "لغتي",
        grade: "الروضة الثالثة",
        stage: "رياض أطفال",
        topic: "وحدة صحتي وسلامتي",
        framework: "kg-weekly",
        pdfDataUrl: validPdf,
        imageDataUrl: validImg,
      }).success,
    ).toBe(true);

    expect(
      studioInputSchemas.worksheetInputSchema.safeParse({
        subject: "الرياضيات",
        grade: "الخامس",
        topic: "الكسور المتكافئة",
        pdfDataUrl: validPdf,
        imageDataUrl: validImg,
      }).success,
    ).toBe(true);

    expect(
      studioInputSchemas.slidesInputSchema.safeParse({
        subject: "العلوم",
        grade: "السادس",
        topic: "الخلية النباتية",
        pdfDataUrl: validPdf,
      }).success,
    ).toBe(true);

    expect(
      studioInputSchemas.nafsDrillInputSchema.safeParse({
        subject: "الرياضيات",
        grade: "السادس",
        topic: "النسبة والتناسب",
        pdfDataUrl: validPdf,
      }).success,
    ).toBe(true);

    expect(
      studioInputSchemas.worksheetInputSchema.safeParse({
        subject: "الرياضيات",
        grade: "الخامس",
        topic: "الكسور",
        pdfDataUrl: invalidPdf,
      }).success,
    ).toBe(false);
  });

  it("preserves large pdfDataUrl in evaluateAiDataPolicy without failing prepared_input_too_large", () => {
    const largePdf = `data:application/pdf;base64,${"A".repeat(200_000)}`;
    const decision = evaluateAiDataPolicy("generateLessonPlan", {
      subject: "الرياضيات",
      grade: "الخامس",
      topic: "الكسور",
      pdfDataUrl: largePdf,
    });
    expect(decision.allowed).toBe(true);
    expect((decision.sanitizedInput as Record<string, string>).pdfDataUrl).toBe(largePdf);
  });
});

describe("Wave 4 P0-4: Direct Arabic RTL Word (.docx) Export", () => {
  it("registers studio.exportDocx on appRouter and generates a valid RTL DOCX ZIP archive", async () => {
    const procs = Object.keys((appRouter as any)._def.procedures);
    expect(procs).toContain("studio.exportDocx");

    const exported = await exportStudioDocx({
      title: "تحضير درس الكسور المتكافئة",
      subtitle: "الرياضيات — الصف الخامس الابتدائي",
      schoolName: "مدرسة التميز النموذجية",
      sections: [
        {
          heading: "التهيئة والأهداف",
          paragraphs: ["تهيئة بصرية باستخدام نماذج الكسور."],
          bullets: ["أن يميز الطالب الكسور المتكافئة.", "أن يكتب كسراً مكافئاً لكسر معطى."],
          table: {
            headers: ["المرحلة", "المدة"],
            rows: [["التهيئة", "5 دقائق"], ["الشرح", "15 دقيقة"]],
          },
        },
      ],
    });

    expect(exported.mimeType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(exported.filename).toMatch(/\.docx$/);

    const zip = await JSZip.loadAsync(Buffer.from(exported.base64, "base64"));
    const docXml = await zip.file("word/document.xml")?.async("string");
    expect(docXml).toBeTruthy();
    expect(docXml).toContain("تحضير درس الكسور المتكافئة");
    expect(docXml).toContain("التهيئة والأهداف");
    expect(docXml).toContain("w:bidi");
  });
});

describe("Wave 4 P0-2: NAFES/TIMSS to OnlineExam Adapter", () => {
  it("adapts mixed AI drill questions into canonicalizeOnlineExamQuestions-compliant questions", () => {
    const adapted = adaptNafsQuestionsToOnlineExam([
      {
        number: 1,
        type: "mcq",
        stem: "ما الكسر المكافئ لـ 1/2؟",
        options: ["أ) 2/4", "ب) 1/3", "ج) 3/4", "د) 1/5"],
        correctAnswer: "أ",
        marks: 2,
      },
      {
        number: 2,
        type: "tf",
        stem: "العدد 7 عدد أولي",
        correctAnswer: "صح",
        marks: 1,
      },
      {
        number: 3,
        type: "short",
        stem: "أكمل: ناتج 6 × 7 يساوي ...",
        correctAnswer: "42",
        marks: 2,
      },
      {
        number: 4,
        type: "mcq",
        stem: "", // empty stem should be skipped
        options: ["أ", "ب"],
      },
    ]);

    expect(adapted).toHaveLength(3);
    expect(adapted.map(q => q.id)).toEqual(["q-1", "q-2", "q-3"]);
    expect(adapted[0].type).toBe("multiple-choice");
    expect(adapted[0].correctIndex).toBe(0);
    expect(adapted[1].type).toBe("true-false");
    expect(adapted[1].correctAnswer).toBe("صح");
    expect(adapted[2].type).toBe("fill-blank");

    // Must pass server-side strict canonicalization without throwing
    const canonical = canonicalizeOnlineExamQuestions(adapted);
    expect(canonical).toHaveLength(3);
  });

  it("returns empty array for invalid or empty question lists", () => {
    expect(adaptNafsQuestionsToOnlineExam(null)).toEqual([]);
    expect(adaptNafsQuestionsToOnlineExam([])).toEqual([]);
  });
});

describe("Wave 4 P0-3: Browser-Local .xlsx & CSV Grade Analyzer", () => {
  it("parses an in-memory .xlsx archive with sharedStrings, Arabic-Indic digits, and absent entries", async () => {
    const zip = new JSZip();
    zip.file(
      "xl/sharedStrings.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>الرمز الطلابي</t></si>
        <si><t>الدرجة</t></si>
        <si><t>STU-01</t></si>
        <si><t>١٨</t></si>
        <si><t>STU-02</t></si>
        <si><t>٢٠</t></si>
        <si><t>STU-03</t></si>
        <si><t>١٠</t></si>
        <si><t>STU-04</t></si>
        <si><t>غائب</t></si>
      </sst>`,
    );
    zip.file(
      "xl/worksheets/sheet1.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
          <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row>
          <row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" t="s"><v>5</v></c></row>
          <row r="4"><c r="A4" t="s"><v>6</v></c><c r="B4" t="s"><v>7</v></c></row>
          <row r="5"><c r="A5" t="s"><v>8</v></c><c r="B5" t="s"><v>9</v></c></row>
        </sheetData>
      </worksheet>`,
    );

    const xlsxBytes = await zip.generateAsync({ type: "uint8array" });
    const rows = await parseXlsxRowsLocally(xlsxBytes);
    expect(rows).toHaveLength(5);

    const summary = analyzeGradeRows(rows, 20);
    expect(summary.count).toBe(3);
    expect(summary.excludedCount).toBe(1);
    expect(summary.mean).toBe(16);
    expect(summary.median).toBe(18);
    expect(summary.max).toBe(20);
    expect(summary.min).toBe(10);
    expect(summary.passRate).toBe(66.7);
    expect(summary.masteryTiers.find(t => t.key === "excellent")?.count).toBe(2);
    expect(summary.masteryTiers.find(t => t.key === "support")?.count).toBe(1);
  });

  it("handles CSV parsing, Arabic digits, and rejects empty inputs cleanly", () => {
    expect(normalizeArabicDigits("١٩٫٥")).toBe("19.5");
    const rows = parseDelimitedRowsLocally("الطالب,الدرجة\nSTU-1,١٥\nSTU-2,٢٠\nSTU-3,٠");
    const summary = analyzeGradeRows(rows, 20);
    expect(summary.count).toBe(3);
    expect(summary.min).toBe(0);
    expect(() => analyzeGradeRows([])).toThrow();
  });

  it("handles self-closing empty <c .../> Excel cells and Noor title banner rows without misdetecting serial numbers", async () => {
    const zip = new JSZip();
    zip.file(
      "xl/sharedStrings.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>كشف درجات طلاب الصف الخامس - نظام نور</t></si>
        <si><t>م</t></si>
        <si><t>اسم الطالب</t></si>
        <si><t>الدرجة</t></si>
        <si><t>STU-101</t></si>
        <si><t>STU-102</t></si>
      </sst>`,
    );
    zip.file(
      "xl/worksheets/sheet1.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c></row>
          <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c></row>
          <row r="3"><c r="A3" s="1"/><c r="B3" t="s"><v>4</v></c><c r="C3"><v>19</v></c></row>
          <row r="4"><c r="A4"><v>2</v></c><c r="B4" t="s"><v>5</v></c><c r="C4"><v>15</v></c></row>
        </sheetData>
      </worksheet>`,
    );

    const xlsxBytes = await zip.generateAsync({ type: "uint8array" });
    const rows = await parseXlsxRowsLocally(xlsxBytes);
    expect(rows[2]).toEqual(["", "STU-101", "19"]);

    const summary = analyzeGradeRows(rows, 20);
    expect(summary.detectedScoreColumn).toBe("الدرجة");
    expect(summary.detectedStudentColumn).toBe("اسم الطالب");
    expect(summary.count).toBe(2);
    expect(summary.mean).toBe(17);
    expect(summary.records.map(r => r.studentLabel)).toEqual(["STU-101", "STU-102"]);
  });
});

describe("Wave 4 Security & Print-Window Contracts", () => {
  it("never passes noopener to window.open before document.write and escapes fileName in FreeGradeAnalyzerWidget", () => {
    const printFiles = [
      "../client/src/components/FreeGradeAnalyzerWidget.tsx",
      "../client/src/pages/Modules/SupportModulesPage.tsx",
      "../client/src/pages/Modules/SpecialistModulesPage.tsx",
      "../client/src/pages/Modules/LeadershipOpsPage.tsx",
      "../client/src/pages/Modules/DiagnosticsModulesPage.tsx",
    ];
    for (const rel of printFiles) {
      const src = readFileSync(resolve(import.meta.dirname, rel), "utf8");
      expect(src).not.toMatch(/window\.open\(\s*["']["']\s*,\s*["']_blank["']\s*,\s*["'][^"']*noopener/i);
      expect(src).toContain(".opener = null");
    }
    const widgetSrc = readFileSync(
      resolve(import.meta.dirname, "../client/src/components/FreeGradeAnalyzerWidget.tsx"),
      "utf8",
    );
    expect(widgetSrc).toContain('esc(fileName || "إدخال مباشر")');
  });
});

describe("Wave 4 P1-1: PLC, Lesson Study & Action Research Templates", () => {
  it("registers plc-minutes, lesson-study, and action-research without breaking legacy templates", () => {
    for (const id of ["custom", "program-report", "plc-minutes", "lesson-study", "action-research"]) {
      expect(REPORT_TEMPLATE_DEFINITIONS[id]).toBeDefined();
      const tpl = getReportTemplate(id);
      expect(tpl.fields.length).toBeGreaterThanOrEqual(7);
    }

    const normalized = normalizeReportDraft({
      templateId: "plc-minutes",
      themeId: "classic",
      fontFamily: "Cairo",
      fields: {
        plcTitle: "مجتمع تعلم الرياضيات",
        focusSkill: "حل المسائل اللفظية",
        agreedInterventions: ["نمذجة الحل", "التدريب الموجه"],
      },
      evidenceAssetIds: [],
    });
    expect(normalized.templateId).toBe("plc-minutes");
    expect(normalized.fields.plcTitle).toBe("مجتمع تعلم الرياضيات");
  });
});

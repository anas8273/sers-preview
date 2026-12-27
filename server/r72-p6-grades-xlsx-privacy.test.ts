import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { analyzeGradeRows } from "../client/src/lib/browser-xlsx-parser";
import { buildRedactedGradeReportView } from "../shared/grade-analysis-redaction";
import { parseLocalGradeCsv } from "../shared/local-csv-helper";
import {
  analyzeDiagnosticPair,
  analyzeValidatedGradeSet,
  parseGradeScores,
} from "../shared/m7a-diagnostics-contracts";
import { exportStructuredXlsx } from "./xlsx-exporter";

describe("R7.2 P6.1–P6.4 Grade Analysis, XLSX Summary Contract & Small-Group Privacy", () => {
  it("P6-D1: aggregate XLSX for [0, 50, 75, 100, absent] has B5='56.3 (56.3%)' and ZERO bogus B8=1.67 row", async () => {
    const validated = analyzeValidatedGradeSet({
      maxScore: 100,
      rows: [
        { name: "طالب 1", score: 0 },
        { name: "طالب 2", score: 50 },
        { name: "طالب 3", score: 75 },
        { name: "طالب 4", score: 100 },
        { name: "طالب 5", score: null, status: "absent" },
      ],
    });
    expect(validated.valid).toBe(true);

    const view = buildRedactedGradeReportView(validated, "aggregate", {
      subject: "الرياضيات",
      grade: "الخامس",
    })!;
    expect(view.averageExact).toBe(56.25);
    expect(view.smallGroupRedacted).toBe(true);

    const exported = await exportStructuredXlsx({
      title: "تحليل الدرجات (من 100)",
      kind: "grade-analysis",
      columns: view.xlsxExport.columns,
      rows: view.xlsxExport.rows,
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exported.buffer);
    const ws = wb.worksheets[0]!;

    expect(ws.rowCount).toBe(7); // Header + 6 summary rows ONLY — NO row 8!
    expect(ws.getCell("B5").value).toBe("56.3 (56.3%)");
    expect(String(ws.getCell("C5").value)).toContain("56.25");
    expect(ws.getCell("A8").value).toBeNull();
    expect(ws.getCell("B8").value).toBeNull();
  });

  it("NEW-11: aggregate XLSX for >=5 learners appends ZERO bogus average over counts/bins, while diag-pair averages BOTH preScore & postScore", async () => {
    const fiveVal = analyzeValidatedGradeSet({
      maxScore: 100,
      rows: [
        { name: "طالب 1", score: 0 },
        { name: "طالب 2", score: 50 },
        { name: "طالب 3", score: 75 },
        { name: "طالب 4", score: 85 },
        { name: "طالب 5", score: 100 },
      ],
    });
    const view5 = buildRedactedGradeReportView(fiveVal, "aggregate")!;
    const xlsx5 = await exportStructuredXlsx({
      title: "تحليل 5 طلاب",
      kind: "grade-analysis",
      columns: view5.xlsxExport.columns,
      rows: view5.xlsxExport.rows,
    });
    const wb5 = new ExcelJS.Workbook();
    await wb5.xlsx.load(xlsx5.buffer);
    const ws5 = wb5.worksheets[0]!;
    // Must not append a duplicate trailing 'المتوسط الحسابي' row
    const avgRows = [];
    ws5.eachRow((row, idx) => {
      if (row.getCell(1).value === "المتوسط الحسابي") avgRows.push({ idx, val: row.getCell(2).value });
    });
    expect(avgRows).toHaveLength(1);
    expect(avgRows[0]!.val).toBe("62.0 (62.0%)");

    // Per-learner diag-pair averages BOTH preScore and postScore accurately
    const diagXlsx = await exportStructuredXlsx({
      title: "اختبار تشخيصي قبلي وبعدي",
      kind: "diag-pair",
      columns: [
        { header: "الرمز", key: "studentCode" },
        { header: "القبلي", key: "preScore" },
        { header: "البعدي", key: "postScore" },
      ],
      rows: [
        { studentCode: "S1", preScore: 10, postScore: 18 },
        { studentCode: "S2", preScore: 12, postScore: 20 },
      ],
    });
    const wbDiag = new ExcelJS.Workbook();
    await wbDiag.xlsx.load(diagXlsx.buffer);
    const wsDiag = wbDiag.worksheets[0]!;
    expect(wsDiag.getCell("A4").value).toBe("المتوسط الحسابي");
    expect(wsDiag.getCell("B4").value).toBe(11);
    expect(wsDiag.getCell("C4").value).toBe(19);
  });

  it("rejects out-of-range 25/20 across ALL 3 paths and enforces A16 unrounded threshold (11.99/20) & A48 headerless Arabic first row", () => {
    // Path 1: GradeAnalysis
    const p1 = analyzeValidatedGradeSet({ maxScore: 20, rows: [{ name: "طالب", score: 25 }] });
    expect(p1.valid).toBe(false);
    expect(p1.invalidRows[0]?.reason).toContain("25");

    // Path 2: Diagnostics (pair + score parser)
    expect(() =>
      analyzeDiagnosticPair({ scaleMax: 20, rows: [{ studentCode: "S1", preScore: 10, postScore: 25 }] }),
    ).toThrow(/25/);
    expect(() => parseGradeScores({ scaleMax: 20, rows: [{ studentCode: "S1", score: 25 }] })).toThrow(/25/);

    // Path 3: Free browser analyzer
    expect(() => analyzeGradeRows([["الاسم", "الدرجة"], ["طالب 1", "25"]], 20)).toThrow(/25/);

    // A16: 11.99 / 20 is 59.95% -> MUST NOT pass 60% threshold even though 11.99/20 rounds to 60.0%!
    const a16 = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [{ name: "طالب حد", score: 11.99 }],
    });
    expect(a16.valid).toBe(true);
    const a16View = buildRedactedGradeReportView(a16, "aggregate")!;
    expect(a16View.passRateDisplay).toBe("0.0");

    // A48: Headerless Arabic first row is NOT dropped!
    const a48 = analyzeGradeRows(
      [
        ["أحمد", "18"],
        ["خالد", "16"],
        ["سالم", "14"],
        ["فهد", "12"],
        ["عمر", "20"],
      ],
      20,
    );
    expect(a48.hasHeaderDetected).toBe(false);
    expect(a48.count).toBe(5);
    expect(a48.records[0]?.studentLabel).toBe("أحمد");
  });

  it("NEW-03 + NEW-06: suppresses small-group (<5) min/max/tiers/buckets in browser-xlsx-parser and handles absent/negative CSV rows cleanly", () => {
    const small4 = analyzeGradeRows(
      [
        ["الاسم", "الدرجة"],
        ["طالب 1", "0"],
        ["طالب 2", "50"],
        ["طالب 3", "75"],
        ["طالب 4", "100"],
        ["طالب 5", "غائب"],
      ],
      100,
    );
    expect(small4.count).toBe(4);
    expect(small4.absentCount).toBe(1);
    expect(small4.smallGroupRedacted).toBe(true);
    expect(small4.displayMin).toBeNull();
    expect(small4.displayMax).toBeNull();
    expect(small4.displayMasteryTiers).toEqual([]);
    expect(small4.displayDistributionBuckets).toEqual([]);
    expect(small4.smallGroupNoticeAr).toContain("أقل من 5 طلاب");

    // NEW-06: CSV helper preserves 'غائب'/'معفى' in entries and flags '-5' in invalidRows (not silently dropped!)
    const csvRes = parseLocalGradeCsv("أحمد,18\nسالم,-5\nخالد,غائب\nفهد,معفى\nناصر,20");
    expect(csvRes.rows).toEqual([
      { name: "أحمد", score: 18 },
      { name: "ناصر", score: 20 },
    ]);
    expect(csvRes.entries).toHaveLength(4);
    expect(csvRes.entries.find(e => e.name === "خالد")).toMatchObject({ status: "absent", score: null });
    expect(csvRes.entries.find(e => e.name === "فهد")).toMatchObject({ status: "exempt", score: null });
    expect(csvRes.invalidRows).toHaveLength(1);
    expect(csvRes.invalidRows[0]).toMatchObject({ name: "سالم", score: -5 });
  });

  it("B4 12-student S07 cohort computes exact aggregate statistics without leaking learner names in aggregate XLSX", async () => {
    const twelveRows = [
      { name: "طالب سري 01", score: 18 },
      { name: "طالب سري 02", score: 16 },
      { name: "طالب سري 03", score: 14 },
      { name: "طالب سري 04", score: 20 },
      { name: "طالب سري 05", score: 12 },
      { name: "طالب سري 06", score: 10 },
      { name: "طالب سري 07", score: 19 },
      { name: "طالب سري 08", score: 15 },
      { name: "طالب سري 09", score: 11.99 },
      { name: "طالب سري 10", score: 0 },
      { name: "طالب سري 11", score: null, status: "absent" as const },
      { name: "طالب سري 12", score: null, status: "exempt" as const },
    ];
    const validated = analyzeValidatedGradeSet({ maxScore: 20, rows: twelveRows });
    expect(validated.valid).toBe(true);

    const view = buildRedactedGradeReportView(validated, "aggregate")!;
    expect(view.gradedCount).toBe(10);
    expect(view.absentCount).toBe(1);
    expect(view.exemptCount).toBe(1);
    // 11.99 fails 60% (=12), 10 fails, 0 fails => 7/10 passed = 70.0%
    expect(view.passRateDisplay).toBe("70.0");
    expect(view.smallGroupRedacted).toBe(false);
    expect(view.cloudSummaryText).not.toContain("طالب سري");

    const xlsx = await exportStructuredXlsx({
      title: "تحليل S07",
      kind: "grade-analysis",
      columns: view.xlsxExport.columns,
      rows: view.xlsxExport.rows,
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer);
    const allText: string[] = [];
    wb.worksheets[0]!.eachRow(row => row.eachCell(cell => allText.push(String(cell.value ?? ""))));
    expect(allText.join(" ")).not.toContain("طالب سري");
  });
});

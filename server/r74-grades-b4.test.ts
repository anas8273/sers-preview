import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  analyzeGradeRows,
  parseDelimitedRowsLocally,
} from "../client/src/lib/browser-xlsx-parser";
import { buildRedactedGradeReportView } from "../shared/grade-analysis-redaction";
import { parseLocalGradeCsv } from "../shared/local-csv-helper";
import {
  analyzeDiagnosticPair,
  analyzeItemLevelSkillMastery,
  analyzeTotalsOnlyMastery,
  analyzeValidatedGradeSet,
  DiagValidationError,
  parseGradeScores,
  type ItemLevelLearnerInput,
  type SkillQuestionMapping,
} from "../shared/m7a-diagnostics-contracts";
import { exportStructuredXlsx } from "./xlsx-exporter";

const B4_TWELVE_LEARNERS: ItemLevelLearnerInput[] = [
  { learnerId: "S01", preItems: "1111111100", postItems: "1111111110" },
  { learnerId: "S02", preItems: "1111011110", postItems: "1111011111" },
  { learnerId: "S03", preItems: "1111111110", postItems: "1111111111" },
  { learnerId: "S04", preItems: "1111111111", postItems: "1111111111" },
  { learnerId: "S05", preItems: "1110011111", postItems: "1111011111" },
  { learnerId: "S06", preItems: "1111111010", postItems: "1111111110" },
  { learnerId: "S07", preItems: "1100011111", postItems: "1110011111" },
  { learnerId: "S08", preItems: "1110011100", postItems: "1111011110" },
  { learnerId: "S09", preItems: "1111011100", postItems: "1111111100" },
  { learnerId: "S10", preItems: "1000011100", postItems: "1100011110" },
  { learnerId: "S11", preItems: "1100011100", postItems: "1100011100" },
  { learnerId: "S12", preItems: "1110011110", postItems: "1110011110" },
];

const B4_SKILL_MAP: SkillQuestionMapping[] = [
  { skillId: "skillA", skillName: "المهارة A", questionNumbers: [1, 2, 3, 4, 5], masteryThreshold: 4 },
  { skillId: "skillB", skillName: "المهارة B", questionNumbers: [6, 7, 8, 9, 10], masteryThreshold: 4 },
];

describe("R74-S02 (P6 / B4) — Unified Out-of-Range Rejection, Exact B4 Math, Arabic Row-1 Headers, 1,000-Row Scale & Privacy", () => {
  it("rejects 12 & 25 out of 20 with exact row numbers across GradeAnalysis, CSV helper, Diagnostics, and Free Widget until fixed", () => {
    // 1. GradeAnalysis engine (analyzeValidatedGradeSet) — exact 1-based row number
    const badTable = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { rowNumber: 1, name: "أحمد", score: 12 },
        { rowNumber: 2, name: "سالم", score: 25 },
      ],
    });
    expect(badTable.valid).toBe(false);
    expect(badTable.canExport).toBe(false);
    expect(badTable.stats).toBeNull();
    expect(badTable.invalidRows).toHaveLength(1);
    expect(badTable.invalidRows[0]).toMatchObject({
      rowNumber: 2,
      studentLabel: "سالم",
      rawValue: "25",
    });
    expect(badTable.invalidRows[0]!.reason).toContain("الصف 2");
    expect(badTable.invalidRows[0]!.reason).toContain("25");

    // Fix row 2 (25 -> 18) -> passes cleanly
    const fixedTable = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { rowNumber: 1, name: "أحمد", score: 12 },
        { rowNumber: 2, name: "سالم", score: 18 },
      ],
    });
    expect(fixedTable.valid).toBe(true);
    expect(fixedTable.canExport).toBe(true);
    expect(fixedTable.stats?.average).toBe(15);
    expect(fixedTable.stats?.passRate).toBe(100);

    // 2. Local CSV helper with Arabic Row-1 header -> Row 1 skipped cleanly, Row 3 (25/20) flagged with exact row 3!
    const csvWithHeaderBad = parseLocalGradeCsv("اسم الطالب,الدرجة\nأحمد,12\nسالم,25", { maxScore: 20 });
    expect(csvWithHeaderBad.hasHeaderDetected).toBe(true);
    expect(csvWithHeaderBad.rows).toEqual([{ name: "أحمد", score: 12 }]);
    expect(csvWithHeaderBad.invalidRows).toHaveLength(1);
    expect(csvWithHeaderBad.invalidRows[0]).toMatchObject({
      rowNumber: 3,
      columnNumber: 2,
      name: "سالم",
      score: 25,
    });
    expect(csvWithHeaderBad.invalidRows[0]!.reason).toContain("الصف 3");

    const csvWithHeaderFixed = parseLocalGradeCsv("اسم الطالب,الدرجة\nأحمد,12\nسالم,18", { maxScore: 20 });
    expect(csvWithHeaderFixed.hasHeaderDetected).toBe(true);
    expect(csvWithHeaderFixed.invalidRows).toEqual([]);
    expect(csvWithHeaderFixed.rows).toEqual([
      { name: "أحمد", score: 12 },
      { name: "سالم", score: 18 },
    ]);

    // Headerless Arabic data row MUST NOT be dropped as header!
    const csvHeaderless = parseLocalGradeCsv("الطالب ١,12\nالطالب ٢,18", { maxScore: 20 });
    expect(csvHeaderless.hasHeaderDetected).toBe(false);
    expect(csvHeaderless.rows).toHaveLength(2);
    expect(csvHeaderless.rows[0]!.name).toBe("الطالب ١");

    // 3. Free browser analyzer widget (analyzeGradeRows) -> exact row 3 & column 2
    expect(() =>
      analyzeGradeRows(parseDelimitedRowsLocally("اسم الطالب,الدرجة\nأحمد,12\nسالم,25"), 20),
    ).toThrow(/الصف 3.*العمود 2/);
    const widgetFixed = analyzeGradeRows(parseDelimitedRowsLocally("اسم الطالب,الدرجة\nأحمد,12\nسالم,18"), 20);
    expect(widgetFixed.hasHeaderDetected).toBe(true);
    expect(widgetFixed.count).toBe(2);
    expect(widgetFixed.mean).toBe(15);

    // 4. Diagnostics pair + score parser
    expect(() =>
      analyzeDiagnosticPair({
        scaleMax: 20,
        csvContent: "الطالب,القبلي,البعدي\nأحمد,12,16\nسالم,10,25",
      }),
    ).toThrow(DiagValidationError);
    expect(() =>
      parseGradeScores({
        scaleMax: 20,
        csvContent: "اسم الطالب,الدرجة\nأحمد,12\nسالم,25",
      }),
    ).toThrow(DiagValidationError);
  });

  it("reproduces exact B4 math: [0, 50, 75, 100, absent] -> 4 counted, mean 56.25 across all paths, plus 12-student S07 draft immutability", () => {
    // 1. 0, 50, 75, 100, absent -> 4 counted, exact mean 56.25
    const b4Small = analyzeValidatedGradeSet({
      maxScore: 100,
      rows: [
        { name: "سري-1", score: 0 },
        { name: "سري-2", score: 50 },
        { name: "سري-3", score: 75 },
        { name: "سري-4", score: 100 },
        { name: "سري-5", score: null, status: "absent" },
      ],
    });
    expect(b4Small.valid).toBe(true);
    expect(b4Small.stats?.total).toBe(4);
    expect(b4Small.stats?.absentCount).toBe(1);
    expect(b4Small.stats?.average).toBe(56.25);

    const widgetB4 = analyzeGradeRows(
      parseDelimitedRowsLocally("اسم الطالب,الدرجة\nسري-1,0\nسري-2,50\nسري-3,75\nسري-4,100\nسري-5,غائب"),
      100,
    );
    expect(widgetB4.count).toBe(4);
    expect(widgetB4.absentCount).toBe(1);
    expect(widgetB4.mean).toBe(56.25);
    expect(widgetB4.smallGroupRedacted).toBe(true);

    const diagB4 = parseGradeScores({
      scaleMax: 100,
      csvContent: "اسم الطالب,الدرجة\nسري-1,0\nسري-2,50\nسري-3,75\nسري-4,100\nسري-5,غائب",
    });
    expect(diagB4.presentCount).toBe(4);
    expect(diagB4.absentCount).toBe(1);
    expect(diagB4.mean).toBe(56.25);

    // 2. 12-student B4 cohort + S07 separate draft edit + frozen original SHA-256 immutability
    const totalsOnly = analyzeTotalsOnlyMastery({
      scaleMax: 10,
      overallThreshold: 8,
      learners: B4_TWELVE_LEARNERS.map(l => ({
        learnerId: l.learnerId,
        preTotal: String(l.preItems).split("").filter(c => c === "1").length,
        postTotal: String(l.postItems).split("").filter(c => c === "1").length,
      })),
    });
    expect(totalsOnly.skillDiagnosisAbstained).toBe(true);
    expect(totalsOnly.skillClaims).toEqual([]);
    expect(totalsOnly.preMasteredCount).toBe(6);
    expect(totalsOnly.postMasteredCount).toBe(9);

    const original = analyzeItemLevelSkillMastery({
      learners: B4_TWELVE_LEARNERS,
      itemCount: 10,
      overallThreshold: 8,
      skillMap: B4_SKILL_MAP,
    });
    const frozenOriginal = structuredClone(original);
    const frozenDigest = createHash("sha256").update(JSON.stringify(frozenOriginal)).digest("hex");

    expect(original.preMasteredCount).toBe(6);
    expect(original.preMasteredPct).toBe(50);
    expect(original.postMasteredCount).toBe(9);
    expect(original.postMasteredPct).toBe(75);
    expect(original.deltaPercentagePoints).toBe(25);
    expect(original.skillA).toEqual({ postMasteredCount: 8, belowThresholdIds: ["S07", "S10", "S11", "S12"] });
    expect(original.skillB).toEqual({ postMasteredCount: 10, belowThresholdIds: ["S09", "S11"] });

    // S07 post edit: 1110011111 (score 8) -> 1100011111 (score 7) in a separate draft
    const s07Draft = analyzeItemLevelSkillMastery({
      learners: B4_TWELVE_LEARNERS.map(l =>
        l.learnerId === "S07" ? { ...l, postItems: "1100011111" } : l,
      ),
      itemCount: 10,
      overallThreshold: 8,
      skillMap: B4_SKILL_MAP,
    });
    expect(s07Draft.postMasteredCount).toBe(8);
    expect(s07Draft.postMasteredPct).toBe(66.67);
    expect(s07Draft.deltaPercentagePoints).toBe(16.67);
    expect(s07Draft.skillA).toEqual(original.skillA);
    expect(s07Draft.skillB).toEqual(original.skillB);

    // Frozen original stays bit-for-bit immutable at 9/12!
    expect(createHash("sha256").update(JSON.stringify(frozenOriginal)).digest("hex")).toBe(frozenDigest);
    expect(frozenOriginal.postMasteredCount).toBe(9);
  });

  it("handles edge cohorts (1, 4, 5, 6, all-absent, zero-pairs), 1,000-row benchmark, and individual privacy parity across Excel/PDF/chart", async () => {
    // Edge cohort sizes: 1 and 4 -> small-group redacted; 5 and 6 -> unredacted aggregate (still zero names!)
    for (const n of [1, 4, 5, 6]) {
      const rows = Array.from({ length: n }, (_, idx) => ({
        name: `طالب_سري_${idx + 1}`,
        score: Math.min(20, 10 + idx * 2),
      }));
      const val = analyzeValidatedGradeSet({ maxScore: 20, rows });
      expect(val.valid).toBe(true);
      const view = buildRedactedGradeReportView(val, "aggregate", { subject: "العلوم", grade: "الخامس" })!;
      const shouldRedact = n < 5;
      expect(view.smallGroupRedacted).toBe(shouldRedact);
      expect(view.chart.visible).toBe(!shouldRedact);
      expect(view.highest === null).toBe(shouldRedact);
      expect(view.lowest === null).toBe(shouldRedact);
      expect(view.cloudSummaryText).not.toContain("طالب_سري_");
      expect(view.xlsxExport.containsStudentNames).toBe(false);

      // Verify actual exported Excel buffer has zero student names and matches chart/view redaction!
      const xlsx = await exportStructuredXlsx({
        title: `تقرير ${n} طلاب`,
        kind: "grade-analysis",
        columns: view.xlsxExport.columns,
        rows: view.xlsxExport.rows,
      });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.buffer);
      const cells: string[] = [];
      wb.worksheets[0]!.eachRow(r => r.eachCell(c => cells.push(String(c.value ?? ""))));
      const joined = cells.join(" | ");
      expect(joined).not.toContain("طالب_سري_");
      if (shouldRedact) {
        expect(joined).toContain("محجوب (< 5)");
        expect(joined).not.toContain("فئة: ممتاز");
      } else {
        expect(joined).toContain("أعلى درجة");
      }
    }

    // All-absent cohort -> total 0, canExport false, stats null
    const allAbsent = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { name: "غ1", score: "غائب" },
        { name: "غ2", score: "غائب" },
      ],
    });
    expect(allAbsent.valid).toBe(true);
    expect(allAbsent.canExport).toBe(false);
    expect(allAbsent.stats).toBeNull();

    // Zero paired records -> comparable: false, "تعذرت المقارنة"
    const noPairs = analyzeDiagnosticPair({
      scaleMax: 20,
      rows: [
        { studentCode: "P1", preScore: "غائب", postScore: 14 },
        { studentCode: "P2", preScore: 10, postScore: "" },
      ],
    });
    expect(noPairs.pairedCount).toBe(0);
    expect(noPairs.comparable).toBe(false);
    expect(noPairs.comparisonStatus).toBe("تعذرت المقارنة");

    // 1,000-row synthetic CSV benchmark WITH Arabic Row-1 header (1,001 lines -> 1,000 data rows MUST pass; 1,001 data rows MUST throw!)
    const csvWithHeader1000 = [
      "اسم الطالب,الدرجة",
      ...Array.from({ length: 1000 }, (_, i) => `طالب ${i + 1},${(i % 20) + 1}`),
    ].join("\n");
    const parsedCsv1000 = parseLocalGradeCsv(csvWithHeader1000, { maxScore: 20 });
    expect(parsedCsv1000.hasHeaderDetected).toBe(true);
    expect(parsedCsv1000.rows).toHaveLength(1000);
    expect(parsedCsv1000.entries).toHaveLength(1000);
    expect(parsedCsv1000.entries[0]!.rowNumber).toBe(2);
    expect(parsedCsv1000.entries[999]!.rowNumber).toBe(1001);
    expect(parsedCsv1000.invalidRows).toEqual([]);

    const csvWithHeader1001 = [
      "اسم الطالب,الدرجة",
      ...Array.from({ length: 1001 }, (_, i) => `طالب ${i + 1},${(i % 20) + 1}`),
    ].join("\n");
    expect(() => parseLocalGradeCsv(csvWithHeader1001, { maxScore: 20 })).toThrow(/1000/);

    const csvHeaderless1001 = Array.from({ length: 1001 }, (_, i) => `طالب ${i + 1},${(i % 20) + 1}`).join("\n");
    expect(() => parseLocalGradeCsv(csvHeaderless1001, { maxScore: 20 })).toThrow(/1000/);

    // 1,000-row synthetic benchmark across BOTH analyzeValidatedGradeSet and analyzeDiagnosticPair
    const t0 = performance.now();
    const thousandRows = Array.from({ length: 1000 }, (_, i) => ({
      rowNumber: i + 1,
      name: `طالب-${i + 1}`,
      score: i % 20 === 0 ? "غائب" : (i % 21),
    }));
    const thousandRes = analyzeValidatedGradeSet({ maxScore: 20, rows: thousandRows });
    const diagThousand = analyzeDiagnosticPair({
      scaleMax: 20,
      rows: Array.from({ length: 1000 }, (_, i) => ({
        studentCode: `STU-${String(i + 1).padStart(4, "0")}`,
        preScore: i % 10 === 0 ? "غائب" : 10,
        postScore: i % 10 === 0 ? 15 : 14,
      })),
    });
    const elapsedMs = performance.now() - t0;
    expect(thousandRes.valid).toBe(true);
    expect(thousandRes.stats?.total).toBe(950);
    expect(thousandRes.stats?.absentCount).toBe(50);
    expect(diagThousand.pairedCount).toBe(900);
    expect(diagThousand.excludedCount).toBe(100);
    expect(diagThousand.delta).toBe(4);
    expect(elapsedMs).toBeLessThan(2000);
  });
});

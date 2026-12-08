import { describe, expect, it, vi } from "vitest";
import { jsPDF } from "jspdf";
import JSZip from "jszip";
import {
  certBatches,
  certItems,
  diagnosticPairEntries,
  diagnosticPairs,
  examSpecs,
} from "../drizzle/school-modules";
import { inspectNativeDocx, validateDocxStructure } from "../scripts/output-acceptance-helpers";
import {
  analyzeDiagnosticPair,
  coerceDiagPairSnapshot,
  compareDiagnosticCohorts,
  computeDiagPlanTracks,
  DiagPayloadTooLargeError,
  DiagValidationError,
  EXAM_GUIDE_2025_NOTICE,
  MAX_DIAG_ROWS,
  NAFS_MISSING_BASELINE_LABEL,
  parseGradeScores,
  preflightCertificateBatch,
  validateAndBuildExamSpec,
  validateNafsSeriesAndBounds,
} from "../shared/m7a-diagnostics-contracts";
import {
  getNonTeacherRoleStandardPack,
  getRoleStandardPackStatus,
  NON_TEACHER_ROLE_STANDARD_PACKS,
  UNVERIFIED_ROLE_STANDARDS_NOTE_AR,
} from "../shared/role-standards-catalog";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../shared/saudi-standards-packs";
import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import { domainRouter } from "./domain-router";
import { projectReportSnapshot } from "./public-output-service";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";

function makeCallerUser(id = 201) {
  return {
    id,
    openId: `m7a2-unit-${id}`,
    name: "مستخدم اختبار M7a-2",
    email: `m7a2-${id}@example.test`,
    loginMethod: "manus",
    role: "user" as const,
    createdAt: new Date("2026-10-01T00:00:00Z"),
    updatedAt: new Date("2026-10-01T00:00:00Z"),
    lastSignedIn: new Date("2026-10-01T00:00:00Z"),
  };
}

describe("M7a-2 Drizzle schema exports", () => {
  it("exports all 5 M7a-2 tables cleanly", () => {
    expect(diagnosticPairs).toBeDefined();
    expect(diagnosticPairEntries).toBeDefined();
    expect(examSpecs).toBeDefined();
    expect(certBatches).toBeDefined();
    expect(certItems).toBeDefined();
  });
});

describe("M7a-2 DIAG-PAIR, DIAG-PLAN, NAFS-PLAN, EXAM-SPEC, GRADE-ANALYZE & CERT-BATCH contracts", () => {
  it("distinguishes numeric 0 (ASCII & Arabic-Indic) from absent and unmeasured blank in multi-column CSV", () => {
    const csv =
      "\uFEFFstudentCode,preScore,postScore,note\n" +
      "S1,٠,4,\n" +
      "S2,6,١٠,\n" +
      "S3,,8,التحاق متأخر\n" +
      "S4,5,غائب,\n" +
      "S5,absent,9,\n";

    const res = analyzeDiagnosticPair({ scaleMax: 20, csvContent: csv });
    expect(res.pairedCount).toBe(2);
    expect(res.preMean).toBe(3); // (0 + 6) / 2
    expect(res.postMean).toBe(7); // (4 + 10) / 2
    expect(res.delta).toBe(4);
    expect(res.excludedCount).toBe(3);
    expect(res.excluded.map(e => e.studentCode)).toEqual(["S3", "S4", "S5"]);
    expect(res.excluded.every(e => e.reason.length > 0)).toBe(true);
  });

  it("enforces MAX_DIAG_ROWS = 5000 with DiagPayloadTooLargeError (413)", () => {
    expect(MAX_DIAG_ROWS).toBe(5000);
    expect(() =>
      analyzeDiagnosticPair({ scaleMax: 20, rowCount: 5001, rows: [] }),
    ).toThrow(DiagPayloadTooLargeError);

    const hugeRows = Array.from({ length: 5001 }, (_, idx) => ({
      studentCode: `S-${idx}`,
      preScore: 5,
      postScore: 10,
    }));
    expect(() => analyzeDiagnosticPair({ scaleMax: 20, rows: hugeRows })).toThrow(
      DiagPayloadTooLargeError,
    );
  });

  it("rejects scale and cohort mismatches in compareDiagnosticCohorts", () => {
    expect(() =>
      compareDiagnosticCohorts({
        preScaleMax: 20,
        postScaleMax: 100,
        preCount: 10,
        postCount: 10,
      }),
    ).toThrow(/SCALE_MISMATCH/);

    expect(() =>
      compareDiagnosticCohorts({
        preScaleMax: 20,
        postScaleMax: 20,
        preCount: 10,
        postCount: 8,
      }),
    ).toThrow(/COHORT_MISMATCH/);

    expect(
      compareDiagnosticCohorts({
        preScaleMax: 20,
        postScaleMax: 20,
        preCount: 10,
        postCount: 10,
        preMean: 8,
        postMean: 13.5,
      }),
    ).toEqual({ comparable: true, delta: 5.5 });
  });

  it("classifies <50% as remedial and 100% as actionable enrichment in DIAG-PLAN", () => {
    const plan = computeDiagPlanTracks({
      scaleMax: 20,
      students: [
        { studentCode: "S1", score: 6 },
        { studentCode: "S2", score: 8 },
        { studentCode: "S3", score: 15 },
        { studentCode: "S4", score: 20 },
      ],
    });
    expect(plan.remedialStudents).toEqual(["S1", "S2"]);
    expect(plan.enrichmentActivities).toHaveLength(1);
    expect(plan.enrichmentActivities[0]?.studentCode).toBe("S4");
    expect(plan.enrichmentActivities[0]?.actionable).toBe(true);
    expect(plan.enrichmentActivities[0]?.title).not.toContain("لا يوجد إجراء");
  });

  it("separates official vs simulation in NAFS-PLAN and defines missing label", () => {
    expect(NAFS_MISSING_BASELINE_LABEL).toBe("لم تتوفر بيانات");
    expect(() =>
      validateNafsSeriesAndBounds({
        series: "official",
        source: "simulation",
        scorePercent: 55,
      }),
    ).toThrow(/SERIES_CONTAMINATION/);
    expect(() =>
      validateNafsSeriesAndBounds({
        series: "official",
        scorePercent: 105,
      }),
    ).toThrow(DiagValidationError);
    expect(() =>
      validateNafsSeriesAndBounds({
        series: "official",
        scorePercent: 0,
      }),
    ).not.toThrow();
  });

  it("enforces 100% weight, sum(q.points) === maxScore, sampleScore bounds, string examPaper without answerKey, and 2025 guide guard", () => {
    expect(() =>
      validateAndBuildExamSpec({
        maxScore: 20,
        totalWeightPercent: 90,
      }),
    ).toThrow(DiagValidationError);

    expect(() =>
      validateAndBuildExamSpec({
        maxScore: 20,
        skills: [
          { name: "أ", weightPercent: 40 },
          { name: "ب", weightPercent: 50 },
        ],
      }),
    ).toThrow(DiagValidationError);

    expect(() =>
      validateAndBuildExamSpec({
        maxScore: 20,
        questions: [
          { text: "س1", points: 10 },
          { text: "س2", points: 5 },
        ],
      }),
    ).toThrow(DiagValidationError);

    expect(() =>
      validateAndBuildExamSpec({
        maxScore: 20,
        sampleScore: 21,
      }),
    ).toThrow(DiagValidationError);

    const spec = validateAndBuildExamSpec({
      subject: "الرياضيات",
      grade: "سادس",
      maxScore: 20,
      totalWeightPercent: 100,
      skills: [
        { name: "العمليات", weightPercent: 60 },
        { name: "القياس", weightPercent: 40 },
      ],
      questions: [
        { text: "احسب مساحة المثلث", points: 12 },
        { text: "حول الوحدات", points: 8 },
      ],
      answerKey: "SECRET_ANSWER_KEY_TOKEN_99",
    });

    expect(typeof spec.examPaper).toBe("string");
    expect(spec.examPaper).not.toContain("SECRET_ANSWER_KEY_TOKEN_99");
    expect(spec.guideNotice).toBe(EXAM_GUIDE_2025_NOTICE);
    expect(spec.guideNotice).toContain("دليل الاختبارات 2025");
  });

  it("parses Arabic-Indic digits and 0 valid while excluding blank/absent in GRADE-ANALYZE", () => {
    const parsed = parseGradeScores({
      scaleMax: 20,
      csvContent: "\uFEFFstudent,score\nS1,٠\nS2,٩٫٥\nS3,\nS4,غائب\nS5,absent\n",
    });
    expect(parsed.presentCount).toBe(2);
    expect(parsed.absentCount).toBe(2);
    expect(parsed.excludedCount).toBe(3);
    expect(parsed.validScores).toEqual([0, 9.5]);
    expect(parsed.mean).toBe(4.75);
  });

  it("preflights CERT-BATCH for BOM, blanks, NFKC duplicates, missing columns, and formula injection with all aliases", () => {
    const blocked = preflightCertificateBatch({
      csvContent:
        "\uFEFFname,title,date\n" +
        "أ. سارة العتيبي,شهادة شكر,٢٠٢٦-١٢-٠١\n" +
        ",شهادة شكر,2026-12-01\n" +
        "  أ. سارة   العتيبي ,شهادة تميز,2026-12-01\n" +
        "=CMD('calc'),شهادة,2026-12-01\n",
    });
    expect(blocked.canIssue).toBe(false);
    expect(blocked.valid).toBe(false);
    expect(blocked.blocked).toBe(true);
    expect(blocked.blankCount).toBe(1);
    expect(blocked.blankRows).toBe(1);
    expect(blocked.duplicateCount).toBe(1);
    expect(blocked.duplicateRows).toBe(1);
    expect(blocked.formulaInjectionCount).toBe(1);
    expect(blocked.cleanCount).toBe(1);

    const missingNameHeader = preflightCertificateBatch({
      csvContent: "title,date\nشهادة,2026-12-01\n",
    });
    expect(missingNameHeader.canIssue).toBe(false);
    expect(missingNameHeader.blocked).toBe(true);

    const clean = preflightCertificateBatch({
      csvContent: "\uFEFFname,title,date\nأ. خالد الشهري,شهادة تقدير,٢٠٢٦-١٢-٠١\nأ. فهد القحطاني,شهادة تميز,2026-12-01\n",
    });
    expect(clean.canIssue).toBe(true);
    expect(clean.valid).toBe(true);
    expect(clean.blocked).toBe(false);
    expect(clean.cleanCount).toBe(2);
    expect(clean.cleanRows[0]?.date).toBe("2026-12-01");
  });

  it("blocks invisible Unicode, BOM, bidi marks, and leading tab formula/blank/duplicate bypasses in preflightCertificateBatch", () => {
    const zwTitle = preflightCertificateBatch({
      rows: [{ name: "أ. نورة السبيعي", title: "\u200B=CMD('calc')", date: "2026-12-01" }],
    });
    expect(zwTitle.canIssue).toBe(false);
    expect(zwTitle.blocked).toBe(true);
    expect(zwTitle.formulaInjectionCount).toBe(1);
    expect(zwTitle.errors[0]?.reason).toContain("'=CMD('calc')");

    const bomRole = preflightCertificateBatch({
      rows: [{ name: "أ. نورة السبيعي", title: "شهادة", date: "2026-12-01", role: "\uFEFF=1+1" }],
    });
    expect(bomRole.canIssue).toBe(false);
    expect(bomRole.formulaInjectionCount).toBe(1);
    expect(bomRole.errors[0]?.reason).toContain("'=1+1");

    const tabName = preflightCertificateBatch({
      rows: [{ name: "\tأحمد الحربي", title: "شهادة", date: "2026-12-01" }],
    });
    expect(tabName.canIssue).toBe(false);
    expect(tabName.formulaInjectionCount).toBe(1);
    expect(tabName.errors[0]?.reason).toContain("'\tأحمد الحربي");

    const zwBlank = preflightCertificateBatch({
      rows: [{ name: "\u200B", title: "شهادة", date: "2026-12-01" }],
    });
    expect(zwBlank.canIssue).toBe(false);
    expect(zwBlank.blankCount).toBe(1);
    expect(zwBlank.blankRows).toBe(1);

    const rlmDup = preflightCertificateBatch({
      rows: [
        { name: "أ. سارة العتيبي", title: "شهادة شكر", date: "2026-12-01" },
        { name: "أ. سارة العتيبي\u200F", title: "شهادة تميز", date: "2026-12-01" },
      ],
    });
    expect(rlmDup.canIssue).toBe(false);
    expect(rlmDup.duplicateCount).toBe(1);
    expect(rlmDup.duplicateRows).toBe(1);
    expect(rlmDup.cleanCount).toBe(1);
  });
});

describe("O009 Non-Teacher Role Standards Catalog & Official Pack Preservation", () => {
  it("exposes all 9 non-teacher role packs tagged reference_unverified (O009) while keeping official teacher pack intact", () => {
    expect(NON_TEACHER_ROLE_STANDARD_PACKS).toHaveLength(9);
    for (const pack of NON_TEACHER_ROLE_STANDARD_PACKS) {
      expect(pack.referenceStatus).toBe("reference_unverified");
      expect(pack.sourceNoteAr).toBe(UNVERIFIED_ROLE_STANDARDS_NOTE_AR);
      expect(pack.sourceNoteAr).toContain("O009");
      expect(pack.criteriaCount).toBeGreaterThan(0);
    }

    expect(getNonTeacherRoleStandardPack("principal")?.criteriaCount).toBe(19);
    expect(getNonTeacherRoleStandardPack("deputy-academic")?.criteriaCount).toBe(19);
    expect(getRoleStandardPackStatus("teacher").referenceStatus).toBe("official");
    expect(getRoleStandardPackStatus("teacher").version).toBe(TEACHER_PERFORMANCE_MODEL.version);
    expect(getRoleStandardPackStatus("principal").referenceStatus).toBe("reference_unverified");

    const officialTeacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
    );
    expect(officialTeacherSeeds).toHaveLength(11);
  });
});

describe("M7a-2 diag-pair WorkVersion rendering & domain.export.xlsx formula sanitization", () => {
  it("renders kind: 'diag-pair' snapshot to HTML, DOCX/QR, and public projection", async () => {
    const rawSnapshot = {
      kind: "diag-pair",
      title: "تقرير قياس مهارات القراءة 6/أ",
      work: { id: 88, title: "تقرير قياس مهارات القراءة 6/أ", ownerType: "organization", ownerOrganizationId: 1 },
      pairedCount: 2,
      excludedCount: 3,
      preMean: 3,
      postMean: 7,
      delta: 4,
      capturedAt: "2026-12-01T00:00:00Z",
    };

    const coerced = coerceDiagPairSnapshot(rawSnapshot);
    expect(coerced).not.toBeNull();
    expect(coerced?.moduleCode).toBe("DIAG-PAIR");

    const html = renderReportWorkVersionHtml(rawSnapshot, 1);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("2/5");

    const docx = await renderReportWorkVersionDocx(rawSnapshot, 1);
    const structure = await validateDocxStructure(docx);
    expect(structure.valid).toBe(true);
    const inspected = await inspectNativeDocx(docx);
    expect(inspected.text).toContain("تقرير قياس مهارات القراءة");

    expect(projectReportSnapshot(rawSnapshot)?.title).toBe("تقرير قياس مهارات القراءة 6/أ");
  });

  it("supports optional title & source in domain.export.xlsx and neutralizes spreadsheet formulas", async () => {
    const caller = domainRouter.createCaller({
      user: makeCallerUser(),
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    const exported = await caller.export.xlsx({
      source: "grade-analysis",
      rows: [
        { studentCode: "=CMD('calc')", score: 15 },
        { studentCode: "+1+1", score: 0 },
      ],
    });

    const zip = await JSZip.loadAsync(Buffer.from(exported.base64, "base64"));
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    const sharedStrings = zip.file("xl/sharedStrings.xml")
      ? await zip.file("xl/sharedStrings.xml")!.async("string")
      : "";
    const allXml = sheetXml + sharedStrings;

    expect(sheetXml).toContain('rightToLeft="1"');
    expect(allXml).toMatch(/('|&apos;)=CMD/);
    expect(allXml).toMatch(/('|&apos;)\+1\+1/);
    expect(allXml).toContain("المتوسط الحسابي");
  });

  it("preserves null/undefined scores as empty (not 0) in gradeAnalysis.export so المتوسط الحسابي equals 5", async () => {
    const caller = domainRouter.createCaller({
      user: makeCallerUser(),
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    const exported = await caller.schoolModules.gradeAnalysis.export({
      rows: [
        { studentCode: "S1", score: 0 },
        { studentCode: "S2", score: 10 },
        { studentCode: "S3", score: null },
        { studentCode: "S4", score: undefined },
      ],
    });

    const zip = await JSZip.loadAsync(Buffer.from(exported.base64, "base64"));
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheetXml).toContain('rightToLeft="1"');

    // Column B holds scores: B2=0 (S1), B3=10 (S2), B4/B5 empty (S3/S4 null/undefined), B6=5 (المتوسط الحسابي)
    const numericColB = Array.from(
      sheetXml.matchAll(/<c r="B(\d+)"(?![^>]*t="s")[^>]*><v>([^<]+)<\/v><\/c>/g),
    ).map(m => ({ row: Number(m[1]), value: Number(m[2]) }));

    expect(numericColB).toEqual([
      { row: 2, value: 0 },
      { row: 3, value: 10 },
      { row: 6, value: 5 },
    ]);
    expect(numericColB.find(c => c.row === 6)?.value).toBe(5);
    expect(sheetXml).not.toContain("<v>3.33</v>");
  });

  it("exercises gradeAnalysis.importScores digital PDF provenance & humanReviewConfirmed gate (false vs true)", async () => {
    const caller = domainRouter.createCaller({
      user: makeCallerUser(),
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    const doc = new jsPDF({ unit: "pt", format: "a4" });
    doc.text("attendance 18/20 2026-12-01", 60, 80);
    const pdfBase64 = Buffer.from(doc.output("arraybuffer")).toString("base64");

    // 1. humanReviewConfirmed: false must extract provenance and reject with HUMAN_REVIEW_REQUIRED
    await expect(
      caller.schoolModules.gradeAnalysis.importScores({
        pdfBase64,
        humanReviewConfirmed: false,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringMatching(/HUMAN_REVIEW_REQUIRED.*\(1\)/),
    });

    // 2. humanReviewConfirmed: true unlocks the PDF provenance gate and reaches importGradeScoresForUser
    mockGetDb.mockResolvedValueOnce({
      insert: () => ({
        values: async () => [{ insertId: 901 }],
      }),
    });
    try {
      await expect(
        caller.schoolModules.gradeAnalysis.importScores({
          pdfBase64,
          humanReviewConfirmed: true,
        }),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: "أدخل درجات الطلاب أو استورد ملف CSV",
      });

      mockGetDb.mockResolvedValueOnce({
        insert: () => ({
          values: async () => [{ insertId: 902 }],
        }),
      });
      const confirmedWithRows = await caller.schoolModules.gradeAnalysis.importScores({
        pdfBase64,
        humanReviewConfirmed: true,
        scaleMax: 20,
        rows: [{ studentCode: "S1", score: 18 }],
      });
      expect(confirmedWithRows.analysisId).toBe(902);
      expect(confirmedWithRows.presentCount).toBe(1);
      expect(confirmedWithRows.mean).toBe(18);
    } finally {
      mockGetDb.mockResolvedValue(null);
    }
  });
});

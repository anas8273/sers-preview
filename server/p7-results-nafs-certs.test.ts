import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeDiagnosticPair,
  analyzeItemLevelSkillMastery,
  analyzeTotalsOnlyMastery,
  analyzeValidatedGradeSet,
  buildAggregateGradeSummary,
  coerceDiagPairSnapshot,
  DiagValidationError,
  parseGradeScores,
  preflightCertificateBatch,
} from "../shared/m7a-diagnostics-contracts";
import { safeAuthReturnPath } from "../shared/auth-return-path";
import {
  adaptNafsQuestionsToOnlineExam,
  adaptNafsQuestionsWithValidation,
  resolveNafsCorrectOptionIndex,
  stripNafsOptionPrefix,
} from "../shared/nafs-exam-adapter";
import { analyzeGradeRows, parseDelimitedRowsLocally } from "../client/src/lib/browser-xlsx-parser";
import { canonicalizeOnlineExamQuestions } from "./online-exam-admission";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn(),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import { createDiagnosticPlanForUser, resolvePublicOutputOrigin } from "./m7a-diagnostics-db";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

const V14_V15_LEARNERS = [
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
  { learnerId: "S11", preItems: "1100011100", postItems: "1110011100" },
  { learnerId: "S12", preItems: "1110011110", postItems: "1110011110" },
];

const V14_V15_SKILL_MAP = [
  { skillId: "skillA", skillName: "المهارة أ", questionNumbers: [1, 2, 3, 4, 5], masteryThreshold: 4 },
  { skillId: "skillB", skillName: "المهارة ب", questionNumbers: [6, 7, 8, 9, 10], masteryThreshold: 4 },
];

function createMockPlanDb(pairRecord: Record<string, unknown> | null) {
  let selectCall = 0;
  const insertedRecords: Array<Record<string, unknown>> = [];
  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => {
            selectCall += 1;
            const rows =
              selectCall === 1
                ? [{ id: 10, role: "teacher", status: "active" }]
                : selectCall === 2
                  ? [{ id: 1, name: "مدرسة الاختبار", settings: {} }]
                  : pairRecord
                    ? [pairRecord]
                    : [];
            const promise = Promise.resolve(rows) as Promise<typeof rows> & {
              for: () => Promise<typeof rows>;
            };
            promise.for = () => promise;
            return promise;
          },
        }),
      }),
    }),
    insert: () => ({
      values: async (val: Record<string, unknown>) => {
        insertedRecords.push(val);
        return [{ insertId: 777 }];
      },
    }),
  };
  return {
    insertedRecords,
    db: {
      transaction: async <T>(fn: (txArg: typeof tx) => Promise<T>) => fn(tx),
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  mockGetDb.mockReset();
});

describe("X001 — LF Shebang Integrity in Release & E2E .mjs Scripts", () => {
  it("stores pure LF on shebang line 1 in build-local-candidate.mjs and run-e2e-opaque.mjs", () => {
    for (const rel of ["scripts/release/build-local-candidate.mjs", "scripts/run-e2e-opaque.mjs"]) {
      const buf = readFileSync(path.join(REPO_ROOT, rel));
      const firstNewline = buf.indexOf(0x0a);
      expect(firstNewline).toBeGreaterThan(0);
      expect(buf[firstNewline - 1]).not.toBe(0x0d);
      expect(buf.subarray(0, firstNewline).toString("utf8")).toBe("#!/usr/bin/env node");
    }
  });
});

describe("A36 & Probes U01-U05 — safeAuthReturnPath Allowlist & Open-Redirect Defense", () => {
  it.each([
    "/",
    "/forms",
    "/forms/student-behavior",
    "/forms/lesson_plan_2026",
    "/studio",
    "/modules/diagnostics",
    "/modules/leadership",
    "/modules/specialist",
    "/modules/support",
    "/reports/assistant",
    "/reports/legacy",
    "/assistant",
    "/self-evaluation",
    "/school-hub",
    "/discovery",
    "/edu-tools",
    "/catalog",
    "/store",
    "/work",
    "/work/42",
    "/work/42/report",
    "/grade-analysis",
    "/certificates",
    "/admin/templates",
  ])("permits active application route %s (U01)", route => {
    expect(safeAuthReturnPath(route)).toBe(route);
  });

  it.each([
    "https://evil.invalid/forms",
    "http://localhost:3000/studio",
    "//evil.invalid/studio",
    "/\\evil.invalid",
    "/forms/../admin",
    "/forms/valid?token=secret",
    "/forms/valid#frag",
    "/%2f%2fevil.invalid",
    "/login",
    "/register",
    "/api/oauth/callback",
    "/output/secret-token",
    "/work/0",
    "/work/123\n",
    "/forms/" + "a".repeat(130),
    "",
    null,
    undefined,
    ["/forms"],
  ])("rejects unsafe, encoded, auth-loop, or non-string return target %s (U02-U05)", bad => {
    expect(safeAuthReturnPath(bad)).toBe("/");
  });
});

describe("A46 & Probes N01-N03 — NAFS Exam Adapter Decimal Preservation & No Silent Index-0 Default", () => {
  it("preserves decimal options 1.5/2.5/3.5/4.5 without prefix stripping collision (N01)", () => {
    expect(stripNafsOptionPrefix("1.5")).toBe("1.5");
    expect(stripNafsOptionPrefix("2.5")).toBe("2.5");
    expect(stripNafsOptionPrefix("١.٥")).toBe("١.٥");
    expect(stripNafsOptionPrefix("2. 2.5")).toBe("2.5");
    expect(stripNafsOptionPrefix("ب) 2.5")).toBe("2.5");

    const options = ["1.5", "2.5", "3.5", "4.5"];
    expect(resolveNafsCorrectOptionIndex(options, "1.5")).toBe(0);
    expect(resolveNafsCorrectOptionIndex(options, "2.5")).toBe(1);
    expect(resolveNafsCorrectOptionIndex(options, 2.5)).toBe(1);
    expect(resolveNafsCorrectOptionIndex(options, "٣.٥")).toBe(2);
    expect(resolveNafsCorrectOptionIndex(options, "4.5")).toBe(3);

    const adapted = adaptNafsQuestionsToOnlineExam([
      {
        type: "mcq",
        stem: "ما ناتج 5 ÷ 2؟",
        options,
        correctAnswer: "2.5",
        marks: 2,
      },
    ]);
    expect(adapted).toHaveLength(1);
    expect(adapted[0]?.correctIndex).toBe(1);
    expect(adapted[0]?.needsReview).toBeUndefined();
    expect(() => canonicalizeOnlineExamQuestions(adapted)).not.toThrow();
  });

  it("never defaults missing/empty/unmatched/ambiguous MCQ or TF answer keys to 0 or صح (N02-N03)", () => {
    const options = ["الرياض", "جدة", "الدمام", "مكة"];
    expect(resolveNafsCorrectOptionIndex(options, "")).toBeNull();
    expect(resolveNafsCorrectOptionIndex(options, null)).toBeNull();
    expect(resolveNafsCorrectOptionIndex(options, undefined)).toBeNull();
    expect(resolveNafsCorrectOptionIndex(options, "أبها")).toBeNull();
    expect(resolveNafsCorrectOptionIndex(options, "5")).toBeNull();
    expect(resolveNafsCorrectOptionIndex(["1.5", "2.5", "3.5", "4.5"], "5")).toBeNull();

    const summary = adaptNafsQuestionsWithValidation([
      { type: "mcq", stem: "سؤال بلا مفتاح إجابة", options, correctAnswer: "" },
      { type: "mcq", stem: "سؤال بمفتاح غير مطابق", options, correctAnswer: "أبها" },
      { type: "tf", stem: "سؤال صواب وخطأ بلا إجابة", correctAnswer: "" },
      { type: "mcq", stem: "سؤال صحيح", options, correctAnswer: "جدة" },
    ]);

    expect(summary.hasBlockingErrors).toBe(true);
    expect(summary.invalidQuestions).toHaveLength(3);
    expect(summary.gradableQuestions).toHaveLength(1);
    expect(summary.questions[0]?.correctIndex).toBeUndefined();
    expect(summary.questions[1]?.correctIndex).toBeUndefined();
    expect(summary.questions[2]?.correctAnswer).toBeUndefined();
    expect(summary.questions[3]?.correctIndex).toBe(1);

    // Server canonicalizer MUST refuse to publish ungradable MCQ questions
    expect(() => canonicalizeOnlineExamQuestions([summary.questions[0]!])).toThrow(/غير صالحة/);
    expect(() => canonicalizeOnlineExamQuestions([summary.questions[1]!])).toThrow(/غير صالحة/);
  });
});

describe("A15, A16, A31, A48, X008 & Probes G01-G03 — Grade Analysis Integrity, Unrounded Thresholds & Privacy", () => {
  it("never drops headerless Arabic data row 'الطالب ١,0,20' in DIAG-PAIR, parseGradeScores, or browser-xlsx-parser (G01/A48)", () => {
    const diag = analyzeDiagnosticPair({
      scaleMax: 20,
      csvContent: "الطالب ١,0,20\nالطالب ٢,10,15\n",
    });
    expect(diag.hasHeaderDetected).toBe(false);
    expect(diag.pairedCount).toBe(2);
    expect(diag.preMean).toBe(5);
    expect(diag.postMean).toBe(17.5);
    expect(diag.delta).toBe(12.5);

    const single = parseGradeScores({
      scaleMax: 20,
      csvContent: "الطالب ١,0\nالطالب ٢,20\n",
    });
    expect(single.hasHeaderDetected).toBe(false);
    expect(single.presentCount).toBe(2);
    expect(single.mean).toBe(10);

    const parsedRows = parseDelimitedRowsLocally("الطالب ١,12\nالطالب ٢,18\n");
    const browserSummary = analyzeGradeRows(parsedRows, 20);
    expect(browserSummary.hasHeaderDetected).toBe(false);
    expect(browserSummary.count).toBe(2);
    expect(browserSummary.mean).toBe(15);
  });

  it("blocks out-of-range scores (12, 25 out of 20) without clamping or silent denominator bumping (A15/X008/G02)", () => {
    const validated = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { name: "أحمد", score: 12 },
        { name: "سالم", score: 25 },
      ],
    });
    expect(validated.valid).toBe(false);
    expect(validated.canExport).toBe(false);
    expect(validated.stats).toBeNull();
    expect(validated.invalidRows).toHaveLength(1);
    expect(validated.invalidRows[0]?.studentLabel).toBe("سالم");

    // Revalidates immediately when maxScore drops from 100 to 20 (never produces 400%)
    const afterMaxDrop = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [{ name: "خالد", score: 80 }],
    });
    expect(afterMaxDrop.valid).toBe(false);
    expect(afterMaxDrop.stats).toBeNull();

    // Browser XLSX/CSV parser MUST throw DiagValidationError instead of bumping maxScore to 25
    expect(() =>
      analyzeGradeRows(
        [
          ["الطالب", "الدرجة"],
          ["أحمد", "12"],
          ["سالم", "25"],
        ],
        20,
      ),
    ).toThrow(DiagValidationError);
  });

  it("evaluates pass and tier boundaries strictly on unrounded ratios and separates 0 from absent/exempt/ungraded (A16/G03)", () => {
    const res = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { name: "حدي راسب", score: 11.99 }, // 59.95% -> MUST fail, NOT round to 60%
        { name: "حدي ناجح", score: 12 }, // 60.00% -> pass
        { name: "صفر فعلي", score: 0 }, // explicit 0 stays in denominator
        { name: "حدي جيد جداً", score: 17.99 }, // 89.95% -> veryGood, NOT excellent
        { name: "غائب", score: "غائب" },
        { name: "معفى", score: "معفى" },
        { name: "غير مرصود", score: null },
      ],
    });

    expect(res.valid).toBe(true);
    expect(res.stats?.total).toBe(4);
    expect(res.stats?.absentCount).toBe(1);
    expect(res.stats?.exemptCount).toBe(1);
    expect(res.stats?.ungradedCount).toBe(1);
    expect(res.stats?.excludedCount).toBe(3);
    expect(res.rows[0]?.passed).toBe(false);
    expect(res.rows[0]?.tier).toBe("needsSupport");
    expect(res.rows[1]?.passed).toBe(true);
    expect(res.rows[1]?.tier).toBe("acceptable");
    expect(res.rows[2]?.score).toBe(0);
    expect(res.rows[3]?.tier).toBe("veryGood");

    // Verify browser parser also uses unrounded boundary (11.99/20 must fail)
    const browserRes = analyzeGradeRows(
      [
        ["الطالب", "الدرجة"],
        ["S1", "11.99"],
        ["S2", "12"],
      ],
      20,
    );
    expect(browserRes.records[0]?.passed).toBe(false);
    expect(browserRes.records[0]?.tier).toBe("يحتاج دعم");
    expect(browserRes.records[1]?.passed).toBe(true);
    expect(browserRes.passRate).toBe(50);
  });

  it("enforces aggregate-only summary privacy and small-group guard (<5 students) (A31)", () => {
    const small = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { name: "سري 1", score: 18 },
        { name: "سري 2", score: 14 },
        { name: "سري 3", score: 10 },
      ],
    });
    const smallAgg = buildAggregateGradeSummary(small);
    expect(smallAgg?.containsStudentNames).toBe(false);
    expect(smallAgg?.smallGroupPrivacyGuarded).toBe(true);
    expect(smallAgg?.distribution).toBeNull();
    expect(smallAgg?.highest).toBeNull();
    expect(JSON.stringify(smallAgg)).not.toContain("سري 1");

    const normal = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [
        { name: "سري 1", score: 20 },
        { name: "سري 2", score: 18 },
        { name: "سري 3", score: 16 },
        { name: "سري 4", score: 14 },
        { name: "سري 5", score: 10 },
      ],
    });
    const normalAgg = buildAggregateGradeSummary(normal);
    expect(normalAgg?.smallGroupPrivacyGuarded).toBe(false);
    expect(normalAgg?.distribution?.excellent).toBe(2);
    expect(JSON.stringify(normalAgg)).not.toContain("سري 1");
  });
});

describe("A17 & Probes G04-G05 — Zero-Pair Honesty, Duplicate Preservation & 1,000-Row Scale", () => {
  it("reports comparable:false / null means / تعذرت المقارنة when pairedCount === 0 (G04)", () => {
    const zeroPairs = analyzeDiagnosticPair({
      scaleMax: 20,
      rows: [
        { studentCode: "S1", preScore: "غائب", postScore: 15 },
        { studentCode: "S2", preScore: 12, postScore: "" },
        { studentCode: "S3", preScore: "معفى", postScore: 18 },
      ],
    });
    expect(zeroPairs.pairedCount).toBe(0);
    expect(zeroPairs.excludedCount).toBe(3);
    expect(zeroPairs.preMean).toBeNull();
    expect(zeroPairs.postMean).toBeNull();
    expect(zeroPairs.delta).toBeNull();
    expect(zeroPairs.comparable).toBe(false);
    expect(zeroPairs.comparisonStatus).toBe("تعذرت المقارنة");
    expect(zeroPairs.displayDelta).toBe("غير متاح");

    const snapshot = coerceDiagPairSnapshot({
      kind: "diag-pair",
      title: "قياس غير مكتمل",
      pairedCount: 0,
      excludedCount: 3,
      preMean: null,
      postMean: null,
      delta: null,
    });
    expect(snapshot?.sections[0]?.paragraphs.join(" ")).toContain("تعذرت المقارنة");
    expect(snapshot?.sections[0]?.paragraphs.join(" ")).toContain("غير متاح");
  });

  it("rejects duplicate studentCode while preserving leading-zero distinctions (001 !== 01) (G05)", () => {
    const distinctZeros = analyzeDiagnosticPair({
      scaleMax: 20,
      rows: [
        { studentCode: "001", preScore: 10, postScore: 14 },
        { studentCode: "01", preScore: 8, postScore: 12 },
      ],
    });
    expect(distinctZeros.pairedCount).toBe(2);
    expect(distinctZeros.delta).toBe(4);

    expect(() =>
      analyzeDiagnosticPair({
        scaleMax: 20,
        rows: [
          { studentCode: "001", preScore: 10, postScore: 14 },
          { studentCode: "٠٠١", preScore: 9, postScore: 13 },
        ],
      }),
    ).toThrow(/DUPLICATE_STUDENT_CODE/);
  });

  it("processes 1,000 diagnostic rows accurately with unrounded delta math", () => {
    const rows = Array.from({ length: 1000 }, (_, idx) => {
      if (idx % 10 === 0) {
        return { studentCode: `STU-${String(idx + 1).padStart(4, "0")}`, preScore: "غائب", postScore: 15 };
      }
      return {
        studentCode: `STU-${String(idx + 1).padStart(4, "0")}`,
        preScore: idx % 3 === 0 ? "٠" : 10,
        postScore: idx % 3 === 0 ? 5 : 15,
      };
    });
    const result = analyzeDiagnosticPair({ scaleMax: 20, rows });
    expect(result.pairedCount).toBe(900);
    expect(result.excludedCount).toBe(100);
    expect(result.delta).toBe(5);
    expect(result.comparisonStatus).toBe("تحسّن");
  });
});

describe("A18 & X007 — Remedial Plan Closure Verification & Canonical Public QR Origin", () => {
  it("blocks plan closure without a verified comparable diagnosticPairs record and enforces outcome consistency (A18)", async () => {
    // 1. Boolean postMeasureRecorded: true WITHOUT diagPairId MUST fail
    await expect(
      createDiagnosticPlanForUser(10, {
        organizationId: 1,
        scaleMax: 20,
        students: [{ studentCode: "S1", score: 6 }],
        closePlan: true,
        postMeasureRecorded: true,
      }),
    ).rejects.toThrow(/POST_MEASURE_RECORD_REQUIRED/);

    // 2. Linked pair with 0 pairedCount MUST fail
    mockGetDb.mockResolvedValueOnce(
      createMockPlanDb({
        id: 50,
        organizationId: 1,
        scaleMax: 20,
        preScaleMax: 20,
        postScaleMax: 20,
        pairedCount: 0,
        summaryJson: { preMean: null, postMean: null, delta: null },
      }).db,
    );
    await expect(
      createDiagnosticPlanForUser(10, {
        organizationId: 1,
        diagPairId: 50,
        scaleMax: 20,
        students: [{ studentCode: "S1", score: 6 }],
        closePlan: true,
        postMeasureRecorded: true,
      }),
    ).rejects.toThrow(/POST_MEASURE_UNCOMPARABLE/);

    // 3. Claiming closed_improved when verified delta <= 0 MUST fail
    mockGetDb.mockResolvedValueOnce(
      createMockPlanDb({
        id: 51,
        organizationId: 1,
        scaleMax: 20,
        preScaleMax: 20,
        postScaleMax: 20,
        pairedCount: 10,
        summaryJson: { preMean: 12, postMean: 10, delta: -2 },
      }).db,
    );
    await expect(
      createDiagnosticPlanForUser(10, {
        organizationId: 1,
        diagPairId: 51,
        scaleMax: 20,
        students: [{ studentCode: "S1", score: 6 }],
        status: "closed_improved",
        postMeasureRecorded: true,
      }),
    ).rejects.toThrow(/OUTCOME_INCONSISTENT/);

    // 4. Closing on negative delta derives closed_declined honestly
    mockGetDb.mockResolvedValueOnce(
      createMockPlanDb({
        id: 52,
        organizationId: 1,
        scaleMax: 20,
        preScaleMax: 20,
        postScaleMax: 20,
        pairedCount: 10,
        summaryJson: { preMean: 12, postMean: 10, delta: -2 },
      }).db,
    );
    const declined = await createDiagnosticPlanForUser(10, {
      organizationId: 1,
      diagPairId: 52,
      scaleMax: 20,
      students: [{ studentCode: "S1", score: 6 }],
      closePlan: true,
      postMeasureRecorded: true,
    });
    expect(declined.status).toBe("closed_declined");
    expect(declined.verifiedPostMeasure?.delta).toBe(-2);

    // 5. Closing on positive delta derives closed_improved
    mockGetDb.mockResolvedValueOnce(
      createMockPlanDb({
        id: 53,
        organizationId: 1,
        scaleMax: 20,
        preScaleMax: 20,
        postScaleMax: 20,
        pairedCount: 10,
        summaryJson: { preMean: 9, postMean: 14, delta: 5 },
      }).db,
    );
    const improved = await createDiagnosticPlanForUser(10, {
      organizationId: 1,
      diagPairId: 53,
      scaleMax: 20,
      students: [{ studentCode: "S1", score: 6 }],
      closePlan: true,
      postMeasureRecorded: true,
    });
    expect(improved.status).toBe("closed_improved");
    expect(improved.verifiedPostMeasure?.delta).toBe(5);
  });

  it("resolves canonical public output origin and never emits https://sers.local (X007)", () => {
    vi.stubEnv("APP_PUBLIC_ORIGIN", "https://portal.sers.sa/extra");
    expect(resolvePublicOutputOrigin()).toBe("https://portal.sers.sa");

    vi.stubEnv("APP_PUBLIC_ORIGIN", "https://sers.local");
    vi.stubEnv("PUBLIC_APP_URL", "");
    expect(resolvePublicOutputOrigin()).toBe("https://sers.edu.sa");

    const dbSource = readFileSync(path.join(REPO_ROOT, "server/m7a-diagnostics-db.ts"), "utf8");
    expect(dbSource).not.toContain("https://sers.local");
  });
});

describe("A47 & Probes C01-C02 — Certificate Batch Header Mapping & Date-as-Title Block", () => {
  it("blocks name,date CSV missing title column instead of putting date into title (C01)", () => {
    const res = preflightCertificateBatch({
      csvContent: "name,date\nسارة,2026-12-20\n",
    });
    expect(res.canIssue).toBe(false);
    expect(res.blocked).toBe(true);
    expect(res.detectedColumns.hasHeader).toBe(true);
    expect(res.detectedColumns.nameColumn).toBe(0);
    expect(res.detectedColumns.titleColumn).toBeNull();
    expect(res.detectedColumns.dateColumn).toBe(1);
    expect(res.cleanRows).toHaveLength(0);
    expect(res.errors[0]?.reason).toContain("عنوان الشهادة");
  });

  it("blocks blank titles and bare-date values placed in title position (C02)", () => {
    const blankTitle = preflightCertificateBatch({
      csvContent: "name,title,date\nسارة,,2026-12-20\n",
    });
    expect(blankTitle.canIssue).toBe(false);
    expect(blankTitle.missingTitleCount).toBe(1);

    const dateInTitleHeaderless = preflightCertificateBatch({
      csvContent: "سارة,2026-12-20\n",
    });
    expect(dateInTitleHeaderless.canIssue).toBe(false);
    expect(dateInTitleHeaderless.missingTitleCount).toBe(1);
    expect(dateInTitleHeaderless.errors[0]?.reason).toContain("تاريخ");
  });
});

describe("V14 / V15 — Synthetic 12-Learner Mastery, Skill Abstention, S07 Draft Invariance & Negative Guards", () => {
  it("executes all 3 V14/V15 stages cleanly with exact unrounded math and historical immutability", () => {
    // Stage 1: Totals-only MUST abstain from skill claims
    const totalsOnly = analyzeTotalsOnlyMastery({
      scaleMax: 10,
      overallThreshold: 8,
      learners: V14_V15_LEARNERS.map(l => ({
        learnerId: l.learnerId,
        preTotal: [...l.preItems].filter(c => c === "1").length,
        postTotal: [...l.postItems].filter(c => c === "1").length,
      })),
    });
    expect(totalsOnly.validPairs).toBe(12);
    expect(totalsOnly.preMasteredCount).toBe(6);
    expect(totalsOnly.postMasteredCount).toBe(9);
    expect(totalsOnly.deltaPercentagePoints).toBe(25);
    expect(totalsOnly.skillDiagnosisAbstained).toBe(true);
    expect(totalsOnly.skillClaims).toEqual([]);

    // Stage 2: Original 12-learner item-level + verified skill map
    const original = analyzeItemLevelSkillMastery({
      learners: V14_V15_LEARNERS,
      itemCount: 10,
      overallThreshold: 8,
      skillMap: V14_V15_SKILL_MAP,
    });
    const frozenIssued = structuredClone(original);

    expect(original.validPairs).toBe(12);
    expect(original.excludedCount).toBe(0);
    expect(original.preMasteredCount).toBe(6);
    expect(original.preMasteredPct).toBe(50);
    expect(original.postMasteredCount).toBe(9);
    expect(original.postMasteredPct).toBe(75);
    expect(original.deltaPercentagePoints).toBe(25);
    expect(original.skillA).toEqual({
      postMasteredCount: 8,
      belowThresholdIds: ["S07", "S10", "S11", "S12"],
    });
    expect(original.skillB).toEqual({
      postMasteredCount: 10,
      belowThresholdIds: ["S09", "S11"],
    });

    // Stage 3: S07 post correction (1110011111 -> 1100011111) in separate draft
    const correctedLearners = V14_V15_LEARNERS.map(l =>
      l.learnerId === "S07" ? { ...l, postItems: "1100011111" } : l,
    );
    const draftAfterS07 = analyzeItemLevelSkillMastery({
      learners: correctedLearners,
      itemCount: 10,
      overallThreshold: 8,
      skillMap: V14_V15_SKILL_MAP,
    });

    expect(draftAfterS07.postMasteredCount).toBe(8);
    expect(draftAfterS07.postMasteredPct).toBe(66.67);
    expect(draftAfterS07.deltaPercentagePoints).toBe(16.67);
    // Invariance: Skill A & Skill B counts and below-threshold membership unchanged
    expect(draftAfterS07.skillA).toEqual(original.skillA);
    expect(draftAfterS07.skillB).toEqual(original.skillB);
    // Frozen issued snapshot remains untouched
    expect(frozenIssued.postMasteredCount).toBe(9);
    expect(frozenIssued.postMasteredPct).toBe(75);
    expect(frozenIssued.deltaPercentagePoints).toBe(25);
  });

  it("rejects conflicting totals, missing questions, duplicated mappings, and unmatched records", () => {
    expect(() =>
      analyzeItemLevelSkillMastery({
        learners: [{ learnerId: "S01", preItems: "1111111100", postItems: "1111111110", postTotal: 5 }],
        itemCount: 10,
        overallThreshold: 8,
        skillMap: V14_V15_SKILL_MAP,
      }),
    ).toThrow(/CONFLICTING_TOTAL/);

    expect(() =>
      analyzeItemLevelSkillMastery({
        learners: V14_V15_LEARNERS,
        itemCount: 10,
        overallThreshold: 8,
        skillMap: [{ skillId: "skillA", questionNumbers: [1, 2, 3, 4, 5], masteryThreshold: 4 }],
      }),
    ).toThrow(/MISSING_QUESTION_MAPPING/);

    expect(() =>
      analyzeItemLevelSkillMastery({
        learners: V14_V15_LEARNERS,
        itemCount: 10,
        overallThreshold: 8,
        skillMap: [
          { skillId: "skillA", questionNumbers: [1, 2, 3, 4, 5], masteryThreshold: 4 },
          { skillId: "skillB", questionNumbers: [5, 6, 7, 8, 9, 10], masteryThreshold: 4 },
        ],
      }),
    ).toThrow(/DUPLICATE_QUESTION_MAPPING/);

    expect(() =>
      analyzeItemLevelSkillMastery({
        learners: [{ learnerId: "S01", preItems: "1111111100" }],
        itemCount: 10,
        overallThreshold: 8,
        skillMap: V14_V15_SKILL_MAP,
      }),
    ).toThrow(/UNMATCHED_LEARNER_RECORD/);
  });

  it("handles held-out decline and no-change cohorts without hardcoding", () => {
    const decline = analyzeItemLevelSkillMastery({
      itemCount: 6,
      overallThreshold: 5,
      skillMap: [
        { skillId: "k1", questionNumbers: [1, 2, 3], masteryThreshold: 2 },
        { skillId: "k2", questionNumbers: [4, 5, 6], masteryThreshold: 2 },
      ],
      learners: [
        { learnerId: "H1", preItems: "111110", postItems: "110110" },
        { learnerId: "H2", preItems: "111111", postItems: "111111" },
        { learnerId: "H3", preItems: "111110", postItems: "111000" },
        { learnerId: "H4", preItems: "000111", postItems: "000111" },
        { learnerId: "H5", preItems: "111110", postItems: "111110" },
      ],
    });
    expect(decline.preMasteredCount).toBe(4);
    expect(decline.postMasteredCount).toBe(2);
    expect(decline.deltaPercentagePoints).toBe(-40);
    expect(decline.comparisonStatus).toBe("تراجع");
  });
});

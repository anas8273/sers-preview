import { jsPDF } from "jspdf";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { plainXml } from "../scripts/output-acceptance-helpers";
import {
  evaluateRoleCriterionPractices,
  resolveRoleCriterionPracticeIndicators,
} from "../client/src/components/performance-evidence/CriterionPracticeOutline";
import { buildRedactedGradeReportView } from "../shared/grade-analysis-redaction";
import {
  analyzeDiagnosticPair,
  analyzeItemLevelSkillMastery,
  analyzeTotalsOnlyMastery,
  analyzeValidatedGradeSet,
  type ItemLevelLearnerInput,
  type SkillQuestionMapping,
} from "../shared/m7a-diagnostics-contracts";
import {
  adaptNafsQuestionsToOnlineExam,
  resolveNafsCorrectOptionIndex,
} from "../shared/nafs-exam-adapter";
import { getTruthfulAiProviderStatus } from "./ai-provider-adapter";
import {
  applyQuestionEditsToPack,
  computeQuestionContentHash,
  evaluateRetrievalGroundedGeneration,
  exportIsolatedStudioArtifacts,
  generateDifferentiatedTeachingPack,
  tryDeterministicMathRecompute,
  validatePackAnswerKeyIntegrity,
} from "./ai-resource-generator";
import { CuratedReferenceLibrary } from "./curated-reference-library";
import { appRouter } from "./routers";
import { studioRouter } from "./studio-router";
import { exportStudioDocx } from "./studio-docx-exporter";

const SYNTHETIC_USER = {
  id: 42,
  openId: "r7-synthetic-teacher-42",
  name: "معلم اختباري R7",
  email: "r7.teacher@example.invalid",
  role: "user" as const,
  loginMethod: "test",
  createdAt: new Date(),
  updatedAt: new Date(),
  lastSignedIn: new Date(),
};

function makeTinyPngDataUrl(): string {
  const png = new PNG({ width: 10, height: 10 });
  png.data.fill(200);
  return `data:image/png;base64,${PNG.sync.write(png).toString("base64")}`;
}

function makeScannedPdfBuffer(): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.addImage(makeTinyPngDataUrl(), "PNG", 15, 20, 40, 40);
  return Buffer.from(doc.output("arraybuffer"));
}

function makeDigitalPdfBuffer(lines: string[]): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  lines.forEach((line, idx) => doc.text(line, 15, 20 + idx * 9));
  return Buffer.from(doc.output("arraybuffer"));
}

describe("R7.1 F02 + K02 + V06 + V07: Differentiated Teaching Pack, Question-Key Linkage & Strict Artifact Isolation", () => {
  it("F02: requesting 'حساب مساحة المستطيل' for Grade 5 with remedial_reading generates real rectangle-area math with dimensions & units (NEVER static 6+4 pens)", async () => {
    const pack = generateDifferentiatedTeachingPack({
      title: "حساب مساحة المستطيل",
      subject: "رياضيات",
      grade: "الصف الخامس الابتدائي",
      stage: "ابتدائي",
      objective: "حساب مساحة المستطيل بمعلومية طوله وعرضه بكتابة الوحدة المربعة",
      learnerNeeds: {
        profile: "remedial_reading",
        descriptionAr: "صعوبة في قراءة الأبعاد وتمييز الطول والعرض في المسائل اللفظية",
        availableResources: ["بطاقات أبعاد ملونة", "شبكة مربعات"],
      },
    });

    const allPrompts = pack.questions.map(q => q.promptAr).join("\n");
    const allAnswers = pack.questions.map(q => q.correctAnswerAr).join("\n");

    expect(allPrompts).toContain("مستطيل");
    expect(allPrompts).toMatch(/طول|عرض/);
    expect(allPrompts).toMatch(/سم|م/);
    expect(allAnswers).toMatch(/سم²|م²/);
    expect(allPrompts).not.toContain("6 أقلام");
    expect(allAnswers).not.toContain("10 أقلام");

    // Every question is linked with questionId, promptHash, revision, and synced answer key
    for (const q of pack.questions) {
      expect(q.questionId).toBeTruthy();
      expect(q.revision).toBe(1);
      expect(q.promptHash).toBe(computeQuestionContentHash(q.promptAr));
      expect(q.answerKeySyncedPromptHash).toBe(q.promptHash);
      expect(q.answerKeyStatus).toBe("verified");
      expect(q.rubricAr.length).toBeGreaterThan(10);
    }

    // Slide 3 worked example MUST contain a real solved rectangle-area problem with numbers & units
    const workedSlide = pack.studentSlides.find(s => s.sectionRole === "worked_example");
    expect(workedSlide).toBeDefined();
    const workedText = workedSlide!.bullets.join(" ");
    expect(workedText).toMatch(/\d+\s*×\s*\d+\s*=\s*\d+/);
    expect(workedText).toContain("سم²");
  });

  it("F02/V06: changing lesson or grade under remedial_reading produces distinct non-static questions", () => {
    const g4Area = generateDifferentiatedTeachingPack({
      title: "حساب مساحة المستطيل",
      subject: "رياضيات",
      grade: "الصف الرابع الابتدائي",
      objective: "حساب مساحة المستطيل",
      learnerNeeds: { profile: "remedial_reading", descriptionAr: "دعم قراءة الأبعاد" },
    });
    const g5Area = generateDifferentiatedTeachingPack({
      title: "حساب مساحة المستطيل",
      subject: "رياضيات",
      grade: "الصف الخامس الابتدائي",
      objective: "حساب مساحة المستطيل",
      learnerNeeds: { profile: "remedial_reading", descriptionAr: "دعم قراءة الأبعاد" },
    });
    const g5Fractions = generateDifferentiatedTeachingPack({
      title: "الكسور المتكافئة",
      subject: "رياضيات",
      grade: "الصف الخامس الابتدائي",
      objective: "إيجاد كسور متكافئة",
      learnerNeeds: { profile: "remedial_reading", descriptionAr: "دعم قراءة المسائل" },
    });
    const g6Ops = generateDifferentiatedTeachingPack({
      title: "ترتيب العمليات الحسابية",
      subject: "رياضيات",
      grade: "الصف السادس الابتدائي",
      objective: "تطبيق العمليات الحسابية",
      learnerNeeds: { profile: "remedial_reading", descriptionAr: "دعم قراءة المسائل" },
    });

    expect(g4Area.questions[0]!.promptAr).not.toBe(g5Area.questions[0]!.promptAr);
    expect(g5Area.questions[0]!.promptAr).not.toBe(g5Fractions.questions[0]!.promptAr);
    expect(g5Fractions.questions[0]!.promptAr).not.toBe(g6Ops.questions[0]!.promptAr);
    expect(g6Ops.questions.map(q => q.promptAr).join("\n")).not.toContain("6 أقلام");
  });

  it("K02: editing a question to '15 + 25' recomputes 40 deterministically and NEVER exports stale '10 أقلام' in preview, server, or DOCX", async () => {
    const recomputed = tryDeterministicMathRecompute("لدى سارة 15 قلمًا وأضافت 25 قلمًا. ما مجموع الأقلام؟ (15 + 25)");
    expect(recomputed.recomputed).toBe(true);
    if (recomputed.recomputed) {
      expect(recomputed.numericResult).toBe(40);
      expect(recomputed.correctAnswerAr).toContain("40");
      expect(recomputed.correctAnswerAr).not.toContain("10 أقلام");
    }

    const caller = studioRouter.createCaller({
      user: SYNTHETIC_USER,
      req: { headers: {} } as never,
      res: {} as never,
    });

    const edited = await caller.generateDifferentiatedPack({
      title: "جمع الأعداد",
      subject: "رياضيات",
      grade: "الصف الخامس الابتدائي",
      stage: "ابتدائي",
      objective: "حل مسائل جمع عددين بدقة",
      learnerNeedsProfile: "remedial_reading",
      learnerNeedsDescriptionAr: "دعم القراءة",
      questionOverrides: [
        { number: 1, promptAr: "لدى سارة 15 قلمًا وأضافت 25 قلمًا. ما مجموع 15 + 25؟" },
      ],
    });

    expect(edited.teacherKeyExportBlocked).toBe(false);
    expect(edited.pack.questions[0]!.answerKeyStatus).toBe("recomputed_auto");
    expect(edited.pack.questions[0]!.correctAnswerAr).toContain("40");
    expect(edited.pack.questions[0]!.correctAnswerAr).not.toContain("10 أقلام");

    // Verify actual exported Teacher DOCX & Student DOCX XML
    expect(edited.teacherAnswerKeyDocx.blocked).toBe(false);
    const teacherZip = await JSZip.loadAsync(Buffer.from(edited.teacherAnswerKeyDocx.base64, "base64"));
    const teacherPlain = plainXml(await teacherZip.file("word/document.xml")!.async("string"));
    expect(teacherPlain).toContain("40");
    expect(teacherPlain).not.toContain("10 أقلام");

    const studentZip = await JSZip.loadAsync(Buffer.from(edited.studentWorksheetDocx.base64, "base64"));
    const studentPlain = plainXml(await studentZip.file("word/document.xml")!.async("string"));
    expect(studentPlain).toContain("15 + 25");
    expect(studentPlain).not.toContain("10 أقلام");
    expect(studentPlain).not.toContain("تلميح: تلميح:");
    // Multi-line answer space present
    expect((studentPlain.match(/____________________________________________/g) ?? []).length).toBeGreaterThanOrEqual(6);
  });

  it("K02: non-deterministic question edit IMMEDIATELY invalidates old key/solution/rubric and BLOCKS teacher-key export until human verification", async () => {
    const basePack = generateDifferentiatedTeachingPack({
      title: "حساب مساحة المستطيل",
      subject: "رياضيات",
      grade: "الصف الخامس الابتدائي",
      objective: "حساب مساحة المستطيل",
      learnerNeeds: { profile: "remedial_reading", descriptionAr: "صعوبة قراءة الأبعاد" },
    });
    const oldAnswer = basePack.questions[0]!.correctAnswerAr;
    expect(oldAnswer).toContain("40 سم²");

    const invalidatedPack = applyQuestionEditsToPack(basePack, [
      {
        number: 1,
        promptAr: "اشرح بأسلوبك متى نحتاج قياس المساحة في حياتنا اليومية مع ذكر مثالين من المدرسة.",
      },
    ]);

    const q1 = invalidatedPack.questions[0]!;
    expect(q1.answerKeyStatus).toBe("stale_requires_verification");
    expect(q1.correctAnswerAr).toBe("");
    expect(q1.solutionStepsAr).toBe("");
    expect(q1.rubricAr).toBe("");
    expect(invalidatedPack.teacherSlideGuide.map(g => g.expectedLearnerResponseAr).join(" ")).not.toContain(oldAnswer);

    const integrity = validatePackAnswerKeyIntegrity(invalidatedPack);
    expect(integrity.valid).toBe(false);
    expect(integrity.staleQuestionNumbers).toEqual([1]);

    // Direct export MUST refuse stale teacher key
    await expect(exportIsolatedStudioArtifacts(invalidatedPack)).rejects.toThrow(/حجب تصدير دليل ومفتاح المعلم/);

    // With allowBlockedTeacherKey, student artifacts still export safely while teacher key is explicitly blocked
    const blockedBundle = await exportIsolatedStudioArtifacts(invalidatedPack, { allowBlockedTeacherKey: true });
    expect(blockedBundle.teacherKeyExportBlocked).toBe(true);
    expect(blockedBundle.teacherAnswerKeyDocx.blocked).toBe(true);
    expect(blockedBundle.teacherAnswerKeyDocx.base64).toBe("");

    // After human verification, export succeeds with the new verified answer
    const verifiedPack = applyQuestionEditsToPack(invalidatedPack, [
      {
        number: 1,
        promptAr: q1.promptAr,
        verifiedAnswer: {
          correctAnswerAr: "مثلًا: حساب مساحة سجاد الصف ومساحة لوحة الإعلانات المدرسية.",
          solutionStepsAr: "ذكر مثالين واقعيين يتطلبان تغطية سطح بالوحدات المربعة.",
          humanVerified: true,
        },
      },
    ]);
    const verifiedBundle = await exportIsolatedStudioArtifacts(verifiedPack);
    expect(verifiedBundle.teacherKeyExportBlocked).toBe(false);
    expect(verifiedBundle.teacherAnswerKeyDocx.blocked).toBe(false);
  });

  it("V07: Student PPTX has real concrete worked example (fractions & rectangle area) and ZERO teacher notes or answer leaks", async () => {
    const marker = "SERS-R7-TEACHER-SECRET-991";
    const fracPack = generateDifferentiatedTeachingPack({
      title: "الكسور المتكافئة",
      subject: "رياضيات",
      grade: "الصف الخامس الابتدائي",
      objective: "إيجاد كسور متكافئة",
      learnerNeeds: { profile: "visual_scaffolding", descriptionAr: "تمثيل بصري" },
      teacherPrivateNote: marker,
    });
    const bundle = await exportIsolatedStudioArtifacts(fracPack);
    const pptxZip = await JSZip.loadAsync(bundle.studentSlidesPptx.buffer);
    const slideFiles = Object.keys(pptxZip.files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    const notesFiles = Object.keys(pptxZip.files).filter(f => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f));
    const slidesPlain = (await Promise.all(slideFiles.map(f => pptxZip.file(f)!.async("string")))).map(plainXml).join("\n");
    const notesPlain = (await Promise.all(notesFiles.map(f => pptxZip.file(f)!.async("string")))).map(plainXml).join("\n");

    expect(slidesPlain).toContain("2/4 = 1/2");
    expect(slidesPlain).not.toContain(marker);
    expect(notesPlain).not.toContain(marker);
    expect(notesPlain).not.toContain("ملاحظة المعلم");
  });
});

describe("R7.1 F03 + A15-A18 + A31 + A46 + A48 + B4 + X008: Small-Group Data-Layer Redaction & Exact Diagnostics Math", () => {
  it("F03/A31: rejects 101/100; with 4 scored (0, 50, 75, 100) + 1 absent, redacts min/max/bins BEFORE rendering cards, chart, table, XLSX, and cloud summary", () => {
    // 1. Out-of-range score 101/100 MUST be rejected without clamping
    const invalidRes = analyzeValidatedGradeSet({
      maxScore: 100,
      rows: [
        { name: "طالب 1", score: 0 },
        { name: "طالب 2", score: 50 },
        { name: "طالب 3", score: 75 },
        { name: "طالب 4", score: 100 },
        { name: "طالب 5", score: 101 },
      ],
    });
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.canExport).toBe(false);
    expect(invalidRes.invalidRows).toHaveLength(1);

    // 2. Change 5th learner to absent -> 4 scored (0, 50, 75, 100), unrounded avg = 56.25
    const fourScoredValidation = analyzeValidatedGradeSet({
      maxScore: 100,
      rows: [
        { name: "طالب 1", score: 0 },
        { name: "طالب 2", score: 50 },
        { name: "طالب 3", score: 75 },
        { name: "طالب 4", score: 100 },
        { name: "طالب 5", score: null, status: "absent" },
      ],
    });
    expect(fourScoredValidation.valid).toBe(true);
    expect(fourScoredValidation.stats?.total).toBe(4);
    expect(fourScoredValidation.stats?.absentCount).toBe(1);
    expect(fourScoredValidation.stats?.average).toBe(56.25);

    const aggView = buildRedactedGradeReportView(fourScoredValidation, "aggregate", {
      subject: "الرياضيات",
      grade: "الصف الخامس",
    });
    expect(aggView).not.toBeNull();
    expect(aggView!.smallGroupRedacted).toBe(true);
    expect(aggView!.highest).toBeNull();
    expect(aggView!.lowest).toBeNull();
    expect(aggView!.averageExact).toBe(56.25);
    expect(aggView!.averageDisplay).toBe("56.3");

    // Cards MUST NOT display min=0 or max=100
    const highestCard = aggView!.cards.find(c => c.key === "highest")!;
    const lowestCard = aggView!.cards.find(c => c.key === "lowest")!;
    expect(highestCard.redacted).toBe(true);
    expect(highestCard.rawValue).toBeNull();
    expect(highestCard.value).not.toBe("100");
    expect(lowestCard.redacted).toBe(true);
    expect(lowestCard.rawValue).toBeNull();
    expect(lowestCard.value).not.toBe("0");

    // Chart MUST be suppressed (zero bin counts!)
    expect(aggView!.chart.visible).toBe(false);
    expect(aggView!.chart.bins).toBeNull();
    expect(aggView!.chart.suppressionReasonAr).toContain("حماية خصوصية المجموعة الصغيرة");

    // Table MUST be suppressed
    expect(aggView!.table.mode).toBe("aggregate_redacted");
    expect(aggView!.table.bins).toBeNull();

    // Excel export MUST NOT leak student names, min=0, max=100, or bin counts
    expect(aggView!.xlsxExport.containsStudentNames).toBe(false);
    expect(aggView!.xlsxExport.smallGroupRedacted).toBe(true);
    const xlsxSerialized = JSON.stringify(aggView!.xlsxExport.rows);
    expect(xlsxSerialized).not.toContain("طالب 1");
    expect(xlsxSerialized).not.toContain("فئة: ممتاز");

    // Cloud summary MUST NOT leak min/max or distribution counts
    expect(aggView!.cloudSummaryText).not.toContain("أعلى درجة:");
    expect(aggView!.cloudSummaryText).not.toContain("أقل درجة:");
    expect(aggView!.cloudSummaryText).not.toContain("التوزيع:");

    // 3. Boundary: 5 scored learners -> smallGroupRedacted becomes false, still zero student names in aggregate mode
    const fiveScoredValidation = analyzeValidatedGradeSet({
      maxScore: 100,
      rows: [
        { name: "طالب 1", score: 0 },
        { name: "طالب 2", score: 50 },
        { name: "طالب 3", score: 75 },
        { name: "طالب 4", score: 85 },
        { name: "طالب 5", score: 100 },
        { name: "طالب 6", score: null, status: "exempt" },
      ],
    });
    const fiveAggView = buildRedactedGradeReportView(fiveScoredValidation, "aggregate");
    expect(fiveAggView!.smallGroupRedacted).toBe(false);
    expect(fiveAggView!.highest).toBe(100);
    expect(fiveAggView!.lowest).toBe(0);
    expect(fiveAggView!.chart.visible).toBe(true);
    expect(fiveAggView!.chart.bins).toHaveLength(5);
    expect(fiveAggView!.exemptCount).toBe(1);
    expect(fiveAggView!.xlsxExport.containsStudentNames).toBe(false);
  });

  it("B4: exact 12-learner reference math, S07 edit (9/12 -> 8/12 = 66.67%, +16.67pp), unrounded thresholds, and totals-only no-skill-inference", () => {
    const skills: SkillQuestionMapping[] = [
      { skillId: "A", skillName: "المهارة A", questionNumbers: [1, 2, 3, 4, 5], masteryThreshold: 4 },
      { skillId: "B", skillName: "المهارة B", questionNumbers: [6, 7, 8, 9, 10], masteryThreshold: 4 },
    ];

    // Exact B4 synthetic 12-learner dataset:
    // Pre mastery: 6/12 (50%), Post mastery: 9/12 (75%, +25pp)
    // Skill A post: 8/12 mastered; below threshold (<4/5): S07, S10, S11, S12
    // Skill B post: 10/12 mastered; below threshold (<4/5): S09, S11
    const baseLearners: ItemLevelLearnerInput[] = [
      { learnerId: "S01", preItems: "1111111111", postItems: "1111111111" }, // pre 10, post 10 (A:5, B:5)
      { learnerId: "S02", preItems: "1111011110", postItems: "1111111110" }, // pre 8, post 9 (A:5, B:4)
      { learnerId: "S03", preItems: "1111011110", postItems: "1111011111" }, // pre 8, post 9 (A:4, B:5)
      { learnerId: "S04", preItems: "1111011110", postItems: "1111011110" }, // pre 8, post 8 (A:4, B:4)
      { learnerId: "S05", preItems: "1111011110", postItems: "1111111110" }, // pre 8, post 9 (A:5, B:4)
      { learnerId: "S06", preItems: "1111011110", postItems: "1111011111" }, // pre 8, post 9 (A:4, B:5)
      { learnerId: "S07", preItems: "1100011100", postItems: "1110011111" }, // pre 5, post 8 (A:3<4, B:5)
      { learnerId: "S08", preItems: "1100011100", postItems: "1111011110" }, // pre 5, post 8 (A:4, B:4)
      { learnerId: "S09", preItems: "1100011000", postItems: "1111111100" }, // pre 4, post 8 (A:5, B:3<4)
      { learnerId: "S10", preItems: "1100011100", postItems: "1110011110" }, // pre 5, post 7 (A:3<4, B:4)
      { learnerId: "S11", preItems: "1000010000", postItems: "1100011000" }, // pre 2, post 4 (A:2<4, B:2<4)
      { learnerId: "S12", preItems: "1100011100", postItems: "1100011110" }, // pre 5, post 6 (A:2<4, B:4)
    ];

    const initial = analyzeItemLevelSkillMastery({
      learners: baseLearners,
      itemCount: 10,
      overallThreshold: 8,
      skillMap: skills,
    });

    expect(initial.preMasteredCount).toBe(6);
    expect(initial.postMasteredCount).toBe(9);
    expect(initial.deltaPercentagePoints).toBe(25);
    const skillA = initial.skills["A"]!;
    const skillB = initial.skills["B"]!;
    expect(skillA.postMasteredCount).toBe(8);
    expect(skillA.belowThresholdIds).toEqual(["S07", "S10", "S11", "S12"]);
    expect(skillB.postMasteredCount).toBe(10);
    expect(skillB.belowThresholdIds).toEqual(["S09", "S11"]);

    // Freeze snapshot immutability check before editing S07
    const frozenSnapshot = structuredClone(initial);

    // Edit S07 post from 1110011111 (8) to 1100011111 (7)
    const editedLearners = baseLearners.map(l =>
      l.learnerId === "S07" ? { ...l, postItems: "1100011111" } : l,
    );
    const afterEdit = analyzeItemLevelSkillMastery({
      learners: editedLearners,
      itemCount: 10,
      overallThreshold: 8,
      skillMap: skills,
    });

    expect(afterEdit.postMasteredCount).toBe(8);
    expect(afterEdit.postMasteredPct).toBe(66.67);
    expect(afterEdit.deltaPercentagePoints).toBe(16.67);
    // Skill A & B counts and memberships remain unchanged!
    expect(afterEdit.skills["A"]!.postMasteredCount).toBe(8);
    expect(afterEdit.skills["A"]!.belowThresholdIds).toEqual(["S07", "S10", "S11", "S12"]);
    expect(afterEdit.skills["B"]!.postMasteredCount).toBe(10);
    expect(afterEdit.skills["B"]!.belowThresholdIds).toEqual(["S09", "S11"]);
    // Frozen snapshot still reports 9/12
    expect(frozenSnapshot.postMasteredCount).toBe(9);

    // V14: totals-only mode NEVER infers skill mastery
    const totalsOnly = analyzeTotalsOnlyMastery({
      learners: [{ learnerId: "S01", preTotal: 6, postTotal: 9 }],
      scaleMax: 10,
      overallThreshold: 8,
    });
    expect(totalsOnly.skillDiagnosisAbstained).toBe(true);
    expect(totalsOnly.skillClaims).toEqual([]);
  });

  it("A16 + A17 + A46 + A48 + X008: unrounded threshold, zero-pairs handling, Arabic first row without header, and decimal answer key", () => {
    // A16: unrounded threshold (11.99 / 20 = 59.95% < 60% MUST fail even though it rounds to 60.0%)
    const unroundedRes = analyzeValidatedGradeSet({
      maxScore: 20,
      rows: [{ name: "طالب", score: 11.99 }],
    });
    expect(unroundedRes.rows[0]!.passed).toBe(false);
    expect(unroundedRes.stats!.passCount).toBe(0);

    // A17: zero pairs -> تعذرت المقارنة (null delta)
    const zeroPairs = analyzeDiagnosticPair({
      scaleMax: 20,
      rows: [
        { studentCode: "S1", preScore: 10, postScore: "غائب" },
        { studentCode: "S2", preScore: "معفى", postScore: 15 },
      ],
    });
    expect(zeroPairs.pairedCount).toBe(0);
    expect(zeroPairs.comparable).toBe(false);
    expect(zeroPairs.comparisonStatus).toBe("تعذرت المقارنة");
    expect(zeroPairs.delta).toBeNull();

    // A48: Arabic first row without CSV header preserved
    const noHeaderArabic = analyzeDiagnosticPair({
      scaleMax: 20,
      csvContent: "الطالب ١,0,20\nالطالب ٢,10,10",
    });
    expect(noHeaderArabic.pairedCount).toBe(2);
    expect(noHeaderArabic.delta).toBe(10);

    // A46: decimal answer key 2.5 -> second choice (index 1); Arabic letter ب -> index 1; missing key -> null (never index 0!)
    expect(resolveNafsCorrectOptionIndex(["1.5", "2.5", "3.5", "4.5"], "2.5")).toBe(1);
    expect(resolveNafsCorrectOptionIndex(["أول", "ثانٍ", "ثالث", "رابع"], "ب")).toBe(1);
    expect(resolveNafsCorrectOptionIndex(["أ", "ب", "ج", "د"], "")).toBeNull();
    const adapted = adaptNafsQuestionsToOnlineExam([
      { stem: "سؤال عشري", options: ["1.5", "2.5", "3.5", "4.5"], correctAnswer: "2.5" },
      { stem: "سؤال حرفي", options: ["أول", "ثانٍ", "ثالث", "رابع"], correctAnswer: "ب" },
      { stem: "سؤال بلا مفتاح", options: ["أ", "ب", "ج", "د"], correctAnswer: "" },
    ]);
    expect(adapted[0]!.correctIndex).toBe(1);
    expect(adapted[1]!.correctIndex).toBe(1);
    expect(adapted[2]!.needsReview).toBe(true);
    expect(adapted[2]!.correctIndex).toBeUndefined();
  });
});

describe("R7.1 F07 + A24-A27 + A32 + A52 + V05: Content Extraction >2000 Chars, Truthful AI Status, Role-Specific Practices & Governed Retrieval", () => {
  const criteriaList = [
    { id: "std-2", title: "التفاعل مع المجتمع المهني", subEvidences: [{ id: "std-2-1", title: "مجتمعات التعلم المهنية" }] },
    { id: "std-3", title: "التفاعل مع أولياء الأمور", subEvidences: [{ id: "std-3-1", title: "تواصل أولياء الأمور" }] },
    { id: "std-4", title: "التنويع في استراتيجيات التدريس", subEvidences: [{ id: "std-4-1", title: "التدريس المتمايز" }] },
  ];

  it("F07/A24/V05: classifyEvidenceContent extracts PDF, DOCX, and TXT beyond 2000 chars, returns excerpt/page + explained confidence + alternatives, and abstains on scanned PDFs", async () => {
    const caller = appRouter.createCaller({
      user: SYNTHETIC_USER,
      req: { headers: {} } as never,
      res: {} as never,
    });

    // 1. TXT > 2000 chars: filler of 2500 chars followed by real parent-communication evidence at char 2600+
    const longTxt = `${"مقدمة إدارية عامة للتنظيم الداخلي للمدرسة. ".repeat(70)}\nسجل تواصل مع أولياء الأمور واتفاقية دعم متابعة منزلية واستجابة ولي الأمر بتاريخ 2026-11-10.`;
    expect(longTxt.length).toBeGreaterThan(2500);
    const txtRes = await caller.ai.classifyEvidenceContent({
      assetId: 701,
      fileName: "محضر_مجتمع_تعلم_مهني.txt", // Misleading filename!
      mimeType: "text/plain",
      fileBase64: Buffer.from(longTxt, "utf8").toString("base64"),
      criteriaList,
    });
    expect(txtRes.success).toBe(true);
    expect(txtRes.extractedCharCount).toBeGreaterThan(2500);
    expect(txtRes.classification?.standardId).toBe("std-3");
    expect(txtRes.provenance.excerpt).toContain("أولياء الأمور");
    expect(txtRes.confidenceExplanationAr).toContain("%");
    expect(txtRes.alternatives.length).toBeGreaterThan(0);

    // 2. Real DOCX extraction (misleading filename, real differentiated strategy content)
    const docxRes = await exportStudioDocx({
      title: "مستند داخلي",
      sections: [
        {
          heading: "التنفيذ الفعلي",
          paragraphs: [
            "تم تنفيذ استراتيجية التدريس المتمايز والتعلم التعاوني وسقالات التعلم وتنويع التدريس مع تكييف النشاط لحاجتين مختلفتين بتاريخ 2026-11-12.",
          ],
        },
      ],
    });
    const docxClassify = await caller.ai.classifyEvidenceContent({
      assetId: 702,
      fileName: "سجل_أولياء_الأمور.docx", // Misleading filename!
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fileBase64: docxRes.base64,
      criteriaList,
    });
    expect(docxClassify.success).toBe(true);
    expect(docxClassify.classification?.standardId).toBe("std-4");
    expect(docxClassify.provenance.excerpt).toContain("التدريس المتمايز");

    // 3. Real digital PDF extraction
    const digitalPdf = makeDigitalPdfBuffer([
      "PLC peer observation meeting minutes",
      "Executed with 6 teachers on 2026-11-14",
    ]);
    const pdfClassify = await caller.ai.classifyEvidenceContent({
      assetId: 703,
      fileName: "unrelated_receipt.pdf",
      mimeType: "application/pdf",
      fileBase64: digitalPdf.toString("base64"),
      criteriaList,
    });
    expect(pdfClassify.success).toBe(true);
    expect(pdfClassify.classification?.standardId).toBe("std-2");
    expect(pdfClassify.provenance.page).toBe(1);

    // 4. Scanned image-only PDF without OCR MUST abstain and request manual review (NEVER guess from filename!)
    const scannedPdf = makeScannedPdfBuffer();
    const scannedClassify = await caller.ai.classifyEvidenceContent({
      assetId: 704,
      fileName: "محضر_مجتمع_تعلم_مهني.pdf",
      mimeType: "application/pdf",
      fileBase64: scannedPdf.toString("base64"),
      ocrAllowed: false,
      criteriaList,
    });
    expect(scannedClassify.abstained).toBe(true);
    expect(scannedClassify.classification).toBeNull();
    expect(scannedClassify.requiresManualReview).toBe(true);
    expect(scannedClassify.limitedSignalDisclosed).toBe(true);
  });

  it("F07: truthful AI provider availability status NEVER claims 'ذكاء مفعّل' when disabled or unconfigured", () => {
    const disabledStatus = getTruthfulAiProviderStatus({ SERS_AI_ENABLED: "0" });
    expect(disabledStatus.available).toBe(false);
    expect(disabledStatus.statusLabelAr).not.toContain("ذكاء مفعّل");
    expect(disabledStatus.statusLabelAr).toContain("غير مفعّل");

    const unconfiguredStatus = getTruthfulAiProviderStatus({ SERS_AI_ENABLED: "1" });
    expect(unconfiguredStatus.available).toBe(false);
    expect(unconfiguredStatus.statusLabelAr).not.toContain("ذكاء مفعّل");
    expect(unconfiguredStatus.statusLabelAr).toContain("غير مهيّأ");

    const availableStatus = getTruthfulAiProviderStatus({
      SERS_AI_ENABLED: "1",
      GEMINI_API_KEY: "SYNTHETIC_KEY_1",
    });
    expect(availableStatus.available).toBe(true);
    expect(availableStatus.providerId).toBe("gemini");
    expect(availableStatus.keySlotCount).toBe(1);
  });

  it("F07: CriterionPracticeOutline replaces generic 4 repeated options with role- and criterion-specific practices & indicators", () => {
    const std1 = resolveRoleCriterionPracticeIndicators("teacher", "std-1", "أداء الواجبات الوظيفية");
    const std2 = resolveRoleCriterionPracticeIndicators("teacher", "std-2", "التفاعل مع المجتمع المهني");
    const std3 = resolveRoleCriterionPracticeIndicators("teacher", "std-3", "التفاعل مع أولياء الأمور");
    const lab = resolveRoleCriterionPracticeIndicators("lab_technician", "lab-8", "جاهزية المختبر");
    const health = resolveRoleCriterionPracticeIndicators("health_counselor", "hc-3", "التوعية الصحية");

    // Distinct sets across criteria & roles (zero generic copy-paste!)
    expect(std1.map(i => i.titleAr)).not.toEqual(std2.map(i => i.titleAr));
    expect(std2.map(i => i.titleAr)).not.toEqual(std3.map(i => i.titleAr));
    expect(lab.map(i => i.titleAr)).not.toEqual(std1.map(i => i.titleAr));
    expect(health.map(i => i.titleAr)).not.toEqual(lab.map(i => i.titleAr));

    // Evaluating supporting_material vs execution_proof honestly
    const evaluated = evaluateRoleCriterionPractices("teacher", "std-2", "المجتمع المهني", [
      { id: "e1", type: "text", text: "محضر لقاء مجتمع التعلم المهني PLC بتاريخ 2026-11-01", materialRole: "execution_proof", lifecycleStatus: "saved_locally" } as any,
      { id: "e2", type: "text", text: "خطة زيارة صفية مساندة قبل التنفيذ", materialRole: "supporting_material", lifecycleStatus: "saved_locally" } as any,
    ]);
    expect(evaluated.find(x => x.id === "std2-plc")?.satisfied).toBe(true);
    expect(evaluated.find(x => x.id === "std2-visits")?.satisfied).toBe(false);
    expect(evaluated.find(x => x.id === "std2-visits")?.supportingOnly).toBe(true);
  });

  it("F07/A32: governed retrieval wired into generation improves grounding on held-out cases with zero cross-school personal leakage", () => {
    const library = new CuratedReferenceLibrary();
    // Register a private record for School A (user 99, school 999) — MUST NOT leak into School B (user 42, school 202)!
    library.register({
      id: "school-a-private-secret",
      category: "user_private_record",
      titleAr: "ملاحظة خاصة بمدرسة أ",
      source: "مدرسة أ",
      owner: "مستخدم 99",
      scope: "user_private",
      schoolId: 999,
      ownerUserId: 99,
      role: "teacher",
      academicYear: "1447-1448",
      version: "v1",
      approvedUse: "خاص بالمستخدم فقط",
      deletionPath: "private://99",
      lastReviewedAt: "2026-12-22",
      rights: {
        inspection: true,
        layoutReproduction: false,
        rendering: true,
        extraction: true,
        retrievalIndexing: true,
        training: false,
        redistribution: false,
      },
      patternSummaryAr: "سر مدرسة أ 999-PRIVATE-TOKEN",
      variableContentAr: "محتوى خاص 999-PRIVATE-TOKEN",
    });

    const heldOutCases = [
      {
        title: "حساب مساحة المستطيل",
        subject: "رياضيات",
        grade: "الصف الخامس الابتدائي",
        objective: "حساب مساحة المستطيل بالوحدات المربعة",
        learnerNeeds: { profile: "remedial_reading" as const, descriptionAr: "دعم قراءة الأبعاد" },
      },
      {
        title: "الكسور المتكافئة",
        subject: "رياضيات",
        grade: "الصف الرابع الابتدائي",
        objective: "إيجاد كسور متكافئة وتمثيلها",
        learnerNeeds: { profile: "visual_scaffolding" as const, descriptionAr: "تمثيل بصري" },
      },
    ];

    const evalReport = evaluateRetrievalGroundedGeneration(heldOutCases, library, {
      userId: 42,
      schoolId: 202,
      role: "teacher",
      academicYear: "1447-1448",
      subject: "رياضيات",
    });

    expect(evalReport.caseCount).toBe(2);
    expect(evalReport.withoutRetrievalAvgCitations).toBe(0);
    expect(evalReport.withRetrievalAvgCitations).toBeGreaterThan(0);
    expect(evalReport.withRetrievalAvgScaffolds).toBeGreaterThan(evalReport.withoutRetrievalAvgScaffolds);
    expect(evalReport.improvedWithRetrieval).toBe(true);

    // Verify ZERO leakage of School A's private record into School B's generated pack
    const schoolBPack = generateDifferentiatedTeachingPack({
      ...heldOutCases[0]!,
      curatedLibrary: library,
      retrievalContext: { userId: 42, schoolId: 202, role: "teacher", academicYear: "1447-1448" },
    });
    expect(JSON.stringify(schoolBPack)).not.toContain("999-PRIVATE-TOKEN");
    expect(schoolBPack.retrievedReferences.map(r => r.id)).not.toContain("school-a-private-secret");
  });
});

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  classToolPresets,
  omrAssessments,
  omrEssayDrafts,
  omrScanSubmissions,
  qudratStudyPlans,
} from "../drizzle/omr";
import * as rootSchema from "../drizzle/schema";
import { users } from "../drizzle/schema";
import { diagnosticPairs } from "../drizzle/school-modules";
import {
  containsForbiddenImagePayload,
  isOfficialFinalExamType,
  OMR_ALLOWED_ASSESSMENT_TYPES,
  OMR_PROHIBITED_ASSESSMENT_TYPE,
  scoreOmrSubmission,
  type OmrQuestionKey,
  type OmrScannedQuestionAnswer,
} from "../shared/omr-contracts";
import { getDb } from "./db";
import { closeBrowser } from "./pdf-renderer";
import { appRouter } from "./routers";
import {
  computeOmrItemAnalysis,
  scoreEssayDeterministicLocal,
} from "./v8-omr-analytics";
import { setOmrSheetPdfRendererForTests } from "./v8-omr-router";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function makeCtx(user: { id: number; role?: "user" | "admin" } | null, ip = "10.66.0.1") {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s6-omr-${user.id}`,
          name: `معلم ${user.id}`,
          email: null,
          role: user.role ?? "user",
        } as never)
      : null,
    req: { ip, headers: { host: "localhost:3000" }, socket: { remoteAddress: ip } } as never,
    res: { clearCookie: vi.fn(), cookie: vi.fn(), setHeader: vi.fn() } as never,
  };
}

function makeAnswerKey(choices: number[], skillPrefix = "مهارة"): OmrQuestionKey[] {
  return choices.map((correctChoiceIndex, idx) => ({
    questionNumber: idx + 1,
    correctChoiceIndex,
    points: 1,
    skillTag: `${skillPrefix} ${idx + 1}`,
  }));
}

function makeScannedAnswers(
  selections: Array<number | null>,
  options?: { flaggedAt?: number[]; doubleMarkAt?: number[] },
): OmrScannedQuestionAnswer[] {
  const flaggedSet = new Set(options?.flaggedAt ?? []);
  const doubleSet = new Set(options?.doubleMarkAt ?? []);
  return selections.map((sel, idx) => {
    const q = idx + 1;
    const isDouble = doubleSet.has(q);
    const isFlagged = flaggedSet.has(q) || isDouble;
    const fillRatios = [0.05, 0.05, 0.05, 0.05];
    if (sel !== null && sel >= 0 && sel < 4) {
      fillRatios[sel] = 0.92;
    }
    if (isDouble) {
      fillRatios[0] = 0.88;
      fillRatios[1] = 0.84;
    }
    return {
      questionNumber: q,
      selectedChoiceIndex: isDouble ? null : sel,
      status: isDouble
        ? "double_mark"
        : sel === null
          ? "blank"
          : isFlagged
            ? "low_confidence"
            : "selected",
      confidence: isFlagged ? 0.52 : 0.96,
      fillRatios,
      needsHitl: isFlagged,
    };
  });
}

// ─── 1. Hermetic Contract, Schema & Psychometrics Tests ──────────────────────

describe("v8.1-S6 OMR — schema, PDPL zero-image guard & scoring contracts", () => {
  it("exports all 5 MySQL 8.4 tables in drizzle/omr.ts and drizzle/schema.ts with zero Postgres & official_final_exam excluded from DB enum", () => {
    const tables = [
      { exportName: "omrAssessments", sqlName: "omr_assessments", table: omrAssessments },
      { exportName: "omrScanSubmissions", sqlName: "omr_scan_submissions", table: omrScanSubmissions },
      { exportName: "omrEssayDrafts", sqlName: "omr_essay_drafts", table: omrEssayDrafts },
      { exportName: "qudratStudyPlans", sqlName: "qudrat_study_plans", table: qudratStudyPlans },
      { exportName: "classToolPresets", sqlName: "class_tool_presets", table: classToolPresets },
    ] as const;

    for (const entry of tables) {
      const cfg = getTableConfig(entry.table);
      expect(cfg.name).toBe(entry.sqlName);
      expect((rootSchema as Record<string, unknown>)[entry.exportName]).toBe(entry.table);
      expect(cfg.name.length).toBeLessThanOrEqual(64);
      for (const idx of cfg.indexes) expect(idx.config.name.length).toBeLessThanOrEqual(64);
      for (const fk of cfg.foreignKeys) expect(fk.getName().length).toBeLessThanOrEqual(64);
    }

    const src = readFileSync(path.join(REPO_ROOT, "drizzle/omr.ts"), "utf8");
    expect(src).toContain("drizzle-orm/mysql-core");
    expect(src).not.toMatch(/drizzle-orm\/pg-core|pgTable|pgEnum/);

    expect(OMR_ALLOWED_ASSESSMENT_TYPES).not.toContain(OMR_PROHIBITED_ASSESSMENT_TYPE);
    expect(isOfficialFinalExamType("official_final_exam")).toBe(true);
    expect(isOfficialFinalExamType("diagnostic")).toBe(false);
  });

  it("strictly detects raw images, base64 blobs, data URLs, forbidden keys, and binary buffers (PDPL zero-cloud-image)", () => {
    expect(
      containsForbiddenImagePayload({
        assessmentId: 1,
        studentCode: "S01",
        answers: makeScannedAnswers([0, 1, 2, 3, 0]),
      }).detected,
    ).toBe(false);

    expect(
      containsForbiddenImagePayload({
        assessmentId: 1,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk",
      }).detected,
    ).toBe(true);

    expect(
      containsForbiddenImagePayload({
        studentName: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD",
      }).detected,
    ).toBe(true);

    expect(
      containsForbiddenImagePayload({
        nested: { sheetImage: "anything-non-empty" },
      }).detected,
    ).toBe(true);

    expect(
      containsForbiddenImagePayload({
        nested: { buf: new Uint8Array([1, 2, 3, 4]) },
      }).detected,
    ).toBe(true);

    expect(
      containsForbiddenImagePayload({
        note: "A".repeat(2500),
      }).detected,
    ).toBe(true);
  });

  it("scores OMR answers accurately with HITL overrides, multi-key credit, and cancelled items", () => {
    const key: OmrQuestionKey[] = [
      { questionNumber: 1, correctChoiceIndex: 0, points: 2 },
      { questionNumber: 2, correctChoiceIndex: 1, acceptedChoiceIndices: [2], points: 1.5 },
      { questionNumber: 3, correctChoiceIndex: 3, points: 1 },
      { questionNumber: 4, correctChoiceIndex: 0, points: 1, cancelled: true },
      { questionNumber: 5, correctChoiceIndex: 2, points: 1 },
    ];
    const raw = makeScannedAnswers([0, 2, null, 1, 2], { doubleMarkAt: [3] });
    const preOverride = scoreOmrSubmission({ answerKey: key, rawAnswers: raw });
    // Q1=2, Q2=1.5 (accepted alt), Q3=0 (double), Q4=cancelled(excluded), Q5=1 => 4.5 / 5.5
    expect(preOverride.score).toBe(4.5);
    expect(preOverride.maxScore).toBe(5.5);
    expect(preOverride.doubleMarkCount).toBe(1);
    expect(preOverride.flaggedQuestionNumbers).toEqual([3]);

    const afterOverride = scoreOmrSubmission({
      answerKey: key,
      rawAnswers: raw,
      overrides: [
        {
          questionNumber: 3,
          previousChoiceIndex: null,
          resolvedChoiceIndex: 3,
          resolutionAction: "accept_choice",
          reason: "شطب الطالب أ واختار د بوضوح",
        },
      ],
    });
    expect(afterOverride.score).toBe(5.5);
    expect(afterOverride.percentage).toBe(100);
    expect(afterOverride.doubleMarkCount).toBe(0);
  });
});

describe("v8.1-S6 OMR — KS-10 Item Analysis & C-12 Essay Assist math", () => {
  it("computes exact Difficulty Index P, Upper/Lower 27% Discrimination D, Distractors, and KR-20 reliability", () => {
    // 10 students, 5 items:
    // Q1: perfect discriminator (top 5 correct, bottom 5 wrong) -> P = 0.5, D = +1.0
    // Q2: good discriminator (top 7 correct, bottom 3 wrong) -> P = 0.7, D = +1.0
    // Q3: negative discriminator (top 3 wrong, bottom 3 correct) -> D < 0 (miskeyed flag!)
    // Q4: too easy (all 10 correct) -> P = 1.0, D = 0
    // Q5: optimal (top 6 correct, bottom 4 wrong) -> P = 0.6, D = +1.0
    const key = makeAnswerKey([0, 1, 2, 3, 0], "معيار");
    const patterns: Array<{ code: string; ans: number[] }> = [
      { code: "S01", ans: [0, 1, 0, 3, 0] }, // 4
      { code: "S02", ans: [0, 1, 0, 3, 0] }, // 4
      { code: "S03", ans: [0, 1, 0, 3, 0] }, // 4
      { code: "S04", ans: [0, 1, 2, 3, 0] }, // 5
      { code: "S05", ans: [0, 1, 2, 3, 0] }, // 5
      { code: "S06", ans: [1, 1, 1, 3, 0] }, // 3
      { code: "S07", ans: [1, 1, 1, 3, 1] }, // 2
      { code: "S08", ans: [1, 0, 2, 3, 1] }, // 2
      { code: "S09", ans: [1, 0, 2, 3, 1] }, // 2
      { code: "S10", ans: [1, 0, 2, 3, 1] }, // 2
    ];

    const report = computeOmrItemAnalysis({
      assessmentId: 42,
      choiceCount: 4,
      answerKey: key,
      passThresholdPercent: 60,
      submissions: patterns.map(p => ({
        studentCode: p.code,
        rawAnswers: makeScannedAnswers(p.ans),
      })),
    });

    expect(report.totalSubmissions).toBe(10);
    // round(10 * 0.27) = 3 students in upper and 3 in lower
    expect(report.upperGroupSize).toBe(3);
    expect(report.lowerGroupSize).toBe(3);

    const q1 = report.items[0]!;
    expect(q1.difficultyIndexP).toBe(0.5);
    expect(q1.difficultyBand).toBe("optimal");
    expect(q1.discriminationIndexD).toBe(1);
    expect(q1.discriminationBand).toBe("excellent");

    // Top 3 are S04(5), S05(5), S01(4) => 2/3 correct on Q3; Bottom 3 are S08(2), S09(2), S10(2) => 3/3 correct on Q3 => D = 2/3 - 1 = -0.3333
    const q3 = report.items[2]!;
    expect(q3.discriminationIndexD).toBeLessThan(0);
    expect(q3.discriminationBand).toBe("negative");
    expect(q3.flaggedForReview).toBe(true);
    expect(q3.recommendationAr).toContain("تمييز سالب");

    const q4 = report.items[3]!;
    expect(q4.difficultyIndexP).toBe(1);
    expect(q4.difficultyBand).toBe("too_easy");

    // Verify KR-20 closed form manually:
    // Totals: [4,4,4,5,5,3,2,2,2,2], mean = 3.3
    // Sample variance = sum((x - 3.3)^2) / 9 = (3*0.49 + 2*2.89 + 0.09 + 4*1.69)/9 = (1.47 + 5.78 + 0.09 + 6.76)/9 = 14.1/9 = 1.5666667
    // p = [0.5, 0.7, 0.5, 1.0, 0.6] => sum(p*q) = 0.25 + 0.21 + 0.25 + 0 + 0.24 = 0.95
    // KR-20 = (5/4) * (1 - 0.95 / 1.5666667) = 1.25 * 0.393617 = 0.4920
    expect(report.kr20Reliability).toBeCloseTo(0.492, 3);
    expect(q1.distractorDistribution).toHaveLength(4);
    expect(q1.distractorDistribution[0]!.isCorrect).toBe(true);
    expect(q1.distractorDistribution[1]!.isPlausibleDistractor).toBe(true);
  });

  it("scores Arabic essays deterministically with Arabic normalization and NEVER auto-confirms", () => {
    const draft = scoreEssayDeterministicLocal({
      questionPromptAr: "اشرح عملية البناء الضوئي في النبات.",
      modelAnswerAr: "يمتص النبات ضوء الشمس والماء وثاني أكسيد الكربون لإنتاج الجلوكوز والأكسجين.",
      studentResponseText:
        "يقوم النبات بامتصاص ضوء الشمس والماء وثاني اكسيد الكربون لانتاج الجلوكوز والاكسجين.",
      rubricCriteria: [
        {
          id: "c1",
          titleAr: "المدخلات الأساسية",
          maxPoints: 3,
          keywords: ["ضوء الشمس", "الماء", "ثاني أكسيد الكربون"],
        },
        {
          id: "c2",
          titleAr: "النواتج النهائية",
          maxPoints: 2,
          keywords: ["الجلوكوز", "الأكسجين"],
        },
      ],
    });

    expect(draft.source).toBe("deterministic_local");
    expect(draft.teacherConfirmed).toBe(false);
    expect(draft.status).toBe("draft_unconfirmed");
    expect(draft.maxScore).toBe(5);
    expect(draft.suggestedScore).toBe(5);
    expect(draft.criterionScores).toHaveLength(2);
    expect(draft.feedbackAr).toContain("تتطلب تأكيد المعلم");
  });

  it("rejects unauthenticated OMR calls cleanly", async () => {
    const caller = appRouter.createCaller(makeCtx(null));
    await expect(caller.omr.listAssessments()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller.omr.createAssessment({
        title: "اختبار غير مصرح",
        assessmentType: "diagnostic",
        sheetLayout: "a4_30_rtl",
        questionCount: 5,
        choiceCount: 4,
        formCode: "A",
        answerKey: makeAnswerKey([0, 1, 2, 3, 0]),
        passThresholdPercent: 60,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

// ─── 2. Live MySQL 8.4 Integration Tests (`sers_qa`) ─────────────────────────

const HAS_LIVE_MYSQL = Boolean(process.env.DATABASE_URL);

describe.skipIf(!HAS_LIVE_MYSQL)("v8.1-S6 OMR — Live MySQL 8.4 integration & security gates", () => {
  let teacherAId = 0;
  let teacherBId = 0;
  const createdDiagPairIds: number[] = [];

  beforeAll(async () => {
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL configured but getDb() returned null");

    const runId = randomUUID().slice(0, 8);
    const [insA] = await db
      .insert(users)
      .values({
        openId: `s6-omr-teacher-a-${runId}`,
        name: "أ. عبدالله السبيعي",
        email: `omr-a-${runId}@sers.test`,
        role: "user",
      })
      .$returningId();
    const [insB] = await db
      .insert(users)
      .values({
        openId: `s6-omr-teacher-b-${runId}`,
        name: "أ. نورة القحطاني",
        email: `omr-b-${runId}@sers.test`,
        role: "user",
      })
      .$returningId();

    teacherAId = insA!.id;
    teacherBId = insB!.id;
  });

  afterAll(async () => {
    setOmrSheetPdfRendererForTests(null);
    await closeBrowser().catch(() => {});
    const db = await getDb();
    if (!db) return;
    if (createdDiagPairIds.length > 0) {
      await db.delete(diagnosticPairs).where(inArray(diagnosticPairs.id, createdDiagPairIds));
    }
    const ids = [teacherAId, teacherBId].filter(id => id > 0);
    if (ids.length > 0) {
      await db.delete(users).where(inArray(users.id, ids));
    }
  });

  it("enforces HARD 403 FORBIDDEN on assessmentType === 'official_final_exam' (Saudi 2025 Exam Guide)", async () => {
    const callerA = appRouter.createCaller(makeCtx({ id: teacherAId }));
    await expect(
      callerA.omr.createAssessment({
        title: "اختبار نهائي رسمي محظور",
        subject: "الرياضيات",
        grade: "الثالث المتوسط",
        assessmentType: "official_final_exam",
        sheetLayout: "a4_30_rtl",
        questionCount: 10,
        choiceCount: 4,
        formCode: "A",
        answerKey: makeAnswerKey([0, 1, 2, 3, 0, 1, 2, 3, 0, 1]),
        passThresholdPercent: 60,
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("rejects raw image/base64/dataURL payloads on submission ingestion & batch sync (PDPL 0 cloud images)", async () => {
    const callerA = appRouter.createCaller(makeCtx({ id: teacherAId }));
    const created = await callerA.omr.createAssessment({
      title: "اختبار تكويني — حارس الصور",
      subject: "العلوم",
      grade: "الأول المتوسط",
      assessmentType: "formative_quiz",
      sheetLayout: "a5_15_rtl",
      questionCount: 5,
      choiceCount: 4,
      formCode: "A",
      answerKey: makeAnswerKey([0, 1, 2, 3, 0]),
      passThresholdPercent: 60,
    });

    const basePayload = {
      assessmentId: created.id,
      studentCode: "STU-IMG-1",
      formCode: "A" as const,
      idempotencyKey: `img-rej-${randomUUID()}`,
      replaceExisting: false,
      meanConfidence: 0.95,
      answers: makeScannedAnswers([0, 1, 2, 3, 0]),
    };

    // Extra field with PNG base64
    await expect(
      callerA.omr.ingestSubmission({
        ...basePayload,
        imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk",
      } as never),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Extra field with data:image/jpeg URI
    await expect(
      callerA.omr.ingestSubmission({
        ...basePayload,
        idempotencyKey: `img-rej-2-${randomUUID()}`,
        dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD",
      } as never),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Smuggled inside studentName
    await expect(
      callerA.omr.ingestSubmission({
        ...basePayload,
        idempotencyKey: `img-rej-3-${randomUUID()}`,
        studentName: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Smuggled in batch sync
    await expect(
      callerA.omr.ingestBatch({
        assessmentId: created.id,
        submissions: [
          {
            ...basePayload,
            idempotencyKey: `img-rej-4-${randomUUID()}`,
            sheetImage: "raw-scan-blob",
          } as never,
        ],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("runs HITL resolution, atomic <100ms regrade across 30 students, Item Analysis, DIAG-PAIR link, Essay Assist gate, and strict cross-user IDOR isolation", async () => {
    const callerA = appRouter.createCaller(makeCtx({ id: teacherAId }));
    const callerB = appRouter.createCaller(makeCtx({ id: teacherBId }));

    // 1. Create diagnostic pre-test assessment
    const initialKey = makeAnswerKey([0, 1, 2, 3, 0], "مهارة التشخيص");
    const preAssess = await callerA.omr.createAssessment({
      title: "اختبار تشخيصي قبلي — رياضيات",
      subject: "الرياضيات",
      grade: "السادس الابتدائي",
      assessmentType: "diagnostic",
      sheetLayout: "a4_30_rtl",
      questionCount: 5,
      choiceCount: 4,
      formCode: "A",
      answerKey: initialKey,
      passThresholdPercent: 60,
    });

    // 2. Ingest 1 flagged submission (needs HITL) and verify HITL resolution
    const flaggedRes = await callerA.omr.ingestSubmission({
      assessmentId: preAssess.id,
      studentCode: "ST-001",
      studentName: "طالب ١",
      formCode: "A",
      idempotencyKey: `sub-st001-${randomUUID()}`,
      replaceExisting: false,
      meanConfidence: 0.72,
      answers: makeScannedAnswers([0, 1, null, 3, 0], { doubleMarkAt: [3] }),
    });
    expect(flaggedRes.submission.status).toBe("needs_review");
    expect(flaggedRes.submission.score).toBe(4);
    expect(flaggedRes.submission.flaggedQuestions).toEqual([3]);

    // Idempotent replay does NOT duplicate
    const replayRes = await callerA.omr.ingestSubmission({
      assessmentId: preAssess.id,
      studentCode: "ST-001",
      formCode: "A",
      idempotencyKey: flaggedRes.submission.idempotencyKey,
      replaceExisting: false,
      meanConfidence: 0.72,
      answers: makeScannedAnswers([0, 1, null, 3, 0], { doubleMarkAt: [3] }),
    });
    expect(replayRes.deduplicated).toBe(true);
    expect(replayRes.submission.id).toBe(flaggedRes.submission.id);

    // Duplicate student without replaceExisting throws CONFLICT
    await expect(
      callerA.omr.ingestSubmission({
        assessmentId: preAssess.id,
        studentCode: "ST-001",
        formCode: "A",
        idempotencyKey: `dup-st001-${randomUUID()}`,
        replaceExisting: false,
        meanConfidence: 0.95,
        answers: makeScannedAnswers([0, 1, 2, 3, 0]),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Resolve HITL question #3 -> choice 2 (correct!) => 5/5 verified
    const resolved = await callerA.omr.resolveHitl({
      submissionId: flaggedRes.submission.id,
      overrides: [
        {
          questionNumber: 3,
          previousChoiceIndex: null,
          resolvedChoiceIndex: 2,
          resolutionAction: "accept_choice",
          reason: "تأكيد المعلم بعد فحص الشطب",
        },
      ],
      markVerified: true,
    });
    expect(resolved.status).toBe("verified");
    expect(resolved.score).toBe(5);
    expect(resolved.flaggedQuestions).toEqual([]);
    expect(resolved.teacherOverrides).toHaveLength(1);
    expect(resolved.teacherOverrides[0]!.resolvedByUserId).toBe(teacherAId);

    // 3. Batch-ingest 29 more students (total = 30 students)
    const batchSubs = Array.from({ length: 29 }, (_, idx) => {
      const n = idx + 2;
      const code = `ST-${String(n).padStart(3, "0")}`;
      // Varying mastery patterns so KR-20 and D are realistic
      const choices =
        n <= 10
          ? [0, 1, 2, 3, 0] // 5/5
          : n <= 20
            ? [0, 1, 2, 0, 1] // 3/5
            : [1, 0, 0, 3, 1]; // 1/5
      return {
        assessmentId: preAssess.id,
        studentCode: code,
        studentName: `طالب ${n}`,
        formCode: "A" as const,
        idempotencyKey: `batch-${code}-${randomUUID()}`,
        replaceExisting: false,
        meanConfidence: 0.94,
        answers: makeScannedAnswers(choices),
      };
    });

    const batchRes = await callerA.omr.ingestBatch({
      assessmentId: preAssess.id,
      submissions: batchSubs,
    });
    expect(batchRes.ingestedCount).toBe(29);
    expect(batchRes.conflictCount).toBe(0);

    // 4. Atomic <100ms re-grade on answer-key change (flip Q1 from 0 -> 1)
    const updatedKey = makeAnswerKey([1, 1, 2, 3, 0], "مهارة التشخيص");
    const regradeRes = await callerA.omr.updateAnswerKey({
      assessmentId: preAssess.id,
      answerKey: updatedKey,
    });
    expect(regradeRes.regradedCount).toBe(30);
    expect(regradeRes.keyVersion).toBe(2);
    expect(regradeRes.durationMs).toBeLessThan(100);

    // Verify ST-001 dropped from 5/5 to 4/5 after Q1 flipped, and gradedKeyVersion === 2
    const detailAfterRegrade = await callerA.omr.getAssessment({ assessmentId: preAssess.id });
    const st001After = detailAfterRegrade.submissions.find(s => s.studentCode === "ST-001");
    expect(st001After?.score).toBe(4);
    expect(st001After?.gradedKeyVersion).toBe(2);

    // Flip key back to original via regradeAssessment
    const restoreRes = await callerA.omr.regradeAssessment({
      assessmentId: preAssess.id,
      answerKey: initialKey,
    });
    expect(restoreRes.regradedCount).toBe(30);
    expect(restoreRes.keyVersion).toBe(3);
    expect(restoreRes.durationMs).toBeLessThan(100);

    // 5. KS-10 Item Analysis live query
    const analysis = await callerA.omr.itemAnalysis({ assessmentId: preAssess.id });
    expect(analysis.totalSubmissions).toBe(30);
    expect(analysis.upperGroupSize).toBe(8);
    expect(analysis.lowerGroupSize).toBe(8);
    expect(analysis.items).toHaveLength(5);
    expect(analysis.kr20Reliability).not.toBeNull();
    expect(analysis.kr20Reliability!).toBeGreaterThan(0.5);
    expect(analysis.weakestSkills.length).toBeGreaterThan(0);

    // 6. DIAG-PAIR linkage (pre + post)
    const preLink = await callerA.omr.linkDiagnosticPair({
      assessmentId: preAssess.id,
      phase: "pre",
      createNewPairTitle: "قياس الفاقد التعليمي — رياضيات 6",
    });
    createdDiagPairIds.push(preLink.diagnosticPairId);
    expect(preLink.syncedStudentCount).toBe(30);
    expect(preLink.pairedCount).toBe(0);

    const postAssess = await callerA.omr.createAssessment({
      title: "اختبار تشخيصي بعدي — رياضيات",
      subject: "الرياضيات",
      grade: "السادس الابتدائي",
      assessmentType: "diagnostic",
      sheetLayout: "a4_30_rtl",
      questionCount: 5,
      choiceCount: 4,
      formCode: "A",
      answerKey: initialKey,
      passThresholdPercent: 60,
    });
    await callerA.omr.ingestBatch({
      assessmentId: postAssess.id,
      submissions: [
        {
          assessmentId: postAssess.id,
          studentCode: "ST-001",
          formCode: "A",
          idempotencyKey: `post-st001-${randomUUID()}`,
          replaceExisting: false,
          meanConfidence: 0.98,
          answers: makeScannedAnswers([0, 1, 2, 3, 0]), // 5/5
        },
        {
          assessmentId: postAssess.id,
          studentCode: "ST-025",
          formCode: "A",
          idempotencyKey: `post-st025-${randomUUID()}`,
          replaceExisting: false,
          meanConfidence: 0.96,
          answers: makeScannedAnswers([0, 1, 2, 3, 1]), // improved 1 -> 4!
        },
      ],
    });
    const postLink = await callerA.omr.linkDiagnosticPair({
      assessmentId: postAssess.id,
      diagnosticPairId: preLink.diagnosticPairId,
      phase: "post",
    });
    expect(postLink.pairedCount).toBe(2);
    expect(postLink.delta).not.toBeNull();
    expect(postLink.delta!).toBeGreaterThan(0);

    // 7. C-12 Essay Assist — unconfirmed draft CANNOT finalize!
    const essayDraft = await callerA.omr.essaySuggest({
      assessmentId: preAssess.id,
      submissionId: flaggedRes.submission.id,
      studentCode: "ST-001",
      questionNumber: 6,
      questionPromptAr: "علّل أهمية الكسور المتكافئة في تبسيط المسائل.",
      studentResponseText:
        "تساعد الكسور المتكافئة في مقارنة القيم وتبسيط الجمع والطرح بسهولة.",
      rubricCriteria: [
        {
          id: "concept",
          titleAr: "صحة المفهوم",
          maxPoints: 3,
          keywords: ["الكسور المتكافئة", "مقارنة"],
        },
        {
          id: "application",
          titleAr: "التطبيق العملي",
          maxPoints: 2,
          keywords: ["تبسيط", "الجمع", "الطرح"],
        },
      ],
    });
    expect(essayDraft.teacherConfirmed).toBe(false);
    expect(essayDraft.status).toBe("draft_unconfirmed");
    expect(essayDraft.finalScore).toBeNull();

    // Attempting finalize with teacherConfirmed: false MUST fail
    await expect(
      callerA.omr.essayConfirm({
        draftId: essayDraft.id,
        teacherConfirmed: false,
        finalScore: 4.5,
      }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    // Confirm DB row remained unconfirmed
    const db = (await getDb())!;
    const [dbDraftBefore] = await db
      .select()
      .from(omrEssayDrafts)
      .where(eq(omrEssayDrafts.id, essayDraft.id))
      .limit(1);
    expect(dbDraftBefore?.teacherConfirmed).toBe(false);
    expect(dbDraftBefore?.status).toBe("draft_unconfirmed");
    expect(dbDraftBefore?.finalScoreMilli).toBeNull();

    // Confirming with teacherConfirmed: true succeeds
    const confirmedEssay = await callerA.omr.essayConfirm({
      draftId: essayDraft.id,
      teacherConfirmed: true,
      finalScore: 4.5,
      teacherNoteAr: "إجابة واضحة ومكتملة بعد المراجعة",
    });
    expect(confirmedEssay.teacherConfirmed).toBe(true);
    expect(confirmedEssay.status).toBe("teacher_confirmed");
    expect(confirmedEssay.finalScore).toBe(4.5);
    expect(confirmedEssay.confirmedByUserId).toBe(teacherAId);

    // 8. Live PDF sheet generation via statically wired server/omr-pdf-renderer.ts
    const pdfRes = await callerA.omr.generateSheetPdf({
      assessmentId: preAssess.id,
      schoolName: "مدرسة الملك عبدالعزيز الابتدائية",
      numeralMode: "arabic",
    });
    expect(pdfRes.mimeType).toBe("application/pdf");
    expect(pdfRes.qrPayload.assessmentId).toBe(preAssess.id);
    expect(pdfRes.qrPayload.v).toBe(1);
    expect(pdfRes.headerNoticeAr).toContain("2025");
    const pdfBytes = Buffer.from(pdfRes.base64Pdf, "base64");
    expect(pdfBytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdfBytes.length).toBeGreaterThan(5_000);

    // 9. Strict multi-tenant cross-user IDOR negatives (teacherB cannot read or mutate teacherA's data!)
    await expect(
      callerB.omr.getAssessment({ assessmentId: preAssess.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.updateAnswerKey({ assessmentId: preAssess.id, answerKey: initialKey }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.regradeAssessment({ assessmentId: preAssess.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.ingestSubmission({
        assessmentId: preAssess.id,
        studentCode: "ST-IDOR",
        formCode: "A",
        idempotencyKey: `idor-${randomUUID()}`,
        replaceExisting: false,
        meanConfidence: 0.9,
        answers: makeScannedAnswers([0, 1, 2, 3, 0]),
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.resolveHitl({
        submissionId: flaggedRes.submission.id,
        overrides: [
          {
            questionNumber: 3,
            previousChoiceIndex: 2,
            resolvedChoiceIndex: 0,
            resolutionAction: "accept_choice",
          },
        ],
        markVerified: true,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.linkDiagnosticPair({ assessmentId: preAssess.id, phase: "pre" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.itemAnalysis({ assessmentId: preAssess.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.essaySuggest({
        assessmentId: preAssess.id,
        studentCode: "ST-001",
        questionNumber: 6,
        questionPromptAr: "سؤال متطفل",
        studentResponseText: "إجابة",
        rubricCriteria: [{ id: "r1", titleAr: "معيار", maxPoints: 5 }],
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.essayConfirm({
        draftId: essayDraft.id,
        teacherConfirmed: true,
        finalScore: 1,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.listEssayDrafts({ assessmentId: preAssess.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.generateSheetPdf({ assessmentId: preAssess.id, numeralMode: "arabic" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      callerB.omr.deleteAssessment({ assessmentId: preAssess.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Cross-user IDOR negative on createAssessment with teacherA's diagnosticPairId
    await expect(
      callerB.omr.createAssessment({
        title: "محاولة ربط سجل تشخيصي لمستخدم آخر",
        assessmentType: "diagnostic",
        sheetLayout: "a4_30_rtl",
        questionCount: 5,
        choiceCount: 4,
        formCode: "A",
        answerKey: initialKey,
        passThresholdPercent: 60,
        diagnosticPairId: preLink.diagnosticPairId,
        diagnosticPhase: "post",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // PDPL zero-image guard enforced across ALL OMR mutations (e.g. essayConfirm)
    await expect(
      callerA.omr.essayConfirm({
        draftId: essayDraft.id,
        teacherConfirmed: true,
        finalScore: 4,
        teacherNoteAr: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  }, 30_000);
});

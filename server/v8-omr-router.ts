/**
 * v8.1-S6 — SERS-OMR Backend Router (`server/v8-omr-router.ts`)
 *
 * Security, PDPL & Saudi 2025 Exam Guide Invariants:
 * - HARD `403 FORBIDDEN` if `assessmentType === "official_final_exam"` (Saudi 2025 Exam Guide).
 * - Zero cloud sheet images (PDPL): every mutation payload is recursively scanned by
 *   `containsForbiddenImagePayload`; any raw image, base64, data URL, or binary buffer is
 *   strictly rejected with `400 BAD_REQUEST`.
 * - Strict multi-tenant IDOR isolation: every assessment, submission, HITL override,
 *   diagnostic-pair link, item analysis, and essay draft is strictly scoped to
 *   `creatorUserId = ctx.user.id` (plus active membership validation whenever `organizationId`
 *   is provided). Cross-user lookups return `NOT_FOUND` (no IDOR oracle).
 * - Atomic `<100ms` re-grading: updating an answer key executes a single batched SQL `CASE`
 *   update inside `db.transaction`, re-scoring all submissions against preserved `rawAnswersJson`
 *   and `teacherOverridesJson` without ever re-scanning a single paper.
 * - Mandatory teacher confirmation on C-12 Essay Assist: AI/local rubric scores are stored as
 *   `status = "draft_unconfirmed"` (`teacherConfirmed = false`, `finalScoreMilli = null`) and
 *   CANNOT be finalized unless `teacherConfirmed === true`.
 */

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships } from "../drizzle/domain-core";
import {
  omrAssessments,
  omrEssayDrafts,
  omrScanSubmissions,
  type OmrAssessment,
  type OmrEssayDraft,
  type OmrScanSubmission,
} from "../drizzle/omr";
import { diagnosticPairEntries, diagnosticPairs } from "../drizzle/school-modules";
import {
  containsForbiddenImagePayload,
  isOfficialFinalExamType,
  OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR,
  OMR_PDPL_IMAGE_REJECTED_MESSAGE_AR,
  OMR_SHEET_LAYOUT_SPECS,
  omrCreateAssessmentInputSchema,
  omrEssayConfirmInputSchema,
  omrEssaySuggestInputSchema,
  omrFormCodeSchema,
  omrIngestSubmissionBaseSchema,
  omrLinkDiagnosticPairInputSchema,
  omrQuestionKeySchema,
  omrResolveHitlInputSchema,
  omrSheetLayoutSchema,
  omrUpdateAssessmentKeyInputSchema,
  scoreOmrSubmission,
  type OmrAllowedAssessmentType,
  type OmrChoiceCount,
  type OmrHitlOverride,
  type OmrQuestionKey,
  type OmrSheetRenderOutput,
  type OmrSheetRenderSpec,
} from "../shared/omr-contracts";
import { protectedProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { renderOmrSheetPdf } from "./omr-pdf-renderer";
import { computeOmrItemAnalysis, suggestEssayRubricScore } from "./v8-omr-analytics";

// ─── Renderer Hook (statically wired to ./omr-pdf-renderer) ──────────────────

export type OmrSheetPdfRendererFn = (spec: OmrSheetRenderSpec) => Promise<OmrSheetRenderOutput>;

let sheetPdfRendererOverride: OmrSheetPdfRendererFn | null = null;

export function setOmrSheetPdfRendererForTests(fn: OmrSheetPdfRendererFn | null): void {
  sheetPdfRendererOverride = fn;
}

function resolveSheetPdfRenderer(): OmrSheetPdfRendererFn {
  return sheetPdfRendererOverride ?? renderOmrSheetPdf;
}

// ─── Guards & Helpers ────────────────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً.",
    });
  }
  return db;
}

export function assertZeroImagePayload(payload: unknown): void {
  const check = containsForbiddenImagePayload(payload);
  if (check.detected) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: OMR_PDPL_IMAGE_REJECTED_MESSAGE_AR,
    });
  }
}

export function assertNonOfficialFinalExam(assessmentType: unknown): OmrAllowedAssessmentType {
  if (isOfficialFinalExamType(assessmentType)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR,
    });
  }
  return assessmentType as OmrAllowedAssessmentType;
}

function validateAnswerKeyConsistency(
  questionCount: number,
  choiceCount: OmrChoiceCount,
  answerKey: readonly OmrQuestionKey[],
): OmrQuestionKey[] {
  if (answerKey.length !== questionCount) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `عدد فقرات مفتاح الإجابة (${answerKey.length}) يجب أن يطابق عدد الأسئلة (${questionCount}).`,
    });
  }
  const seen = new Set<number>();
  const normalized: OmrQuestionKey[] = [];
  for (const item of answerKey) {
    if (item.questionNumber < 1 || item.questionNumber > questionCount) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `رقم السؤال ${item.questionNumber} خارج النطاق المسموح (1 إلى ${questionCount}).`,
      });
    }
    if (seen.has(item.questionNumber)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `رقم السؤال ${item.questionNumber} مكرر في مفتاح الإجابة.`,
      });
    }
    seen.add(item.questionNumber);

    if (
      item.correctChoiceIndex !== null &&
      (item.correctChoiceIndex < 0 || item.correctChoiceIndex >= choiceCount)
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `خيار الإجابة الصحيحة للسؤال ${item.questionNumber} خارج عدد البدائل (${choiceCount}).`,
      });
    }
    for (const idx of item.acceptedChoiceIndices ?? []) {
      if (idx < 0 || idx >= choiceCount) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `خيار مقبول غير صالح للسؤال ${item.questionNumber}.`,
        });
      }
    }
    normalized.push({
      questionNumber: item.questionNumber,
      correctChoiceIndex: item.correctChoiceIndex,
      ...(item.acceptedChoiceIndices ? { acceptedChoiceIndices: item.acceptedChoiceIndices } : {}),
      points: item.points,
      ...(item.skillTag ? { skillTag: item.skillTag } : {}),
      ...(item.cancelled ? { cancelled: true } : {}),
    });
  }
  return normalized.sort((a, b) => a.questionNumber - b.questionNumber);
}

async function assertActiveOrgMembership(
  db: DbInstance,
  userId: number,
  organizationId: number,
): Promise<void> {
  const [membership] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.organizationId, organizationId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "ليس لديك عضوية نشطة في هذه المدرسة لإنشاء أو ربط هذا التقييم.",
    });
  }
}

async function requireOwnedAssessment(
  db: DbInstance,
  assessmentId: number,
  userId: number,
): Promise<OmrAssessment> {
  const [row] = await db
    .select()
    .from(omrAssessments)
    .where(
      and(
        eq(omrAssessments.id, assessmentId),
        eq(omrAssessments.creatorUserId, userId),
        isNull(omrAssessments.deletedAt),
      ),
    )
    .limit(1);

  if (!row) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "التقييم غير موجود أو ليس لديك صلاحية الوصول إليه.",
    });
  }
  return row;
}

function serializeSubmission(row: OmrScanSubmission) {
  return {
    id: row.id,
    assessmentId: row.assessmentId,
    studentCode: row.studentCode,
    studentName: row.studentName,
    formCode: row.formCode,
    sheetNonce: row.sheetNonce,
    idempotencyKey: row.idempotencyKey,
    rawAnswers: row.rawAnswersJson,
    teacherOverrides: row.teacherOverridesJson,
    flaggedQuestions: row.flaggedQuestionsJson,
    meanConfidence: row.meanConfidenceMilli / 1000,
    score: row.earnedPointsMilli / 1000,
    maxScore: row.maxPointsMilli / 1000,
    percentage: row.percentageBasisPoints / 100,
    gradedKeyVersion: row.gradedKeyVersion,
    status: row.status,
    scannedAt: row.scannedAt,
    verifiedByUserId: row.verifiedByUserId,
    verifiedAt: row.verifiedAt,
    regradedAt: row.regradedAt,
  };
}

function serializeEssayDraft(row: OmrEssayDraft) {
  return {
    id: row.id,
    assessmentId: row.assessmentId,
    submissionId: row.submissionId,
    studentCode: row.studentCode,
    questionNumber: row.questionNumber,
    questionPromptAr: row.questionPromptAr,
    studentResponseText: row.studentResponseText,
    rubricCriteria: row.rubricJson,
    criterionScores: row.criterionScoresJson,
    suggestedScore: row.suggestedScoreMilli / 1000,
    maxScore: row.maxScoreMilli / 1000,
    finalScore: row.finalScoreMilli !== null ? row.finalScoreMilli / 1000 : null,
    feedbackAr: row.feedbackAr,
    teacherNoteAr: row.teacherNoteAr,
    source: row.source,
    status: row.status,
    teacherConfirmed: row.teacherConfirmed,
    confirmedByUserId: row.confirmedByUserId,
    confirmedAt: row.confirmedAt,
    createdAt: row.createdAt,
  };
}

// ─── Atomic <100ms Re-Grade Engine ───────────────────────────────────────────

async function executeAtomicRegrade(params: {
  db: DbInstance;
  assessmentId: number;
  userId: number;
  newAnswerKey?: readonly OmrQuestionKey[];
  title?: string;
  subject?: string;
  grade?: string;
  passThresholdPercent?: number;
}): Promise<{
  assessmentId: number;
  keyVersion: number;
  regradedCount: number;
  durationMs: number;
  meanPercentage: number;
}> {
  const startedAt = performance.now();

  const txResult = await params.db.transaction(async tx => {
    const [assessment] = await tx
      .select()
      .from(omrAssessments)
      .where(
        and(
          eq(omrAssessments.id, params.assessmentId),
          eq(omrAssessments.creatorUserId, params.userId),
          isNull(omrAssessments.deletedAt),
        ),
      )
      .limit(1);

    if (!assessment) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "التقييم غير موجود أو ليس لديك صلاحية تعديله.",
      });
    }

    const choiceCount = (assessment.choiceCount === 5 ? 5 : 4) as OmrChoiceCount;
    const effectiveAnswerKey = params.newAnswerKey
      ? validateAnswerKeyConsistency(assessment.questionCount, choiceCount, params.newAnswerKey)
      : assessment.answerKeyJson;
    const nextKeyVersion = params.newAnswerKey ? assessment.keyVersion + 1 : assessment.keyVersion;

    if (
      params.newAnswerKey ||
      params.title !== undefined ||
      params.subject !== undefined ||
      params.grade !== undefined ||
      params.passThresholdPercent !== undefined
    ) {
      await tx
        .update(omrAssessments)
        .set({
          ...(params.newAnswerKey
            ? { answerKeyJson: effectiveAnswerKey, keyVersion: nextKeyVersion }
            : {}),
          ...(params.title !== undefined ? { title: params.title } : {}),
          ...(params.subject !== undefined ? { subject: params.subject } : {}),
          ...(params.grade !== undefined ? { grade: params.grade } : {}),
          ...(params.passThresholdPercent !== undefined
            ? { passThresholdPercent: Math.round(params.passThresholdPercent) }
            : {}),
        })
        .where(
          and(
            eq(omrAssessments.id, assessment.id),
            eq(omrAssessments.creatorUserId, params.userId),
          ),
        );
    }

    const submissions = await tx
      .select()
      .from(omrScanSubmissions)
      .where(
        and(
          eq(omrScanSubmissions.assessmentId, assessment.id),
          eq(omrScanSubmissions.creatorUserId, params.userId),
        ),
      );

    if (submissions.length === 0) {
      return {
        assessmentId: assessment.id,
        keyVersion: nextKeyVersion,
        regradedCount: 0,
        meanPercentage: 0,
      };
    }

    const now = new Date();
    const earnedCases: ReturnType<typeof sql>[] = [];
    const maxCases: ReturnType<typeof sql>[] = [];
    const pctCases: ReturnType<typeof sql>[] = [];
    const ids: number[] = [];
    let pctSum = 0;

    for (const sub of submissions) {
      const computed = scoreOmrSubmission({
        answerKey: effectiveAnswerKey,
        rawAnswers: sub.rawAnswersJson,
        overrides: sub.teacherOverridesJson,
      });
      const pctBasisPoints = Math.round(computed.percentage * 100);
      pctSum += computed.percentage;
      ids.push(sub.id);
      earnedCases.push(sql`WHEN ${sub.id} THEN ${computed.earnedPointsMilli}`);
      maxCases.push(sql`WHEN ${sub.id} THEN ${computed.maxPointsMilli}`);
      pctCases.push(sql`WHEN ${sub.id} THEN ${pctBasisPoints}`);
    }

    // Single atomic batched CASE UPDATE inside transaction (<10ms even for 100+ students!)
    const earnedCaseSql = sql`CASE ${omrScanSubmissions.id} ${sql.join(earnedCases, sql` `)} ELSE ${omrScanSubmissions.earnedPointsMilli} END`;
    const maxCaseSql = sql`CASE ${omrScanSubmissions.id} ${sql.join(maxCases, sql` `)} ELSE ${omrScanSubmissions.maxPointsMilli} END`;
    const pctCaseSql = sql`CASE ${omrScanSubmissions.id} ${sql.join(pctCases, sql` `)} ELSE ${omrScanSubmissions.percentageBasisPoints} END`;

    await tx
      .update(omrScanSubmissions)
      .set({
        earnedPointsMilli: earnedCaseSql,
        maxPointsMilli: maxCaseSql,
        percentageBasisPoints: pctCaseSql,
        gradedKeyVersion: nextKeyVersion,
        regradedAt: now,
      })
      .where(
        and(
          eq(omrScanSubmissions.assessmentId, assessment.id),
          eq(omrScanSubmissions.creatorUserId, params.userId),
          inArray(omrScanSubmissions.id, ids),
        ),
      );

    return {
      assessmentId: assessment.id,
      keyVersion: nextKeyVersion,
      regradedCount: submissions.length,
      meanPercentage: Math.round((pctSum / submissions.length) * 100) / 100,
    };
  });

  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
  return {
    ...txResult,
    durationMs,
  };
}

// ─── Single Submission Ingestion Helper ──────────────────────────────────────

async function ingestOneSubmission(params: {
  db: DbInstance;
  assessment: OmrAssessment;
  userId: number;
  input: z.infer<typeof omrIngestSubmissionBaseSchema>;
}) {
  assertZeroImagePayload(params.input);

  // Idempotency replay check
  const [existingByIdemp] = await params.db
    .select()
    .from(omrScanSubmissions)
    .where(
      and(
        eq(omrScanSubmissions.assessmentId, params.assessment.id),
        eq(omrScanSubmissions.idempotencyKey, params.input.idempotencyKey),
      ),
    )
    .limit(1);

  if (existingByIdemp) {
    return {
      submission: serializeSubmission(existingByIdemp),
      deduplicated: true,
      replaced: false,
    };
  }

  // Compute score against current answer key
  const computed = scoreOmrSubmission({
    answerKey: params.assessment.answerKeyJson,
    rawAnswers: params.input.answers,
    overrides: [],
  });
  const meanConfidenceMilli = Math.round(
    Math.max(0, Math.min(1, params.input.meanConfidence)) * 1000,
  );
  const percentageBasisPoints = Math.round(computed.percentage * 100);
  const status = computed.flaggedQuestionNumbers.length > 0 ? "needs_review" : "verified";
  const scannedAt = params.input.scannedAt ? new Date(params.input.scannedAt) : new Date();

  const [existingByStudent] = await params.db
    .select()
    .from(omrScanSubmissions)
    .where(
      and(
        eq(omrScanSubmissions.assessmentId, params.assessment.id),
        eq(omrScanSubmissions.studentCode, params.input.studentCode),
      ),
    )
    .limit(1);

  if (existingByStudent) {
    if (!params.input.replaceExisting) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `تم مسح ورقة الطالب (${params.input.studentCode}) مسبقاً بدرجة ${
          existingByStudent.earnedPointsMilli / 1000
        }/${existingByStudent.maxPointsMilli / 1000} — اختر الاستبدال لتحديث النتيجة.`,
      });
    }

    await params.db
      .update(omrScanSubmissions)
      .set({
        studentName: params.input.studentName ?? existingByStudent.studentName,
        formCode: params.input.formCode,
        sheetNonce: params.input.sheetNonce ?? null,
        idempotencyKey: params.input.idempotencyKey,
        rawAnswersJson: params.input.answers,
        teacherOverridesJson: [],
        flaggedQuestionsJson: computed.flaggedQuestionNumbers,
        meanConfidenceMilli,
        earnedPointsMilli: computed.earnedPointsMilli,
        maxPointsMilli: computed.maxPointsMilli,
        percentageBasisPoints,
        gradedKeyVersion: params.assessment.keyVersion,
        status,
        scannedAt,
        verifiedByUserId: status === "verified" ? params.userId : null,
        verifiedAt: status === "verified" ? new Date() : null,
      })
      .where(eq(omrScanSubmissions.id, existingByStudent.id));

    const [updated] = await params.db
      .select()
      .from(omrScanSubmissions)
      .where(eq(omrScanSubmissions.id, existingByStudent.id))
      .limit(1);

    return {
      submission: serializeSubmission(updated!),
      deduplicated: false,
      replaced: true,
    };
  }

  const [inserted] = await params.db
    .insert(omrScanSubmissions)
    .values({
      assessmentId: params.assessment.id,
      creatorUserId: params.userId,
      organizationId: params.assessment.organizationId,
      studentCode: params.input.studentCode,
      studentName: params.input.studentName ?? null,
      formCode: params.input.formCode,
      sheetNonce: params.input.sheetNonce ?? null,
      idempotencyKey: params.input.idempotencyKey,
      rawAnswersJson: params.input.answers,
      teacherOverridesJson: [],
      flaggedQuestionsJson: computed.flaggedQuestionNumbers,
      meanConfidenceMilli,
      earnedPointsMilli: computed.earnedPointsMilli,
      maxPointsMilli: computed.maxPointsMilli,
      percentageBasisPoints,
      gradedKeyVersion: params.assessment.keyVersion,
      status,
      scannedAt,
      verifiedByUserId: status === "verified" ? params.userId : null,
      verifiedAt: status === "verified" ? new Date() : null,
    })
    .$returningId();

  const [created] = await params.db
    .select()
    .from(omrScanSubmissions)
    .where(eq(omrScanSubmissions.id, inserted!.id))
    .limit(1);

  return {
    submission: serializeSubmission(created!),
    deduplicated: false,
    replaced: false,
  };
}

const omrZeroImageProcedure = protectedProcedure.use(async opts => {
  const rawInput = await opts.getRawInput();
  assertZeroImagePayload(rawInput);
  return opts.next();
});

// ─── Main OMR Router ─────────────────────────────────────────────────────────

export const omrRouter = router({
  listAssessments: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const whereClause =
        input?.organizationId !== undefined && input.organizationId !== null
          ? and(
              eq(omrAssessments.creatorUserId, ctx.user.id),
              eq(omrAssessments.organizationId, input.organizationId),
              isNull(omrAssessments.deletedAt),
            )
          : and(
              eq(omrAssessments.creatorUserId, ctx.user.id),
              isNull(omrAssessments.deletedAt),
            );

      const rows = await db
        .select()
        .from(omrAssessments)
        .where(whereClause)
        .orderBy(desc(omrAssessments.updatedAt))
        .limit(100);

      if (rows.length === 0) return [];

      const assessmentIds = rows.map(r => r.id);
      const subRows = await db
        .select({
          assessmentId: omrScanSubmissions.assessmentId,
          status: omrScanSubmissions.status,
          percentageBasisPoints: omrScanSubmissions.percentageBasisPoints,
        })
        .from(omrScanSubmissions)
        .where(
          and(
            eq(omrScanSubmissions.creatorUserId, ctx.user.id),
            inArray(omrScanSubmissions.assessmentId, assessmentIds),
          ),
        );

      const statsByAssess = new Map<
        number,
        { total: number; needsReview: number; pctSum: number }
      >();
      for (const s of subRows) {
        const cur = statsByAssess.get(s.assessmentId) ?? {
          total: 0,
          needsReview: 0,
          pctSum: 0,
        };
        cur.total += 1;
        if (s.status === "needs_review") cur.needsReview += 1;
        cur.pctSum += s.percentageBasisPoints / 100;
        statsByAssess.set(s.assessmentId, cur);
      }

      return rows.map(r => {
        const st = statsByAssess.get(r.id) ?? { total: 0, needsReview: 0, pctSum: 0 };
        return {
          id: r.id,
          organizationId: r.organizationId,
          title: r.title,
          subject: r.subject,
          grade: r.grade,
          assessmentType: r.assessmentType,
          sheetLayout: r.sheetLayout,
          questionCount: r.questionCount,
          choiceCount: r.choiceCount as OmrChoiceCount,
          formCode: r.formCode,
          passThresholdPercent: r.passThresholdPercent,
          keyVersion: r.keyVersion,
          diagnosticPairId: r.diagnosticPairId,
          diagnosticPhase: r.diagnosticPhase,
          submissionCount: st.total,
          needsReviewCount: st.needsReview,
          meanPercentage: st.total > 0 ? Math.round((st.pctSum / st.total) * 100) / 100 : 0,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        };
      });
    }),

  getAssessment: protectedProcedure
    .input(z.object({ assessmentId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);

      const [submissions, essayDrafts] = await Promise.all([
        db
          .select()
          .from(omrScanSubmissions)
          .where(
            and(
              eq(omrScanSubmissions.assessmentId, assessment.id),
              eq(omrScanSubmissions.creatorUserId, ctx.user.id),
            ),
          )
          .orderBy(desc(omrScanSubmissions.scannedAt)),
        db
          .select()
          .from(omrEssayDrafts)
          .where(
            and(
              eq(omrEssayDrafts.assessmentId, assessment.id),
              eq(omrEssayDrafts.creatorUserId, ctx.user.id),
            ),
          )
          .orderBy(desc(omrEssayDrafts.createdAt)),
      ]);

      return {
        assessment: {
          id: assessment.id,
          organizationId: assessment.organizationId,
          title: assessment.title,
          subject: assessment.subject,
          grade: assessment.grade,
          assessmentType: assessment.assessmentType,
          sheetLayout: assessment.sheetLayout,
          questionCount: assessment.questionCount,
          choiceCount: assessment.choiceCount as OmrChoiceCount,
          formCode: assessment.formCode,
          passThresholdPercent: assessment.passThresholdPercent,
          answerKey: assessment.answerKeyJson,
          keyVersion: assessment.keyVersion,
          diagnosticPairId: assessment.diagnosticPairId,
          diagnosticPhase: assessment.diagnosticPhase,
          createdAt: assessment.createdAt,
          updatedAt: assessment.updatedAt,
        },
        submissions: submissions.map(serializeSubmission),
        essayDrafts: essayDrafts.map(serializeEssayDraft),
        pendingHitlCount: submissions.filter(s => s.status === "needs_review").length,
      };
    }),

  createAssessment: omrZeroImageProcedure
    .input(omrCreateAssessmentInputSchema)
    .mutation(async ({ ctx, input }) => {
      // 1. HARD 403 FORBIDDEN on official_final_exam (Saudi 2025 Exam Guide)
      const allowedType = assertNonOfficialFinalExam(input.assessmentType);
      // 2. PDPL zero-image guard (defense-in-depth after middleware)
      assertZeroImagePayload(input);

      const layoutSpec = OMR_SHEET_LAYOUT_SPECS[input.sheetLayout];
      if (input.questionCount > layoutSpec.maxQuestions) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `نموذج الورقة المختار يدعم حتى ${layoutSpec.maxQuestions} سؤالاً فقط.`,
        });
      }

      const normalizedKey = validateAnswerKeyConsistency(
        input.questionCount,
        input.choiceCount,
        input.answerKey,
      );

      const db = await requireDb();

      if (input.organizationId !== undefined && input.organizationId !== null) {
        await assertActiveOrgMembership(db, ctx.user.id, input.organizationId);
      }

      if (input.diagnosticPairId !== undefined && input.diagnosticPairId !== null) {
        const [ownedPair] = await db
          .select({ id: diagnosticPairs.id })
          .from(diagnosticPairs)
          .where(
            and(
              eq(diagnosticPairs.id, input.diagnosticPairId),
              eq(diagnosticPairs.creatorUserId, ctx.user.id),
            ),
          )
          .limit(1);
        if (!ownedPair) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "سجل القياس التشخيصي (DIAG-PAIR) غير موجود أو ليس لديك صلاحية ربطه.",
          });
        }
      }

      const [inserted] = await db
        .insert(omrAssessments)
        .values({
          creatorUserId: ctx.user.id,
          organizationId: input.organizationId ?? null,
          title: input.title,
          subject: input.subject ?? null,
          grade: input.grade ?? null,
          assessmentType: allowedType,
          sheetLayout: input.sheetLayout,
          questionCount: input.questionCount,
          choiceCount: input.choiceCount,
          formCode: input.formCode,
          passThresholdPercent: Math.round(input.passThresholdPercent),
          answerKeyJson: normalizedKey,
          keyVersion: 1,
          diagnosticPairId: input.diagnosticPairId ?? null,
          diagnosticPhase: input.diagnosticPhase ?? null,
        })
        .$returningId();

      const [created] = await db
        .select()
        .from(omrAssessments)
        .where(eq(omrAssessments.id, inserted!.id))
        .limit(1);

      return {
        id: created!.id,
        title: created!.title,
        assessmentType: created!.assessmentType,
        sheetLayout: created!.sheetLayout,
        questionCount: created!.questionCount,
        choiceCount: created!.choiceCount as OmrChoiceCount,
        formCode: created!.formCode,
        keyVersion: created!.keyVersion,
        answerKey: created!.answerKeyJson,
      };
    }),

  updateAnswerKey: omrZeroImageProcedure
    .input(omrUpdateAssessmentKeyInputSchema)
    .mutation(async ({ ctx, input }) => {
      assertZeroImagePayload(input);
      const db = await requireDb();
      return executeAtomicRegrade({
        db,
        assessmentId: input.assessmentId,
        userId: ctx.user.id,
        newAnswerKey: input.answerKey,
        title: input.title,
        subject: input.subject,
        grade: input.grade,
        passThresholdPercent: input.passThresholdPercent,
      });
    }),

  regradeAssessment: omrZeroImageProcedure
    .input(
      z.object({
        assessmentId: z.number().int().positive(),
        answerKey: z.array(omrQuestionKeySchema).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertZeroImagePayload(input);
      const db = await requireDb();
      return executeAtomicRegrade({
        db,
        assessmentId: input.assessmentId,
        userId: ctx.user.id,
        newAnswerKey: input.answerKey,
      });
    }),

  deleteAssessment: omrZeroImageProcedure
    .input(z.object({ assessmentId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);
      await db
        .update(omrAssessments)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(omrAssessments.id, assessment.id),
            eq(omrAssessments.creatorUserId, ctx.user.id),
          ),
        );
      return { deleted: true, assessmentId: assessment.id };
    }),

  ingestSubmission: omrZeroImageProcedure
    .input(omrIngestSubmissionBaseSchema)
    .mutation(async ({ ctx, input }) => {
      assertZeroImagePayload(input);
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);
      return ingestOneSubmission({
        db,
        assessment,
        userId: ctx.user.id,
        input,
      });
    }),

  ingestBatch: omrZeroImageProcedure
    .input(
      z.object({
        assessmentId: z.number().int().positive(),
        submissions: z.array(omrIngestSubmissionBaseSchema).min(1).max(120),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertZeroImagePayload(input);
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);

      const results: Array<{
        studentCode: string;
        submissionId?: number;
        status: "ingested" | "deduplicated" | "replaced" | "conflict";
        message?: string;
      }> = [];

      for (const item of input.submissions) {
        if (item.assessmentId !== assessment.id) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "جميع الأوراق في الدفعة يجب أن تنتمي إلى نفس التقييم.",
          });
        }
        try {
          const res = await ingestOneSubmission({
            db,
            assessment,
            userId: ctx.user.id,
            input: item,
          });
          results.push({
            studentCode: item.studentCode,
            submissionId: res.submission.id,
            status: res.deduplicated ? "deduplicated" : res.replaced ? "replaced" : "ingested",
          });
        } catch (err) {
          if (err instanceof TRPCError && err.code === "CONFLICT") {
            results.push({
              studentCode: item.studentCode,
              status: "conflict",
              message: err.message,
            });
          } else {
            throw err;
          }
        }
      }

      return {
        assessmentId: assessment.id,
        totalProcessed: results.length,
        ingestedCount: results.filter(r => r.status === "ingested" || r.status === "replaced").length,
        deduplicatedCount: results.filter(r => r.status === "deduplicated").length,
        conflictCount: results.filter(r => r.status === "conflict").length,
        results,
      };
    }),

  resolveHitl: omrZeroImageProcedure
    .input(omrResolveHitlInputSchema)
    .mutation(async ({ ctx, input }) => {
      assertZeroImagePayload(input);
      const db = await requireDb();

      const [submission] = await db
        .select()
        .from(omrScanSubmissions)
        .where(
          and(
            eq(omrScanSubmissions.id, input.submissionId),
            eq(omrScanSubmissions.creatorUserId, ctx.user.id),
          ),
        )
        .limit(1);

      if (!submission) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "استجابة الطالب غير موجودة أو ليس لديك صلاحية مراجعتها.",
        });
      }

      const assessment = await requireOwnedAssessment(db, submission.assessmentId, ctx.user.id);
      const nowIso = new Date().toISOString();

      const mergedByQ = new Map<number, OmrHitlOverride>();
      for (const existing of submission.teacherOverridesJson) {
        mergedByQ.set(existing.questionNumber, existing);
      }
      for (const nextOv of input.overrides) {
        if (
          nextOv.resolvedChoiceIndex !== null &&
          (nextOv.resolvedChoiceIndex < 0 || nextOv.resolvedChoiceIndex >= assessment.choiceCount)
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `خيار التصحيح اليدوي للسؤال ${nextOv.questionNumber} خارج نطاق البدائل.`,
          });
        }
        mergedByQ.set(nextOv.questionNumber, {
          ...nextOv,
          resolvedByUserId: ctx.user.id,
          resolvedAt: nowIso,
        });
      }

      const mergedOverrides = Array.from(mergedByQ.values()).sort(
        (a, b) => a.questionNumber - b.questionNumber,
      );

      const computed = scoreOmrSubmission({
        answerKey: assessment.answerKeyJson,
        rawAnswers: submission.rawAnswersJson,
        overrides: mergedOverrides,
      });

      const resolvedQuestions = new Set(mergedOverrides.map(o => o.questionNumber));
      const remainingFlagged = submission.flaggedQuestionsJson.filter(
        q => !resolvedQuestions.has(q),
      );
      const nextStatus =
        remainingFlagged.length === 0 && input.markVerified ? "verified" : "needs_review";
      const percentageBasisPoints = Math.round(computed.percentage * 100);

      await db
        .update(omrScanSubmissions)
        .set({
          teacherOverridesJson: mergedOverrides,
          flaggedQuestionsJson: remainingFlagged,
          earnedPointsMilli: computed.earnedPointsMilli,
          maxPointsMilli: computed.maxPointsMilli,
          percentageBasisPoints,
          gradedKeyVersion: assessment.keyVersion,
          status: nextStatus,
          verifiedByUserId: nextStatus === "verified" ? ctx.user.id : submission.verifiedByUserId,
          verifiedAt: nextStatus === "verified" ? new Date() : submission.verifiedAt,
        })
        .where(
          and(
            eq(omrScanSubmissions.id, submission.id),
            eq(omrScanSubmissions.creatorUserId, ctx.user.id),
          ),
        );

      const [updated] = await db
        .select()
        .from(omrScanSubmissions)
        .where(eq(omrScanSubmissions.id, submission.id))
        .limit(1);

      return serializeSubmission(updated!);
    }),

  linkDiagnosticPair: omrZeroImageProcedure
    .input(omrLinkDiagnosticPairInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);

      const submissions = await db
        .select()
        .from(omrScanSubmissions)
        .where(
          and(
            eq(omrScanSubmissions.assessmentId, assessment.id),
            eq(omrScanSubmissions.creatorUserId, ctx.user.id),
          ),
        );

      const eligibleSubs = submissions.filter(s => s.status !== "needs_review");
      if (eligibleSubs.length === 0) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "لا توجد أوراق معتمدة جاهزة للربط مع القياس التشخيصي — أكمل مراجعة الحالات الملتبسة أولاً.",
        });
      }

      const maxScore =
        assessment.answerKeyJson
          .filter(k => !k.cancelled)
          .reduce((acc, k) => acc + Math.round(k.points * 1000), 0) / 1000;
      const scaleMaxInt = Math.max(1, Math.round(maxScore));

      return db.transaction(async tx => {
        let pairId = input.diagnosticPairId ?? assessment.diagnosticPairId ?? null;

        if (pairId !== null) {
          const [existingPair] = await tx
            .select()
            .from(diagnosticPairs)
            .where(
              and(
                eq(diagnosticPairs.id, pairId),
                eq(diagnosticPairs.creatorUserId, ctx.user.id),
              ),
            )
            .limit(1);
          if (!existingPair) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "سجل القياس التشخيصي (DIAG-PAIR) غير موجود أو ليس لديك صلاحية الوصول إليه.",
            });
          }
        } else {
          const [insertedPair] = await tx
            .insert(diagnosticPairs)
            .values({
              organizationId: assessment.organizationId,
              creatorUserId: ctx.user.id,
              title: input.createNewPairTitle ?? `${assessment.title} — قياس تشخيصي`,
              subject: assessment.subject,
              grade: assessment.grade,
              scaleMax: scaleMaxInt,
              preScaleMax: input.phase === "pre" ? scaleMaxInt : null,
              postScaleMax: input.phase === "post" ? scaleMaxInt : null,
              pairedCount: 0,
              excludedCount: 0,
              summaryJson: { source: "sers_omr", assessmentId: assessment.id },
            })
            .$returningId();
          pairId = insertedPair!.id;
        }

        for (const sub of eligibleSubs) {
          const rawScoreStr = String(Math.round(sub.earnedPointsMilli) / 1000);
          const [existingEntry] = await tx
            .select()
            .from(diagnosticPairEntries)
            .where(
              and(
                eq(diagnosticPairEntries.diagnosticPairId, pairId),
                eq(diagnosticPairEntries.studentCode, sub.studentCode),
              ),
            )
            .limit(1);

          if (existingEntry) {
            const nextPreMilli =
              input.phase === "pre" ? sub.earnedPointsMilli : existingEntry.preScoreMilli;
            const nextPostMilli =
              input.phase === "post" ? sub.earnedPointsMilli : existingEntry.postScoreMilli;
            const nextStatus =
              nextPreMilli !== null && nextPostMilli !== null
                ? "paired"
                : nextPreMilli !== null
                  ? "excluded_missing_post"
                  : "excluded_missing_pre";

            await tx
              .update(diagnosticPairEntries)
              .set({
                ...(input.phase === "pre"
                  ? { preRaw: rawScoreStr, preScoreMilli: sub.earnedPointsMilli }
                  : { postRaw: rawScoreStr, postScoreMilli: sub.earnedPointsMilli }),
                status: nextStatus,
                exclusionReason:
                  nextStatus === "paired"
                    ? null
                    : nextStatus === "excluded_missing_post"
                      ? "بانتظار القياس البعدي"
                      : "بانتظار القياس القبلي",
              })
              .where(eq(diagnosticPairEntries.id, existingEntry.id));
          } else {
            const initialStatus =
              input.phase === "pre" ? "excluded_missing_post" : "excluded_missing_pre";
            await tx.insert(diagnosticPairEntries).values({
              diagnosticPairId: pairId,
              organizationId: assessment.organizationId,
              studentCode: sub.studentCode,
              preRaw: input.phase === "pre" ? rawScoreStr : null,
              postRaw: input.phase === "post" ? rawScoreStr : null,
              preScoreMilli: input.phase === "pre" ? sub.earnedPointsMilli : null,
              postScoreMilli: input.phase === "post" ? sub.earnedPointsMilli : null,
              status: initialStatus,
              exclusionReason:
                input.phase === "pre" ? "بانتظار القياس البعدي" : "بانتظار القياس القبلي",
            });
          }
        }

        const allEntries = await tx
          .select()
          .from(diagnosticPairEntries)
          .where(eq(diagnosticPairEntries.diagnosticPairId, pairId));

        const pairedEntries = allEntries.filter(
          e => e.status === "paired" && e.preScoreMilli !== null && e.postScoreMilli !== null,
        );
        const pairedCount = pairedEntries.length;
        const excludedCount = allEntries.length - pairedCount;

        const preMean =
          pairedCount > 0
            ? Math.round(
                (pairedEntries.reduce((acc, e) => acc + (e.preScoreMilli ?? 0), 0) /
                  pairedCount /
                  1000) *
                  100,
              ) / 100
            : null;
        const postMean =
          pairedCount > 0
            ? Math.round(
                (pairedEntries.reduce((acc, e) => acc + (e.postScoreMilli ?? 0), 0) /
                  pairedCount /
                  1000) *
                  100,
              ) / 100
            : null;
        const delta =
          preMean !== null && postMean !== null
            ? Math.round((postMean - preMean) * 100) / 100
            : null;

        await tx
          .update(diagnosticPairs)
          .set({
            ...(input.phase === "pre" ? { preScaleMax: scaleMaxInt } : { postScaleMax: scaleMaxInt }),
            pairedCount,
            excludedCount,
            summaryJson: {
              source: "sers_omr",
              lastSyncedAssessmentId: assessment.id,
              lastSyncedPhase: input.phase,
              pairedCount,
              excludedCount,
              preMean,
              postMean,
              delta,
            },
          })
          .where(eq(diagnosticPairs.id, pairId));

        await tx
          .update(omrAssessments)
          .set({
            diagnosticPairId: pairId,
            diagnosticPhase: input.phase,
          })
          .where(eq(omrAssessments.id, assessment.id));

        const syncedIds = eligibleSubs.map(s => s.id);
        if (syncedIds.length > 0) {
          await tx
            .update(omrScanSubmissions)
            .set({ status: "synced_to_diag" })
            .where(inArray(omrScanSubmissions.id, syncedIds));
        }

        return {
          diagnosticPairId: pairId,
          phase: input.phase,
          syncedStudentCount: eligibleSubs.length,
          skippedNeedsReviewCount: submissions.length - eligibleSubs.length,
          pairedCount,
          excludedCount,
          preMean,
          postMean,
          delta,
        };
      });
    }),

  itemAnalysis: protectedProcedure
    .input(z.object({ assessmentId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);

      const submissions = await db
        .select()
        .from(omrScanSubmissions)
        .where(
          and(
            eq(omrScanSubmissions.assessmentId, assessment.id),
            eq(omrScanSubmissions.creatorUserId, ctx.user.id),
          ),
        );

      return computeOmrItemAnalysis({
        assessmentId: assessment.id,
        choiceCount: (assessment.choiceCount === 5 ? 5 : 4) as OmrChoiceCount,
        answerKey: assessment.answerKeyJson,
        passThresholdPercent: assessment.passThresholdPercent,
        submissions: submissions.map(s => ({
          studentCode: s.studentCode,
          rawAnswers: s.rawAnswersJson,
          teacherOverrides: s.teacherOverridesJson,
        })),
      });
    }),

  essaySuggest: omrZeroImageProcedure
    .input(omrEssaySuggestInputSchema)
    .mutation(async ({ ctx, input }) => {
      assertZeroImagePayload(input);
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);

      if (input.submissionId !== undefined && input.submissionId !== null) {
        const [sub] = await db
          .select({ id: omrScanSubmissions.id })
          .from(omrScanSubmissions)
          .where(
            and(
              eq(omrScanSubmissions.id, input.submissionId),
              eq(omrScanSubmissions.assessmentId, assessment.id),
              eq(omrScanSubmissions.creatorUserId, ctx.user.id),
            ),
          )
          .limit(1);
        if (!sub) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "استجابة الطالب المرتبطة غير موجودة أو غير مخولة.",
          });
        }
      }

      const draft = await suggestEssayRubricScore({
        questionPromptAr: input.questionPromptAr,
        modelAnswerAr: input.modelAnswerAr,
        studentResponseText: input.studentResponseText,
        rubricCriteria: input.rubricCriteria,
      });

      const [inserted] = await db
        .insert(omrEssayDrafts)
        .values({
          assessmentId: assessment.id,
          submissionId: input.submissionId ?? null,
          creatorUserId: ctx.user.id,
          studentCode: input.studentCode,
          questionNumber: input.questionNumber,
          questionPromptAr: input.questionPromptAr,
          studentResponseText: input.studentResponseText,
          rubricJson: input.rubricCriteria,
          criterionScoresJson: draft.criterionScores,
          suggestedScoreMilli: Math.round(draft.suggestedScore * 1000),
          maxScoreMilli: Math.round(draft.maxScore * 1000),
          finalScoreMilli: null, // strictly null until teacher confirms!
          feedbackAr: draft.feedbackAr,
          source: draft.source,
          status: "draft_unconfirmed",
          teacherConfirmed: false,
          confirmedByUserId: null,
          confirmedAt: null,
        })
        .$returningId();

      const [created] = await db
        .select()
        .from(omrEssayDrafts)
        .where(eq(omrEssayDrafts.id, inserted!.id))
        .limit(1);

      return serializeEssayDraft(created!);
    }),

  essayConfirm: omrZeroImageProcedure
    .input(omrEssayConfirmInputSchema)
    .mutation(async ({ ctx, input }) => {
      // Mandatory C-12 human-in-the-loop teacher confirmation gate
      if (input.teacherConfirmed !== true) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "لا يمكن اعتماد درجة السؤال المقالي نهائياً دون تأكيد المعلم الصريح (teacherConfirmed: true).",
        });
      }

      const db = await requireDb();
      const [draft] = await db
        .select()
        .from(omrEssayDrafts)
        .where(
          and(
            eq(omrEssayDrafts.id, input.draftId),
            eq(omrEssayDrafts.creatorUserId, ctx.user.id),
          ),
        )
        .limit(1);

      if (!draft) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "مسودة السؤال المقالي غير موجودة أو ليس لديك صلاحية اعتمادها.",
        });
      }

      const finalScoreMilli = Math.round(input.finalScore * 1000);
      if (finalScoreMilli < 0 || finalScoreMilli > draft.maxScoreMilli) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `الدرجة النهائية يجب أن تكون بين 0 و ${draft.maxScoreMilli / 1000}.`,
        });
      }

      const now = new Date();
      await db
        .update(omrEssayDrafts)
        .set({
          finalScoreMilli,
          ...(input.criterionScores ? { criterionScoresJson: input.criterionScores } : {}),
          teacherNoteAr: input.teacherNoteAr ?? null,
          teacherConfirmed: true,
          status: "teacher_confirmed",
          confirmedByUserId: ctx.user.id,
          confirmedAt: now,
        })
        .where(
          and(
            eq(omrEssayDrafts.id, draft.id),
            eq(omrEssayDrafts.creatorUserId, ctx.user.id),
          ),
        );

      const [updated] = await db
        .select()
        .from(omrEssayDrafts)
        .where(eq(omrEssayDrafts.id, draft.id))
        .limit(1);

      return serializeEssayDraft(updated!);
    }),

  listEssayDrafts: protectedProcedure
    .input(z.object({ assessmentId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);

      const rows = await db
        .select()
        .from(omrEssayDrafts)
        .where(
          and(
            eq(omrEssayDrafts.assessmentId, assessment.id),
            eq(omrEssayDrafts.creatorUserId, ctx.user.id),
          ),
        )
        .orderBy(desc(omrEssayDrafts.createdAt));

      return rows.map(serializeEssayDraft);
    }),

  generateSheetPdf: omrZeroImageProcedure
    .input(
      z.object({
        assessmentId: z.number().int().positive(),
        sheetLayout: omrSheetLayoutSchema.optional(),
        formCode: omrFormCodeSchema.optional(),
        schoolName: z.string().trim().max(160).optional(),
        teacherName: z.string().trim().max(160).optional(),
        studentCode: z.string().trim().max(64).optional(),
        studentName: z.string().trim().max(160).optional(),
        numeralMode: z.enum(["arabic", "western"]).default("arabic"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const assessment = await requireOwnedAssessment(db, input.assessmentId, ctx.user.id);
      assertNonOfficialFinalExam(assessment.assessmentType);

      const renderer = resolveSheetPdfRenderer();
      const sheetLayout = input.sheetLayout ?? assessment.sheetLayout;
      const layoutSpec = OMR_SHEET_LAYOUT_SPECS[sheetLayout];
      if (assessment.questionCount > layoutSpec.maxQuestions) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `نموذج الورقة المختار يدعم حتى ${layoutSpec.maxQuestions} سؤالاً فقط.`,
        });
      }

      const rendered = await renderer({
        assessmentId: assessment.id,
        title: assessment.title,
        subject: assessment.subject,
        grade: assessment.grade,
        assessmentType: assessment.assessmentType,
        sheetLayout,
        questionCount: assessment.questionCount,
        choiceCount: (assessment.choiceCount === 5 ? 5 : 4) as OmrChoiceCount,
        formCode: (input.formCode ?? assessment.formCode) as "A" | "B" | "C" | "D",
        schoolName: input.schoolName ?? null,
        teacherName: input.teacherName ?? ctx.user.name ?? null,
        studentCode: input.studentCode ?? null,
        studentName: input.studentName ?? null,
        numeralMode: input.numeralMode,
      });

      return {
        base64Pdf: rendered.pdfBuffer.toString("base64"),
        filename: rendered.filename,
        mimeType: rendered.mimeType,
        qrPayload: rendered.qrPayload,
        headerNoticeAr: rendered.headerNoticeAr,
      };
    }),
});

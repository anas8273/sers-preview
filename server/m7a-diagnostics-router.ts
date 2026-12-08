import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { AccountAccessError, AccountValidationError } from "./account-db";
import { ResourceLimitError } from "./bounded-work";
import {
  analyzeDiagnosticPairForUser,
  approveDevIndForUser,
  compareDiagnosticCohortsForUser,
  createDevIndForUser,
  createDiagnosticPlanForUser,
  createExamSpecForUser,
  createSupVisitForUser,
  exportGradeAnalysisForUser,
  generateCertBatchForUser,
  generateDiagnosticPlanFromScoresForUser,
  getExamSpecAnswerKeyForUser,
  getExamSpecForUser,
  getNafsPlanForUser,
  importGradeScoresForUser,
  listDevIndForUser,
  listSupVisitsForSchoolForUser,
  preflightCertBatchForUser,
  recordDiagnosticPairForUser,
  recordNafsPlanForUser,
  saveGradeAnalysisForUser,
  transitionDevIndForUser,
} from "./m7a-diagnostics-db";
import {
  extractDigitalPdfProvenance,
  MAX_PDF_IMPORT_BASE64_CHARS,
  PdfImportValidationError,
} from "./pdf-import-reader";
import {
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
} from "./school-modules-db";
import { XlsxExportValidationError } from "./xlsx-exporter";

const idSchema = z.number().int().positive();

export function mapM7a2Error(error: unknown): never {
  if (error instanceof ResourceLimitError) {
    throw new TRPCError({
      code:
        error.statusCode === 413
          ? "PAYLOAD_TOO_LARGE"
          : error.statusCode === 504
            ? "TIMEOUT"
            : "SERVICE_UNAVAILABLE",
      message: error.message,
    });
  }
  if (error instanceof SchoolModuleAccessError || error instanceof AccountAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (error instanceof SchoolModuleConflictError) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (error instanceof SchoolModuleNotFoundError) {
    throw new TRPCError({ code: "NOT_FOUND", message: error.message });
  }
  if (
    error instanceof SchoolModuleValidationError ||
    error instanceof AccountValidationError ||
    error instanceof PdfImportValidationError ||
    error instanceof XlsxExportValidationError
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

const scoreCellSchema = z.union([z.number(), z.string(), z.null()]).optional();

const diagPairRouter = router({
  analyze: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema.optional(),
        indicatorKey: z.string().trim().max(128).optional(),
        scaleMax: z.number().positive().optional(),
        csvContent: z.string().max(2_000_000).optional(),
        rowCount: z.number().int().nonnegative().optional(),
        rows: z
          .array(
            z.object({
              studentCode: z.string().max(128),
              preScore: scoreCellSchema,
              postScore: scoreCellSchema,
              pre: scoreCellSchema,
              post: scoreCellSchema,
              note: z.string().max(500).optional(),
            }),
          )
          .max(6000)
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await analyzeDiagnosticPairForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  record: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema.optional(),
        assignmentId: idSchema.optional(),
        indicatorKey: z.string().trim().max(128).optional(),
        title: z.string().trim().max(255).optional(),
        subject: z.string().trim().max(128).optional(),
        grade: z.string().trim().max(128).optional(),
        scaleMax: z.number().positive().optional(),
        csvContent: z.string().max(2_000_000).optional(),
        rowCount: z.number().int().nonnegative().optional(),
        rows: z
          .array(
            z.object({
              studentCode: z.string().max(128),
              preScore: scoreCellSchema,
              postScore: scoreCellSchema,
              pre: scoreCellSchema,
              post: scoreCellSchema,
              note: z.string().max(500).optional(),
            }),
          )
          .max(6000)
          .optional(),
        baseline: z
          .object({ passed: z.number().finite(), total: z.number().finite() })
          .optional(),
        target: z
          .object({ passed: z.number().finite(), total: z.number().finite() })
          .optional(),
        postMeasure: z
          .object({ passed: z.number().finite(), total: z.number().finite() })
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await recordDiagnosticPairForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  compareCohorts: protectedProcedure
    .input(
      z.object({
        preScaleMax: z.number().finite(),
        postScaleMax: z.number().finite(),
        preCount: z.number().int(),
        postCount: z.number().int(),
        preMean: z.number().finite().optional(),
        postMean: z.number().finite().optional(),
      }),
    )
    .mutation(({ input }) => {
      try {
        return compareDiagnosticCohortsForUser(input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

const diagPlanRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().max(255).optional(),
        diagPairId: idSchema.optional(),
        scaleMax: z.number().positive(),
        students: z
          .array(
            z.object({
              studentCode: z.string().trim().min(1).max(128),
              score: z.number().finite(),
            }),
          )
          .max(500),
        plannedSessions: z.number().int().nonnegative().optional(),
        executedSessions: z
          .array(
            z.object({
              title: z.string().trim().min(1).max(255),
              date: z.string().trim().max(64).optional(),
              evidenceAssetId: idSchema.optional(),
            }),
          )
          .max(50)
          .optional(),
        postMeasureRecorded: z.boolean().optional(),
        closePlan: z.boolean().optional(),
        status: z
          .enum(["eligible_identified", "planned", "sessions_logged", "closed_improved"])
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createDiagnosticPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  generateFromScores: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        diagPairId: idSchema.optional(),
        maxScore: z.number().positive(),
        scores: z
          .array(
            z.object({
              studentCode: z.string().trim().min(1).max(128),
              score: z.number().finite(),
            }),
          )
          .max(500),
        title: z.string().trim().max(255).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await generateDiagnosticPlanFromScoresForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

const nafsPlanRouter = router({
  record: protectedProcedure
    .input(
      z
        .object({
          organizationId: idSchema,
          series: z.enum(["official", "simulation"]).optional(),
          source: z.string().trim().max(128).optional(),
          scorePercent: z.number().finite().optional(),
          officialScore: z.number().finite().optional(),
          simulationScore: z.number().finite().optional(),
          grade: z.string().trim().max(128).optional(),
          subject: z.string().trim().max(128).optional(),
          errorPatterns: z.array(z.string().trim().max(255)).max(50).optional(),
          interventionNote: z.string().trim().max(2000).optional(),
        })
        .refine(
          v =>
            (v.series !== undefined && v.scorePercent !== undefined) ||
            v.officialScore !== undefined ||
            v.simulationScore !== undefined,
          "أدخل درجة نافس الرسمية أو المحاكاة",
        ),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await recordNafsPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  get: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        grade: z.string().trim().max(128).optional(),
        subject: z.string().trim().max(128).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getNafsPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

const examSpecRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        assignmentId: idSchema.optional(),
        title: z.string().trim().max(255).optional(),
        subject: z.string().trim().max(128).optional(),
        grade: z.string().trim().max(128).optional(),
        semester: z.string().trim().max(64).optional(),
        maxScore: z.number().finite().positive(),
        totalWeightPercent: z.number().finite().optional(),
        sampleScore: z.number().finite().optional(),
        skills: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(255),
              weightPercent: z.number().finite().nonnegative(),
              questionCount: z.number().int().nonnegative().optional(),
              maxPoints: z.number().finite().nonnegative().optional(),
            }),
          )
          .max(50)
          .optional(),
        questions: z
          .array(
            z.object({
              text: z.string().max(2000).optional(),
              points: z.number().finite().nonnegative(),
              skillName: z.string().max(255).optional(),
            }),
          )
          .max(200)
          .optional(),
        answerKey: z
          .union([z.string(), z.array(z.string()), z.record(z.string(), z.unknown())])
          .optional(),
        examGuideCompliance: z.string().max(255).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createExamSpecForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getExamSpecForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  getAnswerKey: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getExamSpecAnswerKeyForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

const gradeAnalysisRouter = router({
  importScores: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema.optional(),
        examId: idSchema.optional(),
        scaleMax: z.number().positive().optional(),
        csvContent: z.string().max(2_000_000).optional(),
        pdfBase64: z.string().max(MAX_PDF_IMPORT_BASE64_CHARS).optional(),
        humanReviewConfirmed: z.boolean().optional(),
        rows: z
          .array(
            z.object({
              studentCode: z.string().max(128),
              score: z.union([z.number(), z.string(), z.null()]),
            }),
          )
          .max(6000)
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        if (input.pdfBase64 && !input.rows?.length && !input.csvContent) {
          const provenance = await extractDigitalPdfProvenance({
            buffer: Buffer.from(input.pdfBase64, "base64"),
          });
          if (!input.humanReviewConfirmed) {
            throw new SchoolModuleValidationError(
              `HUMAN_REVIEW_REQUIRED: تم استخراج (${provenance.metrics.length}) مؤشرات من PDF وتلزم مراجعتها وتأكيدها بشريًا قبل اعتماد الحساب`,
            );
          }
        }
        return await importGradeScoresForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  save: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        examId: idSchema.optional(),
        title: z.string().trim().max(255).optional(),
        subject: z.string().trim().max(128).optional(),
        grade: z.string().trim().max(128).optional(),
        maxScore: z.number().positive(),
        rows: z
          .array(
            z.object({
              studentCode: z.string().max(128),
              score: z.union([z.number(), z.string(), z.null()]),
            }),
          )
          .max(5000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await saveGradeAnalysisForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  export: protectedProcedure
    .input(
      z.object({
        examId: idSchema.optional(),
        analysisId: idSchema.optional(),
        organizationId: idSchema.optional(),
        title: z.string().trim().max(255).optional(),
        rows: z.array(z.record(z.string(), z.unknown())).max(5500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await exportGradeAnalysisForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

const certRowSchema = z.object({
  name: z.string().max(255).optional(),
  title: z.string().max(255).optional(),
  date: z.string().max(64).optional(),
  role: z.string().max(128).optional(),
});

const certBatchRouter = router({
  preflight: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        rows: z.array(certRowSchema).max(6000).optional(),
        csvContent: z.string().max(2_000_000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await preflightCertBatchForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  generate: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        workItemId: idSchema.optional(),
        assignmentId: idSchema.optional(),
        title: z.string().trim().max(255).optional(),
        rows: z.array(certRowSchema).max(6000).optional(),
        csvContent: z.string().max(2_000_000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await generateCertBatchForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

const devIndRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        userId: idSchema,
        standardKey: z.string().trim().min(1).max(128),
        title: z.string().trim().min(2).max(255),
        dueDate: z.string().trim().max(32).optional(),
        successCriteria: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createDevIndForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  approve: protectedProcedure
    .input(z.object({ id: idSchema }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await approveDevIndForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  transition: protectedProcedure
    .input(
      z.object({
        id: idSchema,
        nextStatus: z.enum(["agreed_active", "evaluated"]),
        proofAssetId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await transitionDevIndForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  list: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await listDevIndForUser(ctx.user.id, input.organizationId);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

const supVisitRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        teacherUserId: idSchema,
        classRoom: z.string().trim().max(120).optional(),
        toolVersion: z.string().trim().max(64).optional(),
        toolScore: z.number().finite(),
        toolMax: z.number().finite().positive(),
        recommendation: z.string().trim().min(1).max(2000),
        dueDate: z.string().trim().max(32).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createSupVisitForUser(ctx.user.id, input);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),

  listForSchool: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await listSupVisitsForSchoolForUser(ctx.user.id, input.organizationId);
      } catch (error) {
        mapM7a2Error(error);
      }
    }),
});

export const m7a2SubRouters = {
  diagPair: diagPairRouter,
  diagPlan: diagPlanRouter,
  nafsPlan: nafsPlanRouter,
  examSpec: examSpecRouter,
  gradeAnalysis: gradeAnalysisRouter,
  certBatch: certBatchRouter,
  devInd: devIndRouter,
  supVisit: supVisitRouter,
};

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { AccountAccessError, AccountValidationError } from "./account-db";
import {
  SELF_EVALUATION_DOMAINS,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  SELF_EVALUATION_LEVELS,
  SELF_EVALUATION_STANDARDS,
  SelfEvaluationValidationError,
} from "../shared/self-evaluation";
import {
  approveImprovementActionClosureForUser,
  createReportFromImprovementActionForUser,
  createSelfEvaluationCycleForUser,
  freezeSelfEvaluationVersionForUser,
  getSelfEvaluationCycleForUser,
  listSelfEvaluationCyclesForUser,
  saveSelfEvaluationCycleForUser,
  SelfEvaluationAccessError,
  SelfEvaluationConflictError,
} from "./self-evaluation-db";

const assessmentSchema = z.object({
  indicatorKey: z.string().trim().min(2).max(64),
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable(),
  rationale: z.string().max(3000),
  evidenceAssetIds: z.array(z.number().int().positive()).max(25),
});

const committeeMemberSchema = z.object({
  id: z.string().trim().min(2).max(64),
  userId: z.number().int().positive().nullable().default(null),
  name: z.string().max(120).default(""),
  roleTitle: z.string().max(120).default(""),
  assignedDomainKey: z
    .enum(["all", "administration", "teaching_learning", "learning_outcomes", "school_environment"])
    .default("all"),
});

const closureApprovalSchema = z
  .object({
    approvedByUserId: z.number().int().positive(),
    approvedByName: z.string().max(120),
    approvedAt: z.string().max(64),
    note: z.string().max(1000).nullable().optional(),
  })
  .nullable()
  .optional();

const actionSchema = z.object({
  id: z.string().trim().min(2).max(64),
  indicatorKey: z.string().trim().min(2).max(64),
  // Length >= 3 is enforced by `normalizeSelfEvaluationDraft(..., { strictValidation: true })`
  // so users receive a clear Arabic validation message rather than raw Zod JSON.
  goal: z.string().max(300).default(""),
  action: z.string().max(600).default(""),
  ownerName: z.string().max(120).default(""),
  ownerUserId: z.number().int().positive().nullable().optional().default(null),
  assignmentId: z.number().int().positive().nullable().optional().default(null),
  dueDate: z.string().max(16).default(""),
  status: z
    .enum([
      "planned",
      "in_progress",
      "executed_pending_measure",
      "closed",
      "extended",
      "completed",
    ])
    .default("planned"),
  linkedWorkItemId: z.number().int().positive().nullable().default(null),
  unit: z.string().max(64).optional().default(""),
  baseline: z.number().finite().nullable().optional().default(null),
  target: z.number().finite().nullable().optional().default(null),
  postMeasure: z.number().finite().nullable().optional().default(null),
  executionProofAssetId: z.number().int().positive().nullable().optional().default(null),
  postMeasureEvidenceAssetId: z.number().int().positive().nullable().optional().default(null),
  closureApproval: closureApprovalSchema,
});

function mapError(error: unknown): never {
  if (error instanceof SelfEvaluationAccessError || error instanceof AccountAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message || "لا تملك صلاحية تنفيذ هذه العملية" });
  }
  if (error instanceof SelfEvaluationConflictError) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (error instanceof SelfEvaluationValidationError || error instanceof AccountValidationError) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

export const selfEvaluationRouter = router({
  framework: protectedProcedure.query(() => ({
    frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
    meta: SELF_EVALUATION_FRAMEWORK_META,
    domains: SELF_EVALUATION_DOMAINS,
    standards: SELF_EVALUATION_STANDARDS,
    indicators: SELF_EVALUATION_INDICATORS,
    levels: SELF_EVALUATION_LEVELS,
  })),

  listCycles: protectedProcedure.query(({ ctx }) => listSelfEvaluationCyclesForUser(ctx.user.id)),

  getCycle: protectedProcedure
    .input(z.object({ workItemId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const cycle = await getSelfEvaluationCycleForUser(ctx.user.id, input.workItemId);
      if (!cycle) {
        throw new TRPCError({ code: "NOT_FOUND", message: "دورة التقويم الذاتي غير موجودة أو لا تملك صلاحية عرضها" });
      }
      return cycle;
    }),

  createCycle: protectedProcedure
    .input(
      z
        .object({
          title: z.string().trim().min(3).max(255),
          ownerType: z.enum(["personal", "organization"]).default("organization"),
          schoolCategory: z.enum(["government", "private_international"]).default("government"),
          organizationId: z.number().int().positive().optional(),
          academicYearId: z.number().int().positive().optional(),
          academicTermId: z.number().int().positive().optional(),
        })
        .superRefine((val, ctx) => {
          if (val.ownerType === "organization" && !val.organizationId) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["organizationId"],
              message: "اختر المدرسة المالكة لدورة التقويم الذاتي",
            });
          }
        }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createSelfEvaluationCycleForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  saveCycle: protectedProcedure
    .input(
      z.object({
        workItemId: z.number().int().positive(),
        expectedRevision: z.number().int().positive(),
        schoolCategory: z.enum(["government", "private_international"]).optional(),
        executiveSummary: z.string().max(4000).default(""),
        committeeMembers: z.array(committeeMemberSchema).max(25).optional(),
        assessments: z.record(z.string(), assessmentSchema),
        improvementActions: z.array(actionSchema).max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await saveSelfEvaluationCycleForUser(ctx.user.id, {
          ...input,
          improvementActions: input.improvementActions.map(a => ({
            ...a,
            status: a.status === "completed" ? "executed_pending_measure" : a.status,
          })),
        });
      } catch (error) {
        mapError(error);
      }
    }),

  createActionReport: protectedProcedure
    .input(
      z
        .object({
          workItemId: z.number().int().positive(),
          expectedRevision: z.number().int().positive().optional(),
          actionId: z.string().trim().min(2).max(64).optional(),
          indicatorKey: z.string().trim().min(2).max(64).optional(),
          goal: z.string().trim().min(3).max(300).optional(),
          action: z.string().trim().min(3).max(600).optional(),
          unit: z.string().max(64).optional(),
          baseline: z.number().finite().nullable().optional(),
          baselineTotal: z.number().finite().positive().nullable().optional(),
          target: z.number().finite().nullable().optional(),
          targetTotal: z.number().finite().positive().nullable().optional(),
          ownerUserId: z.number().int().positive().nullable().optional(),
          ownerName: z.string().max(120).optional(),
          dueDate: z.string().max(32).optional(),
        })
        .refine(
          val => Boolean(val.actionId) || Boolean(val.indicatorKey && val.goal && val.action),
          "أدخل معرف الإجراء أو بيانات إجراء التحسين كاملة",
        ),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createReportFromImprovementActionForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  approveActionClosure: protectedProcedure
    .input(
      z
        .object({
          workItemId: z.number().int().positive(),
          expectedRevision: z.number().int().positive().optional(),
          actionId: z.string().trim().min(2).max(64),
          note: z.string().trim().max(1000).optional(),
          postMeasurePassed: z.number().finite().nonnegative().optional(),
          postMeasureTotal: z.number().finite().positive().optional(),
        })
        .refine(
          val =>
            (val.postMeasurePassed === undefined && val.postMeasureTotal === undefined) ||
            (val.postMeasurePassed !== undefined && val.postMeasureTotal !== undefined),
          "يجب إدخال عدد المجتازين وإجمالي العينة للقياس البعدي معًا",
        ),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await approveImprovementActionClosureForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  freezeVersion: protectedProcedure
    .input(
      z.object({
        workItemId: z.number().int().positive(),
        expectedRevision: z.number().int().positive().optional(),
        reason: z.string().trim().max(255).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await freezeSelfEvaluationVersionForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),
});

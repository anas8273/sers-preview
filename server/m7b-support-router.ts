import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  ADM_CORR_STATUSES,
  INVENTORY_TX_TYPES,
  SupportConflictError,
  SupportValidationError,
  TRAINING_KIT_VARIANTS,
} from "../shared/m7b-support-contracts";
import { ScopeBoundaryError } from "../shared/scope-boundaries";
import { protectedProcedure, router } from "./_core/trpc";
import { AccountAccessError, AccountValidationError } from "./account-db";
import {
  acknowledgeCorrespondenceForUser,
  assignSafetyHazardForUser,
  closeSafetyLogForUser,
  closeSurveyPollForUser,
  createInventoryItemForUser,
  createSafetyLogForUser,
  createSurveyPollForUser,
  createThoughtPlanForUser,
  createTrainingKitForUser,
  evaluateLabReadinessForUser,
  exportInventoryXlsxForUser,
  exportSurveySummaryForUser,
  exportTrainingKitVariantForUser,
  getCorrespondenceForUser,
  getInventorySummaryForUser,
  getSafetyLogForUser,
  getSafetyReadinessForUser,
  getSurveyPollResultsForUser,
  getThoughtPlanForUser,
  linkSurveyPollToReportForUser,
  listCorrespondenceForUser,
  listSafetyLogsForUser,
  listThoughtPlansForUser,
  logThoughtPlanExecutionForUser,
  publishSurveyPollForUser,
  recordInventoryTxForUser,
  referCorrespondenceForUser,
  registerCorrespondenceForUser,
  submitSurveyResponseForUser,
} from "./m7b-support-db";
import { PptxExportValidationError } from "./pptx-exporter";
import {
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
} from "./school-modules-db";
import { XlsxExportValidationError } from "./xlsx-exporter";

const idSchema = z.number().int().positive();

export function mapM7b2Error(error: unknown): never {
  if (error instanceof SchoolModuleAccessError || error instanceof AccountAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (
    error instanceof SchoolModuleConflictError ||
    error instanceof SupportConflictError
  ) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (error instanceof SchoolModuleNotFoundError) {
    throw new TRPCError({ code: "NOT_FOUND", message: error.message });
  }
  if (
    error instanceof SchoolModuleValidationError ||
    error instanceof SupportValidationError ||
    error instanceof AccountValidationError ||
    error instanceof ScopeBoundaryError ||
    error instanceof PptxExportValidationError ||
    error instanceof XlsxExportValidationError
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

function makeInventoryRouter(moduleCode: "LAB-INV" | "LRC-INV") {
  return router({
    createItem: protectedProcedure
      .input(
        z.object({
          organizationId: idSchema,
          itemCode: z.string().trim().min(1).max(128),
          name: z.string().trim().min(1).max(255),
          unit: z.string().trim().max(64).optional(),
          itemType: z.string().trim().max(64).optional(),
          openingBalance: z.number().int().nonnegative().optional(),
          maintenanceStatus: z.string().trim().max(64).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await createInventoryItemForUser(ctx.user.id, moduleCode, input);
        } catch (error) {
          mapM7b2Error(error);
        }
      }),

    recordTx: protectedProcedure
      .input(
        z.object({
          organizationId: idSchema,
          itemCode: z.string().trim().min(1).max(128),
          itemName: z.string().trim().max(255).optional(),
          name: z.string().trim().max(255).optional(),
          unit: z.string().trim().max(64).optional(),
          itemType: z.string().trim().max(64).optional(),
          txType: z.enum(INVENTORY_TX_TYPES),
          quantity: z.number().int().nonnegative(),
          idempotencyKey: z.string().trim().max(128).optional(),
          purpose: z.string().trim().max(500).optional(),
          requestedByUserId: idSchema.optional(),
          maintenanceStatus: z.string().trim().max(64).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await recordInventoryTxForUser(ctx.user.id, moduleCode, input);
        } catch (error) {
          mapM7b2Error(error);
        }
      }),

    getSummary: protectedProcedure
      .input(
        z.object({
          organizationId: idSchema,
          requiredGroups: z.number().int().nonnegative().max(1000).optional(),
          hasInventoryReceipt: z.boolean().optional(),
          hasOperationalCheck: z.boolean().optional(),
          hasContingencyPlan: z.boolean().optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        try {
          return await getInventorySummaryForUser(
            ctx.user.id,
            moduleCode,
            input.organizationId,
            input.requiredGroups !== undefined
              ? {
                  requiredGroups: input.requiredGroups,
                  hasInventoryReceipt: input.hasInventoryReceipt,
                  hasOperationalCheck: input.hasOperationalCheck,
                  hasContingencyPlan: input.hasContingencyPlan,
                }
              : undefined,
          );
        } catch (error) {
          mapM7b2Error(error);
        }
      }),

    evaluateReadiness: protectedProcedure
      .input(
        z.object({
          organizationId: idSchema,
          requiredGroups: z.number().int().nonnegative().max(1000),
          usableKits: z.number().int().nonnegative().max(10000).optional(),
          hasInventoryReceipt: z.boolean().optional(),
          hasOperationalCheck: z.boolean().optional(),
          hasContingencyPlan: z.boolean().optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        try {
          return await evaluateLabReadinessForUser(ctx.user.id, input);
        } catch (error) {
          mapM7b2Error(error);
        }
      }),

    getInventoryReport: protectedProcedure
      .input(z.object({ organizationId: idSchema }))
      .query(async ({ ctx, input }) => {
        try {
          return await getInventorySummaryForUser(
            ctx.user.id,
            moduleCode,
            input.organizationId,
          );
        } catch (error) {
          mapM7b2Error(error);
        }
      }),

    exportXlsx: protectedProcedure
      .input(z.object({ organizationId: idSchema }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await exportInventoryXlsxForUser(
            ctx.user.id,
            moduleCode,
            input.organizationId,
          );
        } catch (error) {
          mapM7b2Error(error);
        }
      }),
  });
}

const adminCorrRouter = router({
  register: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        registryNumber: z.string().trim().min(1).max(128),
        corrType: z.string().trim().max(48).optional(),
        subject: z.string().trim().max(500).optional(),
        counterparty: z.string().trim().max(255).optional(),
        assigneeUserId: idSchema.optional(),
        assignedToUserId: idSchema.optional(),
        dueDate: z.string().trim().max(64).optional(),
        isConfidentialLeave: z.boolean().optional(),
        attachmentAssetId: idSchema.optional(),
        assignmentId: idSchema.optional(),
        notes: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await registerCorrespondenceForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  refer: protectedProcedure
    .input(
      z.object({
        id: idSchema.optional(),
        organizationId: idSchema.optional(),
        registryNumber: z.string().trim().max(128).optional(),
        assigneeUserId: idSchema.optional(),
        assignedToUserId: idSchema.optional(),
        note: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await referCorrespondenceForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  acknowledge: protectedProcedure
    .input(
      z.object({
        id: idSchema.optional(),
        organizationId: idSchema.optional(),
        registryNumber: z.string().trim().max(128).optional(),
        archive: z.boolean().optional(),
        note: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await acknowledgeCorrespondenceForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  archive: protectedProcedure
    .input(
      z.object({
        id: idSchema.optional(),
        organizationId: idSchema.optional(),
        registryNumber: z.string().trim().max(128).optional(),
        note: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await acknowledgeCorrespondenceForUser(ctx.user.id, {
          ...input,
          archive: true,
        });
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  get: protectedProcedure
    .input(
      z.object({
        id: idSchema.optional(),
        organizationId: idSchema.optional(),
        registryNumber: z.string().trim().max(128).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getCorrespondenceForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  list: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        status: z.enum(ADM_CORR_STATUSES).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await listCorrespondenceForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),
});

const surveyPollRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().min(1).max(255),
        purpose: z.string().trim().max(500).optional(),
        targetAudience: z.string().trim().max(255).optional(),
        anonymous: z.boolean().optional(),
        isAnonymous: z.boolean().optional(),
        invitedCount: z.number().int().positive().nullable().optional(),
        questions: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
        linkedWorkItemId: idSchema.nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createSurveyPollForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  publish: protectedProcedure
    .input(
      z.object({
        pollId: idSchema.optional(),
        surveyId: idSchema.optional(),
        id: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const pollId = input.pollId ?? input.surveyId ?? input.id;
        if (!pollId) throw new SchoolModuleValidationError("حدد معرف الاستبانة");
        return await publishSurveyPollForUser(ctx.user.id, pollId);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  submitResponse: protectedProcedure
    .input(
      z.object({
        pollId: idSchema.optional(),
        surveyId: idSchema.optional(),
        respondentToken: z.string().trim().max(255).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
        score: z.number().finite().min(0).max(100).optional(),
        isComplete: z.boolean().optional(),
        answers: z.record(z.string(), z.unknown()).optional(),
        responsesCount: z.number().int().nonnegative().optional(),
        satisfactionPercent: z.number().finite().min(0).max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await submitSurveyResponseForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  linkToReport: protectedProcedure
    .input(
      z.object({
        surveyId: idSchema.optional(),
        pollId: idSchema.optional(),
        workItemId: idSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await linkSurveyPollToReportForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  close: protectedProcedure
    .input(
      z.object({
        pollId: idSchema.optional(),
        surveyId: idSchema.optional(),
        id: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await closeSurveyPollForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  getResults: protectedProcedure
    .input(
      z.object({
        pollId: idSchema.optional(),
        surveyId: idSchema.optional(),
        id: idSchema.optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        const pollId = input.pollId ?? input.surveyId ?? input.id;
        if (!pollId) throw new SchoolModuleValidationError("حدد معرف الاستبانة");
        return await getSurveyPollResultsForUser(ctx.user.id, pollId);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  exportSummary: protectedProcedure
    .input(
      z.object({
        pollId: idSchema.optional(),
        surveyId: idSchema.optional(),
        id: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const pollId = input.pollId ?? input.surveyId ?? input.id;
        if (!pollId) throw new SchoolModuleValidationError("حدد معرف الاستبانة");
        return await exportSurveySummaryForUser(ctx.user.id, pollId);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),
});

const trainingKitRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().min(1).max(255),
        sessions: z.number().int().positive().max(50).optional(),
        activities: z.number().int().positive().max(100).optional(),
        objectives: z.array(z.string().trim().max(500)).max(50).optional(),
        targetAudience: z.string().trim().max(255).optional(),
        trainerAnswerKey: z.string().trim().max(2000).optional(),
        answerKeys: z.array(z.string().trim().max(1000)).max(100).optional(),
        schoolName: z.string().trim().max(255).optional(),
        presenter: z.string().trim().max(255).optional(),
        assignmentId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createTrainingKitForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  exportVariant: protectedProcedure
    .input(
      z.object({
        kitId: idSchema,
        variant: z.enum(TRAINING_KIT_VARIANTS),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await exportTrainingKitVariantForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),
});

const safetyLogRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().max(255).optional(),
        finding: z.string().trim().max(500).optional(),
        hazardNote: z.string().trim().max(1000).optional(),
        extinguishersReady: z.string().trim().max(64).optional(),
        severity: z.string().trim().max(32).optional(),
        assigneeUserId: idSchema.optional(),
        assignmentId: idSchema.optional(),
        notes: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createSafetyLogForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  assignHazard: protectedProcedure
    .input(
      z.object({
        id: idSchema,
        assigneeUserId: idSchema,
        severity: z.string().trim().max(32).optional(),
        notes: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await assignSafetyHazardForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  close: protectedProcedure
    .input(
      z.object({
        id: idSchema,
        proofAssetId: idSchema.nullable().optional(),
        evidenceAssetId: idSchema.nullable().optional(),
        resolutionNote: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await closeSafetyLogForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getSafetyLogForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  list: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await listSafetyLogsForUser(ctx.user.id, input.organizationId);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  getReadiness: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getSafetyReadinessForUser(ctx.user.id, input.organizationId);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),
});

const thoughtPlanRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().min(1).max(255),
        targetAudience: z.string().trim().max(255).optional(),
        objectives: z.array(z.string().trim().max(500)).max(50).optional(),
        assignmentId: idSchema.optional(),
        notes: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createThoughtPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  logExecution: protectedProcedure
    .input(
      z.object({
        id: idSchema,
        summary: z.string().trim().min(1).max(2000),
        participantsCount: z.number().int().nonnegative().optional(),
        assetId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await logThoughtPlanExecutionForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getThoughtPlanForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),

  list: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await listThoughtPlansForUser(ctx.user.id, input.organizationId);
      } catch (error) {
        mapM7b2Error(error);
      }
    }),
});

export const m7bSupportSubRouters = {
  labInventory: makeInventoryRouter("LAB-INV"),
  lrcInventory: makeInventoryRouter("LRC-INV"),
  adminCorr: adminCorrRouter,
  surveyPoll: surveyPollRouter,
  trainingKit: trainingKitRouter,
  safetyLog: safetyLogRouter,
  thoughtPlan: thoughtPlanRouter,
};

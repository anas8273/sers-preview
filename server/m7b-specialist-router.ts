import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { AccountAccessError, AccountValidationError } from "./account-db";
import {
  OBS_CHILD_INPUT_STATES,
  SPED_TRACKS,
  SpecialistConflictError,
  SpecialistValidationError,
} from "../shared/m7b-specialist-contracts";
import {
  approveSpedAiDraftForUser,
  createBehaviorCaseForUser,
  createGiftedNominationForUser,
  createGiftedOpportunityForUser,
  createHealthNoticeForUser,
  createKgObservationForUser,
  createSpedIepForUser,
  exportBehaviorFamilyNoticeForUser,
  exportKgFamilySummaryForUser,
  getBehaviorCaseForUser,
  getGiftedForUser,
  getHealthNoticeForUser,
  getKgObservationForUser,
  getPdplPrincipalAggregateForUser,
  getSpedIepForUser,
  linkGiftedProgramForUser,
  listBehaviorCasesForUser,
  listKgObservationsForUser,
  listSpedIepsForUser,
  logBehaviorCaseEventForUser,
  logSpedSessionForUser,
  nominateGiftedStudentsForUser,
  recordGiftedParticipationForUser,
  recordGiftedResultForUser,
  suggestSpedAiDraftForUser,
  updateKgObservationForUser,
} from "./m7b-specialist-db";
import {
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
} from "./school-modules-db";

const idSchema = z.number().int().positive();

export function mapM7b1Error(error: unknown): never {
  if (error instanceof SchoolModuleAccessError || error instanceof AccountAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (
    error instanceof SchoolModuleConflictError ||
    error instanceof SpecialistConflictError
  ) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (error instanceof SchoolModuleNotFoundError) {
    throw new TRPCError({ code: "NOT_FOUND", message: error.message });
  }
  if (
    error instanceof SchoolModuleValidationError ||
    error instanceof SpecialistValidationError ||
    error instanceof AccountValidationError
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

const behaviorCaseRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        studentCode: z.string().trim().min(1).max(128),
        ruleBook: z.string().trim().max(32).optional(),
        incidentType: z.string().trim().max(64).optional(),
        absenceType: z.string().trim().max(64).optional(),
        classification: z.string().trim().max(64).optional(),
        summary: z.string().trim().max(4000).optional(),
        notes: z.string().trim().max(4000).optional(),
        referralToUserId: idSchema.optional(),
        referralTo: z.string().trim().max(128).optional(),
        assignmentId: idSchema.optional(),
        academicYearId: idSchema.optional(),
        academicTermId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createBehaviorCaseForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  logEvent: protectedProcedure
    .input(
      z.object({
        recordId: idSchema,
        eventType: z.string().trim().min(1).max(64),
        idempotencyKey: z.string().trim().min(1).max(128).optional(),
        classification: z.enum(["excused", "unexcused", "unclassified"]).optional(),
        notes: z.string().trim().max(4000).optional(),
        actionTitle: z.string().trim().max(255).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await logBehaviorCaseEventForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getBehaviorCaseForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  list: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await listBehaviorCasesForUser(ctx.user.id, input.organizationId);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  getPrincipalAggregate: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getPdplPrincipalAggregateForUser(
          ctx.user.id,
          input.organizationId,
        );
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  exportFamilyNotice: protectedProcedure
    .input(z.object({ id: idSchema }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await exportBehaviorFamilyNoticeForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),
});

const healthNoticeRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        studentCode: z.string().trim().min(1).max(128),
        note: z.string().trim().max(4000).optional(),
        summary: z.string().trim().max(4000).optional(),
        severity: z.string().trim().max(64).optional(),
        referralToUserId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createHealthNoticeForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getHealthNoticeForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),
});

const indicatorSchema = z.object({
  code: z.string().trim().max(64).optional(),
  title: z.string().trim().max(255).optional(),
  domain: z.string().trim().max(128).optional(),
  state: z.enum(OBS_CHILD_INPUT_STATES),
  note: z.string().trim().max(1000).optional(),
});

const kgObservationRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        childCode: z.string().trim().min(1).max(128),
        title: z.string().trim().max(255).optional(),
        indicators: z.array(indicatorSchema).min(1).max(100),
        assignmentId: idSchema.optional(),
        academicYearId: idSchema.optional(),
        academicTermId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createKgObservationForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  updateObservation: protectedProcedure
    .input(
      z.object({
        id: idSchema,
        indicators: z.array(indicatorSchema).min(1).max(100),
        expectedRevision: z.number().int().positive().optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await updateKgObservationForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getKgObservationForUser(ctx.user.id, input.id);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  list: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        childCode: z.string().trim().max(128).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await listKgObservationsForUser(
          ctx.user.id,
          input.organizationId,
          input.childCode,
        );
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  exportFamilySummary: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        childCode: z.string().trim().min(1).max(128),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await exportKgFamilySummaryForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),
});

const spedIepRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        studentCode: z.string().trim().min(1).max(128),
        track: z.enum(SPED_TRACKS),
        familySummary: z.string().trim().max(4000).optional(),
        goals: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
        model18Fields: z.record(z.string(), z.unknown()).nullable().optional(),
        assignmentId: idSchema.optional(),
        academicYearId: idSchema.optional(),
        academicTermId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createSpedIepForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  logSession: protectedProcedure
    .input(
      z.object({
        recordId: idSchema,
        idempotencyKey: z.string().trim().min(1).max(128).optional(),
        sessionDate: z.string().trim().max(32).optional(),
        summary: z.string().trim().min(1).max(4000),
        progressScore: z.number().finite().min(0).max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await logSpedSessionForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  suggestAiDraft: protectedProcedure
    .input(
      z.object({
        recordId: idSchema,
        focusArea: z.string().trim().max(500).optional(),
        goalsCount: z.number().int().min(1).max(6).optional(),
        idempotencyKey: z.string().trim().max(128).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await suggestSpedAiDraftForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  approveAiDraft: protectedProcedure
    .input(
      z.object({
        recordId: idSchema,
        eventId: idSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await approveSpedAiDraftForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  list: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await listSpedIepsForUser(ctx.user.id, input.organizationId);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  get: protectedProcedure
    .input(
      z.object({
        id: idSchema,
        studentCode: z.string().trim().max(128).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getSpedIepForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),
});

const pdplRouter = router({
  principalAggregate: protectedProcedure
    .input(z.object({ organizationId: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getPdplPrincipalAggregateForUser(
          ctx.user.id,
          input.organizationId,
        );
      } catch (error) {
        mapM7b1Error(error);
      }
    }),
});

const giftedRouter = router({
  createNomination: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        workItemId: idSchema.optional(),
        opportunityKey: z.string().trim().max(128).optional(),
        opportunityTitle: z.string().trim().max(255).optional(),
        nominees: z.array(z.string().trim().min(1).max(128)).min(1).max(500),
        participants: z.array(z.string().trim().min(1).max(128)).max(500).optional(),
        winners: z.array(z.string().trim().min(1).max(128)).max(500).optional(),
        carePlan: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createGiftedNominationForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  createOpportunity: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        opportunityKey: z.string().trim().max(128).optional(),
        opportunityTitle: z.string().trim().min(1).max(255),
        workItemId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createGiftedOpportunityForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  nominate: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        opportunityKey: z.string().trim().min(1).max(128),
        opportunityTitle: z.string().trim().max(255).optional(),
        studentCodes: z.array(z.string().trim().min(1).max(128)).min(1).max(500),
        workItemId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await nominateGiftedStudentsForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  recordParticipation: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        opportunityKey: z.string().trim().min(1).max(128),
        participantCodes: z.array(z.string().trim().min(1).max(128)).max(500),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await recordGiftedParticipationForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  recordResult: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        opportunityKey: z.string().trim().min(1).max(128),
        winnerCodes: z.array(z.string().trim().min(1).max(128)).max(500),
        awardTitle: z.string().trim().max(255).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await recordGiftedResultForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  linkProgram: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        opportunityKey: z.string().trim().min(1).max(128),
        workItemId: idSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await linkGiftedProgramForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  get: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        opportunityKey: z.string().trim().max(128).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getGiftedForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),

  getSummary: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        opportunityKey: z.string().trim().max(128).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getGiftedForUser(ctx.user.id, input);
      } catch (error) {
        mapM7b1Error(error);
      }
    }),
});

export const m7bSpecialistSubRouters = {
  behaviorCase: behaviorCaseRouter,
  healthNotice: healthNoticeRouter,
  kgObservation: kgObservationRouter,
  spedIep: spedIepRouter,
  pdpl: pdplRouter,
  gifted: giftedRouter,
};

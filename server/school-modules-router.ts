import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ScopeBoundaryError } from "../shared/scope-boundaries";
import { AccountAccessError, AccountValidationError } from "./account-db";
import { protectedProcedure, router } from "./_core/trpc";
import {
  approveMeetingMinutesForUser,
  assignWaitDutyForUser,
  createMeetingMinutesForUser,
  createOperationalPlanForUser,
  getCurriculumPlanForUser,
  getMeetingMinutesForUser,
  getOperationalPlanSummaryForUser,
  getWaitDutyForUser,
  linkProgramToOperationalPlanForUser,
  listWaitDutiesForUser,
  publishCurriculumPlanForUser,
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
  shiftCalendarHolidayForUser,
  submitWaitDutyExecutionForUser,
} from "./school-modules-db";

import {
  assertMinorPrivacyScope,
  assertSpecialistRecordPrivacyAccess,
  buildNonDiagnosticPdplBadge,
  evaluateSpecialistRecordPrivacyAccess,
  SpecialistPrivacyForbiddenError,
} from "./specialist-privacy";

const idSchema = z.number().int().positive();

function mapModuleError(error: unknown): never {
  if (
    error instanceof SpecialistPrivacyForbiddenError ||
    error instanceof SchoolModuleAccessError ||
    error instanceof AccountAccessError
  ) {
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
    error instanceof ScopeBoundaryError
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

const operationalPlanRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().min(2).max(255),
        academicYearId: idSchema.optional(),
        academicTermId: idSchema.optional(),
        assignmentId: idSchema.optional(),
        goals: z
          .array(
            z.object({
              id: z.string().trim().min(1).max(64),
              title: z.string().trim().min(1).max(255),
              indicator: z.string().trim().max(255).optional(),
              unit: z.string().trim().max(64).optional(),
              baseline: z.number().finite().optional(),
              target: z.number().finite().optional(),
            }),
          )
          .max(100)
          .default([]),
        programs: z
          .array(
            z.object({
              id: z.string().trim().min(1).max(64),
              title: z.string().trim().min(1).max(255),
              goalIds: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
              due: z.boolean().optional(),
              executed: z.boolean().optional(),
              week: z.number().int().positive().optional(),
              dueWeek: z.number().int().positive().optional(),
              assignmentId: idSchema.optional(),
              linkedImprovementActionId: z.string().trim().max(64).optional(),
            }),
          )
          .max(200)
          .default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createOperationalPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  linkProgram: protectedProcedure
    .input(
      z
        .object({
          planId: idSchema.optional(),
          organizationId: idSchema.optional(),
          programId: z.string().trim().min(1).max(64).optional(),
          programTitle: z.string().trim().min(1).max(255).optional(),
          goalIds: z.array(z.string().trim().min(1).max(64)).min(1).max(50),
          due: z.boolean().optional(),
          executed: z.boolean().optional(),
          week: z.number().int().positive().optional(),
          dueWeek: z.number().int().positive().optional(),
          assignmentId: idSchema.optional(),
          linkedImprovementActionId: z.string().trim().max(64).optional(),
        })
        .refine(v => Boolean(v.planId || v.organizationId), "حدد الخطة التشغيلية أو المدرسة")
        .refine(v => Boolean(v.programId || v.programTitle), "حدد معرف البرنامج أو عنوانه"),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await linkProgramToOperationalPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  getSummary: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        planId: idSchema.optional(),
        week: z.number().int().positive().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getOperationalPlanSummaryForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),
});

const meetingDecisionInputSchema = z.object({
  code: z.string().trim().max(64).optional(),
  text: z.string().trim().min(1).max(1000),
  assigneeUserId: idSchema.nullable().optional(),
  ownerUserId: idSchema.nullable().optional(),
  dueDate: z.string().trim().max(32).optional(),
});

const meetingMinutesRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().min(2).max(255),
        meetingDate: z.string().trim().max(32).optional(),
        committeeName: z.string().trim().max(255).optional(),
        invitedCount: z.number().int().nonnegative(),
        actualAttendees: z.array(z.string().trim().max(120)).max(200).optional(),
        attendees: z.array(z.string().trim().max(120)).max(200).optional(),
        apologized: z.array(z.string().trim().max(120)).max(200).optional(),
        decisions: z.array(meetingDecisionInputSchema).max(100).optional(),
        decisionCode: z.string().trim().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createMeetingMinutesForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  approve: protectedProcedure
    .input(
      z.object({
        id: idSchema,
        invitees: z.array(z.string().trim().max(120)).max(200).optional(),
        actualAttendees: z.array(z.string().trim().max(120)).max(200).optional(),
        attendees: z.array(z.string().trim().max(120)).max(200).optional(),
        apologized: z.array(z.string().trim().max(120)).max(200).optional(),
        decisions: z.array(meetingDecisionInputSchema).max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await approveMeetingMinutesForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getMeetingMinutesForUser(ctx.user.id, input.id);
      } catch (error) {
        mapModuleError(error);
      }
    }),
});

const calendarRouter = router({
  shiftHoliday: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        week: z.number().int().positive(),
        oldDate: z.string().trim().max(32).optional(),
        newDate: z.string().trim().min(4).max(32),
        reason: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await shiftCalendarHolidayForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),
});

const curriculumPlanRouter = router({
  publish: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        title: z.string().trim().max(255).optional(),
        weeks: z
          .array(
            z.object({
              week: z.number().int().positive(),
              date: z.string().trim().min(4).max(32),
              topic: z.string().trim().max(255).optional(),
            }),
          )
          .max(60)
          .optional(),
        weekNumber: z.number().int().positive().optional(),
        overlapsHoliday: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await publishCurriculumPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  get: protectedProcedure
    .input(
      z
        .object({
          id: idSchema.optional(),
          organizationId: idSchema.optional(),
        })
        .refine(v => Boolean(v.id || v.organizationId), "حدد معرف الخطة أو المدرسة"),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await getCurriculumPlanForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),
});

const waitDutyRouter = router({
  assign: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        period: z.union([z.number().int().positive(), z.string().trim().min(1).max(64)]),
        day: z.string().trim().min(1).max(32),
        classRoom: z.string().trim().min(1).max(120),
        teacherUserId: idSchema,
        absentTeacherLabel: z.string().trim().max(120).optional(),
        dutyType: z.enum(["wait_period", "daily_supervision"]).optional(),
        idempotencyKey: z.string().trim().min(1).max(128).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await assignWaitDutyForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  submitExecution: protectedProcedure
    .input(
      z.object({
        dutyId: idSchema,
        idempotencyKey: z.string().trim().min(1).max(128),
        activityTitle: z.string().trim().max(255).optional(),
        summary: z.string().trim().max(4000).optional(),
        notes: z.string().trim().max(4000).optional(),
        assetId: idSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await submitWaitDutyExecutionForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  get: protectedProcedure
    .input(z.object({ id: idSchema }))
    .query(async ({ ctx, input }) => {
      try {
        return await getWaitDutyForUser(ctx.user.id, input.id);
      } catch (error) {
        mapModuleError(error);
      }
    }),

  list: protectedProcedure
    .input(
      z
        .object({
          organizationId: idSchema.optional(),
          dutyId: idSchema.optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await listWaitDutiesForUser(ctx.user.id, input);
      } catch (error) {
        mapModuleError(error);
      }
    }),
});

const specialistModuleCodeSchema = z.enum([
  "BEH-CASE",
  "HEALTH-NOTICE",
  "SCH-HEALTH",
  "SCH-HEALTH-CASE",
  "OBS-CHILD",
  "SPED-IEP",
]);

const nonDiagnosticBadgeKindSchema = z.enum([
  "health_safety_alert",
  "pe_medical_exemption",
  "pe_modified_activity",
  "classroom_accommodation",
  "counselor_followup_flag",
]);

const specialistPrivacyRouter = router({
  verifyMinorScope: protectedProcedure
    .input(
      z.object({
        organizationId: idSchema,
        moduleCode: specialistModuleCodeSchema,
        creatorUserId: idSchema.nullable().optional(),
        assignedSpecialistUserId: idSchema.nullable().optional(),
        accessUserIds: z.array(idSchema).max(50).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      try {
        const result = await assertMinorPrivacyScope(
          { userId: ctx.user.id },
          {
            organizationId: input.organizationId,
            moduleCode: input.moduleCode,
            creatorUserId: input.creatorUserId ?? null,
            assignedSpecialistUserId: input.assignedSpecialistUserId ?? null,
            accessUserIds: input.accessUserIds,
          },
        );
        return {
          allowed: true as const,
          organizationId: result.organizationId,
          authorizedBy: result.authorizedBy,
        };
      } catch (error) {
        mapModuleError(error);
      }
    }),

  /**
   * Pure PDPL policy simulator / preview helper ONLY (never a data-access authorization oracle).
   * Real data-access paths MUST always enforce the DB-backed `verifyMinorScope` / `assertMinorPrivacyScope` gate above.
   */
  evaluateAccess: protectedProcedure
    .input(
      z.object({
        orgRole: z.enum(["owner", "admin", "reviewer", "member"]),
        membershipActive: z.boolean().default(true),
        moduleCode: specialistModuleCodeSchema,
        sensitivity: z.enum(["standard", "restricted", "high_confidential"]).default("high_confidential"),
        requestedView: z.enum(["detail", "principal_audit", "teacher_badge"]),
        activeRolePackIds: z.array(z.string().trim().min(1).max(64)).max(20),
        revokedOrExpiredRolePackIds: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
        isRecordCreator: z.boolean().optional(),
        isAssignedSpecialist: z.boolean().optional(),
        studentAliasCode: z.string().trim().min(1).max(64).optional(),
        teacherBadgeKind: nonDiagnosticBadgeKindSchema.optional(),
        enforceForbidden: z.boolean().default(true),
      }),
    )
    .query(({ input }) => {
      try {
        const result = input.enforceForbidden
          ? assertSpecialistRecordPrivacyAccess(input)
          : evaluateSpecialistRecordPrivacyAccess(input);
        return {
          ...result,
          advisoryPreviewOnly: true as const,
          authoritativeDbGate: "assertMinorPrivacyScope" as const,
        };
      } catch (error) {
        mapModuleError(error);
      }
    }),

  getNonDiagnosticBadge: protectedProcedure
    .input(
      z.object({
        kind: nonDiagnosticBadgeKindSchema,
        studentAliasCode: z.string().trim().min(2).max(64),
        customSafeGuidanceAr: z.string().trim().max(300).optional(),
      }),
    )
    .query(({ input }) => {
      try {
        return buildNonDiagnosticPdplBadge(input);
      } catch (error) {
        mapModuleError(error);
      }
    }),
});

export const leadershipModulesSubRouters = {
  operationalPlan: operationalPlanRouter,
  meetingMinutes: meetingMinutesRouter,
  calendar: calendarRouter,
  curriculumPlan: curriculumPlanRouter,
  waitDuty: waitDutyRouter,
  specialistPrivacy: specialistPrivacyRouter,
};

/**
 * Clean extension hook so M7a-2 can plug `#13` sub-routers into
 * `domain.schoolModules.*` without refactoring M7a-1 routers.
 */
export function createSchoolModulesRouter<
  TExtra extends Record<string, any> = Record<string, never>,
>(extraSubRouters: TExtra = {} as TExtra) {
  return router({
    ...leadershipModulesSubRouters,
    ...extraSubRouters,
  });
}

import { m7a2SubRouters } from "./m7a-diagnostics-router";
import { m7bSpecialistSubRouters } from "./m7b-specialist-router";
import { m7bSupportSubRouters } from "./m7b-support-router";

export const schoolModulesRouter = createSchoolModulesRouter({
  ...m7a2SubRouters,
  ...m7bSpecialistSubRouters,
  ...m7bSupportSubRouters,
});

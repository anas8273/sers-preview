import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ACCEPTED_ROLE_PACK_IDS } from "../shared/role-pack-registry";
import { AccountAccessError, AccountValidationError } from "./account-db";
import { protectedProcedure, router } from "./_core/trpc";
import {
  assertActiveAssignment,
  AssignmentAccessError,
  AssignmentConflictError,
  AssignmentValidationError,
  createWorkAssignmentForUser,
  exportAssignmentLetterForUser,
  listMyAssignmentsForUser,
  listOrgAssignmentsForUser,
  reassignWorkAssignmentForUser,
  revokeWorkAssignmentForUser,
} from "./assignment-db";

const scopeSchema = z
  .object({
    stage: z.string().trim().max(120).optional(),
    grade: z.string().trim().max(120).optional(),
    subject: z.string().trim().max(120).optional(),
    domainKey: z.string().trim().max(120).optional(),
    moduleCodes: z.array(z.string().trim().max(64)).max(25).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .optional();

function mapError(error: unknown): never {
  if (error instanceof AssignmentAccessError || error instanceof AccountAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (error instanceof AssignmentConflictError) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (error instanceof AssignmentValidationError || error instanceof AccountValidationError) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

export const assignmentRouter = router({
  create: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          assigneeUserId: z.number().int().positive(),
          rolePackId: z.enum(ACCEPTED_ROLE_PACK_IDS),
          title: z.string().trim().max(255).optional(),
          scopeJson: scopeSchema,
          decisionRef: z.string().trim().max(128).optional(),
          decisionNumber: z.string().trim().max(128).optional(),
          academicYearId: z.number().int().positive().optional(),
          academicTermId: z.number().int().positive().optional(),
          startsAt: z.coerce.date(),
          endsAt: z.coerce.date(),
          status: z.enum(["draft", "active"]).default("active"),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createWorkAssignmentForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  listMine: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          activeOnly: z.boolean().optional(),
        })
        .strict()
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await listMyAssignmentsForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  listByOrg: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          assigneeUserId: z.number().int().positive().optional(),
        })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await listOrgAssignmentsForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  reassign: protectedProcedure
    .input(
      z
        .object({
          assignmentId: z.number().int().positive(),
          newAssigneeUserId: z.number().int().positive(),
          startsAt: z.coerce.date().optional(),
          endsAt: z.coerce.date().optional(),
          decisionRef: z.string().trim().max(128).optional(),
          decisionNumber: z.string().trim().max(128).optional(),
          reason: z.string().trim().max(500).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const res = await reassignWorkAssignmentForUser(ctx.user.id, input);
        if (!res) {
          throw new TRPCError({ code: "NOT_FOUND", message: "التكليف المدرسي غير موجود" });
        }
        return res;
      } catch (error) {
        mapError(error);
      }
    }),

  revoke: protectedProcedure
    .input(
      z
        .object({
          assignmentId: z.number().int().positive(),
          reason: z.string().trim().max(500).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const res = await revokeWorkAssignmentForUser(ctx.user.id, input);
        if (!res) {
          throw new TRPCError({ code: "NOT_FOUND", message: "التكليف المدرسي غير موجود" });
        }
        return res;
      } catch (error) {
        mapError(error);
      }
    }),

  assertActiveAssignment: protectedProcedure
    .input(
      z
        .object({
          assignmentId: z.number().int().positive(),
          organizationId: z.number().int().positive().optional(),
          rolePackId: z.enum(ACCEPTED_ROLE_PACK_IDS).optional(),
        })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await assertActiveAssignment(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  exportLetter: protectedProcedure
    .input(
      z
        .object({
          assignmentId: z.number().int().positive(),
          format: z.enum(["pdf", "docx", "both"]).default("both"),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const res = await exportAssignmentLetterForUser(ctx.user.id, input);
        if (!res) {
          throw new TRPCError({ code: "NOT_FOUND", message: "التكليف المدرسي غير موجود" });
        }
        return res;
      } catch (error) {
        mapError(error);
      }
    }),
});

export type AssignmentRouter = typeof assignmentRouter;

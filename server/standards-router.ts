import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { AssetVerificationError } from "./domain-db";
import {
  getSmartEvidenceMatrixForUser,
  linkAssetToStandardForUser,
  listStandardsForAssetForUser,
  listStandardVersions,
  publishStandardsVersionForAdmin,
  seedOfficialStandardsPacks,
  StandardLinkValidationError,
  unlinkAssetFromStandardForUser,
  verifyAssetStandardLinkForUser,
} from "./standards-db";

const forbidden = (message: string) => new TRPCError({ code: "FORBIDDEN", message });
const notFound = (message: string) => new TRPCError({ code: "NOT_FOUND", message });

export const standardsRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          activeOnly: z.boolean().default(true),
          academicYear: z.string().trim().min(1).max(32).optional(),
          packId: z.string().trim().min(1).max(80).optional(),
        })
        .strict()
        .optional(),
    )
    .query(({ input }) =>
      listStandardVersions({
        activeOnly: input?.activeOnly ?? true,
        academicYear: input?.academicYear,
        packId: input?.packId,
      }),
    ),

  publishVersion: protectedProcedure
    .input(
      z
        .object({
          packId: z.enum([
            "saudi-teacher-performance-11",
            "saudi-teacher-eval-7",
            "saudi-teacher-standards-11",
            "etec-school-accreditation-10",
          ]),
          newVersion: z.string().trim().min(2).max(64),
          effectiveAcademicYear: z.string().trim().min(2).max(32).optional(),
          criteria: z
            .array(
              z
                .object({
                  code: z.string().trim().min(1).max(64).optional(),
                  standardKey: z.string().trim().min(1).max(64).optional(),
                  titleAr: z.string().trim().min(1).max(255).optional(),
                  title: z.string().trim().min(1).max(255).optional(),
                  weight: z.number().min(0).max(100).optional(),
                  weightPercent: z.number().min(0).max(100).optional(),
                })
                .passthrough(),
            )
            .max(50)
            .optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await publishStandardsVersionForAdmin(ctx.user, input);
      } catch (error) {
        if (error instanceof AssetVerificationError) throw forbidden(error.message);
        if (error instanceof StandardLinkValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
    }),

  listForAsset: protectedProcedure
    .input(z.object({ assetId: z.number().int().positive() }).strict())
    .query(async ({ ctx, input }) => {
      const rows = await listStandardsForAssetForUser(ctx.user.id, input.assetId);
      if (!rows) throw forbidden("لا تملك صلاحية عرض معايير هذا الشاهد");
      return rows;
    }),

  linkAsset: protectedProcedure
    .input(z.object({
      assetId: z.number().int().positive(),
      standardVersionId: z.number().int().positive(),
      note: z.string().trim().max(1000).optional(),
      observedAt: z.coerce.date().nullable().optional(),
      preserveExistingNote: z.boolean().optional(),
    }).strict())
    .mutation(async ({ ctx, input }) => {
      let result;
      try {
        result = await linkAssetToStandardForUser(ctx.user.id, input);
      } catch (error) {
        if (error instanceof StandardLinkValidationError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
      if (result === undefined) throw forbidden("لا تملك صلاحية ربط هذا الشاهد");
      if (result === null) throw notFound("إصدار المعيار غير موجود أو غير نشط");
      return result;
    }),

  verifyAssetLink: protectedProcedure
    .input(z.object({
      assetId: z.number().int().positive(),
      standardVersionId: z.number().int().positive().optional(),
      standardKey: z.string().trim().min(1).max(64).optional(),
      decision: z.enum(["pending_review", "verified", "rejected_relevance"]),
      observedAt: z.coerce.date().nullable().optional(),
      note: z.string().trim().max(1000).optional(),
    }).strict().refine(
      v => v.standardVersionId !== undefined || Boolean(v.standardKey),
      "حدد معرّف المعيار أو رمزه",
    ))
    .mutation(async ({ ctx, input }) => {
      try {
        return await verifyAssetStandardLinkForUser(ctx.user.id, input);
      } catch (error) {
        if (error instanceof AssetVerificationError) {
          if (error.code === "NOT_FOUND") throw notFound(error.message);
          throw forbidden(error.message);
        }
        throw error;
      }
    }),

  unlinkAsset: protectedProcedure
    .input(z.object({
      assetId: z.number().int().positive(),
      standardVersionId: z.number().int().positive(),
    }).strict())
    .mutation(async ({ ctx, input }) => {
      const ok = await unlinkAssetFromStandardForUser(ctx.user.id, input);
      if (!ok) throw forbidden("لا تملك صلاحية فك ارتباط هذا الشاهد");
      return { success: true as const };
    }),

  seedOfficialPacks: protectedProcedure
    .input(z.object({
      packId: z.enum(["saudi-teacher-performance-11", "saudi-teacher-eval-7", "saudi-teacher-standards-11", "etec-school-accreditation-10", "all"]).default("all"),
    }).strict().optional())
    .mutation(({ input }) => seedOfficialStandardsPacks(input?.packId ?? "all")),

  coverageMatrix: protectedProcedure
    .input(z.object({
      packId: z.enum(["saudi-teacher-performance-11", "saudi-teacher-eval-7", "saudi-teacher-standards-11", "etec-school-accreditation-10", "all"]).default("saudi-teacher-performance-11"),
      organizationId: z.number().int().positive().optional(),
      academicYear: z.string().trim().min(1).max(32).optional(),
    }).strict().optional())
    .query(({ ctx, input }) =>
      getSmartEvidenceMatrixForUser(
        ctx.user.id,
        input?.packId ?? "saudi-teacher-performance-11",
        input?.organizationId || input?.academicYear
          ? {
              ...(input?.organizationId ? { scope: "organization" as const, organizationId: input.organizationId } : {}),
              ...(input?.academicYear ? { academicYear: input.academicYear } : {}),
            }
          : undefined,
      ),
    ),
});

export type StandardsRouter = typeof standardsRouter;

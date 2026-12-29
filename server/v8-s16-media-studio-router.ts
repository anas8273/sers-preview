/**
 * SERS v8.3-S16 — Gemini Media Studio tRPC Router (`trpc.mediaStudio.*`)
 */

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  MEDIA_CREDIT_COSTS,
  MEDIA_KIND_VALUES,
  MEDIA_PROVIDER_MODELS,
  MEDIA_SIMULATE_FAILURE_VALUES,
  MEDIA_SPEAKER_MODE_VALUES,
  MEDIA_STUDIO_TOOLS,
  SAUDI_K12_GRADE_BANDS_AR,
  SAUDI_K12_SUBJECTS_AR,
  SERS_MEDIA_MAX_TOPUP_CREDITS,
  SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
  SERS_MEDIA_STARTER_CREDITS,
  SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE,
} from "../shared/v8-s16-media-studio-contracts";
import { ENV } from "./_core/env";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import {
  approveMediaJobForUser,
  generateMediaForUser,
  getStudioConfigForUser,
  getWalletAndLedgerForUser,
  listMediaJobsForUser,
  listSharedMediaLibraryForUser,
  publishJobToSharedLibraryForUser,
  reuseSharedMediaAssetForUser,
  topUpCreditsForUser,
  upvoteSharedMediaAssetForUser,
} from "./v8-s16-media-studio-db";

const mediaKindSchema = z.enum(MEDIA_KIND_VALUES);
const speakerModeSchema = z.enum(MEDIA_SPEAKER_MODE_VALUES);
const simulateFailureSchema = z.enum(MEDIA_SIMULATE_FAILURE_VALUES);

export const mediaStudioRouter = router({
  getStudioConfig: publicProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      if (ctx.user) {
        return getStudioConfigForUser({
          userId: ctx.user.id,
          organizationId: input?.organizationId ?? null,
        });
      }

      if (input?.organizationId) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "يرجى تسجيل الدخول للوصول إلى إعدادات المدرسة.",
        });
      }

      const hasPlatformGeminiKey = Boolean(
        (process.env.GEMINI_API_KEY ?? ENV.geminiApiKey ?? "").trim(),
      );

      return {
        tools: [...MEDIA_STUDIO_TOOLS],
        creditCosts: { ...MEDIA_CREDIT_COSTS },
        providerModels: { ...MEDIA_PROVIDER_MODELS },
        starterCredits: SERS_MEDIA_STARTER_CREDITS,
        rawAudioRetentionHours: SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
        maxTopUpCredits: SERS_MEDIA_MAX_TOPUP_CREDITS,
        zeroBakedTextDirective: SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE,
        allowFailureSimulation: process.env.NODE_ENV !== "production",
        subjectsAr: [...SAUDI_K12_SUBJECTS_AR],
        gradeBandsAr: [...SAUDI_K12_GRADE_BANDS_AR],
        byogStatus: {
          hasPersonalByogKey: false,
          hasOrganizationByogKey: false,
          hasPlatformGeminiKey,
          activeSourceLabelAr: hasPlatformGeminiKey
            ? "مفتاح منصة SERS المدفوع (Gemini Paid-Tier)"
            : "وضع التوليد الحتمي الآمن (بدون مفتاح خارجي)",
        },
      };
    }),

  getWalletAndLedger: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
          limit: z.number().int().min(1).max(200).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return getWalletAndLedgerForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
        limit: input?.limit,
      });
    }),

  topUpCredits: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().nullable().optional(),
        amountCredits: z.number().int().min(1).max(SERS_MEDIA_MAX_TOPUP_CREDITS),
        reasonAr: z.string().trim().min(2).max(255).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return topUpCreditsForUser({
        userId: ctx.user.id,
        userRole: ctx.user.role,
        organizationId: input.organizationId ?? null,
        amountCredits: input.amountCredits,
        reasonAr: input.reasonAr,
      });
    }),

  generateMedia: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().nullable().optional(),
        mediaKind: mediaKindSchema,
        promptAr: z.string().trim().min(4).max(4000),
        subjectAr: z.string().trim().min(2).max(120),
        gradeBandAr: z.string().trim().min(2).max(120),
        speakerMode: speakerModeSchema.optional(),
        rawTranscriptOrNotesAr: z.string().trim().max(8000).optional(),
        simulateFailure: simulateFailureSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return generateMediaForUser({
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
        mediaKind: input.mediaKind,
        promptAr: input.promptAr,
        subjectAr: input.subjectAr,
        gradeBandAr: input.gradeBandAr,
        speakerMode: input.speakerMode,
        rawTranscriptOrNotesAr: input.rawTranscriptOrNotesAr,
        simulateFailure: input.simulateFailure,
      });
    }),

  listJobs: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
          mediaKind: mediaKindSchema.optional(),
          limit: z.number().int().min(1).max(100).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return listMediaJobsForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
        mediaKind: input?.mediaKind,
        limit: input?.limit,
      });
    }),

  approveJob: protectedProcedure
    .input(
      z.object({
        jobId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return approveMediaJobForUser({
        userId: ctx.user.id,
        jobId: input.jobId,
        organizationId: input.organizationId,
      });
    }),

  listSharedLibrary: publicProcedure
    .input(
      z
        .object({
          mediaKind: mediaKindSchema.optional(),
          subjectAr: z.string().trim().max(120).optional(),
          search: z.string().trim().max(180).optional(),
          limit: z.number().int().min(1).max(200).optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      return listSharedMediaLibraryForUser({
        mediaKind: input?.mediaKind,
        subjectAr: input?.subjectAr,
        search: input?.search,
        limit: input?.limit,
      });
    }),

  publishToSharedLibrary: protectedProcedure
    .input(
      z.object({
        jobId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
        titleAr: z.string().trim().min(3).max(180),
        tags: z.array(z.string().trim().min(1).max(48)).max(8).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return publishJobToSharedLibraryForUser({
        userId: ctx.user.id,
        jobId: input.jobId,
        organizationId: input.organizationId,
        titleAr: input.titleAr,
        tags: input.tags,
      });
    }),

  reuseSharedAsset: protectedProcedure
    .input(
      z.object({
        assetId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return reuseSharedMediaAssetForUser({
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
        assetId: input.assetId,
      });
    }),

  upvoteSharedAsset: protectedProcedure
    .input(
      z.object({
        assetId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return upvoteSharedMediaAssetForUser({
        userId: ctx.user.id,
        assetId: input.assetId,
      });
    }),
});

/**
 * SERS v8.3-S15 — 3D Interactive Classroom Lab tRPC Router (`trpc.lab3d.*`)
 */

import { z } from "zod";
import {
  SERS_3D_MODELS_CATALOG,
  SERS_3D_CONTEXT_RECOVERY_SLA_MS,
  SERS_3D_MAX_ASSET_BYTES,
  SERS_3D_MAX_TEXTURE_PX,
  SERS_3D_MAX_TRIANGLES,
  SERS_3D_MIN_EVIDENCE_DURATION_SECONDS,
  SERS_3D_QUALITY_TIER_LABELS_AR,
  SERS_3D_SUBJECT_LABELS_AR,
} from "../shared/v8-s15-3d-lab-contracts";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import {
  approveSceneForUser,
  auditAssetBudgetForUser,
  completeSessionForUser,
  createSceneForUser,
  deleteSceneForUser,
  documentSessionAsEvidenceForUser,
  generateSceneGuidePdfForUser,
  listAssetAuditsForUser,
  listScenesForUser,
  listSessionsForUser,
  recordSessionTelemetryForUser,
  startSessionForUser,
} from "./v8-s15-3d-lab-db";

const subjectSchema = z.enum([
  "biology",
  "chemistry",
  "physics",
  "astronomy",
  "earth_science",
  "geometry",
]);

const qualityTierSchema = z.enum([
  "tier3_full_3d",
  "tier2_lite_3d",
  "tier1_interactive_svg",
  "tier0_static_print",
]);

const assetFormatSchema = z.enum([
  "procedural",
  "glb_optimized",
  "gltf_optimized",
]);

const compressionCodecSchema = z.enum([
  "meshopt",
  "draco",
  "procedural",
  "uncompressed",
]);

const hotspotSchema = z.object({
  id: z.string().min(1).max(64),
  labelAr: z.string().min(1).max(120),
  descriptionAr: z.string().min(1).max(600),
  position: z.tuple([z.number(), z.number(), z.number()]),
  svgPos: z.object({
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
  }),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});

export const lab3dRouter = router({
  getCatalog: publicProcedure
    .input(
      z
        .object({
          subject: subjectSchema.optional(),
        })
        .optional(),
    )
    .query(({ input }) => {
      const models = input?.subject
        ? SERS_3D_MODELS_CATALOG.filter((m) => m.subject === input.subject)
        : [...SERS_3D_MODELS_CATALOG];

      return {
        models,
        totalModels: SERS_3D_MODELS_CATALOG.length,
        subjectLabelsAr: SERS_3D_SUBJECT_LABELS_AR,
        qualityTierLabelsAr: SERS_3D_QUALITY_TIER_LABELS_AR,
        budgets: {
          maxAssetBytes: SERS_3D_MAX_ASSET_BYTES,
          maxTriangles: SERS_3D_MAX_TRIANGLES,
          maxTexturePx: SERS_3D_MAX_TEXTURE_PX,
          contextRecoverySlaMs: SERS_3D_CONTEXT_RECOVERY_SLA_MS,
          minEvidenceDurationSeconds: SERS_3D_MIN_EVIDENCE_DURATION_SECONDS,
        },
      };
    }),

  listScenes: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
          subject: subjectSchema.optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return listScenesForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
        subject: input?.subject,
      });
    }),

  createScene: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().nullable().optional(),
        modelCatalogId: z.string().min(1).max(80),
        titleAr: z.string().min(2).max(200).optional(),
        subject: subjectSchema.optional(),
        gradeBandAr: z.string().min(2).max(120).optional(),
        customHotspots: z.array(hotspotSchema).max(12).optional(),
        assetFormat: assetFormatSchema.optional(),
        assetFileName: z.string().min(1).max(255).optional(),
        assetBytes: z.number().int().min(0).optional(),
        triangleCount: z.number().int().min(0).optional(),
        maxTexturePx: z.number().int().min(0).optional(),
        compressionCodec: compressionCodecSchema.optional(),
        headerMagicHex: z.string().max(32).optional(),
        defaultQualityTier: qualityTierSchema.optional(),
        projectorModeDefault: z.boolean().optional(),
        offlinePackReady: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return createSceneForUser({
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
        modelCatalogId: input.modelCatalogId,
        titleAr: input.titleAr,
        subject: input.subject,
        gradeBandAr: input.gradeBandAr,
        customHotspots: input.customHotspots,
        assetFormat: input.assetFormat,
        assetFileName: input.assetFileName,
        assetBytes: input.assetBytes,
        triangleCount: input.triangleCount,
        maxTexturePx: input.maxTexturePx,
        compressionCodec: input.compressionCodec,
        headerMagicHex: input.headerMagicHex,
        defaultQualityTier: input.defaultQualityTier,
        projectorModeDefault: input.projectorModeDefault,
        offlinePackReady: input.offlinePackReady,
      });
    }),

  approveScene: protectedProcedure
    .input(
      z.object({
        sceneId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
        targetStatus: z.enum(["teacher_approved", "classroom_ready"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return approveSceneForUser({
        userId: ctx.user.id,
        sceneId: input.sceneId,
        organizationId: input.organizationId,
        targetStatus: input.targetStatus,
      });
    }),

  deleteScene: protectedProcedure
    .input(
      z.object({
        sceneId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return deleteSceneForUser({
        userId: ctx.user.id,
        sceneId: input.sceneId,
        organizationId: input.organizationId,
      });
    }),

  startSession: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().nullable().optional(),
        sceneId: z.number().int().positive().optional(),
        modelCatalogId: z.string().min(1).max(80).optional(),
        qualityTierUsed: qualityTierSchema.optional(),
        projectorModeUsed: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return startSessionForUser({
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
        sceneId: input.sceneId,
        modelCatalogId: input.modelCatalogId,
        qualityTierUsed: input.qualityTierUsed,
        projectorModeUsed: input.projectorModeUsed,
      });
    }),

  recordSessionTelemetry: protectedProcedure
    .input(
      z.object({
        sessionId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
        qualityTierUsed: qualityTierSchema.optional(),
        contextLossCount: z.number().int().min(0).max(1000).optional(),
        lastRecoveryMs: z.number().int().min(0).max(60_000).nullable().optional(),
        projectorModeUsed: z.boolean().optional(),
        hotspotsInspectedCount: z.number().int().min(0).max(1000).optional(),
        explodedViewUsed: z.boolean().optional(),
        exitTicketResponsesCount: z.number().int().min(0).max(500).optional(),
        exitTicketAvgScorePct: z.number().int().min(0).max(100).optional(),
        durationSeconds: z.number().int().min(0).max(86_400).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return recordSessionTelemetryForUser({
        userId: ctx.user.id,
        sessionId: input.sessionId,
        organizationId: input.organizationId,
        qualityTierUsed: input.qualityTierUsed,
        contextLossCount: input.contextLossCount,
        lastRecoveryMs: input.lastRecoveryMs,
        projectorModeUsed: input.projectorModeUsed,
        hotspotsInspectedCount: input.hotspotsInspectedCount,
        explodedViewUsed: input.explodedViewUsed,
        exitTicketResponsesCount: input.exitTicketResponsesCount,
        exitTicketAvgScorePct: input.exitTicketAvgScorePct,
        durationSeconds: input.durationSeconds,
      });
    }),

  completeSession: protectedProcedure
    .input(
      z.object({
        sessionId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
        durationSeconds: z.number().int().min(0).max(86_400).optional(),
        qualityTierUsed: qualityTierSchema.optional(),
        contextLossCount: z.number().int().min(0).max(1000).optional(),
        lastRecoveryMs: z.number().int().min(0).max(60_000).nullable().optional(),
        projectorModeUsed: z.boolean().optional(),
        hotspotsInspectedCount: z.number().int().min(0).max(1000).optional(),
        explodedViewUsed: z.boolean().optional(),
        exitTicketResponsesCount: z.number().int().min(0).max(500).optional(),
        exitTicketAvgScorePct: z.number().int().min(0).max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return completeSessionForUser({
        userId: ctx.user.id,
        sessionId: input.sessionId,
        organizationId: input.organizationId,
        durationSeconds: input.durationSeconds,
        qualityTierUsed: input.qualityTierUsed,
        contextLossCount: input.contextLossCount,
        lastRecoveryMs: input.lastRecoveryMs,
        projectorModeUsed: input.projectorModeUsed,
        hotspotsInspectedCount: input.hotspotsInspectedCount,
        explodedViewUsed: input.explodedViewUsed,
        exitTicketResponsesCount: input.exitTicketResponsesCount,
        exitTicketAvgScorePct: input.exitTicketAvgScorePct,
      });
    }),

  listSessions: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
          sceneId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return listSessionsForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
        sceneId: input?.sceneId,
      });
    }),

  documentSessionAsEvidence: protectedProcedure
    .input(
      z.object({
        sessionId: z.number().int().positive(),
        organizationId: z.number().int().positive().nullable().optional(),
        teacherReflectionAr: z.string().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return documentSessionAsEvidenceForUser({
        userId: ctx.user.id,
        sessionId: input.sessionId,
        organizationId: input.organizationId,
        teacherReflectionAr: input.teacherReflectionAr,
      });
    }),

  auditAssetBudget: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().nullable().optional(),
        sceneId: z.number().int().positive().nullable().optional(),
        fileName: z.string().min(1).max(255),
        rawBytes: z.number().int().min(0),
        optimizedBytes: z.number().int().min(0).nullable().optional(),
        triangleCount: z.number().int().min(0),
        maxTexturePx: z.number().int().min(0),
        compressionCodec: compressionCodecSchema,
        headerMagicHex: z.string().max(32).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return auditAssetBudgetForUser({
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
        sceneId: input.sceneId ?? null,
        fileName: input.fileName,
        rawBytes: input.rawBytes,
        optimizedBytes: input.optimizedBytes ?? null,
        triangleCount: input.triangleCount,
        maxTexturePx: input.maxTexturePx,
        compressionCodec: input.compressionCodec,
        headerMagicHex: input.headerMagicHex,
      });
    }),

  listAssetAudits: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
          sceneId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return listAssetAuditsForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
        sceneId: input?.sceneId,
      });
    }),

  generateSceneGuidePdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().nullable().optional(),
        sceneId: z.number().int().positive().optional(),
        modelCatalogId: z.string().min(1).max(80).optional(),
        schoolNameAr: z.string().max(180).optional(),
        teacherNameAr: z.string().max(120).optional(),
        themeId: z.string().max(64).optional(),
        numeralMode: z.enum(["arabic_indic", "western"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return generateSceneGuidePdfForUser({
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
        sceneId: input.sceneId,
        modelCatalogId: input.modelCatalogId,
        schoolNameAr: input.schoolNameAr,
        teacherNameAr: input.teacherNameAr ?? ctx.user.name ?? undefined,
        themeId: input.themeId,
        numeralMode: input.numeralMode,
      });
    }),
});

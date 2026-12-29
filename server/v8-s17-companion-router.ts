/**
 * SERS v8.3-S17 — Browser Companion Bridge tRPC Router (`trpc.companion.*`)
 *
 * Strict user & active organization membership scoping on all protected procedures.
 * Zero cross-user and zero cross-org IDOR across tokens and sync audit logs.
 */

import { z } from "zod";
import {
  COMPANION_BROWSER_FAMILIES,
  COMPANION_MAX_TOKEN_TTL_DAYS,
  COMPANION_PORTALS,
  COMPANION_PRIVACY_MODES,
  COMPANION_SCOPES,
  COMPANION_SYNC_STATUSES,
} from "../shared/v8-s17-companion-contracts";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import {
  createCompanionPairingTokenForUser,
  getActiveSelectorPack,
  getCompanionOverviewForUser,
  listCompanionSyncLogsForUser,
  listCompanionTokensForUser,
  revokeAllCompanionTokensForUser,
  revokeCompanionTokenForUser,
} from "./v8-s17-companion-db";

const portalSchema = z.enum(COMPANION_PORTALS);
const scopeSchema = z.enum(COMPANION_SCOPES);
const browserFamilySchema = z.enum(COMPANION_BROWSER_FAMILIES);
const privacyModeSchema = z.enum(COMPANION_PRIVACY_MODES);
const syncStatusSchema = z.enum(COMPANION_SYNC_STATUSES);

export const companionRouter = router({
  getOverview: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return getCompanionOverviewForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
      });
    }),

  getSelectorPack: publicProcedure.query(async () => {
    return getActiveSelectorPack();
  }),

  listTokens: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return listCompanionTokensForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
      });
    }),

  createPairingToken: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().nullable().optional(),
        deviceLabelAr: z.string().trim().min(2).max(120),
        browserFamily: browserFamilySchema,
        scopes: z.array(scopeSchema).min(1).max(COMPANION_SCOPES.length),
        privacyMode: privacyModeSchema.default("aggregates_only"),
        ttlDays: z
          .number()
          .int()
          .min(1)
          .max(COMPANION_MAX_TOKEN_TTL_DAYS)
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return createCompanionPairingTokenForUser({
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
        deviceLabelAr: input.deviceLabelAr,
        browserFamily: input.browserFamily,
        scopes: input.scopes,
        privacyMode: input.privacyMode,
        ttlDays: input.ttlDays,
      });
    }),

  revokeToken: protectedProcedure
    .input(
      z.object({
        tokenId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return revokeCompanionTokenForUser({
        userId: ctx.user.id,
        tokenId: input.tokenId,
      });
    }),

  revokeAllTokens: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
        })
        .optional(),
    )
    .mutation(async ({ ctx, input }) => {
      return revokeAllCompanionTokensForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
      });
    }),

  listSyncLogs: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().nullable().optional(),
          portal: portalSchema.optional(),
          status: syncStatusSchema.optional(),
          limit: z.number().int().min(1).max(200).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return listCompanionSyncLogsForUser({
        userId: ctx.user.id,
        organizationId: input?.organizationId ?? null,
        portal: input?.portal,
        status: input?.status,
        limit: input?.limit,
      });
    }),
});

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import {
  clonePortfolioFromGrantForUser,
  createAssetPersonalReuseGrantForUser,
  createPortfolioShareGrantForUser,
  listReusableAssetsForPersonalForUser,
  listShareGrantsForUser,
  resolvePortfolioShareGrant,
  revokeShareGrantForUser,
  ShareGrantAccessError,
  ShareGrantNotFoundError,
  ShareGrantPasswordInvalidError,
  ShareGrantPasswordRequiredError,
  ShareGrantValidationError,
} from "./share-grant-db";

const rateLimiter = createPublicOutputRateLimiter();

function mapError(error: unknown): never {
  if (error instanceof ShareGrantAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (error instanceof ShareGrantNotFoundError) {
    throw new TRPCError({ code: "NOT_FOUND", message: error.message });
  }
  if (error instanceof ShareGrantPasswordRequiredError) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: error.message,
      cause: { reason: "PASSWORD_REQUIRED" },
    });
  }
  if (error instanceof ShareGrantPasswordInvalidError) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: error.message,
      cause: { reason: "PASSWORD_INVALID" },
    });
  }
  if (error instanceof ShareGrantValidationError) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

export const shareGrantRouter = router({
  createAssetPersonalReuse: protectedProcedure
    .input(
      z
        .object({
          assetId: z.number().int().positive(),
          granteeUserId: z.number().int().positive(),
          purpose: z.literal("personal_performance_reuse").optional(),
          piiStripped: z.boolean(),
          sanitizedTitle: z.string().trim().max(255).optional(),
          sanitizedSummary: z.string().trim().max(4000).optional(),
          expiresAt: z.coerce.date().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createAssetPersonalReuseGrantForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  createPortfolioShare: protectedProcedure
    .input(
      z
        .object({
          workItemId: z.number().int().positive(),
          workVersionId: z.number().int().positive().optional(),
          purpose: z.enum(["portfolio_item_read", "portfolio_template_clone"]),
          selectedItemIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
          granteeUserId: z.number().int().positive().optional(),
          password: z.string().min(6).max(128).optional(),
          expiresAt: z.coerce.date().optional(),
          sanitizedTitle: z.string().trim().max(255).optional(),
          sanitizedSummary: z.string().trim().max(4000).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createPortfolioShareGrantForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),

  listReusableForPersonal: protectedProcedure.query(async ({ ctx }) => {
    try {
      return await listReusableAssetsForPersonalForUser(ctx.user.id);
    } catch (error) {
      mapError(error);
    }
  }),

  listMine: protectedProcedure
    .input(z.object({ organizationId: z.number().int().positive().optional() }).strict().optional())
    .query(async ({ ctx, input }) => {
      try {
        return await listShareGrantsForUser(ctx.user.id, input?.organizationId);
      } catch (error) {
        mapError(error);
      }
    }),

  revoke: protectedProcedure
    .input(z.object({ grantId: z.number().int().positive() }).strict())
    .mutation(async ({ ctx, input }) => {
      try {
        const res = await revokeShareGrantForUser(ctx.user.id, input.grantId);
        if (!res) throw new ShareGrantNotFoundError();
        return res;
      } catch (error) {
        mapError(error);
      }
    }),

  resolve: publicProcedure
    .input(
      z
        .object({
          token: z.string().trim().min(16).max(255),
          password: z.string().min(1).max(128).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      if (!rateLimiter.allow(ctx.req.ip, input.token)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز عدد المحاولات المسموح. حاول لاحقًا.",
        });
      }
      try {
        return await resolvePortfolioShareGrant(
          input.token,
          input.password,
          ctx.user?.id ?? null,
        );
      } catch (error) {
        mapError(error);
      }
    }),

  clonePortfolioTemplate: protectedProcedure
    .input(
      z
        .object({
          grantId: z.number().int().positive().optional(),
          token: z.string().trim().min(16).max(255).optional(),
          password: z.string().min(1).max(128).optional(),
          title: z.string().trim().min(2).max(255).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await clonePortfolioFromGrantForUser(ctx.user.id, input);
      } catch (error) {
        mapError(error);
      }
    }),
});

export type ShareGrantRouter = typeof shareGrantRouter;

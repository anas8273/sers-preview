import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import {
  checkExpiryPolicyForUser,
  CommerceAccessError,
  CommerceConflictError,
  CommerceNotFoundError,
  createFromLicensedTemplateForUser,
  createProductForUser,
  handleSandboxWebhookForUser,
  isCommerceSandboxEnabled,
  listActiveProducts,
  listUserEntitlements,
  verifyPaymentRedirectForUser,
} from "./commerce-sandbox";

function mapCommerceError(error: unknown): never {
  if (error instanceof CommerceAccessError) {
    throw new TRPCError({ code: error.code, message: error.message });
  }
  if (error instanceof CommerceConflictError) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (error instanceof CommerceNotFoundError) {
    throw new TRPCError({ code: "NOT_FOUND", message: error.message });
  }
  throw error;
}

export const commerceRouter = router({
  status: protectedProcedure.query(() => ({
    sandboxEnabled: isCommerceSandboxEnabled(),
    livePaymentsAllowed: false as const,
    mode: isCommerceSandboxEnabled() ? ("sandbox" as const) : ("display_only" as const),
  })),

  listProducts: protectedProcedure.query(({ ctx }) => listActiveProducts(ctx.user)),

  myEntitlements: protectedProcedure.query(({ ctx }) => listUserEntitlements(ctx.user.id)),

  createProduct: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          title: z.string().trim().min(2).max(255).optional(),
          name: z.string().trim().min(2).max(255).optional(),
          kind: z.string().trim().max(64).optional(),
          productType: z.enum(["template", "package"]).optional(),
          priceSar: z.number().min(0).max(100000).optional(),
          priceMinor: z.number().int().min(0).max(10000000).optional(),
          description: z.string().trim().max(1000).optional(),
        })
        .strict()
        .refine(v => Boolean(v.title || v.name), "حدد عنوان المنتج"),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createProductForUser(ctx.user, input);
      } catch (error) {
        mapCommerceError(error);
      }
    }),

  handleSandboxWebhook: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          productId: z.number().int().positive(),
          idempotencyKey: z.string().trim().min(2).max(128),
          signature: z.string().trim().max(256).optional(),
          rawPayload: z.string().max(16384).optional(),
          timestampSeconds: z.number().int().positive().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await handleSandboxWebhookForUser(ctx.user.id, input);
      } catch (error) {
        mapCommerceError(error);
      }
    }),

  verifyPaymentRedirect: protectedProcedure
    .input(
      z
        .object({
          sessionId: z.string().trim().min(1).max(128),
          idempotencyKey: z.string().trim().min(1).max(128).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await verifyPaymentRedirectForUser(ctx.user.id, input);
      } catch (error) {
        mapCommerceError(error);
      }
    }),

  createFromLicensedTemplate: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          productId: z.number().int().positive().optional(),
          templateId: z.number().int().positive().optional(),
          templateProductId: z.number().int().positive().optional(),
          title: z.string().trim().min(2).max(255).optional(),
          simulateExpiredEntitlement: z.boolean().optional(),
        })
        .strict()
        .refine(
          v => v.productId !== undefined || v.templateId !== undefined || v.templateProductId !== undefined,
          "حدد معرّف القالب أو المنتج",
        ),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await createFromLicensedTemplateForUser(ctx.user.id, input);
      } catch (error) {
        mapCommerceError(error);
      }
    }),

  checkExpiryPolicy: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          simulateExpiredO003: z.boolean().optional(),
        })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      try {
        return await checkExpiryPolicyForUser(ctx.user.id, input);
      } catch (error) {
        mapCommerceError(error);
      }
    }),

  sandboxPurchase: protectedProcedure
    .input(z.object({
      productId: z.number().int().positive(),
      idempotencyKey: z.string().trim().min(8).max(128),
    }).strict())
    .mutation(async ({ ctx, input }) => {
      void ctx;
      void input;
      if (!isCommerceSandboxEnabled()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "المتجر في وضع العرض فقط؛ الشراء التجريبي معطل في هذه البيئة.",
        });
      }
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "الشراء المباشر غير مسموح (O001)؛ يتم منح الترخيص عبر بوابة الدفع التجريبية الموثقة (handleSandboxWebhook) فقط.",
      });
    }),
});

export type CommerceRouter = typeof commerceRouter;

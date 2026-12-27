import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  cancelContextualRemindersForTarget,
  listNotificationsForUser,
  loadNotificationPreferencesForUser,
  markNotificationReadForUser,
  NotificationAccessError,
  NotificationValidationError,
  saveNotificationPreferencesForUser,
  snoozeNotificationForUser,
  unsnoozeNotificationForUser,
} from "./notification-db";
import { protectedProcedure, router } from "./_core/trpc";

function mapNotificationError(error: unknown): never {
  if (error instanceof NotificationAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (error instanceof NotificationValidationError) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

export const notificationRouter = router({
  list: protectedProcedure
    .input(z.object({ includeSnoozed: z.boolean().optional() }).optional())
    .query(({ ctx, input }) =>
      listNotificationsForUser(ctx.user.id, {
        includeSnoozed: input?.includeSnoozed ?? true,
      }),
    ),

  markRead: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(({ ctx, input }) => markNotificationReadForUser(ctx.user.id, input.id)),

  snooze: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        minutes: z.number().int().min(5).max(7 * 24 * 60).optional(),
        until: z.coerce.date().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await snoozeNotificationForUser(ctx.user.id, input);
      } catch (error) {
        mapNotificationError(error);
      }
    }),

  unsnooze: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(({ ctx, input }) => unsnoozeNotificationForUser(ctx.user.id, input.id)),

  getPreferences: protectedProcedure.query(({ ctx }) =>
    loadNotificationPreferencesForUser(ctx.user.id),
  ),

  updatePreferences: protectedProcedure
    .input(
      z.object({
        remindersEnabled: z.boolean().optional(),
        quietHoursEnabled: z.boolean().optional(),
        quietHoursStart: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
        quietHoursEnd: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
        mutedTypes: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await saveNotificationPreferencesForUser(ctx.user.id, input);
      } catch (error) {
        mapNotificationError(error);
      }
    }),

  cancelForTarget: protectedProcedure
    .input(
      z.object({
        targetType: z.string().trim().min(1).max(64),
        targetId: z.string().trim().min(1).max(128),
        reason: z.enum(["completed", "revoked", "reassigned", "cancelled"]).default("completed"),
      }),
    )
    .mutation(({ ctx, input }) =>
      cancelContextualRemindersForTarget({
        ...input,
        userId: ctx.user.id,
      }),
    ),
});

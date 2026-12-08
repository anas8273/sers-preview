import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ReportDocumentValidationError } from "../shared/report-projection";
import { protectedProcedure, router } from "./_core/trpc";
import { AccountAccessError, AccountValidationError } from "./account-db";
import { AssignmentAccessError, AssignmentConflictError, AssignmentValidationError } from "./assignment-db";
import { ResourceLimitError } from "./bounded-work";
import { MAX_PDF_IMPORT_BASE64_CHARS } from "./pdf-import-reader";
import {
  applyManualOrConfirmedDraft,
  fillSchoolFormFromDocx,
  inspireTemplateFromReference,
  mapReportAssistantError,
  prepareAssistantDraft,
  transferDataWithConfirmation,
} from "./report-assistant-service";

const fieldValueSchema = z.union([z.string().max(20_000), z.number().finite(), z.array(z.string().max(2000)).max(100)]);

function rethrowAssistantError(error: unknown): never {
  if (error instanceof ResourceLimitError) {
    throw new TRPCError({
      code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : error.statusCode === 504 ? "TIMEOUT" : "SERVICE_UNAVAILABLE",
      message: error.message,
    });
  }
  const mapped = mapReportAssistantError(error);
  if (mapped) {
    throw new TRPCError({ code: mapped.code, message: mapped.message });
  }
  if (error instanceof AssignmentAccessError || error instanceof AccountAccessError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (error instanceof AssignmentConflictError) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (
    error instanceof AssignmentValidationError ||
    error instanceof AccountValidationError ||
    error instanceof ReportDocumentValidationError
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  if (error instanceof Error && /لا يجوز إدراج ادعاء/.test(error.message)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

export const reportAssistantRouter = router({
  prepareDraft: protectedProcedure
    .input(z.object({
      intent: z.enum(["write_from_inputs", "fill_school_form", "transfer_data", "inspire_template"]).optional(),
      promptText: z.string().max(20_000).default(""),
      templateId: z.string().trim().max(64).optional(),
      executionDate: z.string().trim().max(32).optional(),
      audience: z.string().trim().max(1000).optional(),
      impactNote: z.string().trim().max(4000).optional(),
      pdfBase64: z.string().max(MAX_PDF_IMPORT_BASE64_CHARS).optional(),
      pdfTextSnippet: z.string().max(40_000).optional(),
      referenceReportText: z.string().max(40_000).optional(),
      manualFallback: z.boolean().optional(),
      simulateError: z.enum(["429", "503"]).optional(),
      idempotencyKey: z.string().trim().min(4).max(128).optional(),
      reportIdentity: z.record(z.string(), z.unknown()).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await prepareAssistantDraft(ctx.user.id, input);
      } catch (error) {
        rethrowAssistantError(error);
      }
    }),

  fillSchoolForm: protectedProcedure
    .input(z.object({
      docxBase64: z.string().min(4).max(MAX_PDF_IMPORT_BASE64_CHARS),
      fields: z.record(z.string(), z.string().max(20_000)).default({}),
      manualFallback: z.boolean().optional(),
    }))
    .mutation(async ({ input }) => {
      try {
        return await fillSchoolFormFromDocx(input);
      } catch (error) {
        rethrowAssistantError(error);
      }
    }),

  transferData: protectedProcedure
    .input(z.object({
      pdfBase64: z.string().max(MAX_PDF_IMPORT_BASE64_CHARS).optional(),
      snippet: z.string().max(40_000).optional(),
      workItemId: z.number().int().positive().optional(),
      confirmedItemIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
      overrides: z.record(z.string(), z.string().max(4000)).optional(),
      confirmApply: z.boolean().optional(),
      expectedRevision: z.number().int().nonnegative().optional(),
      idempotencyKey: z.string().trim().min(4).max(128).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await transferDataWithConfirmation(ctx.user.id, input);
      } catch (error) {
        rethrowAssistantError(error);
      }
    }),

  inspireTemplate: protectedProcedure
    .input(z.object({
      referenceText: z.string().min(1).max(40_000),
      targetTopic: z.string().max(500).optional(),
      manualFallback: z.boolean().optional(),
      simulateError: z.enum(["429", "503"]).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await inspireTemplateFromReference(ctx.user.id, input);
      } catch (error) {
        rethrowAssistantError(error);
      }
    }),

  manualDraft: protectedProcedure
    .input(z.object({
      promptText: z.string().max(20_000).default(""),
      templateId: z.string().trim().max(64).optional(),
      executionDate: z.string().trim().max(32).optional(),
      audience: z.string().trim().max(1000).optional(),
      impactNote: z.string().trim().max(4000).optional(),
      fieldsOverride: z.record(z.string(), fieldValueSchema).optional(),
      evidenceAssetIds: z.array(z.number().int().positive()).max(50).optional(),
      reportIdentity: z.record(z.string(), z.unknown()).optional(),
      workItemId: z.number().int().positive().optional(),
      expectedRevision: z.number().int().nonnegative().optional(),
      createWork: z.object({
        title: z.string().trim().min(2).max(255),
        ownerType: z.enum(["personal", "organization"]).default("personal"),
        organizationId: z.number().int().positive().optional(),
        assignmentId: z.number().int().positive().optional(),
      }).optional(),
      confirmApply: z.boolean().optional(),
      idempotencyKey: z.string().trim().min(4).max(128).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await applyManualOrConfirmedDraft(ctx.user.id, input);
      } catch (error) {
        rethrowAssistantError(error);
      }
    }),
});

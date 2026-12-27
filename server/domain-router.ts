import JSZip from "jszip";
import { validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { ResourceLimitError } from "./bounded-work";
import { hashProtectedOutputPassword } from "./output-password";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import {
  archiveWorkItemForUser,
  AssetDeleteConflictError,
  AssetVerificationError,
  copyWorkToPersonalForUser,
  createAssetForUser,
  createWorkItemForUser,
  createWorkVersionForUser,
  deleteAssetForUser,
  DomainValidationError,
  DuplicateAssetError,
  getAssetUsageForUser,
  getWorkItemForUser,
  linkAssetToWorkForUser,
  listAssetsForUser,
  listOrganizationsForUser,
  listWorkItemsForUser,
  softDeleteWorkItemForUser,
  unlinkAssetFromWorkForUser,
  updateWorkItemForUser,
  verifyWorkAssetLinkForUser,
  WorkArchiveAccessError,
  WorkArchiveConflictError,
  WorkCopyValidationError,
  WorkVersionConflictError,
} from "./domain-db";
import { AccountAccessError, AccountValidationError } from "./account-db";
import {
  AssignmentAccessError,
  AssignmentConflictError,
  AssignmentValidationError,
} from "./assignment-db";
import { reportDraftRouter } from "./report-draft-router";
import { portfolioDraftRouter } from "./portfolio-draft-router";
import { standardsRouter } from "./standards-router";
import { commerceRouter } from "./commerce-router";
import { selfEvaluationRouter } from "./self-evaluation-router";
import { reportAssistantRouter } from "./report-assistant-router";
import { smartEvidenceRouter } from "./smart-evidence-router";
import { schoolModulesRouter } from "./school-modules-router";
import {
  getPerformanceEvidenceForUser,
  savePerformanceEvidenceForUser,
} from "./performance-evidence-db";
import {
  getSchoolHubStateForUser,
  saveSchoolHubStateForUser,
  SchoolHubAccessError,
  SchoolHubConflictError,
  SchoolHubScopeRequiredError,
  schoolHubStateSchema,
  SchoolHubUnavailableError,
} from "./school-hub-db";
import { loadGradeAnalysisRowsForExport } from "./m7a-diagnostics-db";
import {
  exportTrainingKitPptxForDomainRouter,
  loadInventoryLedgerRowsForExport,
} from "./m7b-support-db";
import {
  SchoolModuleAccessError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
} from "./school-modules-db";
import {
  getPrincipalControlEntries,
  getRoleDiscoveryItems,
  getRoleDiscoveryTeams,
} from "./role-discovery-service";
import { getScopeGuardsStatus } from "../shared/scope-boundaries";
import {
  extractDigitalPdfProvenance,
  MAX_PDF_IMPORT_BASE64_CHARS,
  PdfImportValidationError,
} from "./pdf-import-reader";
import { exportStructuredXlsx, XlsxExportValidationError } from "./xlsx-exporter";
import { exportStructuredPptx, PptxExportValidationError } from "./pptx-exporter";
import {
  addReviewCommentForUser,
  createOutputForUser,
  createReviewForUser,
  decideReviewForUser,
  getPublicationReceiptForUser,
  getReviewForUser,
  listOutputsForWorkForUser,
  listReviewsForUser,
  OutputValidationError,
  reassignReviewForUser,
  ReviewConflictError,
  revokeOutputForUser,
} from "./review-output-db";
import {
  generatePrivatePdfForWorkVersion,
  generatePrivatePptxForWorkVersion,
  generatePrivateXlsxForWorkVersion,
  getPrivatePdfDownloadForUser,
  getPrivatePptxDownloadForUser,
  getPrivateXlsxDownloadForUser,
  OutputArtifactUnavailableError,
  PrivateDocxStorageUnavailableError,
} from "./work-version-output-service";

const notFound = (message: string) => new TRPCError({ code: "NOT_FOUND", message });
const forbidden = (message: string) => new TRPCError({ code: "FORBIDDEN", message });
const badRequest = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const conflict = (message: string) => new TRPCError({ code: "CONFLICT", message });

export const domainRouter = router({
  work: router({
    list: protectedProcedure.input(z.object({ academicYearId: z.number().int().positive().optional(), academicTermId: z.number().int().positive().optional(), unassigned: z.boolean().optional(), assignmentId: z.number().int().positive().optional() }).optional()).query(({ ctx, input }) => listWorkItemsForUser(ctx.user.id, input)),

    get: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const work = await getWorkItemForUser(ctx.user.id, input.id);
        if (!work) throw notFound("العمل غير موجود أو لا تملك صلاحية الوصول إليه");
        return work;
      }),

    create: protectedProcedure
      .input(z.object({
        title: z.string().trim().min(2).max(255),
        type: z.enum(["report", "portfolio"]),
        ownerType: z.enum(["personal", "organization"]).default("personal"),
        organizationId: z.number().int().positive().optional(),
        academicYearId: z.number().int().positive().optional(),
        academicTermId: z.number().int().positive().optional(),
        assignmentId: z.number().int().positive().optional(),
      }).superRefine((value, ctx) => {
        if (value.ownerType === "organization" && !value.organizationId) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["organizationId"], message: "اختر المدرسة المالكة للعمل" });
        }
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await createWorkItemForUser(ctx.user.id, input);
        } catch (error) {
          if (error instanceof AccountAccessError) throw forbidden("السنة أو الفصل لا يتبعان مساحة ملكية العمل");
          if (error instanceof AssignmentAccessError) throw forbidden(error.message);
          if (error instanceof AssignmentConflictError) throw conflict(error.message);
          if (error instanceof AssignmentValidationError || error instanceof AccountValidationError) throw badRequest(error.message);
          if (error instanceof Error && error.message.includes("access denied")) throw forbidden("لا تملك صلاحية إنشاء عمل لهذه المدرسة");
          throw error;
        }
      }),

    update: protectedProcedure
      .input(z.object({
        id: z.number().int().positive(),
        title: z.string().trim().min(2).max(255).optional(),
        academicYearId: z.number().int().positive().nullable().optional(),
        academicTermId: z.number().int().positive().nullable().optional(),
      }).refine(
        value => value.title !== undefined || value.academicYearId !== undefined || value.academicTermId !== undefined,
        "أدخل عنوانًا أو عامًا دراسيًا للتحديث",
      ))
      .mutation(async ({ ctx, input }) => {
        try {
          const updated = await updateWorkItemForUser(ctx.user.id, input.id, {
            title: input.title,
            academicYearId: input.academicYearId,
            academicTermId: input.academicTermId,
          });
          if (!updated) throw forbidden("لا تملك صلاحية تعديل هذا العمل");
          return updated;
        } catch (error) {
          if (error instanceof AccountAccessError) throw forbidden("السنة أو الفصل لا يتبعان مساحة ملكية العمل");
          if (error instanceof AssignmentAccessError) throw forbidden(error.message);
          if (error instanceof AssignmentValidationError || error instanceof AccountValidationError) throw badRequest(error.message);
          if (error instanceof WorkVersionConflictError) throw conflict("لا يمكن تعديل عمل مؤرشف");
          throw error;
        }
      }),

    createVersion: protectedProcedure
      .input(z.object({
        id: z.number().int().positive(),
        reason: z.string().trim().max(255).optional(),
        snapshot: z.record(z.string(), z.unknown()),
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          const work = await getWorkItemForUser(ctx.user.id, input.id);
          if (!work) throw forbidden("لا تملك صلاحية إنشاء نسخة لهذا العمل");
          if (work.type === "portfolio") {
            throw badRequest("لا يمكن إنشاء نسخة ملف إنجاز من بيانات وصفية فقط؛ استخدم المنشئ المحلي حتى يتوفر استيراد محتوى اختياري بعقد typed");
          }
          const version = await createWorkVersionForUser(ctx.user.id, input.id, input.snapshot, input.reason);
          if (!version) throw forbidden("لا تملك صلاحية إنشاء نسخة لهذا العمل");
          return version;
        } catch (error) {
          if (error instanceof AssignmentAccessError) throw forbidden(error.message);
          if (error instanceof AssignmentValidationError) throw badRequest(error.message);
          if (error instanceof WorkVersionConflictError) throw conflict("تغيرت نسخة العمل أثناء الحفظ؛ أعد المحاولة بعد تحديث الصفحة");
          throw error;
        }
      }),

    remove: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const removed = await softDeleteWorkItemForUser(ctx.user.id, input.id);
          if (!removed) throw forbidden("لا تملك صلاحية حذف هذا العمل");
          return { success: true } as const;
        } catch (error) {
          if (error instanceof AssignmentAccessError) throw forbidden(error.message);
          throw error;
        }
      }),

    archive: protectedProcedure
      .input(z.object({
        id: z.number().int().positive(),
        reason: z.string().trim().max(500).optional(),
      }).strict())
      .mutation(async ({ ctx, input }) => {
        try {
          const archived = await archiveWorkItemForUser(ctx.user.id, input.id, {
            reason: input.reason,
          });
          if (!archived) throw notFound("العمل غير موجود");
          return archived;
        } catch (error) {
          if (error instanceof WorkArchiveAccessError) throw forbidden(error.message);
          if (error instanceof WorkArchiveConflictError) throw conflict(error.message);
          throw error;
        }
      }),

    verifyAssetLink: protectedProcedure
      .input(z.object({
        workItemId: z.number().int().positive(),
        assetId: z.number().int().positive(),
        decision: z.enum(["pending_review", "verified", "rejected_relevance"]),
        note: z.string().trim().max(1000).optional(),
      }).strict())
      .mutation(async ({ ctx, input }) => {
        try {
          return await verifyWorkAssetLinkForUser(ctx.user.id, input);
        } catch (error) {
          if (error instanceof AssetVerificationError) {
            if (error.code === "NOT_FOUND") throw notFound(error.message);
            if (error.code === "BAD_REQUEST") throw badRequest(error.message);
            throw forbidden(error.message);
          }
          throw error;
        }
      }),

    copyToPersonal: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        let copied: Awaited<ReturnType<typeof copyWorkToPersonalForUser>>;
        try {
          copied = await copyWorkToPersonalForUser(ctx.user.id, input.id);
        } catch (error) {
          if (error instanceof WorkCopyValidationError) throw badRequest(error.message);
          throw error;
        }
        if (!copied) throw forbidden("لا تملك صلاحية نسخ هذا العمل إلى مساحتك الشخصية");
        return copied;
      }),
  }),

  reportDraft: reportDraftRouter,
  portfolioDraft: portfolioDraftRouter,
  standards: standardsRouter,
  commerce: commerceRouter,
  selfEvaluation: selfEvaluationRouter,
  reportAssistant: reportAssistantRouter,
  smartEvidence: smartEvidenceRouter,
  schoolModules: schoolModulesRouter,
  performanceEvidence: router({
    get: protectedProcedure
      .input(
        z
          .object({
            organizationId: z.number().int().positive().nullable().optional(),
            academicYearId: z.number().int().positive().nullable().optional(),
            academicTermId: z.number().int().positive().nullable().optional(),
            assignmentId: z.number().int().positive().nullable().optional(),
            rolePackId: z.string().trim().min(1).max(64).nullable().optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        try {
          return await getPerformanceEvidenceForUser(ctx.user.id, input);
        } catch (error) {
          if (error instanceof SchoolModuleAccessError) throw forbidden(error.message);
          throw error;
        }
      }),
    save: protectedProcedure
      .input(
        z.object({
          organizationId: z.number().int().positive().nullable().optional(),
          academicYearId: z.number().int().positive().nullable().optional(),
          academicTermId: z.number().int().positive().nullable().optional(),
          assignmentId: z.number().int().positive().nullable().optional(),
          rolePackId: z.string().trim().min(1).max(64).nullable().optional(),
          modelVersion: z.string().trim().min(1).max(64).nullable().optional(),
          allowHistoricalMigration: z.boolean().optional(),
          ratings: z.record(
            z.string().min(1).max(64),
            z.object({ score: z.number() }),
          ),
          assetLinks: z
            .array(
              z.object({
                standardKey: z.string().trim().min(1).max(64),
                assetId: z.number().int().positive(),
                caption: z.string().trim().max(1000).optional(),
                role: z
                  .enum(["execution_proof", "supporting_material", "impact_measurement"])
                  .optional(),
              }),
            )
            .max(100)
            .optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await savePerformanceEvidenceForUser(ctx.user.id, input);
        } catch (error) {
          if (error instanceof SchoolModuleAccessError) throw forbidden(error.message);
          if (error instanceof SchoolModuleValidationError) throw badRequest(error.message);
          throw error;
        }
      }),
  }),
  roleDiscovery: router({
    list: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const res = await getRoleDiscoveryItems(ctx.user.id, input?.organizationId);
        return { groups: res.groups };
      }),
    listItems: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const res = await getRoleDiscoveryItems(ctx.user.id, input?.organizationId);
        return { items: res.items };
      }),
    principalHub: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive().optional() }).optional())
      .query(({ ctx, input }) => getPrincipalControlEntries(ctx.user.id, input?.organizationId)),
    teams: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive().optional() }).optional())
      .query(({ ctx, input }) => getRoleDiscoveryTeams(ctx.user.id, input?.organizationId)),
  }),
  scopeGuards: router({
    status: protectedProcedure.query(() => getScopeGuardsStatus()),
  }),

  pdfImport: router({
    extractProvenance: protectedProcedure
      .input(z.object({
        pdfBase64: z.string().max(MAX_PDF_IMPORT_BASE64_CHARS).optional(),
        fileSizeBytes: z.number().nonnegative().optional(),
        snippet: z.string().max(40_000).optional(),
        fileName: z.string().max(255).optional(),
      }).refine(v => Boolean(v.pdfBase64 || v.snippet), "أرفق ملف PDF أو نصًا لاستخراج المصادر"))
      .mutation(async ({ input }) => {
        try {
          const buffer = input.pdfBase64 ? Buffer.from(input.pdfBase64, "base64") : undefined;
          return await extractDigitalPdfProvenance({
            buffer,
            fileSizeBytes: input.fileSizeBytes ?? buffer?.byteLength,
            snippet: input.snippet,
            fileName: input.fileName,
          });
        } catch (error) {
          if (error instanceof ResourceLimitError) {
            throw new TRPCError({
              code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : error.statusCode === 504 ? "TIMEOUT" : "SERVICE_UNAVAILABLE",
              message: error.message,
            });
          }
          if (error instanceof PdfImportValidationError) {
            throw new TRPCError({
              code: error.statusCode === 422 ? "UNPROCESSABLE_CONTENT" : "BAD_REQUEST",
              message: error.message,
            });
          }
          throw error;
        }
      }),
  }),

  export: router({
    xlsx: protectedProcedure
      .input(z.object({
        title: z.string().trim().min(1).max(255).optional(),
        source: z.enum(["grade-analysis", "grade_analysis", "diag-pair", "inventory-ledger", "report-metrics", "generic"]).optional(),
        organizationId: z.number().int().positive().optional(),
        examId: z.number().int().positive().optional(),
        kind: z.enum(["grade-analysis", "grade_analysis", "diag-pair", "inventory-ledger", "report-metrics", "generic"]).optional(),
        filename: z.string().trim().max(120).optional(),
        columns: z.array(z.object({
          header: z.string().max(255),
          key: z.string().min(1).max(128),
          width: z.number().positive().max(120).optional(),
        })).max(50).optional(),
        rows: z.array(z.record(z.string(), z.unknown())).max(5500).optional(),
        sheets: z.array(z.object({
          name: z.string().min(1).max(64),
          columns: z.array(z.object({
            header: z.string().max(255),
            key: z.string().min(1).max(128),
            width: z.number().positive().max(120).optional(),
          })).max(50),
          rows: z.array(z.record(z.string(), z.unknown())).max(5500),
        })).max(10).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          let resolvedRows = input.rows;
          let resolvedColumns = input.columns;
          let resolvedTitle = input.title;
          const effectiveKind = input.kind ?? input.source;

          if ((!resolvedRows || resolvedRows.length === 0) && (!input.sheets || input.sheets.length === 0)) {
            if (effectiveKind === "inventory-ledger") {
              if (!input.organizationId) {
                throw new SchoolModuleValidationError("حدد المدرسة لتصدير سجل العهد والمخزون");
              }
              const loaded = await loadInventoryLedgerRowsForExport(
                ctx.user.id,
                input.organizationId,
                "ALL",
              );
              resolvedRows = loaded.rows;
              if (!resolvedColumns || resolvedColumns.length === 0) {
                resolvedColumns = loaded.columns;
              }
              if (!resolvedTitle) resolvedTitle = loaded.title;
            } else if (input.examId) {
              const loaded = await loadGradeAnalysisRowsForExport(ctx.user.id, {
                organizationId: input.organizationId,
                examId: input.examId,
              });
              resolvedRows = loaded.rows;
              if (!resolvedTitle) resolvedTitle = loaded.title;
            } else if (input.organizationId) {
              await loadGradeAnalysisRowsForExport(ctx.user.id, {
                organizationId: input.organizationId,
              });
            }
          }

          const result = await exportStructuredXlsx({
            ...input,
            title: resolvedTitle || "تحليل الدرجات",
            kind: effectiveKind,
            columns: resolvedColumns,
            rows: resolvedRows,
          });
          return {
            base64: result.base64,
            sha256: result.sha256,
            filename: result.filename,
            mimeType: result.mimeType,
            sheetNames: result.sheetNames,
            rowCount: result.rowCount,
          };
        } catch (error) {
          if (error instanceof SchoolModuleAccessError) throw forbidden(error.message);
          if (error instanceof SchoolModuleNotFoundError) throw notFound(error.message);
          if (error instanceof SchoolModuleValidationError) throw badRequest(error.message);
          if (error instanceof ResourceLimitError) {
            throw new TRPCError({
              code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : error.statusCode === 504 ? "TIMEOUT" : "SERVICE_UNAVAILABLE",
              message: error.message,
            });
          }
          if (error instanceof XlsxExportValidationError) {
            throw badRequest(error.message);
          }
          throw error;
        }
      }),

    pptx: protectedProcedure
      .input(z.object({
        title: z.string().trim().min(1).max(255).optional(),
        subtitle: z.string().max(500).optional(),
        schoolName: z.string().max(200).optional(),
        presenter: z.string().max(200).optional(),
        source: z.enum(["training-kit", "report", "workshop"]).optional(),
        kitId: z.number().int().positive().optional(),
        organizationId: z.number().int().positive().optional(),
        variant: z.enum(["TRN-TRAINER", "TRN-LEARNER", "TRN-DECK"]).optional(),
        kind: z.enum(["report", "TRN-DECK", "workshop"]).optional(),
        filename: z.string().trim().max(120).optional(),
        trainerAnswerKey: z.unknown().optional(),
        answerKey: z.unknown().optional(),
        answerKeys: z.unknown().optional(),
        slides: z.array(z.object({
          title: z.string().max(255),
          bullets: z.array(z.string().max(1200)).max(20).optional(),
          notes: z.string().max(2000).optional(),
          imageDataUrl: z.string().max(8_000_000).optional(),
          isAnswerKey: z.boolean().optional(),
          trainerOnly: z.boolean().optional(),
        })).max(70).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          const result =
            input.source === "training-kit" || input.kitId
              ? await (() => {
                  if (!input.kitId) {
                    throw new SchoolModuleValidationError("حدد معرف الحقيبة التدريبية (kitId)");
                  }
                  return exportTrainingKitPptxForDomainRouter(ctx.user.id, {
                    kitId: input.kitId,
                    organizationId: input.organizationId,
                    title: input.title,
                    subtitle: input.subtitle,
                    schoolName: input.schoolName,
                    presenter: input.presenter,
                    filename: input.filename,
                  });
                })()
              : await exportStructuredPptx({
                  ...input,
                  title: input.title || "عرض تقديمي",
                });
          return {
            base64: result.base64,
            sha256: result.sha256,
            filename: result.filename,
            mimeType: result.mimeType,
            slideCount: result.slideCount,
          };
        } catch (error) {
          if (error instanceof SchoolModuleAccessError) throw forbidden(error.message);
          if (error instanceof SchoolModuleNotFoundError) throw notFound(error.message);
          if (error instanceof SchoolModuleValidationError) throw badRequest(error.message);
          if (error instanceof ResourceLimitError) {
            throw new TRPCError({
              code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : error.statusCode === 504 ? "TIMEOUT" : "SERVICE_UNAVAILABLE",
              message: error.message,
            });
          }
          if (error instanceof PptxExportValidationError) {
            throw badRequest(error.message);
          }
          throw error;
        }
      }),
  }),

  asset: router({
    list: protectedProcedure.query(({ ctx }) => listAssetsForUser(ctx.user.id)),

    createReference: protectedProcedure
      .input(z.object({
        title: z.string().trim().min(2).max(255),
        kind: z.enum(["link", "text"]),
        externalUrl: z.string().url().max(2000).refine(value => /^https?:\/\//i.test(value), "استخدم رابط HTTP أو HTTPS").optional(),
        text: z.string().trim().max(10000).optional(),
        ownerType: z.enum(["personal", "organization"]).default("personal"),
        organizationId: z.number().int().positive().optional(),
        duplicatePolicy: z.enum(["prompt", "reuse", "create_separate", "allow"]).optional(),
        separateReason: z.string().trim().max(500).optional(),
        idempotencyKey: z.string().trim().min(4).max(160).optional(),
        materialRole: z.enum(["execution_proof", "supporting_material", "impact_measurement"]).optional(),
        countsAsExecutionProof: z.boolean().optional(),
        executionDate: z.string().trim().max(32).optional(),
        artifactOrigin: z.enum(["owned_upload", "platform_work", "redacted_derivative", "external_link", "self_note"]).optional(),
      }).superRefine((value, ctx) => {
        if (value.kind === "link" && !value.externalUrl) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["externalUrl"], message: "أدخل رابط الشاهد" });
        if (value.kind === "text" && !value.text) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["text"], message: "أدخل نص الشاهد" });
        if (value.ownerType === "organization" && !value.organizationId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["organizationId"], message: "اختر المدرسة المالكة للشاهد" });
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          const metadata: Record<string, unknown> = {};
          if (input.kind === "text" && input.text !== undefined) metadata.text = input.text;
          if (input.materialRole) metadata.materialRole = input.materialRole;
          if (input.countsAsExecutionProof !== undefined) {
            metadata.countsAsExecutionProof = input.countsAsExecutionProof;
          }
          if (input.executionDate) metadata.executionDate = input.executionDate;
          if (input.artifactOrigin) metadata.artifactOrigin = input.artifactOrigin;

          return await createAssetForUser(ctx.user.id, {
            title: input.title,
            kind: input.kind,
            ownerType: input.ownerType,
            organizationId: input.organizationId,
            externalUrl: input.externalUrl,
            duplicatePolicy: input.duplicatePolicy,
            separateReason: input.separateReason,
            idempotencyKey: input.idempotencyKey,
            metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
          });
        } catch (error) {
          if (error instanceof DomainValidationError) throw badRequest(error.message);
          if (error instanceof DuplicateAssetError) {
            throw new TRPCError({
              code: "CONFLICT",
              message: error.message,
              cause: {
                code: "DUPLICATE_ASSET",
                existingAssetId: error.existingAssetId,
                existingAssetTitle: error.existingTitle,
                matchReason: error.matchReason,
              },
            });
          }
          if (error instanceof Error && error.message.includes("access denied")) throw forbidden("لا تملك صلاحية إضافة شاهد لهذه المدرسة");
          throw error;
        }
      }),

    linkToWork: protectedProcedure
      .input(z.object({
        workItemId: z.number().int().positive(),
        assetId: z.number().int().positive(),
        role: z.enum(["execution_proof", "supporting_material", "evidence"]).default("supporting_material"),
        caption: z.string().trim().max(1000).optional(),
        observedAt: z.coerce.date().nullable().optional(),
      }).superRefine((value, ctx) => {
        if (value.role === "execution_proof" && (!value.caption || value.caption.trim().length === 0)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["caption"],
            message: "أدخل وصفًا أو مسوغًا يوضح صلة شاهد التنفيذ بالعمل",
          });
        }
        if (value.observedAt && value.observedAt.getTime() > Date.now()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["observedAt"],
            message: "لا يجوز أن يكون تاريخ الملاحظة أو التنفيذ في المستقبل",
          });
        }
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          const linked = await linkAssetToWorkForUser(ctx.user.id, input);
          if (!linked) throw forbidden("لا تملك صلاحية الربط، أو أن الشاهد والعمل لا ينتميان إلى مساحة الملكية نفسها");
          return linked;
        } catch (error) {
          if (error instanceof DomainValidationError) throw badRequest(error.message);
          if (error instanceof AssignmentAccessError) throw forbidden(error.message);
          if (error instanceof AssignmentValidationError) throw badRequest(error.message);
          throw error;
        }
      }),

    unlinkFromWork: protectedProcedure
      .input(z.object({ workItemId: z.number().int().positive(), assetId: z.number().int().positive(), role: z.string().trim().min(1).max(64).optional() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const removed = await unlinkAssetFromWorkForUser(ctx.user.id, input);
          if (!removed) throw forbidden("لا تملك صلاحية إزالة هذا الربط");
          return { success: true } as const;
        } catch (error) {
          if (error instanceof AssignmentAccessError) throw forbidden(error.message);
          throw error;
        }
      }),

    usage: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const usage = await getAssetUsageForUser(ctx.user.id, input.id);
        if (!usage) throw notFound("الشاهد غير موجود أو لا تملك صلاحية الوصول إليه");
        return usage;
      }),

    delete: protectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          unlinkActive: z.boolean().optional(),
          expectedActiveLinkIds: z.array(z.number().int().positive()).max(500).optional(),
          expectedActiveWorkIds: z.array(z.number().int().positive()).max(500).optional(),
          expectedSelfEvalBlockIds: z.array(z.number().int().positive()).max(500).optional(),
          expectedImpactCount: z.number().int().nonnegative().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          const result = await deleteAssetForUser(ctx.user.id, input);
          if (!result) throw forbidden("لا تملك صلاحية حذف هذا الشاهد");
          return result;
        } catch (error) {
          if (error instanceof AssetDeleteConflictError) throw conflict(error.message);
          throw error;
        }
      }),
  }),

  review: router({
    list: protectedProcedure.query(({ ctx }) => listReviewsForUser(ctx.user.id)),
    get: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const review = await getReviewForUser(ctx.user.id, input.id);
        if (!review) throw notFound("المراجعة غير موجودة أو لا تملك صلاحية عرضها");
        return review;
      }),
    request: protectedProcedure
      .input(z.object({ workVersionId: z.number().int().positive(), reviewerUserId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const review = await createReviewForUser(ctx.user.id, input.workVersionId, input.reviewerUserId);
          if (!review) throw forbidden("لا تملك صلاحية إرسال هذه النسخة للمراجعة");
          return review;
        } catch (error) {
          if (error instanceof ReviewConflictError) throw conflict(error.message);
          if (error instanceof Error && error.message.includes("organization")) throw badRequest("يجب أن يكون العمل مملوكًا لمدرسة وأن يكون المراجع عضوًا نشطًا فيها");
          if (error instanceof Error && error.message.includes("another user")) throw badRequest("اختر مراجعًا آخر");
          throw error;
        }
      }),
    comment: protectedProcedure
      .input(z.object({ reviewId: z.number().int().positive(), content: z.string().trim().min(1).max(4000), anchor: z.record(z.string(), z.unknown()).optional() }))
      .mutation(async ({ ctx, input }) => {
        const comment = await addReviewCommentForUser(ctx.user.id, input.reviewId, input.content, input.anchor);
        if (!comment) throw forbidden("لا تملك صلاحية التعليق على هذه المراجعة");
        return comment;
      }),
    decide: protectedProcedure
      .input(z.object({ reviewId: z.number().int().positive(), decision: z.enum(["approved", "changes_requested", "rejected"]), note: z.string().trim().max(4000).optional() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const decided = await decideReviewForUser(ctx.user.id, input.reviewId, input.decision, input.note);
          if (!decided) throw forbidden("أنت لم تعد مراجعًا مخولًا لهذه النسخة");
          return decided;
        } catch (error) {
          if (error instanceof ReviewConflictError) throw conflict(error.message);
          throw error;
        }
      }),
    reassign: protectedProcedure
      .input(z.object({ reviewId: z.number().int().positive(), reviewerUserId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const reassigned = await reassignReviewForUser(ctx.user.id, input.reviewId, input.reviewerUserId);
          if (!reassigned) throw forbidden("لا تملك صلاحية إعادة تعيين المراجع لهذه النسخة");
          return reassigned;
        } catch (error) {
          if (error instanceof ReviewConflictError) throw conflict(error.message);
          if (error instanceof Error && error.message.startsWith("REASSIGN_INVALID:")) {
            throw badRequest(error.message.slice("REASSIGN_INVALID:".length));
          }
          throw error;
        }
      }),
  }),

  output: router({
    listForWork: protectedProcedure
      .input(z.object({ workItemId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const list = await listOutputsForWorkForUser(ctx.user.id, input.workItemId);
        if (!list) throw forbidden("لا تملك صلاحية عرض مخرجات هذا العمل");
        return list;
      }),

    publicationReceipt: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        // Explicit publication management, never a reader/list side effect.
        const receipt = await getPublicationReceiptForUser(ctx.user.id, input.id);
        if (!receipt || typeof receipt.token !== "string" || !receipt.token.trim()
          || receipt.revokedAt || (receipt.expiresAt && receipt.expiresAt.getTime() <= Date.now())) {
          throw forbidden("لا تملك صلاحية استرجاع رابط نشر نشط لهذا المخرج");
        }
        return {
          outputId: receipt.id, workVersionId: receipt.workVersionId,
          versionNumber: receipt.versionNumber, type: receipt.type,
          visibility: receipt.visibility, token: receipt.token, expiresAt: receipt.expiresAt,
        };
      }),

    generatePrivatePdf: protectedProcedure
      .input(z.object({ workVersionId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const generated = await generatePrivatePdfForWorkVersion(ctx.user.id, input.workVersionId);
          if (!generated) throw forbidden("لا تملك صلاحية إنشاء PDF لهذه النسخة");
          return generated;
        } catch (error) {
          if (error instanceof ResourceLimitError) throw new TRPCError({ code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : error.statusCode === 504 ? "TIMEOUT" : "SERVICE_UNAVAILABLE", message: "تعذر إكمال التصدير ضمن حدود الخدمة. حاول لاحقًا أو قلل حجم المحتوى." });
          if (error instanceof PrivateDocxStorageUnavailableError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          if (error instanceof OutputArtifactUnavailableError) throw conflict(error.message);
          throw error;
        }
      }),

    downloadPrivatePdf: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const download = await getPrivatePdfDownloadForUser(ctx.user.id, input.id);
          if (!download) throw notFound("المخرج غير موجود أو لا تملك صلاحية تنزيله");
          return download;
        } catch (error) {
          if (error instanceof PrivateDocxStorageUnavailableError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          if (error instanceof OutputArtifactUnavailableError) throw badRequest(error.message);
          throw error;
        }
      }),

    generatePrivateXlsx: protectedProcedure
      .input(z.object({ workVersionId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const generated = await generatePrivateXlsxForWorkVersion(ctx.user.id, input.workVersionId);
          if (!generated) throw forbidden("لا تملك صلاحية إنشاء ملف Excel لهذه النسخة");
          return generated;
        } catch (error) {
          if (error instanceof ResourceLimitError) throw new TRPCError({ code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : error.statusCode === 504 ? "TIMEOUT" : "SERVICE_UNAVAILABLE", message: "تعذر إكمال التصدير ضمن حدود الخدمة. حاول لاحقًا أو قلل حجم المحتوى." });
          if (error instanceof PrivateDocxStorageUnavailableError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          if (error instanceof OutputArtifactUnavailableError) throw conflict(error.message);
          throw error;
        }
      }),

    downloadPrivateXlsx: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const download = await getPrivateXlsxDownloadForUser(ctx.user.id, input.id);
          if (!download) throw notFound("المخرج غير موجود أو لا تملك صلاحية تنزيله");
          return download;
        } catch (error) {
          if (error instanceof PrivateDocxStorageUnavailableError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          if (error instanceof OutputArtifactUnavailableError) throw badRequest(error.message);
          throw error;
        }
      }),

    generatePrivatePptx: protectedProcedure
      .input(z.object({ workVersionId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const generated = await generatePrivatePptxForWorkVersion(ctx.user.id, input.workVersionId);
          if (!generated) throw forbidden("لا تملك صلاحية إنشاء عرض PPTX لهذه النسخة");
          return generated;
        } catch (error) {
          if (error instanceof ResourceLimitError) throw new TRPCError({ code: error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : error.statusCode === 504 ? "TIMEOUT" : "SERVICE_UNAVAILABLE", message: "تعذر إكمال التصدير ضمن حدود الخدمة. حاول لاحقًا أو قلل حجم المحتوى." });
          if (error instanceof PrivateDocxStorageUnavailableError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          if (error instanceof OutputArtifactUnavailableError) throw conflict(error.message);
          throw error;
        }
      }),

    downloadPrivatePptx: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const download = await getPrivatePptxDownloadForUser(ctx.user.id, input.id);
          if (!download) throw notFound("المخرج غير موجود أو لا تملك صلاحية تنزيله");
          return download;
        } catch (error) {
          if (error instanceof PrivateDocxStorageUnavailableError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          if (error instanceof OutputArtifactUnavailableError) throw badRequest(error.message);
          throw error;
        }
      }),

    create: protectedProcedure
      .input(z.object({
        workVersionId: z.number().int().positive(),
        type: z.enum(["link", "qr"]),
        visibility: z.enum(["private", "protected", "public"]).default("private"),
        password: z.string().min(6).max(128).optional(),
        expiresAt: z.coerce.date().optional(),
      }).superRefine((value, ctx) => {
        if (value.visibility === "protected" && !value.password) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["password"], message: "أدخل رمز حماية للمخرج" });
        if (value.expiresAt && value.expiresAt.getTime() <= Date.now()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expiresAt"], message: "يجب أن يكون تاريخ الانتهاء في المستقبل" });
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          const token = nanoid(32);
          const output = await createOutputForUser(ctx.user.id, {
            workVersionId: input.workVersionId,
            type: input.type,
            visibility: input.visibility,
            token,
            passwordHash: input.visibility === "protected" && input.password
              ? hashProtectedOutputPassword(input.password) : undefined,
            expiresAt: input.expiresAt,
          });
          if (!output) throw forbidden("لا تملك صلاحية إنشاء مخرج لهذه النسخة");
          return output;
        } catch (error) {
          if (error instanceof OutputValidationError) throw badRequest(error.message);
          throw error;
        }
      }),

    revoke: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const revoked = await revokeOutputForUser(ctx.user.id, input.id);
        if (!revoked) throw forbidden("لا تملك صلاحية إلغاء هذا المخرج");
        return { success: true } as const;
      }),
  }),

  docx: router({
    validateUpload: protectedProcedure
      .input(z.object({
        fileName: z.string().trim().min(1).max(255),
        base64: z.string().min(1).max(MAX_PDF_IMPORT_BASE64_CHARS),
      }))
      .mutation(async ({ input }) => {
        if (!input.fileName.toLowerCase().endsWith(".docx")) {
          throw badRequest("يجب أن يكون الملف المرفق بصيغة DOCX");
        }
        const rawBase64 = input.base64.includes(",")
          ? input.base64.slice(input.base64.indexOf(",") + 1)
          : input.base64;
        const cleaned = rawBase64.replace(/\s+/g, "");
        if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
          throw badRequest("محتوى Base64 غير صالح لملف Word");
        }
        const bytes = Buffer.from(cleaned, "base64");
        if (bytes.byteLength === 0 || bytes.byteLength > 16 * 1024 * 1024) {
          throw badRequest("حجم ملف Word غير صالح أو يتجاوز الحد المسموح (16 ميغابايت)");
        }
        let zip: JSZip;
        try {
          zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
        } catch {
          throw badRequest("ملف Word تالف أو ليس أرشيف DOCX صالحًا");
        }
        if (Object.keys(zip.files).some(name => /vbaProject\.bin$/i.test(name))) {
          throw badRequest("يُمنع رفع ملفات Word التي تحتوي على وحدات ماكرو (vbaProject.bin)");
        }
        for (const requiredPart of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"]) {
          const entry = zip.files[requiredPart];
          if (!entry || entry.dir) {
            throw badRequest(`ملف DOCX غير مكتمل؛ الجزء المطلوب مفقود: ${requiredPart}`);
          }
        }
        const structure = await validateDocxStructure(bytes);
        if (structure.malformedParts.length > 0) {
          throw badRequest(`يحتوي ملف Word على أجزاء XML تالفة أو غير صالحة: ${structure.malformedParts.join(", ")}`);
        }
        if (structure.hasVbaMacro) {
          throw badRequest("يُمنع رفع ملفات Word التي تحتوي على وحدات ماكرو (vbaProject.bin)");
        }
        if (structure.missingParts.length > 0) {
          throw badRequest(`ملف DOCX غير مكتمل؛ الأجزاء المطلوبة مفقودة: ${structure.missingParts.join(", ")}`);
        }
        if (structure.brokenRels.length > 0 || structure.externalRels.length > 0) {
          throw badRequest("يحتوي ملف Word على علاقات داخلية معطلة أو روابط خارجية غير مسموحة");
        }
        return {
          valid: true as const,
          fileName: input.fileName,
          hasVbaMacro: false as const,
          partsCount: Object.keys(zip.files).length,
        };
      }),
  }),

  organization: router({
    listMine: protectedProcedure.query(({ ctx }) => listOrganizationsForUser(ctx.user.id)),
  }),

  schoolHub: router({
    getState: protectedProcedure
      .input(z.object({ organizationId: z.number().int().positive().optional() }).optional())
      .query(async ({ ctx, input }) => {
        try {
          return await getSchoolHubStateForUser(ctx.user.id, input?.organizationId);
        } catch (error) {
          if (error instanceof SchoolHubAccessError) throw forbidden(error.message);
          if (error instanceof SchoolHubScopeRequiredError) throw badRequest(error.message);
          if (error instanceof SchoolHubUnavailableError) {
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: error.message });
          }
          throw error;
        }
      }),

    saveState: protectedProcedure
      .input(
        z.object({
          organizationId: z.number().int().positive().optional(),
          expectedVersion: z.number().int().min(0).optional(),
          state: schoolHubStateSchema,
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await saveSchoolHubStateForUser(
            ctx.user.id,
            input.state,
            input.organizationId,
            input.expectedVersion,
          );
        } catch (error) {
          if (error instanceof SchoolHubAccessError) throw forbidden(error.message);
          if (error instanceof SchoolHubConflictError) throw conflict(error.message);
          if (error instanceof SchoolHubScopeRequiredError) throw badRequest(error.message);
          if (error instanceof SchoolHubUnavailableError) {
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: error.message });
          }
          throw error;
        }
      }),
  }),
});

export type DomainRouter = typeof domainRouter;

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { renderHtmlToPdf } from "./pdf-renderer";
import {
  buildCanonicalUpgradeDriveFolders,
  buildUpgradeWhatsAppDraft,
  createGdriveCliProvisioningAdapter,
  createGoogleDriveRestProvisioningAdapter,
  defaultUpgradeOrderStore,
  GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR,
  PersistentUpgradeOrderStore,
  prepareManualPersonalDownloadPackage,
  prepareUpgradeDesignPreview,
  reconcileLiveGoogleDriveOrderTree,
  UPGRADE_PERMITTED_DESIGNS,
  UpgradeDriveIdentityMismatchError,
  UpgradeDriveRecoveryError,
  UpgradePermissionError,
  UpgradeValidationError,
  verifyLiveGoogleDriveOrderTreeReadback,
  type LiveGoogleDriveProvisioningAdapter,
} from "./upgrade-service";

function mapUpgradeError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof UpgradePermissionError) {
    throw new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (error instanceof UpgradeDriveIdentityMismatchError) {
    throw new TRPCError({ code: "CONFLICT", message: error.message });
  }
  if (error instanceof UpgradeDriveRecoveryError) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${error.message} — ${error.recoveryActionAr}` });
  }
  if (error instanceof UpgradeValidationError) {
    throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  throw error;
}

const previewInputSchema = z.object({
  designId: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(200),
  schoolName: z.string().trim().max(200),
  ownerName: z.string().trim().max(200),
  principalName: z.string().trim().max(200).optional(),
  summary: z.string().trim().min(1).max(12_000),
  photos: z
    .array(
      z.object({
        id: z.number().int().positive(),
        title: z.string().trim().max(200),
        pngBase64: z.string().max(4_000_000),
        width: z.number().int().positive().max(8000),
        height: z.number().int().positive().max(8000),
      }),
    )
    .max(4)
    .optional(),
  qrUrl: z.string().trim().max(512).optional(),
  qrLabel: z.string().trim().max(120).optional(),
  versionNumber: z.number().int().positive().max(1000).optional(),
});

export interface CreateUpgradeRouterOptions {
  /** Optional authorized Drive adapter factory (live CLI in authorized test-workspace or isolated test adapter). */
  driveAdapterFactory?: () => LiveGoogleDriveProvisioningAdapter | null;
  /** Optional override for verifying that `sourceWorkIds` belong to the caller (defaults to DB ownership check when DB is active). */
  verifySourceWorkOwnership?: (userId: number, sourceWorkIds: number[]) => Promise<void>;
}

function defaultDriveAdapterFactory(): LiveGoogleDriveProvisioningAdapter | null {
  const restToken = process.env.SERS_UPGRADE_DRIVE_ACCESS_TOKEN?.trim();
  if (restToken) {
    return createGoogleDriveRestProvisioningAdapter({ accessToken: restToken });
  }
  if (process.env.SERS_UPGRADE_DRIVE_CLI_ENABLED === "1") {
    return createGdriveCliProvisioningAdapter({
      account: process.env.SERS_UPGRADE_DRIVE_ACCOUNT?.trim() || undefined,
    });
  }
  return null;
}

/**
 * Factory so tests can inject an isolated PersistentUpgradeOrderStore (e.g. temp file or MySQL)
 * and an authorized Drive provisioning adapter, while production uses `defaultUpgradeOrderStore`.
 */
export function createUpgradeRouter(
  store: PersistentUpgradeOrderStore = defaultUpgradeOrderStore,
  options?: CreateUpgradeRouterOptions,
) {
  const resolveDriveAdapter = options?.driveAdapterFactory ?? defaultDriveAdapterFactory;
  return router({
    listDesigns: publicProcedure.query(() => ({
      designs: [...UPGRADE_PERMITTED_DESIGNS],
      googleSitesHumanBoundaryNoticeAr: GOOGLE_SITES_HUMAN_BOUNDARY_NOTICE_AR,
      liveDriveAdapterConfigured: Boolean(resolveDriveAdapter()),
      defaultTestRootFolderId:
        process.env.NODE_ENV === "production"
          ? null
          : process.env.SERS_UPGRADE_DRIVE_TEST_ROOT_ID?.trim() || null,
    })),

    previewDesign: protectedProcedure.input(previewInputSchema).mutation(({ input }) => {
      try {
        return prepareUpgradeDesignPreview(input);
      } catch (error) {
        mapUpgradeError(error);
      }
    }),

    renderDesignPdf: protectedProcedure.input(previewInputSchema).mutation(async ({ input }) => {
      try {
        const preview = prepareUpgradeDesignPreview(input);
        const pdfBuffer = await renderHtmlToPdf(preview.previewHtml, {
          format: "A4",
          printBackground: true,
          margin: { top: "0", right: "0", bottom: "0", left: "0" },
          embedOnlyFonts: true,
        });
        return {
          designId: preview.design.designId,
          filename: `sers-upgrade-${preview.design.designId}.pdf`,
          mimeType: "application/pdf" as const,
          base64: pdfBuffer.toString("base64"),
          bytes: pdfBuffer.byteLength,
          verifiedQrUrl: preview.verifiedQrUrl,
        };
      } catch (error) {
        mapUpgradeError(error);
      }
    }),

    createOrder: protectedProcedure
      .input(
        z.object({
          schoolContext: z.string().trim().min(2).max(255),
          track: z.enum(["pdf_design", "hybrid_google_sites"]),
          designId: z.string().trim().max(64).optional(),
          templateLabel: z.string().trim().min(2).max(255),
          sourceWorkIds: z.array(z.number().int().positive()).min(1).max(50),
          userConfirmed: z.boolean(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          if (options?.verifySourceWorkOwnership) {
            await options.verifySourceWorkOwnership(ctx.user.id, input.sourceWorkIds);
          } else {
            await store.verifySourceWorksOwnedByUser(ctx.user.id, input.sourceWorkIds);
          }
          const order = await store.createOrder({
            customerId: String(ctx.user.id),
            schoolContext: input.schoolContext,
            track: input.track,
            designId: input.designId,
            templateLabel: input.templateLabel,
            sourceWorkIds: input.sourceWorkIds,
            userConfirmed: input.userConfirmed,
          });
          const whatsAppDraft = buildUpgradeWhatsAppDraft({
            orderRef: order.orderRef,
            templateLabel: order.templateLabel,
          });
          return { order, whatsAppDraft };
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    listMyOrders: protectedProcedure.query(async ({ ctx }) => {
      try {
        return await store.listOrdersByCustomer(String(ctx.user.id));
      } catch (error) {
        mapUpgradeError(error);
      }
    }),

    bindDrive: protectedProcedure
      .input(
        z.object({
          orderId: z.string().trim().min(1).max(64),
          oauthIssuerSubject: z.string().trim().min(3).max(255),
          driveRootId: z.string().trim().min(1).max(255),
          idempotencyKey: z.string().trim().min(4).max(128),
          provisioningMode: z.enum(["planned_local", "provisioned_live_drive"]).optional(),
          verifiedOwnerOnly: z.boolean().optional(),
          verifiedNonOwnerCount: z.number().int().min(0).max(1000).optional(),
          simulatePermissionLost: z.boolean().optional(),
          simulateQuotaExceeded: z.boolean().optional(),
          folders: z
            .array(
              z.object({
                path: z.string().trim().min(1).max(255),
                fileDigests: z.array(z.string().trim().max(128)).max(200),
                liveDriveFolderId: z.string().trim().min(1).max(255).optional(),
                verifiedByDriveReadback: z.boolean().optional(),
              }),
            )
            .max(50),
          rootFolderExists: z.boolean().optional(),
          recreateDeletedRoot: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await store.bindAndReconcileCustomerDrive(input.orderId, {
            actorCustomerId: String(ctx.user.id),
            oauthIssuerSubject: input.oauthIssuerSubject,
            driveRootId: input.driveRootId,
            idempotencyKey: input.idempotencyKey,
            provisioningMode: input.provisioningMode,
            verifiedOwnerOnly: input.verifiedOwnerOnly,
            verifiedNonOwnerCount: input.verifiedNonOwnerCount,
            simulatePermissionLost: input.simulatePermissionLost,
            simulateQuotaExceeded: input.simulateQuotaExceeded,
            folders: input.folders,
            rootFolderExists: input.rootFolderExists,
            recreateDeletedRoot: input.recreateDeletedRoot,
          });
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    /**
     * In-app J08 authorized Google Drive workspace provisioning & readback (R74-S04):
     * Drives the full lifecycle inside SERS past `awaiting_drive_binding` -> `provisioned_live_drive`
     * with real verified 4/4 Drive folder IDs, owner-only check, and idempotent resume (0 duplicates).
     */
    provisionDriveWorkspace: protectedProcedure
      .input(
        z.object({
          orderId: z.string().trim().min(1).max(64),
          oauthIssuerSubject: z.string().trim().min(3).max(255),
          driveRootId: z.string().trim().min(1).max(255),
          idempotencyKey: z.string().trim().min(4).max(128),
          folders: z
            .array(
              z.object({
                path: z.string().trim().min(1).max(255),
                fileDigests: z.array(z.string().trim().max(128)).max(200),
              }),
            )
            .min(1)
            .max(20)
            .optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          const order = await store.getOrder(input.orderId);
          if (!order) {
            throw new UpgradeValidationError("طلب الترقية غير موجود", "ORDER_NOT_FOUND");
          }
          if (order.customerId !== String(ctx.user.id)) {
            throw new UpgradePermissionError("فقط صاحب الطلب يمكنه ربط وتهيئة مساحة Google Drive الخاصة به");
          }
          const adapter = resolveDriveAdapter();
          if (!adapter) {
            throw new UpgradeDriveRecoveryError(
              "DRIVE_PERMISSION_LOST",
              "لم يتم تفعيل موصل Google Drive المأذون في بيئة الخادم الحالية؛ لن يسجّل سيرس نجاحًا وهميًا للربط السحابي.",
              "فعّل تفويض Google Drive المأذون لبيئة الاختبار ثم أعد المحاولة، أو استخدم مسار تصدير PDF المباشر المتاح دائمًا.",
            );
          }
          const targetFolders =
            input.folders && input.folders.length > 0
              ? input.folders
              : buildCanonicalUpgradeDriveFolders(order.orderRef, order.sourceWorkIds);

          return await reconcileLiveGoogleDriveOrderTree({
            adapter,
            orderStore: store,
            orderId: order.orderId,
            actorCustomerId: String(ctx.user.id),
            oauthIssuerSubject: input.oauthIssuerSubject,
            rootFolderId: input.driveRootId,
            idempotencyKey: input.idempotencyKey,
            folders: targetFolders,
          });
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    readDriveBindingStatus: protectedProcedure
      .input(
        z.object({
          orderId: z.string().trim().min(1).max(64),
          liveReadback: z.boolean().optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        try {
          const order = await store.getOrder(input.orderId);
          if (!order) throw new UpgradeValidationError("طلب الترقية غير موجود", "ORDER_NOT_FOUND");
          if (order.customerId !== String(ctx.user.id) && ctx.user.role !== "admin") {
            throw new UpgradePermissionError("لا تملك صلاحية فحص حالة ربط Google Drive لهذا الطلب");
          }
          const adapter = input.liveReadback ? resolveDriveAdapter() : null;
          if (adapter && order.driveBinding && order.driveProvisioningStatus === "provisioned_live_drive") {
            const readback = await verifyLiveGoogleDriveOrderTreeReadback({ adapter, order });
            return {
              orderId: order.orderId,
              orderRef: order.orderRef,
              status: order.status,
              driveProvisioningStatus: order.driveProvisioningStatus,
              accessState: order.driveBinding.accessState ?? "bound",
              driveRootId: order.driveBinding.driveRootId,
              lastDriveErrorCode: order.lastDriveErrorCode ?? null,
              lastDriveErrorAr: order.lastDriveErrorAr ?? null,
              liveReadbackExecuted: true,
              verifiedOwnerOnly: readback.verifiedOwnerOnly,
              nonOwnerPermissionCount: readback.nonOwnerPermissionCount,
              verifiedCount: readback.verifiedCount,
              totalFolders: readback.totalFolders,
              allVerified: readback.allVerified,
              missingPaths: readback.missingPaths,
              folders: readback.folders,
            };
          }
          const folders = order.driveTree.map(node => ({
            path: node.path,
            folderId: node.folderId,
            verifiedByReadback: Boolean(node.verifiedByDriveReadback),
            trashed: false,
          }));
          const verifiedCount = folders.filter(f => f.verifiedByReadback).length;
          return {
            orderId: order.orderId,
            orderRef: order.orderRef,
            status: order.status,
            driveProvisioningStatus: order.driveProvisioningStatus ?? "not_started",
            accessState: order.driveBinding?.accessState ?? null,
            driveRootId: order.driveBinding?.driveRootId ?? null,
            lastDriveErrorCode: order.lastDriveErrorCode ?? null,
            lastDriveErrorAr: order.lastDriveErrorAr ?? null,
            liveReadbackExecuted: false,
            verifiedOwnerOnly: Boolean(order.driveBinding?.verifiedOwnerOnly),
            nonOwnerPermissionCount: order.driveBinding?.verifiedNonOwnerCount ?? null,
            verifiedCount,
            totalFolders: folders.length,
            allVerified: folders.length > 0 && verifiedCount === folders.length && Boolean(order.driveBinding?.verifiedOwnerOnly),
            missingPaths: folders.filter(f => !f.verifiedByReadback).map(f => f.path),
            folders,
          };
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    denyDriveConsent: protectedProcedure
      .input(
        z.object({
          orderId: z.string().trim().min(1).max(64),
          reasonAr: z.string().trim().max(400).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          const order = await store.recordDriveConsentDenied(
            input.orderId,
            String(ctx.user.id),
            input.reasonAr,
          );
          return {
            order,
            directPdfStillAvailable: true as const,
          };
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    revokeDriveBinding: protectedProcedure
      .input(
        z.object({
          orderId: z.string().trim().min(1).max(64),
          scope: z.enum(["partial", "full"]).default("partial"),
          revokedFolderPaths: z.array(z.string().trim().min(1).max(255)).max(20).optional(),
          reasonAr: z.string().trim().max(400).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          const order = await store.recordDriveAccessRevoked(input.orderId, String(ctx.user.id), {
            scope: input.scope,
            revokedFolderPaths: input.revokedFolderPaths,
            reasonAr: input.reasonAr,
          });
          return {
            order,
            directPdfStillAvailable: true as const,
            canResumeWithoutDuplicates: true as const,
          };
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    approveProof: protectedProcedure
      .input(z.object({ orderId: z.string().trim().min(1).max(64) }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await store.approveProofByOwner(input.orderId, String(ctx.user.id));
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    buildWhatsAppDraft: protectedProcedure
      .input(
        z.object({
          orderId: z.string().trim().min(1).max(64),
          supportPhoneE164: z.string().trim().max(32).optional(),
          customNoteAr: z.string().trim().max(240).optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        try {
          const order = await store.getOrder(input.orderId);
          if (!order) throw new UpgradeValidationError("طلب الترقية غير موجود");
          if (order.customerId !== String(ctx.user.id) && ctx.user.role !== "admin") {
            throw new UpgradePermissionError("لا تملك صلاحية الوصول إلى مسودة هذا الطلب");
          }
          return buildUpgradeWhatsAppDraft({
            orderRef: order.orderRef,
            templateLabel: order.templateLabel,
            supportPhoneE164: input.supportPhoneE164,
            customNoteAr: input.customNoteAr,
          });
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    manualDownloadPackage: protectedProcedure
      .input(z.object({ orderId: z.string().trim().min(1).max(64) }))
      .query(async ({ ctx, input }) => {
        try {
          const order = await store.getOrder(input.orderId);
          if (!order) throw new UpgradeValidationError("طلب الترقية غير موجود");
          if (order.customerId !== String(ctx.user.id) && ctx.user.role !== "admin") {
            throw new UpgradePermissionError("لا تملك صلاحية تنزيل حزمة هذا الطلب");
          }
          return prepareManualPersonalDownloadPackage(order);
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    adminListQueue: adminProcedure.query(async () => {
      try {
        return await store.listOrders();
      } catch (error) {
        mapUpgradeError(error);
      }
    }),

    adminAssign: adminProcedure
      .input(z.object({ orderId: z.string().trim().min(1).max(64), staffLabel: z.string().trim().max(120).optional() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const staffId = input.staffLabel?.trim() || ctx.user.name || `staff-${ctx.user.id}`;
          return await store.assignStaff(input.orderId, staffId);
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    adminRequestMissingInfo: adminProcedure
      .input(z.object({ orderId: z.string().trim().min(1).max(64), messageAr: z.string().trim().min(2).max(1000) }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await store.requestMissingInfo(input.orderId, ctx.user.name || `staff-${ctx.user.id}`, input.messageAr);
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    adminStartSitesAssembly: adminProcedure
      .input(z.object({ orderId: z.string().trim().min(1).max(64) }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await store.startManualGoogleSitesAssembly(input.orderId, ctx.user.name || `staff-${ctx.user.id}`);
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    adminSubmitProof: adminProcedure
      .input(z.object({ orderId: z.string().trim().min(1).max(64), previewReference: z.string().trim().min(3).max(512) }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await store.submitProofForOwner(input.orderId, ctx.user.name || `staff-${ctx.user.id}`, input.previewReference);
        } catch (error) {
          mapUpgradeError(error);
        }
      }),

    adminDeliverAndCleanup: adminProcedure
      .input(z.object({ orderId: z.string().trim().min(1).max(64) }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await store.deliverAndCleanupAccess(input.orderId, ctx.user.name || `staff-${ctx.user.id}`);
        } catch (error) {
          mapUpgradeError(error);
        }
      }),
  });
}

export const upgradeRouter = createUpgradeRouter();
export type UpgradeRouter = typeof upgradeRouter;

import { lookup } from "node:dns/promises";
import net from "node:net";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { assetStandardLinks, standardVersions } from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import { isSupportingMaterialAssetMetadata } from "../shared/evidence-readiness";
import { OFFICIAL_SAUDI_STANDARD_SEEDS, type OfficialStandardPackId } from "../shared/saudi-standards-packs";
import type { SmartEvidenceSuggestion } from "../shared/report-assistant";
import { protectedProcedure, router } from "./_core/trpc";
import { AssignmentAccessError, AssignmentValidationError } from "./assignment-db";
import { getDb } from "./db";
import { assertAssetAccess, createAssetForUser, DomainValidationError, linkAssetToWorkForUser, linkAssetToWorkInTx } from "./domain-db";
import { isPublicIpAddress, RemoteImageError, validateRemoteImageUrl } from "./safe-remote-image";
import { linkAssetToStandardInTx, StandardLinkValidationError } from "./standards-db";

const packIdEnum = z.enum([
  "saudi-teacher-performance-11",
  "saudi-teacher-eval-7",
  "saudi-teacher-standards-11",
  "etec-school-accreditation-10",
]);

async function resolveStandardTarget(input: {
  standardVersionId?: number;
  standardKey?: string;
  packId?: OfficialStandardPackId;
}): Promise<{
  id: number | null;
  standardKey: string;
  title: string;
  packId: OfficialStandardPackId;
  domainLabel?: string;
}> {
  const db = await getDb();
  const normalizedKey = input.standardKey?.trim();
  const matchedSeed = normalizedKey
    ? OFFICIAL_SAUDI_STANDARD_SEEDS.find(s => {
        if (input.packId && s.packId !== input.packId) return false;
        if (s.standardKey === normalizedKey) return true;
        if (/^\d{1,2}$/.test(normalizedKey)) {
          const suffix = normalizedKey.padStart(2, "0");
          return s.standardKey.endsWith(`-${suffix}`);
        }
        return false;
      }) ??
      OFFICIAL_SAUDI_STANDARD_SEEDS.find(
        s => s.standardKey === normalizedKey || (/^\d{1,2}$/.test(normalizedKey) && s.standardKey.endsWith(`-${normalizedKey.padStart(2, "0")}`)),
      )
    : undefined;

  if (db) {
    if (input.standardVersionId) {
      const [row] = await db
        .select()
        .from(standardVersions)
        .where(and(eq(standardVersions.id, input.standardVersionId), eq(standardVersions.isActive, true)))
        .limit(1);
      if (row) {
        const dataPack = row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>).packId : undefined;
        return {
          id: row.id,
          standardKey: row.standardKey,
          title: row.title,
          packId: (typeof dataPack === "string" ? dataPack : input.packId ?? "saudi-teacher-performance-11") as OfficialStandardPackId,
        };
      }
    }
    const targetKey = matchedSeed?.standardKey ?? normalizedKey;
    if (targetKey) {
      const [row] = await db
        .select()
        .from(standardVersions)
        .where(and(eq(standardVersions.standardKey, targetKey), eq(standardVersions.isActive, true)))
        .limit(1);
      if (row) {
        const dataPack = row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>).packId : undefined;
        return {
          id: row.id,
          standardKey: row.standardKey,
          title: row.title,
          packId: (typeof dataPack === "string" ? dataPack : matchedSeed?.packId ?? input.packId ?? "saudi-teacher-performance-11") as OfficialStandardPackId,
        };
      }
    }
  }

  if (matchedSeed) {
    return {
      id: input.standardVersionId ?? null,
      standardKey: matchedSeed.standardKey,
      title: matchedSeed.title,
      packId: matchedSeed.packId,
      domainLabel: matchedSeed.domainLabel,
    };
  }

  throw new TRPCError({ code: "NOT_FOUND", message: "إصدار المعيار غير موجود أو غير نشط" });
}

export async function checkSmartEvidenceUrlSafety(rawUrl: string): Promise<{
  valid: boolean;
  reachable: boolean;
  status: "ok" | "unreachable";
  normalizedUrl: string;
  warningAr?: string;
}> {
  let url: URL;
  try {
    url = validateRemoteImageUrl(rawUrl.trim());
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: error instanceof RemoteImageError ? "الرابط غير صالح؛ يُسمح بروابط HTTP/HTTPS الآمنة فقط" : "الرابط غير صالح",
    });
  }

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".invalid")) {
    return {
      valid: false,
      reachable: false,
      status: "unreachable",
      normalizedUrl: url.toString(),
      warningAr: "تعذر الوصول إلى الرابط؛ النطاق محلي أو غير قابل للوصول العام.",
    };
  }

  if (net.isIP(host)) {
    if (!isPublicIpAddress(host)) {
      return {
        valid: false,
        reachable: false,
        status: "unreachable",
        normalizedUrl: url.toString(),
        warningAr: "الرابط يشير إلى عنوان شبكة خاص أو محجوز غير مسموح به.",
      };
    }
  } else {
    try {
      const records = await lookup(host, { all: true, verbatim: true });
      if (records.length === 0 || records.some(r => !isPublicIpAddress(r.address))) {
        return {
          valid: false,
          reachable: false,
          status: "unreachable",
          normalizedUrl: url.toString(),
          warningAr: "تعذر التحقق من عنوان المضيف أو أنه يشير إلى شبكة خاصة.",
        };
      }
    } catch {
      return {
        valid: false,
        reachable: false,
        status: "unreachable",
        normalizedUrl: url.toString(),
        warningAr: "تعذر الوصول إلى عنوان الرابط المحدد (فشل فحص DNS).",
      };
    }
  }

  // Bounded HTTP HEAD check (never fails with 500)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const response = await fetch(url.toString(), {
      method: "HEAD",
      redirect: "manual",
      signal: controller.signal,
    });
    const reachable = response.status >= 200 && response.status < 400;
    return {
      valid: reachable,
      reachable,
      status: reachable ? "ok" : "unreachable",
      normalizedUrl: url.toString(),
      ...(reachable ? {} : { warningAr: `استجاب الخادم بالحالة ${response.status}؛ تحقق من إمكانية فتح الرابط قبل ربطه.` }),
    };
  } catch {
    return {
      valid: false,
      reachable: false,
      status: "unreachable",
      normalizedUrl: url.toString(),
      warningAr: "تعذر الوصول إلى الرابط حاليًا؛ تأكد من صحته أو أرفق ملفًا بديلًا.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export const smartEvidenceRouter = router({
  suggest: protectedProcedure
    .input(z.object({
      contextText: z.string().trim().min(2).max(8000),
      standardVersionId: z.number().int().positive().optional(),
      standardKey: z.string().trim().min(1).max(128).optional(),
      packId: packIdEnum.optional(),
      hasExecutionFile: z.boolean().optional(),
      observedAt: z.coerce.date().nullable().optional(),
      manualFallback: z.boolean().optional(),
    }).refine(v => Boolean(v.standardVersionId || v.standardKey), "حدد المعيار أو البند المطلوب"))
    .mutation(async ({ input }): Promise<SmartEvidenceSuggestion> => {
      const target = await resolveStandardTarget(input);
      const text = input.contextText.trim();
      const lacksFiles =
        input.hasExecutionFile === false ||
        /(?:لا\s+توجد\s+لدي\s+صور|لا\s+توجد\s+ملفات|بدون\s+صور|لا\s+يوجد\s+ملف|سأطبقها\s+لاحقًا|تُطبق\s+لاحقًا|مستقبلًا)/.test(
          text,
        );

      const missingParts: string[] = [];
      if (lacksFiles) {
        missingParts.push("شاهد تنفيذي ملموس (صورة أو ملف PDF بعد التنفيذ)");
      }
      if (!input.observedAt) {
        missingParts.push("تاريخ التنفيذ الفعلي (observedAt)");
      }
      missingParts.push("التحقق البشري من المراجع المستقل (pending_review)");

      const role = lacksFiles ? "supporting_material" : "execution_proof";
      const canProveExecution = !lacksFiles && Boolean(input.observedAt);

      const rationaleAr = lacksFiles
        ? `مادة مساندة مرتبطة ببند «${target.title}» (${target.standardKey}) بناءً على السياق: «${text.slice(0, 140)}». لا تُعد إثبات تنفيذ بعد حتى تتوفر شواهد تطبيق فعلية وتاريخ تنفيذ وتحقق المراجع.`
        : `يدعم هذا السياق ارتباط الشاهد ببند «${target.title}» (${target.standardKey}) عبر وصف: «${text.slice(0, 140)}». يظل القبول النهائي خاضعًا للتحقق البشري وتوثيق تاريخ التنفيذ.`;

      return {
        standardVersionId: target.id ?? 0,
        standardKey: target.standardKey,
        packId: target.packId,
        role,
        rationaleAr,
        missingParts,
        canProveExecution,
        manualFallback: true,
      };
    }),

  createSupportingMaterial: protectedProcedure
    .input(z.object({
      title: z.string().trim().min(2).max(255),
      content: z.string().trim().min(2).max(10_000),
      workItemId: z.number().int().positive().optional(),
      ownerType: z.enum(["personal", "organization"]).default("personal"),
      organizationId: z.number().int().positive().optional(),
      standardKey: z.string().trim().max(128).optional(),
    }).superRefine((value, ctx) => {
      if (value.ownerType === "organization" && !value.organizationId) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["organizationId"], message: "اختر المدرسة المالكة للمادة المساندة" });
      }
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        // Material for future execution NEVER creates an execution_proof or asset_standard_links row,
        // and NEVER fabricates observedAt or verificationStatus="verified".
        const asset = await createAssetForUser(ctx.user.id, {
          title: input.title,
          kind: "text",
          ownerType: input.ownerType,
          organizationId: input.organizationId,
          metadata: {
            text: input.content,
            materialRole: "supporting_material",
            countsAsExecutionProof: false,
            ...(input.standardKey ? { targetStandardKey: input.standardKey } : {}),
          },
        });
        if (!asset) {
          throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إنشاء مادة مساندة" });
        }

        if (input.workItemId) {
          const linked = await linkAssetToWorkForUser(ctx.user.id, {
            workItemId: input.workItemId,
            assetId: asset.id,
            role: "supporting_material",
            caption: "مادة مساندة للتطبيق المستقبلي (ليست إثبات تنفيذ)",
            observedAt: null,
          });
          if (!linked) {
            throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية ربط المادة بهذا العمل" });
          }
        }

        return {
          asset,
          role: "supporting_material" as const,
          countsAsExecutionProof: false as const,
          observedAt: null,
          verificationStatus: "pending_review" as const,
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        if (error instanceof AssignmentAccessError) throw new TRPCError({ code: "FORBIDDEN", message: error.message });
        if (error instanceof AssignmentValidationError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        if (error instanceof Error && error.message.includes("access denied")) {
          throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إنشاء أصل في هذه المدرسة" });
        }
        throw error;
      }
    }),

  checkUrl: protectedProcedure
    .input(z.object({ url: z.string().trim().min(1).max(2048) }))
    .mutation(async ({ input }) => checkSmartEvidenceUrlSafety(input.url)),

  commitLink: protectedProcedure
    .input(z.object({
      assetId: z.number().int().positive(),
      standardVersionId: z.number().int().positive().optional(),
      standardKey: z.string().trim().min(1).max(128).optional(),
      workItemId: z.number().int().positive().optional(),
      role: z.enum(["execution_proof", "supporting_material"]).default("execution_proof"),
      observedAt: z.coerce.date().nullable().optional(),
      note: z.string().trim().max(1000).optional(),
      allowUpdate: z.boolean().optional(),
    }).refine(v => Boolean(v.standardVersionId || v.standardKey), "حدد المعيار المطلوب"))
    .mutation(async ({ ctx, input }) => {
      const asset = await assertAssetAccess(ctx.user.id, input.assetId, "read");
      if (!asset) {
        throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذا الشاهد" });
      }
      if (input.role !== "supporting_material" && isSupportingMaterialAssetMetadata(asset.metadata)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "المادة المساندة للتطبيق المستقبلي لا تُربط كإثبات تنفيذ ولا ترفع تغطية المعايير؛ أرفق شاهد تنفيذ فعلي بعد التطبيق.",
        });
      }
      const target = await resolveStandardTarget({
        standardVersionId: input.standardVersionId,
        standardKey: input.standardKey,
      });
      if (!target.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "إصدار المعيار غير مفعل في قاعدة البيانات" });
      }
      const targetStandardVersionId: number = target.id;

      const db = await getDb();
      if (!db) throw new Error("Database not available");

      if (input.role === "supporting_material") {
        // Supporting material NEVER creates an asset_standard_links execution-coverage credit,
        // and NEVER fabricates observedAt.
        return db.transaction(async tx => {
          if (input.workItemId) {
            try {
              const linkedWork = await linkAssetToWorkInTx(tx, ctx.user.id, {
                workItemId: input.workItemId,
                assetId: input.assetId,
                role: "supporting_material",
                caption: input.note,
                observedAt: null,
              });
              if (!linkedWork) {
                throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية ربط الشاهد بالعمل" });
              }
            } catch (error) {
              if (error instanceof TRPCError) throw error;
              if (error instanceof AssignmentAccessError) throw new TRPCError({ code: "FORBIDDEN", message: error.message });
              if (error instanceof AssignmentValidationError || error instanceof DomainValidationError) {
                throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
              }
              throw error;
            }
          }

          await tx.insert(auditLogs).values({
            actorUserId: ctx.user.id,
            action: "smart_evidence.supporting_material_linked",
            resourceType: "asset",
            resourceId: String(input.assetId),
            metadata: {
              standardVersionId: target.id,
              standardKey: target.standardKey,
              workItemId: input.workItemId ?? null,
              role: "supporting_material",
              note: input.note ?? null,
            },
          });

          return {
            linked: false as const,
            supportingRecorded: true as const,
            countsAsExecutionProof: false as const,
            assetId: input.assetId,
            standardVersionId: target.id,
            role: "supporting_material" as const,
            observedAt: null,
            verificationStatus: "pending_review" as const,
          };
        });
      }

      return db.transaction(async tx => {
        if (!input.allowUpdate) {
          const [existing] = await tx
            .select({ id: assetStandardLinks.id })
            .from(assetStandardLinks)
            .where(and(
              eq(assetStandardLinks.assetId, input.assetId),
              eq(assetStandardLinks.standardVersionId, targetStandardVersionId),
            ))
            .limit(1)
            .for("update");
          if (existing) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "هذا الشاهد مرتبط بهذا المعيار مسبقًا ولا تُكرّر الروابط",
            });
          }
        }

        let linkedStandard;
        try {
          linkedStandard = await linkAssetToStandardInTx(tx, ctx.user.id, {
            assetId: input.assetId,
            standardVersionId: targetStandardVersionId,
            note: input.note,
            observedAt: input.observedAt ?? null,
          });
        } catch (error) {
          if (error instanceof StandardLinkValidationError) {
            throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
          }
          throw error;
        }
        if (linkedStandard === undefined) {
          throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية ربط هذا الشاهد" });
        }
        if (linkedStandard === null) {
          throw new TRPCError({ code: "NOT_FOUND", message: "إصدار المعيار غير موجود أو غير نشط" });
        }

        if (input.workItemId) {
          try {
            const linkedWork = await linkAssetToWorkInTx(tx, ctx.user.id, {
              workItemId: input.workItemId,
              assetId: input.assetId,
              role: input.role,
              caption: input.note,
              observedAt: input.observedAt ?? null,
            });
            if (!linkedWork) {
              throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية ربط الشاهد بالعمل" });
            }
          } catch (error) {
            if (error instanceof TRPCError) throw error;
            if (error instanceof AssignmentAccessError) throw new TRPCError({ code: "FORBIDDEN", message: error.message });
            if (error instanceof AssignmentValidationError || error instanceof DomainValidationError) {
              throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
            }
            throw error;
          }
        }

        return {
          ...linkedStandard,
          countsAsExecutionProof: true as const,
          role: input.role,
          verificationStatus: "pending_review" as const,
        };
      });
    }),

  rejectAndAttachManual: protectedProcedure
    .input(z.object({
      rejectedStandardVersionId: z.number().int().positive().optional(),
      rejectionReason: z.string().trim().max(500).optional(),
      assetId: z.number().int().positive(),
      standardVersionId: z.number().int().positive(),
      workItemId: z.number().int().positive().optional(),
      role: z.enum(["execution_proof", "supporting_material"]).default("execution_proof"),
      observedAt: z.coerce.date().nullable().optional(),
      note: z.string().trim().max(1000).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      const asset = await assertAssetAccess(ctx.user.id, input.assetId, "read");
      if (!asset) {
        throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذا الشاهد" });
      }
      if (input.role !== "supporting_material" && isSupportingMaterialAssetMetadata(asset.metadata)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "المادة المساندة للتطبيق المستقبلي لا تُربط كإثبات تنفيذ ولا ترفع تغطية المعايير؛ أرفق شاهد تنفيذ فعلي بعد التطبيق.",
        });
      }

      if (input.role === "supporting_material") {
        return db.transaction(async tx => {
          if (input.workItemId) {
            try {
              const linkedWork = await linkAssetToWorkInTx(tx, ctx.user.id, {
                workItemId: input.workItemId,
                assetId: input.assetId,
                role: "supporting_material",
                caption: input.note,
                observedAt: null,
              });
              if (!linkedWork) {
                throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية ربط الشاهد بالعمل" });
              }
            } catch (error) {
              if (error instanceof TRPCError) throw error;
              if (error instanceof AssignmentAccessError) throw new TRPCError({ code: "FORBIDDEN", message: error.message });
              if (error instanceof AssignmentValidationError || error instanceof DomainValidationError) {
                throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
              }
              throw error;
            }
          }

          await tx.insert(auditLogs).values({
            actorUserId: ctx.user.id,
            action: "smart_evidence.suggestion_rejected_manual_attached",
            resourceType: "asset",
            resourceId: `${input.assetId}:${input.standardVersionId}`,
            metadata: {
              rejectedStandardVersionId: input.rejectedStandardVersionId ?? null,
              rejectionReason: input.rejectionReason ?? null,
              manualAssetId: input.assetId,
              standardVersionId: input.standardVersionId,
              role: "supporting_material",
              countsAsExecutionProof: false,
            },
          });

          return {
            linked: false as const,
            supportingRecorded: true as const,
            countsAsExecutionProof: false as const,
            assetId: input.assetId,
            standardVersionId: input.standardVersionId,
            role: "supporting_material" as const,
            rejectedSuggestion: true as const,
            verificationStatus: "pending_review" as const,
          };
        });
      }

      return db.transaction(async tx => {
        const [existing] = await tx
          .select({ id: assetStandardLinks.id })
          .from(assetStandardLinks)
          .where(and(
            eq(assetStandardLinks.assetId, input.assetId),
            eq(assetStandardLinks.standardVersionId, input.standardVersionId),
          ))
          .limit(1)
          .for("update");
        if (existing) {
          throw new TRPCError({ code: "CONFLICT", message: "الشاهد المختار يدويًا مرتبط بهذا المعيار مسبقًا" });
        }

        let linkedStandard;
        try {
          linkedStandard = await linkAssetToStandardInTx(tx, ctx.user.id, {
            assetId: input.assetId,
            standardVersionId: input.standardVersionId,
            note: input.note,
            observedAt: input.observedAt ?? null,
          });
        } catch (error) {
          if (error instanceof StandardLinkValidationError) {
            throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
          }
          throw error;
        }
        if (linkedStandard === undefined) {
          throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية ربط هذا الشاهد" });
        }
        if (linkedStandard === null) {
          throw new TRPCError({ code: "NOT_FOUND", message: "إصدار المعيار غير موجود أو غير نشط" });
        }

        if (input.workItemId) {
          try {
            const linkedWork = await linkAssetToWorkInTx(tx, ctx.user.id, {
              workItemId: input.workItemId,
              assetId: input.assetId,
              role: input.role,
              caption: input.note,
              observedAt: input.observedAt ?? null,
            });
            if (!linkedWork) {
              throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية ربط الشاهد بالعمل" });
            }
          } catch (error) {
            if (error instanceof TRPCError) throw error;
            if (error instanceof AssignmentAccessError) throw new TRPCError({ code: "FORBIDDEN", message: error.message });
            if (error instanceof AssignmentValidationError || error instanceof DomainValidationError) {
              throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
            }
            throw error;
          }
        }

        await tx.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "smart_evidence.suggestion_rejected_manual_attached",
          resourceType: "asset_standard_link",
          resourceId: `${input.assetId}:${input.standardVersionId}`,
          metadata: {
            rejectedStandardVersionId: input.rejectedStandardVersionId ?? null,
            rejectionReason: input.rejectionReason ?? null,
            manualAssetId: input.assetId,
            standardVersionId: input.standardVersionId,
            role: input.role,
          },
        });

        return {
          ...linkedStandard,
          countsAsExecutionProof: true as const,
          role: input.role,
          rejectedSuggestion: true as const,
          verificationStatus: "pending_review" as const,
        };
      });
    }),
});

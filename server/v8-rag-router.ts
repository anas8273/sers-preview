/**
 * SERS v8.1-S10b — Drive RAG 4 File-Search Stores (`O009` / `GAP013`) + Local PDPL Redaction Router
 *
 * Security & PDPL invariants (`LOG-26, 35`):
 * - 4 isolated knowledge stores (`RAG_STORE_KINDS_4`):
 *   1. `moe_regulations_1448` (global official; platform admin writes)
 *   2. `etec_evidence_rubrics` (global official; platform admin writes)
 *   3. `school_operational_templates` (strictly isolated by `organizationId` + active membership)
 *   4. `teacher_private_corpus` (strictly isolated by `ownerUserId = ctx.user.id`)
 * - Every document & query is locally redacted via `redactTextForAiEgress` BEFORE persistence
 *   or retrieval; `assertPdplEgressClean` (`pdpl-egress-spy`) gates every external AI call.
 * - Honors `S-04` AI Opt-Out (`org_governance_policies.aiProcessingOptOut`): when opted out
 *   at either the organization or user level, external AI calls are 100% blocked and
 *   `queryWithCitations` falls back to deterministic local grounded citations.
 */

import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships } from "../drizzle/domain-core";
import {
  orgGovernancePolicies,
  ragKnowledgeDocuments,
  ragQueryAuditLogs,
  type RagKnowledgeDocument,
} from "../drizzle/launch-commerce";
import {
  O009_GAP013_OFFICIAL_RAG_SEEDS,
  RAG_DOCUMENT_SOURCE_KINDS,
  RAG_STORE_CATALOG_4,
  RAG_STORE_CATALOG_BY_KIND,
  RAG_STORE_KINDS_4,
  type FaceBlurSummaryDto,
  type RagCitationDto,
  type RagQueryExecutionMode,
  type RagQueryResponseDto,
  type RagRedactionStats,
  type RagStoreKind,
} from "../shared/launch-commerce-contracts";
import { protectedProcedure, router } from "./_core/trpc";
import { getConfiguredGeminiKeySlots } from "./ai-provider-policy";
import { invokeAiRouter2026 } from "./ai-router-2026";
import { getDb } from "./db";
import { resolveOrgAndUserAiOptOutStatus } from "./v8-enterprise-ops-router";
import {
  assertPdplEgressClean,
  blurFacesLocallyInImageBuffer,
  chunkRedactedText,
  invokeAiRouter2026Guarded,
  PdplEgressViolationError,
  rankChunksBm25Arabic,
  redactTextForAiEgress,
  type Bm25CandidateChunk,
  type OnnxYuNetDetector,
} from "./v8-rag-redaction";

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;

// ─── Test Injection Hooks (For `pdpl-egress-spy` End-to-End Verification) ────

let ragAiInvokerOverride: typeof invokeAiRouter2026 | null = null;
let ragYuNetDetectorOverride: OnnxYuNetDetector | null = null;

export function setRagAiInvokerForTests(invoker: typeof invokeAiRouter2026 | null): void {
  ragAiInvokerOverride = invoker;
}

export function setRagYuNetDetectorForTests(detector: OnnxYuNetDetector | null): void {
  ragYuNetDetectorOverride = detector;
}

// ─── Helpers: DB, Active Org Membership, AI Opt-Out & Official Seeds ─────────

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً لخدمة مخازن المعرفة.",
    });
  }
  return db;
}

async function assertActiveOrgMembership(
  db: DbInstance,
  userId: number,
  organizationId: number,
): Promise<{ id: number; role: string }> {
  const [row] = await db
    .select({ id: memberships.id, role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!row) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "ليس لديك عضوية نشطة في هذه المدرسة للوصول إلى مخزن المعرفة المدرسي.",
    });
  }
  return row;
}

/**
 * Checks `org_governance_policies` via the canonical `S-04` helper for either user-level
 * (`user:<id>`) or organization-level (`org:<id>`) AI processing opt-out.
 * Defense-in-depth: when `organizationId` is omitted (e.g., querying global/private stores),
 * also inspects ALL active `memberships` (`status = "active"`) of `params.userId` so an
 * organization-wide AI Opt-Out cannot be bypassed by omitting `organizationId`.
 */
export async function checkRagAiOptOutActive(
  db: DbInstance,
  params: { userId: number; organizationId?: number | null },
): Promise<{ optedOut: boolean; reasonAr: string | null }> {
  const status = await resolveOrgAndUserAiOptOutStatus(db, {
    userId: params.userId,
    organizationId: params.organizationId ?? null,
  });
  if (status.optedOut) {
    return {
      optedOut: true,
      reasonAr:
        status.reasonAr ??
        "تم تفعيل سياسة إيقاف الذكاء الاصطناعي الخارجي (AI Opt-Out)؛ يعمل البحث بالاسترجاع المحلي الحتمي فقط.",
    };
  }

  // Defense-in-depth: when `organizationId` is not explicitly provided, enforce org-wide
  // opt-out across every active school membership belonging to this user.
  if (!params.organizationId) {
    const activeMemberships = await db
      .select({ organizationId: memberships.organizationId })
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, params.userId),
          eq(memberships.status, "active"),
        ),
      );

    if (activeMemberships.length > 0) {
      const orgScopeKeys = Array.from(
        new Set(activeMemberships.map(m => `org:${m.organizationId}`)),
      );
      const optedOutOrgPolicies = await db
        .select({
          aiOptOutReasonAr: orgGovernancePolicies.aiOptOutReasonAr,
        })
        .from(orgGovernancePolicies)
        .where(
          and(
            inArray(orgGovernancePolicies.scopeKey, orgScopeKeys),
            eq(orgGovernancePolicies.aiProcessingOptOut, true),
          ),
        )
        .limit(1);

      if (optedOutOrgPolicies.length > 0) {
        return {
          optedOut: true,
          reasonAr:
            optedOutOrgPolicies[0]!.aiOptOutReasonAr ??
            "تم تفعيل سياسة إيقاف الذكاء الاصطناعي الخارجي على مستوى المدرسة (إلزامي لجميع المنسوبين).",
        };
      }
    }
  }

  return { optedOut: false, reasonAr: null };
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Idempotently seeds the 4 curated official Saudi 1448H/ETEC 2026 Drive RAG baseline documents
 * closing `O009` and `GAP013`. Stores ONLY locally redacted chunks.
 */
export async function ensureOfficialRagSeeds(db: DbInstance): Promise<number> {
  const existingOfficial = await db
    .select({
      storeKind: ragKnowledgeDocuments.storeKind,
      contentHashSha256: ragKnowledgeDocuments.contentHashSha256,
    })
    .from(ragKnowledgeDocuments)
    .where(
      and(
        inArray(ragKnowledgeDocuments.storeKind, [
          "moe_regulations_1448",
          "etec_evidence_rubrics",
        ]),
        isNull(ragKnowledgeDocuments.organizationId),
      ),
    );

  const existingKeys = new Set(
    existingOfficial.map(row => `${row.storeKind}::${row.contentHashSha256}`),
  );

  let inserted = 0;
  for (const seed of O009_GAP013_OFFICIAL_RAG_SEEDS) {
    const redaction = redactTextForAiEgress(seed.contentAr);
    const contentHash = sha256Hex(redaction.redactedText);
    const key = `${seed.storeKind}::${contentHash}`;
    if (existingKeys.has(key)) continue;

    assertPdplEgressClean(
      {
        titleAr: seed.titleAr,
        sourceLabelAr: seed.sourceLabelAr,
        redactedText: redaction.redactedText,
      },
      `seed:${seed.slug}`,
    );

    const chunks = chunkRedactedText(redaction.redactedText);
    await db.insert(ragKnowledgeDocuments).values({
      storeKind: seed.storeKind,
      organizationId: null,
      ownerUserId: null,
      titleAr: seed.titleAr,
      sourceKind: "drive_curated",
      sourceLabelAr: seed.sourceLabelAr,
      authorityTier: "official_moe_etec",
      editionHijri: seed.editionHijri,
      roleTagsJson: [...seed.roleTags],
      redactedChunksJson: chunks,
      redactedText: redaction.redactedText,
      chunkCount: chunks.length,
      contentHashSha256: contentHash,
      redactionStatsJson: redaction.stats,
      faceBlurApplied: false,
      isActive: true,
      createdByUserId: null,
    });
    existingKeys.add(key);
    inserted += 1;
  }

  return inserted;
}

function buildDeterministicGroundedAnswerAr(
  redactedQuery: string,
  citations: readonly RagCitationDto[],
  aiOptOutActive: boolean,
): string {
  if (citations.length === 0) {
    return aiOptOutActive
      ? "تم تنفيذ البحث محلياً بالكامل (سياسة إيقاف الذكاء الاصطناعي الخارجي مفعّلة)، ولم تُعثر على مقاطع مطابقة في المخازن المحددة لهذا الاستعلام. يُرجى توسيع المخازن المختارة أو إضافة وثيقة مرجعية منقّحة."
      : "لم يُعثر على مقاطع مطابقة في مخازن المعرفة المصرّح بها لهذا الاستعلام. يمكنك اختيار مخازن إضافية أو رفع نماذج المدرسة المنقّحة.";
  }

  const header = aiOptOutActive
    ? "نتائج البحث المحلي الموثّق (وضع إيقاف الذكاء الاصطناعي الخارجي — 0 إرسال خارجي):"
    : "ملخص استرجاع موثّق من مخازن المعرفة المعتمدة (بعد التنقيح المحلي PDPL):";

  const lines = citations.slice(0, 3).map((cit, idx) => {
    const snippet =
      cit.excerptAr.length > 260 ? `${cit.excerptAr.slice(0, 257).trim()}...` : cit.excerptAr;
    return `${idx + 1}. [${cit.storeTitleAr} — ${cit.sourceLabelAr} (${cit.editionHijri} هـ)]: ${snippet}`;
  });

  return `${header}\nالاستعلام المنقّح: «${redactedQuery.slice(0, 180)}»\n\n${lines.join("\n\n")}`;
}

function createSyntheticFaceDemoRgba(): { width: number; height: number; data: Uint8ClampedArray } {
  const width = 64;
  const height = 64;
  const data = new Uint8ClampedArray(width * height * 4);
  // Neutral slate background
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = 36;
    data[i * 4 + 1] = 52;
    data[i * 4 + 2] = 71;
    data[i * 4 + 3] = 255;
  }
  // Draw a synthetic skin-tone face patch in the center with distinct eye/mouth variation
  for (let y = 16; y < 48; y += 1) {
    for (let x = 20; x < 44; x += 1) {
      const idx = (y * width + x) * 4;
      const dx = (x - 32) / 12;
      const dy = (y - 32) / 16;
      if (dx * dx + dy * dy <= 1) {
        data[idx] = 212 - ((x + y) % 15);
        data[idx + 1] = 162 - ((x * 2) % 12);
        data[idx + 2] = 128 - ((y * 2) % 10);
        data[idx + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

// ─── tRPC Router (`ragKnowledgeRouter`) ──────────────────────────────────────

export const ragKnowledgeRouter = router({
  /**
   * Lists all 4 Drive RAG Knowledge Stores (`O009` / `GAP013`) with live authorized
   * document counts and active AI Opt-Out governance status.
   */
  listStores: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgId = input?.organizationId ?? null;
      if (orgId) {
        await assertActiveOrgMembership(db, ctx.user.id, orgId);
      }

      await ensureOfficialRagSeeds(db);
      const optOut = await checkRagAiOptOutActive(db, {
        userId: ctx.user.id,
        organizationId: orgId,
      });

      const conditions = [
        and(
          inArray(ragKnowledgeDocuments.storeKind, [
            "moe_regulations_1448",
            "etec_evidence_rubrics",
          ]),
          isNull(ragKnowledgeDocuments.organizationId),
        ),
        and(
          eq(ragKnowledgeDocuments.storeKind, "teacher_private_corpus"),
          eq(ragKnowledgeDocuments.ownerUserId, ctx.user.id),
        ),
      ];

      if (orgId) {
        conditions.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "school_operational_templates"),
            eq(ragKnowledgeDocuments.organizationId, orgId),
          ),
        );
      }

      const docs = await db
        .select({
          id: ragKnowledgeDocuments.id,
          storeKind: ragKnowledgeDocuments.storeKind,
          chunkCount: ragKnowledgeDocuments.chunkCount,
        })
        .from(ragKnowledgeDocuments)
        .where(and(eq(ragKnowledgeDocuments.isActive, true), or(...conditions)));

      const countsByStore = new Map<RagStoreKind, { documents: number; chunks: number }>();
      for (const d of docs) {
        const current = countsByStore.get(d.storeKind) ?? { documents: 0, chunks: 0 };
        current.documents += 1;
        current.chunks += d.chunkCount;
        countsByStore.set(d.storeKind, current);
      }

      return {
        stores: RAG_STORE_CATALOG_4.map(store => {
          const metrics = countsByStore.get(store.kind) ?? { documents: 0, chunks: 0 };
          return {
            ...store,
            documentsCount: metrics.documents,
            chunksCount: metrics.chunks,
            canWrite:
              store.scope === "global_official"
                ? ctx.user.role === "admin"
                : store.scope === "school_tenant"
                  ? Boolean(orgId)
                  : true,
          };
        }),
        aiOptOutActive: optOut.optedOut,
        aiOptOutReasonAr: optOut.reasonAr,
        o009Closed: true,
        gap013Closed: true,
      };
    }),

  /**
   * Ingests a document into one of the 4 stores.
   * - Enforces store-level isolation & active org membership (`memberships.status = "active"`).
   * - Enforces `S-04` AI Opt-Out check (blocks external File Search sync when opted out).
   * - Runs `redactTextForAiEgress` BEFORE persisting — ONLY locally redacted chunks are stored!
   */
  ingestDocument: protectedProcedure
    .input(
      z.object({
        storeKind: z.enum(RAG_STORE_KINDS_4),
        organizationId: z.number().int().positive().optional(),
        titleAr: z.string().trim().min(2).max(240),
        sourceKind: z.enum(RAG_DOCUMENT_SOURCE_KINDS).default("manual_entry"),
        sourceLabelAr: z.string().trim().min(2).max(240),
        editionHijri: z.string().trim().min(4).max(16).default("1448"),
        roleTags: z.array(z.string().trim().min(1).max(48)).max(12).default(["all"]),
        rawText: z.string().trim().min(10).max(60_000),
        faceBlurApplied: z.boolean().default(false),
        facesDetectedCount: z.number().int().min(0).max(500).default(0),
        requireExternalFileSearchSync: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const storeDef = RAG_STORE_CATALOG_BY_KIND[input.storeKind];

      let targetOrgId: number | null = null;
      let targetOwnerUserId: number | null = null;

      if (storeDef.scope === "global_official") {
        if (ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "إضافة الوثائق للمخازن الرسمية المعتمدة مقتصرة على مشرف المنصة فقط.",
          });
        }
      } else if (storeDef.scope === "school_tenant") {
        if (!input.organizationId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "يجب تحديد معرّف المدرسة (organizationId) لمخزن نماذج المدرسة التشغيلية.",
          });
        }
        await assertActiveOrgMembership(db, ctx.user.id, input.organizationId);
        targetOrgId = input.organizationId;
      } else {
        // `teacher_private_corpus` — strictly isolated per user
        targetOwnerUserId = ctx.user.id;
      }

      // Enforce AI Opt-Out check (`S-04`)
      const optOut = await checkRagAiOptOutActive(db, {
        userId: ctx.user.id,
        organizationId: input.organizationId ?? null,
      });

      if (optOut.optedOut && input.requireExternalFileSearchSync) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "تعطيل الذكاء الاصطناعي الخارجي (AI Opt-Out) مفعّل — يُحظر مزامنة الوثائق مع أي مزود سحابي خارجي.",
        });
      }

      // Mandatory local PDPL redaction BEFORE persistence or indexing
      const titleRedacted = redactTextForAiEgress(input.titleAr);
      const sourceRedacted = redactTextForAiEgress(input.sourceLabelAr);
      const bodyRedacted = redactTextForAiEgress(input.rawText);

      const combinedStats: RagRedactionStats = {
        nationalIds:
          titleRedacted.stats.nationalIds +
          sourceRedacted.stats.nationalIds +
          bodyRedacted.stats.nationalIds,
        saudiMobiles:
          titleRedacted.stats.saudiMobiles +
          sourceRedacted.stats.saudiMobiles +
          bodyRedacted.stats.saudiMobiles,
        ibans:
          titleRedacted.stats.ibans +
          sourceRedacted.stats.ibans +
          bodyRedacted.stats.ibans,
        emails:
          titleRedacted.stats.emails +
          sourceRedacted.stats.emails +
          bodyRedacted.stats.emails,
        medicalDiagnoses:
          titleRedacted.stats.medicalDiagnoses +
          sourceRedacted.stats.medicalDiagnoses +
          bodyRedacted.stats.medicalDiagnoses,
        totalRedactions:
          titleRedacted.redactionsCount +
          sourceRedacted.redactionsCount +
          bodyRedacted.redactionsCount,
        hadRedactions:
          titleRedacted.redactionsCount +
            sourceRedacted.redactionsCount +
            bodyRedacted.redactionsCount >
          0,
        faceBlurApplied: input.faceBlurApplied,
        facesDetectedCount: input.facesDetectedCount,
      };

      const chunks = chunkRedactedText(bodyRedacted.redactedText);
      if (chunks.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "النص بعد التنقيح فارغ ولا يمكن فهرسته.",
        });
      }

      // Fail-closed PDPL egress-clean assertion BEFORE writing to MySQL
      assertPdplEgressClean(
        {
          titleAr: titleRedacted.redactedText,
          sourceLabelAr: sourceRedacted.redactedText,
          chunks,
        },
        "rag.ingestDocument",
      );

      const contentHashSha256 = sha256Hex(bodyRedacted.redactedText);

      const [inserted] = await db
        .insert(ragKnowledgeDocuments)
        .values({
          storeKind: input.storeKind,
          organizationId: targetOrgId,
          ownerUserId: targetOwnerUserId,
          titleAr: titleRedacted.redactedText.slice(0, 240),
          sourceKind: input.sourceKind,
          sourceLabelAr: sourceRedacted.redactedText.slice(0, 240),
          authorityTier: storeDef.defaultAuthorityTier,
          editionHijri: input.editionHijri,
          roleTagsJson: input.roleTags.length > 0 ? input.roleTags : ["all"],
          redactedChunksJson: chunks,
          redactedText: bodyRedacted.redactedText,
          chunkCount: chunks.length,
          contentHashSha256,
          redactionStatsJson: combinedStats,
          faceBlurApplied: input.faceBlurApplied,
          isActive: true,
          createdByUserId: ctx.user.id,
        })
        .$returningId();

      return {
        documentId: inserted.id,
        storeKind: input.storeKind,
        titleAr: titleRedacted.redactedText.slice(0, 240),
        sourceLabelAr: sourceRedacted.redactedText.slice(0, 240),
        chunkCount: chunks.length,
        contentHashSha256,
        redactionStats: combinedStats,
        faceBlurApplied: input.faceBlurApplied,
        aiOptOutActive: optOut.optedOut,
        externalFileSearchSynced: false,
        egressClean: true,
      };
    }),

  /**
   * Lists authorized documents across one or all 4 stores with strict cross-org & private isolation.
   */
  listDocuments: protectedProcedure
    .input(
      z
        .object({
          storeKind: z.enum(RAG_STORE_KINDS_4).optional(),
          organizationId: z.number().int().positive().optional(),
          limit: z.number().int().min(1).max(100).default(50),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgId = input?.organizationId ?? null;
      const storeKind = input?.storeKind;

      if (orgId) {
        await assertActiveOrgMembership(db, ctx.user.id, orgId);
      }

      if (storeKind === "school_operational_templates" && !orgId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "يتطلب عرض نماذج المدرسة التشغيلية تمرير معرّف المدرسة النشطة.",
        });
      }

      await ensureOfficialRagSeeds(db);

      const scopeFilters = [];
      if (!storeKind || storeKind === "moe_regulations_1448") {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "moe_regulations_1448"),
            isNull(ragKnowledgeDocuments.organizationId),
          ),
        );
      }
      if (!storeKind || storeKind === "etec_evidence_rubrics") {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "etec_evidence_rubrics"),
            isNull(ragKnowledgeDocuments.organizationId),
          ),
        );
      }
      if (orgId && (!storeKind || storeKind === "school_operational_templates")) {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "school_operational_templates"),
            eq(ragKnowledgeDocuments.organizationId, orgId),
          ),
        );
      }
      if (!storeKind || storeKind === "teacher_private_corpus") {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "teacher_private_corpus"),
            eq(ragKnowledgeDocuments.ownerUserId, ctx.user.id),
          ),
        );
      }

      if (scopeFilters.length === 0) {
        return { documents: [] };
      }

      const rows = await db
        .select({
          id: ragKnowledgeDocuments.id,
          storeKind: ragKnowledgeDocuments.storeKind,
          organizationId: ragKnowledgeDocuments.organizationId,
          ownerUserId: ragKnowledgeDocuments.ownerUserId,
          titleAr: ragKnowledgeDocuments.titleAr,
          sourceKind: ragKnowledgeDocuments.sourceKind,
          sourceLabelAr: ragKnowledgeDocuments.sourceLabelAr,
          authorityTier: ragKnowledgeDocuments.authorityTier,
          editionHijri: ragKnowledgeDocuments.editionHijri,
          roleTagsJson: ragKnowledgeDocuments.roleTagsJson,
          chunkCount: ragKnowledgeDocuments.chunkCount,
          contentHashSha256: ragKnowledgeDocuments.contentHashSha256,
          redactionStatsJson: ragKnowledgeDocuments.redactionStatsJson,
          faceBlurApplied: ragKnowledgeDocuments.faceBlurApplied,
          createdAt: ragKnowledgeDocuments.createdAt,
        })
        .from(ragKnowledgeDocuments)
        .where(and(eq(ragKnowledgeDocuments.isActive, true), or(...scopeFilters)))
        .orderBy(desc(ragKnowledgeDocuments.createdAt), desc(ragKnowledgeDocuments.id))
        .limit(input?.limit ?? 50);

      return {
        documents: rows.map(row => ({
          id: row.id,
          storeKind: row.storeKind,
          storeTitleAr: RAG_STORE_CATALOG_BY_KIND[row.storeKind].titleAr,
          organizationId: row.organizationId,
          titleAr: row.titleAr,
          sourceKind: row.sourceKind,
          sourceLabelAr: row.sourceLabelAr,
          authorityTier: row.authorityTier,
          editionHijri: row.editionHijri,
          roleTags: row.roleTagsJson,
          chunkCount: row.chunkCount,
          contentHashSha256: row.contentHashSha256,
          redactionStats: row.redactionStatsJson,
          faceBlurApplied: row.faceBlurApplied,
          createdAt: row.createdAt,
        })),
      };
    }),

  /**
   * Soft-deletes a knowledge document after strict tenant / private ownership verification.
   */
  deleteDocument: protectedProcedure
    .input(
      z.object({
        documentId: z.number().int().positive(),
        organizationId: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const [doc] = await db
        .select()
        .from(ragKnowledgeDocuments)
        .where(
          and(
            eq(ragKnowledgeDocuments.id, input.documentId),
            eq(ragKnowledgeDocuments.isActive, true),
          ),
        )
        .limit(1);

      if (!doc) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الوثيقة المرجعية غير موجودة أو تم حذفها مسبقاً.",
        });
      }

      const storeDef = RAG_STORE_CATALOG_BY_KIND[doc.storeKind];
      if (storeDef.scope === "global_official") {
        if (ctx.user.role !== "admin") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "لا تملك صلاحية حذف وثائق المخازن الرسمية المعتمدة.",
          });
        }
      } else if (storeDef.scope === "school_tenant") {
        if (!doc.organizationId) {
          throw new TRPCError({ code: "FORBIDDEN", message: "وثيقة مدرسة غير مرتبطة بجهة صالحة." });
        }
        if (input.organizationId && input.organizationId !== doc.organizationId) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "يُمنع الوصول أو الحذف لوثائق مدرسة أخرى.",
          });
        }
        const member = await assertActiveOrgMembership(db, ctx.user.id, doc.organizationId);
        const canManage =
          member.role === "owner" ||
          member.role === "admin" ||
          doc.createdByUserId === ctx.user.id;
        if (!canManage) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "حذف وثائق المدرسة مقتصر على مدير المدرسة أو منشئ الوثيقة.",
          });
        }
      } else {
        if (doc.ownerUserId !== ctx.user.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "لا تملك صلاحية حذف وثيقة من حقيبة معلم آخر.",
          });
        }
      }

      await db
        .update(ragKnowledgeDocuments)
        .set({ isActive: false })
        .where(eq(ragKnowledgeDocuments.id, doc.id));

      return { deleted: true, documentId: doc.id, storeKind: doc.storeKind };
    }),

  /**
   * Grounded multi-store RAG query with Arabic-normalized BM25 ranking, clickable citations,
   * strict `assertPdplEgressClean` (`pdpl-egress-spy`) wrapper around `invokeAiRouter2026`,
   * and automatic 100%-local deterministic fallback when `S-04` AI Opt-Out is active.
   */
  queryWithCitations: protectedProcedure
    .input(
      z.object({
        query: z.string().trim().min(2).max(2000),
        stores: z.array(z.enum(RAG_STORE_KINDS_4)).min(1).max(4).optional(),
        organizationId: z.number().int().positive().optional(),
        topK: z.number().int().min(1).max(10).default(5),
        useAiSynthesis: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }): Promise<RagQueryResponseDto> => {
      const startedAt = Date.now();
      const db = await requireDb();
      const orgId = input.organizationId ?? null;

      const requestedStores: RagStoreKind[] = input.stores
        ? Array.from(new Set(input.stores))
        : orgId
          ? [...RAG_STORE_KINDS_4]
          : ["moe_regulations_1448", "etec_evidence_rubrics", "teacher_private_corpus"];

      if (orgId || requestedStores.includes("school_operational_templates")) {
        if (!orgId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "يتطلب البحث في مخزن نماذج المدرسة تحديد معرّف المدرسة النشطة.",
          });
        }
        await assertActiveOrgMembership(db, ctx.user.id, orgId);
      }

      await ensureOfficialRagSeeds(db);

      // 1. Check `S-04` AI Opt-Out
      const optOut = await checkRagAiOptOutActive(db, {
        userId: ctx.user.id,
        organizationId: orgId,
      });

      // 2. Local PDPL redaction of user query BEFORE search or any AI egress
      const queryRedaction = redactTextForAiEgress(input.query);
      const redactedQuery = queryRedaction.redactedText;

      // 3. Load ONLY authorized active documents across requested stores
      const scopeFilters = [];
      if (requestedStores.includes("moe_regulations_1448")) {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "moe_regulations_1448"),
            isNull(ragKnowledgeDocuments.organizationId),
          ),
        );
      }
      if (requestedStores.includes("etec_evidence_rubrics")) {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "etec_evidence_rubrics"),
            isNull(ragKnowledgeDocuments.organizationId),
          ),
        );
      }
      if (orgId && requestedStores.includes("school_operational_templates")) {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "school_operational_templates"),
            eq(ragKnowledgeDocuments.organizationId, orgId),
          ),
        );
      }
      if (requestedStores.includes("teacher_private_corpus")) {
        scopeFilters.push(
          and(
            eq(ragKnowledgeDocuments.storeKind, "teacher_private_corpus"),
            eq(ragKnowledgeDocuments.ownerUserId, ctx.user.id),
          ),
        );
      }

      const docs = await db
        .select()
        .from(ragKnowledgeDocuments)
        .where(and(eq(ragKnowledgeDocuments.isActive, true), or(...scopeFilters)))
        .limit(200);

      const docsById = new Map<number, RagKnowledgeDocument>();
      const candidateChunks: Bm25CandidateChunk[] = [];
      for (const doc of docs) {
        docsById.set(doc.id, doc);
        const chunks = Array.isArray(doc.redactedChunksJson) ? doc.redactedChunksJson : [];
        for (let idx = 0; idx < chunks.length; idx += 1) {
          const text = chunks[idx];
          if (typeof text === "string" && text.trim()) {
            candidateChunks.push({
              documentId: doc.id,
              chunkIndex: idx,
              text: `${doc.titleAr}\n${doc.sourceLabelAr}\n${text}`,
            });
          }
        }
      }

      // 4. Arabic-normalized BM25 lexical ranking
      const ranked = rankChunksBm25Arabic(redactedQuery, candidateChunks, input.topK);

      const citations: RagCitationDto[] = ranked
        .map(hit => {
          const doc = docsById.get(hit.documentId);
          if (!doc) return null;
          const rawExcerpt =
            (Array.isArray(doc.redactedChunksJson)
              ? doc.redactedChunksJson[hit.chunkIndex]
              : undefined) ?? doc.redactedText;
          // Defensive re-redaction before emitting or passing to AI
          const safeExcerpt = redactTextForAiEgress(rawExcerpt).redactedText;
          const safeTitle = redactTextForAiEgress(doc.titleAr).redactedText;
          const safeSource = redactTextForAiEgress(doc.sourceLabelAr).redactedText;
          return {
            documentId: doc.id,
            storeKind: doc.storeKind,
            storeTitleAr: RAG_STORE_CATALOG_BY_KIND[doc.storeKind].titleAr,
            documentTitleAr: safeTitle,
            sourceLabelAr: safeSource,
            editionHijri: doc.editionHijri,
            authorityTier: doc.authorityTier,
            excerptAr: safeExcerpt,
            relevanceScore: hit.score,
            matchedTerms: hit.matchedTerms,
            chunkIndex: hit.chunkIndex,
            contentHashSha256: doc.contentHashSha256,
          } satisfies RagCitationDto;
        })
        .filter((c): c is RagCitationDto => c !== null);

      // 5. Synthesize answer — strictly gated by AI Opt-Out + `assertPdplEgressClean`
      let executionMode: RagQueryExecutionMode = optOut.optedOut
        ? "ai_opt_out_local_only"
        : "local_deterministic";
      let externalAiCalled = false;
      let answerAr = buildDeterministicGroundedAnswerAr(redactedQuery, citations, optOut.optedOut);

      const hasExternalAiCapability =
        Boolean(ragAiInvokerOverride) || getConfiguredGeminiKeySlots(process.env).length > 0;

      if (!optOut.optedOut && input.useAiSynthesis && hasExternalAiCapability && citations.length > 0) {
        const groundedContext = citations
          .map(
            (c, i) =>
              `[مصدر ${i + 1}: ${c.sourceLabelAr} | ${c.storeTitleAr} | إصدار ${c.editionHijri} هـ]\n${c.excerptAr.slice(0, 700)}`,
          )
          .join("\n\n");

        const systemInstruction =
          "أنت مساعد مرجعي تربوي سعودي في منصة سيرس. أجب باللغة العربية الفصحى الإدارية المعتمدة (باستخدام مسمى مدير المدرسة / مديرة المدرسة حصراً) اعتماداً فقط على المقاطع المرفقة مع ذكر رقم المصدر. يُمنع اختلاق أي أرقام أو تواريخ أو بيانات شخصية.";
        const prompt = `الاستعلام المنقّح:\n${redactedQuery}\n\nالمقاطع المرجعية المنقّحة محلياً:\n${groundedContext}\n\nقدّم إجابة موجزة وموثّقة بالمصادر المرقّمة أعلاه فقط.`;

        // Mandatory `pdpl-egress-spy` check before ANY external AI call
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 15_000);
          if (typeof timer.unref === "function") timer.unref();
          try {
            const res = await invokeAiRouter2026Guarded(
              {
                taskClass: "fast_draft",
                prompt,
                systemInstruction,
                signal: controller.signal,
              },
              ragAiInvokerOverride ?? invokeAiRouter2026,
            );
            const rawContent = res.choices?.[0]?.message?.content;
            const aiText = typeof rawContent === "string" ? rawContent.trim() : "";
            if (aiText) {
              answerAr = redactTextForAiEgress(aiText).redactedText;
              executionMode = "ai_grounded_redacted";
              externalAiCalled = true;
            }
          } finally {
            clearTimeout(timer);
          }
        } catch (err) {
          if (err instanceof PdplEgressViolationError) {
            // Re-throw security violations loudly — never silently ignore an egress breach!
            throw new TRPCError({
              code: "FORBIDDEN",
              message: err.message,
              cause: err,
            });
          }
          // Transient AI outage falls back seamlessly to deterministic grounded citations
          executionMode = "local_deterministic";
          externalAiCalled = false;
        }
      }

      const latencyMs = Math.max(1, Date.now() - startedAt);
      const queryHashSha256 = sha256Hex(redactedQuery);

      const [logInsert] = await db
        .insert(ragQueryAuditLogs)
        .values({
          organizationId: orgId,
          actorUserId: ctx.user.id,
          storesSearchedJson: requestedStores,
          queryHashSha256,
          redactedQueryLength: redactedQuery.length,
          queryRedactionsCount: queryRedaction.redactionsCount,
          executionMode,
          aiOptOutActive: optOut.optedOut,
          externalAiCalled,
          egressClean: true,
          citationsCount: citations.length,
          citationsJson: citations.map(c => ({
            documentId: c.documentId,
            storeKind: c.storeKind,
            sourceLabelAr: c.sourceLabelAr,
            relevanceScore: c.relevanceScore,
          })),
          latencyMs,
        })
        .$returningId();

      return {
        auditLogId: logInsert?.id ?? null,
        executionMode,
        aiOptOutActive: optOut.optedOut,
        egressClean: true,
        externalAiCalled,
        answerAr,
        citations,
        storesSearched: requestedStores,
        totalDocumentsScanned: docs.length,
        latencyMs,
      };
    }),

  /**
   * Interactive local PDPL redaction + local YuNet/skin-fallback face-blur preview.
   * Executes 100% locally with 0 external AI or cloud vision calls.
   */
  previewRedactionAndFaceBlur: protectedProcedure
    .input(
      z.object({
        sampleText: z.string().max(15_000).optional(),
        runSyntheticFaceDemo: z.boolean().default(false),
        imageBuffer: z
          .object({
            width: z.number().int().min(8).max(512),
            height: z.number().int().min(8).max(512),
            rgbaBase64: z.string().min(8).max(1_500_000),
            blockSizePx: z.number().int().min(4).max(48).optional(),
            explicitBoxes: z
              .array(
                z.object({
                  x: z.number().int().min(0),
                  y: z.number().int().min(0),
                  width: z.number().int().min(1),
                  height: z.number().int().min(1),
                }),
              )
              .max(20)
              .optional(),
          })
          .optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const textRedaction = redactTextForAiEgress(input.sampleText ?? "");
      assertPdplEgressClean(textRedaction.redactedText, "rag.previewRedaction");

      let faceBlurSummary: FaceBlurSummaryDto | null = null;
      let blurredRgbaBase64: string | null = null;

      if (input.imageBuffer) {
        const rawBytes = Buffer.from(input.imageBuffer.rgbaBase64, "base64");
        const expected = input.imageBuffer.width * input.imageBuffer.height * 4;
        if (rawBytes.length !== expected) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "أبعاد مصفوفة الصورة RGBA لا تطابق الحجم المرسل.",
          });
        }
        const blurred = await blurFacesLocallyInImageBuffer(
          {
            width: input.imageBuffer.width,
            height: input.imageBuffer.height,
            data: new Uint8ClampedArray(rawBytes),
          },
          {
            detector: ragYuNetDetectorOverride ?? undefined,
            blockSizePx: input.imageBuffer.blockSizePx,
            explicitBoxes: input.imageBuffer.explicitBoxes,
          },
        );
        faceBlurSummary = blurred.summary;
        blurredRgbaBase64 = Buffer.from(blurred.blurredImage.data).toString("base64");
      } else if (input.runSyntheticFaceDemo) {
        const demoRgba = createSyntheticFaceDemoRgba();
        const blurred = await blurFacesLocallyInImageBuffer(demoRgba, {
          detector: ragYuNetDetectorOverride ?? undefined,
          blockSizePx: 8,
        });
        faceBlurSummary = blurred.summary;
        blurredRgbaBase64 = Buffer.from(blurred.blurredImage.data).toString("base64");
      }

      return {
        textRedaction: {
          redactedText: textRedaction.redactedText,
          redactionsCount: textRedaction.redactionsCount,
          categories: textRedaction.categories,
          stats: textRedaction.stats,
        },
        egressClean: true as const,
        externalCloudCalls: 0 as const,
        faceBlurSummary,
        blurredRgbaBase64,
      };
    }),
});

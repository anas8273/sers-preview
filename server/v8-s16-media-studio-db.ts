/**
 * SERS v8.3-S16 — Gemini Media Studio Database & Atomic Credit Ledger Engine
 *
 * Security & Reliability Invariants:
 * 1. Strict user & active organization membership scoping (`memberships.status = "active"`).
 *    Zero cross-user and zero cross-org IDOR across wallets, ledger entries, and generation jobs.
 * 2. Two-Phase Atomic Credit Reservation + Guaranteed 100% Auto-Refund:
 *    - Phase 1 (`db.transaction` + InnoDB `.for("update")`): verify `balanceCredits >= cost`
 *      (else 409 CONFLICT without debiting), reserve credits, insert `reserve:<jobId>` ledger row
 *      and `reserved` job row.
 *    - Phase 2 (outside transaction): run `executeGeminiMediaGeneration(...)` resolving BYOG key
 *      (S14 `user_byog_keys`) -> `ENV.geminiApiKey` -> deterministic sandbox.
 *    - Phase 3 (`db.transaction` + InnoDB `.for("update")`):
 *      - On success: commit `reservedCredits -= cost`, `lifetimeDebitedCredits += cost`, write
 *        `commit:<jobId>` ledger row, persist sanitized output + 24h raw audio purge timestamp.
 *      - On provider failure: restore `balanceCredits += cost`, `reservedCredits -= cost`,
 *        `lifetimeRefundedCredits += cost`, write `refund:<jobId>` ledger row, mark job `failed_refunded`.
 * 3. Teacher Review Gate (`approveMediaJobForUser`) required before publishing to Shared Library (412).
 * 4. Shared Community Library (`creditCost = 0`): auto-seeds 6 Saudi K-12 assets idempotently,
 *    scrubs all text/payload fields via `scrubMediaTextPii` on publish, and clones on reuse at 0 credits.
 */

import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import {
  mediaCreditAccounts,
  mediaCreditLedger,
  mediaGenerationJobs,
  sharedMediaLibrary,
  type MediaCreditAccount,
  type MediaCreditLedgerRow,
  type MediaGenerationJob,
  type SharedMediaLibraryRow,
} from "../drizzle/v8-s16-media-studio";
import {
  MEDIA_CREDIT_COSTS,
  MEDIA_KIND_LABELS_AR,
  MEDIA_PROVIDER_MODELS,
  MEDIA_STUDIO_TOOLS,
  SAUDI_K12_GRADE_BANDS_AR,
  SAUDI_K12_SUBJECTS_AR,
  SERS_MEDIA_MAX_TOPUP_CREDITS,
  SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
  SERS_MEDIA_STARTER_CREDITS,
  SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE,
  SHARED_COMMUNITY_MEDIA_SEEDS,
  type MediaCreditLedgerEntryDto,
  type MediaCreditWalletDto,
  type MediaGenerationJobDto,
  type MediaKind,
  type MediaOutputPayload,
  type MediaSimulateFailureCode,
  type MediaSpeakerMode,
  type MediaStudioConfigDto,
  type SharedMediaLibraryAssetDto,
} from "../shared/v8-s16-media-studio-contracts";
import { ENV } from "./_core/env";
import { getDb } from "./db";
import { resolveByogGeminiKey } from "./v8-platform-infra-router";
import {
  executeGeminiMediaGeneration,
  scrubMediaTextPii,
} from "./v8-s16-gemini-media-adapter";

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type TxInstance = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type QueryableDb = DbInstance | TxInstance;

const ORG_ADMIN_ROLES = new Set([
  "owner",
  "admin",
  "principal",
  "vice_principal",
]);

// ─── Helpers & Guards ────────────────────────────────────────────────────────

export async function requireMediaStudioDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً.",
    });
  }
  return db;
}

function normalizeOrgScope(organizationId?: number | null): number {
  if (
    typeof organizationId === "number" &&
    Number.isInteger(organizationId) &&
    organizationId > 0
  ) {
    return organizationId;
  }
  return 0;
}

function extractInsertId(result: unknown): number {
  const row = Array.isArray(result) ? result[0] : result;
  const insertId = Number(
    (row as { insertId?: number } | undefined)?.insertId ?? 0,
  );
  if (!Number.isInteger(insertId) || insertId <= 0) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر استخراج المعرّف الجديد من قاعدة البيانات.",
    });
  }
  return insertId;
}

function isMysqlDuplicateError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const rec = error as { code?: unknown; errno?: unknown; cause?: unknown };
  if (rec.code === "ER_DUP_ENTRY" || rec.errno === 1062) return true;
  if (rec.cause && typeof rec.cause === "object") {
    const causeRec = rec.cause as { code?: unknown; errno?: unknown };
    if (causeRec.code === "ER_DUP_ENTRY" || causeRec.errno === 1062) return true;
  }
  return false;
}

interface ProviderErrorLike {
  code: string;
  messageAr: string;
}

function extractProviderError(error: unknown): ProviderErrorLike {
  if (error && typeof error === "object") {
    const rec = error as {
      code?: unknown;
      messageAr?: unknown;
      message?: unknown;
    };
    const code =
      typeof rec.code === "string" && rec.code.trim().length > 0
        ? rec.code.trim().slice(0, 64)
        : "provider_execution_failed";
    const messageAr =
      typeof rec.messageAr === "string" && rec.messageAr.trim().length > 0
        ? rec.messageAr.trim().slice(0, 255)
        : "تعذر إتمام التوليد لدى المزوّد وتم استرداد كامل الرصيد المحجوز آلياً.";
    return { code, messageAr };
  }
  return {
    code: "provider_execution_failed",
    messageAr:
      "تعذر إتمام التوليد لدى المزوّد وتم استرداد كامل الرصيد المحجوز آلياً.",
  };
}

export async function assertMediaOrgMembership(
  db: QueryableDb,
  userId: number,
  organizationId: number,
): Promise<{ organizationName: string; role: string }> {
  const rows = await db
    .select({
      membershipId: memberships.id,
      role: memberships.role,
      organizationName: organizations.name,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "الوصول محصور بالأعضاء النشطين في المدرسة المحددة فقط.",
    });
  }

  return {
    organizationName: match.organizationName,
    role: match.role,
  };
}

async function recordMediaAudit(
  db: QueryableDb,
  input: {
    actorUserId: number;
    action: string;
    resourceType: string;
    resourceId?: string | number;
    metadata?: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId:
        input.resourceId === undefined ? null : String(input.resourceId),
      portfolioId: null,
      metadata: input.metadata ?? null,
    });
  } catch {
    // Audit logging must never break primary atomic credit operations
  }
}

// ─── DTO Mappers ─────────────────────────────────────────────────────────────

function toWalletDto(row: MediaCreditAccount): MediaCreditWalletDto {
  return {
    id: row.id,
    userId: row.userId,
    organizationId: row.organizationId,
    balanceCredits: row.balanceCredits,
    reservedCredits: row.reservedCredits,
    lifetimeDebitedCredits: row.lifetimeDebitedCredits,
    lifetimeRefundedCredits: row.lifetimeRefundedCredits,
    updatedAtIso:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : new Date(row.updatedAt).toISOString(),
  };
}

function toLedgerDto(row: MediaCreditLedgerRow): MediaCreditLedgerEntryDto {
  return {
    id: row.id,
    accountId: row.accountId,
    jobId: row.jobId ?? null,
    entryType: row.entryType,
    amountCredits: row.amountCredits,
    balanceAfter: row.balanceAfter,
    reservedAfter: row.reservedAfter,
    reasonAr: row.reasonAr,
    idempotencyKey: row.idempotencyKey,
    createdAtIso:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : new Date(row.createdAt).toISOString(),
  };
}

function toJobDto(row: MediaGenerationJob): MediaGenerationJobDto {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    organizationId: row.organizationId ?? null,
    accountId: row.accountId,
    mediaKind: row.mediaKind,
    providerModel: row.providerModel,
    executionMode: row.executionMode,
    promptRedactedAr: row.promptRedactedAr,
    subjectAr: row.subjectAr,
    gradeBandAr: row.gradeBandAr,
    creditCost: row.creditCost,
    status: row.status,
    piiRedactedCount: row.piiRedactedCount,
    pedagogicalGateScore: row.pedagogicalGateScore,
    outputPayload: row.outputPayloadJson ?? null,
    failureCode: row.failureCode ?? null,
    failureMessageAr: row.failureMessageAr ?? null,
    teacherApproved: row.teacherApproved,
    rawAudioExpiresAtIso: row.rawAudioExpiresAt
      ? (row.rawAudioExpiresAt instanceof Date
          ? row.rawAudioExpiresAt
          : new Date(row.rawAudioExpiresAt)
        ).toISOString()
      : null,
    createdAtIso:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : new Date(row.createdAt).toISOString(),
    updatedAtIso:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : new Date(row.updatedAt).toISOString(),
  };
}

function toSharedAssetDto(
  row: SharedMediaLibraryRow,
): SharedMediaLibraryAssetDto {
  return {
    id: row.id,
    sourceJobId: row.sourceJobId ?? null,
    contributorUserId: row.contributorUserId ?? null,
    seedKey: row.seedKey ?? null,
    mediaKind: row.mediaKind,
    titleAr: row.titleAr,
    subjectAr: row.subjectAr,
    gradeBandAr: row.gradeBandAr,
    tags: Array.isArray(row.tagsJson) ? row.tagsJson : [],
    sanitizedPayload: row.sanitizedPayloadJson,
    piiScrubbedVerified: row.piiScrubbedVerified,
    moderationStatus: row.moderationStatus,
    reuseCount: row.reuseCount,
    upvotesCount: row.upvotesCount,
    creditCost: row.creditCost,
    createdAtIso:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : new Date(row.createdAt).toISOString(),
    updatedAtIso:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : new Date(row.updatedAt).toISOString(),
  };
}

// ─── Deep Payload PII Scrubber for Shared Community Library ──────────────────

export function scrubOutputPayloadPii(payload: MediaOutputPayload): {
  sanitized: MediaOutputPayload;
  totalRedactedCount: number;
  categories: string[];
} {
  let totalRedactedCount = 0;
  const categorySet = new Set<string>();

  const cleanStr = (value: string): string => {
    const res = scrubMediaTextPii(value);
    totalRedactedCount += res.redactedCount;
    for (const cat of res.categories) {
      categorySet.add(cat);
    }
    return res.cleaned;
  };

  switch (payload.kind) {
    case "svg_infographic": {
      const sanitized: MediaOutputPayload = {
        kind: "svg_infographic",
        svgMarkup: cleanStr(payload.svgMarkup),
        editableLayers: payload.editableLayers.map((layer) => ({
          id: layer.id,
          labelAr: cleanStr(layer.labelAr),
          textAr: cleanStr(layer.textAr),
        })),
        width: payload.width,
        height: payload.height,
      };
      return {
        sanitized,
        totalRedactedCount,
        categories: Array.from(categorySet),
      };
    }

    case "video_clip_10s": {
      const sanitized: MediaOutputPayload = {
        kind: "video_clip_10s",
        durationSeconds: payload.durationSeconds,
        resolution: payload.resolution,
        scenes: payload.scenes.map((scene) => ({
          index: scene.index,
          startSec: scene.startSec,
          endSec: scene.endSec,
          visualPromptEn: cleanStr(scene.visualPromptEn),
          captionAr: cleanStr(scene.captionAr),
          svgFrameMarkup: cleanStr(scene.svgFrameMarkup),
        })),
        webvttAr: cleanStr(payload.webvttAr),
      };
      return {
        sanitized,
        totalRedactedCount,
        categories: Array.from(categorySet),
      };
    }

    case "arabic_tts": {
      const sanitized: MediaOutputPayload = {
        kind: "arabic_tts",
        voiceLabelAr: cleanStr(payload.voiceLabelAr),
        speakerMode: payload.speakerMode,
        durationSeconds: payload.durationSeconds,
        scriptAr: cleanStr(payload.scriptAr),
        audioDataUri: payload.audioDataUri,
        mimeType: payload.mimeType,
      };
      return {
        sanitized,
        totalRedactedCount,
        categories: Array.from(categorySet),
      };
    }

    case "lesson_transcribe": {
      const sanitized: MediaOutputPayload = {
        kind: "lesson_transcribe",
        transcriptAr: cleanStr(payload.transcriptAr),
        teacherSummaryAr: cleanStr(payload.teacherSummaryAr),
        parentSummary60sAr: cleanStr(payload.parentSummary60sAr),
        vocabularyMatchedAr: payload.vocabularyMatchedAr.map((v) =>
          cleanStr(v),
        ),
        exitTicketQuestionsAr: payload.exitTicketQuestionsAr.map((q) => ({
          questionAr: cleanStr(q.questionAr),
          optionsAr: [
            cleanStr(q.optionsAr[0]),
            cleanStr(q.optionsAr[1]),
            cleanStr(q.optionsAr[2]),
            cleanStr(q.optionsAr[3]),
          ],
          correctIndex: q.correctIndex,
        })),
        rawAudioPurgeNoticeAr: cleanStr(payload.rawAudioPurgeNoticeAr),
      };
      return {
        sanitized,
        totalRedactedCount,
        categories: Array.from(categorySet),
      };
    }
  }
}

// ─── Wallet Initialization (Concurrency-Safe) ────────────────────────────────

/**
 * Ensures the wallet row and its initial starter grant ledger entry exist
 * idempotently BEFORE entering row-locked transactions, preventing InnoDB
 * gap-lock deadlocks under concurrent requests.
 */
export async function ensureMediaCreditAccount(
  db: DbInstance,
  input: { userId: number; organizationId?: number | null },
): Promise<MediaCreditAccount> {
  const orgScope = normalizeOrgScope(input.organizationId);

  const [existing] = await db
    .select()
    .from(mediaCreditAccounts)
    .where(
      and(
        eq(mediaCreditAccounts.userId, input.userId),
        eq(mediaCreditAccounts.organizationId, orgScope),
      ),
    )
    .limit(1);

  if (existing) {
    return existing;
  }

  // Idempotent insert (no-op on duplicate key under concurrency)
  await db
    .insert(mediaCreditAccounts)
    .values({
      userId: input.userId,
      organizationId: orgScope,
      balanceCredits: SERS_MEDIA_STARTER_CREDITS,
      reservedCredits: 0,
      lifetimeDebitedCredits: 0,
      lifetimeRefundedCredits: 0,
    })
    .onDuplicateKeyUpdate({
      set: {
        id: sql`${mediaCreditAccounts.id}`,
      },
    });

  const [wallet] = await db
    .select()
    .from(mediaCreditAccounts)
    .where(
      and(
        eq(mediaCreditAccounts.userId, input.userId),
        eq(mediaCreditAccounts.organizationId, orgScope),
      ),
    )
    .limit(1);

  if (!wallet) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر تهيئة محفظة نقاط استوديو الوسائط.",
    });
  }

  // Ensure initial starter grant entry exists in immutable ledger (idempotent)
  await db
    .insert(mediaCreditLedger)
    .values({
      accountId: wallet.id,
      jobId: null,
      entryType: "grant",
      amountCredits: SERS_MEDIA_STARTER_CREDITS,
      balanceAfter: SERS_MEDIA_STARTER_CREDITS,
      reservedAfter: 0,
      reasonAr: "منحة رصيد ترحيبية لاستوديو وسائط Gemini التعليمي",
      idempotencyKey: `grant:init:${wallet.id}`,
    })
    .onDuplicateKeyUpdate({
      set: {
        id: sql`${mediaCreditLedger.id}`,
      },
    });

  return wallet;
}

// ─── 1. Studio Config & BYOG Status ──────────────────────────────────────────

export async function getStudioConfigForUser(input: {
  userId: number;
  organizationId?: number | null;
}): Promise<MediaStudioConfigDto> {
  const db = await requireMediaStudioDb();
  if (input.organizationId) {
    await assertMediaOrgMembership(db, input.userId, input.organizationId);
  }

  let hasPersonalByogKey = false;
  let hasOrganizationByogKey = false;

  try {
    const personal = await resolveByogGeminiKey(db, {
      userId: input.userId,
      organizationId: null,
    });
    hasPersonalByogKey = Boolean(personal?.apiKey);
  } catch {
    hasPersonalByogKey = false;
  }

  if (input.organizationId) {
    try {
      const orgKey = await resolveByogGeminiKey(db, {
        userId: null,
        organizationId: input.organizationId,
      });
      hasOrganizationByogKey = Boolean(orgKey?.apiKey);
    } catch {
      hasOrganizationByogKey = false;
    }
  }

  const hasPlatformGeminiKey = Boolean(
    (process.env.GEMINI_API_KEY ?? ENV.geminiApiKey ?? "").trim(),
  );

  let activeSourceLabelAr = "وضع التوليد الحتمي الآمن (بدون مفتاح خارجي)";
  if (hasPersonalByogKey) {
    activeSourceLabelAr = "مفتاح Gemini الشخصي (BYOG)";
  } else if (hasOrganizationByogKey) {
    activeSourceLabelAr = "مفتاح Gemini المدرسي (BYOG)";
  } else if (hasPlatformGeminiKey) {
    activeSourceLabelAr = "مفتاح منصة SERS المدفوع (Gemini Paid-Tier)";
  }

  return {
    tools: [...MEDIA_STUDIO_TOOLS],
    creditCosts: { ...MEDIA_CREDIT_COSTS },
    providerModels: { ...MEDIA_PROVIDER_MODELS },
    starterCredits: SERS_MEDIA_STARTER_CREDITS,
    rawAudioRetentionHours: SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS,
    maxTopUpCredits: SERS_MEDIA_MAX_TOPUP_CREDITS,
    zeroBakedTextDirective: SERS_MEDIA_ZERO_BAKED_TEXT_DIRECTIVE,
    allowFailureSimulation: process.env.NODE_ENV !== "production",
    subjectsAr: [...SAUDI_K12_SUBJECTS_AR],
    gradeBandsAr: [...SAUDI_K12_GRADE_BANDS_AR],
    byogStatus: {
      hasPersonalByogKey,
      hasOrganizationByogKey,
      hasPlatformGeminiKey,
      activeSourceLabelAr,
    },
  };
}

// ─── 2. Wallet & Ledger Read + Bounded Top-Up ────────────────────────────────

export async function getWalletAndLedgerForUser(input: {
  userId: number;
  organizationId?: number | null;
  limit?: number;
}): Promise<{
  wallet: MediaCreditWalletDto;
  ledger: MediaCreditLedgerEntryDto[];
}> {
  const db = await requireMediaStudioDb();
  if (input.organizationId) {
    await assertMediaOrgMembership(db, input.userId, input.organizationId);
  }

  const wallet = await ensureMediaCreditAccount(db, {
    userId: input.userId,
    organizationId: input.organizationId ?? null,
  });

  const limit = Math.max(1, Math.min(200, input.limit ?? 50));

  const ledgerRows = await db
    .select()
    .from(mediaCreditLedger)
    .where(eq(mediaCreditLedger.accountId, wallet.id))
    .orderBy(desc(mediaCreditLedger.id))
    .limit(limit);

  return {
    wallet: toWalletDto(wallet),
    ledger: ledgerRows.map(toLedgerDto),
  };
}

export async function topUpCreditsForUser(input: {
  userId: number;
  userRole: string;
  organizationId?: number | null;
  amountCredits: number;
  reasonAr?: string;
}): Promise<{
  wallet: MediaCreditWalletDto;
  ledgerEntry: MediaCreditLedgerEntryDto;
}> {
  const db = await requireMediaStudioDb();
  const amount = Math.trunc(input.amountCredits);
  if (!Number.isInteger(amount) || amount < 1 || amount > SERS_MEDIA_MAX_TOPUP_CREDITS) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `كمية الشحن يجب أن تكون بين 1 و ${SERS_MEDIA_MAX_TOPUP_CREDITS} نقطة.`,
    });
  }

  const isNonProd = process.env.NODE_ENV !== "production";
  const isPlatformAdmin = input.userRole === "admin";

  if (input.organizationId) {
    const membership = await assertMediaOrgMembership(
      db,
      input.userId,
      input.organizationId,
    );
    if (!ORG_ADMIN_ROLES.has(membership.role) && !isPlatformAdmin && !isNonProd) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "شحن رصيد المدرسة متاح لإدارة المدرسة أو مشرف المنصة فقط.",
      });
    }
  } else if (!isPlatformAdmin && !isNonProd) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "شحن الرصيد المباشر يتطلب صلاحية إدارية.",
    });
  }

  const orgScope = normalizeOrgScope(input.organizationId);
  await ensureMediaCreditAccount(db, {
    userId: input.userId,
    organizationId: input.organizationId ?? null,
  });

  const reason =
    input.reasonAr?.trim() ||
    (input.organizationId
      ? "شحن رصيد نقاط استوديو الوسائط للمدرسة"
      : "شحن رصيد نقاط استوديو الوسائط التجريبي");

  const result = await db.transaction(async (tx) => {
    const [wallet] = await tx
      .select()
      .from(mediaCreditAccounts)
      .where(
        and(
          eq(mediaCreditAccounts.userId, input.userId),
          eq(mediaCreditAccounts.organizationId, orgScope),
        ),
      )
      .limit(1)
      .for("update");

    if (!wallet) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "تعذر العثور على محفظة النقاط.",
      });
    }

    const nextBalance = wallet.balanceCredits + amount;

    await tx
      .update(mediaCreditAccounts)
      .set({ balanceCredits: nextBalance })
      .where(eq(mediaCreditAccounts.id, wallet.id));

    const idemKey = `topup:${wallet.id}:${randomUUID()}`;
    const insertRes = await tx.insert(mediaCreditLedger).values({
      accountId: wallet.id,
      jobId: null,
      entryType: "topup",
      amountCredits: amount,
      balanceAfter: nextBalance,
      reservedAfter: wallet.reservedCredits,
      reasonAr: reason.slice(0, 255),
      idempotencyKey: idemKey,
    });
    const ledgerId = extractInsertId(insertRes);

    const [updatedWallet] = await tx
      .select()
      .from(mediaCreditAccounts)
      .where(eq(mediaCreditAccounts.id, wallet.id))
      .limit(1);

    const [ledgerRow] = await tx
      .select()
      .from(mediaCreditLedger)
      .where(eq(mediaCreditLedger.id, ledgerId))
      .limit(1);

    return {
      wallet: toWalletDto(updatedWallet ?? { ...wallet, balanceCredits: nextBalance }),
      ledgerEntry: toLedgerDto(ledgerRow!),
    };
  });

  await recordMediaAudit(db, {
    actorUserId: input.userId,
    action: "media_studio.credits_topup",
    resourceType: "media_credit_account",
    resourceId: result.wallet.id,
    metadata: {
      organizationId: input.organizationId ?? null,
      amountCredits: amount,
      balanceAfter: result.wallet.balanceCredits,
    },
  });

  return result;
}

// ─── 3. Two-Phase Atomic Credit Reservation + Guaranteed Auto-Refund ─────────

export async function generateMediaForUser(input: {
  userId: number;
  organizationId?: number | null;
  mediaKind: MediaKind;
  promptAr: string;
  subjectAr: string;
  gradeBandAr: string;
  speakerMode?: MediaSpeakerMode;
  rawTranscriptOrNotesAr?: string;
  simulateFailure?: MediaSimulateFailureCode;
}): Promise<{
  job: MediaGenerationJobDto;
  wallet: MediaCreditWalletDto;
  refunded: boolean;
}> {
  const db = await requireMediaStudioDb();

  if (input.organizationId) {
    await assertMediaOrgMembership(db, input.userId, input.organizationId);
  }

  const orgScope = normalizeOrgScope(input.organizationId);
  const cost = MEDIA_CREDIT_COSTS[input.mediaKind];
  const providerModel = MEDIA_PROVIDER_MODELS[input.mediaKind];

  // Ensure wallet row exists before acquiring InnoDB row lock (avoids gap-lock deadlocks)
  await ensureMediaCreditAccount(db, {
    userId: input.userId,
    organizationId: input.organizationId ?? null,
  });

  // Scrub prompt locally BEFORE even persisting the initial reserved job row
  const promptScrub = scrubMediaTextPii(input.promptAr.trim());

  // Staging-only failure simulation guard
  const effectiveSimulateFailure: MediaSimulateFailureCode | undefined =
    process.env.NODE_ENV !== "production" ? input.simulateFailure : undefined;

  // ── PHASE 1: Atomic Credit Reservation inside InnoDB FOR UPDATE transaction ──
  const phase1 = await db.transaction(async (tx) => {
    const [wallet] = await tx
      .select()
      .from(mediaCreditAccounts)
      .where(
        and(
          eq(mediaCreditAccounts.userId, input.userId),
          eq(mediaCreditAccounts.organizationId, orgScope),
        ),
      )
      .limit(1)
      .for("update");

    if (!wallet) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "تعذر قفل محفظة النقاط.",
      });
    }

    if (wallet.balanceCredits < cost) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `الرصيد غير كافٍ (INSUFFICIENT_CREDITS): المتاح ${wallet.balanceCredits} نقطة والمطلوب ${cost} نقطة لتوليد ${MEDIA_KIND_LABELS_AR[input.mediaKind]}.`,
      });
    }

    const nextBalance = wallet.balanceCredits - cost;
    const nextReserved = wallet.reservedCredits + cost;

    await tx
      .update(mediaCreditAccounts)
      .set({
        balanceCredits: nextBalance,
        reservedCredits: nextReserved,
      })
      .where(eq(mediaCreditAccounts.id, wallet.id));

    const jobInsert = await tx.insert(mediaGenerationJobs).values({
      ownerUserId: input.userId,
      organizationId: input.organizationId ?? null,
      accountId: wallet.id,
      mediaKind: input.mediaKind,
      providerModel,
      executionMode: "deterministic_sandbox",
      promptRedactedAr: promptScrub.cleaned,
      subjectAr: input.subjectAr.trim().slice(0, 120),
      gradeBandAr: input.gradeBandAr.trim().slice(0, 120),
      creditCost: cost,
      status: "reserved",
      piiRedactedCount: promptScrub.redactedCount,
      pedagogicalGateScore: 0,
      outputPayloadJson: null,
      failureCode: null,
      failureMessageAr: null,
      teacherApproved: false,
      rawAudioExpiresAt: null,
    });
    const jobId = extractInsertId(jobInsert);

    await tx.insert(mediaCreditLedger).values({
      accountId: wallet.id,
      jobId,
      entryType: "reserve",
      amountCredits: cost,
      balanceAfter: nextBalance,
      reservedAfter: nextReserved,
      reasonAr: `حجز ذري لتوليد ${MEDIA_KIND_LABELS_AR[input.mediaKind]} (عملية #${jobId})`,
      idempotencyKey: `reserve:${jobId}`,
    });

    return {
      walletId: wallet.id,
      jobId,
    };
  });

  // ── PHASE 2: Provider Execution Outside DB Transaction ──
  // Best-effort status transition to "generating"
  try {
    await db
      .update(mediaGenerationJobs)
      .set({ status: "generating" })
      .where(eq(mediaGenerationJobs.id, phase1.jobId));
  } catch {
    // Non-fatal; Phase 3 finalizes state atomically
  }

  let liveApiKey: string | null = null;
  let keySource: "byog" | "platform" | "none" = "none";

  try {
    const byog = await resolveByogGeminiKey(db, {
      userId: input.userId,
      organizationId: input.organizationId ?? null,
    });
    if (byog?.apiKey) {
      liveApiKey = byog.apiKey;
      keySource = "byog";
    }
  } catch {
    // Fall back cleanly if BYOG decryption unavailable
  }

  if (!liveApiKey) {
    const platformKey = (process.env.GEMINI_API_KEY ?? ENV.geminiApiKey ?? "").trim();
    if (platformKey) {
      liveApiKey = platformKey;
      keySource = "platform";
    }
  }

  let adapterResult: Awaited<ReturnType<typeof executeGeminiMediaGeneration>> | null =
    null;
  let providerFailure: ProviderErrorLike | null = null;

  try {
    adapterResult = await executeGeminiMediaGeneration({
      mediaKind: input.mediaKind,
      promptAr: input.promptAr,
      subjectAr: input.subjectAr,
      gradeBandAr: input.gradeBandAr,
      speakerMode: input.speakerMode,
      rawTranscriptOrNotesAr: input.rawTranscriptOrNotesAr,
      liveApiKey,
      keySource,
      simulateFailure: effectiveSimulateFailure,
    });
  } catch (err) {
    providerFailure = extractProviderError(err);
  }

  // ── PHASE 3: Atomic Commit OR Guaranteed 100% Auto-Refund ──
  if (adapterResult && !providerFailure) {
    const committed = await db.transaction(async (tx) => {
      const [wallet] = await tx
        .select()
        .from(mediaCreditAccounts)
        .where(eq(mediaCreditAccounts.id, phase1.walletId))
        .limit(1)
        .for("update");

      const [job] = await tx
        .select()
        .from(mediaGenerationJobs)
        .where(eq(mediaGenerationJobs.id, phase1.jobId))
        .limit(1)
        .for("update");

      if (!wallet || !job) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "تعذر إتمام تثبيت العملية في دفتر النقاط.",
        });
      }

      if (job.status === "succeeded" || job.status === "failed_refunded") {
        return {
          job: toJobDto(job),
          wallet: toWalletDto(wallet),
          refunded: job.status === "failed_refunded",
        };
      }

      const nextReserved = Math.max(0, wallet.reservedCredits - cost);
      const nextLifetimeDebited = wallet.lifetimeDebitedCredits + cost;

      await tx
        .update(mediaCreditAccounts)
        .set({
          reservedCredits: nextReserved,
          lifetimeDebitedCredits: nextLifetimeDebited,
        })
        .where(eq(mediaCreditAccounts.id, wallet.id));

      const rawAudioExpiresAt =
        input.mediaKind === "lesson_transcribe"
          ? new Date(
              Date.now() + SERS_MEDIA_RAW_AUDIO_RETENTION_HOURS * 60 * 60 * 1000,
            )
          : null;

      await tx
        .update(mediaGenerationJobs)
        .set({
          status: "succeeded",
          executionMode: adapterResult.executionMode,
          providerModel: adapterResult.providerModel,
          promptRedactedAr: adapterResult.promptRedactedAr,
          piiRedactedCount: Math.max(
            promptScrub.redactedCount,
            adapterResult.piiRedactedCount,
          ),
          pedagogicalGateScore: adapterResult.pedagogicalGateScore,
          outputPayloadJson: adapterResult.payload,
          rawAudioExpiresAt,
          failureCode: null,
          failureMessageAr: null,
        })
        .where(eq(mediaGenerationJobs.id, job.id));

      await tx.insert(mediaCreditLedger).values({
        accountId: wallet.id,
        jobId: job.id,
        entryType: "commit",
        amountCredits: cost,
        balanceAfter: wallet.balanceCredits,
        reservedAfter: nextReserved,
        reasonAr: `تثبيت خصم نجاح توليد ${MEDIA_KIND_LABELS_AR[input.mediaKind]} (عملية #${job.id})`,
        idempotencyKey: `commit:${job.id}`,
      });

      const [finalWallet] = await tx
        .select()
        .from(mediaCreditAccounts)
        .where(eq(mediaCreditAccounts.id, wallet.id))
        .limit(1);

      const [finalJob] = await tx
        .select()
        .from(mediaGenerationJobs)
        .where(eq(mediaGenerationJobs.id, job.id))
        .limit(1);

      return {
        job: toJobDto(finalJob!),
        wallet: toWalletDto(finalWallet!),
        refunded: false,
      };
    });

    await recordMediaAudit(db, {
      actorUserId: input.userId,
      action: "media_studio.generate_succeeded",
      resourceType: "media_generation_job",
      resourceId: committed.job.id,
      metadata: {
        mediaKind: input.mediaKind,
        creditCost: cost,
        executionMode: committed.job.executionMode,
        piiRedactedCount: committed.job.piiRedactedCount,
        pedagogicalGateScore: committed.job.pedagogicalGateScore,
      },
    });

    return committed;
  }

  // Provider failed -> Guaranteed 100% Atomic Auto-Refund!
  const failure = providerFailure ?? {
    code: "provider_execution_failed",
    messageAr:
      "تعذر إتمام التوليد لدى المزوّد وتم استرداد كامل الرصيد المحجوز آلياً.",
  };

  const refundedResult = await db.transaction(async (tx) => {
    const [wallet] = await tx
      .select()
      .from(mediaCreditAccounts)
      .where(eq(mediaCreditAccounts.id, phase1.walletId))
      .limit(1)
      .for("update");

    const [job] = await tx
      .select()
      .from(mediaGenerationJobs)
      .where(eq(mediaGenerationJobs.id, phase1.jobId))
      .limit(1)
      .for("update");

    if (!wallet || !job) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "تعذر إتمام الاسترداد الذري في دفتر النقاط.",
      });
    }

    if (job.status === "failed_refunded" || job.status === "succeeded") {
      return {
        job: toJobDto(job),
        wallet: toWalletDto(wallet),
        refunded: job.status === "failed_refunded",
      };
    }

    const nextBalance = wallet.balanceCredits + cost;
    const nextReserved = Math.max(0, wallet.reservedCredits - cost);
    const nextLifetimeRefunded = wallet.lifetimeRefundedCredits + cost;

    await tx
      .update(mediaCreditAccounts)
      .set({
        balanceCredits: nextBalance,
        reservedCredits: nextReserved,
        lifetimeRefundedCredits: nextLifetimeRefunded,
      })
      .where(eq(mediaCreditAccounts.id, wallet.id));

    await tx
      .update(mediaGenerationJobs)
      .set({
        status: "failed_refunded",
        failureCode: failure.code,
        failureMessageAr: failure.messageAr,
      })
      .where(eq(mediaGenerationJobs.id, job.id));

    await tx.insert(mediaCreditLedger).values({
      accountId: wallet.id,
      jobId: job.id,
      entryType: "refund",
      amountCredits: cost,
      balanceAfter: nextBalance,
      reservedAfter: nextReserved,
      reasonAr: `استرداد ذري تلقائي 100% بعد فشل التوليد (${failure.code}) — عملية #${job.id}`,
      idempotencyKey: `refund:${job.id}`,
    });

    const [finalWallet] = await tx
      .select()
      .from(mediaCreditAccounts)
      .where(eq(mediaCreditAccounts.id, wallet.id))
      .limit(1);

    const [finalJob] = await tx
      .select()
      .from(mediaGenerationJobs)
      .where(eq(mediaGenerationJobs.id, job.id))
      .limit(1);

    return {
      job: toJobDto(finalJob!),
      wallet: toWalletDto(finalWallet!),
      refunded: true,
    };
  });

  await recordMediaAudit(db, {
    actorUserId: input.userId,
    action: "media_studio.generate_failed_refunded",
    resourceType: "media_generation_job",
    resourceId: refundedResult.job.id,
    metadata: {
      mediaKind: input.mediaKind,
      refundedCredits: cost,
      failureCode: failure.code,
    },
  });

  return refundedResult;
}

// ─── 4. Job Listing & Teacher Review Gate ────────────────────────────────────

async function assertMediaJobAccess(
  db: QueryableDb,
  userId: number,
  jobId: number,
  expectedOrganizationId?: number | null,
): Promise<MediaGenerationJob> {
  const [job] = await db
    .select()
    .from(mediaGenerationJobs)
    .where(eq(mediaGenerationJobs.id, jobId))
    .limit(1);

  if (!job) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "عملية التوليد المطلوبة غير موجودة.",
    });
  }

  if (job.ownerUserId !== userId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية الوصول إلى هذا العمل المولّد.",
    });
  }

  if (
    expectedOrganizationId !== undefined &&
    (expectedOrganizationId ?? null) !== (job.organizationId ?? null)
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "هذا العمل المولّد لا يتبع نطاق المدرسة المحدد.",
    });
  }

  if (job.organizationId !== null) {
    await assertMediaOrgMembership(db, userId, job.organizationId);
  }

  return job;
}

export async function listMediaJobsForUser(input: {
  userId: number;
  organizationId?: number | null;
  mediaKind?: MediaKind;
  limit?: number;
}): Promise<MediaGenerationJobDto[]> {
  const db = await requireMediaStudioDb();
  if (input.organizationId) {
    await assertMediaOrgMembership(db, input.userId, input.organizationId);
  }

  const conditions = [eq(mediaGenerationJobs.ownerUserId, input.userId)];

  if (input.organizationId) {
    conditions.push(eq(mediaGenerationJobs.organizationId, input.organizationId));
  } else {
    conditions.push(isNull(mediaGenerationJobs.organizationId));
  }

  if (input.mediaKind) {
    conditions.push(eq(mediaGenerationJobs.mediaKind, input.mediaKind));
  }

  const limit = Math.max(1, Math.min(100, input.limit ?? 40));

  const rows = await db
    .select()
    .from(mediaGenerationJobs)
    .where(and(...conditions))
    .orderBy(desc(mediaGenerationJobs.id))
    .limit(limit);

  return rows.map(toJobDto);
}

export async function approveMediaJobForUser(input: {
  userId: number;
  jobId: number;
  organizationId?: number | null;
}): Promise<MediaGenerationJobDto> {
  const db = await requireMediaStudioDb();
  const job = await assertMediaJobAccess(
    db,
    input.userId,
    input.jobId,
    input.organizationId,
  );

  if (job.status !== "succeeded" || !job.outputPayloadJson) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "لا يمكن اعتماد عمل لم يكتمل توليده بنجاح بعد.",
    });
  }

  await db
    .update(mediaGenerationJobs)
    .set({ teacherApproved: true })
    .where(eq(mediaGenerationJobs.id, job.id));

  const [updated] = await db
    .select()
    .from(mediaGenerationJobs)
    .where(eq(mediaGenerationJobs.id, job.id))
    .limit(1);

  await recordMediaAudit(db, {
    actorUserId: input.userId,
    action: "media_studio.job_approved",
    resourceType: "media_generation_job",
    resourceId: job.id,
    metadata: { mediaKind: job.mediaKind },
  });

  return toJobDto(updated ?? { ...job, teacherApproved: true });
}

// ─── 5. Shared Community Library (0 Credits, Auto-Seeded, PDPL Scrubbed) ────

export async function ensureSharedMediaLibrarySeeded(
  db: DbInstance,
): Promise<void> {
  for (const seed of SHARED_COMMUNITY_MEDIA_SEEDS) {
    await db
      .insert(sharedMediaLibrary)
      .values({
        sourceJobId: null,
        contributorUserId: null,
        seedKey: seed.seedKey,
        mediaKind: seed.mediaKind,
        titleAr: seed.titleAr,
        subjectAr: seed.subjectAr,
        gradeBandAr: seed.gradeBandAr,
        tagsJson: [...seed.tags],
        sanitizedPayloadJson: seed.sanitizedPayload,
        piiScrubbedVerified: true,
        moderationStatus: "approved",
        reuseCount: 0,
        upvotesCount: 0,
        creditCost: 0,
      })
      .onDuplicateKeyUpdate({
        set: {
          id: sql`${sharedMediaLibrary.id}`,
        },
      });
  }
}

export async function listSharedMediaLibraryForUser(input: {
  mediaKind?: MediaKind;
  subjectAr?: string;
  search?: string;
  limit?: number;
}): Promise<SharedMediaLibraryAssetDto[]> {
  const db = await requireMediaStudioDb();
  await ensureSharedMediaLibrarySeeded(db);

  const conditions = [eq(sharedMediaLibrary.moderationStatus, "approved")];
  if (input.mediaKind) {
    conditions.push(eq(sharedMediaLibrary.mediaKind, input.mediaKind));
  }
  if (input.subjectAr && input.subjectAr.trim().length > 0) {
    conditions.push(eq(sharedMediaLibrary.subjectAr, input.subjectAr.trim()));
  }

  const rows = await db
    .select()
    .from(sharedMediaLibrary)
    .where(and(...conditions))
    .orderBy(
      desc(sharedMediaLibrary.reuseCount),
      desc(sharedMediaLibrary.upvotesCount),
      sharedMediaLibrary.id,
    )
    .limit(Math.max(1, Math.min(200, input.limit ?? 80)));

  const q = input.search?.trim().toLowerCase() ?? "";
  const filtered = q
    ? rows.filter((row) => {
        const tags = Array.isArray(row.tagsJson) ? row.tagsJson.join(" ") : "";
        const haystack =
          `${row.titleAr} ${row.subjectAr} ${row.gradeBandAr} ${tags}`.toLowerCase();
        return haystack.includes(q);
      })
    : rows;

  return filtered.map(toSharedAssetDto);
}

export async function publishJobToSharedLibraryForUser(input: {
  userId: number;
  jobId: number;
  organizationId?: number | null;
  titleAr: string;
  tags?: string[];
}): Promise<{
  asset: SharedMediaLibraryAssetDto;
  piiRedactedOnPublish: number;
}> {
  const db = await requireMediaStudioDb();
  const job = await assertMediaJobAccess(
    db,
    input.userId,
    input.jobId,
    input.organizationId,
  );

  if (job.status !== "succeeded" || !job.outputPayloadJson) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "لا يمكن نشر عمل غير مكتمل في المكتبة المشتركة.",
    });
  }

  if (!job.teacherApproved) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "يجب اعتماد المعلم للمخرج أولاً قبل نشره في المكتبة المشتركة المجانية.",
    });
  }

  // Check duplicate publish before doing scrubbing work
  const [alreadyPublished] = await db
    .select({ id: sharedMediaLibrary.id })
    .from(sharedMediaLibrary)
    .where(eq(sharedMediaLibrary.sourceJobId, job.id))
    .limit(1);

  if (alreadyPublished) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "تم نشر هذا المخرج مسبقاً في المكتبة المشتركة.",
    });
  }

  // Mandatory PDPL PII scrubbing on title, metadata, tags, and every text node in payload
  const titleScrub = scrubMediaTextPii(input.titleAr.trim());
  const subjectScrub = scrubMediaTextPii(job.subjectAr);
  const gradeScrub = scrubMediaTextPii(job.gradeBandAr);
  const payloadScrub = scrubOutputPayloadPii(job.outputPayloadJson);

  let tagRedactions = 0;
  const cleanedTags = (input.tags ?? [job.subjectAr, MEDIA_KIND_LABELS_AR[job.mediaKind]])
    .map((tag) => {
      const s = scrubMediaTextPii(tag.trim());
      tagRedactions += s.redactedCount;
      return s.cleaned;
    })
    .filter((tag) => tag.length > 0)
    .slice(0, 8);

  const totalRedacted =
    titleScrub.redactedCount +
    subjectScrub.redactedCount +
    gradeScrub.redactedCount +
    tagRedactions +
    payloadScrub.totalRedactedCount;

  let assetId: number;
  try {
    const insertRes = await db.insert(sharedMediaLibrary).values({
      sourceJobId: job.id,
      contributorUserId: input.userId,
      seedKey: null,
      mediaKind: job.mediaKind,
      titleAr: titleScrub.cleaned.slice(0, 180),
      subjectAr: subjectScrub.cleaned.slice(0, 120),
      gradeBandAr: gradeScrub.cleaned.slice(0, 120),
      tagsJson: cleanedTags,
      sanitizedPayloadJson: payloadScrub.sanitized,
      piiScrubbedVerified: true,
      moderationStatus: "approved",
      reuseCount: 0,
      upvotesCount: 0,
      creditCost: 0,
    });
    assetId = extractInsertId(insertRes);
  } catch (err) {
    if (isMysqlDuplicateError(err)) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "تم نشر هذا المخرج مسبقاً في المكتبة المشتركة.",
      });
    }
    throw err;
  }

  const [created] = await db
    .select()
    .from(sharedMediaLibrary)
    .where(eq(sharedMediaLibrary.id, assetId))
    .limit(1);

  await recordMediaAudit(db, {
    actorUserId: input.userId,
    action: "media_studio.publish_shared_asset",
    resourceType: "shared_media_library",
    resourceId: assetId,
    metadata: {
      sourceJobId: job.id,
      mediaKind: job.mediaKind,
      piiRedactedOnPublish: totalRedacted,
    },
  });

  return {
    asset: toSharedAssetDto(created!),
    piiRedactedOnPublish: totalRedacted,
  };
}

export async function reuseSharedMediaAssetForUser(input: {
  userId: number;
  organizationId?: number | null;
  assetId: number;
}): Promise<{
  clonedJob: MediaGenerationJobDto;
  asset: SharedMediaLibraryAssetDto;
  wallet: MediaCreditWalletDto;
  creditsDebited: 0;
}> {
  const db = await requireMediaStudioDb();
  if (input.organizationId) {
    await assertMediaOrgMembership(db, input.userId, input.organizationId);
  }

  await ensureSharedMediaLibrarySeeded(db);
  const ensuredWallet = await ensureMediaCreditAccount(db, {
    userId: input.userId,
    organizationId: input.organizationId ?? null,
  });

  const result = await db.transaction(async (tx) => {
    const [asset] = await tx
      .select()
      .from(sharedMediaLibrary)
      .where(
        and(
          eq(sharedMediaLibrary.id, input.assetId),
          eq(sharedMediaLibrary.moderationStatus, "approved"),
        ),
      )
      .limit(1)
      .for("update");

    if (!asset) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "العنصر المطلوب غير موجود في المكتبة المشتركة.",
      });
    }

    const nextReuseCount = asset.reuseCount + 1;

    await tx
      .update(sharedMediaLibrary)
      .set({ reuseCount: nextReuseCount })
      .where(eq(sharedMediaLibrary.id, asset.id));

    // Read current wallet without debiting a single credit (0 credits!)
    const [wallet] = await tx
      .select()
      .from(mediaCreditAccounts)
      .where(eq(mediaCreditAccounts.id, ensuredWallet.id))
      .limit(1);

    const jobInsert = await tx.insert(mediaGenerationJobs).values({
      ownerUserId: input.userId,
      organizationId: input.organizationId ?? null,
      accountId: ensuredWallet.id,
      mediaKind: asset.mediaKind,
      providerModel: MEDIA_PROVIDER_MODELS[asset.mediaKind],
      executionMode: "deterministic_sandbox",
      promptRedactedAr: `[استخدام مجاني من المكتبة المشتركة — 0 نقاط] ${asset.titleAr}`,
      subjectAr: asset.subjectAr,
      gradeBandAr: asset.gradeBandAr,
      creditCost: 0,
      status: "succeeded",
      piiRedactedCount: 0,
      pedagogicalGateScore: 100,
      outputPayloadJson: asset.sanitizedPayloadJson,
      failureCode: null,
      failureMessageAr: null,
      teacherApproved: true,
      rawAudioExpiresAt: null,
    });
    const clonedJobId = extractInsertId(jobInsert);

    const [clonedJob] = await tx
      .select()
      .from(mediaGenerationJobs)
      .where(eq(mediaGenerationJobs.id, clonedJobId))
      .limit(1);

    const [updatedAsset] = await tx
      .select()
      .from(sharedMediaLibrary)
      .where(eq(sharedMediaLibrary.id, asset.id))
      .limit(1);

    return {
      clonedJob: toJobDto(clonedJob!),
      asset: toSharedAssetDto(
        updatedAsset ?? { ...asset, reuseCount: nextReuseCount },
      ),
      wallet: toWalletDto(wallet ?? ensuredWallet),
      creditsDebited: 0 as const,
    };
  });

  await recordMediaAudit(db, {
    actorUserId: input.userId,
    action: "media_studio.reuse_shared_asset",
    resourceType: "shared_media_library",
    resourceId: input.assetId,
    metadata: {
      clonedJobId: result.clonedJob.id,
      creditsDebited: 0,
      reuseCountAfter: result.asset.reuseCount,
    },
  });

  return result;
}

export async function upvoteSharedMediaAssetForUser(input: {
  userId: number;
  assetId: number;
}): Promise<SharedMediaLibraryAssetDto> {
  const db = await requireMediaStudioDb();
  await ensureSharedMediaLibrarySeeded(db);

  const updated = await db.transaction(async (tx) => {
    const [asset] = await tx
      .select()
      .from(sharedMediaLibrary)
      .where(
        and(
          eq(sharedMediaLibrary.id, input.assetId),
          eq(sharedMediaLibrary.moderationStatus, "approved"),
        ),
      )
      .limit(1)
      .for("update");

    if (!asset) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "العنصر المطلوب غير موجود في المكتبة المشتركة.",
      });
    }

    const nextUpvotes = asset.upvotesCount + 1;
    await tx
      .update(sharedMediaLibrary)
      .set({ upvotesCount: nextUpvotes })
      .where(eq(sharedMediaLibrary.id, asset.id));

    const [row] = await tx
      .select()
      .from(sharedMediaLibrary)
      .where(eq(sharedMediaLibrary.id, asset.id))
      .limit(1);

    return toSharedAssetDto(row ?? { ...asset, upvotesCount: nextUpvotes });
  });

  await recordMediaAudit(db, {
    actorUserId: input.userId,
    action: "media_studio.upvote_shared_asset",
    resourceType: "shared_media_library",
    resourceId: input.assetId,
    metadata: { upvotesCount: updated.upvotesCount },
  });

  return updated;
}

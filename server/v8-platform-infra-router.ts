/**
 * SERS v8.2-S14 (`INFRA-S3-BYOG`) — Platform Infrastructure tRPC Router
 * & AES-256-GCM Encrypted BYOG Gemini Key Vault.
 *
 * Exposes `platformInfraRouter`:
 * - `storage.getStatus`: Sovereign Saudi S3 (`O006`) vs local private fallback status (zero secrets).
 * - `pdfQueue.getStats`: Bounded Anti-OOM PDF Render Queue concurrency, backpressure & heap telemetry.
 * - `byog.{getStatus,saveKey,revokeKey}`: AES-256-GCM + HKDF-SHA256 encrypted Gemini API key vault
 *   supporting personal `user` scope and active org-admin `organization` scope.
 *   - Stores ONLY ciphertext / IV / authTag + `keyLast4Mask` (e.g. `AIza••••9xQ2`).
 *   - NEVER returns raw plaintext API keys in any API response or audit log.
 *   - Writes immutable `audit_logs` on save & revoke.
 *   - Exports `resolveByogGeminiKey(db, { userId, organizationId })` for internal server AI calls.
 *
 * Locked invariants:
 * - MySQL 8.4 only; strict active org membership (`memberships.status = "active"`).
 * - Official Saudi MoE terminology (`مدير المدرسة` / `مديرة المدرسة`).
 * - ZERO plaintext BYOG keys returned after save or logged in `audit_logs`.
 */

import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import { workAssignments } from "../drizzle/school-modules";
import {
  BYOG_SCOPE_TYPES,
  userByogKeys,
  type ByogScopeType,
} from "../drizzle/sers-play";
import { protectedProcedure, router } from "./_core/trpc";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import {
  getPdfQueueStats,
  type PdfQueueStats,
} from "./v8-pdf-queue";
import {
  getSovereignStoragePublicStatus,
  type SovereignStoragePublicStatus,
} from "./v8-sovereign-s3-storage";

// ─── Constants & Crypto Configuration ────────────────────────────────────────

export const BYOG_VAULT_CURRENT_KEY_VERSION = 1 as const;
export const BYOG_DEFAULT_PROVIDER = "gemini" as const;

const AES_256_GCM_ALGO = "aes-256-gcm" as const;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const HKDF_KEY_BYTES = 32;
const BYOG_HKDF_INFO = Buffer.from(
  "sers:v8:byog-gemini-vault:aes-256-gcm",
  "utf8",
);
const DEV_FALLBACK_BYOG_MASTER_SECRET =
  "sers-dev-byog-vault-master-key-do-not-use-in-prod-32b";

const VALID_API_KEY_RE = /^[\x21-\x7e]{16,256}$/;

export const PLATFORM_INFRA_AUDIT_ACTIONS = {
  byogKeySaved: "byog_key.saved",
  byogKeyRevoked: "byog_key.revoked",
} as const;

// ─── Errors ──────────────────────────────────────────────────────────────────

export class ByogVaultConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ByogVaultConfigurationError";
  }
}

export class ByogVaultTamperError extends Error {
  readonly code = "BYOG_VAULT_TAMPER_OR_KEY_MISMATCH" as const;

  constructor(
    message = "فشل التحقق من سلامة مفتاح BYOG المشفر أو تطابق نطاقه",
  ) {
    super(message);
    this.name = "ByogVaultTamperError";
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
export type ByogVaultDbLike = DbInstance | DbTransaction;

export interface EncryptedByogEnvelope {
  readonly encryptedKeyBlob: string;
  readonly iv: string;
  readonly authTag: string;
  readonly keyVersion: number;
  readonly keyLast4Mask: string;
}

export interface ByogPublicStatusDto {
  readonly configured: boolean;
  readonly isActive: boolean;
  readonly scopeType: ByogScopeType;
  readonly organizationId: number | null;
  readonly provider: typeof BYOG_DEFAULT_PROVIDER;
  readonly keyLast4Mask: string | null;
  readonly label: string | null;
  readonly keyVersion: number | null;
  readonly updatedAt: string | null;
  readonly revokedAt: string | null;
  readonly canManageOrgScope: boolean;
}

export interface ByogSaveKeyResponseDto {
  readonly ok: true;
  readonly scopeType: ByogScopeType;
  readonly organizationId: number | null;
  readonly provider: typeof BYOG_DEFAULT_PROVIDER;
  readonly keyLast4Mask: string;
  readonly label: string | null;
  readonly keyVersion: number;
  readonly isActive: true;
  readonly updatedAt: string;
}

export interface ByogRevokeKeyResponseDto {
  readonly ok: true;
  readonly revoked: boolean;
  readonly scopeType: ByogScopeType;
  readonly organizationId: number | null;
  readonly revokedAt: string | null;
}

export interface ResolvedByogGeminiKey {
  readonly apiKey: string;
  readonly source: ByogScopeType;
  readonly scopeKey: string;
  readonly keyLast4Mask: string;
  readonly keyVersion: number;
}

// ─── AES-256-GCM + HKDF Key Vault Primitives ─────────────────────────────────

function resolveByogMasterSecret(override?: string): Buffer {
  const candidate =
    override ??
    process.env.BYOG_VAULT_MASTER_SECRET ??
    process.env.HEALTH_VAULT_MASTER_SECRET ??
    process.env.JWT_SECRET ??
    (process.env.NODE_ENV !== "production"
      ? DEV_FALLBACK_BYOG_MASTER_SECRET
      : "");

  if (!candidate || Buffer.byteLength(candidate, "utf8") < 16) {
    throw new ByogVaultConfigurationError(
      "BYOG_VAULT_MASTER_SECRET (or JWT_SECRET >= 16 bytes) is required for BYOG AES-256-GCM encryption",
    );
  }
  return Buffer.from(candidate, "utf8");
}

export function buildByogScopeKey(input: {
  scopeType: ByogScopeType;
  userId?: number | null;
  organizationId?: number | null;
  provider?: string;
}): string {
  const provider = (input.provider ?? BYOG_DEFAULT_PROVIDER).trim().toLowerCase();
  if (input.scopeType === "user") {
    if (!Number.isInteger(input.userId) || (input.userId ?? 0) <= 0) {
      throw new ByogVaultConfigurationError("Valid positive userId is required for user scope");
    }
    return `user:${input.userId}:${provider}`;
  }
  if (!Number.isInteger(input.organizationId) || (input.organizationId ?? 0) <= 0) {
    throw new ByogVaultConfigurationError(
      "Valid positive organizationId is required for organization scope",
    );
  }
  return `org:${input.organizationId}:${provider}`;
}

function buildByogAad(
  scopeType: ByogScopeType,
  scopeKey: string,
  provider: string,
  keyVersion: number,
): Buffer {
  return Buffer.from(
    `sers:byog:${scopeType}:${scopeKey}:${provider}:kv:${keyVersion}`,
    "utf8",
  );
}

/**
 * Derives a unique 256-bit AES key per `(scopeKey, keyVersion)` using HKDF-SHA256.
 * Cryptographically isolates user keys and school organization keys from each other.
 */
export function deriveByogScopeKey(
  scopeKey: string,
  keyVersion: number = BYOG_VAULT_CURRENT_KEY_VERSION,
  masterSecretOverride?: string,
): Buffer {
  if (!scopeKey || scopeKey.trim().length < 5) {
    throw new ByogVaultConfigurationError("Valid scopeKey is required");
  }
  if (!Number.isInteger(keyVersion) || keyVersion <= 0) {
    throw new ByogVaultConfigurationError("Valid positive keyVersion is required");
  }
  const master = resolveByogMasterSecret(masterSecretOverride);
  const salt = Buffer.from(
    `sers:v8:byog-vault:scope:${scopeKey}:kv:${keyVersion}`,
    "utf8",
  );
  return Buffer.from(hkdfSync("sha256", master, salt, BYOG_HKDF_INFO, HKDF_KEY_BYTES));
}

/**
 * Formats an API key into a non-reversible masked display string showing at most
 * the first 4 and last 4 characters (e.g. `AIza••••9xQ2`).
 */
export function maskByogApiKey(rawKey: string): string {
  const clean = rawKey.trim();
  if (!VALID_API_KEY_RE.test(clean)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "صيغة مفتاح Gemini غير صالحة؛ يجب أن يتكون من 16 إلى 256 حرفاً صالحاً بدون مسافات",
    });
  }
  const prefix = clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}••••${suffix}`;
}

/**
 * Encrypts a raw Gemini API key using AES-256-GCM with per-scope HKDF key and AAD binding.
 */
export function encryptByogApiKey(input: {
  scopeType: ByogScopeType;
  scopeKey: string;
  apiKey: string;
  provider?: string;
  keyVersion?: number;
  masterSecretOverride?: string;
}): EncryptedByogEnvelope {
  const cleanKey = input.apiKey.trim();
  const keyLast4Mask = maskByogApiKey(cleanKey);
  const provider = (input.provider ?? BYOG_DEFAULT_PROVIDER).trim().toLowerCase();
  const keyVersion = input.keyVersion ?? BYOG_VAULT_CURRENT_KEY_VERSION;

  const key = deriveByogScopeKey(
    input.scopeKey,
    keyVersion,
    input.masterSecretOverride,
  );
  const iv = randomBytes(GCM_IV_BYTES);
  const aad = buildByogAad(input.scopeType, input.scopeKey, provider, keyVersion);

  const cipher = createCipheriv(AES_256_GCM_ALGO, key, iv, {
    authTagLength: GCM_TAG_BYTES,
  });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(cleanKey, "utf8")),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedKeyBlob: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
    keyLast4Mask,
  };
}

/**
 * Low-level authenticated AES-256-GCM decrypt for BYOG keys.
 * Fails closed with `ByogVaultTamperError` if ciphertext, IV, authTag, scopeType,
 * scopeKey, provider, or keyVersion was tampered with.
 */
export function decryptByogApiKey(input: {
  scopeType: ByogScopeType;
  scopeKey: string;
  encryptedKeyBlob: string;
  iv: string;
  authTag: string;
  keyVersion: number;
  provider?: string;
  masterSecretOverride?: string;
}): string {
  try {
    const provider = (input.provider ?? BYOG_DEFAULT_PROVIDER).trim().toLowerCase();
    const key = deriveByogScopeKey(
      input.scopeKey,
      input.keyVersion,
      input.masterSecretOverride,
    );
    const iv = Buffer.from(input.iv, "base64");
    const authTag = Buffer.from(input.authTag, "base64");
    const ciphertext = Buffer.from(input.encryptedKeyBlob, "base64");

    if (
      iv.length !== GCM_IV_BYTES ||
      authTag.length !== GCM_TAG_BYTES ||
      ciphertext.length === 0
    ) {
      throw new ByogVaultTamperError("طول متجه التشفير أو وسم المصادقة غير صالح");
    }

    const aad = buildByogAad(
      input.scopeType,
      input.scopeKey,
      provider,
      input.keyVersion,
    );
    const decipher = createDecipheriv(AES_256_GCM_ALGO, key, iv, {
      authTagLength: GCM_TAG_BYTES,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");

    if (!VALID_API_KEY_RE.test(plaintext)) {
      throw new ByogVaultTamperError("محتوى مفتاح BYOG المفكوك غير صالح");
    }
    return plaintext;
  } catch (err) {
    if (err instanceof ByogVaultTamperError) throw err;
    throw new ByogVaultTamperError();
  }
}

// ─── Active Organization Admin Guard ─────────────────────────────────────────

async function checkOrgByogAdminAccess(
  db: ByogVaultDbLike,
  actorUserId: number,
  organizationId: number,
): Promise<{ allowed: boolean; reasonAr: string }> {
  const [org] = await db
    .select({ id: organizations.id, status: organizations.status })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org || org.status !== "active") {
    return {
      allowed: false,
      reasonAr: "المدرسة غير موجودة أو غير نشطة حالياً",
    };
  }

  const [membership] = await db
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    return {
      allowed: false,
      reasonAr: "لا تملك عضوية نشطة في هذه المدرسة لإدارة مفتاح الذكاء الاصطناعي المؤسسي",
    };
  }

  if (membership.role === "owner" || membership.role === "admin") {
    return { allowed: true, reasonAr: "" };
  }

  const now = new Date();
  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, actorUserId),
      ),
    );

  const isActivePrincipal = assignments.some(
    row => row.rolePackId === "principal" && isAssignmentWritableNow(row, now),
  );
  if (isActivePrincipal) {
    return { allowed: true, reasonAr: "" };
  }

  return {
    allowed: false,
    reasonAr:
      "إدارة مفتاح Gemini المؤسسي (BYOG) مقتصرة على مدير المدرسة أو مسؤول الحساب المصرح له",
  };
}

async function assertOrgByogAdminAccess(
  db: ByogVaultDbLike,
  actorUserId: number,
  organizationId: number | undefined,
): Promise<number> {
  if (!organizationId || !Number.isInteger(organizationId) || organizationId <= 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "معرّف المدرسة (organizationId) مطلوب عند اختيار نطاق المدرسة",
    });
  }
  const check = await checkOrgByogAdminAccess(db, actorUserId, organizationId);
  if (!check.allowed) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: check.reasonAr,
    });
  }
  return organizationId;
}

// ─── Internal Server Resolver (Never exposed to tRPC clients) ────────────────

/**
 * Resolves and decrypts the active BYOG Gemini API key strictly for internal
 * server-side AI router calls.
 *
 * Resolution priority:
 * 1. Active personal `user` key (if `userId` supplied)
 * 2. Active `organization` key (if `organizationId` supplied)
 * Returns `null` when no active BYOG key is configured.
 */
export async function resolveByogGeminiKey(
  db: ByogVaultDbLike,
  input: {
    userId?: number | null;
    organizationId?: number | null;
    masterSecretOverride?: string;
  },
): Promise<ResolvedByogGeminiKey | null> {
  const candidates: Array<{ scopeType: ByogScopeType; scopeKey: string }> = [];

  if (input.userId && Number.isInteger(input.userId) && input.userId > 0) {
    candidates.push({
      scopeType: "user",
      scopeKey: buildByogScopeKey({
        scopeType: "user",
        userId: input.userId,
        provider: BYOG_DEFAULT_PROVIDER,
      }),
    });
  }

  if (
    input.organizationId &&
    Number.isInteger(input.organizationId) &&
    input.organizationId > 0
  ) {
    candidates.push({
      scopeType: "organization",
      scopeKey: buildByogScopeKey({
        scopeType: "organization",
        organizationId: input.organizationId,
        provider: BYOG_DEFAULT_PROVIDER,
      }),
    });
  }

  for (const candidate of candidates) {
    const [row] = await db
      .select()
      .from(userByogKeys)
      .where(
        and(
          eq(userByogKeys.scopeKey, candidate.scopeKey),
          eq(userByogKeys.isActive, true),
        ),
      )
      .limit(1);

    if (!row || row.revokedAt) {
      continue;
    }

    const apiKey = decryptByogApiKey({
      scopeType: row.scopeType,
      scopeKey: row.scopeKey,
      provider: row.provider,
      encryptedKeyBlob: row.encryptedKeyBlob,
      iv: row.iv,
      authTag: row.authTag,
      keyVersion: row.keyVersion,
      masterSecretOverride: input.masterSecretOverride,
    });

    // Best-effort lastUsedAt telemetry update
    try {
      await db
        .update(userByogKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(userByogKeys.id, row.id));
    } catch {
      // Do not fail AI resolution on telemetry update error
    }

    return {
      apiKey,
      source: row.scopeType,
      scopeKey: row.scopeKey,
      keyLast4Mask: row.keyLast4Mask,
      keyVersion: row.keyVersion,
    };
  }

  return null;
}

// ─── Zod Input Schemas ───────────────────────────────────────────────────────

const byogScopeInputSchema = z.object({
  scopeType: z.enum(BYOG_SCOPE_TYPES).default("user"),
  organizationId: z.number().int().positive().optional(),
});

const byogSaveKeyInputSchema = z.object({
  scopeType: z.enum(BYOG_SCOPE_TYPES).default("user"),
  organizationId: z.number().int().positive().optional(),
  apiKey: z.string().trim().min(16, "مفتاح Gemini قصير جداً").max(256, "مفتاح Gemini طويل جداً"),
  label: z.string().trim().max(120).optional(),
});

// ─── tRPC Router (`platformInfraRouter`) ─────────────────────────────────────

export const platformInfraRouter = router({
  storage: router({
    getStatus: protectedProcedure.query((): SovereignStoragePublicStatus => {
      return getSovereignStoragePublicStatus();
    }),
  }),

  pdfQueue: router({
    getStats: protectedProcedure.query((): PdfQueueStats => {
      return getPdfQueueStats();
    }),
  }),

  byog: router({
    getStatus: protectedProcedure
      .input(byogScopeInputSchema.optional())
      .query(async ({ ctx, input }): Promise<ByogPublicStatusDto> => {
        const db = await getDb();
        if (!db) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "قاعدة البيانات غير متاحة حالياً",
          });
        }

        const scopeType: ByogScopeType = input?.scopeType ?? "user";
        let resolvedOrgId: number | null = null;
        let canManageOrgScope = false;

        if (scopeType === "organization") {
          resolvedOrgId = await assertOrgByogAdminAccess(
            db,
            ctx.user.id,
            input?.organizationId,
          );
          canManageOrgScope = true;
        } else if (input?.organizationId) {
          const check = await checkOrgByogAdminAccess(
            db,
            ctx.user.id,
            input.organizationId,
          );
          canManageOrgScope = check.allowed;
        }

        const scopeKey = buildByogScopeKey({
          scopeType,
          userId: scopeType === "user" ? ctx.user.id : null,
          organizationId: scopeType === "organization" ? resolvedOrgId : null,
          provider: BYOG_DEFAULT_PROVIDER,
        });

        const [row] = await db
          .select({
            isActive: userByogKeys.isActive,
            keyLast4Mask: userByogKeys.keyLast4Mask,
            label: userByogKeys.label,
            keyVersion: userByogKeys.keyVersion,
            updatedAt: userByogKeys.updatedAt,
            revokedAt: userByogKeys.revokedAt,
          })
          .from(userByogKeys)
          .where(eq(userByogKeys.scopeKey, scopeKey))
          .limit(1);

        const isActive = Boolean(row?.isActive && !row?.revokedAt);

        return {
          configured: isActive,
          isActive,
          scopeType,
          organizationId: resolvedOrgId,
          provider: BYOG_DEFAULT_PROVIDER,
          keyLast4Mask: isActive ? (row?.keyLast4Mask ?? null) : null,
          label: isActive ? (row?.label ?? null) : null,
          keyVersion: isActive ? (row?.keyVersion ?? null) : null,
          updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
          revokedAt: row?.revokedAt ? row.revokedAt.toISOString() : null,
          canManageOrgScope,
        };
      }),

    saveKey: protectedProcedure
      .input(byogSaveKeyInputSchema)
      .mutation(async ({ ctx, input }): Promise<ByogSaveKeyResponseDto> => {
        const db = await getDb();
        if (!db) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "قاعدة البيانات غير متاحة حالياً",
          });
        }

        const scopeType: ByogScopeType = input.scopeType;
        let resolvedOrgId: number | null = null;
        if (scopeType === "organization") {
          resolvedOrgId = await assertOrgByogAdminAccess(
            db,
            ctx.user.id,
            input.organizationId,
          );
        }

        const scopeKey = buildByogScopeKey({
          scopeType,
          userId: scopeType === "user" ? ctx.user.id : null,
          organizationId: scopeType === "organization" ? resolvedOrgId : null,
          provider: BYOG_DEFAULT_PROVIDER,
        });

        const envelope = encryptByogApiKey({
          scopeType,
          scopeKey,
          provider: BYOG_DEFAULT_PROVIDER,
          apiKey: input.apiKey,
          keyVersion: BYOG_VAULT_CURRENT_KEY_VERSION,
        });

        const cleanLabel = input.label?.trim() || null;
        const now = new Date();

        await db
          .insert(userByogKeys)
          .values({
            scopeType,
            scopeKey,
            userId: scopeType === "user" ? ctx.user.id : null,
            organizationId: scopeType === "organization" ? resolvedOrgId : null,
            provider: BYOG_DEFAULT_PROVIDER,
            encryptedKeyBlob: envelope.encryptedKeyBlob,
            iv: envelope.iv,
            authTag: envelope.authTag,
            keyVersion: envelope.keyVersion,
            keyLast4Mask: envelope.keyLast4Mask,
            label: cleanLabel,
            isActive: true,
            createdByUserId: ctx.user.id,
            revokedAt: null,
          })
          .onDuplicateKeyUpdate({
            set: {
              encryptedKeyBlob: envelope.encryptedKeyBlob,
              iv: envelope.iv,
              authTag: envelope.authTag,
              keyVersion: envelope.keyVersion,
              keyLast4Mask: envelope.keyLast4Mask,
              label: cleanLabel,
              isActive: true,
              createdByUserId: ctx.user.id,
              revokedAt: null,
            },
          });

        // Immutable audit log — strictly ZERO raw API key or ciphertext!
        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: PLATFORM_INFRA_AUDIT_ACTIONS.byogKeySaved,
          resourceType: "user_byog_keys",
          resourceId: scopeKey,
          metadata: {
            scopeType,
            organizationId: resolvedOrgId,
            provider: BYOG_DEFAULT_PROVIDER,
            keyLast4Mask: envelope.keyLast4Mask,
            keyVersion: envelope.keyVersion,
          },
        });

        return {
          ok: true,
          scopeType,
          organizationId: resolvedOrgId,
          provider: BYOG_DEFAULT_PROVIDER,
          keyLast4Mask: envelope.keyLast4Mask,
          label: cleanLabel,
          keyVersion: envelope.keyVersion,
          isActive: true,
          updatedAt: now.toISOString(),
        };
      }),

    revokeKey: protectedProcedure
      .input(byogScopeInputSchema)
      .mutation(async ({ ctx, input }): Promise<ByogRevokeKeyResponseDto> => {
        const db = await getDb();
        if (!db) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "قاعدة البيانات غير متاحة حالياً",
          });
        }

        const scopeType: ByogScopeType = input.scopeType;
        let resolvedOrgId: number | null = null;
        if (scopeType === "organization") {
          resolvedOrgId = await assertOrgByogAdminAccess(
            db,
            ctx.user.id,
            input.organizationId,
          );
        }

        const scopeKey = buildByogScopeKey({
          scopeType,
          userId: scopeType === "user" ? ctx.user.id : null,
          organizationId: scopeType === "organization" ? resolvedOrgId : null,
          provider: BYOG_DEFAULT_PROVIDER,
        });

        const [existing] = await db
          .select({
            id: userByogKeys.id,
            isActive: userByogKeys.isActive,
          })
          .from(userByogKeys)
          .where(eq(userByogKeys.scopeKey, scopeKey))
          .limit(1);

        if (!existing || !existing.isActive) {
          return {
            ok: true,
            revoked: false,
            scopeType,
            organizationId: resolvedOrgId,
            revokedAt: null,
          };
        }

        const now = new Date();
        // Crypto-shred stored ciphertext on revocation
        await db
          .update(userByogKeys)
          .set({
            encryptedKeyBlob: "REVOKED",
            iv: "",
            authTag: "",
            keyLast4Mask: "REVOKED",
            isActive: false,
            revokedAt: now,
          })
          .where(eq(userByogKeys.id, existing.id));

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: PLATFORM_INFRA_AUDIT_ACTIONS.byogKeyRevoked,
          resourceType: "user_byog_keys",
          resourceId: scopeKey,
          metadata: {
            scopeType,
            organizationId: resolvedOrgId,
            provider: BYOG_DEFAULT_PROVIDER,
            revoked: true,
          },
        });

        return {
          ok: true,
          revoked: true,
          scopeType,
          organizationId: resolvedOrgId,
          revokedAt: now.toISOString(),
        };
      }),
  }),
});

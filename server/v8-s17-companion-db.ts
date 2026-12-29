/**
 * SERS v8.3-S17 — Browser Companion Bridge Database & Security Engine
 *
 * Security & Operational Invariants:
 * 1. Token Hygiene: 32-byte CSPRNG tokens prefixed `sers_cmp_`; ONLY SHA-256 hex hash +
 *    12-char prefix are persisted. Verification uses `crypto.timingSafeEqual`, enforces
 *    `revokedAt IS NULL`, `expiresAt > NOW()`, active org membership (when org-scoped),
 *    and per-endpoint scope checks.
 * 2. Zero-Credential & Zero-Unredacted-PII Firewall: Rejects credential fields (400) and
 *    scans sync/canary/hadori/prefill payloads for Saudi PII (422 + `rejected_pii` audit log
 *    without persisting any raw PII).
 * 3. Evidence Capture: Requires `piiRedactedConfirmed === true`, validates PNG/WebP base64
 *    <= 4 MB, enforces `idempotencyKey` replay without duplicate assets, and creates real
 *    `assets` + `asset_standard_links` (`verificationStatus: "pending_review"`).
 * 4. Assisted Pre-Fill Audit: Strictly enforces `neverAutoClickSave === true` and
 *    `humanConfirmed === true` (400 otherwise).
 * 5. Deterministic HMAC-SHA256 Signed Selector Pack: Auto-seeded idempotently in
 *    `companion_selector_packs` (declarative JSON only; `executableCodeAllowed: false`).
 * 6. Strict User & Active Org Membership Scoping: Zero cross-user / cross-org IDOR.
 */

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  assets,
  assetStandardLinks,
  memberships,
  organizations,
  standardVersions,
} from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import {
  companionDeviceTokens,
  companionSelectorPacks,
  companionSyncLogs,
  type CompanionDeviceTokenRow,
  type CompanionSelectorPackRow,
  type CompanionSyncLogRow,
} from "../drizzle/v8-s17-companion";
import {
  COMPANION_MAX_EVIDENCE_IMAGE_BYTES,
  COMPANION_MAX_TOKEN_TTL_DAYS,
  COMPANION_POLICY_SUMMARY,
  COMPANION_PORTAL_LABELS_AR,
  COMPANION_SCOPES,
  COMPANION_TOKEN_PREFIX,
  DEFAULT_SIGNED_SELECTOR_PACK,
  scanPayloadForUnredactedSaudiPii,
  type CompanionBrowserFamily,
  type CompanionCanaryAlertRequestDto,
  type CompanionDeviceTokenDto,
  type CompanionEvidenceCaptureRequestDto,
  type CompanionEvidenceCaptureResponseDto,
  type CompanionHadoriSyncRequestDto,
  type CompanionIssuedTokenDto,
  type CompanionKpiSyncRequestDto,
  type CompanionOverviewDto,
  type CompanionPayloadSummary,
  type CompanionPortal,
  type CompanionPrefillAuditRequestDto,
  type CompanionPrivacyMode,
  type CompanionScope,
  type CompanionSelectorPackDto,
  type CompanionSelectorPackManifest,
  type CompanionSyncLogDto,
  type CompanionSyncStatus,
} from "../shared/v8-s17-companion-contracts";
import { ENV } from "./_core/env";
import { getDb } from "./db";

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const DEFAULT_COMPANION_STANDARD_KEYS = ["SA-TEACHER-PERF-04"] as const;

const STANDARD_FALLBACK_TITLES_AR: Readonly<Record<string, string>> = {
  "SA-TEACHER-PERF-04":
    "التنويع في استراتيجيات التدريس وتوظيف التقنية والمنصات التعليمية",
  "SA-TEACHER-PERF-07": "توظيف تقنيات ووسائل التعلم المناسبة",
  "SA-TEACHER-PERF-08": "تحسين نتائج المتعلمين ومتابعة التقدم الدراسي",
  "ETEC-2026-IND-01": "القيادة المدرسية وتوثيق الشواهد المؤسسية",
};

const MASKED_STAFF_REF_REGEX = /^[A-Za-z]{2,8}-[A-Za-z0-9]{2,12}$/;

// ─── Structured Error for HTTP Layer ────────────────────────────────────────

export class CompanionHttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "CompanionHttpError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

// ─── DB Helpers ─────────────────────────────────────────────────────────────

export async function requireCompanionDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً.",
    });
  }
  return db;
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

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function hashBearerToken(plainToken: string): string {
  return createHash("sha256").update(plainToken, "utf8").digest("hex");
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length || aHex.length === 0 || aHex.length % 2 !== 0) {
    return false;
  }
  try {
    const bufA = Buffer.from(aHex, "hex");
    const bufB = Buffer.from(bHex, "hex");
    if (bufA.length !== bufB.length) return false;
    return timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJsonStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJsonStringify(v)}`)
    .join(",")}}`;
}

// ─── Selector Pack Signing & Idempotent Seeding ─────────────────────────────

function getSelectorPackSigningSecret(): string {
  const configured = (ENV.cookieSecret || "").trim();
  return configured.length > 0
    ? configured
    : "sers-companion-selector-pack-key";
}

export function computeSelectorPackSignature(
  manifest: CompanionSelectorPackManifest,
): string {
  const canonical = canonicalJsonStringify(manifest);
  return createHmac("sha256", getSelectorPackSigningSecret())
    .update(canonical, "utf8")
    .digest("hex");
}

export function verifySelectorPackSignature(
  manifest: CompanionSelectorPackManifest,
  signatureHex: string,
): boolean {
  const expected = computeSelectorPackSignature(manifest);
  return timingSafeHexEqual(expected, signatureHex);
}

function mapSelectorPackRowToDto(
  row: CompanionSelectorPackRow,
): CompanionSelectorPackDto {
  return {
    id: row.id,
    version: row.version,
    manifest: row.manifestJson,
    signatureHex: row.signatureHex,
    isActive: row.isActive,
    createdAt: toIsoString(row.createdAt) ?? new Date().toISOString(),
  };
}

export async function ensureDefaultSelectorPackSeeded(): Promise<CompanionSelectorPackDto> {
  const db = await requireCompanionDb();
  const expectedSignature = computeSelectorPackSignature(
    DEFAULT_SIGNED_SELECTOR_PACK,
  );

  const [existing] = await db
    .select()
    .from(companionSelectorPacks)
    .where(
      eq(companionSelectorPacks.version, DEFAULT_SIGNED_SELECTOR_PACK.version),
    )
    .limit(1);

  if (existing) {
    if (existing.signatureHex !== expectedSignature) {
      await db
        .update(companionSelectorPacks)
        .set({
          manifestJson: DEFAULT_SIGNED_SELECTOR_PACK,
          signatureHex: expectedSignature,
          isActive: true,
        })
        .where(eq(companionSelectorPacks.id, existing.id));
      return {
        ...mapSelectorPackRowToDto(existing),
        manifest: DEFAULT_SIGNED_SELECTOR_PACK,
        signatureHex: expectedSignature,
        isActive: true,
      };
    }
    return mapSelectorPackRowToDto(existing);
  }

  try {
    const [insertRes] = await db.insert(companionSelectorPacks).values({
      version: DEFAULT_SIGNED_SELECTOR_PACK.version,
      manifestJson: DEFAULT_SIGNED_SELECTOR_PACK,
      signatureHex: expectedSignature,
      isActive: true,
    });
    const insertedId = extractInsertId(insertRes);
    const [created] = await db
      .select()
      .from(companionSelectorPacks)
      .where(eq(companionSelectorPacks.id, insertedId))
      .limit(1);
    if (created) return mapSelectorPackRowToDto(created);
  } catch (error) {
    if (!isMysqlDuplicateError(error)) {
      throw error;
    }
  }

  const [raced] = await db
    .select()
    .from(companionSelectorPacks)
    .where(
      eq(companionSelectorPacks.version, DEFAULT_SIGNED_SELECTOR_PACK.version),
    )
    .limit(1);
  if (!raced) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر تهيئة حزمة المحددات الموقّعة.",
    });
  }
  return mapSelectorPackRowToDto(raced);
}

export async function getActiveSelectorPack(): Promise<CompanionSelectorPackDto> {
  const db = await requireCompanionDb();
  const [active] = await db
    .select()
    .from(companionSelectorPacks)
    .where(eq(companionSelectorPacks.isActive, true))
    .orderBy(desc(companionSelectorPacks.createdAt), desc(companionSelectorPacks.id))
    .limit(1);

  if (active) {
    if (
      active.version === DEFAULT_SIGNED_SELECTOR_PACK.version &&
      !verifySelectorPackSignature(active.manifestJson, active.signatureHex)
    ) {
      return ensureDefaultSelectorPackSeeded();
    }
    return mapSelectorPackRowToDto(active);
  }
  return ensureDefaultSelectorPackSeeded();
}

// ─── Strict Active Organization Membership Guard ────────────────────────────

export async function assertActiveOrgMembershipForCompanion(
  db: DbInstance,
  userId: number,
  organizationId: number | null | undefined,
): Promise<number | null> {
  if (organizationId === null || organizationId === undefined) {
    return null;
  }
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "معرّف المؤسسة التعليمية غير صالح.",
    });
  }

  const [membershipRow] = await db
    .select({
      membershipId: memberships.id,
      orgStatus: organizations.status,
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

  if (!membershipRow || membershipRow.orgStatus !== "active") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "ليست لديك عضوية نشطة في هذه المؤسسة التعليمية.",
    });
  }

  return organizationId;
}

// ─── DTO Mappers ────────────────────────────────────────────────────────────

function mapTokenRowToDto(row: CompanionDeviceTokenRow): CompanionDeviceTokenDto {
  const now = Date.now();
  const expiresAtDate =
    row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
  const isActive = row.revokedAt === null && expiresAtDate.getTime() > now;
  const scopes = Array.isArray(row.scopesJson) ? row.scopesJson : [];
  return {
    id: row.id,
    userId: row.userId,
    organizationId: row.organizationId ?? null,
    deviceLabelAr: row.deviceLabelAr,
    browserFamily: row.browserFamily,
    tokenPrefix: row.tokenPrefix,
    scopes,
    privacyMode: row.privacyMode,
    lastUsedAt: toIsoString(row.lastUsedAt),
    expiresAt: toIsoString(row.expiresAt) ?? new Date().toISOString(),
    revokedAt: toIsoString(row.revokedAt),
    isActive,
    createdAt: toIsoString(row.createdAt) ?? new Date().toISOString(),
  };
}

function mapSyncLogRowToDto(row: CompanionSyncLogRow): CompanionSyncLogDto {
  return {
    id: row.id,
    tokenId: row.tokenId ?? null,
    userId: row.userId,
    organizationId: row.organizationId ?? null,
    portal: row.portal,
    actionKind: row.actionKind,
    schoolMinistryCode: row.schoolMinistryCode ?? null,
    itemCount: row.itemCount,
    piiRedactedCount: row.piiRedactedCount,
    evidenceAssetId: row.evidenceAssetId ?? null,
    idempotencyKey: row.idempotencyKey,
    status: row.status,
    summaryAr: row.summaryAr,
    payloadSummary:
      row.payloadSummaryJson && typeof row.payloadSummaryJson === "object"
        ? row.payloadSummaryJson
        : {},
    createdAt: toIsoString(row.createdAt) ?? new Date().toISOString(),
  };
}

// ─── Token Lifecycle Operations ─────────────────────────────────────────────

export async function createCompanionPairingTokenForUser(params: {
  userId: number;
  organizationId?: number | null;
  deviceLabelAr: string;
  browserFamily: CompanionBrowserFamily;
  scopes: readonly CompanionScope[];
  privacyMode: CompanionPrivacyMode;
  ttlDays?: number;
}): Promise<CompanionIssuedTokenDto> {
  const db = await requireCompanionDb();
  const verifiedOrgId = await assertActiveOrgMembershipForCompanion(
    db,
    params.userId,
    params.organizationId ?? null,
  );

  const uniqueScopes = Array.from(
    new Set(
      params.scopes.filter((scope): scope is CompanionScope =>
        (COMPANION_SCOPES as readonly string[]).includes(scope),
      ),
    ),
  );
  if (uniqueScopes.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يجب اختيار صلاحية واحدة على الأقل لرمز الجسر المرافق.",
    });
  }

  const ttlDays =
    params.ttlDays === undefined
      ? COMPANION_MAX_TOKEN_TTL_DAYS
      : Math.trunc(params.ttlDays);
  if (ttlDays < 1 || ttlDays > COMPANION_MAX_TOKEN_TTL_DAYS) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `مدة صلاحية الرمز يجب أن تكون بين 1 و ${COMPANION_MAX_TOKEN_TTL_DAYS} يوماً.`,
    });
  }

  const rawSecret = randomBytes(32).toString("base64url");
  const plainToken = `${COMPANION_TOKEN_PREFIX}${rawSecret}`;
  const tokenPrefix = plainToken.slice(0, 12);
  const tokenHash = hashBearerToken(plainToken);
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
  const cleanLabel = params.deviceLabelAr.trim().slice(0, 120);

  const [insertRes] = await db.insert(companionDeviceTokens).values({
    userId: params.userId,
    organizationId: verifiedOrgId,
    deviceLabelAr: cleanLabel,
    browserFamily: params.browserFamily,
    tokenPrefix,
    tokenHash,
    scopesJson: uniqueScopes,
    privacyMode: params.privacyMode,
    expiresAt,
  });
  const tokenId = extractInsertId(insertRes);

  const [createdRow] = await db
    .select()
    .from(companionDeviceTokens)
    .where(eq(companionDeviceTokens.id, tokenId))
    .limit(1);

  if (!createdRow) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر استرجاع رمز الربط بعد إنشائه.",
    });
  }

  await db.insert(auditLogs).values({
    actorUserId: params.userId,
    action: "companion.token.created",
    resourceType: "companion_device_token",
    resourceId: String(tokenId),
    metadata: {
      organizationId: verifiedOrgId,
      browserFamily: params.browserFamily,
      privacyMode: params.privacyMode,
      tokenPrefix,
      scopeCount: uniqueScopes.length,
      ttlDays,
    },
  });

  return {
    token: mapTokenRowToDto(createdRow),
    plainToken,
    warningAr:
      "يُعرض رمز الربط مرة واحدة فقط الآن ولا يُخزّن نصياً في الخادم. انسخه إلى إضافة سيرس المرافقة فوراً.",
  };
}

export type CompanionTokenAuthResult =
  | {
      readonly ok: true;
      readonly row: CompanionDeviceTokenRow;
      readonly dto: CompanionDeviceTokenDto;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "missing_or_malformed"
        | "not_found"
        | "revoked"
        | "expired"
        | "org_membership_inactive";
    };

export async function authenticateCompanionBearerToken(
  rawToken: string,
): Promise<CompanionTokenAuthResult> {
  const trimmed = rawToken.trim();
  if (!trimmed.startsWith(COMPANION_TOKEN_PREFIX) || trimmed.length < 24) {
    return { ok: false, reason: "missing_or_malformed" };
  }

  const db = await requireCompanionDb();
  const candidateHash = hashBearerToken(trimmed);

  const [row] = await db
    .select()
    .from(companionDeviceTokens)
    .where(eq(companionDeviceTokens.tokenHash, candidateHash))
    .limit(1);

  if (!row || !timingSafeHexEqual(row.tokenHash, candidateHash)) {
    return { ok: false, reason: "not_found" };
  }

  if (row.revokedAt !== null) {
    return { ok: false, reason: "revoked" };
  }

  const expiresAtDate =
    row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
  if (expiresAtDate.getTime() <= Date.now()) {
    return { ok: false, reason: "expired" };
  }

  if (row.organizationId !== null) {
    const [activeMembership] = await db
      .select({ id: memberships.id, orgStatus: organizations.status })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.organizationId, row.organizationId),
          eq(memberships.userId, row.userId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1);

    if (!activeMembership || activeMembership.orgStatus !== "active") {
      return { ok: false, reason: "org_membership_inactive" };
    }
  }

  const now = new Date();
  await db
    .update(companionDeviceTokens)
    .set({ lastUsedAt: now })
    .where(eq(companionDeviceTokens.id, row.id));

  const updatedRow: CompanionDeviceTokenRow = {
    ...row,
    lastUsedAt: now,
  };
  return {
    ok: true,
    row: updatedRow,
    dto: mapTokenRowToDto(updatedRow),
  };
}

export function tokenHasScope(
  token: CompanionDeviceTokenDto,
  requiredScope: CompanionScope,
): boolean {
  return token.scopes.includes(requiredScope);
}

export async function listCompanionTokensForUser(params: {
  userId: number;
  organizationId?: number | null;
}): Promise<CompanionDeviceTokenDto[]> {
  const db = await requireCompanionDb();
  const verifiedOrgId = await assertActiveOrgMembershipForCompanion(
    db,
    params.userId,
    params.organizationId ?? null,
  );

  const conditions = [eq(companionDeviceTokens.userId, params.userId)];
  if (verifiedOrgId !== null) {
    conditions.push(eq(companionDeviceTokens.organizationId, verifiedOrgId));
  }

  const rows = await db
    .select()
    .from(companionDeviceTokens)
    .where(and(...conditions))
    .orderBy(desc(companionDeviceTokens.createdAt), desc(companionDeviceTokens.id))
    .limit(100);

  return rows.map(mapTokenRowToDto);
}

export async function revokeCompanionTokenForUser(params: {
  userId: number;
  tokenId: number;
}): Promise<CompanionDeviceTokenDto> {
  const db = await requireCompanionDb();
  const [existing] = await db
    .select()
    .from(companionDeviceTokens)
    .where(
      and(
        eq(companionDeviceTokens.id, params.tokenId),
        eq(companionDeviceTokens.userId, params.userId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "رمز الربط غير موجود أو لا يخص حسابك.",
    });
  }

  const revokedAt = existing.revokedAt ?? new Date();
  if (existing.revokedAt === null) {
    await db
      .update(companionDeviceTokens)
      .set({ revokedAt })
      .where(
        and(
          eq(companionDeviceTokens.id, existing.id),
          eq(companionDeviceTokens.userId, params.userId),
        ),
      );

    await db.insert(auditLogs).values({
      actorUserId: params.userId,
      action: "companion.token.revoked",
      resourceType: "companion_device_token",
      resourceId: String(existing.id),
      metadata: {
        tokenPrefix: existing.tokenPrefix,
        organizationId: existing.organizationId ?? null,
      },
    });
  }

  return mapTokenRowToDto({
    ...existing,
    revokedAt,
  });
}

export async function revokeAllCompanionTokensForUser(params: {
  userId: number;
  organizationId?: number | null;
}): Promise<{ revokedCount: number }> {
  const db = await requireCompanionDb();
  const verifiedOrgId = await assertActiveOrgMembershipForCompanion(
    db,
    params.userId,
    params.organizationId ?? null,
  );

  const conditions = [
    eq(companionDeviceTokens.userId, params.userId),
    isNull(companionDeviceTokens.revokedAt),
  ];
  if (verifiedOrgId !== null) {
    conditions.push(eq(companionDeviceTokens.organizationId, verifiedOrgId));
  }

  const activeRows = await db
    .select({ id: companionDeviceTokens.id })
    .from(companionDeviceTokens)
    .where(and(...conditions));

  if (activeRows.length === 0) {
    return { revokedCount: 0 };
  }

  const now = new Date();
  await db
    .update(companionDeviceTokens)
    .set({ revokedAt: now })
    .where(and(...conditions));

  await db.insert(auditLogs).values({
    actorUserId: params.userId,
    action: "companion.tokens.revoked_all",
    resourceType: "companion_device_token",
    resourceId: String(params.userId),
    metadata: {
      organizationId: verifiedOrgId,
      revokedCount: activeRows.length,
    },
  });

  return { revokedCount: activeRows.length };
}

// ─── Sync Logs & Overview Queries ───────────────────────────────────────────

export async function listCompanionSyncLogsForUser(params: {
  userId: number;
  organizationId?: number | null;
  portal?: CompanionPortal;
  status?: CompanionSyncStatus;
  limit?: number;
}): Promise<CompanionSyncLogDto[]> {
  const db = await requireCompanionDb();
  const verifiedOrgId = await assertActiveOrgMembershipForCompanion(
    db,
    params.userId,
    params.organizationId ?? null,
  );

  const conditions = [eq(companionSyncLogs.userId, params.userId)];
  if (verifiedOrgId !== null) {
    conditions.push(eq(companionSyncLogs.organizationId, verifiedOrgId));
  }
  if (params.portal) {
    conditions.push(eq(companionSyncLogs.portal, params.portal));
  }
  if (params.status) {
    conditions.push(eq(companionSyncLogs.status, params.status));
  }

  const safeLimit = Math.max(1, Math.min(200, Math.trunc(params.limit ?? 50)));
  const rows = await db
    .select()
    .from(companionSyncLogs)
    .where(and(...conditions))
    .orderBy(desc(companionSyncLogs.createdAt), desc(companionSyncLogs.id))
    .limit(safeLimit);

  return rows.map(mapSyncLogRowToDto);
}

export async function getCompanionOverviewForUser(params: {
  userId: number;
  organizationId?: number | null;
}): Promise<CompanionOverviewDto> {
  const [selectorPack, tokens, recentLogs] = await Promise.all([
    ensureDefaultSelectorPackSeeded(),
    listCompanionTokensForUser({
      userId: params.userId,
      organizationId: params.organizationId ?? null,
    }),
    listCompanionSyncLogsForUser({
      userId: params.userId,
      organizationId: params.organizationId ?? null,
      limit: 50,
    }),
  ]);

  let activeTokensCount = 0;
  let revokedTokensCount = 0;
  for (const token of tokens) {
    if (token.isActive) activeTokensCount += 1;
    if (token.revokedAt !== null) revokedTokensCount += 1;
  }

  let evidenceCapturedCount = 0;
  let piiRejectedCount = 0;
  let circuitBreakerTripsCount = 0;
  let totalRedactedPiiItems = 0;
  for (const log of recentLogs) {
    if (log.actionKind === "evidence_capture" && log.status === "accepted") {
      evidenceCapturedCount += 1;
    }
    if (log.status === "rejected_pii") {
      piiRejectedCount += 1;
    }
    if (log.status === "circuit_breaker_tripped") {
      circuitBreakerTripsCount += 1;
    }
    totalRedactedPiiItems += log.piiRedactedCount;
  }

  return {
    policy: COMPANION_POLICY_SUMMARY,
    selectorPack,
    stats: {
      activeTokensCount,
      revokedTokensCount,
      totalSyncCount: recentLogs.length,
      evidenceCapturedCount,
      piiRejectedCount,
      circuitBreakerTripsCount,
      totalRedactedPiiItems,
    },
    tokens,
    recentLogs,
  };
}

// ─── Helper: Record PII Rejection Audit Log (Zero Raw PII Persisted) ────────

async function recordRejectedPiiSyncLog(params: {
  db: DbInstance;
  token: CompanionDeviceTokenRow;
  portal: CompanionPortal;
  actionKind:
    | "kpi_sync"
    | "hadori_attendance"
    | "assisted_prefill_audit"
    | "canary_telemetry";
  idempotencyKey: string;
  schoolMinistryCode?: string | null;
  reasons: readonly string[];
  detectedCount: number;
}): Promise<number> {
  const safeIdemKey = `${params.idempotencyKey.slice(0, 96)}:pii:${randomBytes(4).toString("hex")}`;
  const portalAr = COMPANION_PORTAL_LABELS_AR[params.portal];
  const [res] = await params.db.insert(companionSyncLogs).values({
    tokenId: params.token.id,
    userId: params.token.userId,
    organizationId: params.token.organizationId ?? null,
    portal: params.portal,
    actionKind: params.actionKind,
    schoolMinistryCode: params.schoolMinistryCode?.trim().slice(0, 32) || null,
    itemCount: 0,
    piiRedactedCount: 0,
    evidenceAssetId: null,
    idempotencyKey: safeIdemKey,
    status: "rejected_pii",
    summaryAr: `رفض الحمولة تلقائياً من ${portalAr} لاحتوائها على بيانات شخصية غير مطموسة (PDPL).`,
    payloadSummaryJson: {
      rejectedReason: "unredacted_saudi_pii_detected",
      detectedCount: params.detectedCount,
      reasons: [...params.reasons],
    },
  });
  return extractInsertId(res);
}

export async function rejectCompanionPiiPayload(params: {
  token: CompanionDeviceTokenRow;
  portal: CompanionPortal;
  actionKind:
    | "kpi_sync"
    | "hadori_attendance"
    | "assisted_prefill_audit"
    | "canary_telemetry";
  idempotencyKey: string;
  schoolMinistryCode?: string | null;
  reasons: readonly string[];
  detectedCount: number;
}): Promise<never> {
  const db = await requireCompanionDb();
  const logId = await recordRejectedPiiSyncLog({
    db,
    token: params.token,
    portal: params.portal,
    actionKind: params.actionKind,
    idempotencyKey: params.idempotencyKey,
    schoolMinistryCode: params.schoolMinistryCode ?? null,
    reasons: params.reasons,
    detectedCount: params.detectedCount,
  });
  throw new CompanionHttpError(
    422,
    "UNREDACTED_PII_DETECTED",
    "تم رفض الحمولة لاحتوائها على بيانات شخصية غير مطموسة (PDPL).",
    { logId, reasons: [...params.reasons] },
  );
}

// ─── Helper: Validate Evidence Capture Image Data URL ───────────────────────

function parseAndValidateEvidenceImage(imageDataUrl: string): {
  mimeType: "image/png" | "image/webp";
  extension: ".png" | ".webp";
  byteLength: number;
  sha256Hex: string;
} {
  let mimeType: "image/png" | "image/webp";
  let extension: ".png" | ".webp";
  let base64Body: string;

  if (imageDataUrl.startsWith("data:image/png;base64,")) {
    mimeType = "image/png";
    extension = ".png";
    base64Body = imageDataUrl.slice("data:image/png;base64,".length);
  } else if (imageDataUrl.startsWith("data:image/webp;base64,")) {
    mimeType = "image/webp";
    extension = ".webp";
    base64Body = imageDataUrl.slice("data:image/webp;base64,".length);
  } else {
    throw new CompanionHttpError(
      400,
      "INVALID_IMAGE_FORMAT",
      "يجب أن تبدأ لقطة الشاهد بـ data:image/png;base64, أو data:image/webp;base64, فقط.",
    );
  }

  const trimmedBase64 = base64Body.trim();
  if (
    trimmedBase64.length === 0 ||
    !/^[A-Za-z0-9+/=]+$/.test(trimmedBase64)
  ) {
    throw new CompanionHttpError(
      400,
      "INVALID_IMAGE_BASE64",
      "بيانات الصورة Base64 غير صالحة.",
    );
  }

  const decoded = Buffer.from(trimmedBase64, "base64");
  if (decoded.length === 0) {
    throw new CompanionHttpError(
      400,
      "EMPTY_IMAGE_DATA",
      "محتوى لقطة الشاهد فارغ.",
    );
  }
  if (decoded.length > COMPANION_MAX_EVIDENCE_IMAGE_BYTES) {
    throw new CompanionHttpError(
      413,
      "IMAGE_TOO_LARGE",
      "حجم لقطة الشاهد يتجاوز الحد الأقصى المسموح به (4 ميجابايت).",
    );
  }

  const sha256Hex = createHash("sha256").update(decoded).digest("hex");
  return {
    mimeType,
    extension,
    byteLength: decoded.length,
    sha256Hex,
  };
}

// ─── 1. Evidence Capture Ingestion ──────────────────────────────────────────

export async function recordCompanionEvidenceCapture(params: {
  token: CompanionDeviceTokenRow;
  input: CompanionEvidenceCaptureRequestDto;
}): Promise<CompanionEvidenceCaptureResponseDto> {
  const db = await requireCompanionDb();
  const { token, input } = params;

  if (input.piiRedactedConfirmed !== true) {
    throw new CompanionHttpError(
      400,
      "PII_REDACTION_CONFIRMATION_REQUIRED",
      "يجب تأكيد طمس البيانات الشخصية محلياً (piiRedactedConfirmed: true) قبل إرسال الشاهد.",
    );
  }

  const imageInfo = parseAndValidateEvidenceImage(input.imageDataUrl);
  const idemKey = input.idempotencyKey.trim().slice(0, 128);
  if (idemKey.length < 4) {
    throw new CompanionHttpError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "مفتاح عدم التكرار (idempotencyKey) مطلوب.",
    );
  }

  // Scan text metadata fields (excluding imageDataUrl & idempotencyKey) for accidental PII
  const metadataPiiScan = scanPayloadForUnredactedSaudiPii({
    titleAr: input.titleAr,
    notesAr: input.notesAr ?? null,
    schoolMinistryCode: input.schoolMinistryCode ?? null,
  });
  if (metadataPiiScan.detected) {
    throw new CompanionHttpError(
      422,
      "UNREDACTED_PII_IN_METADATA",
      "تم رصد بيانات شخصية غير مطموسة في عنوان أو ملاحظات الشاهد. يرجى إزالتها قبل الإرسال.",
      { reasons: metadataPiiScan.reasons },
    );
  }

  // Idempotent replay check
  const [existingLog] = await db
    .select()
    .from(companionSyncLogs)
    .where(eq(companionSyncLogs.idempotencyKey, idemKey))
    .limit(1);

  if (existingLog) {
    if (existingLog.userId !== token.userId) {
      throw new CompanionHttpError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "مفتاح عدم التكرار مستخدم مسبقاً في نطاق آخر.",
      );
    }
    const existingStandardKeys = Array.isArray(
      existingLog.payloadSummaryJson?.linkedStandardKeys,
    )
      ? (existingLog.payloadSummaryJson.linkedStandardKeys as readonly string[])
      : [...DEFAULT_COMPANION_STANDARD_KEYS];
    return {
      ok: true,
      assetId: existingLog.evidenceAssetId ?? 0,
      logId: existingLog.id,
      deduplicated: true,
      verificationStatus: "pending_review",
      linkedStandardKeys: existingStandardKeys,
    };
  }

  const targetStandardKeys =
    input.standardKeys && input.standardKeys.length > 0
      ? Array.from(
          new Set(
            input.standardKeys
              .map(k => k.trim())
              .filter(k => k.length > 0 && k.length <= 128),
          ),
        ).slice(0, 5)
      : [...DEFAULT_COMPANION_STANDARD_KEYS];

  const piiRedactedCount = Math.max(0, Math.trunc(input.piiRedactedCount ?? 0));
  const schoolMinistryCode = input.schoolMinistryCode?.trim().slice(0, 32) || null;
  const portalAr = COMPANION_PORTAL_LABELS_AR[input.portal];
  const observedAt = new Date();
  const titleAr = input.titleAr.trim().slice(0, 255);
  const summaryAr =
    `التقاط شاهد مطموس محلياً من ${portalAr}: ${titleAr}`.slice(0, 255);

  try {
    return await db.transaction(async tx => {
      const storageKey = `companion/${token.userId}/${input.portal}/${imageInfo.sha256Hex.slice(0, 32)}${imageInfo.extension}`;

      const [assetRes] = await tx.insert(assets).values({
        creatorUserId: token.userId,
        ownerType: token.organizationId ? "organization" : "personal",
        ownerUserId: token.organizationId ? null : token.userId,
        ownerOrganizationId: token.organizationId ?? null,
        kind: "file",
        title: titleAr,
        storageKey,
        mimeType: imageInfo.mimeType,
        fileSize: imageInfo.byteLength,
        metadata: {
          sourceChannel: "companion_capture",
          portal: input.portal,
          piiRedactedConfirmed: true,
          piiRedactedCount,
          schoolMinistryCode,
          idempotencyKey: idemKey,
          sha256: imageInfo.sha256Hex,
          notesAr: input.notesAr?.trim().slice(0, 500) ?? null,
        },
      });
      const assetId = extractInsertId(assetRes);

      // Resolve active standardVersions (self-seeding cleanly if absent in a fresh DB)
      const existingStdRows = await tx
        .select({
          id: standardVersions.id,
          standardKey: standardVersions.standardKey,
        })
        .from(standardVersions)
        .where(
          and(
            inArray(standardVersions.standardKey, targetStandardKeys),
            eq(standardVersions.isActive, true),
          ),
        );

      const stdMap = new Map<string, number>();
      for (const row of existingStdRows) {
        if (!stdMap.has(row.standardKey)) {
          stdMap.set(row.standardKey, row.id);
        }
      }

      for (const stdKey of targetStandardKeys) {
        if (!stdMap.has(stdKey)) {
          const [stdRes] = await tx.insert(standardVersions).values({
            standardKey: stdKey,
            version: "moe-ed2",
            title: STANDARD_FALLBACK_TITLES_AR[stdKey] ?? stdKey,
            isActive: true,
          });
          stdMap.set(stdKey, extractInsertId(stdRes));
        }
      }

      for (const stdKey of targetStandardKeys) {
        const standardVersionId = stdMap.get(stdKey);
        if (!standardVersionId) continue;
        await tx.insert(assetStandardLinks).values({
          assetId,
          standardVersionId,
          note: summaryAr,
          observedAt,
          verificationStatus: "pending_review",
        });
      }

      const [logRes] = await tx.insert(companionSyncLogs).values({
        tokenId: token.id,
        userId: token.userId,
        organizationId: token.organizationId ?? null,
        portal: input.portal,
        actionKind: "evidence_capture",
        schoolMinistryCode,
        itemCount: 1,
        piiRedactedCount,
        evidenceAssetId: assetId,
        idempotencyKey: idemKey,
        status: "accepted",
        summaryAr,
        payloadSummaryJson: {
          mimeType: imageInfo.mimeType,
          fileSizeBytes: imageInfo.byteLength,
          sha256Prefix: imageInfo.sha256Hex.slice(0, 16),
          piiRedactedConfirmed: true,
          verificationStatus: "pending_review",
          linkedStandardKeys: targetStandardKeys,
        },
      });
      const logId = extractInsertId(logRes);

      return {
        ok: true as const,
        assetId,
        logId,
        deduplicated: false,
        verificationStatus: "pending_review" as const,
        linkedStandardKeys: targetStandardKeys,
      };
    });
  } catch (error) {
    if (isMysqlDuplicateError(error)) {
      const [raced] = await db
        .select()
        .from(companionSyncLogs)
        .where(eq(companionSyncLogs.idempotencyKey, idemKey))
        .limit(1);
      if (raced && raced.userId === token.userId) {
        return {
          ok: true,
          assetId: raced.evidenceAssetId ?? 0,
          logId: raced.id,
          deduplicated: true,
          verificationStatus: "pending_review",
          linkedStandardKeys: targetStandardKeys,
        };
      }
    }
    throw error;
  }
}

// ─── 2. KPI Sync Ingestion (Zero Unredacted PII Firewall) ───────────────────

export async function recordCompanionKpiSync(params: {
  token: CompanionDeviceTokenRow;
  input: CompanionKpiSyncRequestDto;
}): Promise<{
  ok: true;
  logId: number;
  deduplicated: boolean;
  status: CompanionSyncStatus;
}> {
  const db = await requireCompanionDb();
  const { token, input } = params;
  const idemKey = input.idempotencyKey.trim().slice(0, 128);

  const piiScan = scanPayloadForUnredactedSaudiPii(input);
  if (piiScan.detected) {
    const logId = await recordRejectedPiiSyncLog({
      db,
      token,
      portal: input.portal,
      actionKind: "kpi_sync",
      idempotencyKey: idemKey,
      schoolMinistryCode: input.schoolMinistryCode ?? null,
      reasons: piiScan.reasons,
      detectedCount: piiScan.count,
    });
    throw new CompanionHttpError(
      422,
      "UNREDACTED_PII_DETECTED",
      "تم رفض المزامنة لاحتوائها على بيانات شخصية غير مطموسة (PDPL). يُسمح بالمؤشرات الإجمالية فقط.",
      { logId, reasons: piiScan.reasons },
    );
  }

  const [existing] = await db
    .select()
    .from(companionSyncLogs)
    .where(eq(companionSyncLogs.idempotencyKey, idemKey))
    .limit(1);

  if (existing) {
    if (existing.userId !== token.userId) {
      throw new CompanionHttpError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "مفتاح عدم التكرار مستخدم مسبقاً في نطاق آخر.",
      );
    }
    return {
      ok: true,
      logId: existing.id,
      deduplicated: true,
      status: "deduplicated",
    };
  }

  const metricKeys = Object.keys(input.metrics);
  const itemCount = Math.max(
    0,
    Math.trunc(input.itemCount ?? metricKeys.length),
  );
  const piiRedactedCount = Math.max(0, Math.trunc(input.piiRedactedCount ?? 0));
  const portalAr = COMPANION_PORTAL_LABELS_AR[input.portal];
  const summaryAr = (
    input.summaryAr?.trim() ||
    `مزامنة ${itemCount} مؤشر إجمالي من ${portalAr}`
  ).slice(0, 255);

  const payloadSummary: Record<
    string,
    string | number | boolean | null | readonly string[]
  > = {
    periodLabelAr: input.periodLabelAr?.trim().slice(0, 80) ?? null,
    metricKeys: metricKeys.slice(0, 32),
  };
  for (const key of metricKeys.slice(0, 24)) {
    const val = input.metrics[key];
    if (
      typeof val === "number" ||
      typeof val === "boolean" ||
      typeof val === "string"
    ) {
      payloadSummary[`m_${key.slice(0, 48)}`] =
        typeof val === "string" ? val.slice(0, 120) : val;
    }
  }

  const [res] = await db.insert(companionSyncLogs).values({
    tokenId: token.id,
    userId: token.userId,
    organizationId: token.organizationId ?? null,
    portal: input.portal,
    actionKind: "kpi_sync",
    schoolMinistryCode: input.schoolMinistryCode?.trim().slice(0, 32) || null,
    itemCount,
    piiRedactedCount,
    evidenceAssetId: null,
    idempotencyKey: idemKey,
    status: "accepted",
    summaryAr,
    payloadSummaryJson: payloadSummary,
  });

  return {
    ok: true,
    logId: extractInsertId(res),
    deduplicated: false,
    status: "accepted",
  };
}

// ─── 3. Hadori + Faris Anonymized Attendance Bridge (SCH-TIMING Handoff) ────

export async function recordCompanionHadoriSync(params: {
  token: CompanionDeviceTokenRow;
  input: CompanionHadoriSyncRequestDto;
}): Promise<{
  ok: true;
  logId: number;
  deduplicated: boolean;
  handoffTarget: "SCH-TIMING";
  waitingSlotsSuggested: number;
}> {
  const db = await requireCompanionDb();
  const { token, input } = params;
  const portal: CompanionPortal = input.portal ?? "hadori";
  const idemKey = input.idempotencyKey.trim().slice(0, 128);

  const piiScan = scanPayloadForUnredactedSaudiPii(input);
  if (piiScan.detected) {
    const logId = await recordRejectedPiiSyncLog({
      db,
      token,
      portal,
      actionKind: "hadori_attendance",
      idempotencyKey: idemKey,
      schoolMinistryCode: input.schoolMinistryCode ?? null,
      reasons: piiScan.reasons,
      detectedCount: piiScan.count,
    });
    throw new CompanionHttpError(
      422,
      "UNREDACTED_PII_DETECTED",
      "يُمنع إرسال أرقام الهوية أو البيانات الشخصية الخام في جسر حضوري/فارس. استخدم الرموز المقنّعة مثل STF-001 فقط.",
      { logId, reasons: piiScan.reasons },
    );
  }

  const maskedStaffRefs = input.maskedStaffRefs ?? [];
  for (const entry of maskedStaffRefs) {
    if (!MASKED_STAFF_REF_REGEX.test(entry.staffRef.trim())) {
      throw new CompanionHttpError(
        422,
        "INVALID_MASKED_STAFF_REF",
        "يجب أن تكون مراجع الموظفين بصيغة مقنّعة آمنة مثل STF-001 دون أسماء أو أرقام هوية.",
      );
    }
  }

  const [existing] = await db
    .select()
    .from(companionSyncLogs)
    .where(eq(companionSyncLogs.idempotencyKey, idemKey))
    .limit(1);

  if (existing) {
    if (existing.userId !== token.userId) {
      throw new CompanionHttpError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "مفتاح عدم التكرار مستخدم مسبقاً في نطاق آخر.",
      );
    }
    return {
      ok: true,
      logId: existing.id,
      deduplicated: true,
      handoffTarget: "SCH-TIMING",
      waitingSlotsSuggested: input.waitingSlotsSuggested,
    };
  }

  const absentCount = Math.max(0, Math.trunc(input.absentCount));
  const lateCount = Math.max(0, Math.trunc(input.lateCount));
  const approvedPermissionsCount = Math.max(
    0,
    Math.trunc(input.approvedPermissionsCount),
  );
  const waitingSlotsSuggested = Math.max(
    0,
    Math.trunc(input.waitingSlotsSuggested),
  );
  const piiRedactedCount = Math.max(0, Math.trunc(input.piiRedactedCount ?? 0));
  const itemCount = absentCount + lateCount + approvedPermissionsCount;

  const summaryAr = (
    input.summaryAr?.trim() ||
    `جسر حضوري+فارس: غياب ${absentCount}، تأخر ${lateCount}، استئذان معتمد ${approvedPermissionsCount}، حصص انتظار مقترحة ${waitingSlotsSuggested}`
  ).slice(0, 255);

  const [res] = await db.insert(companionSyncLogs).values({
    tokenId: token.id,
    userId: token.userId,
    organizationId: token.organizationId ?? null,
    portal,
    actionKind: "hadori_attendance",
    schoolMinistryCode: input.schoolMinistryCode?.trim().slice(0, 32) || null,
    itemCount,
    piiRedactedCount,
    evidenceAssetId: null,
    idempotencyKey: idemKey,
    status: "accepted",
    summaryAr,
    payloadSummaryJson: {
      handoffTarget: "SCH-TIMING",
      dateIso: input.dateIso?.trim().slice(0, 32) ?? null,
      absentCount,
      lateCount,
      approvedPermissionsCount,
      waitingSlotsSuggested,
      maskedStaffCount: maskedStaffRefs.length,
      maskedStaffSample: maskedStaffRefs.slice(0, 20).map(s => s.staffRef),
    },
  });

  return {
    ok: true,
    logId: extractInsertId(res),
    deduplicated: false,
    handoffTarget: "SCH-TIMING",
    waitingSlotsSuggested,
  };
}

// ─── 4. Assisted Pre-Fill Audit (`neverAutoClickSave === true` Enforced) ────

export async function recordCompanionPrefillAudit(params: {
  token: CompanionDeviceTokenRow;
  input: CompanionPrefillAuditRequestDto;
}): Promise<{
  ok: true;
  logId: number;
  deduplicated: boolean;
  neverAutoClickSave: true;
  humanConfirmed: true;
}> {
  const db = await requireCompanionDb();
  const { token, input } = params;

  if (input.neverAutoClickSave !== true || input.humanConfirmed !== true) {
    throw new CompanionHttpError(
      400,
      "ASSISTED_PREFILL_SAFETY_VIOLATION",
      "يتطلب توثيق التعبئة المساعدة تأكيد neverAutoClickSave: true و humanConfirmed: true بشكل إلزامي.",
    );
  }

  const idemKey = input.idempotencyKey.trim().slice(0, 128);
  const piiScan = scanPayloadForUnredactedSaudiPii(input);
  if (piiScan.detected) {
    const logId = await recordRejectedPiiSyncLog({
      db,
      token,
      portal: input.portal,
      actionKind: "assisted_prefill_audit",
      idempotencyKey: idemKey,
      schoolMinistryCode: input.schoolMinistryCode ?? null,
      reasons: piiScan.reasons,
      detectedCount: piiScan.count,
    });
    throw new CompanionHttpError(
      422,
      "UNREDACTED_PII_DETECTED",
      "يُسمح بإرسال إحصاءات المطابقة فقط في سجل التعبئة المساعدة دون أي بيانات طلابية.",
      { logId, reasons: piiScan.reasons },
    );
  }

  const [existing] = await db
    .select()
    .from(companionSyncLogs)
    .where(eq(companionSyncLogs.idempotencyKey, idemKey))
    .limit(1);

  if (existing) {
    if (existing.userId !== token.userId) {
      throw new CompanionHttpError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "مفتاح عدم التكرار مستخدم مسبقاً في نطاق آخر.",
      );
    }
    return {
      ok: true,
      logId: existing.id,
      deduplicated: true,
      neverAutoClickSave: true,
      humanConfirmed: true,
    };
  }

  const matchedCount = Math.max(0, Math.trunc(input.matchedCount));
  const unmatchedCount = Math.max(0, Math.trunc(input.unmatchedCount));
  const blankCellsSkipped = Math.max(0, Math.trunc(input.blankCellsSkipped));
  const maxScoreMismatchCount = Math.max(
    0,
    Math.trunc(input.maxScoreMismatchCount ?? 0),
  );
  const portalAr = COMPANION_PORTAL_LABELS_AR[input.portal];
  const summaryAr = (
    input.summaryAr?.trim() ||
    `تعبئة مساعدة آمنة في ${portalAr}: مطابقة ${matchedCount}، غير مطابق ${unmatchedCount}، خلايا فارغة محفوظة ${blankCellsSkipped} (دون نقر حفظ)`
  ).slice(0, 255);

  const [res] = await db.insert(companionSyncLogs).values({
    tokenId: token.id,
    userId: token.userId,
    organizationId: token.organizationId ?? null,
    portal: input.portal,
    actionKind: "assisted_prefill_audit",
    schoolMinistryCode: input.schoolMinistryCode?.trim().slice(0, 32) || null,
    itemCount: matchedCount,
    piiRedactedCount: 0,
    evidenceAssetId: null,
    idempotencyKey: idemKey,
    status: "accepted",
    summaryAr,
    payloadSummaryJson: {
      neverAutoClickSave: true,
      humanConfirmed: true,
      matchedCount,
      unmatchedCount,
      blankCellsSkipped,
      maxScoreMismatchCount,
    },
  });

  return {
    ok: true,
    logId: extractInsertId(res),
    deduplicated: false,
    neverAutoClickSave: true,
    humanConfirmed: true,
  };
}

// ─── 5. DOM Canary Circuit Breaker Telemetry ────────────────────────────────

export async function recordCompanionCanaryAlert(params: {
  token: CompanionDeviceTokenRow;
  input: CompanionCanaryAlertRequestDto;
}): Promise<{
  ok: true;
  logId: number;
  deduplicated: boolean;
  status: "circuit_breaker_tripped";
  fallbackGuideAr: string;
}> {
  const db = await requireCompanionDb();
  const { token, input } = params;
  const idemKey = input.idempotencyKey.trim().slice(0, 128);

  const piiScan = scanPayloadForUnredactedSaudiPii(input);
  if (piiScan.detected) {
    const logId = await recordRejectedPiiSyncLog({
      db,
      token,
      portal: input.portal,
      actionKind: "canary_telemetry",
      idempotencyKey: idemKey,
      schoolMinistryCode: input.schoolMinistryCode ?? null,
      reasons: piiScan.reasons,
      detectedCount: piiScan.count,
    });
    throw new CompanionHttpError(
      422,
      "UNREDACTED_PII_DETECTED",
      "تم رفض تنبيه قاطع الدائرة لاحتوائه على بيانات شخصية غير مطموسة (PDPL).",
      { logId, reasons: piiScan.reasons },
    );
  }

  const [existing] = await db
    .select()
    .from(companionSyncLogs)
    .where(eq(companionSyncLogs.idempotencyKey, idemKey))
    .limit(1);

  if (existing) {
    if (existing.userId !== token.userId) {
      throw new CompanionHttpError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "مفتاح عدم التكرار مستخدم مسبقاً في نطاق آخر.",
      );
    }
    return {
      ok: true,
      logId: existing.id,
      deduplicated: true,
      status: "circuit_breaker_tripped",
      fallbackGuideAr: COMPANION_POLICY_SUMMARY.track1OfficialExportFallbackAr,
    };
  }

  const portalAr = COMPANION_PORTAL_LABELS_AR[input.portal];
  const failedAnchors = input.failedAnchors
    .map(a => a.trim().slice(0, 80))
    .filter(a => a.length > 0)
    .slice(0, 20);
  const summaryAr = (
    input.summaryAr?.trim() ||
    `تفعيل قاطع الدائرة في ${portalAr} (درجة الفحص ${input.canaryScore.toFixed(2)}) — يُنصح بمسار تصدير Excel الرسمي`
  ).slice(0, 255);

  const [res] = await db.insert(companionSyncLogs).values({
    tokenId: token.id,
    userId: token.userId,
    organizationId: token.organizationId ?? null,
    portal: input.portal,
    actionKind: "canary_telemetry",
    schoolMinistryCode: input.schoolMinistryCode?.trim().slice(0, 32) || null,
    itemCount: failedAnchors.length,
    piiRedactedCount: 0,
    evidenceAssetId: null,
    idempotencyKey: idemKey,
    status: "circuit_breaker_tripped",
    summaryAr,
    payloadSummaryJson: {
      selectorPackVersion: input.selectorPackVersion.trim().slice(0, 32),
      canaryScore: input.canaryScore,
      failedAnchors,
      pagePath: input.pagePath?.trim().slice(0, 120) ?? null,
    },
  });

  return {
    ok: true,
    logId: extractInsertId(res),
    deduplicated: false,
    status: "circuit_breaker_tripped",
    fallbackGuideAr: COMPANION_POLICY_SUMMARY.track1OfficialExportFallbackAr,
  };
}

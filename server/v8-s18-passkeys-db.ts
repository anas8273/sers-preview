/**
 * SERS v8.3-S18 — Cryptographic WebAuthn Passkeys (`KS-15`) &
 * Saudi Compliance Attestations Database Engine.
 *
 * Security & Cryptographic Invariants (Zero external crypto deps — Node `node:crypto` only):
 * 1. Challenges are 32-byte CSPRNG base64url strings with 300s TTL, consumed atomically inside
 *    MySQL InnoDB transactions (`SELECT ... FOR UPDATE`) so single-use replay is rejected (409).
 * 2. Registration verifies `clientDataJSON.type === "webauthn.create"`, exact `challenge`,
 *    allowed `origin`, `authenticatorData >= 37B`, `rpIdHash === sha256(rpId)` (`timingSafeEqual`),
 *    User-Present (`UP`) flag, and valid SPKI PEM public key (EC P-256 or RSA).
 * 3. Authentication verifies `clientDataJSON.type === "webauthn.get"`, exact `challenge`,
 *    allowed `origin`, `rpIdHash`, `UP` flag, real cryptographic signature over
 *    `authenticatorData || sha256(rawClientDataJSON)` (supporting both IEEE P1363 64-byte WebCrypto
 *    ECDSA signatures and ASN.1 DER WebAuthn signatures), and enforces cloned-authenticator
 *    `signCount` monotonicity (`storedSignCount > 0 && newSignCount <= storedSignCount` -> 401).
 * 4. `beginPasskeyAuthentication` never enumerates whether an email exists.
 * 5. `listMyPasskeys` & `revokePasskey` strictly scope by `userId` (zero cross-user IDOR).
 */

import {
  createHash,
  createPublicKey,
  createVerify,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { auditLogs, users, type User } from "../drizzle/schema";
import {
  complianceAttestations,
  userPasskeys,
  webauthnChallenges,
  type ComplianceAttestationRow,
  type UserPasskeyRow,
} from "../drizzle/v8-s18-national-scale";
import {
  COMPLIANCE_PILLAR_LABELS_AR,
  COMPLIANCE_PILLARS,
  getComplianceControlById,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  PASSKEY_SUPPORTED_ALGS,
  PASSKEY_TRANSPORTS,
  SERS_COMPLIANCE_CONTROLS_CATALOG,
  type ComplianceAttestationDto,
  type CompliancePillar,
  type CompliancePillarSummaryDto,
  type ComplianceStatus,
  type ComplianceSummaryDto,
  type PasskeyAssertionChallengeDto,
  type PasskeyRegistrationChallengeDto,
  type PasskeyTransport,
  type UserPasskeyDto,
} from "../shared/v8-s18-national-scale-contracts";
import { ENV } from "./_core/env";
import { getDb } from "./db";

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;

const PASSKEY_RP_NAME = "منصة سيرس التعليمية (SERS)";
const CHALLENGE_BYTE_LENGTH = 32;
const AUTHENTICATOR_DATA_MIN_BYTES = 37;
const FLAG_USER_PRESENT = 0x01;
const FLAG_BACKUP_STATE = 0x10;
const ECDSA_P256_RAW_SIG_BYTES = 64;

const ALLOWED_TRANSPORT_SET = new Set<string>(PASSKEY_TRANSPORTS);
const SUPPORTED_ALG_SET = new Set<number>(PASSKEY_SUPPORTED_ALGS);

// ─── Base64URL & Buffer Helpers ─────────────────────────────────────────────

export function decodeBase64Url(input: string, fieldLabel: string): Buffer {
  const trimmed = input.trim();
  if (!trimmed || !/^[A-Za-z0-9\-_]+=*$/.test(trimmed)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `تنسيق base64url غير صالح للحقل: ${fieldLabel}`,
    });
  }
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  return Buffer.from(padded, "base64");
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً",
    });
  }
  return db;
}

// ─── Origin & Relying Party (RP) Validation ─────────────────────────────────

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

function tryParseOriginUrl(raw: string | undefined | null): URL | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed;
    if (parsed.protocol === "http:" && isLocalHostname(parsed.hostname)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function getConfiguredPublicOriginUrl(): URL | null {
  return (
    tryParseOriginUrl(process.env.APP_PUBLIC_ORIGIN) ??
    tryParseOriginUrl(ENV.appPublicOrigin)
  );
}

/**
 * Loopback (`localhost` / `127.0.0.1` / `::1`) WebAuthn origins are permitted ONLY
 * outside production OR when no non-loopback public origin is configured.
 * In production with a real HTTPS `APP_PUBLIC_ORIGIN`, loopback origins are ALWAYS rejected.
 */
export function isLoopbackPasskeyOriginAllowed(): boolean {
  const isProd = ENV.isProduction || process.env.NODE_ENV === "production";
  if (!isProd) return true;
  const configuredPrimary = getConfiguredPublicOriginUrl();
  if (!configuredPrimary) return true;
  return isLocalHostname(configuredPrimary.hostname);
}

export function getAllowedPasskeyOrigins(): string[] {
  const allowed = new Set<string>();
  const allowLoopback = isLoopbackPasskeyOriginAllowed();
  const candidates = [
    process.env.APP_PUBLIC_ORIGIN,
    ENV.appPublicOrigin,
    "https://sers.edu.sa",
    "https://sers.sa",
  ];
  for (const candidate of candidates) {
    const parsed = tryParseOriginUrl(candidate);
    if (!parsed) continue;
    if (isLocalHostname(parsed.hostname) && !allowLoopback) continue;
    allowed.add(parsed.origin);
  }
  return Array.from(allowed);
}

export function resolvePasskeyRpContext(requestOrigin?: string | null): {
  rpId: string;
  origin: string;
  rpName: string;
} {
  const allowLoopback = isLoopbackPasskeyOriginAllowed();
  const reqUrl = tryParseOriginUrl(requestOrigin);
  if (reqUrl) {
    if (isLocalHostname(reqUrl.hostname)) {
      if (allowLoopback) {
        return {
          rpId: reqUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase(),
          origin: reqUrl.origin,
          rpName: PASSKEY_RP_NAME,
        };
      }
    } else {
      const configuredOrigins = getAllowedPasskeyOrigins();
      if (configuredOrigins.includes(reqUrl.origin)) {
        return {
          rpId: reqUrl.hostname.toLowerCase(),
          origin: reqUrl.origin,
          rpName: PASSKEY_RP_NAME,
        };
      }
    }
  }

  const configuredPrimary = getConfiguredPublicOriginUrl();
  if (configuredPrimary) {
    return {
      rpId: configuredPrimary.hostname.replace(/^\[|\]$/g, "").toLowerCase(),
      origin: configuredPrimary.origin,
      rpName: PASSKEY_RP_NAME,
    };
  }

  return {
    rpId: "localhost",
    origin: "http://localhost:3000",
    rpName: PASSKEY_RP_NAME,
  };
}

export function assertAllowedClientOrigin(
  clientOrigin: string,
  expectedOrigin: string,
  expectedRpId: string,
): void {
  const parsed = tryParseOriginUrl(clientOrigin);
  if (!parsed) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "مصدر الطلب (origin) غير مصرح به لمفتاح المرور",
    });
  }

  const parsedHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isLocalHostname(parsedHost) && !isLoopbackPasskeyOriginAllowed()) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "مصدر localhost غير مسموح به في بيئة الإنتاج لمفتاح المرور",
    });
  }

  if (parsed.origin === expectedOrigin) {
    return;
  }

  if (parsedHost !== expectedRpId.toLowerCase()) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "عدم تطابق نطاق مفتاح المرور مع المصدر المصرح به",
    });
  }

  if (isLocalHostname(parsedHost) && isLoopbackPasskeyOriginAllowed()) {
    return;
  }

  const allowedOrigins = getAllowedPasskeyOrigins();
  if (!allowedOrigins.includes(parsed.origin)) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "مصدر المصادقة غير مدرج ضمن النطاقات الموثوقة",
    });
  }
}

// ─── WebAuthn Binary Parsers & Cryptographic Verifiers ──────────────────────

export interface ParsedClientDataJson {
  type: string;
  challenge: string;
  origin: string;
  crossOrigin?: boolean;
}

function parseClientDataJson(rawBuf: Buffer): ParsedClientDataJson {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBuf.toString("utf8"));
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "بيانات clientDataJSON غير صالحة",
    });
  }
  if (!parsed || typeof parsed !== "object") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "بنية clientDataJSON غير مكتملة",
    });
  }
  const record = parsed as Record<string, unknown>;
  if (
    typeof record.type !== "string" ||
    typeof record.challenge !== "string" ||
    typeof record.origin !== "string"
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "حقول clientDataJSON الأساسية مفقودة",
    });
  }
  return {
    type: record.type,
    challenge: record.challenge,
    origin: record.origin,
    crossOrigin:
      typeof record.crossOrigin === "boolean" ? record.crossOrigin : undefined,
  };
}

export interface ParsedAuthenticatorData {
  rpIdHash: Buffer;
  flags: number;
  userPresent: boolean;
  backupState: boolean;
  signCount: number;
}

export function parseAuthenticatorData(buf: Buffer): ParsedAuthenticatorData {
  if (buf.length < AUTHENTICATOR_DATA_MIN_BYTES) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "بيانات authenticatorData أقصر من الحد الأدنى المعياري (37 بايت)",
    });
  }
  const rpIdHash = buf.subarray(0, 32);
  const flags = buf[32] ?? 0;
  const signCount = buf.readUInt32BE(33);
  return {
    rpIdHash,
    flags,
    userPresent: (flags & FLAG_USER_PRESENT) !== 0,
    backupState: (flags & FLAG_BACKUP_STATE) !== 0,
    signCount,
  };
}

function verifyRpIdHashAndFlags(
  authData: ParsedAuthenticatorData,
  expectedRpId: string,
): void {
  const expectedHash = createHash("sha256").update(expectedRpId, "utf8").digest();
  if (
    authData.rpIdHash.length !== expectedHash.length ||
    !timingSafeEqual(authData.rpIdHash, expectedHash)
  ) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "بصمة نطاق RP ID في مفتاح المرور غير مطابقة",
    });
  }
  if (!authData.userPresent) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "لم يتم تأكيد حضور المستخدم (UP) على جهاز المصادقة",
    });
  }
}

export function validateSpkiPublicKeyPem(
  pem: string,
  coseAlgorithm: number,
): KeyObject {
  if (!SUPPORTED_ALG_SET.has(coseAlgorithm)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "خوارزمية مفتاح المرور غير مدعومة (يُقبل ES256 أو RS256 فقط)",
    });
  }
  let keyObj: KeyObject;
  try {
    keyObj = createPublicKey({
      key: pem.trim(),
      format: "pem",
    });
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "المفتاح العام (SPKI PEM) غير صالح تشفيرياً",
    });
  }
  if (keyObj.type !== "public") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يجب إرسال مفتاح عام فقط (SPKI)",
    });
  }

  if (coseAlgorithm === -7) {
    if (
      keyObj.asymmetricKeyType !== "ec" ||
      keyObj.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "خوارزمية ES256 تتطلب مفتاح EC منحنى P-256 (prime256v1)",
      });
    }
  } else if (coseAlgorithm === -257) {
    if (keyObj.asymmetricKeyType !== "rsa") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "خوارزمية RS256 تتطلب مفتاح RSA صالحاً",
      });
    }
  }
  return keyObj;
}

export function verifyWebAuthnAssertionSignature(params: {
  publicKeySpkiPem: string;
  coseAlgorithm: number;
  authenticatorData: Buffer;
  rawClientDataJson: Buffer;
  signature: Buffer;
}): boolean {
  const publicKey = validateSpkiPublicKeyPem(
    params.publicKeySpkiPem,
    params.coseAlgorithm,
  );
  const clientDataHash = createHash("sha256")
    .update(params.rawClientDataJson)
    .digest();
  const signedPayload = Buffer.concat([
    params.authenticatorData,
    clientDataHash,
  ]);

  if (params.coseAlgorithm === -7) {
    // Support BOTH IEEE P1363 raw 64-byte WebCrypto ECDSA signatures and ASN.1 DER WebAuthn signatures.
    if (params.signature.length === ECDSA_P256_RAW_SIG_BYTES) {
      const verifierRaw = createVerify("SHA256");
      verifierRaw.update(signedPayload);
      verifierRaw.end();
      if (
        verifierRaw.verify(
          { key: publicKey, dsaEncoding: "ieee-p1363" },
          params.signature,
        )
      ) {
        return true;
      }
    }
    const verifierDer = createVerify("SHA256");
    verifierDer.update(signedPayload);
    verifierDer.end();
    return verifierDer.verify(
      { key: publicKey, dsaEncoding: "der" },
      params.signature,
    );
  }

  // RS256 (-257)
  const verifierRsa = createVerify("SHA256");
  verifierRsa.update(signedPayload);
  verifierRsa.end();
  return verifierRsa.verify(publicKey, params.signature);
}

// ─── DTO Mappers ────────────────────────────────────────────────────────────

function sanitizeTransports(input: readonly string[] | null | undefined): PasskeyTransport[] {
  if (!Array.isArray(input) || input.length === 0) return ["internal"];
  const unique = new Set<PasskeyTransport>();
  for (const t of input) {
    if (ALLOWED_TRANSPORT_SET.has(t)) {
      unique.add(t as PasskeyTransport);
    }
  }
  return unique.size > 0 ? Array.from(unique) : ["internal"];
}

function toPasskeyDto(row: UserPasskeyRow): UserPasskeyDto {
  return {
    id: row.id,
    credentialId: row.credentialId,
    deviceLabelAr: row.deviceLabelAr,
    coseAlgorithm: row.coseAlgorithm,
    signCount: row.signCount,
    transports: sanitizeTransports(row.transportsJson),
    backedUp: Boolean(row.backedUp),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

// ─── Passkey Registration & Authentication DB Operations ────────────────────

export async function listMyPasskeys(userId: number): Promise<UserPasskeyDto[]> {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(userPasskeys)
    .where(eq(userPasskeys.userId, userId))
    .orderBy(desc(userPasskeys.createdAt));
  return rows.map(toPasskeyDto);
}

export async function beginPasskeyRegistration(params: {
  user: User;
  requestOrigin?: string | null;
}): Promise<PasskeyRegistrationChallengeDto> {
  const db = await requireDb();
  const rp = resolvePasskeyRpContext(params.requestOrigin);
  const challenge = randomBytes(CHALLENGE_BYTE_LENGTH).toString("base64url");
  const expiresAt = new Date(Date.now() + PASSKEY_CHALLENGE_TTL_SECONDS * 1000);

  const existingPasskeys = await db
    .select({ credentialId: userPasskeys.credentialId })
    .from(userPasskeys)
    .where(
      and(
        eq(userPasskeys.userId, params.user.id),
        isNull(userPasskeys.revokedAt),
      ),
    );

  await db.insert(webauthnChallenges).values({
    challenge,
    userId: params.user.id,
    emailNormalized: params.user.email
      ? params.user.email.trim().toLowerCase()
      : null,
    purpose: "registration",
    rpId: rp.rpId,
    origin: rp.origin,
    expiresAt,
  });

  const userIdBase64Url = Buffer.from(
    `sers-user-${params.user.id}`,
    "utf8",
  ).toString("base64url");

  return {
    challenge,
    rpId: rp.rpId,
    rpName: rp.rpName,
    userIdBase64Url,
    userEmail: params.user.email ?? `user-${params.user.id}@sers.edu.sa`,
    userDisplayName: params.user.name ?? params.user.email ?? `مستخدم #${params.user.id}`,
    timeoutMs: PASSKEY_CHALLENGE_TTL_SECONDS * 1000,
    pubKeyCredParams: PASSKEY_SUPPORTED_ALGS.map(alg => ({
      type: "public-key" as const,
      alg,
    })),
    excludeCredentialIds: existingPasskeys.map(k => k.credentialId),
  };
}

export interface FinishPasskeyRegistrationInput {
  userId: number;
  challenge: string;
  credentialId: string;
  publicKeySpkiPem: string;
  coseAlgorithm: number;
  clientDataJsonBase64Url: string;
  authenticatorDataBase64Url: string;
  transports?: PasskeyTransport[];
  deviceLabelAr: string;
  aaguid?: string | null;
  backedUp?: boolean;
}

export async function finishPasskeyRegistration(
  input: FinishPasskeyRegistrationInput,
): Promise<UserPasskeyDto> {
  const db = await requireDb();
  const rawClientData = decodeBase64Url(
    input.clientDataJsonBase64Url,
    "clientDataJsonBase64Url",
  );
  const clientData = parseClientDataJson(rawClientData);
  const authDataBuf = decodeBase64Url(
    input.authenticatorDataBase64Url,
    "authenticatorDataBase64Url",
  );
  const authData = parseAuthenticatorData(authDataBuf);

  // Validate SPKI PEM public key cryptography before touching the DB lock.
  validateSpkiPublicKeyPem(input.publicKeySpkiPem, input.coseAlgorithm);

  const createdRow = await db.transaction(async tx => {
    const [challengeRow] = await tx
      .select()
      .from(webauthnChallenges)
      .where(eq(webauthnChallenges.challenge, input.challenge))
      .for("update");

    if (!challengeRow || challengeRow.purpose !== "registration") {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "تحدي تسجيل مفتاح المرور غير صالح أو غير موجود",
      });
    }
    if (challengeRow.userId !== input.userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "تحدي التسجيل لا يخص الحساب الحالي",
      });
    }
    if (challengeRow.consumedAt !== null) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "تم استهلاك تحدي التسجيل مسبقاً — يُمنع إعادة الاستخدام",
      });
    }
    const now = new Date();
    if (challengeRow.expiresAt.getTime() <= now.getTime()) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "انتهت صلاحية تحدي التسجيل، يرجى إنشاء تحدٍ جديد",
      });
    }

    if (clientData.type !== "webauthn.create") {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "نوع عملية WebAuthn يجب أن يكون webauthn.create",
      });
    }
    if (clientData.crossOrigin === true) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "لا يُسمح بتسجيل مفتاح المرور من سياق عابر للنطاقات (crossOrigin)",
      });
    }
    if (!timingSafeStringEqual(clientData.challenge, challengeRow.challenge)) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "قيمة التحدي داخل clientDataJSON غير مطابقة",
      });
    }
    assertAllowedClientOrigin(
      clientData.origin,
      challengeRow.origin,
      challengeRow.rpId,
    );
    verifyRpIdHashAndFlags(authData, challengeRow.rpId);

    const normalizedCredentialId = input.credentialId.trim();
    const [duplicateCred] = await tx
      .select({ id: userPasskeys.id })
      .from(userPasskeys)
      .where(eq(userPasskeys.credentialId, normalizedCredentialId));
    if (duplicateCred) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "مفتاح المرور مسجل مسبقاً في المنصة",
      });
    }

    await tx
      .update(webauthnChallenges)
      .set({ consumedAt: now })
      .where(eq(webauthnChallenges.id, challengeRow.id));

    const transports = sanitizeTransports(input.transports);
    const [inserted] = await tx
      .insert(userPasskeys)
      .values({
        userId: input.userId,
        credentialId: normalizedCredentialId,
        publicKeySpkiPem: input.publicKeySpkiPem.trim(),
        coseAlgorithm: input.coseAlgorithm,
        signCount: authData.signCount,
        transportsJson: transports,
        deviceLabelAr: input.deviceLabelAr.trim(),
        aaguid: input.aaguid ? input.aaguid.trim().slice(0, 64) : null,
        backedUp: Boolean(input.backedUp ?? authData.backupState),
        lastUsedAt: null,
        revokedAt: null,
      })
      .$returningId();

    const [persisted] = await tx
      .select()
      .from(userPasskeys)
      .where(eq(userPasskeys.id, inserted.id));

    if (!persisted) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "تعذر استرجاع مفتاح المرور بعد حفظه",
      });
    }

    await tx.insert(auditLogs).values({
      actorUserId: input.userId,
      action: "auth.passkey.registered",
      resourceType: "user_passkey",
      resourceId: String(persisted.id),
      metadata: {
        coseAlgorithm: persisted.coseAlgorithm,
        transports: transports.join(","),
      },
    });

    return persisted;
  });

  return toPasskeyDto(createdRow);
}

export async function beginPasskeyAuthentication(params: {
  email?: string | null;
  requestOrigin?: string | null;
}): Promise<PasskeyAssertionChallengeDto> {
  const db = await requireDb();
  const rp = resolvePasskeyRpContext(params.requestOrigin);
  const challenge = randomBytes(CHALLENGE_BYTE_LENGTH).toString("base64url");
  const expiresAt = new Date(Date.now() + PASSKEY_CHALLENGE_TTL_SECONDS * 1000);

  const normalizedEmail = params.email?.trim().toLowerCase() || null;
  let resolvedUserId: number | null = null;
  let allowCredentialIds: string[] = [];

  if (normalizedEmail) {
    const [matchedUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail));

    if (matchedUser) {
      resolvedUserId = matchedUser.id;
      const activeKeys = await db
        .select({ credentialId: userPasskeys.credentialId })
        .from(userPasskeys)
        .where(
          and(
            eq(userPasskeys.userId, matchedUser.id),
            isNull(userPasskeys.revokedAt),
          ),
        );
      allowCredentialIds = activeKeys.map(k => k.credentialId);
    }
  }

  // Always persist a real challenge without throwing or leaking whether the email exists.
  await db.insert(webauthnChallenges).values({
    challenge,
    userId: resolvedUserId,
    emailNormalized: normalizedEmail,
    purpose: "authentication",
    rpId: rp.rpId,
    origin: rp.origin,
    expiresAt,
  });

  return {
    challenge,
    rpId: rp.rpId,
    timeoutMs: PASSKEY_CHALLENGE_TTL_SECONDS * 1000,
    allowCredentialIds,
  };
}

export interface FinishPasskeyAuthenticationInput {
  challenge: string;
  credentialId: string;
  clientDataJsonBase64Url: string;
  authenticatorDataBase64Url: string;
  signatureBase64Url: string;
}

export interface VerifiedPasskeyAuthResult {
  user: User;
  passkeyId: number;
  signCount: number;
}

export async function finishPasskeyAuthentication(
  input: FinishPasskeyAuthenticationInput,
): Promise<VerifiedPasskeyAuthResult> {
  const db = await requireDb();
  const rawClientData = decodeBase64Url(
    input.clientDataJsonBase64Url,
    "clientDataJsonBase64Url",
  );
  const clientData = parseClientDataJson(rawClientData);
  const authDataBuf = decodeBase64Url(
    input.authenticatorDataBase64Url,
    "authenticatorDataBase64Url",
  );
  const authData = parseAuthenticatorData(authDataBuf);
  const signatureBuf = decodeBase64Url(
    input.signatureBase64Url,
    "signatureBase64Url",
  );

  return db.transaction(async tx => {
    const [challengeRow] = await tx
      .select()
      .from(webauthnChallenges)
      .where(eq(webauthnChallenges.challenge, input.challenge))
      .for("update");

    if (!challengeRow || challengeRow.purpose !== "authentication") {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "تحدي تسجيل الدخول غير صالح أو غير موجود",
      });
    }
    if (challengeRow.consumedAt !== null) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "تم استخدام تحدي المصادقة مسبقاً — إعادة التشغيل مرفوضة",
      });
    }
    const now = new Date();
    if (challengeRow.expiresAt.getTime() <= now.getTime()) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "انتهت صلاحية تحدي تسجيل الدخول، يرجى المحاولة من جديد",
      });
    }

    if (clientData.type !== "webauthn.get") {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "نوع عملية WebAuthn يجب أن يكون webauthn.get",
      });
    }
    if (!timingSafeStringEqual(clientData.challenge, challengeRow.challenge)) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "قيمة التحدي في بيانات المصادقة غير مطابقة",
      });
    }
    assertAllowedClientOrigin(
      clientData.origin,
      challengeRow.origin,
      challengeRow.rpId,
    );
    verifyRpIdHashAndFlags(authData, challengeRow.rpId);

    const [passkeyRow] = await tx
      .select()
      .from(userPasskeys)
      .where(eq(userPasskeys.credentialId, input.credentialId.trim()))
      .for("update");

    if (!passkeyRow || passkeyRow.revokedAt !== null) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "مفتاح المرور غير مسجل أو تم إلغاؤه",
      });
    }
    if (
      challengeRow.userId !== null &&
      passkeyRow.userId !== challengeRow.userId
    ) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "مفتاح المرور لا يطابق الحساب المرتبط بالتحدي",
      });
    }

    const signatureValid = verifyWebAuthnAssertionSignature({
      publicKeySpkiPem: passkeyRow.publicKeySpkiPem,
      coseAlgorithm: passkeyRow.coseAlgorithm,
      authenticatorData: authDataBuf,
      rawClientDataJson: rawClientData,
      signature: signatureBuf,
    });
    if (!signatureValid) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "فشل التحقق التشفيري من توقيع مفتاح المرور",
      });
    }

    // Cloned-authenticator protection (WebAuthn Level 2 §7.2):
    // When stored signCount > 0, every subsequent assertion MUST strictly increment signCount.
    if (passkeyRow.signCount > 0 && authData.signCount <= passkeyRow.signCount) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message:
          "تم رفض الدخول للاشتباه في استنساخ مفتاح المرور (عداد التوقيع غير متصاعد)",
      });
    }

    const [userRow] = await tx
      .select()
      .from(users)
      .where(eq(users.id, passkeyRow.userId));
    if (!userRow) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "الحساب المرتبط بمفتاح المرور غير موجود",
      });
    }

    await tx
      .update(webauthnChallenges)
      .set({ consumedAt: now })
      .where(eq(webauthnChallenges.id, challengeRow.id));

    await tx
      .update(userPasskeys)
      .set({
        signCount: authData.signCount,
        lastUsedAt: now,
      })
      .where(eq(userPasskeys.id, passkeyRow.id));

    await tx
      .update(users)
      .set({ lastSignedIn: now })
      .where(eq(users.id, userRow.id));

    await tx.insert(auditLogs).values({
      actorUserId: userRow.id,
      action: "auth.passkey.login",
      resourceType: "user_passkey",
      resourceId: String(passkeyRow.id),
      metadata: {
        signCount: authData.signCount,
        rpId: challengeRow.rpId,
      },
    });

    return {
      user: userRow,
      passkeyId: passkeyRow.id,
      signCount: authData.signCount,
    };
  });
}

export async function revokePasskeyForUser(params: {
  userId: number;
  passkeyId: number;
}): Promise<{ revoked: true; passkeyId: number }> {
  const db = await requireDb();
  const [existing] = await db
    .select()
    .from(userPasskeys)
    .where(
      and(
        eq(userPasskeys.id, params.passkeyId),
        eq(userPasskeys.userId, params.userId),
      ),
    );

  if (!existing) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "مفتاح المرور غير موجود أو غير مصرح لك بإلغائه",
    });
  }

  if (existing.revokedAt === null) {
    const now = new Date();
    await db
      .update(userPasskeys)
      .set({ revokedAt: now })
      .where(
        and(
          eq(userPasskeys.id, params.passkeyId),
          eq(userPasskeys.userId, params.userId),
        ),
      );

    await db.insert(auditLogs).values({
      actorUserId: params.userId,
      action: "auth.passkey.revoked",
      resourceType: "user_passkey",
      resourceId: String(params.passkeyId),
    });
  }

  return { revoked: true, passkeyId: params.passkeyId };
}

// ─── Compliance Attestations DB Operations (18 Saudi Controls) ──────────────

export async function getComplianceSummary(params?: {
  organizationId?: number;
  pillar?: CompliancePillar;
}): Promise<ComplianceSummaryDto> {
  const db = await requireDb();
  const organizationId = params?.organizationId ?? 0;

  const persistedRows = await db
    .select()
    .from(complianceAttestations)
    .where(eq(complianceAttestations.organizationId, organizationId));

  const persistedByControlId = new Map<string, ComplianceAttestationRow>();
  for (const row of persistedRows) {
    persistedByControlId.set(row.controlId, row);
  }

  const allControls: ComplianceAttestationDto[] =
    SERS_COMPLIANCE_CONTROLS_CATALOG.map(spec => {
      const persisted = persistedByControlId.get(spec.controlId);
      return {
        controlId: spec.controlId,
        pillar: spec.pillar,
        codeLabel: spec.codeLabel,
        titleAr: spec.titleAr,
        descriptionAr: spec.descriptionAr,
        evidenceAnchor: spec.evidenceAnchor,
        status: persisted ? persisted.status : spec.defaultStatus,
        evidenceRef: persisted ? persisted.evidenceRef : spec.evidenceAnchor,
        notesAr: persisted ? persisted.notesAr : null,
        ownerActionAr: spec.ownerActionAr,
        updatedByUserId: persisted ? persisted.updatedByUserId : null,
        updatedAt: persisted ? persisted.updatedAt.toISOString() : null,
      };
    });

  const pillars: CompliancePillarSummaryDto[] = COMPLIANCE_PILLARS.map(
    pillar => {
      const subset = allControls.filter(c => c.pillar === pillar);
      const verified = subset.filter(c => c.status === "verified").length;
      const inReview = subset.filter(c => c.status === "in_review").length;
      const pendingExternal = subset.filter(
        c => c.status === "pending_external",
      ).length;
      return {
        pillar,
        labelAr: COMPLIANCE_PILLAR_LABELS_AR[pillar],
        total: subset.length,
        verified,
        inReview,
        pendingExternal,
        readinessPercent:
          subset.length > 0 ? Math.round((verified / subset.length) * 100) : 0,
      };
    },
  );

  const totalControls = allControls.length;
  const verifiedCount = allControls.filter(c => c.status === "verified").length;
  const inReviewCount = allControls.filter(c => c.status === "in_review").length;
  const pendingExternalCount = allControls.filter(
    c => c.status === "pending_external",
  ).length;

  const filteredControls = params?.pillar
    ? allControls.filter(c => c.pillar === params.pillar)
    : allControls;

  return {
    organizationId,
    totalControls,
    verifiedCount,
    inReviewCount,
    pendingExternalCount,
    readinessPercent:
      totalControls > 0 ? Math.round((verifiedCount / totalControls) * 100) : 0,
    pillars,
    controls: filteredControls,
  };
}

export async function upsertComplianceAttestation(params: {
  organizationId?: number;
  controlId: string;
  status: ComplianceStatus;
  evidenceRef?: string;
  notesAr?: string | null;
  updatedByUserId: number;
}): Promise<ComplianceAttestationDto> {
  const spec = getComplianceControlById(params.controlId);
  if (!spec) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `معرّف الضابط التنظيمي غير معروف: ${params.controlId}`,
    });
  }

  const db = await requireDb();
  const organizationId = params.organizationId ?? 0;
  const evidenceRef = (params.evidenceRef?.trim() || spec.evidenceAnchor).slice(
    0,
    255,
  );
  const notesAr =
    params.notesAr !== undefined && params.notesAr !== null
      ? params.notesAr.trim().slice(0, 2000)
      : null;

  await db
    .insert(complianceAttestations)
    .values({
      organizationId,
      controlId: spec.controlId,
      pillar: spec.pillar,
      status: params.status,
      evidenceRef,
      notesAr,
      updatedByUserId: params.updatedByUserId,
    })
    .onDuplicateKeyUpdate({
      set: {
        status: params.status,
        evidenceRef,
        notesAr,
        updatedByUserId: params.updatedByUserId,
      },
    });

  const [saved] = await db
    .select()
    .from(complianceAttestations)
    .where(
      and(
        eq(complianceAttestations.organizationId, organizationId),
        eq(complianceAttestations.controlId, spec.controlId),
      ),
    );

  await db.insert(auditLogs).values({
    actorUserId: params.updatedByUserId,
    action: "compliance.attestation.updated",
    resourceType: "compliance_attestation",
    resourceId: `${organizationId}:${spec.controlId}`,
    metadata: {
      pillar: spec.pillar,
      status: params.status,
    },
  });

  return {
    controlId: spec.controlId,
    pillar: spec.pillar,
    codeLabel: spec.codeLabel,
    titleAr: spec.titleAr,
    descriptionAr: spec.descriptionAr,
    evidenceAnchor: spec.evidenceAnchor,
    status: saved ? saved.status : params.status,
    evidenceRef: saved ? saved.evidenceRef : evidenceRef,
    notesAr: saved ? saved.notesAr : notesAr,
    ownerActionAr: spec.ownerActionAr,
    updatedByUserId: saved ? saved.updatedByUserId : params.updatedByUserId,
    updatedAt: saved ? saved.updatedAt.toISOString() : new Date().toISOString(),
  };
}

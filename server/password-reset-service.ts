/**
 * A28 — Standalone Password Reset Service & Zero-Dependency SMTP Client.
 *
 * Security invariants:
 * - High-entropy 256-bit raw tokens; ONLY SHA-256 hex digests are stored in DB.
 * - Strict TTL expiration (`DEFAULT_PASSWORD_RESET_TTL_MS = 30 min`).
 * - Atomic single-use consumption via `usedAt IS NULL AND expiresAt > now` CAS update
 *   inside a transaction (prevents concurrent replay races).
 * - Enumeration-safe `requestPasswordReset` response (identical generic Arabic message
 *   whether the email exists or not; zero SMTP dispatches for unknown emails).
 * - Zero-dependency Node `net.createConnection` SMTP client that STRICTLY REFUSES
 *   non-loopback hosts whenever `NODE_ENV !== "production"` or `SERS_SMTP_LOOPBACK_ONLY=1`
 *   so zero outbound email can ever leave the machine in dev/staging/test environments.
 */

import { createHash, randomBytes } from "node:crypto";
import net from "node:net";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { authLocalCredentials, authSessions } from "../drizzle/auth";
import { passwordResetTokens, users } from "../drizzle/schema";
import {
  ensureLocalCredentialsTable,
  hashStandalonePassword,
  normalizeAuthEmail,
} from "./auth-standalone";
import { getDb } from "./db";

export const DEFAULT_PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
export const FORGOT_PASSWORD_GENERIC_MESSAGE_AR =
  "إذا كان البريد الإلكتروني مسجلاً لدينا، فسيتم إرسال رابط إعادة تعيين كلمة المرور خلال لحظات. الرابط صالح لمدة 30 دقيقة ولا يُستخدم إلا مرة واحدة.";

export class SmtpPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SmtpPolicyError";
  }
}

export class SmtpTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SmtpTransportError";
  }
}

export function generatePasswordResetToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashPasswordResetToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim(), "utf8").digest("hex");
}

export function isLoopbackSmtpHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }
  return /^127(?:\.\d{1,3}){3}$/.test(normalized);
}

export function assertSmtpHostPolicy(
  host: string,
  env: { nodeEnv?: string; loopbackOnly?: string } = {
    nodeEnv: process.env.NODE_ENV,
    loopbackOnly: process.env.SERS_SMTP_LOOPBACK_ONLY,
  },
): void {
  const trimmed = host.trim();
  if (!trimmed) {
    throw new SmtpPolicyError("SERS_SMTP_HOST must not be empty");
  }
  const mustBeLoopback =
    env.nodeEnv !== "production" || env.loopbackOnly === "1";
  if (mustBeLoopback && !isLoopbackSmtpHost(trimmed)) {
    throw new SmtpPolicyError(
      `Refusing non-loopback SMTP host "${trimmed}" when NODE_ENV !== "production" or SERS_SMTP_LOOPBACK_ONLY=1`,
    );
  }
}

export interface SmtpConfig {
  host: string;
  port: number;
  from: string;
  timeoutMs: number;
}

export function resolveSmtpDomain(
  fromAddress?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const cleanFrom = (fromAddress ?? "").trim();
  const atIdx = cleanFrom.lastIndexOf("@");
  if (atIdx > 0 && atIdx < cleanFrom.length - 1) {
    const fromHost = cleanFrom.slice(atIdx + 1).trim().toLowerCase();
    if (fromHost && !/[\r\n\s]/.test(fromHost) && fromHost !== "sers.local") {
      return fromHost;
    }
  }
  const publicOrigin = (env.APP_PUBLIC_ORIGIN ?? "").trim();
  if (publicOrigin) {
    try {
      const hostname = new URL(publicOrigin).hostname.toLowerCase();
      if (hostname && hostname !== "sers.local" && !hostname.endsWith(".local")) {
        return hostname;
      }
    } catch {
      // ignore invalid origin
    }
  }
  return "localhost";
}

export function resolveSmtpConfigFromEnv(): SmtpConfig | null {
  const host = (process.env.SERS_SMTP_HOST ?? "").trim();
  const rawPort = (process.env.SERS_SMTP_PORT ?? "").trim();
  if (!host || !rawPort) return null;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SmtpPolicyError(`Invalid SERS_SMTP_PORT value: "${rawPort}"`);
  }
  assertSmtpHostPolicy(host);
  const derivedDomain = resolveSmtpDomain(process.env.SERS_SMTP_FROM, process.env);
  const from = (process.env.SERS_SMTP_FROM ?? `no-reply@${derivedDomain}`).trim();
  const rawTimeout = Number(process.env.SERS_SMTP_TIMEOUT_MS ?? 8000);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 500 && rawTimeout <= 60_000
      ? rawTimeout
      : 8000;
  return { host, port, from, timeoutMs };
}

function sanitizeEnvelopeAddress(addr: string, label: string): string {
  const trimmed = addr.trim();
  if (
    !trimmed ||
    /[\r\n<>\s\u0000-\u001f]/.test(trimmed) ||
    !trimmed.includes("@")
  ) {
    throw new SmtpTransportError(`Invalid SMTP ${label} address`);
  }
  return trimmed;
}

function encodeRfc2047Subject(subject: string): string {
  const singleLine = subject.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]+$/.test(singleLine)) return singleLine;
  return `=?UTF-8?B?${Buffer.from(singleLine, "utf8").toString("base64")}?=`;
}

function dotStuffSmtpBody(rawMessage: string): string {
  const crlf = rawMessage.replace(/\r?\n/g, "\r\n");
  return crlf.replace(/^\./gm, "..");
}

interface SmtpReply {
  code: number;
  lines: string[];
}

/**
 * Zero-dependency RFC-5321/5322 SMTP client over Node `net.createConnection`.
 * Enforces `assertSmtpHostPolicy` before creating any TCP socket.
 */
export async function sendSmtpMail(input: {
  host: string;
  port: number;
  from: string;
  to: string;
  subject: string;
  textBody: string;
  timeoutMs?: number;
}): Promise<{ accepted: true; messageId: string }> {
  assertSmtpHostPolicy(input.host);
  const envelopeFrom = sanitizeEnvelopeAddress(input.from, "MAIL FROM");
  const envelopeTo = sanitizeEnvelopeAddress(input.to, "RCPT TO");
  const timeoutMs = input.timeoutMs ?? 8000;
  const smtpDomain = resolveSmtpDomain(envelopeFrom);
  const messageId = `<${randomBytes(12).toString("hex")}@${smtpDomain}>`;

  const rfc5322 = [
    `From: SERS <${envelopeFrom}>`,
    `To: <${envelopeTo}>`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    `Subject: ${encodeRfc2047Subject(input.subject)}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
    ``,
    input.textBody,
  ].join("\r\n");

  return new Promise<{ accepted: true; messageId: string }>((resolve, reject) => {
    let settled = false;
    const socket = net.createConnection({
      host: input.host.trim(),
      port: input.port,
    });
    socket.setTimeout(timeoutMs);

    let buffer = "";
    let currentLines: string[] = [];
    const replyQueue: SmtpReply[] = [];
    let waitingReply:
      | { resolve: (reply: SmtpReply) => void; reject: (err: Error) => void }
      | null = null;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      if (waitingReply) {
        const pending = waitingReply;
        waitingReply = null;
        pending.reject(err);
      }
      socket.destroy();
      reject(err);
    };

    const emitReply = (reply: SmtpReply) => {
      if (waitingReply) {
        const pending = waitingReply;
        waitingReply = null;
        pending.resolve(reply);
      } else {
        replyQueue.push(reply);
      }
    };

    const readReply = (): Promise<SmtpReply> => {
      if (replyQueue.length > 0) {
        return Promise.resolve(replyQueue.shift()!);
      }
      return new Promise<SmtpReply>((res, rej) => {
        waitingReply = { resolve: res, reject: rej };
      });
    };

    const sendCommand = async (cmd: string, expectedCodes: number[]): Promise<SmtpReply> => {
      socket.write(`${cmd}\r\n`, "utf8");
      const reply = await readReply();
      if (!expectedCodes.includes(reply.code)) {
        throw new SmtpTransportError(
          `SMTP command "${cmd.split(" ")[0]}" rejected with ${reply.code}: ${reply.lines.join(" | ")}`,
        );
      }
      return reply;
    };

    socket.on("data", chunk => {
      buffer += chunk.toString("utf8");
      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const rawLine = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf("\n");
        if (!rawLine) continue;
        const m = /^(\d{3})([ -]?)(.*)$/.exec(rawLine);
        if (!m) {
          currentLines.push(rawLine);
          continue;
        }
        const code = Number(m[1]);
        const sep = m[2];
        currentLines.push(rawLine);
        if (sep !== "-") {
          const lines = currentLines;
          currentLines = [];
          emitReply({ code, lines });
        }
      }
    });

    socket.on("timeout", () => {
      fail(new SmtpTransportError(`SMTP connection timed out after ${timeoutMs}ms`));
    });
    socket.on("error", err => {
      fail(new SmtpTransportError(`SMTP socket error: ${err.message}`));
    });
    socket.on("close", () => {
      if (!settled) {
        fail(new SmtpTransportError("SMTP socket closed unexpectedly"));
      }
    });

    void (async () => {
      try {
        const greeting = await readReply();
        if (greeting.code !== 220) {
          throw new SmtpTransportError(
            `Unexpected SMTP greeting ${greeting.code}: ${greeting.lines.join(" | ")}`,
          );
        }
        try {
          await sendCommand(`EHLO ${smtpDomain}`, [250]);
        } catch {
          await sendCommand(`HELO ${smtpDomain}`, [250]);
        }
        await sendCommand(`MAIL FROM:<${envelopeFrom}>`, [250]);
        await sendCommand(`RCPT TO:<${envelopeTo}>`, [250, 251]);
        await sendCommand("DATA", [354]);
        socket.write(`${dotStuffSmtpBody(rfc5322)}\r\n.\r\n`, "utf8");
        const dataReply = await readReply();
        if (dataReply.code !== 250) {
          throw new SmtpTransportError(
            `SMTP DATA rejected with ${dataReply.code}: ${dataReply.lines.join(" | ")}`,
          );
        }
        try {
          socket.write("QUIT\r\n", "utf8");
          await readReply();
        } catch {
          // Best-effort graceful QUIT
        }
        settled = true;
        socket.end();
        resolve({ accepted: true, messageId });
      } catch (err) {
        fail(err instanceof Error ? err : new SmtpTransportError(String(err)));
      }
    })();
  });
}

export function resolveResetPublicOrigin(candidateOrigin?: string | null): string {
  const configured = (process.env.APP_PUBLIC_ORIGIN ?? "").trim();
  const candidates = [configured, (candidateOrigin ?? "").trim()].filter(Boolean);
  for (const raw of candidates) {
    try {
      const parsed = new URL(raw);
      const isLoopback = isLoopbackSmtpHost(parsed.hostname);
      const protocolOk =
        parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopback);
      if (protocolOk && !parsed.username && !parsed.password) {
        return parsed.origin;
      }
    } catch {
      // Ignore invalid origin candidate
    }
  }
  return "http://127.0.0.1:3000";
}

function extractAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

export interface PasswordResetUserLookup {
  userId: number;
  email: string;
  name: string | null;
}

export type PasswordResetConsumeResult =
  | { success: true; userId: number }
  | {
      success: false;
      reason: "invalid_token" | "expired_token" | "already_used" | "invalid_password";
      error: string;
    };

export interface PasswordResetStore {
  findStandaloneUserByEmail(emailNormalized: string): Promise<PasswordResetUserLookup | null>;
  createResetToken(input: {
    userId: number;
    tokenHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void>;
  consumeResetTokenAndSetPassword(input: {
    tokenHash: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<PasswordResetConsumeResult>;
}

let resetTableEnsured = false;

async function ensurePasswordResetTokensTable(): Promise<void> {
  if (resetTableEnsured) return;
  const db = await getDb();
  if (!db) throw new Error("Password reset database unavailable");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INT AUTO_INCREMENT NOT NULL,
      userId INT NOT NULL,
      tokenHash VARCHAR(64) NOT NULL,
      expiresAt TIMESTAMP NOT NULL,
      usedAt TIMESTAMP NULL,
      createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY password_reset_tokens_tokenHash_unique (tokenHash),
      KEY password_reset_tokens_user_idx (userId),
      KEY password_reset_tokens_expires_idx (expiresAt),
      CONSTRAINT password_reset_tokens_userId_users_id_fk FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  resetTableEnsured = true;
}

const mysqlPasswordResetStore: PasswordResetStore = {
  async findStandaloneUserByEmail(emailNormalized) {
    await ensureLocalCredentialsTable();
    const db = await getDb();
    if (!db) return null;
    const [row] = await db
      .select({
        userId: users.id,
        email: authLocalCredentials.emailNormalized,
        name: users.name,
      })
      .from(authLocalCredentials)
      .innerJoin(users, eq(users.id, authLocalCredentials.userId))
      .where(eq(authLocalCredentials.emailNormalized, emailNormalized))
      .limit(1);
    return row ?? null;
  },

  async createResetToken({ userId, tokenHash, expiresAt }) {
    await ensurePasswordResetTokensTable();
    const db = await getDb();
    if (!db) throw new Error("Password reset database unavailable");
    await db.insert(passwordResetTokens).values({
      userId,
      tokenHash,
      expiresAt,
      usedAt: null,
    });
  },

  async consumeResetTokenAndSetPassword({ tokenHash, newPasswordHash, now }) {
    await ensureLocalCredentialsTable();
    await ensurePasswordResetTokensTable();
    const db = await getDb();
    if (!db) {
      return {
        success: false,
        reason: "invalid_token",
        error: "قاعدة البيانات غير متاحة حالياً.",
      };
    }

    return db.transaction(async tx => {
      const [existing] = await tx
        .select({
          id: passwordResetTokens.id,
          userId: passwordResetTokens.userId,
          expiresAt: passwordResetTokens.expiresAt,
          usedAt: passwordResetTokens.usedAt,
        })
        .from(passwordResetTokens)
        .where(eq(passwordResetTokens.tokenHash, tokenHash))
        .limit(1)
        .for("update");

      if (!existing) {
        return {
          success: false as const,
          reason: "invalid_token" as const,
          error: "رابط إعادة تعيين كلمة المرور غير صالح.",
        };
      }
      if (existing.usedAt !== null) {
        return {
          success: false as const,
          reason: "already_used" as const,
          error: "تم استخدام رابط إعادة التعيين مسبقاً ولا يمكن استخدامه مرة أخرى.",
        };
      }
      if (existing.expiresAt.getTime() <= now.getTime()) {
        return {
          success: false as const,
          reason: "expired_token" as const,
          error: "انتهت صلاحية رابط إعادة تعيين كلمة المرور؛ يرجى طلب رابط جديد.",
        };
      }

      // Atomic CAS single-use transition (`usedAt IS NULL AND expiresAt > now`)
      const casUpdate = await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokens.id, existing.id),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now),
          ),
        );
      if (extractAffectedRows(casUpdate) !== 1) {
        return {
          success: false as const,
          reason: "already_used" as const,
          error: "تم استخدام رابط إعادة التعيين مسبقاً أو انتهت صلاحيته.",
        };
      }

      const credUpdate = await tx
        .update(authLocalCredentials)
        .set({
          passwordHash: newPasswordHash,
          failedAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(authLocalCredentials.userId, existing.userId));
      if (extractAffectedRows(credUpdate) !== 1) {
        return {
          success: false as const,
          reason: "invalid_token" as const,
          error: "تعذر تحديث بيانات الحساب المرتبط بالرابط.",
        };
      }

      // Invalidate any other outstanding reset tokens for this user
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokens.userId, existing.userId),
            isNull(passwordResetTokens.usedAt),
          ),
        );

      // Revoke active sessions so prior sessions cannot outlive a password reset
      try {
        await tx
          .update(authSessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(authSessions.userId, existing.userId),
              isNull(authSessions.revokedAt),
            ),
          );
      } catch {
        // Best-effort in minimal unit schemas without auth_sessions
      }

      return { success: true as const, userId: existing.userId };
    });
  },
};

let overrideStoreForTests: PasswordResetStore | null = null;

export function setPasswordResetStoreForTests(store: PasswordResetStore | null): void {
  overrideStoreForTests = store;
}

export function resetPasswordResetTableEnsuredForTests(): void {
  resetTableEnsured = false;
}

function resolveTtlMs(explicitTtlMs?: number): number {
  if (typeof explicitTtlMs === "number" && Number.isFinite(explicitTtlMs) && explicitTtlMs > 0) {
    return explicitTtlMs;
  }
  const fromEnv = Number(process.env.SERS_PASSWORD_RESET_TTL_MS ?? "");
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return DEFAULT_PASSWORD_RESET_TTL_MS;
}

export async function requestPasswordReset(input: {
  email: string;
  publicOrigin?: string | null;
  ttlMs?: number;
  now?: Date;
  store?: PasswordResetStore;
}): Promise<{ success: true; message: string }> {
  const emailNormalized = normalizeAuthEmail(input.email);
  const store = input.store ?? overrideStoreForTests ?? mysqlPasswordResetStore;
  const now = input.now ?? new Date();

  const user = await store.findStandaloneUserByEmail(emailNormalized);
  if (!user) {
    // Enumeration-safe: identical response and ZERO SMTP dispatch for unknown emails
    return { success: true, message: FORGOT_PASSWORD_GENERIC_MESSAGE_AR };
  }

  const rawToken = generatePasswordResetToken();
  const tokenHash = hashPasswordResetToken(rawToken);
  const ttlMs = resolveTtlMs(input.ttlMs);
  const expiresAt = new Date(now.getTime() + ttlMs);

  await store.createResetToken({
    userId: user.userId,
    tokenHash,
    expiresAt,
    now,
  });

  const smtpConfig = resolveSmtpConfigFromEnv();
  if (smtpConfig) {
    const publicOrigin = resolveResetPublicOrigin(input.publicOrigin);
    const resetUrl = `${publicOrigin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const minutes = Math.max(1, Math.round(ttlMs / 60_000));
    const recipientName = user.name?.trim() || "مستخدم منصة سيرس";
    const textBody = [
      `مرحباً ${recipientName}،`,
      ``,
      `تلقينا طلباً لإعادة تعيين كلمة المرور لحسابك في نظام السجلات التعليمية الذكي (SERS).`,
      `استخدم الرابط التالي خلال ${minutes} دقيقة (يُستخدم مرة واحدة فقط):`,
      ``,
      resetUrl,
      ``,
      `إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة ولن يتغير شيء في حسابك.`,
    ].join("\r\n");

    await sendSmtpMail({
      host: smtpConfig.host,
      port: smtpConfig.port,
      from: smtpConfig.from,
      to: user.email,
      subject: "إعادة تعيين كلمة المرور — منصة سيرس SERS",
      textBody,
      timeoutMs: smtpConfig.timeoutMs,
    });
  }

  return { success: true, message: FORGOT_PASSWORD_GENERIC_MESSAGE_AR };
}

export async function consumePasswordReset(input: {
  token: string;
  newPassword: string;
  now?: Date;
  store?: PasswordResetStore;
}): Promise<PasswordResetConsumeResult> {
  const trimmedToken = typeof input.token === "string" ? input.token.trim() : "";
  if (trimmedToken.length < 16 || trimmedToken.length > 256) {
    return {
      success: false,
      reason: "invalid_token",
      error: "رابط إعادة تعيين كلمة المرور غير صالح.",
    };
  }
  if (
    typeof input.newPassword !== "string" ||
    input.newPassword.length < 6 ||
    input.newPassword.length > 128
  ) {
    return {
      success: false,
      reason: "invalid_password",
      error: "كلمة المرور الجديدة يجب أن تكون بين 6 و128 حرفاً.",
    };
  }

  const store = input.store ?? overrideStoreForTests ?? mysqlPasswordResetStore;
  const now = input.now ?? new Date();
  const tokenHash = hashPasswordResetToken(trimmedToken);
  const newPasswordHash = hashStandalonePassword(input.newPassword);

  return store.consumeResetTokenAndSetPassword({
    tokenHash,
    newPasswordHash,
    now,
  });
}

/**
 * Deterministic in-memory store for isolated unit tests (zero MySQL dependency).
 */
export function createInMemoryPasswordResetStore(
  initialUsers: Array<{
    userId: number;
    email: string;
    name?: string | null;
    passwordHash: string;
  }> = [],
) {
  const userMap = new Map<
    number,
    { userId: number; email: string; name: string | null; passwordHash: string }
  >();
  const emailToUserId = new Map<string, number>();
  const tokens: Array<{
    id: number;
    userId: number;
    tokenHash: string;
    expiresAt: Date;
    usedAt: Date | null;
    createdAt: Date;
  }> = [];
  let nextTokenId = 1;

  for (const u of initialUsers) {
    const emailNormalized = normalizeAuthEmail(u.email);
    userMap.set(u.userId, {
      userId: u.userId,
      email: emailNormalized,
      name: u.name ?? null,
      passwordHash: u.passwordHash,
    });
    emailToUserId.set(emailNormalized, u.userId);
  }

  const store: PasswordResetStore & {
    getUserById(userId: number): { userId: number; email: string; name: string | null; passwordHash: string } | undefined;
    listTokens(): typeof tokens;
  } = {
    async findStandaloneUserByEmail(emailNormalized) {
      const uid = emailToUserId.get(emailNormalized);
      if (uid === undefined) return null;
      const u = userMap.get(uid);
      if (!u) return null;
      return { userId: u.userId, email: u.email, name: u.name };
    },
    async createResetToken({ userId, tokenHash, expiresAt, now }) {
      tokens.push({
        id: nextTokenId++,
        userId,
        tokenHash,
        expiresAt,
        usedAt: null,
        createdAt: now,
      });
    },
    async consumeResetTokenAndSetPassword({ tokenHash, newPasswordHash, now }) {
      const row = tokens.find(t => t.tokenHash === tokenHash);
      if (!row) {
        return {
          success: false,
          reason: "invalid_token",
          error: "رابط إعادة تعيين كلمة المرور غير صالح.",
        };
      }
      if (row.usedAt !== null) {
        return {
          success: false,
          reason: "already_used",
          error: "تم استخدام رابط إعادة التعيين مسبقاً ولا يمكن استخدامه مرة أخرى.",
        };
      }
      if (row.expiresAt.getTime() <= now.getTime()) {
        return {
          success: false,
          reason: "expired_token",
          error: "انتهت صلاحية رابط إعادة تعيين كلمة المرور؛ يرجى طلب رابط جديد.",
        };
      }
      row.usedAt = now;
      const u = userMap.get(row.userId);
      if (!u) {
        return {
          success: false,
          reason: "invalid_token",
          error: "تعذر تحديث بيانات الحساب المرتبط بالرابط.",
        };
      }
      u.passwordHash = newPasswordHash;
      for (const other of tokens) {
        if (other.userId === row.userId && other.usedAt === null) {
          other.usedAt = now;
        }
      }
      return { success: true, userId: row.userId };
    },
    getUserById(userId) {
      return userMap.get(userId);
    },
    listTokens() {
      return tokens;
    },
  };

  return store;
}

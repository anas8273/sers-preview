import { createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { authLocalCredentials, authRateLimits } from "../drizzle/auth";
import { users, type User } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { getDb } from "./db";

const SCRYPT_KEYLEN = 64;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

// Constant-time dummy hash used when authenticating a non-existent email so response
// latency cannot reveal whether an email address is registered.
const DUMMY_SCRYPT_HASH =
  "scrypt-v1$0123456789abcdef0123456789abcdef$" + "0".repeat(128);

function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      },
    );
  });
}

export function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Non-blocking async password hashing using libuv worker-pool `crypto.scrypt`.
 * Use in all live request handlers so concurrent logins/registrations never block the event loop.
 */
export async function hashStandalonePasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt)).toString("hex");
  return `scrypt-v1$${salt}$${derived}`;
}

/**
 * Non-blocking async constant-time password verification using libuv worker-pool `crypto.scrypt`.
 */
export async function verifyStandalonePasswordAsync(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt-v1") return false;
  const [, salt, expectedHex] = parts;
  if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(expectedHex)) return false;
  const actual = await scryptAsync(password, salt);
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** @deprecated Prefer `hashStandalonePasswordAsync` in live request paths. Kept for existing sync contract tests. */
export function hashStandalonePassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString("hex");
  return `scrypt-v1$${salt}$${derived}`;
}

/** @deprecated Prefer `verifyStandalonePasswordAsync` in live request paths. Kept for existing sync contract tests. */
export function verifyStandalonePassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt-v1") return false;
  const [, salt, expectedHex] = parts;
  if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(expectedHex)) return false;
  const actual = scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ─── Standalone Auth Rate Limiting (`auth_rate_limits` DB table + bounded in-memory fallback) ───

export type StandaloneAuthRateAction = "login" | "register" | "forgot_password" | "reset_password";

export type StandaloneAuthRateLimitResult =
  | { allowed: true; backend: "database" | "memory" }
  | { allowed: false; backend: "database" | "memory"; retryAfterSeconds: number; message: string };

const STANDALONE_RATE_RULES: Record<
  StandaloneAuthRateAction,
  { ipMax: number; ipWindowMs: number; emailMax?: number; emailWindowMs?: number }
> = {
  login: { ipMax: 20, ipWindowMs: 15 * 60_000, emailMax: 10, emailWindowMs: 15 * 60_000 },
  register: { ipMax: 10, ipWindowMs: 60 * 60_000, emailMax: 5, emailWindowMs: 60 * 60_000 },
  forgot_password: { ipMax: 10, ipWindowMs: 60 * 60_000, emailMax: 5, emailWindowMs: 15 * 60_000 },
  reset_password: { ipMax: 10, ipWindowMs: 15 * 60_000 },
};

const MAX_MEMORY_RATE_BUCKETS = 5_000;
const memoryRateBuckets = new Map<string, { count: number; windowStartedAt: number; expiresAt: number }>();

export function resetStandaloneAuthRateLimitsForTests(): void {
  memoryRateBuckets.clear();
}

function hashStandaloneRateKey(rawKey: string, secret: string, appId: string): string {
  return createHmac("sha256", secret).update(`standalone-auth:${appId}:${rawKey}`).digest("hex");
}

function normalizeRateIp(ip?: string | null): string {
  const trimmed = (ip ?? "").trim().toLowerCase();
  return trimmed && trimmed.length <= 128 ? trimmed : "unknown";
}

function checkMemoryRateLimits(
  entries: Array<{ keyHash: string; max: number; windowMs: number }>,
  nowMs: number,
): StandaloneAuthRateLimitResult {
  // Reclaim expired buckets before inserting new ones
  if (memoryRateBuckets.size >= MAX_MEMORY_RATE_BUCKETS) {
    for (const [k, b] of Array.from(memoryRateBuckets.entries())) {
      if (b.expiresAt <= nowMs) memoryRateBuckets.delete(k);
    }
    while (memoryRateBuckets.size >= MAX_MEMORY_RATE_BUCKETS) {
      const oldestKey = memoryRateBuckets.keys().next().value;
      if (!oldestKey) break;
      memoryRateBuckets.delete(oldestKey);
    }
  }

  for (const entry of entries) {
    const existing = memoryRateBuckets.get(entry.keyHash);
    if (existing && existing.expiresAt > nowMs && existing.count >= entry.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.expiresAt - nowMs) / 1000));
      return {
        allowed: false,
        backend: "memory",
        retryAfterSeconds,
        message: "تم تجاوز الحد المسموح من المحاولات مؤقتاً؛ يرجى الانتظار والمحاولة لاحقاً.",
      };
    }
  }

  for (const entry of entries) {
    const existing = memoryRateBuckets.get(entry.keyHash);
    if (!existing || existing.expiresAt <= nowMs) {
      memoryRateBuckets.set(entry.keyHash, {
        count: 1,
        windowStartedAt: nowMs,
        expiresAt: nowMs + entry.windowMs,
      });
    } else {
      existing.count += 1;
      memoryRateBuckets.set(entry.keyHash, existing);
    }
  }

  return { allowed: true, backend: "memory" };
}

/**
 * Enforces durable rate limits for standalone auth endpoints using the MySQL `auth_rate_limits`
 * table when a database connection is active, with a safe bounded in-memory fallback for
 * DB-less unit tests.
 */
export async function enforceStandaloneAuthRateLimit(input: {
  action: StandaloneAuthRateAction;
  ip?: string | null;
  email?: string | null;
  now?: Date;
  secret?: string;
  appId?: string;
  maxOverrides?: { ipMax?: number; emailMax?: number; ipWindowMs?: number; emailWindowMs?: number };
}): Promise<StandaloneAuthRateLimitResult> {
  const rule = STANDALONE_RATE_RULES[input.action];
  const nowDate = input.now ?? new Date();
  const nowSecMs = Math.floor(nowDate.getTime() / 1000) * 1000;
  const now = new Date(nowSecMs);
  const secret = (input.secret ?? ENV.cookieSecret ?? "").trim() || "sers-standalone-rate-limit-local";
  const appId = (input.appId ?? ENV.appId ?? "").trim() || "sers-standalone";
  const normalizedIp = normalizeRateIp(input.ip);
  const normalizedEmail = input.email ? normalizeAuthEmail(input.email) : "";

  const entries: Array<{ keyHash: string; max: number; windowMs: number }> = [
    {
      keyHash: hashStandaloneRateKey(`${input.action}:ip:${normalizedIp}`, secret, appId),
      max: input.maxOverrides?.ipMax ?? rule.ipMax,
      windowMs: input.maxOverrides?.ipWindowMs ?? rule.ipWindowMs,
    },
  ];
  if (normalizedEmail && (input.maxOverrides?.emailMax ?? rule.emailMax)) {
    entries.push({
      keyHash: hashStandaloneRateKey(`${input.action}:email:${normalizedEmail}`, secret, appId),
      max: (input.maxOverrides?.emailMax ?? rule.emailMax)!,
      windowMs: (input.maxOverrides?.emailWindowMs ?? rule.emailWindowMs ?? rule.ipWindowMs),
    });
  }
  // Stable keyHash ordering avoids MySQL row-lock deadlocks under concurrent bursts
  entries.sort((a, b) => a.keyHash.localeCompare(b.keyHash));

  const db = await getDb();
  if (db) {
    try {
      const dbResult = await db.transaction(async tx => {
        // Phase 1: Lock and check ALL rate-limit buckets in sorted keyHash order before mutating any row
        const locked: Array<{
          entry: (typeof entries)[number];
          expiresAt: Date;
          expired: boolean;
          currentCount: number;
        }> = [];
        for (const entry of entries) {
          const expiresAt = new Date(nowSecMs + entry.windowMs);
          await tx
            .insert(authRateLimits)
            .values({ keyHash: entry.keyHash, windowStartedAt: now, count: 0, expiresAt })
            .onDuplicateKeyUpdate({ set: { keyHash: entry.keyHash } });
          const [row] = await tx
            .select()
            .from(authRateLimits)
            .where(eq(authRateLimits.keyHash, entry.keyHash))
            .for("update");
          if (!row) continue;
          const expired = row.expiresAt.getTime() <= nowSecMs;
          if (!expired && row.count >= entry.max) {
            const retryAfterSeconds = Math.max(1, Math.ceil((row.expiresAt.getTime() - nowSecMs) / 1000));
            return {
              allowed: false as const,
              backend: "database" as const,
              retryAfterSeconds,
              message: "تم تجاوز الحد المسموح من المحاولات مؤقتاً؛ يرجى الانتظار والمحاولة لاحقاً.",
            };
          }
          locked.push({ entry, expiresAt, expired, currentCount: row.count });
        }

        // Phase 2: All buckets passed — now increment every locked bucket atomically
        for (const item of locked) {
          await tx
            .update(authRateLimits)
            .set({
              count: item.expired ? 1 : item.currentCount + 1,
              ...(item.expired ? { windowStartedAt: now, expiresAt: item.expiresAt } : {}),
            })
            .where(eq(authRateLimits.keyHash, item.entry.keyHash));
        }
        return { allowed: true as const, backend: "database" as const };
      });
      // Bounded opportunistic cleanup of expired rate-limit rows
      try {
        await db.delete(authRateLimits).where(and(lt(authRateLimits.expiresAt, now))).limit(50);
      } catch {
        // Best-effort cleanup
      }
      return dbResult;
    } catch {
      // Fall back to bounded in-memory limiter if DB or table is unavailable
    }
  }

  return checkMemoryRateLimits(entries, nowSecMs);
}

let tableEnsured = false;
export async function ensureLocalCredentialsTable() {
  if (tableEnsured) return;
  const db = await getDb();
  if (!db) throw new Error("Authentication database unavailable");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS auth_local_credentials (
      userId INT NOT NULL,
      emailNormalized VARCHAR(320) NOT NULL,
      passwordHash VARCHAR(256) NOT NULL,
      failedAttempts INT NOT NULL DEFAULT 0,
      lockedUntil TIMESTAMP NULL,
      createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (userId),
      UNIQUE KEY auth_local_credentials_emailNormalized_unique (emailNormalized),
      KEY auth_local_email_idx (emailNormalized),
      CONSTRAINT auth_local_credentials_userId_users_id_fk FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  tableEnsured = true;
}

export async function registerStandaloneUser(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ success: true; user: User } | { success: false; error: string }> {
  const emailNormalized = normalizeAuthEmail(input.email);
  const name = input.name.trim().slice(0, 120);
  if (!name || name.length < 2) return { success: false, error: "يرجى إدخال الاسم الكامل (حرفان على الأقل)" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized) || emailNormalized.length > 320) {
    return { success: false, error: "صيغة البريد الإلكتروني غير صحيحة" };
  }
  if (input.password.length < 6 || input.password.length > 128) {
    return { success: false, error: "كلمة المرور يجب أن تكون بين 6 و128 حرفاً" };
  }

  await ensureLocalCredentialsTable();
  const db = await getDb();
  if (!db) return { success: false, error: "قاعدة البيانات غير متاحة حالياً" };

  const existing = await db
    .select({ userId: authLocalCredentials.userId })
    .from(authLocalCredentials)
    .where(eq(authLocalCredentials.emailNormalized, emailNormalized))
    .limit(1);

  if (existing.length > 0) {
    return { success: false, error: "هذا البريد الإلكتروني مسجل مسبقاً؛ يرجى تسجيل الدخول" };
  }

  const openId = `local:${randomBytes(16).toString("hex")}`;
  const passwordHash = await hashStandalonePasswordAsync(input.password);
  const now = new Date();

  const createdUser = await db.transaction(async tx => {
    await tx.insert(users).values({
      openId,
      name,
      email: emailNormalized,
      loginMethod: "password",
      role: "user",
      lastSignedIn: now,
    });
    const [inserted] = await tx.select().from(users).where(eq(users.openId, openId)).limit(1);
    if (!inserted) throw new Error("Failed to create user record");
    await tx.insert(authLocalCredentials).values({
      userId: inserted.id,
      emailNormalized,
      passwordHash,
      failedAttempts: 0,
      lockedUntil: null,
    });
    return inserted;
  });

  return { success: true, user: createdUser };
}

export async function authenticateStandaloneUser(input: {
  email: string;
  password: string;
}): Promise<{ success: true; user: User } | { success: false; error: string }> {
  const emailNormalized = normalizeAuthEmail(input.email);
  if (!emailNormalized || !input.password) {
    return { success: false, error: "يرجى إدخال البريد الإلكتروني وكلمة المرور" };
  }

  await ensureLocalCredentialsTable();
  const db = await getDb();
  if (!db) return { success: false, error: "قاعدة البيانات غير متاحة حالياً" };

  const [row] = await db
    .select({ cred: authLocalCredentials, user: users })
    .from(authLocalCredentials)
    .innerJoin(users, eq(users.id, authLocalCredentials.userId))
    .where(eq(authLocalCredentials.emailNormalized, emailNormalized))
    .limit(1);

  if (!row) {
    // Run async dummy scrypt so unknown-email timing matches registered-email verification
    await verifyStandalonePasswordAsync(input.password, DUMMY_SCRYPT_HASH);
    return { success: false, error: "البريد الإلكتروني أو كلمة المرور غير صحيحة" };
  }

  const now = new Date();
  if (row.cred.lockedUntil && row.cred.lockedUntil.getTime() > now.getTime()) {
    const minutes = Math.ceil((row.cred.lockedUntil.getTime() - now.getTime()) / 60_000);
    return { success: false, error: `تم تعليق المحاولات مؤقتاً لأمان حسابك. حاول مجدداً بعد ${minutes} دقيقة.` };
  }

  if (!(await verifyStandalonePasswordAsync(input.password, row.cred.passwordHash))) {
    const attempts = row.cred.failedAttempts + 1;
    const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + LOCKOUT_MS) : null;
    await db
      .update(authLocalCredentials)
      .set({ failedAttempts: attempts, lockedUntil })
      .where(eq(authLocalCredentials.userId, row.user.id));
    return { success: false, error: "البريد الإلكتروني أو كلمة المرور غير صحيحة" };
  }

  await db
    .update(authLocalCredentials)
    .set({ failedAttempts: 0, lockedUntil: null })
    .where(eq(authLocalCredentials.userId, row.user.id));
  await db
    .update(users)
    .set({ lastSignedIn: now })
    .where(eq(users.id, row.user.id));

  return { success: true, user: row.user };
}

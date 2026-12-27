import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { authLocalCredentials } from "../drizzle/auth";
import { users, type User } from "../drizzle/schema";
import { getDb } from "./db";

const SCRYPT_KEYLEN = 64;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

export function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashStandalonePassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString("hex");
  return `scrypt-v1$${salt}$${derived}`;
}

export function verifyStandalonePassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt-v1") return false;
  const [, salt, expectedHex] = parts;
  if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(expectedHex)) return false;
  const actual = scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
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
  const passwordHash = hashStandalonePassword(input.password);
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
    return { success: false, error: "البريد الإلكتروني أو كلمة المرور غير صحيحة" };
  }

  const now = new Date();
  if (row.cred.lockedUntil && row.cred.lockedUntil.getTime() > now.getTime()) {
    const minutes = Math.ceil((row.cred.lockedUntil.getTime() - now.getTime()) / 60_000);
    return { success: false, error: `تم تعليق المحاولات مؤقتاً لأمان حسابك. حاول مجدداً بعد ${minutes} دقيقة.` };
  }

  if (!verifyStandalonePassword(input.password, row.cred.passwordHash)) {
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

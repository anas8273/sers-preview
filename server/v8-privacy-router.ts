/**
 * v8.0-S5 — PDPL «حقوق بياناتي» (S-06): self-service data export + account deletion.
 *
 * Security contract:
 *  - Every procedure is scoped to `ctx.user.id`; no procedure accepts a target user id.
 *  - Cancel/lookup by request id always filters by `userId = ctx.user.id`, and returns the
 *    same NOT_FOUND for "missing" and "belongs to someone else" (no IDOR oracle).
 *  - Export is rate-limited (process burst limiter + durable audit-log window) and audit-logged.
 *  - Deletion requires a typed confirmation phrase AND re-authentication (local password,
 *    or a sign-in within the last 15 minutes for OAuth accounts). 30-day grace, cancellable.
 *  - Purge (after grace) is a soft-delete: the user row is anonymized, credentials and
 *    sessions are revoked; content rows protected by RESTRICT FKs are kept detached.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, gte, inArray, isNotNull, lte, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import JSZip from "jszip";
import { z } from "zod";
import { authLocalCredentials, authSessions, browserStorageKeys } from "../drizzle/auth";
import { assets, memberships, notifications, workItems } from "../drizzle/domain-core";
import { dataLifecycleRequests, schoolQuotes } from "../drizzle/privacy-quotes";
import { supportTickets } from "../drizzle/saas-ops";
import {
  auditLogs,
  onlineExams,
  passwordResetTokens,
  portfolios,
  uploadedFiles,
  userThemes,
  users,
} from "../drizzle/schema";
import { adminProcedure, protectedProcedure, router } from "./_core/trpc";
import { verifyStandalonePasswordAsync } from "./auth-standalone";
import { createAuditLog, getDb } from "./db";
import { isMySqlDuplicateEntryError } from "./mysql-errors";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

// ─── Constants ───────────────────────────────────────────────────────────────

export const ACCOUNT_DELETION_GRACE_DAYS = 30 as const;
export const ACCOUNT_DELETION_CONFIRM_PHRASE_AR = "حذف حسابي" as const;
export const OAUTH_REAUTH_WINDOW_MS = 15 * 60_000;
export const PRIVACY_EXPORT_MAX_PER_HOUR = 3 as const;
export const PRIVACY_EXPORT_ROW_CAP = 1000 as const;
export const PRIVACY_EXPORT_SCHEMA_VERSION = "sers-pdpl-export/1" as const;

const DAY_MS = 24 * 60 * 60_000;

export const PRIVACY_AUDIT_ACTIONS = {
  export: "privacy.data_export",
  deletionRequested: "privacy.deletion_requested",
  deletionCancelled: "privacy.deletion_cancelled",
  deletionReauthFailed: "privacy.deletion_reauth_failed",
  deletionCompleted: "privacy.deletion_completed",
} as const;

export const PRIVACY_DELETION_REASON_CODES = [
  "no_longer_needed",
  "moving_school",
  "privacy_concern",
  "duplicate_account",
  "other",
] as const;

const SENSITIVE_KEY_PATTERN = /(token|hash|secret|password|salt|apikey|api_key|dataurl|ipHash)/i;

// Bursts are absorbed in-process; the durable window is enforced via audit_logs.
const exportBurstLimiter = createPublicOutputRateLimiter({
  windowMs: 60_000,
  maxIpAttempts: 10,
  maxTokenAttempts: 2,
});
const deletionReauthLimiter = createPublicOutputRateLimiter({
  windowMs: 15 * 60_000,
  maxIpAttempts: 30,
  maxTokenAttempts: 5,
});

// ─── Pure helpers (unit-tested) ──────────────────────────────────────────────

/** Deep-redacts credential-like keys so an export can never leak secrets/tokens. */
export function redactSensitiveExportValue(value: unknown, depth = 0): unknown {
  if (depth > 12) return "[truncated-depth]";
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(v => redactSensitiveExportValue(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) continue;
      out[key] = redactSensitiveExportValue(raw, depth + 1);
    }
    return out;
  }
  return value;
}

export function computeScheduledPurgeAt(requestedAt: Date): Date {
  return new Date(requestedAt.getTime() + ACCOUNT_DELETION_GRACE_DAYS * DAY_MS);
}

export function daysUntilPurge(scheduledPurgeAt: Date, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((scheduledPurgeAt.getTime() - now.getTime()) / DAY_MS));
}

export function normalizeConfirmPhrase(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isOAuthSignInFresh(lastSignedIn: Date | null | undefined, now: Date = new Date()): boolean {
  if (!lastSignedIn) return false;
  const age = now.getTime() - lastSignedIn.getTime();
  return age >= -60_000 && age <= OAUTH_REAUTH_WINDOW_MS;
}

export function anonymizedOpenIdFor(userId: number): string {
  return `deleted-${userId}-${randomBytes(12).toString("hex")}`.slice(0, 64);
}

function affectedRowsOf(value: unknown): number {
  const result = Array.isArray(value) ? value[0] : value;
  return result && typeof result === "object" && "affectedRows" in result
    ? Number((result as { affectedRows?: number }).affectedRows ?? 0)
    : 0;
}

function nowUtcSecond(): Date {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}

function clientIp(ctx: { req: { ip?: string; socket?: { remoteAddress?: string } } }): string {
  return ctx.req.ip || ctx.req.socket?.remoteAddress || "unknown";
}

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "خدمة حقوق البيانات تتطلب قاعدة البيانات، وهي غير متاحة حاليًا.",
    });
  }
  return db;
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

// ─── Views ───────────────────────────────────────────────────────────────────

export interface DeletionRequestView {
  readonly id: number;
  readonly status: "pending" | "cancelled" | "completed";
  readonly requestedAt: string;
  readonly scheduledPurgeAt: string;
  readonly cancelledAt: string | null;
  readonly completedAt: string | null;
  readonly daysRemaining: number;
  readonly reAuthMethod: string;
}

function toDeletionView(row: typeof dataLifecycleRequests.$inferSelect, now = new Date()): DeletionRequestView {
  return {
    id: row.id,
    status: row.status,
    requestedAt: row.requestedAt.toISOString(),
    scheduledPurgeAt: row.scheduledPurgeAt.toISOString(),
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    daysRemaining: row.status === "pending" ? daysUntilPurge(row.scheduledPurgeAt, now) : 0,
    reAuthMethod: row.reAuthMethod,
  };
}

// ─── Data export ─────────────────────────────────────────────────────────────

export interface PrivacyExportSection {
  readonly key: string;
  readonly titleAr: string;
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly rows: unknown[];
}

export interface PrivacyExportDocument {
  readonly schema: typeof PRIVACY_EXPORT_SCHEMA_VERSION;
  readonly generatedAt: string;
  readonly subjectUserId: number;
  readonly legalBasisAr: string;
  readonly sections: PrivacyExportSection[];
}

function section(key: string, titleAr: string, rows: unknown[]): PrivacyExportSection {
  const truncated = rows.length > PRIVACY_EXPORT_ROW_CAP;
  const kept = truncated ? rows.slice(0, PRIVACY_EXPORT_ROW_CAP) : rows;
  return {
    key,
    titleAr,
    rowCount: kept.length,
    truncated,
    rows: kept.map(r => redactSensitiveExportValue(r)),
  };
}

/** Collects ONLY rows owned by `userId`. Every query is filtered by the subject id. */
export async function collectUserDataExport(db: Db, userId: number, now = new Date()): Promise<PrivacyExportDocument> {
  const limit = PRIVACY_EXPORT_ROW_CAP + 1;
  const [profile] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      loginMethod: users.loginMethod,
      role: users.role,
      hasSignature: isNotNull(users.signatureDataUrl),
      preferredVisualThemeId: users.preferredVisualThemeId,
      preferredNumeralMode: users.preferredNumeralMode,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
      lastSignedIn: users.lastSignedIn,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "الحساب غير موجود." });

  const [
    membershipRows,
    portfolioRows,
    fileRows,
    workRows,
    assetRows,
    notificationRows,
    ticketRows,
    themeRows,
    examRows,
    auditRows,
    lifecycleRows,
    quoteRows,
  ] = await Promise.all([
    db.select().from(memberships).where(eq(memberships.userId, userId)).limit(limit),
    db.select().from(portfolios).where(eq(portfolios.userId, userId)).limit(limit),
    db.select().from(uploadedFiles).where(eq(uploadedFiles.userId, userId)).limit(limit),
    db
      .select()
      .from(workItems)
      .where(or(eq(workItems.ownerUserId, userId), eq(workItems.creatorUserId, userId)))
      .limit(limit),
    db
      .select()
      .from(assets)
      .where(or(eq(assets.ownerUserId, userId), eq(assets.creatorUserId, userId)))
      .limit(limit),
    db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(limit),
    db.select().from(supportTickets).where(eq(supportTickets.userId, userId)).limit(limit),
    db.select().from(userThemes).where(eq(userThemes.userId, userId)).limit(limit),
    // Exam definitions authored by the user (student responses are third-party data and excluded).
    db.select().from(onlineExams).where(eq(onlineExams.userId, userId)).limit(limit),
    db
      .select({
        action: auditLogs.action,
        resourceType: auditLogs.resourceType,
        resourceId: auditLogs.resourceId,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, userId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit),
    db.select().from(dataLifecycleRequests).where(eq(dataLifecycleRequests.userId, userId)).limit(limit),
    db.select().from(schoolQuotes).where(eq(schoolQuotes.requestedByUserId, userId)).limit(limit),
  ]);

  return {
    schema: PRIVACY_EXPORT_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    subjectUserId: userId,
    legalBasisAr:
      "نسخة من بياناتك الشخصية وفق حق الوصول والحصول على البيانات في نظام حماية البيانات الشخصية (PDPL). " +
      "استُبعدت بيانات الأطراف الأخرى (مثل إجابات الطلاب) وكل الأسرار ورموز الدخول.",
    sections: [
      section("profile", "الملف الشخصي", [profile]),
      section("memberships", "عضويات المدارس", membershipRows),
      section("portfolios", "ملفات الإنجاز", portfolioRows),
      section("uploaded_files", "الملفات المرفوعة (بيانات وصفية)", fileRows),
      section("work_items", "الأعمال والتقارير", workRows),
      section("assets", "الشواهد والأصول (بيانات وصفية)", assetRows),
      section("notifications", "الإشعارات", notificationRows),
      section("support_tickets", "تذاكر الدعم", ticketRows),
      section("user_themes", "السمات المخصصة", themeRows),
      section("online_exams", "الاختبارات الإلكترونية التي أنشأتها", examRows),
      section("audit_logs", "سجل النشاط", auditRows),
      section("data_lifecycle_requests", "طلبات حقوق البيانات", lifecycleRows),
      section("school_quotes", "عروض الأسعار التي طلبتها", quoteRows),
    ],
  };
}

export async function buildExportArtifact(
  doc: PrivacyExportDocument,
  format: "json" | "zip",
): Promise<{ filename: string; mimeType: string; base64: string; bytes: number; sha256: string }> {
  const json = JSON.stringify(doc, null, 2);
  const stamp = doc.generatedAt.slice(0, 10);
  let buffer: Buffer;
  let filename: string;
  let mimeType: string;
  if (format === "json") {
    buffer = Buffer.from(json, "utf8");
    filename = `sers-my-data-${stamp}.json`;
    mimeType = "application/json";
  } else {
    const zip = new JSZip();
    zip.file("sers-my-data.json", json);
    for (const s of doc.sections) {
      zip.file(`sections/${s.key}.json`, JSON.stringify(s.rows, null, 2));
    }
    zip.file(
      "README-AR.txt",
      [
        "نسخة بياناتك الشخصية من منصة SERS",
        `تاريخ الإنشاء: ${doc.generatedAt}`,
        `صيغة الملف: ${doc.schema}`,
        "",
        doc.legalBasisAr,
        "",
        ...doc.sections.map(s => `- ${s.titleAr}: ${s.rowCount} سجل${s.truncated ? " (مقتطع — اطلب نسخة كاملة عبر الدعم)" : ""}`),
      ].join("\n"),
    );
    buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    filename = `sers-my-data-${stamp}.zip`;
    mimeType = "application/zip";
  }
  return {
    filename,
    mimeType,
    base64: buffer.toString("base64"),
    bytes: buffer.byteLength,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

async function assertExportWindow(db: Db, userId: number, now: Date) {
  const [row] = await db
    .select({ n: count() })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.actorUserId, userId),
        eq(auditLogs.action, PRIVACY_AUDIT_ACTIONS.export),
        gte(auditLogs.createdAt, new Date(now.getTime() - 60 * 60_000)),
      ),
    );
  if (Number(row?.n ?? 0) >= PRIVACY_EXPORT_MAX_PER_HOUR) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `يمكن تنزيل نسخة البيانات ${PRIVACY_EXPORT_MAX_PER_HOUR} مرات كحد أقصى كل ساعة. حاول لاحقًا.`,
    });
  }
}

// ─── Deletion lifecycle ──────────────────────────────────────────────────────

export async function getPendingDeletionForUser(db: Db, userId: number) {
  const [row] = await db
    .select()
    .from(dataLifecycleRequests)
    .where(and(eq(dataLifecycleRequests.userId, userId), eq(dataLifecycleRequests.status, "pending")))
    .orderBy(desc(dataLifecycleRequests.requestedAt))
    .limit(1);
  return row ?? null;
}

/** Strictly owner-scoped cancel. Returns null for missing OR foreign ids (identical response). */
export async function cancelDeletionForUser(db: Db, userId: number, requestId: number, now = new Date()) {
  const [row] = await db
    .select()
    .from(dataLifecycleRequests)
    .where(and(eq(dataLifecycleRequests.id, requestId), eq(dataLifecycleRequests.userId, userId)))
    .limit(1);
  if (!row || row.status !== "pending") return null;
  await db
    .update(dataLifecycleRequests)
    .set({ status: "cancelled", activeUserKey: null, cancelledAt: now })
    .where(
      and(
        eq(dataLifecycleRequests.id, requestId),
        eq(dataLifecycleRequests.userId, userId),
        eq(dataLifecycleRequests.status, "pending"),
      ),
    );
  const [updated] = await db
    .select()
    .from(dataLifecycleRequests)
    .where(and(eq(dataLifecycleRequests.id, requestId), eq(dataLifecycleRequests.userId, userId)))
    .limit(1);
  return updated && updated.status === "cancelled" ? updated : null;
}

/** Soft-deletes (anonymizes) every account whose 30-day grace has elapsed. Idempotent. */
export async function processDueAccountDeletions(
  db: Db,
  now: Date = new Date(),
  batchSize = 50,
): Promise<{ processed: number; userIds: number[] }> {
  const due = await db
    .select()
    .from(dataLifecycleRequests)
    .where(
      and(
        eq(dataLifecycleRequests.status, "pending"),
        eq(dataLifecycleRequests.kind, "account_deletion"),
        lte(dataLifecycleRequests.scheduledPurgeAt, now),
      ),
    )
    .limit(batchSize);
  const processed: number[] = [];
  for (const req of due) {
    await db.transaction(async tx => {
      const [claim] = await tx
        .update(dataLifecycleRequests)
        .set({ status: "completed", activeUserKey: null, completedAt: now })
        .where(and(eq(dataLifecycleRequests.id, req.id), eq(dataLifecycleRequests.status, "pending")));
      if (affectedRowsOf(claim) !== 1) return;
      await tx
        .update(users)
        .set({
          openId: anonymizedOpenIdFor(req.userId),
          name: null,
          email: null,
          loginMethod: null,
          signatureAssetId: null,
          signatureDataUrl: null,
          preferredVisualThemeId: null,
        })
        .where(eq(users.id, req.userId));
      await tx.delete(authSessions).where(eq(authSessions.userId, req.userId));
      await tx.delete(authLocalCredentials).where(eq(authLocalCredentials.userId, req.userId));
      await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, req.userId));
      await tx.delete(browserStorageKeys).where(eq(browserStorageKeys.userId, req.userId));
      await tx.delete(notifications).where(eq(notifications.userId, req.userId));
      await tx.delete(userThemes).where(eq(userThemes.userId, req.userId));
      processed.push(req.userId);
    });
    if (processed.includes(req.userId)) {
      await createAuditLog({
        actorUserId: req.userId,
        action: PRIVACY_AUDIT_ACTIONS.deletionCompleted,
        resourceType: "data_lifecycle_request",
        resourceId: String(req.id),
        metadata: { graceDays: ACCOUNT_DELETION_GRACE_DAYS },
      }).catch(() => undefined);
    }
  }
  return { processed: processed.length, userIds: processed };
}

type ReAuthResult = { ok: true; method: "password" | "recent_sign_in" } | { ok: false; reasonAr: string };

export async function verifyDeletionReAuth(
  db: Db,
  userId: number,
  password: string | undefined,
  now = new Date(),
): Promise<ReAuthResult> {
  const [credential] = await db
    .select({ passwordHash: authLocalCredentials.passwordHash })
    .from(authLocalCredentials)
    .where(eq(authLocalCredentials.userId, userId))
    .limit(1);
  if (credential) {
    if (!password) return { ok: false, reasonAr: "أدخل كلمة المرور الحالية لتأكيد هويتك." };
    const valid = await verifyStandalonePasswordAsync(password, credential.passwordHash).catch(() => false);
    return valid ? { ok: true, method: "password" } : { ok: false, reasonAr: "كلمة المرور غير صحيحة." };
  }
  const [fresh] = await db
    .select({ lastSignedIn: users.lastSignedIn })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (fresh && isOAuthSignInFresh(fresh.lastSignedIn, now)) return { ok: true, method: "recent_sign_in" };
  return {
    ok: false,
    reasonAr: "لأمان حسابك، سجّل الخروج ثم الدخول مجددًا، ثم أعد طلب الحذف خلال 15 دقيقة.",
  };
}

// ─── Router ──────────────────────────────────────────────────────────────────

export const privacyRouter = router({
  overview: protectedProcedure.query(async ({ ctx }) => {
    const db = await requireDb();
    const now = nowUtcSecond();
    const [pending, history, credential] = await Promise.all([
      getPendingDeletionForUser(db, ctx.user.id),
      db
        .select()
        .from(dataLifecycleRequests)
        .where(eq(dataLifecycleRequests.userId, ctx.user.id))
        .orderBy(desc(dataLifecycleRequests.requestedAt))
        .limit(10),
      db
        .select({ userId: authLocalCredentials.userId })
        .from(authLocalCredentials)
        .where(eq(authLocalCredentials.userId, ctx.user.id))
        .limit(1),
    ]);
    return {
      graceDays: ACCOUNT_DELETION_GRACE_DAYS,
      confirmPhraseAr: ACCOUNT_DELETION_CONFIRM_PHRASE_AR,
      exportMaxPerHour: PRIVACY_EXPORT_MAX_PER_HOUR,
      reAuthMode: credential.length > 0 ? ("password" as const) : ("recent_sign_in" as const),
      pendingDeletion: pending ? toDeletionView(pending, now) : null,
      history: history.map(r => toDeletionView(r, now)),
    };
  }),

  exportMyData: protectedProcedure
    .input(z.object({ format: z.enum(["json", "zip"]).default("zip") }).strict())
    .mutation(async ({ ctx, input }) => {
      if (!exportBurstLimiter.allow(clientIp(ctx), `export:${ctx.user.id}`)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "طلبات متتالية كثيرة. انتظر دقيقة ثم حاول مجددًا." });
      }
      const db = await requireDb();
      const now = nowUtcSecond();
      await assertExportWindow(db, ctx.user.id, now);
      const doc = await collectUserDataExport(db, ctx.user.id, now);
      const artifact = await buildExportArtifact(doc, input.format);
      await createAuditLog({
        actorUserId: ctx.user.id,
        action: PRIVACY_AUDIT_ACTIONS.export,
        resourceType: "user",
        resourceId: String(ctx.user.id),
        metadata: { format: input.format, bytes: artifact.bytes, sha256: artifact.sha256.slice(0, 16) },
      });
      return {
        ...artifact,
        generatedAt: doc.generatedAt,
        sections: doc.sections.map(s => ({ key: s.key, titleAr: s.titleAr, rowCount: s.rowCount, truncated: s.truncated })),
      };
    }),

  requestAccountDeletion: protectedProcedure
    .input(
      z
        .object({
          confirmPhrase: z.string().trim().min(1).max(64),
          password: z.string().min(1).max(256).optional(),
          reasonCode: z.enum(PRIVACY_DELETION_REASON_CODES).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      if (normalizeConfirmPhrase(input.confirmPhrase) !== ACCOUNT_DELETION_CONFIRM_PHRASE_AR) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `اكتب العبارة «${ACCOUNT_DELETION_CONFIRM_PHRASE_AR}» حرفيًا لتأكيد الطلب.`,
        });
      }
      if (!deletionReauthLimiter.allow(clientIp(ctx), `delete:${ctx.user.id}`)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "محاولات كثيرة. حاول بعد 15 دقيقة." });
      }
      const db = await requireDb();
      const now = nowUtcSecond();
      const reauth = await verifyDeletionReAuth(db, ctx.user.id, input.password, now);
      if (!reauth.ok) {
        await createAuditLog({
          actorUserId: ctx.user.id,
          action: PRIVACY_AUDIT_ACTIONS.deletionReauthFailed,
          resourceType: "user",
          resourceId: String(ctx.user.id),
        }).catch(() => undefined);
        throw new TRPCError({ code: "UNAUTHORIZED", message: reauth.reasonAr });
      }
      const existing = await getPendingDeletionForUser(db, ctx.user.id);
      if (existing) return { created: false, request: toDeletionView(existing, now) };
      const scheduledPurgeAt = computeScheduledPurgeAt(now);
      try {
        const [result] = await db.insert(dataLifecycleRequests).values({
          userId: ctx.user.id,
          kind: "account_deletion",
          status: "pending",
          activeUserKey: ctx.user.id,
          reAuthMethod: reauth.method,
          reasonCode: input.reasonCode ?? null,
          requestedAt: now,
          scheduledPurgeAt,
        });
        const id = Number(result.insertId);
        await createAuditLog({
          actorUserId: ctx.user.id,
          action: PRIVACY_AUDIT_ACTIONS.deletionRequested,
          resourceType: "data_lifecycle_request",
          resourceId: String(id),
          metadata: { graceDays: ACCOUNT_DELETION_GRACE_DAYS, reAuthMethod: reauth.method },
        });
        const [row] = await db
          .select()
          .from(dataLifecycleRequests)
          .where(and(eq(dataLifecycleRequests.id, id), eq(dataLifecycleRequests.userId, ctx.user.id)))
          .limit(1);
        return { created: true, request: toDeletionView(row!, now) };
      } catch (error) {
        if (isMySqlDuplicateEntryError(error)) {
          const race = await getPendingDeletionForUser(db, ctx.user.id);
          if (race) return { created: false, request: toDeletionView(race, now) };
        }
        throw error;
      }
    }),

  cancelAccountDeletion: protectedProcedure
    .input(z.object({ requestId: z.number().int().positive() }).strict())
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const now = nowUtcSecond();
      const cancelled = await cancelDeletionForUser(db, ctx.user.id, input.requestId, now);
      if (!cancelled) {
        throw new TRPCError({ code: "NOT_FOUND", message: "لا يوجد طلب حذف قائم بهذا الرقم في حسابك." });
      }
      await createAuditLog({
        actorUserId: ctx.user.id,
        action: PRIVACY_AUDIT_ACTIONS.deletionCancelled,
        resourceType: "data_lifecycle_request",
        resourceId: String(cancelled.id),
      });
      return { request: toDeletionView(cancelled, now) };
    }),

  /** Operator hook for the scheduled purge job (also callable by a cron worker directly). */
  adminProcessDuePurges: adminProcedure
    .input(z.object({ batchSize: z.number().int().min(1).max(200).default(50) }).strict().optional())
    .mutation(async ({ input }) => {
      const db = await requireDb();
      const result = await processDueAccountDeletions(db, new Date(), input?.batchSize ?? 50);
      return { processed: result.processed };
    }),
});

/** Test-only helper to look up rows by ids without exposing them via the API. */
export async function listDeletionRequestsForUsersForTests(db: Db, userIds: number[]) {
  if (userIds.length === 0) return [];
  return db.select().from(dataLifecycleRequests).where(inArray(dataLifecycleRequests.userId, userIds));
}

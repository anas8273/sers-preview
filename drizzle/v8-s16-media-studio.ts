/**
 * SERS v8.3-S16 — Gemini Media Studio MySQL 8.4 Drizzle Schema (`0048`).
 *
 * Tables:
 * 1. `media_credit_accounts`: Per-user / per-organization atomic credit wallets (`organizationId = 0` for personal scope).
 * 2. `media_credit_ledger`: Immutable double-entry ledger (`grant | reserve | commit | refund | topup`) with unique idempotency key.
 * 3. `media_generation_jobs`: Generation jobs tracking two-phase reserve/commit/refund, PDPL redaction, pedagogical score, & teacher approval.
 * 4. `shared_media_library`: Zero-credit (`creditCost = 0`) PDPL-scrubbed Saudi K-12 shared community assets with idempotent seed support.
 */

import {
  boolean,
  foreignKey,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import {
  MEDIA_EXECUTION_MODE_VALUES,
  MEDIA_JOB_STATUS_VALUES,
  MEDIA_KIND_VALUES,
  MEDIA_LEDGER_ENTRY_TYPE_VALUES,
  SERS_MEDIA_STARTER_CREDITS,
  SHARED_MEDIA_MODERATION_STATUS_VALUES,
  type MediaOutputPayload,
} from "../shared/v8-s16-media-studio-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";

// ─── 1. media_credit_accounts ────────────────────────────────────────────────

export const mediaCreditAccounts = mysqlTable(
  "media_credit_accounts",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    // 0 denotes personal wallet so unique(userId, organizationId) enforces 1 wallet per scope cleanly in MySQL.
    organizationId: int("organizationId").default(0).notNull(),
    balanceCredits: int("balanceCredits")
      .default(SERS_MEDIA_STARTER_CREDITS)
      .notNull(),
    reservedCredits: int("reservedCredits").default(0).notNull(),
    lifetimeDebitedCredits: int("lifetimeDebitedCredits").default(0).notNull(),
    lifetimeRefundedCredits: int("lifetimeRefundedCredits").default(0).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    userOrgUnique: uniqueIndex("media_credit_acc_user_org_uq").on(
      table.userId,
      table.organizationId,
    ),
    orgIdx: index("media_credit_acc_org_idx").on(table.organizationId),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "media_credit_acc_user_fk",
    }).onDelete("cascade"),
  }),
);

export type MediaCreditAccount = typeof mediaCreditAccounts.$inferSelect;
export type InsertMediaCreditAccount = typeof mediaCreditAccounts.$inferInsert;

// ─── 2. media_credit_ledger ──────────────────────────────────────────────────

export const mediaCreditLedger = mysqlTable(
  "media_credit_ledger",
  {
    id: int("id").autoincrement().primaryKey(),
    accountId: int("accountId").notNull(),
    jobId: int("jobId"),
    entryType: mysqlEnum("entryType", MEDIA_LEDGER_ENTRY_TYPE_VALUES).notNull(),
    amountCredits: int("amountCredits").notNull(),
    balanceAfter: int("balanceAfter").notNull(),
    reservedAfter: int("reservedAfter").notNull(),
    reasonAr: varchar("reasonAr", { length: 255 }).notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    idempotencyUnique: uniqueIndex("media_credit_ledger_idem_uq").on(
      table.idempotencyKey,
    ),
    accountCreatedIdx: index("media_credit_ledger_acc_cr_idx").on(
      table.accountId,
      table.createdAt,
    ),
    jobIdx: index("media_credit_ledger_job_idx").on(table.jobId),
    accountFk: foreignKey({
      columns: [table.accountId],
      foreignColumns: [mediaCreditAccounts.id],
      name: "media_credit_ledger_acc_fk",
    }).onDelete("cascade"),
  }),
);

export type MediaCreditLedgerRow = typeof mediaCreditLedger.$inferSelect;
export type InsertMediaCreditLedgerRow = typeof mediaCreditLedger.$inferInsert;

// ─── 3. media_generation_jobs ────────────────────────────────────────────────

export const mediaGenerationJobs = mysqlTable(
  "media_generation_jobs",
  {
    id: int("id").autoincrement().primaryKey(),
    ownerUserId: int("ownerUserId").notNull(),
    organizationId: int("organizationId"),
    accountId: int("accountId").notNull(),
    mediaKind: mysqlEnum("mediaKind", MEDIA_KIND_VALUES).notNull(),
    providerModel: varchar("providerModel", { length: 64 }).notNull(),
    executionMode: mysqlEnum("executionMode", MEDIA_EXECUTION_MODE_VALUES)
      .default("deterministic_sandbox")
      .notNull(),
    promptRedactedAr: text("promptRedactedAr").notNull(),
    subjectAr: varchar("subjectAr", { length: 120 }).notNull(),
    gradeBandAr: varchar("gradeBandAr", { length: 120 }).notNull(),
    creditCost: int("creditCost").notNull(),
    status: mysqlEnum("status", MEDIA_JOB_STATUS_VALUES)
      .default("reserved")
      .notNull(),
    piiRedactedCount: int("piiRedactedCount").default(0).notNull(),
    pedagogicalGateScore: int("pedagogicalGateScore").default(0).notNull(),
    outputPayloadJson: json("outputPayloadJson").$type<MediaOutputPayload | null>(),
    failureCode: varchar("failureCode", { length: 64 }),
    failureMessageAr: varchar("failureMessageAr", { length: 255 }),
    teacherApproved: boolean("teacherApproved").default(false).notNull(),
    rawAudioExpiresAt: timestamp("rawAudioExpiresAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    ownerOrgCreatedIdx: index("media_jobs_owner_org_cr_idx").on(
      table.ownerUserId,
      table.organizationId,
      table.createdAt,
    ),
    accountStatusIdx: index("media_jobs_acc_stat_idx").on(
      table.accountId,
      table.status,
    ),
    ownerFk: foreignKey({
      columns: [table.ownerUserId],
      foreignColumns: [users.id],
      name: "media_jobs_owner_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "media_jobs_org_fk",
    }).onDelete("cascade"),
    accountFk: foreignKey({
      columns: [table.accountId],
      foreignColumns: [mediaCreditAccounts.id],
      name: "media_jobs_acc_fk",
    }).onDelete("cascade"),
  }),
);

export type MediaGenerationJob = typeof mediaGenerationJobs.$inferSelect;
export type InsertMediaGenerationJob = typeof mediaGenerationJobs.$inferInsert;

// ─── 4. shared_media_library ─────────────────────────────────────────────────

export const sharedMediaLibrary = mysqlTable(
  "shared_media_library",
  {
    id: int("id").autoincrement().primaryKey(),
    sourceJobId: int("sourceJobId"),
    contributorUserId: int("contributorUserId"),
    seedKey: varchar("seedKey", { length: 64 }),
    mediaKind: mysqlEnum("mediaKind", MEDIA_KIND_VALUES).notNull(),
    titleAr: varchar("titleAr", { length: 180 }).notNull(),
    subjectAr: varchar("subjectAr", { length: 120 }).notNull(),
    gradeBandAr: varchar("gradeBandAr", { length: 120 }).notNull(),
    tagsJson: json("tagsJson").$type<string[]>().notNull(),
    sanitizedPayloadJson: json("sanitizedPayloadJson")
      .$type<MediaOutputPayload>()
      .notNull(),
    piiScrubbedVerified: boolean("piiScrubbedVerified").default(true).notNull(),
    moderationStatus: mysqlEnum(
      "moderationStatus",
      SHARED_MEDIA_MODERATION_STATUS_VALUES,
    )
      .default("approved")
      .notNull(),
    reuseCount: int("reuseCount").default(0).notNull(),
    upvotesCount: int("upvotesCount").default(0).notNull(),
    creditCost: int("creditCost").default(0).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    seedKeyUnique: uniqueIndex("shared_media_seed_key_uq").on(table.seedKey),
    sourceJobUnique: uniqueIndex("shared_media_source_job_uq").on(
      table.sourceJobId,
    ),
    kindModReuseIdx: index("shared_media_kind_mod_reuse_idx").on(
      table.mediaKind,
      table.moderationStatus,
      table.reuseCount,
    ),
    subjectIdx: index("shared_media_subject_idx").on(table.subjectAr),
    sourceJobFk: foreignKey({
      columns: [table.sourceJobId],
      foreignColumns: [mediaGenerationJobs.id],
      name: "shared_media_source_job_fk",
    }).onDelete("set null"),
    contributorFk: foreignKey({
      columns: [table.contributorUserId],
      foreignColumns: [users.id],
      name: "shared_media_contrib_fk",
    }).onDelete("set null"),
  }),
);

export type SharedMediaLibraryRow = typeof sharedMediaLibrary.$inferSelect;
export type InsertSharedMediaLibraryRow = typeof sharedMediaLibrary.$inferInsert;

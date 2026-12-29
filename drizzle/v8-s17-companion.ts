/**
 * SERS v8.3-S17 — Browser Companion Bridge MySQL 8.4 Drizzle Schema (`0049`).
 *
 * Tables:
 * 1. `companion_device_tokens`: Scoped, 90-day revocable Bearer tokens (SHA-256 hash only; zero plaintext stored).
 * 2. `companion_sync_logs`: Idempotent audit trail for evidence capture, KPI sync, Hadori+Faris attendance handoff,
 *    human-confirmed assisted pre-fill audits, and DOM canary circuit-breaker telemetry.
 * 3. `companion_selector_packs`: HMAC-SHA256 signed declarative JSON-only selector packs (zero executable code).
 */

import {
  boolean,
  foreignKey,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import {
  COMPANION_ACTION_KINDS,
  COMPANION_BROWSER_FAMILIES,
  COMPANION_PORTALS,
  COMPANION_PRIVACY_MODES,
  COMPANION_SYNC_STATUSES,
  type CompanionPayloadSummary,
  type CompanionScope,
  type CompanionSelectorPackManifest,
} from "../shared/v8-s17-companion-contracts";
import { assets, organizations } from "./domain-core";
import { users } from "./schema";

// ─── 1. companion_device_tokens ─────────────────────────────────────────────

export const companionDeviceTokens = mysqlTable(
  "companion_device_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    organizationId: int("organizationId"),
    deviceLabelAr: varchar("deviceLabelAr", { length: 120 }).notNull(),
    browserFamily: mysqlEnum(
      "browserFamily",
      COMPANION_BROWSER_FAMILIES,
    ).notNull(),
    tokenPrefix: varchar("tokenPrefix", { length: 20 }).notNull(),
    tokenHash: varchar("tokenHash", { length: 128 }).notNull(),
    scopesJson: json("scopesJson").$type<CompanionScope[]>().notNull(),
    privacyMode: mysqlEnum("privacyMode", COMPANION_PRIVACY_MODES)
      .default("aggregates_only")
      .notNull(),
    lastUsedAt: timestamp("lastUsedAt"),
    expiresAt: timestamp("expiresAt").notNull(),
    revokedAt: timestamp("revokedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    tokenHashUnique: uniqueIndex("companion_tokens_hash_uq").on(
      table.tokenHash,
    ),
    userRevokedCreatedIdx: index("companion_tokens_user_revoked_idx").on(
      table.userId,
      table.revokedAt,
      table.createdAt,
    ),
    orgIdx: index("companion_tokens_org_idx").on(table.organizationId),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "companion_tokens_user_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "companion_tokens_org_fk",
    }).onDelete("cascade"),
  }),
);

export type CompanionDeviceTokenRow = typeof companionDeviceTokens.$inferSelect;
export type InsertCompanionDeviceTokenRow =
  typeof companionDeviceTokens.$inferInsert;

// ─── 2. companion_sync_logs ─────────────────────────────────────────────────

export const companionSyncLogs = mysqlTable(
  "companion_sync_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    tokenId: int("tokenId"),
    userId: int("userId").notNull(),
    organizationId: int("organizationId"),
    portal: mysqlEnum("portal", COMPANION_PORTALS).notNull(),
    actionKind: mysqlEnum("actionKind", COMPANION_ACTION_KINDS).notNull(),
    schoolMinistryCode: varchar("schoolMinistryCode", { length: 32 }),
    itemCount: int("itemCount").default(0).notNull(),
    piiRedactedCount: int("piiRedactedCount").default(0).notNull(),
    evidenceAssetId: int("evidenceAssetId"),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    status: mysqlEnum("status", COMPANION_SYNC_STATUSES).notNull(),
    summaryAr: varchar("summaryAr", { length: 255 }).notNull(),
    payloadSummaryJson: json("payloadSummaryJson")
      .$type<CompanionPayloadSummary>()
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    idempotencyUnique: uniqueIndex("companion_logs_idem_uq").on(
      table.idempotencyKey,
    ),
    userOrgCreatedIdx: index("companion_logs_user_org_cr_idx").on(
      table.userId,
      table.organizationId,
      table.createdAt,
    ),
    portalStatusCreatedIdx: index("companion_logs_portal_status_idx").on(
      table.portal,
      table.status,
      table.createdAt,
    ),
    tokenIdx: index("companion_logs_token_idx").on(table.tokenId),
    evidenceAssetIdx: index("companion_logs_asset_idx").on(
      table.evidenceAssetId,
    ),
    tokenFk: foreignKey({
      columns: [table.tokenId],
      foreignColumns: [companionDeviceTokens.id],
      name: "companion_logs_token_fk",
    }).onDelete("set null"),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "companion_logs_user_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "companion_logs_org_fk",
    }).onDelete("cascade"),
    evidenceAssetFk: foreignKey({
      columns: [table.evidenceAssetId],
      foreignColumns: [assets.id],
      name: "companion_logs_asset_fk",
    }).onDelete("set null"),
  }),
);

export type CompanionSyncLogRow = typeof companionSyncLogs.$inferSelect;
export type InsertCompanionSyncLogRow = typeof companionSyncLogs.$inferInsert;

// ─── 3. companion_selector_packs ────────────────────────────────────────────

export const companionSelectorPacks = mysqlTable(
  "companion_selector_packs",
  {
    id: int("id").autoincrement().primaryKey(),
    version: varchar("version", { length: 32 }).notNull(),
    manifestJson: json("manifestJson")
      .$type<CompanionSelectorPackManifest>()
      .notNull(),
    signatureHex: varchar("signatureHex", { length: 128 }).notNull(),
    isActive: boolean("isActive").default(true).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    versionUnique: uniqueIndex("companion_packs_version_uq").on(table.version),
    activeCreatedIdx: index("companion_packs_active_idx").on(
      table.isActive,
      table.createdAt,
    ),
  }),
);

export type CompanionSelectorPackRow =
  typeof companionSelectorPacks.$inferSelect;
export type InsertCompanionSelectorPackRow =
  typeof companionSelectorPacks.$inferInsert;

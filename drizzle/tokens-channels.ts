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
import { organizations } from "./domain-core";
import { users } from "./schema";

export const EXTERNAL_ACTION_TOKEN_PURPOSES = [
  "parent_absence_excuse",
  "parent_disclosure",
  "student_exam_access",
  "health_campaign_qr",
  "staff_vote",
  "committee_sign",
  "verify_document",
] as const;

// ─── 1. External Action Tokens (Hashed QR / Zero-Account Scoped Links) ────────
// Raw token values are NEVER persisted; only SHA-256 hex digests (`tokenHash`) are stored
// with strict expiry, max-use caps, atomic consumption, and revocation timestamps.
export const externalActionTokens = mysqlTable(
  "external_action_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
    purpose: mysqlEnum("purpose", EXTERNAL_ACTION_TOKEN_PURPOSES).notNull(),
    targetType: varchar("targetType", { length: 64 }).notNull(),
    targetId: varchar("targetId", { length: 128 }).notNull(),
    recipientLabel: varchar("recipientLabel", { length: 191 }),
    expiresAt: timestamp("expiresAt").notNull(),
    consumedAt: timestamp("consumedAt"),
    revokedAt: timestamp("revokedAt"),
    maxUses: int("maxUses").default(1).notNull(),
    useCount: int("useCount").default(0).notNull(),
    payloadJson: json("payloadJson").$type<Record<string, unknown>>(),
    createdByUserId: int("createdByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    tokenHashUnique: uniqueIndex("ext_action_tok_hash_uq").on(table.tokenHash),
    orgPurposeExpiryIdx: index("ext_action_tok_org_purp_exp_idx").on(
      table.organizationId,
      table.purpose,
      table.expiresAt,
    ),
    targetRevokedIdx: index("ext_action_tok_target_rev_idx").on(
      table.targetType,
      table.targetId,
      table.revokedAt,
    ),
    creatorCreatedIdx: index("ext_action_tok_creator_cr_idx").on(
      table.createdByUserId,
      table.createdAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "ext_action_tok_org_fk",
    }).onDelete("cascade"),
    createdByFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "ext_action_tok_creator_fk",
    }).onDelete("set null"),
  }),
);

export type ExternalActionToken = typeof externalActionTokens.$inferSelect;
export type InsertExternalActionToken = typeof externalActionTokens.$inferInsert;

// ─── 2. WhatsApp Dispatch Templates (Saudi School Messaging & Cards) ──────────
export const whatsappDispatchTemplates = mysqlTable(
  "whatsapp_dispatch_templates",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId"),
    templateCode: varchar("templateCode", { length: 64 }).notNull(),
    category: varchar("category", { length: 64 }).notNull(),
    titleAr: varchar("titleAr", { length: 191 }).notNull(),
    bodyTemplateAr: text("bodyTemplateAr").notNull(),
    placeholdersJson: json("placeholdersJson").$type<string[]>().notNull(),
    isSystemDefault: boolean("isSystemDefault").default(false).notNull(),
    isActive: boolean("isActive").default(true).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgCodeUnique: uniqueIndex("wa_tpl_org_code_uq").on(
      table.organizationId,
      table.templateCode,
    ),
    categoryActiveIdx: index("wa_tpl_cat_active_def_idx").on(
      table.category,
      table.isActive,
      table.isSystemDefault,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "wa_tpl_org_fk",
    }).onDelete("cascade"),
  }),
);

export type WhatsappDispatchTemplate = typeof whatsappDispatchTemplates.$inferSelect;
export type InsertWhatsappDispatchTemplate = typeof whatsappDispatchTemplates.$inferInsert;

// ─── 3. Shared Device Sessions (School PC 15m Idle / 2h Hard Cap Security) ────
export const sharedDeviceSessions = mysqlTable(
  "shared_device_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    sessionTokenHash: varchar("sessionTokenHash", { length: 64 }).notNull(),
    deviceLabel: varchar("deviceLabel", { length: 191 }),
    isSharedDevice: boolean("isSharedDevice").default(true).notNull(),
    idleTimeoutMinutes: int("idleTimeoutMinutes").default(15).notNull(),
    hardCapMinutes: int("hardCapMinutes").default(120).notNull(),
    lastActivityAt: timestamp("lastActivityAt").defaultNow().notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    revokedAt: timestamp("revokedAt"),
    revokedReason: varchar("revokedReason", { length: 191 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    sessionTokenHashUnique: uniqueIndex("shared_dev_sess_tok_hash_uq").on(
      table.sessionTokenHash,
    ),
    userRevokedExpiryIdx: index("shared_dev_sess_usr_rev_exp_idx").on(
      table.userId,
      table.revokedAt,
      table.expiresAt,
    ),
    sharedActivityIdx: index("shared_dev_sess_sh_act_idx").on(
      table.isSharedDevice,
      table.lastActivityAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "shared_dev_sess_usr_fk",
    }).onDelete("cascade"),
  }),
);

export type SharedDeviceSession = typeof sharedDeviceSessions.$inferSelect;
export type InsertSharedDeviceSession = typeof sharedDeviceSessions.$inferInsert;

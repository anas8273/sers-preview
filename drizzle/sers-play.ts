/**
 * SERS v8.2-S14 — SERS-PLAY, QR Whiteboard (`C-04`), Family/Student Portals,
 * and BYOG Encrypted Gemini Key Vault MySQL 8.4 Drizzle Schema (`0046`).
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
  BYOG_SCOPE_TYPES,
  FAMILY_STUDENT_PORTAL_KINDS,
  SERS_PLAY_GAME_KINDS_6,
  type ByogScopeType,
  type SersPlayDeckPayload,
  type WhiteboardCard,
} from "../shared/sers-play-contracts";
import { organizations, workItems } from "./domain-core";
import { evidenceCaptureInbox } from "./evidence-interlink";
import { users } from "./schema";
import { schoolStudentAliases } from "./school-health";

export { BYOG_SCOPE_TYPES, type ByogScopeType };

// ─── 1. sers_play_decks (6 Games + SERS-Cards + Flipbook + Nafis KS-15) ─────

export const sersPlayDecks = mysqlTable(
  "sers_play_decks",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    titleAr: varchar("titleAr", { length: 180 }).notNull(),
    subjectAr: varchar("subjectAr", { length: 120 }).notNull(),
    gradeAr: varchar("gradeAr", { length: 120 }).notNull(),
    gameKind: mysqlEnum("gameKind", SERS_PLAY_GAME_KINDS_6).notNull(),
    descriptionAr: text("descriptionAr"),
    payloadJson: json("payloadJson").$type<SersPlayDeckPayload>().notNull(),
    linkedWorkItemId: int("linkedWorkItemId"),
    linkedInboxId: int("linkedInboxId"),
    d007LinkedAt: timestamp("d007LinkedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgKindUpdatedIdx: index("sers_play_decks_org_kind_idx").on(
      table.organizationId,
      table.gameKind,
      table.updatedAt,
    ),
    orgCreatorIdx: index("sers_play_decks_org_creator_idx").on(
      table.organizationId,
      table.createdByUserId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sers_play_decks_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "sers_play_decks_creator_fk",
    }).onDelete("cascade"),
    workItemFk: foreignKey({
      columns: [table.linkedWorkItemId],
      foreignColumns: [workItems.id],
      name: "sers_play_decks_work_fk",
    }).onDelete("set null"),
    inboxFk: foreignKey({
      columns: [table.linkedInboxId],
      foreignColumns: [evidenceCaptureInbox.id],
      name: "sers_play_decks_inbox_fk",
    }).onDelete("set null"),
  }),
);

export type SersPlayDeck = typeof sersPlayDecks.$inferSelect;
export type InsertSersPlayDeck = typeof sersPlayDecks.$inferInsert;

// ─── 2. sers_play_whiteboards (C-04 QR Classroom Whiteboard Zero-Login) ─────

export const sersPlayWhiteboards = mysqlTable(
  "sers_play_whiteboards",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    joinToken: varchar("joinToken", { length: 64 }).notNull(),
    titleAr: varchar("titleAr", { length: 160 }).notNull(),
    promptAr: text("promptAr").notNull(),
    subjectAr: varchar("subjectAr", { length: 100 }),
    gradeAr: varchar("gradeAr", { length: 100 }),
    isLocked: boolean("isLocked").default(false).notNull(),
    maxCards: int("maxCards").default(60).notNull(),
    cardsJson: json("cardsJson").$type<WhiteboardCard[]>().notNull(),
    lockedAt: timestamp("lockedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    joinTokenUq: uniqueIndex("sers_play_wb_join_token_uq").on(table.joinToken),
    orgCreatedIdx: index("sers_play_wb_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sers_play_wb_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "sers_play_wb_creator_fk",
    }).onDelete("cascade"),
  }),
);

export type SersPlayWhiteboard = typeof sersPlayWhiteboards.$inferSelect;
export type InsertSersPlayWhiteboard = typeof sersPlayWhiteboards.$inferInsert;

// ─── 3. family_student_portal_tokens (`/p/family/:token`, `/p/student/:token`) ─

export const familyStudentPortalTokens = mysqlTable(
  "family_student_portal_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    portalKind: mysqlEnum("portalKind", FAMILY_STUDENT_PORTAL_KINDS).notNull(),
    token: varchar("token", { length: 64 }).notNull(),
    labelAr: varchar("labelAr", { length: 120 }),
    isRevoked: boolean("isRevoked").default(false).notNull(),
    revokedAt: timestamp("revokedAt"),
    expiresAt: timestamp("expiresAt").notNull(),
    accessCount: int("accessCount").default(0).notNull(),
    lastAccessedAt: timestamp("lastAccessedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    tokenUq: uniqueIndex("fam_stu_portal_token_uq").on(table.token),
    orgKindRevokedIdx: index("fam_stu_portal_org_kind_idx").on(
      table.organizationId,
      table.portalKind,
      table.isRevoked,
    ),
    orgStudentIdx: index("fam_stu_portal_org_stu_idx").on(
      table.organizationId,
      table.studentAliasId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "fam_stu_portal_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "fam_stu_portal_creator_fk",
    }).onDelete("cascade"),
    studentFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "fam_stu_portal_stu_fk",
    }).onDelete("cascade"),
  }),
);

export type FamilyStudentPortalToken = typeof familyStudentPortalTokens.$inferSelect;
export type InsertFamilyStudentPortalToken = typeof familyStudentPortalTokens.$inferInsert;

// ─── 4. user_byog_keys (AES-256-GCM Encrypted Gemini BYOG Key Vault) ────────

export const userByogKeys = mysqlTable(
  "user_byog_keys",
  {
    id: int("id").autoincrement().primaryKey(),
    scopeType: mysqlEnum("scopeType", BYOG_SCOPE_TYPES).default("user").notNull(),
    scopeKey: varchar("scopeKey", { length: 64 }).notNull(),
    userId: int("userId"),
    organizationId: int("organizationId"),
    provider: varchar("provider", { length: 32 }).default("gemini").notNull(),
    encryptedKeyBlob: text("encryptedKeyBlob").notNull(),
    iv: varchar("iv", { length: 64 }).notNull(),
    authTag: varchar("authTag", { length: 64 }).notNull(),
    keyVersion: int("keyVersion").default(1).notNull(),
    keyLast4Mask: varchar("keyLast4Mask", { length: 32 }).notNull(),
    label: varchar("label", { length: 120 }),
    isActive: boolean("isActive").default(true).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    revokedAt: timestamp("revokedAt"),
    lastUsedAt: timestamp("lastUsedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    scopeKeyUq: uniqueIndex("byog_scope_key_uq").on(table.scopeKey),
    userActiveIdx: index("byog_user_active_idx").on(table.userId, table.isActive),
    orgActiveIdx: index("byog_org_active_idx").on(table.organizationId, table.isActive),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "byog_user_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "byog_org_fk",
    }).onDelete("cascade"),
    createdByFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "byog_created_by_fk",
    }).onDelete("cascade"),
  }),
);

export type UserByogKey = typeof userByogKeys.$inferSelect;
export type InsertUserByogKey = typeof userByogKeys.$inferInsert;

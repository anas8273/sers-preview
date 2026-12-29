/**
 * SERS v8.3-S18 — National Scale, WebAuthn Passkeys (`KS-15`) &
 * Saudi Compliance Pack (SDAIA PDPL / NCA ECC / SAIP) MySQL 8.4 Drizzle Schema (`0050`).
 *
 * Tables:
 * 1. `user_passkeys`: Per-user FIDO2/WebAuthn public-key credentials (SPKI PEM + signCount cloning protection).
 * 2. `webauthn_challenges`: Single-use 5-minute WebAuthn registration/authentication challenges (consumed atomically).
 * 3. `compliance_attestations`: Persistent audit status & evidence references for the 18 SDAIA/NCA/SAIP controls.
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
  COMPLIANCE_PILLARS,
  COMPLIANCE_STATUSES,
  WEBAUTHN_CHALLENGE_PURPOSES,
  type PasskeyTransport,
} from "../shared/v8-s18-national-scale-contracts";
import { users } from "./schema";

// ─── 1. user_passkeys ───────────────────────────────────────────────────────

export const userPasskeys = mysqlTable(
  "user_passkeys",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    credentialId: varchar("credentialId", { length: 255 }).notNull(),
    publicKeySpkiPem: text("publicKeySpkiPem").notNull(),
    coseAlgorithm: int("coseAlgorithm").default(-7).notNull(),
    signCount: int("signCount").default(0).notNull(),
    transportsJson: json("transportsJson").$type<PasskeyTransport[]>().notNull(),
    deviceLabelAr: varchar("deviceLabelAr", { length: 120 }).notNull(),
    aaguid: varchar("aaguid", { length: 64 }),
    backedUp: boolean("backedUp").default(false).notNull(),
    lastUsedAt: timestamp("lastUsedAt"),
    revokedAt: timestamp("revokedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    credentialIdUnique: uniqueIndex("user_passkeys_cred_uq").on(
      table.credentialId,
    ),
    userRevokedCreatedIdx: index("user_passkeys_user_revoked_idx").on(
      table.userId,
      table.revokedAt,
      table.createdAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "user_passkeys_user_fk",
    }).onDelete("cascade"),
  }),
);

export type UserPasskeyRow = typeof userPasskeys.$inferSelect;
export type InsertUserPasskeyRow = typeof userPasskeys.$inferInsert;

// ─── 2. webauthn_challenges ─────────────────────────────────────────────────

export const webauthnChallenges = mysqlTable(
  "webauthn_challenges",
  {
    id: int("id").autoincrement().primaryKey(),
    challenge: varchar("challenge", { length: 128 }).notNull(),
    userId: int("userId"),
    emailNormalized: varchar("emailNormalized", { length: 320 }),
    purpose: mysqlEnum("purpose", WEBAUTHN_CHALLENGE_PURPOSES).notNull(),
    rpId: varchar("rpId", { length: 255 }).notNull(),
    origin: varchar("origin", { length: 255 }).notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    consumedAt: timestamp("consumedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    challengeUnique: uniqueIndex("webauthn_challenges_ch_uq").on(
      table.challenge,
    ),
    userPurposeExpiresIdx: index("webauthn_challenges_user_purpose_idx").on(
      table.userId,
      table.purpose,
      table.expiresAt,
    ),
    expiresConsumedIdx: index("webauthn_challenges_exp_cons_idx").on(
      table.expiresAt,
      table.consumedAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "webauthn_challenges_user_fk",
    }).onDelete("cascade"),
  }),
);

export type WebauthnChallengeRow = typeof webauthnChallenges.$inferSelect;
export type InsertWebauthnChallengeRow = typeof webauthnChallenges.$inferInsert;

// ─── 3. compliance_attestations ─────────────────────────────────────────────

export const complianceAttestations = mysqlTable(
  "compliance_attestations",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").default(0).notNull(),
    controlId: varchar("controlId", { length: 64 }).notNull(),
    pillar: mysqlEnum("pillar", COMPLIANCE_PILLARS).notNull(),
    status: mysqlEnum("status", COMPLIANCE_STATUSES).notNull(),
    evidenceRef: varchar("evidenceRef", { length: 255 }).notNull(),
    notesAr: text("notesAr"),
    updatedByUserId: int("updatedByUserId"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgControlUnique: uniqueIndex("compliance_att_org_ctrl_uq").on(
      table.organizationId,
      table.controlId,
    ),
    orgPillarStatusIdx: index("compliance_att_org_pillar_idx").on(
      table.organizationId,
      table.pillar,
      table.status,
    ),
    updatedByUserFk: foreignKey({
      columns: [table.updatedByUserId],
      foreignColumns: [users.id],
      name: "compliance_att_user_fk",
    }).onDelete("set null"),
  }),
);

export type ComplianceAttestationRow =
  typeof complianceAttestations.$inferSelect;
export type InsertComplianceAttestationRow =
  typeof complianceAttestations.$inferInsert;

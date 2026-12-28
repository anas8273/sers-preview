/**
 * SERS v8.3-S15 — 3D Interactive Classroom Lab MySQL 8.4 Drizzle Schema (`0047`).
 *
 * Tables:
 * 1. `sers_3d_scenes`: Teacher-authored / customized 3D classroom scenes with strict budget metadata.
 * 2. `sers_3d_sessions`: Live classroom 3D session telemetry, recovery metrics, exit-ticket mastery & D007 evidence pointers.
 * 3. `sers_3d_asset_audits`: Persisted GLB/glTF 4MB / 50k-triangle / 1024px budget gate audit logs.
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
  varchar,
} from "drizzle-orm/mysql-core";
import type { Sers3dHotspot } from "../shared/v8-s15-3d-lab-contracts";
import { assets, organizations, workItems } from "./domain-core";
import { users } from "./schema";

export const SERS_3D_SUBJECT_VALUES = [
  "biology",
  "chemistry",
  "physics",
  "astronomy",
  "earth_science",
  "geometry",
] as const;

export const SERS_3D_ASSET_FORMAT_VALUES = [
  "procedural",
  "glb_optimized",
  "gltf_optimized",
] as const;

export const SERS_3D_COMPRESSION_CODEC_VALUES = [
  "meshopt",
  "draco",
  "procedural",
  "uncompressed",
] as const;

export const SERS_3D_QUALITY_TIER_VALUES = [
  "tier3_full_3d",
  "tier2_lite_3d",
  "tier1_interactive_svg",
  "tier0_static_print",
] as const;

export const SERS_3D_SCENE_STATUS_VALUES = [
  "draft",
  "teacher_approved",
  "classroom_ready",
] as const;

export const SERS_3D_SESSION_STATUS_VALUES = [
  "active",
  "completed",
  "documented",
] as const;

export interface Sers3dAssetAuditDiagnostics {
  errorsAr: string[];
  warningsAr: string[];
  optimizeCommand: string;
  budgetRatioPct: number;
  headerMagicHex?: string | null;
}

// ─── 1. sers_3d_scenes ───────────────────────────────────────────────────────

export const sers3dScenes = mysqlTable(
  "sers_3d_scenes",
  {
    id: int("id").autoincrement().primaryKey(),
    ownerUserId: int("ownerUserId").notNull(),
    organizationId: int("organizationId"),
    modelCatalogId: varchar("modelCatalogId", { length: 80 }).notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    subject: mysqlEnum("subject", SERS_3D_SUBJECT_VALUES).notNull(),
    gradeBandAr: varchar("gradeBandAr", { length: 120 }).notNull(),
    customHotspotsJson: json("customHotspotsJson").$type<Sers3dHotspot[]>().notNull(),
    assetFormat: mysqlEnum("assetFormat", SERS_3D_ASSET_FORMAT_VALUES)
      .default("procedural")
      .notNull(),
    assetBytes: int("assetBytes").default(0).notNull(),
    triangleCount: int("triangleCount").default(0).notNull(),
    maxTexturePx: int("maxTexturePx").default(1024).notNull(),
    compressionCodec: mysqlEnum("compressionCodec", SERS_3D_COMPRESSION_CODEC_VALUES)
      .default("procedural")
      .notNull(),
    defaultQualityTier: mysqlEnum("defaultQualityTier", SERS_3D_QUALITY_TIER_VALUES)
      .default("tier2_lite_3d")
      .notNull(),
    projectorModeDefault: boolean("projectorModeDefault").default(false).notNull(),
    offlinePackReady: boolean("offlinePackReady").default(true).notNull(),
    status: mysqlEnum("status", SERS_3D_SCENE_STATUS_VALUES).default("draft").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    ownerOrgUpdatedIdx: index("sers_3d_scenes_owner_org_upd_idx").on(
      table.ownerUserId,
      table.organizationId,
      table.updatedAt,
    ),
    orgSubjectStatusIdx: index("sers_3d_scenes_org_subj_stat_idx").on(
      table.organizationId,
      table.subject,
      table.status,
    ),
    ownerFk: foreignKey({
      columns: [table.ownerUserId],
      foreignColumns: [users.id],
      name: "sers_3d_scenes_owner_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sers_3d_scenes_org_fk",
    }).onDelete("cascade"),
  }),
);

export type Sers3dScene = typeof sers3dScenes.$inferSelect;
export type InsertSers3dScene = typeof sers3dScenes.$inferInsert;

// ─── 2. sers_3d_sessions ─────────────────────────────────────────────────────

export const sers3dSessions = mysqlTable(
  "sers_3d_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    sceneId: int("sceneId").notNull(),
    ownerUserId: int("ownerUserId").notNull(),
    organizationId: int("organizationId"),
    qualityTierUsed: mysqlEnum("qualityTierUsed", SERS_3D_QUALITY_TIER_VALUES)
      .default("tier2_lite_3d")
      .notNull(),
    contextLossCount: int("contextLossCount").default(0).notNull(),
    lastRecoveryMs: int("lastRecoveryMs"),
    projectorModeUsed: boolean("projectorModeUsed").default(false).notNull(),
    hotspotsInspectedCount: int("hotspotsInspectedCount").default(0).notNull(),
    explodedViewUsed: boolean("explodedViewUsed").default(false).notNull(),
    exitTicketResponsesCount: int("exitTicketResponsesCount").default(0).notNull(),
    exitTicketAvgScorePct: int("exitTicketAvgScorePct").default(0).notNull(),
    durationSeconds: int("durationSeconds").default(0).notNull(),
    startedAt: timestamp("startedAt").defaultNow().notNull(),
    endedAt: timestamp("endedAt"),
    evidenceAssetId: int("evidenceAssetId"),
    evidenceWorkId: int("evidenceWorkId"),
    status: mysqlEnum("status", SERS_3D_SESSION_STATUS_VALUES)
      .default("active")
      .notNull(),
  },
  (table) => ({
    sceneStartedIdx: index("sers_3d_sessions_scene_started_idx").on(
      table.sceneId,
      table.startedAt,
    ),
    ownerOrgStatusIdx: index("sers_3d_sessions_owner_org_stat_idx").on(
      table.ownerUserId,
      table.organizationId,
      table.status,
    ),
    sceneFk: foreignKey({
      columns: [table.sceneId],
      foreignColumns: [sers3dScenes.id],
      name: "sers_3d_sessions_scene_fk",
    }).onDelete("cascade"),
    ownerFk: foreignKey({
      columns: [table.ownerUserId],
      foreignColumns: [users.id],
      name: "sers_3d_sessions_owner_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sers_3d_sessions_org_fk",
    }).onDelete("cascade"),
    evidenceAssetFk: foreignKey({
      columns: [table.evidenceAssetId],
      foreignColumns: [assets.id],
      name: "sers_3d_sessions_asset_fk",
    }).onDelete("set null"),
    evidenceWorkFk: foreignKey({
      columns: [table.evidenceWorkId],
      foreignColumns: [workItems.id],
      name: "sers_3d_sessions_work_fk",
    }).onDelete("set null"),
  }),
);

export type Sers3dSession = typeof sers3dSessions.$inferSelect;
export type InsertSers3dSession = typeof sers3dSessions.$inferInsert;

// ─── 3. sers_3d_asset_audits ─────────────────────────────────────────────────

export const sers3dAssetAudits = mysqlTable(
  "sers_3d_asset_audits",
  {
    id: int("id").autoincrement().primaryKey(),
    sceneId: int("sceneId"),
    ownerUserId: int("ownerUserId").notNull(),
    organizationId: int("organizationId"),
    fileName: varchar("fileName", { length: 255 }).notNull(),
    rawBytes: int("rawBytes").notNull(),
    optimizedBytes: int("optimizedBytes"),
    triangleCount: int("triangleCount").notNull(),
    maxTexturePx: int("maxTexturePx").notNull(),
    compressionCodec: mysqlEnum(
      "compressionCodec",
      SERS_3D_COMPRESSION_CODEC_VALUES,
    ).notNull(),
    gatePassed: boolean("gatePassed").default(false).notNull(),
    gateDiagnosticsJson: json("gateDiagnosticsJson")
      .$type<Sers3dAssetAuditDiagnostics>()
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    ownerOrgCreatedIdx: index("sers_3d_audits_owner_org_cr_idx").on(
      table.ownerUserId,
      table.organizationId,
      table.createdAt,
    ),
    sceneCreatedIdx: index("sers_3d_audits_scene_cr_idx").on(
      table.sceneId,
      table.createdAt,
    ),
    sceneFk: foreignKey({
      columns: [table.sceneId],
      foreignColumns: [sers3dScenes.id],
      name: "sers_3d_audits_scene_fk",
    }).onDelete("set null"),
    ownerFk: foreignKey({
      columns: [table.ownerUserId],
      foreignColumns: [users.id],
      name: "sers_3d_audits_owner_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sers_3d_audits_org_fk",
    }).onDelete("cascade"),
  }),
);

export type Sers3dAssetAudit = typeof sers3dAssetAudits.$inferSelect;
export type InsertSers3dAssetAudit = typeof sers3dAssetAudits.$inferInsert;

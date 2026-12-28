import {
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
import { assets, organizations, workItems } from "./domain-core";
import { users } from "./schema";

export const EVIDENCE_SOURCE_CHANNELS = [
  "web_upload",
  "voice_note",
  "module_auto",
  "health_event",
  "pe_event",
  "timing_event",
  "companion_capture",
] as const;

export const EVIDENCE_TRIAGE_STATUSES = [
  "pending",
  "accepted",
  "linked",
  "dismissed",
] as const;

export const EVIDENCE_INTERLINK_FRAMEWORKS = [
  "moe_teacher_1447",
  "etec_2026_v2",
  "compliance_8",
  "learner_rights_5",
] as const;

// ─── 1. Evidence Capture Inbox (D007 Educator-Confirmed Evidence Triage) ───────
// Operational module completions create pending receipts here rather than silently
// fabricating official evidence (`D007`). Educators review & link them to work items.
export const evidenceCaptureInbox = mysqlTable(
  "evidence_capture_inbox",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    userId: int("userId").notNull(),
    sourceChannel: mysqlEnum("sourceChannel", EVIDENCE_SOURCE_CHANNELS).notNull(),
    sourceModuleCode: varchar("sourceModuleCode", { length: 64 }).notNull(),
    sourceRecordId: varchar("sourceRecordId", { length: 128 }).notNull(),
    titleAr: varchar("titleAr", { length: 255 }).notNull(),
    summaryAr: text("summaryAr"),
    assetId: int("assetId"),
    triageStatus: mysqlEnum("triageStatus", EVIDENCE_TRIAGE_STATUSES)
      .default("pending")
      .notNull(),
    suggestedStandardCodesJson: json("suggestedStandardCodesJson").$type<string[]>(),
    linkedWorkItemId: int("linkedWorkItemId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgUserStatusCreatedIdx: index("evid_inbox_org_usr_stat_cr_idx").on(
      table.organizationId,
      table.userId,
      table.triageStatus,
      table.createdAt,
    ),
    orgSourceIdx: index("evid_inbox_org_src_mod_rec_idx").on(
      table.organizationId,
      table.sourceModuleCode,
      table.sourceRecordId,
    ),
    linkedWorkIdx: index("evid_inbox_linked_work_idx").on(
      table.linkedWorkItemId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "evid_inbox_org_fk",
    }).onDelete("cascade"),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "evid_inbox_usr_fk",
    }).onDelete("cascade"),
    assetFk: foreignKey({
      columns: [table.assetId],
      foreignColumns: [assets.id],
      name: "evid_inbox_asset_fk",
    }).onDelete("set null"),
    linkedWorkFk: foreignKey({
      columns: [table.linkedWorkItemId],
      foreignColumns: [workItems.id],
      name: "evid_inbox_work_fk",
    }).onDelete("set null"),
  }),
);

export type EvidenceCaptureInboxRow = typeof evidenceCaptureInbox.$inferSelect;
export type InsertEvidenceCaptureInboxRow = typeof evidenceCaptureInbox.$inferInsert;

// ─── 2. Evidence Multi-Standard Links ("One Evidence Counts Twice" Bridge) ────
// Allows one verified work item to satisfy standards across MoE Performance (1447),
// ETEC 2026 Ed.2 (49/50/52), Compliance-8, and Learner Rights (1-5), while the composite
// unique index strictly prevents duplicate double-counting on the exact same indicator.
export const evidenceMultiStandardLinks = mysqlTable(
  "evidence_multi_standard_links",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    workItemId: int("workItemId").notNull(),
    sourceModuleCode: varchar("sourceModuleCode", { length: 64 }).notNull(),
    sourceRecordId: varchar("sourceRecordId", { length: 128 }).notNull(),
    framework: mysqlEnum("framework", EVIDENCE_INTERLINK_FRAMEWORKS).notNull(),
    standardCode: varchar("standardCode", { length: 64 }).notNull(),
    indicatorCode: varchar("indicatorCode", { length: 64 }).notNull(),
    weightContribution: int("weightContribution").default(0).notNull(),
    verifiedByUserId: int("verifiedByUserId"),
    verifiedAt: timestamp("verifiedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    noDuplicateIndicatorUnique: uniqueIndex("evid_multi_std_no_dup_ind_uq").on(
      table.organizationId,
      table.workItemId,
      table.framework,
      table.standardCode,
      table.indicatorCode,
    ),
    orgFrameworkIndicatorIdx: index("evid_multi_std_org_fw_ind_idx").on(
      table.organizationId,
      table.framework,
      table.standardCode,
      table.indicatorCode,
    ),
    orgSourceIdx: index("evid_multi_std_org_src_idx").on(
      table.organizationId,
      table.sourceModuleCode,
      table.sourceRecordId,
    ),
    verifiedByIdx: index("evid_multi_std_verified_idx").on(
      table.verifiedByUserId,
      table.verifiedAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "evid_multi_std_org_fk",
    }).onDelete("cascade"),
    workItemFk: foreignKey({
      columns: [table.workItemId],
      foreignColumns: [workItems.id],
      name: "evid_multi_std_work_fk",
    }).onDelete("cascade"),
    verifiedByFk: foreignKey({
      columns: [table.verifiedByUserId],
      foreignColumns: [users.id],
      name: "evid_multi_std_ver_usr_fk",
    }).onDelete("set null"),
  }),
);

export type EvidenceMultiStandardLink = typeof evidenceMultiStandardLinks.$inferSelect;
export type InsertEvidenceMultiStandardLink = typeof evidenceMultiStandardLinks.$inferInsert;

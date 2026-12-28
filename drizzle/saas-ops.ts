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

export const GOVERNANCE_CALENDAR_REGIONS = [
  "western_makkah_madinah_jeddah_taif",
  "general_kingdom",
] as const;

export const GOVERNANCE_SCHOOL_GENDER_MODES = [
  "boys",
  "girls",
  "early_childhood",
] as const;

export const NUMERAL_MODES = ["arabic_indic", "western"] as const;

export const ETEC_TRACKS = [
  "public_49",
  "early_childhood_50",
  "private_international_52",
] as const;

export const SUPPORT_TICKET_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;

export const SUPPORT_TICKET_STATUSES = [
  "open",
  "in_progress",
  "waiting_user",
  "resolved",
  "closed",
] as const;

export const SAAS_ANNOUNCEMENT_SEVERITIES = [
  "info",
  "warning",
  "maintenance",
  "release",
] as const;

export type SchoolStageValue = "kg" | "primary" | "intermediate" | "secondary";

// ─── 1. Organization Governance Settings (School Identity, Calendar & ETEC) ──
export const organizationGovernanceSettings = mysqlTable(
  "organization_governance_settings",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    hijriDayOffset: int("hijriDayOffset").default(0).notNull(),
    schoolGenderMode: mysqlEnum("schoolGenderMode", GOVERNANCE_SCHOOL_GENDER_MODES)
      .default("boys")
      .notNull(),
    calendarRegion: mysqlEnum("calendarRegion", GOVERNANCE_CALENDAR_REGIONS)
      .default("general_kingdom")
      .notNull(),
    complexMode: boolean("complexMode").default(false).notNull(),
    complexStagesJson: json("complexStagesJson").$type<SchoolStageValue[]>(),
    numeralMode: mysqlEnum("numeralMode", NUMERAL_MODES)
      .default("arabic_indic")
      .notNull(),
    etecTrack: mysqlEnum("etecTrack", ETEC_TRACKS)
      .default("public_49")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgUnique: uniqueIndex("org_gov_settings_org_uq").on(table.organizationId),
    regionTrackIdx: index("org_gov_settings_reg_trk_idx").on(
      table.calendarRegion,
      table.etecTrack,
    ),
    genderComplexIdx: index("org_gov_settings_gen_cplx_idx").on(
      table.schoolGenderMode,
      table.complexMode,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "org_gov_settings_org_fk",
    }).onDelete("cascade"),
  }),
);

export type OrganizationGovernanceSettings =
  typeof organizationGovernanceSettings.$inferSelect;
export type InsertOrganizationGovernanceSettings =
  typeof organizationGovernanceSettings.$inferInsert;

// ─── 2. Feature Flags (S-02 Gradual Rollout, Tenant Targeting & Kill-Switch) ─
export const featureFlags = mysqlTable(
  "feature_flags",
  {
    id: int("id").autoincrement().primaryKey(),
    flagKey: varchar("flagKey", { length: 128 }).notNull(),
    descriptionAr: text("descriptionAr").notNull(),
    enabledGlobally: boolean("enabledGlobally").default(false).notNull(),
    rolloutPercent: int("rolloutPercent").default(0).notNull(),
    targetOrgIdsJson: json("targetOrgIdsJson").$type<number[]>(),
    targetPlansJson: json("targetPlansJson").$type<string[]>(),
    updatedByUserId: int("updatedByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    flagKeyUnique: uniqueIndex("feature_flags_key_uq").on(table.flagKey),
    enabledRolloutIdx: index("feature_flags_en_roll_idx").on(
      table.enabledGlobally,
      table.rolloutPercent,
    ),
    updatedByFk: foreignKey({
      columns: [table.updatedByUserId],
      foreignColumns: [users.id],
      name: "feature_flags_upd_usr_fk",
    }).onDelete("set null"),
  }),
);

export type FeatureFlag = typeof featureFlags.$inferSelect;
export type InsertFeatureFlag = typeof featureFlags.$inferInsert;

// ─── 3. Support Tickets (S-07 Redacted Diagnostics & Tenant Support Desk) ────
export const supportTickets = mysqlTable(
  "support_tickets",
  {
    id: int("id").autoincrement().primaryKey(),
    ticketNumber: varchar("ticketNumber", { length: 64 }).notNull(),
    organizationId: int("organizationId"),
    userId: int("userId").notNull(),
    category: varchar("category", { length: 64 }).notNull(),
    priority: mysqlEnum("priority", SUPPORT_TICKET_PRIORITIES)
      .default("normal")
      .notNull(),
    status: mysqlEnum("status", SUPPORT_TICKET_STATUSES)
      .default("open")
      .notNull(),
    subjectAr: varchar("subjectAr", { length: 255 }).notNull(),
    descriptionAr: text("descriptionAr").notNull(),
    resolutionAr: text("resolutionAr"),
    assignedAdminUserId: int("assignedAdminUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    ticketNumberUnique: uniqueIndex("support_tickets_num_uq").on(
      table.ticketNumber,
    ),
    orgStatusPriorityIdx: index("support_tickets_org_st_pr_idx").on(
      table.organizationId,
      table.status,
      table.priority,
    ),
    userStatusCreatedIdx: index("support_tickets_usr_st_cr_idx").on(
      table.userId,
      table.status,
      table.createdAt,
    ),
    assignedStatusIdx: index("support_tickets_asgn_st_idx").on(
      table.assignedAdminUserId,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "support_tickets_org_fk",
    }).onDelete("set null"),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "support_tickets_usr_fk",
    }).onDelete("cascade"),
    assignedAdminFk: foreignKey({
      columns: [table.assignedAdminUserId],
      foreignColumns: [users.id],
      name: "support_tickets_adm_usr_fk",
    }).onDelete("set null"),
  }),
);

export type SupportTicket = typeof supportTickets.$inferSelect;
export type InsertSupportTicket = typeof supportTickets.$inferInsert;

// ─── 4. SaaS Announcements (S-01/S-07 Maintenance, Release & Role Banners) ───
export const saasAnnouncements = mysqlTable(
  "saas_announcements",
  {
    id: int("id").autoincrement().primaryKey(),
    titleAr: varchar("titleAr", { length: 255 }).notNull(),
    bodyAr: text("bodyAr").notNull(),
    severity: mysqlEnum("severity", SAAS_ANNOUNCEMENT_SEVERITIES)
      .default("info")
      .notNull(),
    targetRolesJson: json("targetRolesJson").$type<string[]>(),
    startsAt: timestamp("startsAt").notNull(),
    endsAt: timestamp("endsAt"),
    isActive: boolean("isActive").default(true).notNull(),
    createdByUserId: int("createdByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    activeWindowIdx: index("saas_ann_active_win_idx").on(
      table.isActive,
      table.startsAt,
      table.endsAt,
    ),
    severityActiveIdx: index("saas_ann_sev_active_idx").on(
      table.severity,
      table.isActive,
    ),
    createdByFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "saas_ann_creator_usr_fk",
    }).onDelete("set null"),
  }),
);

export type SaasAnnouncement = typeof saasAnnouncements.$inferSelect;
export type InsertSaasAnnouncement = typeof saasAnnouncements.$inferInsert;

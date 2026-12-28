import {
  boolean,
  double,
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
  PE_EQUIPMENT_CATEGORIES,
  PE_EQUIPMENT_STATUSES,
  PE_FIELD_INJURY_SEVERITIES,
  PE_FIELD_INJURY_TYPES,
  PE_FITNESS_EXCLUSION_REASONS,
  PE_FITNESS_METRIC_KEYS,
  PE_FITNESS_PRIVACY_CLASSES,
  PE_MATCH_STATUSES,
  PE_PARTICIPATION_MODES,
  PE_SAFE_ROLE_IDS,
  PE_SPORT_TYPES,
  PE_TEAM_STATUSES,
  PE_TOURNAMENT_FORMATS,
  PE_TOURNAMENT_STATUSES,
  PE_WEATHER_POSTPONE_REASONS,
  type PeEquipmentStatus,
  type PeTieBreakerRule,
} from "../shared/pe-sports-contracts";
import { organizations } from "./domain-core";
import { portfolios, users } from "./schema";
import { healthClinicVisits, schoolStudentAliases } from "./school-health";
import { schoolModuleRecords } from "./school-modules";

// ═════════════════════════════════════════════════════════════════════════════
// PART A: PE & SCHOOL SPORTS (`PE-SPORTS` + `PE-INV`) — 7 TABLES
// ═════════════════════════════════════════════════════════════════════════════

// ─── 1. pe_tournaments ───────────────────────────────────────────────────────

export const peTournaments = mysqlTable(
  "pe_tournaments",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    sportType: mysqlEnum("sportType", PE_SPORT_TYPES).default("football").notNull(),
    format: mysqlEnum("format", PE_TOURNAMENT_FORMATS)
      .default("round_robin")
      .notNull(),
    academicYearLabel: varchar("academicYearLabel", { length: 32 })
      .default("1448هـ")
      .notNull(),
    pointsWin: int("pointsWin").default(3).notNull(),
    pointsDraw: int("pointsDraw").default(1).notNull(),
    pointsLoss: int("pointsLoss").default(0).notNull(),
    forfeitScoreFor: int("forfeitScoreFor").default(3).notNull(),
    forfeitScoreAgainst: int("forfeitScoreAgainst").default(0).notNull(),
    status: mysqlEnum("status", PE_TOURNAMENT_STATUSES)
      .default("registration_open")
      .notNull(),
    tieBreakerRulesJson: json("tieBreakerRulesJson").$type<PeTieBreakerRule[]>(),
    notesAr: text("notesAr"),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgStatusIdx: index("pe_tourn_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "pe_tourn_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "pe_tourn_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type PeTournament = typeof peTournaments.$inferSelect;
export type InsertPeTournament = typeof peTournaments.$inferInsert;

// ─── 2. pe_tournament_teams ──────────────────────────────────────────────────

export const peTournamentTeams = mysqlTable(
  "pe_tournament_teams",
  {
    id: int("id").autoincrement().primaryKey(),
    tournamentId: int("tournamentId").notNull(),
    organizationId: int("organizationId").notNull(),
    teamNameAr: varchar("teamNameAr", { length: 160 }).notNull(),
    gradeSection: varchar("gradeSection", { length: 80 }).notNull(),
    groupLabel: varchar("groupLabel", { length: 32 }),
    captainAliasId: int("captainAliasId"),
    fairPlayDeductions: int("fairPlayDeductions").default(0).notNull(),
    status: mysqlEnum("status", PE_TEAM_STATUSES).default("active").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    tournNameUq: uniqueIndex("pe_team_tourn_name_uq").on(
      table.tournamentId,
      table.teamNameAr,
    ),
    orgTournIdx: index("pe_team_org_tourn_idx").on(
      table.organizationId,
      table.tournamentId,
    ),
    tournFk: foreignKey({
      columns: [table.tournamentId],
      foreignColumns: [peTournaments.id],
      name: "pe_team_tourn_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "pe_team_org_fk",
    }).onDelete("cascade"),
    captainFk: foreignKey({
      columns: [table.captainAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "pe_team_cap_fk",
    }).onDelete("set null"),
  }),
);

export type PeTournamentTeam = typeof peTournamentTeams.$inferSelect;
export type InsertPeTournamentTeam = typeof peTournamentTeams.$inferInsert;

// ─── 3. pe_tournament_roster ─────────────────────────────────────────────────

export const peTournamentRoster = mysqlTable(
  "pe_tournament_roster",
  {
    id: int("id").autoincrement().primaryKey(),
    tournamentId: int("tournamentId").notNull(),
    teamId: int("teamId").notNull(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    participationMode: mysqlEnum("participationMode", PE_PARTICIPATION_MODES)
      .default("athlete")
      .notNull(),
    safeRoleId: mysqlEnum("safeRoleId", PE_SAFE_ROLE_IDS),
    safeRoleAr: varchar("safeRoleAr", { length: 120 }),
    jerseyNumber: int("jerseyNumber"),
    addedByUserId: int("addedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    tournAliasUq: uniqueIndex("pe_ros_tourn_alias_uq").on(
      table.tournamentId,
      table.studentAliasId,
    ),
    orgTeamIdx: index("pe_ros_org_team_idx").on(
      table.organizationId,
      table.teamId,
    ),
    orgModeIdx: index("pe_ros_org_mode_idx").on(
      table.organizationId,
      table.participationMode,
    ),
    tournFk: foreignKey({
      columns: [table.tournamentId],
      foreignColumns: [peTournaments.id],
      name: "pe_ros_tourn_fk",
    }).onDelete("cascade"),
    teamFk: foreignKey({
      columns: [table.teamId],
      foreignColumns: [peTournamentTeams.id],
      name: "pe_ros_team_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "pe_ros_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "pe_ros_alias_fk",
    }).onDelete("cascade"),
    adderFk: foreignKey({
      columns: [table.addedByUserId],
      foreignColumns: [users.id],
      name: "pe_ros_adder_fk",
    }).onDelete("restrict"),
  }),
);

export type PeTournamentRosterRow = typeof peTournamentRoster.$inferSelect;
export type InsertPeTournamentRosterRow = typeof peTournamentRoster.$inferInsert;

// ─── 4. pe_matches (UNIQUE Court + Date + Period Slot) ───────────────────────

export const peMatches = mysqlTable(
  "pe_matches",
  {
    id: int("id").autoincrement().primaryKey(),
    tournamentId: int("tournamentId").notNull(),
    organizationId: int("organizationId").notNull(),
    roundNumber: int("roundNumber").default(1).notNull(),
    matchLabelAr: varchar("matchLabelAr", { length: 120 }),
    homeTeamId: int("homeTeamId").notNull(),
    awayTeamId: int("awayTeamId").notNull(),
    courtLabel: varchar("courtLabel", { length: 96 }).notNull(),
    /** ISO YYYY-MM-DD */
    scheduledDate: varchar("scheduledDate", { length: 16 }).notNull(),
    scheduledPeriodSlot: varchar("scheduledPeriodSlot", { length: 32 }).notNull(),
    refereeUserId: int("refereeUserId"),
    status: mysqlEnum("status", PE_MATCH_STATUSES)
      .default("scheduled")
      .notNull(),
    homeScore: int("homeScore"),
    awayScore: int("awayScore"),
    homeFairPlayPenalty: int("homeFairPlayPenalty").default(0).notNull(),
    awayFairPlayPenalty: int("awayFairPlayPenalty").default(0).notNull(),
    winnerTeamId: int("winnerTeamId"),
    forfeitTeamId: int("forfeitTeamId"),
    forfeitReasonAr: varchar("forfeitReasonAr", { length: 255 }),
    weatherPostponeReason: mysqlEnum(
      "weatherPostponeReason",
      PE_WEATHER_POSTPONE_REASONS,
    ),
    weatherPostponeNoteAr: varchar("weatherPostponeNoteAr", { length: 255 }),
    originalScheduledDate: varchar("originalScheduledDate", { length: 16 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgCourtSlotUq: uniqueIndex("pe_mat_org_court_slot_uq").on(
      table.organizationId,
      table.courtLabel,
      table.scheduledDate,
      table.scheduledPeriodSlot,
    ),
    orgRefSlotIdx: index("pe_mat_org_ref_slot_idx").on(
      table.organizationId,
      table.refereeUserId,
      table.scheduledDate,
      table.scheduledPeriodSlot,
    ),
    tournStatusIdx: index("pe_mat_tourn_status_idx").on(
      table.tournamentId,
      table.status,
    ),
    tournFk: foreignKey({
      columns: [table.tournamentId],
      foreignColumns: [peTournaments.id],
      name: "pe_mat_tourn_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "pe_mat_org_fk",
    }).onDelete("cascade"),
    homeFk: foreignKey({
      columns: [table.homeTeamId],
      foreignColumns: [peTournamentTeams.id],
      name: "pe_mat_home_fk",
    }).onDelete("cascade"),
    awayFk: foreignKey({
      columns: [table.awayTeamId],
      foreignColumns: [peTournamentTeams.id],
      name: "pe_mat_away_fk",
    }).onDelete("cascade"),
    refFk: foreignKey({
      columns: [table.refereeUserId],
      foreignColumns: [users.id],
      name: "pe_mat_ref_fk",
    }).onDelete("set null"),
    winnerFk: foreignKey({
      columns: [table.winnerTeamId],
      foreignColumns: [peTournamentTeams.id],
      name: "pe_mat_win_fk",
    }).onDelete("set null"),
    forfeitFk: foreignKey({
      columns: [table.forfeitTeamId],
      foreignColumns: [peTournamentTeams.id],
      name: "pe_mat_forf_fk",
    }).onDelete("set null"),
  }),
);

export type PeMatch = typeof peMatches.$inferSelect;
export type InsertPeMatch = typeof peMatches.$inferInsert;

// ─── 5. pe_fitness_measurements (`LOG-10` Exemption Exclusion & BMI Privacy) ─

export const peFitnessMeasurements = mysqlTable(
  "pe_fitness_measurements",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    grade: varchar("grade", { length: 64 }).notNull(),
    section: varchar("section", { length: 32 }).notNull(),
    academicTermLabel: varchar("academicTermLabel", { length: 64 })
      .default("الفصل الأول 1448هـ")
      .notNull(),
    metricKey: mysqlEnum("metricKey", PE_FITNESS_METRIC_KEYS).notNull(),
    unitAr: varchar("unitAr", { length: 32 }).notNull(),
    preValue: double("preValue"),
    postValue: double("postValue"),
    exclusionReason: mysqlEnum("exclusionReason", PE_FITNESS_EXCLUSION_REASONS)
      .default("none")
      .notNull(),
    privacyClass: mysqlEnum("privacyClass", PE_FITNESS_PRIVACY_CLASSES)
      .default("general_fitness")
      .notNull(),
    notesAr: varchar("notesAr", { length: 300 }),
    recordedByUserId: int("recordedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgAliasMetricTermUq: uniqueIndex("pe_fit_org_alias_metric_uq").on(
      table.organizationId,
      table.studentAliasId,
      table.metricKey,
      table.academicTermLabel,
    ),
    orgClassMetricIdx: index("pe_fit_org_cls_metric_idx").on(
      table.organizationId,
      table.grade,
      table.section,
      table.metricKey,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "pe_fit_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "pe_fit_alias_fk",
    }).onDelete("cascade"),
    recorderFk: foreignKey({
      columns: [table.recordedByUserId],
      foreignColumns: [users.id],
      name: "pe_fit_rec_fk",
    }).onDelete("restrict"),
  }),
);

export type PeFitnessMeasurement = typeof peFitnessMeasurements.$inferSelect;
export type InsertPeFitnessMeasurement = typeof peFitnessMeasurements.$inferInsert;

// ─── 6. pe_field_injuries (Instant Clinic Visit + SAFE-LOG Escalation) ───────

export const peFieldInjuries = mysqlTable(
  "pe_field_injuries",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    tournamentId: int("tournamentId"),
    matchId: int("matchId"),
    courtLabel: varchar("courtLabel", { length: 96 }).notNull(),
    injuryType: mysqlEnum("injuryType", PE_FIELD_INJURY_TYPES).notNull(),
    severity: mysqlEnum("severity", PE_FIELD_INJURY_SEVERITIES).notNull(),
    courtHazardFlag: boolean("courtHazardFlag").default(false).notNull(),
    hazardDescriptionAr: varchar("hazardDescriptionAr", { length: 300 }),
    firstAidTakenAr: text("firstAidTakenAr"),
    occurredAt: timestamp("occurredAt").defaultNow().notNull(),
    linkedClinicVisitId: int("linkedClinicVisitId"),
    linkedSafeLogRecordId: int("linkedSafeLogRecordId"),
    reportedByUserId: int("reportedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgOccurredIdx: index("pe_inj_org_at_idx").on(
      table.organizationId,
      table.occurredAt,
    ),
    orgSevIdx: index("pe_inj_org_sev_idx").on(
      table.organizationId,
      table.severity,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "pe_inj_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "pe_inj_alias_fk",
    }).onDelete("cascade"),
    tournFk: foreignKey({
      columns: [table.tournamentId],
      foreignColumns: [peTournaments.id],
      name: "pe_inj_tourn_fk",
    }).onDelete("set null"),
    matchFk: foreignKey({
      columns: [table.matchId],
      foreignColumns: [peMatches.id],
      name: "pe_inj_mat_fk",
    }).onDelete("set null"),
    clinicFk: foreignKey({
      columns: [table.linkedClinicVisitId],
      foreignColumns: [healthClinicVisits.id],
      name: "pe_inj_clinic_fk",
    }).onDelete("set null"),
    safeLogFk: foreignKey({
      columns: [table.linkedSafeLogRecordId],
      foreignColumns: [schoolModuleRecords.id],
      name: "pe_inj_safelog_fk",
    }).onDelete("set null"),
    reporterFk: foreignKey({
      columns: [table.reportedByUserId],
      foreignColumns: [users.id],
      name: "pe_inj_rep_fk",
    }).onDelete("restrict"),
  }),
);

export type PeFieldInjury = typeof peFieldInjuries.$inferSelect;
export type InsertPeFieldInjury = typeof peFieldInjuries.$inferInsert;

// ─── 7. pe_equipment_inventory (`PE-INV` Sports Gear Custody) ────────────────

export interface PeEquipmentAuditEntry {
  readonly atIso: string;
  readonly actorUserId: number;
  readonly previousStatus: PeEquipmentStatus;
  readonly newStatus: PeEquipmentStatus;
  readonly qtyDelta: number;
  readonly noteAr?: string;
}

export const peEquipmentInventory = mysqlTable(
  "pe_equipment_inventory",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    itemCode: varchar("itemCode", { length: 48 }).notNull(),
    nameAr: varchar("nameAr", { length: 180 }).notNull(),
    category: mysqlEnum("category", PE_EQUIPMENT_CATEGORIES).notNull(),
    quantityTotal: int("quantityTotal").default(0).notNull(),
    quantityAvailable: int("quantityAvailable").default(0).notNull(),
    minThreshold: int("minThreshold").default(2).notNull(),
    status: mysqlEnum("status", PE_EQUIPMENT_STATUSES)
      .default("good")
      .notNull(),
    storageLocationAr: varchar("storageLocationAr", { length: 120 }),
    custodianUserId: int("custodianUserId"),
    lastAuditNoteAr: varchar("lastAuditNoteAr", { length: 300 }),
    auditTrailJson: json("auditTrailJson").$type<PeEquipmentAuditEntry[]>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgCodeUq: uniqueIndex("pe_eq_org_code_uq").on(
      table.organizationId,
      table.itemCode,
    ),
    orgStatusIdx: index("pe_eq_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "pe_eq_org_fk",
    }).onDelete("cascade"),
    custodianFk: foreignKey({
      columns: [table.custodianUserId],
      foreignColumns: [users.id],
      name: "pe_eq_cust_fk",
    }).onDelete("set null"),
  }),
);

export type PeEquipmentItem = typeof peEquipmentInventory.$inferSelect;
export type InsertPeEquipmentItem = typeof peEquipmentInventory.$inferInsert;

// ═════════════════════════════════════════════════════════════════════════════
// PART B: TEACHER DAILY TOOLKIT & DYNAMIC QR PORTFOLIO SHARE — 4 TABLES
// ═════════════════════════════════════════════════════════════════════════════

export interface TeacherWeeklyPlanDayEntry {
  dayKey: string;
  dayLabelAr: string;
  lessonTitle: string;
  learningObjectives: string;
  classActivities: string;
  homework: string;
  assessmentMethod?: string;
  notes?: string;
}

export interface TeacherTrackingColumnEntry {
  key: string;
  labelAr: string;
  maxScore: number;
  category?: string;
}

export interface TeacherTrackingRowEntry {
  studentCode: string;
  studentName: string;
  scores: Record<string, number | "absent" | "excused" | null>;
  notes?: string;
}

export interface TeacherLicensePdEntry {
  id: string;
  titleAr: string;
  providerAr: string;
  hours: number;
  domainCode: string;
  completedDate: string;
  certificateRef?: string;
}

// ─── 8. teacher_weekly_plans (`M-02`) ────────────────────────────────────────

export const teacherWeeklyPlans = mysqlTable(
  "teacher_weekly_plans",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    organizationId: int("organizationId"),
    titleAr: varchar("titleAr", { length: 160 }).notNull(),
    subjectAr: varchar("subjectAr", { length: 120 }).notNull(),
    gradeAr: varchar("gradeAr", { length: 80 }).notNull(),
    sectionAr: varchar("sectionAr", { length: 40 }),
    schoolName: varchar("schoolName", { length: 160 }),
    weekNumber: int("weekNumber").default(1).notNull(),
    academicTerm: varchar("academicTerm", { length: 64 }),
    academicYear: varchar("academicYear", { length: 32 }),
    hijriDateRange: varchar("hijriDateRange", { length: 96 }),
    daysJson: json("daysJson").$type<TeacherWeeklyPlanDayEntry[]>().notNull(),
    generalNotes: text("generalNotes"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userUpdatedIdx: index("twp_user_updated_idx").on(
      table.userId,
      table.updatedAt,
    ),
    userWeekIdx: index("twp_user_week_idx").on(table.userId, table.weekNumber),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "twp_user_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "twp_org_fk",
    }).onDelete("set null"),
  }),
);

export type TeacherWeeklyPlan = typeof teacherWeeklyPlans.$inferSelect;
export type InsertTeacherWeeklyPlan = typeof teacherWeeklyPlans.$inferInsert;

// ─── 9. teacher_tracking_sheets (`M-03`) ─────────────────────────────────────

export const teacherTrackingSheets = mysqlTable(
  "teacher_tracking_sheets",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    organizationId: int("organizationId"),
    titleAr: varchar("titleAr", { length: 160 }).notNull(),
    subjectAr: varchar("subjectAr", { length: 120 }).notNull(),
    gradeAr: varchar("gradeAr", { length: 80 }).notNull(),
    sectionAr: varchar("sectionAr", { length: 40 }),
    schoolName: varchar("schoolName", { length: 160 }),
    academicTerm: varchar("academicTerm", { length: 64 }),
    academicYear: varchar("academicYear", { length: 32 }),
    columnsJson: json("columnsJson")
      .$type<TeacherTrackingColumnEntry[]>()
      .notNull(),
    rowsJson: json("rowsJson").$type<TeacherTrackingRowEntry[]>().notNull(),
    notes: text("notes"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userUpdatedIdx: index("tts_user_updated_idx").on(
      table.userId,
      table.updatedAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "tts_user_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "tts_org_fk",
    }).onDelete("set null"),
  }),
);

export type TeacherTrackingSheet = typeof teacherTrackingSheets.$inferSelect;
export type InsertTeacherTrackingSheet = typeof teacherTrackingSheets.$inferInsert;

// ─── 10. teacher_license_progress (`M-13`) ───────────────────────────────────

export const teacherLicenseProgress = mysqlTable(
  "teacher_license_progress",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    licenseTier: mysqlEnum("licenseTier", [
      "practitioner",
      "advanced",
      "expert",
    ])
      .default("practitioner")
      .notNull(),
    specialtyAr: varchar("specialtyAr", { length: 120 }),
    licenseNumber: varchar("licenseNumber", { length: 64 }),
    issueDate: varchar("issueDate", { length: 32 }),
    expiryDate: varchar("expiryDate", { length: 32 }),
    targetPdHours: int("targetPdHours").default(50).notNull(),
    completedPdHours: int("completedPdHours").default(0).notNull(),
    generalScore: int("generalScore"),
    specialtyScore: int("specialtyScore"),
    completedStandardsJson: json("completedStandardsJson")
      .$type<string[]>()
      .notNull(),
    pdEntriesJson: json("pdEntriesJson")
      .$type<TeacherLicensePdEntry[]>()
      .notNull(),
    notes: text("notes"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userUq: uniqueIndex("tlp_user_uq").on(table.userId),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "tlp_user_fk",
    }).onDelete("cascade"),
  }),
);

export type TeacherLicenseProgressRow = typeof teacherLicenseProgress.$inferSelect;
export type InsertTeacherLicenseProgressRow =
  typeof teacherLicenseProgress.$inferInsert;

// ─── 11. portfolio_share_tokens (`C-02` / `KS-03` / `C-08`) ──────────────────

export const portfolioShareTokens = mysqlTable(
  "portfolio_share_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    portfolioId: int("portfolioId"),
    shareToken: varchar("shareToken", { length: 96 }).notNull(),
    titleAr: varchar("titleAr", { length: 160 }).notNull(),
    ownerDisplayName: varchar("ownerDisplayName", { length: 120 }).notNull(),
    ownerRoleAr: varchar("ownerRoleAr", { length: 100 }),
    schoolName: varchar("schoolName", { length: 160 }),
    defaultViewMode: mysqlEnum("defaultViewMode", [
      "executive",
      "gallery",
      "timeline",
    ])
      .default("executive")
      .notNull(),
    isCumulativeMultiYear: boolean("isCumulativeMultiYear")
      .default(false)
      .notNull(),
    academicYearsJson: json("academicYearsJson").$type<string[]>().notNull(),
    youtubeVideoUrl: varchar("youtubeVideoUrl", { length: 512 }),
    youtubeVideoTitleAr: varchar("youtubeVideoTitleAr", { length: 160 }),
    recipientPhoneMasked: varchar("recipientPhoneMasked", { length: 32 }),
    snapshotJson: json("snapshotJson")
      .$type<Record<string, unknown>>()
      .notNull(),
    qrScanCount: int("qrScanCount").default(0).notNull(),
    lastScannedAt: timestamp("lastScannedAt"),
    isRevoked: boolean("isRevoked").default(false).notNull(),
    revokedAt: timestamp("revokedAt"),
    expiresAt: timestamp("expiresAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    shareTokenUq: uniqueIndex("pst_share_token_uq").on(table.shareToken),
    userCreatedIdx: index("pst_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
    userRevokedIdx: index("pst_user_revoked_idx").on(
      table.userId,
      table.isRevoked,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "pst_user_fk",
    }).onDelete("cascade"),
    portfolioFk: foreignKey({
      columns: [table.portfolioId],
      foreignColumns: [portfolios.id],
      name: "pst_portfolio_fk",
    }).onDelete("set null"),
  }),
);

export type PortfolioShareToken = typeof portfolioShareTokens.$inferSelect;
export type InsertPortfolioShareToken = typeof portfolioShareTokens.$inferInsert;

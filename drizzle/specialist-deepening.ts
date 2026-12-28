import {
  boolean,
  decimal,
  foreignKey,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";
import {
  ACT_CLUB_DOMAINS,
  ACT_SCHEDULED_SLOTS,
  BEH_ABSENCE_CLASSIFICATIONS,
  BEH_CASE_KINDS,
  BEH_CASE_STATUSES,
  BEH_PHENOMENA_CATEGORIES,
  BEH_TRACKS,
  KG_LEVELS,
  PARTNERSHIP_PROGRAM_TRACKS,
  PARTNERSHIP_RECORD_STATUSES,
  RADIO_EPISODE_STATUSES,
  SPED_GUARDIAN_CONSENT_STATUSES,
  SPED_HANDOVER_STATUSES,
  SPED_IEP_PLAN_STATUSES,
  SPED_SUPPORT_CATEGORIES,
  VOLUNTEER_CATEGORIES,
  VOLUNTEER_DAY_TYPES,
  VOLUNTEER_VERIFICATION_STATUSES,
  type BehaviorCompensationEntry,
  type KgSelsIndicatorObservation,
  type RadioEpisodeSegment,
  type SpedIepPlanGoalItem,
} from "../shared/specialist-deepening-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";

// ─── 1. beh_case_records (BEH-CASE 100+100 Ledger & Early Warning KS-13) ─────

export const behCaseRecords = mysqlTable(
  "beh_case_records",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: varchar("studentAliasId", { length: 64 }).notNull(),
    gradeCode: varchar("gradeCode", { length: 64 }).notNull(),
    gradeLabelAr: varchar("gradeLabelAr", { length: 120 }).notNull(),
    academicYear: varchar("academicYear", { length: 32 })
      .default("1448هـ")
      .notNull(),
    academicTerm: varchar("academicTerm", { length: 64 })
      .default("الفصل الدراسي الثاني")
      .notNull(),
    track: mysqlEnum("track", BEH_TRACKS).default("behavior").notNull(),
    caseKind: mysqlEnum("caseKind", BEH_CASE_KINDS)
      .default("behavior_violation")
      .notNull(),
    violationDegree: int("violationDegree"),
    phenomenonCategory: mysqlEnum(
      "phenomenonCategory",
      BEH_PHENOMENA_CATEGORIES,
    )
      .default("classroom_disruption")
      .notNull(),
    incidentDateIso: varchar("incidentDateIso", { length: 10 }).notNull(),
    weekdayIndex: int("weekdayIndex").default(0).notNull(),
    periodSlot: int("periodSlot").default(1).notNull(),
    absenceClassification: mysqlEnum(
      "absenceClassification",
      BEH_ABSENCE_CLASSIFICATIONS,
    ),
    disciplineActionBlocked: boolean("disciplineActionBlocked")
      .default(false)
      .notNull(),
    deductedPoints: int("deductedPoints").default(0).notNull(),
    compensatedPoints: int("compensatedPoints").default(0).notNull(),
    excellenceBonusPoints: int("excellenceBonusPoints").default(0).notNull(),
    status: mysqlEnum("status", BEH_CASE_STATUSES).default("open").notNull(),
    summaryAr: text("summaryAr").notNull(),
    compensationHistoryJson: json("compensationHistoryJson")
      .$type<BehaviorCompensationEntry[]>()
      .notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgStudentIdx: index("beh_case_org_student_idx").on(
      table.organizationId,
      table.studentAliasId,
    ),
    orgGradeTermIdx: index("beh_case_org_grade_term_idx").on(
      table.organizationId,
      table.gradeCode,
      table.academicTerm,
    ),
    orgStatusIdx: index("beh_case_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    orgDateIdx: index("beh_case_org_date_idx").on(
      table.organizationId,
      table.incidentDateIso,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "beh_case_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "beh_case_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type BehCaseRecord = typeof behCaseRecords.$inferSelect;
export type InsertBehCaseRecord = typeof behCaseRecords.$inferInsert;

// ─── 2. kg_child_observations (OBS-CHILD SELS 7 Domains + Optimistic Revision) ─

export const kgChildObservations = mysqlTable(
  "kg_child_observations",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    childAliasId: varchar("childAliasId", { length: 64 }).notNull(),
    kgLevel: mysqlEnum("kgLevel", KG_LEVELS).default("kg2").notNull(),
    academicYear: varchar("academicYear", { length: 32 })
      .default("1448هـ")
      .notNull(),
    academicTerm: varchar("academicTerm", { length: 64 })
      .default("الفصل الدراسي الثاني")
      .notNull(),
    unitTitleAr: varchar("unitTitleAr", { length: 180 }).notNull(),
    observationDateIso: varchar("observationDateIso", { length: 10 }).notNull(),
    indicatorsJson: json("indicatorsJson")
      .$type<KgSelsIndicatorObservation[]>()
      .notNull(),
    observedCount: int("observedCount").default(0).notNull(),
    notShownCount: int("notShownCount").default(0).notNull(),
    noOpportunityCount: int("noOpportunityCount").default(0).notNull(),
    progressPercent: decimal("progressPercent", { precision: 5, scale: 1 }),
    guardianPhotoConsentVerified: boolean("guardianPhotoConsentVerified")
      .default(false)
      .notNull(),
    earlyReferralRecommended: boolean("earlyReferralRecommended")
      .default(false)
      .notNull(),
    familySummaryNoteAr: text("familySummaryNoteAr"),
    revision: int("revision").default(1).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    updatedByUserId: int("updatedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgChildIdx: index("kg_obs_org_child_idx").on(
      table.organizationId,
      table.childAliasId,
    ),
    orgLevelTermIdx: index("kg_obs_org_level_term_idx").on(
      table.organizationId,
      table.kgLevel,
      table.academicTerm,
    ),
    orgDateIdx: index("kg_obs_org_date_idx").on(
      table.organizationId,
      table.observationDateIso,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "kg_obs_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "kg_obs_creator_fk",
    }).onDelete("restrict"),
    updaterFk: foreignKey({
      columns: [table.updatedByUserId],
      foreignColumns: [users.id],
      name: "kg_obs_updater_fk",
    }).onDelete("restrict"),
  }),
);

export type KgChildObservation = typeof kgChildObservations.$inferSelect;
export type InsertKgChildObservation = typeof kgChildObservations.$inferInsert;

// ─── 3. sped_iep_plans (SPED-IEP Goal Bank Plans) ────────────────────────────

export const spedIepPlans = mysqlTable(
  "sped_iep_plans",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: varchar("studentAliasId", { length: 64 }).notNull(),
    gradeLabelAr: varchar("gradeLabelAr", { length: 120 }).notNull(),
    academicYear: varchar("academicYear", { length: 32 })
      .default("1448هـ")
      .notNull(),
    academicTerm: varchar("academicTerm", { length: 64 })
      .default("الفصل الدراسي الثاني")
      .notNull(),
    supportCategory: mysqlEnum("supportCategory", SPED_SUPPORT_CATEGORIES).notNull(),
    isEarlyInterventionTrack: boolean("isEarlyInterventionTrack")
      .default(false)
      .notNull(),
    assignedTeacherUserId: int("assignedTeacherUserId").notNull(),
    planTitleAr: varchar("planTitleAr", { length: 200 }).notNull(),
    baselineSummaryAr: text("baselineSummaryAr").notNull(),
    goalsJson: json("goalsJson").$type<SpedIepPlanGoalItem[]>().notNull(),
    accommodationsJson: json("accommodationsJson").$type<string[]>().notNull(),
    mdtMembersJson: json("mdtMembersJson").$type<string[]>().notNull(),
    guardianConsentStatus: mysqlEnum(
      "guardianConsentStatus",
      SPED_GUARDIAN_CONSENT_STATUSES,
    )
      .default("draft")
      .notNull(),
    status: mysqlEnum("status", SPED_IEP_PLAN_STATUSES)
      .default("active")
      .notNull(),
    overallMasteryPercent: int("overallMasteryPercent").default(0).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgStudentIdx: index("sped_iep_org_student_idx").on(
      table.organizationId,
      table.studentAliasId,
    ),
    orgTeacherIdx: index("sped_iep_org_teacher_idx").on(
      table.organizationId,
      table.assignedTeacherUserId,
    ),
    orgCategoryIdx: index("sped_iep_org_cat_idx").on(
      table.organizationId,
      table.supportCategory,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sped_iep_org_fk",
    }).onDelete("cascade"),
    teacherFk: foreignKey({
      columns: [table.assignedTeacherUserId],
      foreignColumns: [users.id],
      name: "sped_iep_teacher_fk",
    }).onDelete("restrict"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "sped_iep_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type SpedIepPlan = typeof spedIepPlans.$inferSelect;
export type InsertSpedIepPlan = typeof spedIepPlans.$inferInsert;

// ─── 4. sped_iep_handovers (Teacher-to-Teacher IEP Handover Audit Trail KS-13) ─

export const spedIepHandovers = mysqlTable(
  "sped_iep_handovers",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    iepPlanId: int("iepPlanId").notNull(),
    fromTeacherUserId: int("fromTeacherUserId").notNull(),
    toTeacherUserId: int("toTeacherUserId").notNull(),
    initiatedByUserId: int("initiatedByUserId").notNull(),
    reasonAr: varchar("reasonAr", { length: 400 }).notNull(),
    handoverSummaryAr: text("handoverSummaryAr").notNull(),
    goalsSnapshotCount: int("goalsSnapshotCount").default(0).notNull(),
    masteryAtHandoverPercent: int("masteryAtHandoverPercent")
      .default(0)
      .notNull(),
    status: mysqlEnum("status", SPED_HANDOVER_STATUSES)
      .default("completed")
      .notNull(),
    completedAt: timestamp("completedAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgPlanIdx: index("sped_handover_org_plan_idx").on(
      table.organizationId,
      table.iepPlanId,
    ),
    orgToTeacherIdx: index("sped_handover_org_to_idx").on(
      table.organizationId,
      table.toTeacherUserId,
    ),
    orgFromTeacherIdx: index("sped_handover_org_from_idx").on(
      table.organizationId,
      table.fromTeacherUserId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sped_handover_org_fk",
    }).onDelete("cascade"),
    planFk: foreignKey({
      columns: [table.iepPlanId],
      foreignColumns: [spedIepPlans.id],
      name: "sped_handover_plan_fk",
    }).onDelete("cascade"),
    fromTeacherFk: foreignKey({
      columns: [table.fromTeacherUserId],
      foreignColumns: [users.id],
      name: "sped_handover_from_fk",
    }).onDelete("restrict"),
    toTeacherFk: foreignKey({
      columns: [table.toTeacherUserId],
      foreignColumns: [users.id],
      name: "sped_handover_to_fk",
    }).onDelete("restrict"),
    initiatorFk: foreignKey({
      columns: [table.initiatedByUserId],
      foreignColumns: [users.id],
      name: "sped_handover_init_fk",
    }).onDelete("restrict"),
  }),
);

export type SpedIepHandover = typeof spedIepHandovers.$inferSelect;
export type InsertSpedIepHandover = typeof spedIepHandovers.$inferInsert;

// ─── 5. act_club_sessions (ACT-CLUB 10% Activity Ceiling) ────────────────────

export const actClubSessions = mysqlTable(
  "act_club_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    gradeCode: varchar("gradeCode", { length: 64 }).notNull(),
    gradeLabelAr: varchar("gradeLabelAr", { length: 120 }).notNull(),
    academicTerm: varchar("academicTerm", { length: 64 }).notNull(),
    clubNameAr: varchar("clubNameAr", { length: 180 }).notNull(),
    clubDomain: mysqlEnum("clubDomain", ACT_CLUB_DOMAINS)
      .default("cultural")
      .notNull(),
    activityTitleAr: varchar("activityTitleAr", { length: 200 }).notNull(),
    sessionDateIso: varchar("sessionDateIso", { length: 10 }).notNull(),
    scheduledSlot: mysqlEnum("scheduledSlot", ACT_SCHEDULED_SLOTS)
      .default("class_period")
      .notNull(),
    periodsConsumed: int("periodsConsumed").notNull(),
    termQuotaPeriods: int("termQuotaPeriods").default(420).notNull(),
    participantsCount: int("participantsCount").notNull(),
    notesAr: varchar("notesAr", { length: 500 }),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgGradeTermIdx: index("act_club_org_grade_term_idx").on(
      table.organizationId,
      table.gradeCode,
      table.academicTerm,
    ),
    orgDateIdx: index("act_club_org_date_idx").on(
      table.organizationId,
      table.sessionDateIso,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "act_club_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "act_club_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type ActClubSession = typeof actClubSessions.$inferSelect;
export type InsertActClubSession = typeof actClubSessions.$inferInsert;

// ─── 6. act_volunteer_logs (40-Hour Volunteering Cap & Overlap Guard) ────────

export const actVolunteerLogs = mysqlTable(
  "act_volunteer_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: varchar("studentAliasId", { length: 64 }).notNull(),
    studentGradeLabelAr: varchar("studentGradeLabelAr", { length: 120 }),
    academicYear: varchar("academicYear", { length: 32 })
      .default("1448هـ")
      .notNull(),
    opportunityTitleAr: varchar("opportunityTitleAr", { length: 200 }).notNull(),
    category: mysqlEnum("category", VOLUNTEER_CATEGORIES)
      .default("school_service")
      .notNull(),
    activityDateIso: varchar("activityDateIso", { length: 10 }).notNull(),
    dayType: mysqlEnum("dayType", VOLUNTEER_DAY_TYPES)
      .default("school_day")
      .notNull(),
    startMinutes: int("startMinutes").notNull(),
    endMinutes: int("endMinutes").notNull(),
    hoursDecimal: decimal("hoursDecimal", { precision: 4, scale: 2 }).notNull(),
    verificationStatus: mysqlEnum(
      "verificationStatus",
      VOLUNTEER_VERIFICATION_STATUSES,
    )
      .default("verified")
      .notNull(),
    externalPlatformRef: varchar("externalPlatformRef", { length: 120 }),
    notesAr: varchar("notesAr", { length: 500 }),
    verifiedByUserId: int("verifiedByUserId"),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgStudentDateIdx: index("act_vol_org_student_date_idx").on(
      table.organizationId,
      table.studentAliasId,
      table.activityDateIso,
    ),
    orgStudentStatusIdx: index("act_vol_org_student_status_idx").on(
      table.organizationId,
      table.studentAliasId,
      table.verificationStatus,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "act_vol_org_fk",
    }).onDelete("cascade"),
    verifierFk: foreignKey({
      columns: [table.verifiedByUserId],
      foreignColumns: [users.id],
      name: "act_vol_verifier_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "act_vol_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type ActVolunteerLog = typeof actVolunteerLogs.$inferSelect;
export type InsertActVolunteerLog = typeof actVolunteerLogs.$inferInsert;

// ─── 7. act_radio_episodes (School Radio Episodes + Optimistic Revision) ─────

export const actRadioEpisodes = mysqlTable(
  "act_radio_episodes",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    episodeDateIso: varchar("episodeDateIso", { length: 10 }).notNull(),
    themeTopicAr: varchar("themeTopicAr", { length: 160 }).notNull(),
    linkedModuleCode: varchar("linkedModuleCode", { length: 32 }),
    gradeScopeAr: varchar("gradeScopeAr", { length: 120 }),
    supervisorNameAr: varchar("supervisorNameAr", { length: 160 }),
    segmentsJson: json("segmentsJson").$type<RadioEpisodeSegment[]>().notNull(),
    readinessScore: int("readinessScore").default(0).notNull(),
    status: mysqlEnum("status", RADIO_EPISODE_STATUSES)
      .default("draft")
      .notNull(),
    revision: int("revision").default(1).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    updatedByUserId: int("updatedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgDateIdx: index("act_radio_org_date_idx").on(
      table.organizationId,
      table.episodeDateIso,
    ),
    orgStatusIdx: index("act_radio_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "act_radio_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "act_radio_creator_fk",
    }).onDelete("restrict"),
    updaterFk: foreignKey({
      columns: [table.updatedByUserId],
      foreignColumns: [users.id],
      name: "act_radio_updater_fk",
    }).onDelete("restrict"),
  }),
);

export type ActRadioEpisode = typeof actRadioEpisodes.$inferSelect;
export type InsertActRadioEpisode = typeof actRadioEpisodes.$inferInsert;

// ─── 8. partnership_culture_records (KS-12 «حيّاك / نهتم بك» & 13 Forms) ────

export const partnershipCultureRecords = mysqlTable(
  "partnership_culture_records",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    formCode: varchar("formCode", { length: 16 }).notNull(),
    programTrack: mysqlEnum("programTrack", PARTNERSHIP_PROGRAM_TRACKS)
      .default("hayyak")
      .notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    academicYear: varchar("academicYear", { length: 32 })
      .default("1448هـ")
      .notNull(),
    eventDateIso: varchar("eventDateIso", { length: 10 }).notNull(),
    partnerNameAr: varchar("partnerNameAr", { length: 180 }),
    ambassadorNameAr: varchar("ambassadorNameAr", { length: 160 }),
    beneficiariesCount: int("beneficiariesCount").default(0).notNull(),
    summaryAr: text("summaryAr").notNull(),
    formFieldsJson: json("formFieldsJson")
      .$type<Record<string, string>>()
      .notNull(),
    status: mysqlEnum("status", PARTNERSHIP_RECORD_STATUSES)
      .default("published")
      .notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgFormIdx: index("prt_cult_org_form_idx").on(
      table.organizationId,
      table.formCode,
    ),
    orgTrackIdx: index("prt_cult_org_track_idx").on(
      table.organizationId,
      table.programTrack,
    ),
    orgDateIdx: index("prt_cult_org_date_idx").on(
      table.organizationId,
      table.eventDateIso,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "prt_cult_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "prt_cult_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type PartnershipCultureRecord =
  typeof partnershipCultureRecords.$inferSelect;
export type InsertPartnershipCultureRecord =
  typeof partnershipCultureRecords.$inferInsert;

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
  ABSENCE_EVENT_TYPES,
  ABSENCE_SOURCES,
  BELL_SCHEDULE_MODES,
  COMPLEX_STAGE_KEYS,
  DUTY_KINDS,
  IMPORT_SOURCE_KINDS,
  IQAMA_ALERT_LEVELS,
  IQAMA_STATUSES,
  SAFE_DRILL_STATUSES,
  SAFE_DRILL_TYPES,
  STAFF_POLL_CATEGORIES,
  STAFF_POLL_STATUSES,
  WAITING_ASSIGNMENT_STATUSES,
  WAITING_ESCALATION_TIERS,
  WAITING_REASON_CODES,
  type BellPeriodItem,
  type ComplexStageKey,
  type StaffPollOption,
  type TimetableFairnessReport,
  type TimetableImportWarning,
  type WaitingCostBreakdown,
} from "../shared/sch-timing-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";
import { schoolModuleRecords } from "./school-modules";

export interface WaitingReassignmentAuditEntry {
  fromTeacherName: string;
  toTeacherName: string;
  reasonAr: string;
  reassignedAtIso: string;
}

// ─── 1. timing_bell_profiles ─────────────────────────────────────────────────

export const timingBellProfiles = mysqlTable(
  "timing_bell_profiles",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    nameAr: varchar("nameAr", { length: 160 }).notNull(),
    mode: mysqlEnum("mode", BELL_SCHEDULE_MODES).default("winter").notNull(),
    stageKey: mysqlEnum("stageKey", COMPLEX_STAGE_KEYS).default("primary").notNull(),
    complexStagesJson: json("complexStagesJson").$type<ComplexStageKey[]>(),
    cityId: varchar("cityId", { length: 32 }).default("riyadh").notNull(),
    adhanEnabled: boolean("adhanEnabled").default(true).notNull(),
    periodsJson: json("periodsJson").$type<BellPeriodItem[]>().notNull(),
    isActive: boolean("isActive").default(false).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgActiveIdx: index("timing_bell_org_active_idx").on(
      table.organizationId,
      table.isActive,
    ),
    orgStageIdx: index("timing_bell_org_stage_idx").on(
      table.organizationId,
      table.stageKey,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_bell_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_bell_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingBellProfile = typeof timingBellProfiles.$inferSelect;
export type InsertTimingBellProfile = typeof timingBellProfiles.$inferInsert;

// ─── 2. timing_timetables ────────────────────────────────────────────────────

export const timingTimetables = mysqlTable(
  "timing_timetables",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    sourceKind: mysqlEnum("sourceKind", IMPORT_SOURCE_KINDS)
      .default("excel_matrix")
      .notNull(),
    stageKey: mysqlEnum("stageKey", COMPLEX_STAGE_KEYS).default("primary").notNull(),
    complexStagesJson: json("complexStagesJson").$type<ComplexStageKey[]>(),
    daysPerWeek: int("daysPerWeek").default(5).notNull(),
    periodsPerDay: int("periodsPerDay").default(7).notNull(),
    teacherCount: int("teacherCount").default(0).notNull(),
    classCount: int("classCount").default(0).notNull(),
    slotCount: int("slotCount").default(0).notNull(),
    fairnessScore: int("fairnessScore").default(0).notNull(),
    fairnessGradeTier: varchar("fairnessGradeTier", { length: 32 })
      .default("good")
      .notNull(),
    fairnessReportJson: json("fairnessReportJson").$type<TimetableFairnessReport>(),
    warningsJson: json("warningsJson").$type<TimetableImportWarning[]>(),
    isActive: boolean("isActive").default(true).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgActiveIdx: index("timing_tt_org_active_idx").on(
      table.organizationId,
      table.isActive,
    ),
    orgStageIdx: index("timing_tt_org_stage_idx").on(
      table.organizationId,
      table.stageKey,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_tt_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_tt_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingTimetable = typeof timingTimetables.$inferSelect;
export type InsertTimingTimetable = typeof timingTimetables.$inferInsert;

// ─── 3. timing_timetable_slots ───────────────────────────────────────────────

export const timingTimetableSlots = mysqlTable(
  "timing_timetable_slots",
  {
    id: int("id").autoincrement().primaryKey(),
    timetableId: int("timetableId").notNull(),
    organizationId: int("organizationId").notNull(),
    dayOfWeek: int("dayOfWeek").notNull(),
    periodIndex: int("periodIndex").notNull(),
    teacherKey: varchar("teacherKey", { length: 160 }).notNull(),
    teacherName: varchar("teacherName", { length: 160 }).notNull(),
    classLabel: varchar("classLabel", { length: 80 }).notNull(),
    subjectName: varchar("subjectName", { length: 120 }).notNull(),
    roomLabel: varchar("roomLabel", { length: 80 }),
    stageKey: mysqlEnum("stageKey", COMPLEX_STAGE_KEYS).default("primary").notNull(),
    durationPeriods: int("durationPeriods").default(1).notNull(),
    isLocked: boolean("isLocked").default(false).notNull(),
    isWaitingReserve: boolean("isWaitingReserve").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    ttDayPeriodIdx: index("timing_slot_tt_day_period_idx").on(
      table.timetableId,
      table.dayOfWeek,
      table.periodIndex,
    ),
    orgTeacherIdx: index("timing_slot_org_teacher_idx").on(
      table.organizationId,
      table.teacherKey,
      table.dayOfWeek,
      table.periodIndex,
    ),
    orgClassIdx: index("timing_slot_org_class_idx").on(
      table.organizationId,
      table.classLabel,
      table.dayOfWeek,
      table.periodIndex,
    ),
    timetableFk: foreignKey({
      columns: [table.timetableId],
      foreignColumns: [timingTimetables.id],
      name: "timing_slot_tt_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_slot_org_fk",
    }).onDelete("cascade"),
  }),
);

export type TimingTimetableSlot = typeof timingTimetableSlots.$inferSelect;
export type InsertTimingTimetableSlot = typeof timingTimetableSlots.$inferInsert;

// ─── 4. timing_staff_absences ────────────────────────────────────────────────

export const timingStaffAbsences = mysqlTable(
  "timing_staff_absences",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    dateIso: varchar("dateIso", { length: 10 }).notNull(),
    teacherKey: varchar("teacherKey", { length: 160 }).notNull(),
    teacherName: varchar("teacherName", { length: 160 }).notNull(),
    eventType: mysqlEnum("eventType", ABSENCE_EVENT_TYPES)
      .default("full_day_absence")
      .notNull(),
    source: mysqlEnum("source", ABSENCE_SOURCES).default("manual").notNull(),
    waitingReasonCode: mysqlEnum("waitingReasonCode", WAITING_REASON_CODES)
      .default("other")
      .notNull(),
    reasonAr: varchar("reasonAr", { length: 240 }),
    effectiveFromTime: varchar("effectiveFromTime", { length: 8 }),
    affectedPeriodsJson: json("affectedPeriodsJson").$type<number[]>(),
    farisReminderSent: boolean("farisReminderSent").default(false).notNull(),
    cascadeProcessedAt: timestamp("cascadeProcessedAt"),
    recordedByUserId: int("recordedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgDateIdx: index("timing_abs_org_date_idx").on(
      table.organizationId,
      table.dateIso,
    ),
    orgDateTeacherIdx: index("timing_abs_org_date_teacher_idx").on(
      table.organizationId,
      table.dateIso,
      table.teacherKey,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_abs_org_fk",
    }).onDelete("cascade"),
    recorderFk: foreignKey({
      columns: [table.recordedByUserId],
      foreignColumns: [users.id],
      name: "timing_abs_recorder_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingStaffAbsence = typeof timingStaffAbsences.$inferSelect;
export type InsertTimingStaffAbsence = typeof timingStaffAbsences.$inferInsert;

// ─── 5. timing_waiting_assignments (`LOG-15` Two-VP Atomic Race Lock) ────────

export const timingWaitingAssignments = mysqlTable(
  "timing_waiting_assignments",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    absenceId: int("absenceId"),
    dateIso: varchar("dateIso", { length: 10 }).notNull(),
    periodIndex: int("periodIndex").notNull(),
    classLabel: varchar("classLabel", { length: 80 }).notNull(),
    subjectName: varchar("subjectName", { length: 120 }).notNull(),
    absentTeacherKey: varchar("absentTeacherKey", { length: 160 }),
    absentTeacherName: varchar("absentTeacherName", { length: 160 }).notNull(),
    assignedTeacherKey: varchar("assignedTeacherKey", { length: 160 }).notNull(),
    assignedTeacherName: varchar("assignedTeacherName", { length: 160 }).notNull(),
    previousAssignedTeacherKey: varchar("previousAssignedTeacherKey", { length: 160 }),
    previousAssignedTeacherName: varchar("previousAssignedTeacherName", { length: 160 }),
    escalationTier: mysqlEnum("escalationTier", WAITING_ESCALATION_TIERS)
      .default("tier1_free_teacher")
      .notNull(),
    escalationNoteAr: varchar("escalationNoteAr", { length: 280 }),
    mergedWithClassLabel: varchar("mergedWithClassLabel", { length: 80 }),
    waitingReasonCode: mysqlEnum("waitingReasonCode", WAITING_REASON_CODES)
      .default("other")
      .notNull(),
    waitingReasonAr: varchar("waitingReasonAr", { length: 240 }),
    fairnessCostMilli: int("fairnessCostMilli").default(0).notNull(),
    costBreakdownJson: json("costBreakdownJson").$type<WaitingCostBreakdown>(),
    status: mysqlEnum("status", WAITING_ASSIGNMENT_STATUSES)
      .default("assigned")
      .notNull(),
    whatsappSlipText: text("whatsappSlipText"),
    farisReminderIncluded: boolean("farisReminderIncluded").default(true).notNull(),
    reassignmentHistoryJson: json("reassignmentHistoryJson").$type<
      WaitingReassignmentAuditEntry[]
    >(),
    assignedByUserId: int("assignedByUserId").notNull(),
    reassignedAt: timestamp("reassignedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    // Atomic LOG-15 Two-VP race barrier: guarantees exactly 1 winner per (org, date, period, class)
    orgDatePeriodClassUq: uniqueIndex("timing_wait_org_date_period_class_uq").on(
      table.organizationId,
      table.dateIso,
      table.periodIndex,
      table.classLabel,
    ),
    orgDateTeacherIdx: index("timing_wait_org_date_teacher_idx").on(
      table.organizationId,
      table.dateIso,
      table.assignedTeacherKey,
    ),
    orgDateStatusIdx: index("timing_wait_org_date_status_idx").on(
      table.organizationId,
      table.dateIso,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_wait_org_fk",
    }).onDelete("cascade"),
    absenceFk: foreignKey({
      columns: [table.absenceId],
      foreignColumns: [timingStaffAbsences.id],
      name: "timing_wait_absence_fk",
    }).onDelete("set null"),
    assignerFk: foreignKey({
      columns: [table.assignedByUserId],
      foreignColumns: [users.id],
      name: "timing_wait_assigner_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingWaitingAssignment = typeof timingWaitingAssignments.$inferSelect;
export type InsertTimingWaitingAssignment = typeof timingWaitingAssignments.$inferInsert;

// ─── 6. timing_kiosk_displays ────────────────────────────────────────────────

export const timingKioskDisplays = mysqlTable(
  "timing_kiosk_displays",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    displayNameAr: varchar("displayNameAr", { length: 160 }).notNull(),
    kioskToken: varchar("kioskToken", { length: 96 }).notNull(),
    bellProfileId: int("bellProfileId"),
    complexStagesJson: json("complexStagesJson").$type<ComplexStageKey[]>(),
    tickerMessagesJson: json("tickerMessagesJson").$type<string[]>(),
    isActive: boolean("isActive").default(true).notNull(),
    lastSyncedAt: timestamp("lastSyncedAt"),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    tokenUq: uniqueIndex("timing_kiosk_token_uq").on(table.kioskToken),
    orgActiveIdx: index("timing_kiosk_org_active_idx").on(
      table.organizationId,
      table.isActive,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_kiosk_org_fk",
    }).onDelete("cascade"),
    bellFk: foreignKey({
      columns: [table.bellProfileId],
      foreignColumns: [timingBellProfiles.id],
      name: "timing_kiosk_bell_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_kiosk_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingKioskDisplay = typeof timingKioskDisplays.$inferSelect;
export type InsertTimingKioskDisplay = typeof timingKioskDisplays.$inferInsert;

// ─── 7. timing_duty_rosters ──────────────────────────────────────────────────

export const timingDutyRosters = mysqlTable(
  "timing_duty_rosters",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    dayOfWeek: int("dayOfWeek").notNull(),
    dutyKind: mysqlEnum("dutyKind", DUTY_KINDS).notNull(),
    staffKey: varchar("staffKey", { length: 160 }).notNull(),
    staffName: varchar("staffName", { length: 160 }).notNull(),
    zoneLabelAr: varchar("zoneLabelAr", { length: 160 }).notNull(),
    adjacentPeriodIndex: int("adjacentPeriodIndex"),
    stageKey: mysqlEnum("stageKey", COMPLEX_STAGE_KEYS).default("primary").notNull(),
    notesAr: varchar("notesAr", { length: 280 }),
    isActive: boolean("isActive").default(true).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgDayActiveIdx: index("timing_duty_org_day_active_idx").on(
      table.organizationId,
      table.dayOfWeek,
      table.isActive,
    ),
    orgStaffIdx: index("timing_duty_org_staff_idx").on(
      table.organizationId,
      table.staffKey,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_duty_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_duty_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingDutyRoster = typeof timingDutyRosters.$inferSelect;
export type InsertTimingDutyRoster = typeof timingDutyRosters.$inferInsert;

// ─── 8. timing_safe_drills (`SAFE-DRILL` + `SAFE-LOG` Linkage) ───────────────

export const timingSafeDrills = mysqlTable(
  "timing_safe_drills",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    drillType: mysqlEnum("drillType", SAFE_DRILL_TYPES)
      .default("fire_evacuation")
      .notNull(),
    status: mysqlEnum("status", SAFE_DRILL_STATUSES).default("active").notNull(),
    assemblyPointAr: varchar("assemblyPointAr", { length: 200 }).notNull(),
    instructionsAr: text("instructionsAr"),
    startedAt: timestamp("startedAt").defaultNow().notNull(),
    completedAt: timestamp("completedAt"),
    durationSeconds: int("durationSeconds"),
    evacuatedCount: int("evacuatedCount"),
    notesAr: text("notesAr"),
    safeLogRecordId: int("safeLogRecordId"),
    triggeredByUserId: int("triggeredByUserId").notNull(),
    completedByUserId: int("completedByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgStatusStartedIdx: index("timing_drill_org_status_started_idx").on(
      table.organizationId,
      table.status,
      table.startedAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_drill_org_fk",
    }).onDelete("cascade"),
    safeLogFk: foreignKey({
      columns: [table.safeLogRecordId],
      foreignColumns: [schoolModuleRecords.id],
      name: "timing_drill_safelog_fk",
    }).onDelete("set null"),
    triggerFk: foreignKey({
      columns: [table.triggeredByUserId],
      foreignColumns: [users.id],
      name: "timing_drill_trigger_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingSafeDrill = typeof timingSafeDrills.$inferSelect;
export type InsertTimingSafeDrill = typeof timingSafeDrills.$inferInsert;

// ─── 9. timing_staff_iqamas (`KS-09` Non-Saudi Staff Masked Tracker) ─────────

export const timingStaffIqamas = mysqlTable(
  "timing_staff_iqamas",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    staffNameAr: varchar("staffNameAr", { length: 160 }).notNull(),
    roleTitleAr: varchar("roleTitleAr", { length: 120 }).notNull(),
    nationalityAr: varchar("nationalityAr", { length: 80 }).notNull(),
    iqamaLast4: varchar("iqamaLast4", { length: 4 }).notNull(),
    expiryDateIso: varchar("expiryDateIso", { length: 10 }).notNull(),
    alertLevel: mysqlEnum("alertLevel", IQAMA_ALERT_LEVELS).default("safe").notNull(),
    status: mysqlEnum("status", IQAMA_STATUSES).default("active").notNull(),
    notesAr: varchar("notesAr", { length: 280 }),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgExpiryIdx: index("timing_iqama_org_expiry_idx").on(
      table.organizationId,
      table.expiryDateIso,
    ),
    orgAlertIdx: index("timing_iqama_org_alert_idx").on(
      table.organizationId,
      table.alertLevel,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_iqama_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_iqama_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingStaffIqama = typeof timingStaffIqamas.$inferSelect;
export type InsertTimingStaffIqama = typeof timingStaffIqamas.$inferInsert;

// ─── 10. timing_staff_polls (`C-06` Staff QR Voting) ─────────────────────────

export const timingStaffPolls = mysqlTable(
  "timing_staff_polls",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    pollToken: varchar("pollToken", { length: 96 }).notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    descriptionAr: text("descriptionAr"),
    category: mysqlEnum("category", STAFF_POLL_CATEGORIES)
      .default("term_plan")
      .notNull(),
    optionsJson: json("optionsJson").$type<StaffPollOption[]>().notNull(),
    status: mysqlEnum("status", STAFF_POLL_STATUSES).default("open").notNull(),
    closesAtIso: varchar("closesAtIso", { length: 32 }),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    tokenUq: uniqueIndex("timing_poll_token_uq").on(table.pollToken),
    orgStatusIdx: index("timing_poll_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_poll_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_poll_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingStaffPoll = typeof timingStaffPolls.$inferSelect;
export type InsertTimingStaffPoll = typeof timingStaffPolls.$inferInsert;

// ─── 11. timing_staff_poll_votes (Duplicate-Vote Barrier) ────────────────────

export const timingStaffPollVotes = mysqlTable(
  "timing_staff_poll_votes",
  {
    id: int("id").autoincrement().primaryKey(),
    pollId: int("pollId").notNull(),
    organizationId: int("organizationId").notNull(),
    optionId: varchar("optionId", { length: 64 }).notNull(),
    voterFingerprintHash: varchar("voterFingerprintHash", { length: 128 }).notNull(),
    noteAr: varchar("noteAr", { length: 280 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    pollFpUq: uniqueIndex("timing_poll_vote_poll_fp_uq").on(
      table.pollId,
      table.voterFingerprintHash,
    ),
    pollOptionIdx: index("timing_poll_vote_poll_option_idx").on(
      table.pollId,
      table.optionId,
    ),
    pollFk: foreignKey({
      columns: [table.pollId],
      foreignColumns: [timingStaffPolls.id],
      name: "timing_poll_vote_poll_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_poll_vote_org_fk",
    }).onDelete("cascade"),
  }),
);

export type TimingStaffPollVote = typeof timingStaffPollVotes.$inferSelect;
export type InsertTimingStaffPollVote = typeof timingStaffPollVotes.$inferInsert;

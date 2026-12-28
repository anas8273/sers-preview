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
  CLASSROOM_SEATING_LAYOUT_MODES,
  EXAM_KINSHIP_RELATIONS,
  EXAM_PROCTOR_ROLES,
  EXAM_SESSION_STATUSES,
  YEAR_ROLLOVER_STATUSES,
  type ClassroomDeskSeat,
  type ClassroomSeatingMetrics,
  type SeatingStudentInput,
  type YearRolloverCarriedOverSnapshot,
  type YearRolloverPreservedArchiveCounts,
} from "../shared/exam-proctor-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";

// ─── 1. exam_sessions ────────────────────────────────────────────────────────

export const examSessions = mysqlTable(
  "exam_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    academicYear: varchar("academicYear", { length: 32 })
      .default("1448هـ")
      .notNull(),
    termLabelAr: varchar("termLabelAr", { length: 64 })
      .default("الفصل الدراسي الثاني")
      .notNull(),
    startDateIso: varchar("startDateIso", { length: 10 }).notNull(),
    endDateIso: varchar("endDateIso", { length: 10 }).notNull(),
    status: mysqlEnum("status", EXAM_SESSION_STATUSES)
      .default("active")
      .notNull(),
    publicLookupToken: varchar("publicLookupToken", { length: 64 }).notNull(),
    publicLookupEnabled: boolean("publicLookupEnabled").default(true).notNull(),
    notesAr: varchar("notesAr", { length: 500 }),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    publicTokenUq: uniqueIndex("exam_session_public_token_uq").on(
      table.publicLookupToken,
    ),
    orgCreatedIdx: index("exam_session_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    orgStatusIdx: index("exam_session_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "exam_session_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "exam_session_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type ExamSession = typeof examSessions.$inferSelect;
export type InsertExamSession = typeof examSessions.$inferInsert;

// ─── 2. exam_committees ──────────────────────────────────────────────────────

export const examCommittees = mysqlTable(
  "exam_committees",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    sessionId: int("sessionId").notNull(),
    committeeNumber: int("committeeNumber").notNull(),
    nameAr: varchar("nameAr", { length: 160 }).notNull(),
    roomLabelAr: varchar("roomLabelAr", { length: 120 }).notNull(),
    floorNumber: int("floorNumber").default(0).notNull(),
    maxSeats: int("maxSeats").default(24).notNull(),
    columnsCount: int("columnsCount").default(3).notNull(),
    proctorsRequired: int("proctorsRequired").default(1).notNull(),
    isSpecialCommittee: boolean("isSpecialCommittee").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    sessionNumUq: uniqueIndex("exam_committee_session_num_uq").on(
      table.sessionId,
      table.committeeNumber,
    ),
    orgSessionIdx: index("exam_committee_org_session_idx").on(
      table.organizationId,
      table.sessionId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "exam_committee_org_fk",
    }).onDelete("cascade"),
    sessionFk: foreignKey({
      columns: [table.sessionId],
      foreignColumns: [examSessions.id],
      name: "exam_committee_session_fk",
    }).onDelete("cascade"),
  }),
);

export type ExamCommittee = typeof examCommittees.$inferSelect;
export type InsertExamCommittee = typeof examCommittees.$inferInsert;

// ─── 3. exam_seat_assignments ────────────────────────────────────────────────

export const examSeatAssignments = mysqlTable(
  "exam_seat_assignments",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    sessionId: int("sessionId").notNull(),
    committeeId: int("committeeId").notNull(),
    studentCode: varchar("studentCode", { length: 64 }).notNull(),
    studentNameAr: varchar("studentNameAr", { length: 160 }).notNull(),
    gradeCode: varchar("gradeCode", { length: 64 }).notNull(),
    gradeLabelAr: varchar("gradeLabelAr", { length: 120 }).notNull(),
    sectionLabelAr: varchar("sectionLabelAr", { length: 64 }),
    seatNumber: varchar("seatNumber", { length: 32 }).notNull(),
    rowIndex: int("rowIndex").notNull(),
    columnIndex: int("columnIndex").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    sessionSeatUq: uniqueIndex("exam_seat_session_seat_uq").on(
      table.sessionId,
      table.seatNumber,
    ),
    sessionStudentUq: uniqueIndex("exam_seat_session_student_uq").on(
      table.sessionId,
      table.studentCode,
    ),
    orgSessionIdx: index("exam_seat_org_session_idx").on(
      table.organizationId,
      table.sessionId,
    ),
    committeeGridIdx: index("exam_seat_committee_grid_idx").on(
      table.committeeId,
      table.rowIndex,
      table.columnIndex,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "exam_seat_org_fk",
    }).onDelete("cascade"),
    sessionFk: foreignKey({
      columns: [table.sessionId],
      foreignColumns: [examSessions.id],
      name: "exam_seat_session_fk",
    }).onDelete("cascade"),
    committeeFk: foreignKey({
      columns: [table.committeeId],
      foreignColumns: [examCommittees.id],
      name: "exam_seat_committee_fk",
    }).onDelete("cascade"),
  }),
);

export type ExamSeatAssignment = typeof examSeatAssignments.$inferSelect;
export type InsertExamSeatAssignment = typeof examSeatAssignments.$inferInsert;

// ─── 4. exam_proctor_assignments ─────────────────────────────────────────────

export const examProctorAssignments = mysqlTable(
  "exam_proctor_assignments",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    sessionId: int("sessionId").notNull(),
    committeeId: int("committeeId").notNull(),
    examDateIso: varchar("examDateIso", { length: 10 }).notNull(),
    periodIndex: int("periodIndex").notNull(),
    subjectNameAr: varchar("subjectNameAr", { length: 160 }).notNull(),
    proctorKey: varchar("proctorKey", { length: 128 }).notNull(),
    proctorNameAr: varchar("proctorNameAr", { length: 160 }).notNull(),
    proctorSubjectsJson: json("proctorSubjectsJson")
      .$type<string[]>()
      .notNull(),
    role: mysqlEnum("role", EXAM_PROCTOR_ROLES).default("proctor").notNull(),
    assignedByUserId: int("assignedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    sessionDatePeriodProctorUq: uniqueIndex("exam_proctor_session_slot_uq").on(
      table.sessionId,
      table.examDateIso,
      table.periodIndex,
      table.proctorKey,
    ),
    orgSessionIdx: index("exam_proctor_org_session_idx").on(
      table.organizationId,
      table.sessionId,
    ),
    committeeSlotIdx: index("exam_proctor_committee_slot_idx").on(
      table.committeeId,
      table.examDateIso,
      table.periodIndex,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "exam_proctor_org_fk",
    }).onDelete("cascade"),
    sessionFk: foreignKey({
      columns: [table.sessionId],
      foreignColumns: [examSessions.id],
      name: "exam_proctor_session_fk",
    }).onDelete("cascade"),
    committeeFk: foreignKey({
      columns: [table.committeeId],
      foreignColumns: [examCommittees.id],
      name: "exam_proctor_committee_fk",
    }).onDelete("cascade"),
    assignerFk: foreignKey({
      columns: [table.assignedByUserId],
      foreignColumns: [users.id],
      name: "exam_proctor_assigner_fk",
    }).onDelete("restrict"),
  }),
);

export type ExamProctorAssignment = typeof examProctorAssignments.$inferSelect;
export type InsertExamProctorAssignment =
  typeof examProctorAssignments.$inferInsert;

// ─── 5. exam_kinship_declarations (2026 Saudi MoE Prohibition) ───────────────

export const examKinshipDeclarations = mysqlTable(
  "exam_kinship_declarations",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    sessionId: int("sessionId"),
    proctorKey: varchar("proctorKey", { length: 128 }).notNull(),
    proctorNameAr: varchar("proctorNameAr", { length: 160 }).notNull(),
    studentCode: varchar("studentCode", { length: 64 }).notNull(),
    studentNameAr: varchar("studentNameAr", { length: 160 }).notNull(),
    relationCode: mysqlEnum("relationCode", EXAM_KINSHIP_RELATIONS)
      .default("sibling")
      .notNull(),
    notesAr: varchar("notesAr", { length: 280 }),
    isActive: boolean("isActive").default(true).notNull(),
    declaredByUserId: int("declaredByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgActiveIdx: index("exam_kinship_org_active_idx").on(
      table.organizationId,
      table.isActive,
    ),
    orgProctorStudentIdx: index("exam_kinship_org_proctor_student_idx").on(
      table.organizationId,
      table.proctorKey,
      table.studentCode,
    ),
    sessionIdx: index("exam_kinship_session_idx").on(table.sessionId),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "exam_kinship_org_fk",
    }).onDelete("cascade"),
    sessionFk: foreignKey({
      columns: [table.sessionId],
      foreignColumns: [examSessions.id],
      name: "exam_kinship_session_fk",
    }).onDelete("cascade"),
    declarerFk: foreignKey({
      columns: [table.declaredByUserId],
      foreignColumns: [users.id],
      name: "exam_kinship_declarer_fk",
    }).onDelete("restrict"),
  }),
);

export type ExamKinshipDeclaration =
  typeof examKinshipDeclarations.$inferSelect;
export type InsertExamKinshipDeclaration =
  typeof examKinshipDeclarations.$inferInsert;

// ─── 6. classroom_seating_plans (M-04 Smart Classroom Seating) ───────────────

export const classroomSeatingPlans = mysqlTable(
  "classroom_seating_plans",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId"),
    ownerUserId: int("ownerUserId").notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    classNameAr: varchar("classNameAr", { length: 120 }).notNull(),
    academicYear: varchar("academicYear", { length: 32 })
      .default("1448هـ")
      .notNull(),
    layoutMode: mysqlEnum("layoutMode", CLASSROOM_SEATING_LAYOUT_MODES)
      .default("rows")
      .notNull(),
    rowsCount: int("rowsCount").default(4).notNull(),
    colsCount: int("colsCount").default(6).notNull(),
    studentsJson: json("studentsJson")
      .$type<SeatingStudentInput[]>()
      .notNull(),
    separationPairsJson: json("separationPairsJson")
      .$type<[string, string][]>()
      .notNull(),
    seatsJson: json("seatsJson").$type<ClassroomDeskSeat[]>().notNull(),
    metricsJson: json("metricsJson").$type<ClassroomSeatingMetrics | null>(),
    notesAr: varchar("notesAr", { length: 500 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    ownerUpdatedIdx: index("seating_plan_owner_updated_idx").on(
      table.ownerUserId,
      table.updatedAt,
    ),
    orgUpdatedIdx: index("seating_plan_org_updated_idx").on(
      table.organizationId,
      table.updatedAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "seating_plan_org_fk",
    }).onDelete("cascade"),
    ownerFk: foreignKey({
      columns: [table.ownerUserId],
      foreignColumns: [users.id],
      name: "seating_plan_owner_fk",
    }).onDelete("cascade"),
  }),
);

export type ClassroomSeatingPlan = typeof classroomSeatingPlans.$inferSelect;
export type InsertClassroomSeatingPlan =
  typeof classroomSeatingPlans.$inferInsert;

// ─── 7. academic_year_rollovers (M-06 Non-Destructive Rollover Archive) ──────

export const academicYearRollovers = mysqlTable(
  "academic_year_rollovers",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    sourceAcademicYear: varchar("sourceAcademicYear", { length: 32 }).notNull(),
    targetAcademicYear: varchar("targetAcademicYear", { length: 32 }).notNull(),
    status: mysqlEnum("status", YEAR_ROLLOVER_STATUSES)
      .default("completed")
      .notNull(),
    executedByUserId: int("executedByUserId").notNull(),
    confirmationPhraseHash: varchar("confirmationPhraseHash", {
      length: 64,
    }).notNull(),
    resetOperationalDrafts: boolean("resetOperationalDrafts")
      .default(false)
      .notNull(),
    preservedArchiveCountsJson: json("preservedArchiveCountsJson")
      .$type<YearRolloverPreservedArchiveCounts>()
      .notNull(),
    carriedOverSnapshotJson: json("carriedOverSnapshotJson")
      .$type<YearRolloverCarriedOverSnapshot>()
      .notNull(),
    integrityHashSha256: varchar("integrityHashSha256", {
      length: 64,
    }).notNull(),
    receiptCode: varchar("receiptCode", { length: 32 }).notNull(),
    notesAr: varchar("notesAr", { length: 500 }),
    executedAt: timestamp("executedAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgSrcTgtUq: uniqueIndex("year_rollover_org_src_tgt_uq").on(
      table.organizationId,
      table.sourceAcademicYear,
      table.targetAcademicYear,
    ),
    receiptUq: uniqueIndex("year_rollover_receipt_uq").on(table.receiptCode),
    orgExecIdx: index("year_rollover_org_exec_idx").on(
      table.organizationId,
      table.executedAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "year_rollover_org_fk",
    }).onDelete("cascade"),
    actorFk: foreignKey({
      columns: [table.executedByUserId],
      foreignColumns: [users.id],
      name: "year_rollover_actor_fk",
    }).onDelete("restrict"),
  }),
);

export type AcademicYearRollover = typeof academicYearRollovers.$inferSelect;
export type InsertAcademicYearRollover =
  typeof academicYearRollovers.$inferInsert;

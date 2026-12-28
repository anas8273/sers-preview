import {
  boolean,
  foreignKey,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { academicYears, organizations } from "./domain-core";
import { users } from "./schema";

export const CALENDAR_REGIONS = [
  "western_makkah_madinah_jeddah_taif",
  "general_kingdom",
] as const;

export const SCHOOL_ACADEMIC_YEAR_STATUSES = [
  "planned",
  "active",
  "archived",
] as const;

export const SCHOOL_STAGES = [
  "kg",
  "primary",
  "intermediate",
  "secondary",
] as const;

export const SCHOOL_GENDER_MODES = [
  "boys",
  "girls",
  "early_childhood",
] as const;

export const STUDENT_ENROLLMENT_STATUSES = [
  "active",
  "absent_chronic",
  "withdrawn",
  "exempt",
] as const;

// ─── 1. School Academic Years (v8 School Spine) ───────────────────────────────
// Non-destructively extends the legacy `academic_years` table in `drizzle/domain-core.ts`
// (preserving all 7 existing FK references and historical cycles) with Saudi Hijri labels,
// dual regional calendar tracks (`M-10`), and per-school moon-sighting day offsets.
export const schoolAcademicYears = mysqlTable(
  "school_academic_years",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    coreAcademicYearId: int("coreAcademicYearId"),
    hijriLabel: varchar("hijriLabel", { length: 64 }).notNull(),
    gregorianStart: varchar("gregorianStart", { length: 10 }).notNull(),
    gregorianEnd: varchar("gregorianEnd", { length: 10 }).notNull(),
    calendarRegion: mysqlEnum("calendarRegion", CALENDAR_REGIONS)
      .default("general_kingdom")
      .notNull(),
    hijriDayOffset: int("hijriDayOffset").default(0).notNull(),
    isCurrent: boolean("isCurrent").default(false).notNull(),
    status: mysqlEnum("status", SCHOOL_ACADEMIC_YEAR_STATUSES)
      .default("active")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgHijriUnique: uniqueIndex("school_acad_years_org_hijri_uq").on(
      table.organizationId,
      table.hijriLabel,
    ),
    orgCurrentStatusIdx: index("school_acad_years_org_cur_stat_idx").on(
      table.organizationId,
      table.isCurrent,
      table.status,
    ),
    regionStatusIdx: index("school_acad_years_region_stat_idx").on(
      table.calendarRegion,
      table.status,
    ),
    coreYearIdx: index("school_acad_years_core_year_idx").on(
      table.coreAcademicYearId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "school_acad_years_org_fk",
    }).onDelete("cascade"),
    coreYearFk: foreignKey({
      columns: [table.coreAcademicYearId],
      foreignColumns: [academicYears.id],
      name: "school_acad_years_core_fk",
    }).onDelete("set null"),
  }),
);

export type SchoolAcademicYear = typeof schoolAcademicYears.$inferSelect;
export type InsertSchoolAcademicYear = typeof schoolAcademicYears.$inferInsert;

// ─── 2. School Sections (Classes / Tracks / Homeroom Ownership) ───────────────
export const schoolSections = mysqlTable(
  "school_sections",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    academicYearId: int("academicYearId").notNull(),
    stage: mysqlEnum("stage", SCHOOL_STAGES).notNull(),
    gradeCode: varchar("gradeCode", { length: 32 }).notNull(),
    sectionName: varchar("sectionName", { length: 64 }).notNull(),
    trackType: varchar("trackType", { length: 64 }),
    genderMode: mysqlEnum("genderMode", SCHOOL_GENDER_MODES)
      .default("boys")
      .notNull(),
    homeroomTeacherUserId: int("homeroomTeacherUserId"),
    capacity: int("capacity").default(30).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgYearGradeSectionUnique: uniqueIndex("school_sec_org_yr_grd_sec_uq").on(
      table.organizationId,
      table.academicYearId,
      table.stage,
      table.gradeCode,
      table.sectionName,
    ),
    orgYearStageIdx: index("school_sec_org_yr_stage_idx").on(
      table.organizationId,
      table.academicYearId,
      table.stage,
    ),
    homeroomTeacherIdx: index("school_sec_homeroom_user_idx").on(
      table.homeroomTeacherUserId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "school_sec_org_fk",
    }).onDelete("cascade"),
    academicYearFk: foreignKey({
      columns: [table.academicYearId],
      foreignColumns: [schoolAcademicYears.id],
      name: "school_sec_acad_yr_fk",
    }).onDelete("cascade"),
    homeroomTeacherFk: foreignKey({
      columns: [table.homeroomTeacherUserId],
      foreignColumns: [users.id],
      name: "school_sec_homeroom_usr_fk",
    }).onDelete("set null"),
  }),
);

export type SchoolSection = typeof schoolSections.$inferSelect;
export type InsertSchoolSection = typeof schoolSections.$inferInsert;

// ─── 3. Student Rosters (PDPL Pseudonymous Spine & Preventive Flags) ──────────
// Stores strictly pseudonymous `studentCode`, SHA-256 `guardianPhoneHash`, and
// non-diagnostic preventive flags (`hasMedicalFlag`, `hasSpecialEdFlag`) — zero raw
// medical diagnoses or Saudi National IDs.
export const studentRosters = mysqlTable(
  "student_rosters",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    academicYearId: int("academicYearId").notNull(),
    sectionId: int("sectionId"),
    studentCode: varchar("studentCode", { length: 64 }).notNull(),
    displayNameAr: varchar("displayNameAr", { length: 191 }).notNull(),
    guardianPhoneHash: varchar("guardianPhoneHash", { length: 64 }),
    enrollmentStatus: mysqlEnum("enrollmentStatus", STUDENT_ENROLLMENT_STATUSES)
      .default("active")
      .notNull(),
    hasMedicalFlag: boolean("hasMedicalFlag").default(false).notNull(),
    hasSpecialEdFlag: boolean("hasSpecialEdFlag").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgYearStudentCodeUnique: uniqueIndex("student_rosters_org_yr_code_uq").on(
      table.organizationId,
      table.academicYearId,
      table.studentCode,
    ),
    orgSectionStatusIdx: index("student_rosters_org_sec_stat_idx").on(
      table.organizationId,
      table.sectionId,
      table.enrollmentStatus,
    ),
    orgFlagsIdx: index("student_rosters_org_flags_idx").on(
      table.organizationId,
      table.hasMedicalFlag,
      table.hasSpecialEdFlag,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "student_rosters_org_fk",
    }).onDelete("cascade"),
    academicYearFk: foreignKey({
      columns: [table.academicYearId],
      foreignColumns: [schoolAcademicYears.id],
      name: "student_rosters_acad_yr_fk",
    }).onDelete("cascade"),
    sectionFk: foreignKey({
      columns: [table.sectionId],
      foreignColumns: [schoolSections.id],
      name: "student_rosters_section_fk",
    }).onDelete("set null"),
  }),
);

export type StudentRoster = typeof studentRosters.$inferSelect;
export type InsertStudentRoster = typeof studentRosters.$inferInsert;

// ─── 4. Staff Assignments (18 Canonical Roles + Role Pack + Deputy Delegation) ─
// Intentionally allows multiple concurrent roles per educator within one academic year
// (e.g., `teacher-general` + `gifted-coordinator`, or temporary deputy delegation).
export const staffAssignments = mysqlTable(
  "staff_assignments",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    academicYearId: int("academicYearId").notNull(),
    userId: int("userId").notNull(),
    canonicalRoleId: varchar("canonicalRoleId", { length: 64 }).notNull(),
    rolePackId: varchar("rolePackId", { length: 64 }).notNull(),
    subjectName: varchar("subjectName", { length: 128 }),
    weeklyQuotaPeriods: int("weeklyQuotaPeriods").default(0).notNull(),
    isDeputyDelegated: boolean("isDeputyDelegated").default(false).notNull(),
    delegationExpiresAt: timestamp("delegationExpiresAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgYearUserIdx: index("staff_assign_org_yr_user_idx").on(
      table.organizationId,
      table.academicYearId,
      table.userId,
    ),
    orgRolePackIdx: index("staff_assign_org_role_pack_idx").on(
      table.organizationId,
      table.canonicalRoleId,
      table.rolePackId,
    ),
    deputyExpiryIdx: index("staff_assign_deputy_exp_idx").on(
      table.organizationId,
      table.isDeputyDelegated,
      table.delegationExpiresAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "staff_assign_org_fk",
    }).onDelete("cascade"),
    academicYearFk: foreignKey({
      columns: [table.academicYearId],
      foreignColumns: [schoolAcademicYears.id],
      name: "staff_assign_acad_yr_fk",
    }).onDelete("cascade"),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "staff_assign_usr_fk",
    }).onDelete("cascade"),
  }),
);

export type StaffAssignment = typeof staffAssignments.$inferSelect;
export type InsertStaffAssignment = typeof staffAssignments.$inferInsert;

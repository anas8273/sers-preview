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
  OMR_ALLOWED_ASSESSMENT_TYPES,
  OMR_DIAGNOSTIC_PHASES,
  OMR_ESSAY_DRAFT_STATUSES,
  OMR_SHEET_LAYOUTS,
  OMR_SUBMISSION_STATUSES,
  type OmrEssayCriterionScore,
  type OmrEssayRubricCriterion,
  type OmrHitlOverride,
  type OmrQuestionKey,
  type OmrScannedQuestionAnswer,
} from "../shared/omr-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";
import { diagnosticPairs } from "./school-modules";

// ─── v8.1-S6: SERS-OMR Assessments (Saudi 2025 Exam Guide Non-Summative Only) ─
// Notice: `official_final_exam` is intentionally excluded from the DB enum AND
// hard-rejected with HTTP 403 FORBIDDEN at the API layer.

export const omrAssessments = mysqlTable(
  "omr_assessments",
  {
    id: int("id").autoincrement().primaryKey(),
    creatorUserId: int("creatorUserId").notNull(),
    organizationId: int("organizationId"),
    title: varchar("title", { length: 200 }).notNull(),
    subject: varchar("subject", { length: 120 }),
    grade: varchar("grade", { length: 120 }),
    assessmentType: mysqlEnum("assessmentType", OMR_ALLOWED_ASSESSMENT_TYPES).notNull(),
    sheetLayout: mysqlEnum("sheetLayout", OMR_SHEET_LAYOUTS)
      .default("a4_30_rtl")
      .notNull(),
    questionCount: int("questionCount").notNull(),
    choiceCount: int("choiceCount").default(4).notNull(),
    formCode: varchar("formCode", { length: 8 }).default("A").notNull(),
    passThresholdPercent: int("passThresholdPercent").default(60).notNull(),
    answerKeyJson: json("answerKeyJson").$type<OmrQuestionKey[]>().notNull(),
    keyVersion: int("keyVersion").default(1).notNull(),
    diagnosticPairId: int("diagnosticPairId"),
    diagnosticPhase: mysqlEnum("diagnosticPhase", OMR_DIAGNOSTIC_PHASES),
    deletedAt: timestamp("deletedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    creatorUpdatedIdx: index("omr_assess_creator_updated_idx").on(
      table.creatorUserId,
      table.updatedAt,
    ),
    orgUpdatedIdx: index("omr_assess_org_updated_idx").on(
      table.organizationId,
      table.updatedAt,
    ),
    diagPairIdx: index("omr_assess_diag_pair_idx").on(table.diagnosticPairId),
    creatorFk: foreignKey({
      columns: [table.creatorUserId],
      foreignColumns: [users.id],
      name: "omr_assess_creator_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "omr_assess_org_fk",
    }).onDelete("set null"),
    diagPairFk: foreignKey({
      columns: [table.diagnosticPairId],
      foreignColumns: [diagnosticPairs.id],
      name: "omr_assess_diag_pair_fk",
    }).onDelete("set null"),
  }),
);

export type OmrAssessment = typeof omrAssessments.$inferSelect;
export type InsertOmrAssessment = typeof omrAssessments.$inferInsert;

// ─── v8.1-S6: SERS-OMR Scan Submissions (Zero Cloud Sheet Images — JSON Only) ─

export const omrScanSubmissions = mysqlTable(
  "omr_scan_submissions",
  {
    id: int("id").autoincrement().primaryKey(),
    assessmentId: int("assessmentId").notNull(),
    creatorUserId: int("creatorUserId").notNull(),
    organizationId: int("organizationId"),
    studentCode: varchar("studentCode", { length: 64 }).notNull(),
    studentName: varchar("studentName", { length: 160 }),
    formCode: varchar("formCode", { length: 8 }).default("A").notNull(),
    sheetNonce: varchar("sheetNonce", { length: 64 }),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    rawAnswersJson: json("rawAnswersJson").$type<OmrScannedQuestionAnswer[]>().notNull(),
    teacherOverridesJson: json("teacherOverridesJson").$type<OmrHitlOverride[]>().notNull(),
    flaggedQuestionsJson: json("flaggedQuestionsJson").$type<number[]>().notNull(),
    meanConfidenceMilli: int("meanConfidenceMilli").default(1000).notNull(),
    earnedPointsMilli: int("earnedPointsMilli").default(0).notNull(),
    maxPointsMilli: int("maxPointsMilli").default(0).notNull(),
    percentageBasisPoints: int("percentageBasisPoints").default(0).notNull(),
    gradedKeyVersion: int("gradedKeyVersion").default(1).notNull(),
    status: mysqlEnum("status", OMR_SUBMISSION_STATUSES).default("verified").notNull(),
    scannedAt: timestamp("scannedAt").defaultNow().notNull(),
    verifiedByUserId: int("verifiedByUserId"),
    verifiedAt: timestamp("verifiedAt"),
    regradedAt: timestamp("regradedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    assessStudentUq: uniqueIndex("omr_sub_assess_student_uq").on(
      table.assessmentId,
      table.studentCode,
    ),
    assessIdempUq: uniqueIndex("omr_sub_assess_idemp_uq").on(
      table.assessmentId,
      table.idempotencyKey,
    ),
    assessStatusIdx: index("omr_sub_assess_status_idx").on(
      table.assessmentId,
      table.status,
    ),
    creatorUpdatedIdx: index("omr_sub_creator_updated_idx").on(
      table.creatorUserId,
      table.updatedAt,
    ),
    assessFk: foreignKey({
      columns: [table.assessmentId],
      foreignColumns: [omrAssessments.id],
      name: "omr_sub_assess_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.creatorUserId],
      foreignColumns: [users.id],
      name: "omr_sub_creator_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "omr_sub_org_fk",
    }).onDelete("set null"),
    verifiedByFk: foreignKey({
      columns: [table.verifiedByUserId],
      foreignColumns: [users.id],
      name: "omr_sub_verified_by_fk",
    }).onDelete("set null"),
  }),
);

export type OmrScanSubmission = typeof omrScanSubmissions.$inferSelect;
export type InsertOmrScanSubmission = typeof omrScanSubmissions.$inferInsert;

// ─── v8.1-S6: C-12 Essay Grading Assist Drafts (Mandatory Teacher Confirm) ───

export const OMR_ESSAY_SOURCES = ["ai_router_2026", "deterministic_local"] as const;

export const omrEssayDrafts = mysqlTable(
  "omr_essay_drafts",
  {
    id: int("id").autoincrement().primaryKey(),
    assessmentId: int("assessmentId").notNull(),
    submissionId: int("submissionId"),
    creatorUserId: int("creatorUserId").notNull(),
    studentCode: varchar("studentCode", { length: 64 }).notNull(),
    questionNumber: int("questionNumber").notNull(),
    questionPromptAr: text("questionPromptAr").notNull(),
    studentResponseText: text("studentResponseText").notNull(),
    rubricJson: json("rubricJson").$type<OmrEssayRubricCriterion[]>().notNull(),
    criterionScoresJson: json("criterionScoresJson")
      .$type<OmrEssayCriterionScore[]>()
      .notNull(),
    suggestedScoreMilli: int("suggestedScoreMilli").default(0).notNull(),
    maxScoreMilli: int("maxScoreMilli").default(0).notNull(),
    finalScoreMilli: int("finalScoreMilli"),
    feedbackAr: text("feedbackAr").notNull(),
    teacherNoteAr: text("teacherNoteAr"),
    source: mysqlEnum("source", OMR_ESSAY_SOURCES)
      .default("deterministic_local")
      .notNull(),
    status: mysqlEnum("status", OMR_ESSAY_DRAFT_STATUSES)
      .default("draft_unconfirmed")
      .notNull(),
    teacherConfirmed: boolean("teacherConfirmed").default(false).notNull(),
    confirmedByUserId: int("confirmedByUserId"),
    confirmedAt: timestamp("confirmedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    assessQuestionIdx: index("omr_essay_assess_q_idx").on(
      table.assessmentId,
      table.questionNumber,
    ),
    creatorStatusIdx: index("omr_essay_creator_status_idx").on(
      table.creatorUserId,
      table.status,
    ),
    assessFk: foreignKey({
      columns: [table.assessmentId],
      foreignColumns: [omrAssessments.id],
      name: "omr_essay_assess_fk",
    }).onDelete("cascade"),
    submissionFk: foreignKey({
      columns: [table.submissionId],
      foreignColumns: [omrScanSubmissions.id],
      name: "omr_essay_sub_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.creatorUserId],
      foreignColumns: [users.id],
      name: "omr_essay_creator_fk",
    }).onDelete("cascade"),
    confirmedByFk: foreignKey({
      columns: [table.confirmedByUserId],
      foreignColumns: [users.id],
      name: "omr_essay_confirmed_by_fk",
    }).onDelete("set null"),
  }),
);

export type OmrEssayDraft = typeof omrEssayDrafts.$inferSelect;
export type InsertOmrEssayDraft = typeof omrEssayDrafts.$inferInsert;

// ─── v8.1-S6: M-11 Qudrat & Tahsili Study Plans ──────────────────────────────

export const qudratStudyPlans = mysqlTable(
  "qudrat_study_plans",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    track: varchar("track", { length: 32 }).notNull(),
    studentLabel: varchar("studentLabel", { length: 120 }),
    schoolName: varchar("schoolName", { length: 160 }),
    baselineScore: int("baselineScore").notNull(),
    targetScore: int("targetScore").notNull(),
    weeklyHours: int("weeklyHours").notNull(),
    durationWeeks: int("durationWeeks").notNull(),
    planJson: json("planJson").$type<Record<string, unknown>>().notNull(),
    completedMilestonesJson: json("completedMilestonesJson").$type<string[]>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userUpdatedIdx: index("qudrat_plans_user_updated_idx").on(
      table.userId,
      table.updatedAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "qudrat_plans_user_fk",
    }).onDelete("cascade"),
  }),
);

export type QudratStudyPlan = typeof qudratStudyPlans.$inferSelect;
export type InsertQudratStudyPlan = typeof qudratStudyPlans.$inferInsert;

// ─── v8.1-S6: M-14 Classroom Toolkit Presets ─────────────────────────────────

export const classToolPresets = mysqlTable(
  "class_tool_presets",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    className: varchar("className", { length: 120 }),
    toolKind: varchar("toolKind", { length: 32 }).notNull(),
    payloadJson: json("payloadJson").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userKindUpdatedIdx: index("class_presets_user_kind_idx").on(
      table.userId,
      table.toolKind,
      table.updatedAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "class_presets_user_fk",
    }).onDelete("cascade"),
  }),
);

export type ClassToolPreset = typeof classToolPresets.$inferSelect;
export type InsertClassToolPreset = typeof classToolPresets.$inferInsert;

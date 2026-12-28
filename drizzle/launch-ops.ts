import {
  boolean,
  foreignKey,
  index,
  int,
  json,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import {
  CLASSROOM_VISIT_APPEAL_STATUSES,
  CLASSROOM_VISIT_STATUSES,
  CLASSROOM_VISIT_TYPES,
  LEGACY_PDF_AUDIT_SOURCE_KINDS,
  LEGACY_PDF_READINESS_TIERS,
  PAPERLESS_TOOL_KINDS_10,
  PARENT_ABSENCE_EXCUSE_CATEGORIES,
  PARENT_ABSENCE_EXCUSE_STATUSES,
  PARENT_DISCLOSURE_PACKET_STATUSES,
  REVIEWER_PORTAL_KINDS,
  REVIEWER_PORTAL_STATUSES,
  VISIT_SIMULATION_AI_MODES,
  VISIT_SIMULATION_TRACKS,
  type AbsenceExcuseAttachmentMeta,
} from "../shared/launch-ops-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";
import { schoolStudentAliases } from "./school-health";

// ─── 1. parent_disclosure_packets (Privacy Wall & 10 Paperless Tools `KS-06`) ─

export const parentDisclosurePackets = mysqlTable(
  "parent_disclosure_packets",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId"),
    studentAliasLabel: varchar("studentAliasLabel", { length: 120 }).notNull(),
    gradeSectionLabel: varchar("gradeSectionLabel", { length: 80 }),
    toolKind: mysqlEnum("toolKind", PAPERLESS_TOOL_KINDS_10).notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    /** Strictly approved parent-facing summary — ZERO raw medical diagnosis (`LOG-05, 07, 26`) */
    approvedParentSummaryAr: text("approvedParentSummaryAr").notNull(),
    actionDateIso: varchar("actionDateIso", { length: 16 }).notNull(),
    actionToken: varchar("actionToken", { length: 96 }).notNull(),
    verifyCode12: varchar("verifyCode12", { length: 16 }).notNull(),
    status: mysqlEnum("status", PARENT_DISCLOSURE_PACKET_STATUSES)
      .default("pending")
      .notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    signedByName: varchar("signedByName", { length: 160 }),
    guardianRelationAr: varchar("guardianRelationAr", { length: 60 }),
    guardianNoteAr: text("guardianNoteAr"),
    signatureSvg: mediumtext("signatureSvg"),
    signatureSvgHash: varchar("signatureSvgHash", { length: 64 }),
    signedAt: timestamp("signedAt"),
    revokedAt: timestamp("revokedAt"),
    revokedByUserId: int("revokedByUserId"),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    actionTokenUq: uniqueIndex("parent_pkt_token_uq").on(table.actionToken),
    verifyCodeUq: uniqueIndex("parent_pkt_verify_uq").on(table.verifyCode12),
    orgStatusIdx: index("parent_pkt_org_status_idx").on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    orgToolIdx: index("parent_pkt_org_tool_idx").on(
      table.organizationId,
      table.toolKind,
    ),
    studentAliasIdx: index("parent_pkt_student_alias_idx").on(
      table.studentAliasId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "parent_pkt_org_fk",
    }).onDelete("cascade"),
    studentAliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "parent_pkt_stu_alias_fk",
    }).onDelete("set null"),
    revokerFk: foreignKey({
      columns: [table.revokedByUserId],
      foreignColumns: [users.id],
      name: "parent_pkt_revoker_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "parent_pkt_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type ParentDisclosurePacket = typeof parentDisclosurePackets.$inferSelect;
export type InsertParentDisclosurePacket =
  typeof parentDisclosurePackets.$inferInsert;

// ─── 2. parent_absence_excuses (Guardian Digital Absence Excuse Inbox) ───────

export const parentAbsenceExcuses = mysqlTable(
  "parent_absence_excuses",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    packetId: int("packetId").notNull(),
    studentAliasId: int("studentAliasId"),
    studentAliasLabel: varchar("studentAliasLabel", { length: 120 }).notNull(),
    excuseCategory: mysqlEnum(
      "excuseCategory",
      PARENT_ABSENCE_EXCUSE_CATEGORIES,
    ).notNull(),
    absenceDateIso: varchar("absenceDateIso", { length: 16 }).notNull(),
    guardianName: varchar("guardianName", { length: 160 }).notNull(),
    guardianNoteAr: text("guardianNoteAr").notNull(),
    attachmentMetaJson: json("attachmentMetaJson").$type<
      AbsenceExcuseAttachmentMeta | null
    >(),
    status: mysqlEnum("status", PARENT_ABSENCE_EXCUSE_STATUSES)
      .default("pending")
      .notNull(),
    reviewedByUserId: int("reviewedByUserId"),
    reviewNoteAr: text("reviewNoteAr"),
    reviewedAt: timestamp("reviewedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgStatusDateIdx: index("parent_excuse_org_status_idx").on(
      table.organizationId,
      table.status,
      table.absenceDateIso,
    ),
    packetIdx: index("parent_excuse_pkt_idx").on(table.packetId),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "parent_excuse_org_fk",
    }).onDelete("cascade"),
    packetFk: foreignKey({
      columns: [table.packetId],
      foreignColumns: [parentDisclosurePackets.id],
      name: "parent_excuse_pkt_fk",
    }).onDelete("cascade"),
    studentAliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "parent_excuse_stu_alias_fk",
    }).onDelete("set null"),
    reviewerFk: foreignKey({
      columns: [table.reviewedByUserId],
      foreignColumns: [users.id],
      name: "parent_excuse_reviewer_fk",
    }).onDelete("set null"),
  }),
);

export type ParentAbsenceExcuse = typeof parentAbsenceExcuses.$inferSelect;
export type InsertParentAbsenceExcuse =
  typeof parentAbsenceExcuses.$inferInsert;

// ─── 3. visit_simulation_runs (AI ETEC Visit Day Simulation `KS-08`) ─────────

export const visitSimulationRuns = mysqlTable(
  "visit_simulation_runs",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    trackKey: mysqlEnum("trackKey", VISIT_SIMULATION_TRACKS)
      .default("public_49")
      .notNull(),
    overallScore100: int("overallScore100").default(0).notNull(),
    etecLevel: int("etecLevel").default(1).notNull(),
    etecLevelLabelAr: varchar("etecLevelLabelAr", { length: 64 }).notNull(),
    compliance8Score: int("compliance8Score").default(0).notNull(),
    readinessSnapshotJson: json("readinessSnapshotJson")
      .$type<Record<string, unknown>>()
      .notNull(),
    interviewQaJson: json("interviewQaJson")
      .$type<Array<Record<string, unknown>>>()
      .notNull(),
    redFlagsJson: json("redFlagsJson")
      .$type<Array<Record<string, unknown>>>()
      .notNull(),
    actionPlan7DaysJson: json("actionPlan7DaysJson")
      .$type<Array<Record<string, unknown>>>()
      .notNull(),
    aiEngineMode: mysqlEnum("aiEngineMode", VISIT_SIMULATION_AI_MODES)
      .default("deterministic_fallback")
      .notNull(),
    aiModelUsed: varchar("aiModelUsed", { length: 96 }),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgCreatedIdx: index("visit_sim_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "visit_sim_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "visit_sim_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type VisitSimulationRun = typeof visitSimulationRuns.$inferSelect;
export type InsertVisitSimulationRun = typeof visitSimulationRuns.$inferInsert;

// ─── 4. reviewer_portal_tokens (ETEC Evaluator & Free Supervisor Portals) ────

export const reviewerPortalTokens = mysqlTable(
  "reviewer_portal_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    portalKind: mysqlEnum("portalKind", REVIEWER_PORTAL_KINDS).notNull(),
    token: varchar("token", { length: 96 }).notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    reviewerNameAr: varchar("reviewerNameAr", { length: 160 }),
    reviewerAffiliationAr: varchar("reviewerAffiliationAr", { length: 200 }),
    allowedBookletCodesJson: json("allowedBookletCodesJson").$type<string[]>(),
    status: mysqlEnum("status", REVIEWER_PORTAL_STATUSES)
      .default("active")
      .notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    revokedAt: timestamp("revokedAt"),
    revokedByUserId: int("revokedByUserId"),
    accessCount: int("accessCount").default(0).notNull(),
    lastAccessedAt: timestamp("lastAccessedAt"),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    tokenUq: uniqueIndex("rev_portal_token_uq").on(table.token),
    orgKindStatusIdx: index("rev_portal_org_kind_stat_idx").on(
      table.organizationId,
      table.portalKind,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "rev_portal_org_fk",
    }).onDelete("cascade"),
    revokerFk: foreignKey({
      columns: [table.revokedByUserId],
      foreignColumns: [users.id],
      name: "rev_portal_revoker_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "rev_portal_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type ReviewerPortalToken = typeof reviewerPortalTokens.$inferSelect;
export type InsertReviewerPortalToken =
  typeof reviewerPortalTokens.$inferInsert;

// ─── 5. classroom_visit_observations (25-Criteria Observation Form `C-07`) ───

export const classroomVisitObservations = mysqlTable(
  "classroom_visit_observations",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    teacherUserId: int("teacherUserId").notNull(),
    observerUserId: int("observerUserId").notNull(),
    teacherNameAr: varchar("teacherNameAr", { length: 160 }).notNull(),
    observerNameAr: varchar("observerNameAr", { length: 160 }).notNull(),
    subjectAr: varchar("subjectAr", { length: 120 }).notNull(),
    gradeLabelAr: varchar("gradeLabelAr", { length: 120 }).notNull(),
    lessonTitleAr: varchar("lessonTitleAr", { length: 240 }).notNull(),
    visitDateIso: varchar("visitDateIso", { length: 16 }).notNull(),
    periodIndex: int("periodIndex").default(1).notNull(),
    visitType: mysqlEnum("visitType", CLASSROOM_VISIT_TYPES)
      .default("planned")
      .notNull(),
    criteriaScoresJson: json("criteriaScoresJson")
      .$type<Record<string, number>>()
      .notNull(),
    domainAveragesJson: json("domainAveragesJson")
      .$type<Record<string, number>>()
      .notNull(),
    weightedScore100: int("weightedScore100").default(0).notNull(),
    performanceTierAr: varchar("performanceTierAr", { length: 64 }).notNull(),
    strengthsAr: text("strengthsAr"),
    improvementAreasAr: text("improvementAreasAr"),
    recommendationsAr: text("recommendationsAr"),
    status: mysqlEnum("status", CLASSROOM_VISIT_STATUSES)
      .default("submitted")
      .notNull(),
    acknowledgedByTeacherAt: timestamp("acknowledgedByTeacherAt"),
    teacherAckNoteAr: text("teacherAckNoteAr"),
    appealDeadlineIso: varchar("appealDeadlineIso", { length: 16 }).notNull(),
    verifyCode12: varchar("verifyCode12", { length: 16 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    verifyCodeUq: uniqueIndex("cls_visit_verify_uq").on(table.verifyCode12),
    orgTeacherDateIdx: index("cls_visit_org_teacher_date_idx").on(
      table.organizationId,
      table.teacherUserId,
      table.visitDateIso,
    ),
    orgObserverIdx: index("cls_visit_org_observer_idx").on(
      table.organizationId,
      table.observerUserId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "cls_visit_org_fk",
    }).onDelete("cascade"),
    teacherFk: foreignKey({
      columns: [table.teacherUserId],
      foreignColumns: [users.id],
      name: "cls_visit_teacher_fk",
    }).onDelete("restrict"),
    observerFk: foreignKey({
      columns: [table.observerUserId],
      foreignColumns: [users.id],
      name: "cls_visit_observer_fk",
    }).onDelete("restrict"),
  }),
);

export type ClassroomVisitObservation =
  typeof classroomVisitObservations.$inferSelect;
export type InsertClassroomVisitObservation =
  typeof classroomVisitObservations.$inferInsert;

// ─── 6. classroom_visit_appeals (Formal Teacher Appeal Channel `C-07`) ───────

export const classroomVisitAppeals = mysqlTable(
  "classroom_visit_appeals",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    observationId: int("observationId").notNull(),
    teacherUserId: int("teacherUserId").notNull(),
    disputedCriteriaCodesJson: json("disputedCriteriaCodesJson")
      .$type<string[]>()
      .notNull(),
    reasonAr: text("reasonAr").notNull(),
    supportingEvidenceNoteAr: text("supportingEvidenceNoteAr"),
    status: mysqlEnum("status", CLASSROOM_VISIT_APPEAL_STATUSES)
      .default("pending")
      .notNull(),
    /** Atomic duplicate-appeal lock: `active:${observationId}` while open, null when resolved */
    activeLockKey: varchar("activeLockKey", { length: 64 }),
    resolvedByUserId: int("resolvedByUserId"),
    resolutionNoteAr: text("resolutionNoteAr"),
    adjustedWeightedScore100: int("adjustedWeightedScore100"),
    resolvedAt: timestamp("resolvedAt"),
    slaDueDateIso: varchar("slaDueDateIso", { length: 16 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    activeLockUq: uniqueIndex("cls_appeal_active_lock_uq").on(
      table.activeLockKey,
    ),
    orgObsIdx: index("cls_appeal_org_obs_idx").on(
      table.organizationId,
      table.observationId,
    ),
    orgTeacherIdx: index("cls_appeal_org_teacher_idx").on(
      table.organizationId,
      table.teacherUserId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "cls_appeal_org_fk",
    }).onDelete("cascade"),
    observationFk: foreignKey({
      columns: [table.observationId],
      foreignColumns: [classroomVisitObservations.id],
      name: "cls_appeal_obs_fk",
    }).onDelete("cascade"),
    teacherFk: foreignKey({
      columns: [table.teacherUserId],
      foreignColumns: [users.id],
      name: "cls_appeal_teacher_fk",
    }).onDelete("restrict"),
    resolverFk: foreignKey({
      columns: [table.resolvedByUserId],
      foreignColumns: [users.id],
      name: "cls_appeal_resolver_fk",
    }).onDelete("set null"),
  }),
);

export type ClassroomVisitAppeal = typeof classroomVisitAppeals.$inferSelect;
export type InsertClassroomVisitAppeal =
  typeof classroomVisitAppeals.$inferInsert;

// ─── 7. legacy_pdf_audit_logs (PDPL-Anonymized PDF Audit Telemetry `C-03`) ───

export const legacyPdfAuditLogs = mysqlTable(
  "legacy_pdf_audit_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    organizationId: int("organizationId"),
    sourceKind: mysqlEnum("sourceKind", LEGACY_PDF_AUDIT_SOURCE_KINDS)
      .default("pdf_upload")
      .notNull(),
    fileNameLabel: varchar("fileNameLabel", { length: 180 }).notNull(),
    fileSizeBytes: int("fileSizeBytes").default(0).notNull(),
    pageCountEstimate: int("pageCountEstimate").default(1).notNull(),
    extractedCharCount: int("extractedCharCount").default(0).notNull(),
    readinessScore: int("readinessScore").default(0).notNull(),
    readinessTier: mysqlEnum("readinessTier", LEGACY_PDF_READINESS_TIERS)
      .default("needs_upgrade")
      .notNull(),
    issueCount: int("issueCount").default(0).notNull(),
    criticalIssueCount: int("criticalIssueCount").default(0).notNull(),
    hasLegacyTerminology: boolean("hasLegacyTerminology")
      .default(false)
      .notNull(),
    hasPdplRisk: boolean("hasPdplRisk").default(false).notNull(),
    usedAiEnhancement: boolean("usedAiEnhancement").default(false).notNull(),
    detectedIssueCodesJson: json("detectedIssueCodesJson")
      .$type<string[]>()
      .notNull(),
    recommendedDocCodesJson: json("recommendedDocCodesJson")
      .$type<string[]>()
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userCreatedIdx: index("legacy_pdf_audit_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
    orgCreatedIdx: index("legacy_pdf_audit_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "legacy_pdf_audit_user_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "legacy_pdf_audit_org_fk",
    }).onDelete("set null"),
  }),
);

export type LegacyPdfAuditLog = typeof legacyPdfAuditLogs.$inferSelect;
export type InsertLegacyPdfAuditLog = typeof legacyPdfAuditLogs.$inferInsert;

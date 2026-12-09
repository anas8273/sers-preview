import { sql } from "drizzle-orm";
import {
  boolean,
  check,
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
import type { AssignmentScope } from "../shared/role-pack-registry";
import {
  academicTerms,
  academicYears,
  assets,
  memberships,
  organizations,
  outputs,
  workItems,
  workVersions,
} from "./domain-core";
import { users } from "./schema";

export const workAssignments = mysqlTable(
  "work_assignments",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    assigneeUserId: int("assigneeUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    issuerUserId: int("issuerUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    academicYearId: int("academicYearId").references(() => academicYears.id, {
      onDelete: "restrict",
    }),
    academicTermId: int("academicTermId").references(() => academicTerms.id, {
      onDelete: "restrict",
    }),
    rolePackId: varchar("rolePackId", { length: 64 }).notNull(),
    title: varchar("title", { length: 255 }),
    scopeJson: json("scopeJson").$type<AssignmentScope>(),
    decisionRef: varchar("decisionRef", { length: 128 }),
    startsAt: timestamp("startsAt").notNull(),
    endsAt: timestamp("endsAt").notNull(),
    status: mysqlEnum("status", [
      "draft",
      "active",
      "expired",
      "revoked",
      "reassigned",
    ])
      .default("active")
      .notNull(),
    reassignedToAssignmentId: int("reassignedToAssignmentId"),
    revokedAt: timestamp("revokedAt"),
    revokedByUserId: int("revokedByUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    // No unique constraint on (organizationId, assigneeUserId) so one educator can hold
    // multiple concurrent roles (e.g. teacher-general + gifted-coordinator) in the same term.
    orgAssigneeStatusIdx: index("work_assignment_org_assignee_status_idx").on(
      table.organizationId,
      table.assigneeUserId,
      table.status,
    ),
    orgStatusEndsIdx: index("work_assignment_org_status_ends_idx").on(
      table.organizationId,
      table.status,
      table.endsAt,
    ),
  }),
);

export const shareGrants = mysqlTable(
  "share_grants",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    createdByUserId: int("createdByUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    sourceType: mysqlEnum("sourceType", [
      "asset",
      "work_version",
      "portfolio_items",
    ]).notNull(),
    sourceId: int("sourceId").notNull(),
    granteeType: mysqlEnum("granteeType", ["user", "token"]).notNull(),
    granteeUserId: int("granteeUserId").references(() => users.id, {
      onDelete: "cascade",
    }),
    token: varchar("token", { length: 128 }).unique(),
    passwordHash: varchar("passwordHash", { length: 256 }),
    purpose: mysqlEnum("purpose", [
      "personal_performance_reuse",
      "portfolio_item_read",
      "portfolio_template_clone",
    ]).notNull(),
    selectedItemIds: json("selectedItemIds").$type<string[]>(),
    sanitizedTitle: varchar("sanitizedTitle", { length: 255 }),
    sanitizedSummary: text("sanitizedSummary"),
    piiStripped: boolean("piiStripped").default(true).notNull(),
    approvedByUserId: int("approvedByUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approvedAt").defaultNow().notNull(),
    expiresAt: timestamp("expiresAt"),
    revokedAt: timestamp("revokedAt"),
    revokedByUserId: int("revokedByUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    sourceGranteeIdx: index("share_grant_source_grantee_idx").on(
      table.sourceType,
      table.sourceId,
      table.granteeUserId,
      table.revokedAt,
    ),
    orgGranteePurposeIdx: index("share_grant_org_grantee_purpose_idx").on(
      table.organizationId,
      table.granteeUserId,
      table.purpose,
    ),
  }),
);

export const schoolModuleRecords = mysqlTable(
  "school_module_records",
  {
    id: int("id").autoincrement().primaryKey(),
    moduleCode: varchar("moduleCode", { length: 32 }).notNull(),
    ownerType: mysqlEnum("ownerType", ["personal", "organization"]).notNull(),
    ownerUserId: int("ownerUserId").references(() => users.id, { onDelete: "restrict" }),
    organizationId: int("organizationId").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assigneeUserId: int("assigneeUserId").references(() => users.id, { onDelete: "set null" }),
    assignmentId: int("assignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    academicYearId: int("academicYearId").references(() => academicYears.id, {
      onDelete: "restrict",
    }),
    academicTermId: int("academicTermId").references(() => academicTerms.id, {
      onDelete: "restrict",
    }),
    workItemId: int("workItemId").references(() => workItems.id, { onDelete: "set null" }),
    title: varchar("title", { length: 255 }).notNull(),
    status: varchar("status", { length: 48 }).notNull(),
    dueDate: timestamp("dueDate"),
    linkedSourceCode: varchar("linkedSourceCode", { length: 32 }),
    linkedSourceRef: varchar("linkedSourceRef", { length: 128 }),
    revision: int("revision").default(1).notNull(),
    payloadJson: json("payloadJson").$type<Record<string, unknown>>().notNull(),
    deletedAt: timestamp("deletedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgModuleStatusIdx: index("school_module_org_code_status_idx").on(
      table.organizationId,
      table.moduleCode,
      table.status,
    ),
    assigneeStatusDueIdx: index("school_module_assignee_status_due_idx").on(
      table.assigneeUserId,
      table.status,
      table.dueDate,
    ),
    workItemIdx: index("school_module_work_item_idx").on(table.workItemId),
    ownerCheck: check(
      "school_module_records_owner_check",
      sql`(
        (${table.ownerType} = 'personal' AND ${table.ownerUserId} IS NOT NULL AND ${table.organizationId} IS NULL)
        OR
        (${table.ownerType} = 'organization' AND ${table.organizationId} IS NOT NULL AND ${table.ownerUserId} IS NULL)
      )`,
    ),
  }),
);

export const waitDutyRecords = mysqlTable(
  "wait_duty_records",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    academicYearId: int("academicYearId").references(() => academicYears.id, {
      onDelete: "restrict",
    }),
    academicTermId: int("academicTermId").references(() => academicTerms.id, {
      onDelete: "restrict",
    }),
    deputyAssignmentId: int("deputyAssignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    teacherAssignmentId: int("teacherAssignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    assignedByUserId: int("assignedByUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    teacherUserId: int("teacherUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    dutyType: mysqlEnum("dutyType", ["wait_period", "daily_supervision"])
      .default("wait_period")
      .notNull(),
    dutyDate: varchar("dutyDate", { length: 32 }).notNull(),
    periodSlot: varchar("periodSlot", { length: 64 }).notNull(),
    classroom: varchar("classroom", { length: 120 }).notNull(),
    absentTeacherLabel: varchar("absentTeacherLabel", { length: 120 }),
    status: mysqlEnum("status", ["assigned", "submitted", "acknowledged"])
      .default("assigned")
      .notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    executionReportJson: json("executionReportJson").$type<Record<string, unknown> | null>(),
    evidenceAssetId: int("evidenceAssetId").references(() => assets.id, { onDelete: "set null" }),
    workItemId: int("workItemId").references(() => workItems.id, { onDelete: "set null" }),
    acknowledgedByUserId: int("acknowledgedByUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    acknowledgedAt: timestamp("acknowledgedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    teacherSlotUnique: uniqueIndex("wait_duty_org_teacher_slot_unique").on(
      table.organizationId,
      table.dutyDate,
      table.periodSlot,
      table.teacherUserId,
    ),
    roomSlotUnique: uniqueIndex("wait_duty_org_room_slot_unique").on(
      table.organizationId,
      table.dutyDate,
      table.periodSlot,
      table.classroom,
    ),
    orgIdempotencyUnique: uniqueIndex("wait_duty_org_idempotency_unique").on(
      table.organizationId,
      table.idempotencyKey,
    ),
    orgTeacherDateIdx: index("wait_duty_org_teacher_date_idx").on(
      table.organizationId,
      table.teacherUserId,
      table.dutyDate,
    ),
  }),
);

export const waitDutyExecutions = mysqlTable(
  "wait_duty_executions",
  {
    id: int("id").autoincrement().primaryKey(),
    dutyId: int("dutyId")
      .notNull()
      .references(() => waitDutyRecords.id, { onDelete: "cascade" }),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    submittedByUserId: int("submittedByUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    activityTitle: varchar("activityTitle", { length: 255 }).notNull(),
    summary: text("summary").notNull(),
    notes: text("notes"),
    assetId: int("assetId").references(() => assets.id, { onDelete: "set null" }),
    reportId: int("reportId").references(() => workItems.id, { onDelete: "set null" }),
    responseReceiptJson: json("responseReceiptJson").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    dutyIdempotencyUnique: uniqueIndex("wait_duty_exec_duty_idempotency_unique").on(
      table.dutyId,
      table.idempotencyKey,
    ),
    orgDutyIdx: index("wait_duty_exec_org_duty_idx").on(table.organizationId, table.dutyId),
  }),
);

export const diagnosticPairs = mysqlTable(
  "diagnostic_pairs",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignmentId: int("assignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    academicYearId: int("academicYearId").references(() => academicYears.id, {
      onDelete: "restrict",
    }),
    academicTermId: int("academicTermId").references(() => academicTerms.id, {
      onDelete: "restrict",
    }),
    workItemId: int("workItemId").references(() => workItems.id, {
      onDelete: "set null",
    }),
    title: varchar("title", { length: 255 }).notNull(),
    subject: varchar("subject", { length: 128 }),
    grade: varchar("grade", { length: 128 }),
    indicatorKey: varchar("indicatorKey", { length: 128 }),
    scaleMax: int("scaleMax").default(20).notNull(),
    preScaleMax: int("preScaleMax"),
    postScaleMax: int("postScaleMax"),
    pairedCount: int("pairedCount").default(0).notNull(),
    excludedCount: int("excludedCount").default(0).notNull(),
    summaryJson: json("summaryJson").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgCreatedIdx: index("diag_pair_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    creatorIdx: index("diag_pair_creator_idx").on(table.creatorUserId),
    workItemIdx: index("diag_pair_work_item_idx").on(table.workItemId),
  }),
);

export const diagnosticPairEntries = mysqlTable(
  "diagnostic_pair_entries",
  {
    id: int("id").autoincrement().primaryKey(),
    diagnosticPairId: int("diagnosticPairId")
      .notNull()
      .references(() => diagnosticPairs.id, { onDelete: "cascade" }),
    organizationId: int("organizationId").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    studentCode: varchar("studentCode", { length: 128 }).notNull(),
    preRaw: varchar("preRaw", { length: 64 }),
    postRaw: varchar("postRaw", { length: 64 }),
    preScoreMilli: int("preScoreMilli"),
    postScoreMilli: int("postScoreMilli"),
    status: mysqlEnum("status", [
      "paired",
      "excluded_absent_pre",
      "excluded_absent_post",
      "excluded_missing_pre",
      "excluded_missing_post",
      "excluded_late_entry",
      "excluded_invalid",
    ]).notNull(),
    exclusionReason: varchar("exclusionReason", { length: 255 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    pairStudentUnique: uniqueIndex("diag_pair_entry_unique").on(
      table.diagnosticPairId,
      table.studentCode,
    ),
    orgPairIdx: index("diag_pair_entry_org_idx").on(
      table.organizationId,
      table.diagnosticPairId,
    ),
  }),
);

export const examSpecs = mysqlTable(
  "exam_specs",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignmentId: int("assignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    workItemId: int("workItemId").references(() => workItems.id, {
      onDelete: "set null",
    }),
    title: varchar("title", { length: 255 }).notNull(),
    subject: varchar("subject", { length: 128 }).notNull(),
    grade: varchar("grade", { length: 128 }).notNull(),
    semester: varchar("semester", { length: 64 }).default("الأول").notNull(),
    maxScore: int("maxScore").notNull(),
    totalWeight: int("totalWeight").default(100).notNull(),
    policyVersion: varchar("policyVersion", { length: 64 })
      .default("دليل الاختبارات 2025")
      .notNull(),
    specTableJson: json("specTableJson").$type<Record<string, unknown>>().notNull(),
    examPaperText: text("examPaperText").notNull(),
    answerKeyJson: json("answerKeyJson").$type<unknown>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgCreatorIdx: index("exam_spec_org_creator_idx").on(
      table.organizationId,
      table.creatorUserId,
    ),
    workItemIdx: index("exam_spec_work_item_idx").on(table.workItemId),
  }),
);

export const certBatches = mysqlTable(
  "cert_batches",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignmentId: int("assignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    workItemId: int("workItemId").references(() => workItems.id, {
      onDelete: "set null",
    }),
    title: varchar("title", { length: 255 }).notNull(),
    totalRows: int("totalRows").notNull(),
    cleanCount: int("cleanCount").notNull(),
    blankCount: int("blankCount").default(0).notNull(),
    duplicateCount: int("duplicateCount").default(0).notNull(),
    status: mysqlEnum("status", ["preflight_blocked", "issued"])
      .default("issued")
      .notNull(),
    preflightJson: json("preflightJson").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgCreatedIdx: index("cert_batch_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
  }),
);

export const certItems = mysqlTable(
  "cert_items",
  {
    id: int("id").autoincrement().primaryKey(),
    batchId: int("batchId")
      .notNull()
      .references(() => certBatches.id, { onDelete: "cascade" }),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    rowIndex: int("rowIndex").notNull(),
    recipientName: varchar("recipientName", { length: 255 }).notNull(),
    certTitle: varchar("certTitle", { length: 255 }).notNull(),
    issuedDate: varchar("issuedDate", { length: 64 }),
    workVersionId: int("workVersionId")
      .notNull()
      .references(() => workVersions.id, { onDelete: "restrict" }),
    outputId: int("outputId")
      .notNull()
      .references(() => outputs.id, { onDelete: "restrict" }),
    outputToken: varchar("outputToken", { length: 128 }).notNull(),
    qrUrl: varchar("qrUrl", { length: 512 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    batchRowUnique: uniqueIndex("cert_item_batch_row_unique").on(
      table.batchId,
      table.rowIndex,
    ),
    tokenUnique: uniqueIndex("cert_item_token_unique").on(table.outputToken),
    outputIdx: index("cert_item_output_idx").on(table.outputId),
    orgBatchIdx: index("cert_item_org_batch_idx").on(
      table.organizationId,
      table.batchId,
    ),
  }),
);

export type WorkAssignment = typeof workAssignments.$inferSelect;
export type NewWorkAssignment = typeof workAssignments.$inferInsert;
export type ShareGrant = typeof shareGrants.$inferSelect;
export type NewShareGrant = typeof shareGrants.$inferInsert;
export type SchoolModuleRecord = typeof schoolModuleRecords.$inferSelect;
export type NewSchoolModuleRecord = typeof schoolModuleRecords.$inferInsert;
export type WaitDutyRecord = typeof waitDutyRecords.$inferSelect;
export type NewWaitDutyRecord = typeof waitDutyRecords.$inferInsert;
export type WaitDutyExecution = typeof waitDutyExecutions.$inferSelect;
export type NewWaitDutyExecution = typeof waitDutyExecutions.$inferInsert;
export type DiagnosticPair = typeof diagnosticPairs.$inferSelect;
export type NewDiagnosticPair = typeof diagnosticPairs.$inferInsert;
export type DiagnosticPairEntry = typeof diagnosticPairEntries.$inferSelect;
export type NewDiagnosticPairEntry = typeof diagnosticPairEntries.$inferInsert;
export type ExamSpec = typeof examSpecs.$inferSelect;
export type NewExamSpec = typeof examSpecs.$inferInsert;
export type CertBatch = typeof certBatches.$inferSelect;
export type NewCertBatch = typeof certBatches.$inferInsert;
export type CertItem = typeof certItems.$inferSelect;
export type NewCertItem = typeof certItems.$inferInsert;

export const specialistRecords = mysqlTable(
  "specialist_records",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    moduleCode: mysqlEnum("moduleCode", [
      "BEH-CASE",
      "HEALTH-NOTICE",
      "OBS-CHILD",
      "SPED-IEP",
    ]).notNull(),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignedSpecialistUserId: int("assignedSpecialistUserId").references(
      () => users.id,
      { onDelete: "set null" },
    ),
    assignmentId: int("assignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    academicYearId: int("academicYearId").references(() => academicYears.id, {
      onDelete: "restrict",
    }),
    academicTermId: int("academicTermId").references(() => academicTerms.id, {
      onDelete: "restrict",
    }),
    workItemId: int("workItemId").references(() => workItems.id, {
      onDelete: "set null",
    }),
    studentAliasCode: varchar("studentAliasCode", { length: 128 }).notNull(),
    confidentialityLevel: mysqlEnum("confidentialityLevel", [
      "restricted",
      "high_confidential",
    ])
      .default("high_confidential")
      .notNull(),
    pathway: varchar("pathway", { length: 64 }).notNull(),
    status: varchar("status", { length: 48 }).notNull(),
    accessUserIdsJson: json("accessUserIdsJson").$type<number[]>().notNull(),
    payloadJson: json("payloadJson").$type<Record<string, unknown>>().notNull(),
    revision: int("revision").default(1).notNull(),
    deletedAt: timestamp("deletedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgModuleStatusIdx: index("specialist_rec_org_mod_status_idx").on(
      table.organizationId,
      table.moduleCode,
      table.status,
    ),
    orgAssignedIdx: index("specialist_rec_org_assigned_idx").on(
      table.organizationId,
      table.assignedSpecialistUserId,
    ),
    orgStudentIdx: index("specialist_rec_org_student_idx").on(
      table.organizationId,
      table.moduleCode,
      table.studentAliasCode,
    ),
    workItemIdx: index("specialist_rec_work_item_idx").on(table.workItemId),
  }),
);

export const specialistCaseEvents = mysqlTable(
  "specialist_case_events",
  {
    id: int("id").autoincrement().primaryKey(),
    recordId: int("recordId")
      .notNull()
      .references(() => specialistRecords.id, { onDelete: "cascade" }),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorUserId: int("actorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    eventType: varchar("eventType", { length: 64 }).notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    isAiSuggested: boolean("isAiSuggested").default(false).notNull(),
    approvedBySpecialistUserId: int("approvedBySpecialistUserId").references(
      () => users.id,
      { onDelete: "set null" },
    ),
    payloadJson: json("payloadJson").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    recordIdempotencyUnique: uniqueIndex("specialist_event_record_idemp_unique").on(
      table.recordId,
      table.idempotencyKey,
    ),
    orgRecordIdx: index("specialist_event_org_record_idx").on(
      table.organizationId,
      table.recordId,
    ),
  }),
);

export const giftedNominations = mysqlTable(
  "gifted_nominations",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignmentId: int("assignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    linkedProgramWorkItemId: int("linkedProgramWorkItemId").references(
      () => workItems.id,
      { onDelete: "set null" },
    ),
    opportunityKey: varchar("opportunityKey", { length: 128 }).notNull(),
    opportunityTitle: varchar("opportunityTitle", { length: 255 }).notNull(),
    studentCode: varchar("studentCode", { length: 128 }).notNull(),
    nominationStatus: mysqlEnum("nominationStatus", [
      "nominated",
      "participated",
      "withdrawn_no_show",
      "result_recorded",
    ])
      .default("nominated")
      .notNull(),
    nominationEventJson: json("nominationEventJson")
      .$type<Record<string, unknown>>()
      .notNull(),
    participationEventJson: json("participationEventJson").$type<Record<
      string,
      unknown
    > | null>(),
    resultEventJson: json("resultEventJson").$type<Record<
      string,
      unknown
    > | null>(),
    carePlanJson: json("carePlanJson").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgOpportunityStudentUnique: uniqueIndex("gifted_nom_org_opp_student_unique").on(
      table.organizationId,
      table.opportunityKey,
      table.studentCode,
    ),
    linkedProgramWorkItemIdx: index("gifted_nom_linked_work_idx").on(
      table.linkedProgramWorkItemId,
    ),
    orgOpportunityIdx: index("gifted_nom_org_opp_idx").on(
      table.organizationId,
      table.opportunityKey,
    ),
  }),
);

export type SpecialistRecord = typeof specialistRecords.$inferSelect;
export type NewSpecialistRecord = typeof specialistRecords.$inferInsert;
export type SpecialistCaseEvent = typeof specialistCaseEvents.$inferSelect;
export type NewSpecialistCaseEvent = typeof specialistCaseEvents.$inferInsert;
export type GiftedNomination = typeof giftedNominations.$inferSelect;
export type NewGiftedNomination = typeof giftedNominations.$inferInsert;

export const inventoryItems = mysqlTable(
  "inventory_items",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    moduleCode: mysqlEnum("moduleCode", ["LAB-INV", "LRC-INV"]).notNull(),
    itemCode: varchar("itemCode", { length: 128 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    unit: varchar("unit", { length: 64 }).default("قطعة").notNull(),
    itemType: varchar("itemType", { length: 64 }).default("standard").notNull(),
    openingBalance: int("openingBalance").default(0).notNull(),
    availableBalance: int("availableBalance").default(0).notNull(),
    reservedQuantity: int("reservedQuantity").default(0).notNull(),
    issuedOutQuantity: int("issuedOutQuantity").default(0).notNull(),
    damagedQuantity: int("damagedQuantity").default(0).notNull(),
    maintenanceStatus: varchar("maintenanceStatus", { length: 64 })
      .default("operational")
      .notNull(),
    revision: int("revision").default(1).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgModCodeUnique: uniqueIndex("inv_item_org_mod_code_unique").on(
      table.organizationId,
      table.moduleCode,
      table.itemCode,
    ),
    orgModIdx: index("inv_item_org_mod_idx").on(
      table.organizationId,
      table.moduleCode,
    ),
  }),
);

export const inventoryTransactions = mysqlTable(
  "inventory_transactions",
  {
    id: int("id").autoincrement().primaryKey(),
    itemId: int("itemId")
      .notNull()
      .references(() => inventoryItems.id, { onDelete: "cascade" }),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    moduleCode: mysqlEnum("moduleCode", ["LAB-INV", "LRC-INV"]).notNull(),
    requestedByUserId: int("requestedByUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    handledByUserId: int("handledByUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    txType: varchar("txType", { length: 48 }).notNull(),
    quantity: int("quantity").notNull(),
    returnedQuantity: int("returnedQuantity").default(0).notNull(),
    status: varchar("status", { length: 48 }).default("completed").notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    purpose: varchar("purpose", { length: 500 }),
    receiptJson: json("receiptJson").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgModIdempUnique: uniqueIndex("inv_tx_org_mod_idemp_unique").on(
      table.organizationId,
      table.moduleCode,
      table.idempotencyKey,
    ),
    itemIdx: index("inv_tx_item_idx").on(table.itemId),
  }),
);

export const admCorrespondence = mysqlTable(
  "adm_correspondence",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignmentId: int("assignmentId").references(() => workAssignments.id, {
      onDelete: "restrict",
    }),
    registryNumber: varchar("registryNumber", { length: 128 }).notNull(),
    corrType: varchar("corrType", { length: 48 }).default("incoming").notNull(),
    subject: varchar("subject", { length: 500 }).notNull(),
    counterparty: varchar("counterparty", { length: 255 }),
    assignedToUserId: int("assignedToUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    dueDate: timestamp("dueDate"),
    status: mysqlEnum("status", [
      "registered",
      "referred",
      "acknowledged",
      "delivered_pending_archive",
      "archived",
      "cancelled",
    ])
      .default("registered")
      .notNull(),
    isConfidentialLeave: boolean("isConfidentialLeave").default(false).notNull(),
    deliveredByUserId: int("deliveredByUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    deliveredAt: timestamp("deliveredAt"),
    attachmentAssetId: int("attachmentAssetId").references(() => assets.id, {
      onDelete: "set null",
    }),
    payloadJson: json("payloadJson").$type<Record<string, unknown>>().notNull(),
    revision: int("revision").default(1).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgRegistryUnique: uniqueIndex("adm_corr_org_registry_unique").on(
      table.organizationId,
      table.registryNumber,
    ),
    orgStatusIdx: index("adm_corr_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    assignedIdx: index("adm_corr_assigned_idx").on(table.assignedToUserId),
  }),
);

export const surveyPolls = mysqlTable(
  "survey_polls",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    creatorUserId: int("creatorUserId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    linkedWorkItemId: int("linkedWorkItemId").references(() => workItems.id, {
      onDelete: "set null",
    }),
    title: varchar("title", { length: 255 }).notNull(),
    purpose: varchar("purpose", { length: 500 }),
    targetAudience: varchar("targetAudience", { length: 255 }),
    isAnonymous: boolean("isAnonymous").default(true).notNull(),
    invitedCount: int("invitedCount"),
    questionsJson: json("questionsJson")
      .$type<Array<Record<string, unknown>>>()
      .notNull(),
    status: mysqlEnum("status", [
      "draft",
      "published_open",
      "closed_analyzed",
      "archived",
    ])
      .default("draft")
      .notNull(),
    batchSummaryJson: json("batchSummaryJson").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgStatusIdx: index("survey_poll_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    workItemIdx: index("survey_poll_work_idx").on(table.linkedWorkItemId),
  }),
);

export const surveyResponses = mysqlTable(
  "survey_responses",
  {
    id: int("id").autoincrement().primaryKey(),
    pollId: int("pollId")
      .notNull()
      .references(() => surveyPolls.id, { onDelete: "cascade" }),
    organizationId: int("organizationId")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    respondentHash: varchar("respondentHash", { length: 128 }).notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull(),
    score: int("score"),
    isComplete: boolean("isComplete").default(true).notNull(),
    isDuplicate: boolean("isDuplicate").default(false).notNull(),
    answersJson: json("answersJson").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    pollIdempUnique: uniqueIndex("survey_resp_poll_idemp_unique").on(
      table.pollId,
      table.idempotencyKey,
    ),
    pollHashUnique: uniqueIndex("survey_resp_poll_hash_unique").on(
      table.pollId,
      table.respondentHash,
    ),
    orgPollIdx: index("survey_resp_org_poll_idx").on(
      table.organizationId,
      table.pollId,
    ),
  }),
);

export const organizationInvitationTokens = mysqlTable(
  "organization_invitation_tokens",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    membershipId: int("membershipId").notNull(),
    targetUserId: int("targetUserId").notNull(),
    token: varchar("token", { length: 128 }).notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    consumedAt: timestamp("consumedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    tokenUnique: uniqueIndex("org_inv_tok_unique").on(table.token),
    orgUserIdx: index("org_inv_tok_org_user_idx").on(
      table.organizationId,
      table.targetUserId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "org_inv_tok_org_fk",
    }).onDelete("cascade"),
    membershipFk: foreignKey({
      columns: [table.membershipId],
      foreignColumns: [memberships.id],
      name: "org_inv_tok_mem_fk",
    }).onDelete("cascade"),
    userFk: foreignKey({
      columns: [table.targetUserId],
      foreignColumns: [users.id],
      name: "org_inv_tok_usr_fk",
    }).onDelete("cascade"),
  }),
);

export const schoolExecutiveHubStates = mysqlTable(
  "school_executive_hub_states",
  {
    id: int("id").autoincrement().primaryKey(),
    scopeKey: varchar("scopeKey", { length: 96 }).notNull().unique(),
    organizationId: int("organizationId"),
    updatedByUserId: int("updatedByUserId").notNull(),
    stateJson: json("stateJson").$type<Record<string, unknown>>().notNull(),
    version: int("version").notNull().default(1),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgIdx: index("school_hub_state_org_idx").on(table.organizationId),
  }),
);

export type InventoryItem = typeof inventoryItems.$inferSelect;
export type NewInventoryItem = typeof inventoryItems.$inferInsert;
export type InventoryTransaction = typeof inventoryTransactions.$inferSelect;
export type NewInventoryTransaction = typeof inventoryTransactions.$inferInsert;
export type AdmCorrespondence = typeof admCorrespondence.$inferSelect;
export type NewAdmCorrespondence = typeof admCorrespondence.$inferInsert;
export type SurveyPoll = typeof surveyPolls.$inferSelect;
export type NewSurveyPoll = typeof surveyPolls.$inferInsert;
export type SurveyResponse = typeof surveyResponses.$inferSelect;
export type NewSurveyResponse = typeof surveyResponses.$inferInsert;
export type OrganizationInvitationToken = typeof organizationInvitationTokens.$inferSelect;
export type NewOrganizationInvitationToken = typeof organizationInvitationTokens.$inferInsert;
export type SchoolExecutiveHubState = typeof schoolExecutiveHubStates.$inferSelect;
export type NewSchoolExecutiveHubState = typeof schoolExecutiveHubStates.$inferInsert;

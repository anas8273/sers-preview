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
  CANTEEN_ESCALATION_STATUSES,
  CLINIC_VISIT_COMPLAINTS,
  CLINIC_VISIT_DISPOSITIONS,
  CLINIC_VISIT_SEVERITIES,
  CLINIC_VISIT_SOURCE_MODULES,
  COMMITTEE_MINUTE_STATUSES,
  HEALTH_CASE_SEVERITIES,
  HEALTH_CASE_TRIAGE_STATUSES,
  HEALTH_INVENTORY_TX_TYPES,
  HEALTH_QR_CAMPAIGN_TYPES,
  JOINT_PLAN_PROGRAM_STATUSES,
  PE_EXEMPTION_LEVELS,
  PHC_REFERRAL_STATUSES,
  SAFETY_BADGE_CATEGORIES,
  SAFETY_BADGE_SOURCE_MODULES,
  STUDENT_ALIAS_GENDERS,
  STUDENT_ALIAS_STATUSES,
  VACCINATION_CONSENT_DECISIONS,
  type CanteenChecklistEntry,
  type ClinicTriggeredAlert,
  type HealthCommitteeAttendee,
  type HealthConditionId,
  type HealthInventoryBatch,
} from "../shared/school-health-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";
import { schoolModuleRecords } from "./school-modules";

// ─── 1. school_student_aliases (PDPL Anonymous Student Spine — ZERO PII) ────

export const schoolStudentAliases = mysqlTable(
  "school_student_aliases",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    /** Anonymous alias e.g. `STU-12-0001` — NEVER stores raw student legal name */
    aliasCode: varchar("aliasCode", { length: 64 }).notNull(),
    grade: varchar("grade", { length: 64 }).notNull(),
    section: varchar("section", { length: 32 }).notNull(),
    gender: mysqlEnum("gender", STUDENT_ALIAS_GENDERS).default("male").notNull(),
    /** Minimal PDPL birth info: YYYY-MM only */
    birthYearMonth: varchar("birthYearMonth", { length: 7 }),
    /** Optional per-org HMAC-SHA256 dedup fingerprint (never raw national/Noor ID) */
    noorHashFingerprint: varchar("noorHashFingerprint", { length: 64 }),
    homeroomTeacherUserId: int("homeroomTeacherUserId"),
    peTeacherUserId: int("peTeacherUserId"),
    guardianPhotoConsent: boolean("guardianPhotoConsent").default(false).notNull(),
    status: mysqlEnum("status", STUDENT_ALIAS_STATUSES).default("active").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgAliasUq: uniqueIndex("stu_alias_org_code_uq").on(
      table.organizationId,
      table.aliasCode,
    ),
    orgGradeSectionIdx: index("stu_alias_org_grade_sec_idx").on(
      table.organizationId,
      table.grade,
      table.section,
    ),
    orgStatusIdx: index("stu_alias_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "stu_alias_org_fk",
    }).onDelete("cascade"),
    homeroomFk: foreignKey({
      columns: [table.homeroomTeacherUserId],
      foreignColumns: [users.id],
      name: "stu_alias_homeroom_fk",
    }).onDelete("set null"),
    peTeacherFk: foreignKey({
      columns: [table.peTeacherUserId],
      foreignColumns: [users.id],
      name: "stu_alias_pe_teacher_fk",
    }).onDelete("set null"),
  }),
);

export type SchoolStudentAlias = typeof schoolStudentAliases.$inferSelect;
export type InsertSchoolStudentAlias = typeof schoolStudentAliases.$inferInsert;

// ─── 2. student_identity_vault (AES-256-GCM Per-Org Envelope Encrypted PII) ─

export const studentIdentityVault = mysqlTable(
  "student_identity_vault",
  {
    studentAliasId: int("studentAliasId").primaryKey(),
    organizationId: int("organizationId").notNull(),
    /** Base64 AES-256-GCM ciphertext of JSON { studentFullName, guardianPhone, ... } */
    encryptedPayloadBlob: text("encryptedPayloadBlob").notNull(),
    /** Base64 12-byte random IV */
    iv: varchar("iv", { length: 48 }).notNull(),
    /** Base64 16-byte GCM authentication tag */
    authTag: varchar("authTag", { length: 48 }).notNull(),
    keyVersion: int("keyVersion").default(1).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgKeyVerIdx: index("stu_vault_org_keyver_idx").on(
      table.organizationId,
      table.keyVersion,
    ),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "stu_vault_alias_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "stu_vault_org_fk",
    }).onDelete("cascade"),
  }),
);

export type StudentIdentityVaultRow = typeof studentIdentityVault.$inferSelect;
export type InsertStudentIdentityVaultRow = typeof studentIdentityVault.$inferInsert;

// ─── 3. student_safety_badges (Strictly Non-Diagnostic PDPL Safety Bus) ─────

export const studentSafetyBadges = mysqlTable(
  "student_safety_badges",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    sourceModuleCode: mysqlEnum("sourceModuleCode", SAFETY_BADGE_SOURCE_MODULES)
      .default("SCH-HEALTH")
      .notNull(),
    sourceRecordId: int("sourceRecordId"),
    badgeCategory: mysqlEnum("badgeCategory", SAFETY_BADGE_CATEGORIES).notNull(),
    badgeLabelAr: varchar("badgeLabelAr", { length: 180 }).notNull(),
    /** Strictly non-diagnostic safe operational guidance for teachers/PE */
    safeActionGuidanceAr: varchar("safeActionGuidanceAr", { length: 320 }).notNull(),
    peExemptionLevel: mysqlEnum("peExemptionLevel", PE_EXEMPTION_LEVELS)
      .default("none")
      .notNull(),
    isActive: boolean("isActive").default(true).notNull(),
    validFrom: timestamp("validFrom").defaultNow().notNull(),
    validUntil: timestamp("validUntil"),
    acknowledgedByJson: json("acknowledgedByJson").$type<
      Array<{ userId: number; rolePackId?: string; acknowledgedAt: string }>
    >(),
    createdByUserId: int("createdByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgAliasActiveIdx: index("stu_badge_org_alias_act_idx").on(
      table.organizationId,
      table.studentAliasId,
      table.isActive,
    ),
    orgSourceActiveIdx: index("stu_badge_org_src_act_idx").on(
      table.organizationId,
      table.sourceModuleCode,
      table.isActive,
    ),
    orgPeActiveIdx: index("stu_badge_org_pe_act_idx").on(
      table.organizationId,
      table.peExemptionLevel,
      table.isActive,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "stu_badge_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "stu_badge_alias_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "stu_badge_creator_fk",
    }).onDelete("set null"),
  }),
);

export type StudentSafetyBadge = typeof studentSafetyBadges.$inferSelect;
export type InsertStudentSafetyBadge = typeof studentSafetyBadges.$inferInsert;

// ─── 4. health_qr_campaigns (16-Condition Intake & Vaccination Consent QRs) ─

export const healthQrCampaigns = mysqlTable(
  "health_qr_campaigns",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    campaignType: mysqlEnum("campaignType", HEALTH_QR_CAMPAIGN_TYPES).notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    vaccineNameAr: varchar("vaccineNameAr", { length: 160 }),
    academicYearLabel: varchar("academicYearLabel", { length: 32 })
      .default("1448هـ")
      .notNull(),
    publicToken: varchar("publicToken", { length: 64 }).notNull(),
    allowedGradesJson: json("allowedGradesJson").$type<string[]>(),
    expiresAt: timestamp("expiresAt").notNull(),
    isActive: boolean("isActive").default(true).notNull(),
    submissionsCount: int("submissionsCount").default(0).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    publicTokenUq: uniqueIndex("hlt_qr_camp_token_uq").on(table.publicToken),
    orgTypeActiveIdx: index("hlt_qr_camp_org_type_act_idx").on(
      table.organizationId,
      table.campaignType,
      table.isActive,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_qr_camp_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "hlt_qr_camp_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type HealthQrCampaign = typeof healthQrCampaigns.$inferSelect;
export type InsertHealthQrCampaign = typeof healthQrCampaigns.$inferInsert;

// ─── 5. health_case_records (Clinical Details — Health Counselor ONLY) ──────

export const healthCaseRecords = mysqlTable(
  "health_case_records",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    campaignId: int("campaignId"),
    submissionNonce: varchar("submissionNonce", { length: 96 }),
    conditionCodesJson: json("conditionCodesJson").$type<HealthConditionId[]>().notNull(),
    primaryConditionCode: varchar("primaryConditionCode", { length: 16 }).notNull(),
    severity: mysqlEnum("severity", HEALTH_CASE_SEVERITIES)
      .default("moderate")
      .notNull(),
    triageStatus: mysqlEnum("triageStatus", HEALTH_CASE_TRIAGE_STATUSES)
      .default("pending_triage")
      .notNull(),
    /** Clinical details visible ONLY to authorized health counselor — NEVER teachers/PE/canteen */
    clinicalNotesAr: text("clinicalNotesAr"),
    emergencyProtocolAr: text("emergencyProtocolAr"),
    hasMedicationAtSchool: boolean("hasMedicationAtSchool").default(false).notNull(),
    medicationNameAr: varchar("medicationNameAr", { length: 200 }),
    requestsPeExemption: boolean("requestsPeExemption").default(false).notNull(),
    guardianConsentAccepted: boolean("guardianConsentAccepted").default(true).notNull(),
    canteenAlertTriggered: boolean("canteenAlertTriggered").default(false).notNull(),
    /** Strictly school-wide anonymous notice (zero student alias/name, zero diagnosis leak) */
    canteenAnonymousNoticeAr: varchar("canteenAnonymousNoticeAr", { length: 320 }),
    triagedByUserId: int("triagedByUserId"),
    triagedAt: timestamp("triagedAt"),
    createdByUserId: int("createdByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgNonceUq: uniqueIndex("hlt_case_org_nonce_uq").on(
      table.organizationId,
      table.submissionNonce,
    ),
    orgAliasStatusIdx: index("hlt_case_org_alias_stat_idx").on(
      table.organizationId,
      table.studentAliasId,
      table.triageStatus,
    ),
    orgSeverityStatusIdx: index("hlt_case_org_sev_stat_idx").on(
      table.organizationId,
      table.severity,
      table.triageStatus,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_case_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "hlt_case_alias_fk",
    }).onDelete("cascade"),
    campaignFk: foreignKey({
      columns: [table.campaignId],
      foreignColumns: [healthQrCampaigns.id],
      name: "hlt_case_camp_fk",
    }).onDelete("set null"),
    triagerFk: foreignKey({
      columns: [table.triagedByUserId],
      foreignColumns: [users.id],
      name: "hlt_case_triager_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "hlt_case_creator_fk",
    }).onDelete("set null"),
  }),
);

export type HealthCaseRecord = typeof healthCaseRecords.$inferSelect;
export type InsertHealthCaseRecord = typeof healthCaseRecords.$inferInsert;

// ─── 6. health_clinic_visits (Clinic Log & Automatic Pattern Detection) ─────

export const healthClinicVisits = mysqlTable(
  "health_clinic_visits",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    sourceModule: mysqlEnum("sourceModule", CLINIC_VISIT_SOURCE_MODULES)
      .default("SCH-HEALTH")
      .notNull(),
    sourceRefId: int("sourceRefId"),
    visitedAt: timestamp("visitedAt").defaultNow().notNull(),
    complaintCategory: mysqlEnum("complaintCategory", CLINIC_VISIT_COMPLAINTS)
      .default("other")
      .notNull(),
    severity: mysqlEnum("severity", CLINIC_VISIT_SEVERITIES)
      .default("mild")
      .notNull(),
    symptomsNoteAr: text("symptomsNoteAr"),
    firstAidActionAr: text("firstAidActionAr"),
    medicationDispensedAr: varchar("medicationDispensedAr", { length: 200 }),
    medicationConsentVerified: boolean("medicationConsentVerified")
      .default(false)
      .notNull(),
    disposition: mysqlEnum("disposition", CLINIC_VISIT_DISPOSITIONS)
      .default("returned_to_class")
      .notNull(),
    guardianNotifiedAt: timestamp("guardianNotifiedAt"),
    triggeredAlertsJson: json("triggeredAlertsJson")
      .$type<ClinicTriggeredAlert[]>()
      .notNull(),
    loggedByUserId: int("loggedByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgAliasVisitedIdx: index("hlt_visit_org_alias_at_idx").on(
      table.organizationId,
      table.studentAliasId,
      table.visitedAt,
    ),
    orgComplaintVisitedIdx: index("hlt_visit_org_comp_at_idx").on(
      table.organizationId,
      table.complaintCategory,
      table.visitedAt,
    ),
    orgVisitedIdx: index("hlt_visit_org_at_idx").on(
      table.organizationId,
      table.visitedAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_visit_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "hlt_visit_alias_fk",
    }).onDelete("cascade"),
    loggerFk: foreignKey({
      columns: [table.loggedByUserId],
      foreignColumns: [users.id],
      name: "hlt_visit_logger_fk",
    }).onDelete("restrict"),
  }),
);

export type HealthClinicVisit = typeof healthClinicVisits.$inferSelect;
export type InsertHealthClinicVisit = typeof healthClinicVisits.$inferInsert;

// ─── 7. health_phc_referrals (Primary Health Center 3-Day SLA Tracking) ─────

export const healthPhcReferrals = mysqlTable(
  "health_phc_referrals",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    clinicVisitId: int("clinicVisitId"),
    referralCode: varchar("referralCode", { length: 64 }).notNull(),
    phcCenterNameAr: varchar("phcCenterNameAr", { length: 200 }).notNull(),
    reasonSummaryAr: text("reasonSummaryAr").notNull(),
    issuedAt: timestamp("issuedAt").defaultNow().notNull(),
    /** Automatic 3-working-day follow-up SLA deadline */
    dueFollowUpAt: timestamp("dueFollowUpAt").notNull(),
    status: mysqlEnum("status", PHC_REFERRAL_STATUSES).default("issued").notNull(),
    feedbackSummaryAr: text("feedbackSummaryAr"),
    replyReceivedAt: timestamp("replyReceivedAt"),
    resultedInPeExemption: boolean("resultedInPeExemption").default(false).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    referralCodeUq: uniqueIndex("hlt_phc_ref_code_uq").on(table.referralCode),
    orgStatusDueIdx: index("hlt_phc_org_stat_due_idx").on(
      table.organizationId,
      table.status,
      table.dueFollowUpAt,
    ),
    orgAliasIdx: index("hlt_phc_org_alias_idx").on(
      table.organizationId,
      table.studentAliasId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_phc_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "hlt_phc_alias_fk",
    }).onDelete("cascade"),
    visitFk: foreignKey({
      columns: [table.clinicVisitId],
      foreignColumns: [healthClinicVisits.id],
      name: "hlt_phc_visit_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "hlt_phc_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type HealthPhcReferral = typeof healthPhcReferrals.$inferSelect;
export type InsertHealthPhcReferral = typeof healthPhcReferrals.$inferInsert;

// ─── 8. health_canteen_inspections (`م ن 107` & SAFE-LOG Auto-Escalation) ───

export const healthCanteenInspections = mysqlTable(
  "health_canteen_inspections",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    /** ISO date `YYYY-MM-DD` — unique per organization per day */
    inspectionDate: varchar("inspectionDate", { length: 10 }).notNull(),
    inspectorUserId: int("inspectorUserId").notNull(),
    operatorNameAr: varchar("operatorNameAr", { length: 160 }),
    checklistItemsJson: json("checklistItemsJson")
      .$type<CanteenChecklistEntry[]>()
      .notNull(),
    scorePercent: int("scorePercent").notNull(),
    criticalFailuresCount: int("criticalFailuresCount").default(0).notNull(),
    failedItemCodesJson: json("failedItemCodesJson").$type<string[]>().notNull(),
    photoAssetIdsJson: json("photoAssetIdsJson").$type<number[]>().notNull(),
    operatorAcknowledged: boolean("operatorAcknowledged").default(false).notNull(),
    notesAr: text("notesAr"),
    consecutiveFailCount: int("consecutiveFailCount").default(0).notNull(),
    escalationStatus: mysqlEnum("escalationStatus", CANTEEN_ESCALATION_STATUSES)
      .default("none")
      .notNull(),
    linkedSafeLogRecordId: int("linkedSafeLogRecordId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgDateUq: uniqueIndex("hlt_canteen_org_date_uq").on(
      table.organizationId,
      table.inspectionDate,
    ),
    orgEscalationIdx: index("hlt_canteen_org_esc_idx").on(
      table.organizationId,
      table.escalationStatus,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_canteen_org_fk",
    }).onDelete("cascade"),
    inspectorFk: foreignKey({
      columns: [table.inspectorUserId],
      foreignColumns: [users.id],
      name: "hlt_canteen_insp_fk",
    }).onDelete("restrict"),
    safeLogFk: foreignKey({
      columns: [table.linkedSafeLogRecordId],
      foreignColumns: [schoolModuleRecords.id],
      name: "hlt_canteen_safelog_fk",
    }).onDelete("set null"),
  }),
);

export type HealthCanteenInspection = typeof healthCanteenInspections.$inferSelect;
export type InsertHealthCanteenInspection = typeof healthCanteenInspections.$inferInsert;

// ─── 9. health_first_aid_inventory (`HLT-INV` Batch & Expiry Lock) ──────────

export const healthFirstAidInventory = mysqlTable(
  "health_first_aid_inventory",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    itemCode: varchar("itemCode", { length: 64 }).notNull(),
    itemNameAr: varchar("itemNameAr", { length: 200 }).notNull(),
    categoryAr: varchar("categoryAr", { length: 100 })
      .default("إسعافات أولية")
      .notNull(),
    unitAr: varchar("unitAr", { length: 48 }).default("عبوة").notNull(),
    locationLabelAr: varchar("locationLabelAr", { length: 128 })
      .default("العيادة المدرسية")
      .notNull(),
    batchesJson: json("batchesJson").$type<HealthInventoryBatch[]>().notNull(),
    totalQty: int("totalQty").default(0).notNull(),
    nearestExpiryDate: timestamp("nearestExpiryDate"),
    minStockThreshold: int("minStockThreshold").default(5).notNull(),
    /** Optional student alias for student-specific emergency medication (PDPL isolated) */
    studentAliasId: int("studentAliasId"),
    isActive: boolean("isActive").default(true).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgItemCodeUq: uniqueIndex("hlt_inv_org_code_uq").on(
      table.organizationId,
      table.itemCode,
    ),
    orgExpiryIdx: index("hlt_inv_org_exp_idx").on(
      table.organizationId,
      table.nearestExpiryDate,
    ),
    orgAliasIdx: index("hlt_inv_org_alias_idx").on(
      table.organizationId,
      table.studentAliasId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_inv_org_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "hlt_inv_alias_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "hlt_inv_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type HealthFirstAidInventoryItem = typeof healthFirstAidInventory.$inferSelect;
export type InsertHealthFirstAidInventoryItem = typeof healthFirstAidInventory.$inferInsert;

// ─── 10. health_inventory_transactions (Immutable Stock Movement Ledger) ────

export const healthInventoryTransactions = mysqlTable(
  "health_inventory_transactions",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    inventoryItemId: int("inventoryItemId").notNull(),
    txType: mysqlEnum("txType", HEALTH_INVENTORY_TX_TYPES).notNull(),
    batchNo: varchar("batchNo", { length: 64 }).notNull(),
    qtyDelta: int("qtyDelta").notNull(),
    expiryDate: varchar("expiryDate", { length: 10 }),
    clinicVisitId: int("clinicVisitId"),
    noteAr: text("noteAr"),
    actorUserId: int("actorUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgItemCreatedIdx: index("hlt_inv_tx_org_item_at_idx").on(
      table.organizationId,
      table.inventoryItemId,
      table.createdAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_inv_tx_org_fk",
    }).onDelete("cascade"),
    itemFk: foreignKey({
      columns: [table.inventoryItemId],
      foreignColumns: [healthFirstAidInventory.id],
      name: "hlt_inv_tx_item_fk",
    }).onDelete("cascade"),
    visitFk: foreignKey({
      columns: [table.clinicVisitId],
      foreignColumns: [healthClinicVisits.id],
      name: "hlt_inv_tx_visit_fk",
    }).onDelete("set null"),
    actorFk: foreignKey({
      columns: [table.actorUserId],
      foreignColumns: [users.id],
      name: "hlt_inv_tx_actor_fk",
    }).onDelete("restrict"),
  }),
);

export type HealthInventoryTransaction = typeof healthInventoryTransactions.$inferSelect;
export type InsertHealthInventoryTransaction = typeof healthInventoryTransactions.$inferInsert;

// ─── 11. health_joint_plan_programs (25 Named 1448H MoE+MoH Programs) ───────

export const healthJointPlanPrograms = mysqlTable(
  "health_joint_plan_programs",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    academicYearLabel: varchar("academicYearLabel", { length: 32 })
      .default("1448هـ")
      .notNull(),
    termLabel: varchar("termLabel", { length: 32 }).default("year_round").notNull(),
    programCode: varchar("programCode", { length: 32 }).notNull(),
    ordinal: int("ordinal").notNull(),
    titleAr: varchar("titleAr", { length: 240 }).notNull(),
    domainAr: varchar("domainAr", { length: 120 }).notNull(),
    targetGroupAr: varchar("targetGroupAr", { length: 200 }).notNull(),
    status: mysqlEnum("status", JOINT_PLAN_PROGRAM_STATUSES)
      .default("planned")
      .notNull(),
    targetCount: int("targetCount").default(0).notNull(),
    reachedCount: int("reachedCount").default(0).notNull(),
    preScorePercent: int("preScorePercent"),
    postScorePercent: int("postScorePercent"),
    impactSummaryAr: text("impactSummaryAr"),
    linkedStandardsJson: json("linkedStandardsJson").$type<string[]>().notNull(),
    completedAt: timestamp("completedAt"),
    updatedByUserId: int("updatedByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgYearProgramUq: uniqueIndex("hlt_jp_org_yr_prog_uq").on(
      table.organizationId,
      table.academicYearLabel,
      table.programCode,
    ),
    orgStatusOrdIdx: index("hlt_jp_org_stat_ord_idx").on(
      table.organizationId,
      table.status,
      table.ordinal,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_jp_org_fk",
    }).onDelete("cascade"),
    updaterFk: foreignKey({
      columns: [table.updatedByUserId],
      foreignColumns: [users.id],
      name: "hlt_jp_updater_fk",
    }).onDelete("set null"),
  }),
);

export type HealthJointPlanProgram = typeof healthJointPlanPrograms.$inferSelect;
export type InsertHealthJointPlanProgram = typeof healthJointPlanPrograms.$inferInsert;

// ─── 12. health_vaccination_consents (Guardian QR Vaccination Consent) ──────

export const healthVaccinationConsents = mysqlTable(
  "health_vaccination_consents",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    campaignId: int("campaignId").notNull(),
    studentAliasId: int("studentAliasId").notNull(),
    vaccineNameAr: varchar("vaccineNameAr", { length: 160 }).notNull(),
    decision: mysqlEnum("decision", VACCINATION_CONSENT_DECISIONS).notNull(),
    submissionNonce: varchar("submissionNonce", { length: 96 }),
    guardianNoteAr: text("guardianNoteAr"),
    guardianAcknowledgedPdpl: boolean("guardianAcknowledgedPdpl")
      .default(true)
      .notNull(),
    submittedAt: timestamp("submittedAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    campAliasUq: uniqueIndex("hlt_vac_camp_alias_uq").on(
      table.campaignId,
      table.studentAliasId,
    ),
    orgNonceUq: uniqueIndex("hlt_vac_org_nonce_uq").on(
      table.organizationId,
      table.submissionNonce,
    ),
    orgCampDecisionIdx: index("hlt_vac_org_camp_dec_idx").on(
      table.organizationId,
      table.campaignId,
      table.decision,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_vac_org_fk",
    }).onDelete("cascade"),
    campFk: foreignKey({
      columns: [table.campaignId],
      foreignColumns: [healthQrCampaigns.id],
      name: "hlt_vac_camp_fk",
    }).onDelete("cascade"),
    aliasFk: foreignKey({
      columns: [table.studentAliasId],
      foreignColumns: [schoolStudentAliases.id],
      name: "hlt_vac_alias_fk",
    }).onDelete("cascade"),
  }),
);

export type HealthVaccinationConsent = typeof healthVaccinationConsents.$inferSelect;
export type InsertHealthVaccinationConsent = typeof healthVaccinationConsents.$inferInsert;

// ─── 13. health_committee_minutes (5 Official Health Committee Minutes) ─────

export const healthCommitteeMinutes = mysqlTable(
  "health_committee_minutes",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    academicYearLabel: varchar("academicYearLabel", { length: 32 })
      .default("1448هـ")
      .notNull(),
    minuteCode: varchar("minuteCode", { length: 32 }).notNull(),
    meetingNumber: int("meetingNumber").notNull(),
    titleAr: varchar("titleAr", { length: 240 }).notNull(),
    meetingDate: varchar("meetingDate", { length: 10 }).notNull(),
    locationAr: varchar("locationAr", { length: 160 })
      .default("مقر المدرسة")
      .notNull(),
    attendeesJson: json("attendeesJson")
      .$type<HealthCommitteeAttendee[]>()
      .notNull(),
    agendaItemsJson: json("agendaItemsJson").$type<string[]>().notNull(),
    decisionsJson: json("decisionsJson").$type<string[]>().notNull(),
    linkedStandardsJson: json("linkedStandardsJson").$type<string[]>().notNull(),
    status: mysqlEnum("status", COMMITTEE_MINUTE_STATUSES)
      .default("draft")
      .notNull(),
    verifyCode: varchar("verifyCode", { length: 32 }).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    approvedByUserId: int("approvedByUserId"),
    approvedAt: timestamp("approvedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgYearMinuteUq: uniqueIndex("hlt_min_org_yr_code_uq").on(
      table.organizationId,
      table.academicYearLabel,
      table.minuteCode,
    ),
    orgStatusNumIdx: index("hlt_min_org_stat_num_idx").on(
      table.organizationId,
      table.status,
      table.meetingNumber,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "hlt_min_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "hlt_min_creator_fk",
    }).onDelete("restrict"),
    approverFk: foreignKey({
      columns: [table.approvedByUserId],
      foreignColumns: [users.id],
      name: "hlt_min_approver_fk",
    }).onDelete("set null"),
  }),
);

export type HealthCommitteeMinute = typeof healthCommitteeMinutes.$inferSelect;
export type InsertHealthCommitteeMinute = typeof healthCommitteeMinutes.$inferInsert;

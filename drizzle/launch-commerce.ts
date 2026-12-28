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
  AI_OPT_OUT_SCOPES,
  BILLING_INVOICE_KINDS,
  PAYMENT_PROVIDERS,
  RAG_AUTHORITY_TIERS,
  RAG_DOCUMENT_SOURCE_KINDS,
  RAG_QUERY_EXECUTION_MODES,
  RAG_STORE_KINDS_4,
  SUBSCRIPTION_STATUSES,
  ZATCA_MODES,
  type BillingConsentsSnapshot,
  type RagRedactionStats,
  type RagStoreKind,
} from "../shared/launch-commerce-contracts";
import { organizations } from "./domain-core";
import { users } from "./schema";

// ─── 1. rag_knowledge_documents (4 Drive RAG Knowledge Stores — O009 / GAP013) ─

export const ragKnowledgeDocuments = mysqlTable(
  "rag_knowledge_documents",
  {
    id: int("id").autoincrement().primaryKey(),
    storeKind: mysqlEnum("storeKind", RAG_STORE_KINDS_4).notNull(),
    /** Null for global official stores (`moe_regulations_1448`, `etec_evidence_rubrics`); required for `school_operational_templates`. */
    organizationId: int("organizationId"),
    /** Required for `teacher_private_corpus` strict per-user isolation. */
    ownerUserId: int("ownerUserId"),
    titleAr: varchar("titleAr", { length: 240 }).notNull(),
    sourceKind: mysqlEnum("sourceKind", RAG_DOCUMENT_SOURCE_KINDS)
      .default("manual_entry")
      .notNull(),
    sourceLabelAr: varchar("sourceLabelAr", { length: 240 }).notNull(),
    authorityTier: mysqlEnum("authorityTier", RAG_AUTHORITY_TIERS)
      .default("school_approved")
      .notNull(),
    editionHijri: varchar("editionHijri", { length: 16 }).default("1448").notNull(),
    roleTagsJson: json("roleTagsJson").$type<string[]>().notNull(),
    /** ONLY locally PDPL-redacted chunks are persisted here — zero raw IDs/phones/IBANs/emails/diagnoses. */
    redactedChunksJson: json("redactedChunksJson").$type<string[]>().notNull(),
    redactedText: mediumtext("redactedText").notNull(),
    chunkCount: int("chunkCount").default(1).notNull(),
    contentHashSha256: varchar("contentHashSha256", { length: 64 }).notNull(),
    redactionStatsJson: json("redactionStatsJson").$type<RagRedactionStats>().notNull(),
    faceBlurApplied: boolean("faceBlurApplied").default(false).notNull(),
    isActive: boolean("isActive").default(true).notNull(),
    createdByUserId: int("createdByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    storeOrgActiveIdx: index("rag_doc_store_org_active_idx").on(
      table.storeKind,
      table.organizationId,
      table.isActive,
    ),
    storeOwnerActiveIdx: index("rag_doc_store_owner_active_idx").on(
      table.storeKind,
      table.ownerUserId,
      table.isActive,
    ),
    hashIdx: index("rag_doc_hash_idx").on(table.contentHashSha256),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "rag_doc_org_fk",
    }).onDelete("cascade"),
    ownerFk: foreignKey({
      columns: [table.ownerUserId],
      foreignColumns: [users.id],
      name: "rag_doc_owner_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "rag_doc_creator_fk",
    }).onDelete("set null"),
  }),
);

export type RagKnowledgeDocument = typeof ragKnowledgeDocuments.$inferSelect;
export type InsertRagKnowledgeDocument = typeof ragKnowledgeDocuments.$inferInsert;

// ─── 2. rag_query_audit_logs (Anonymized RAG Retrieval & Egress-Clean Telemetry) ─

export interface RagQueryAuditCitationMeta {
  readonly documentId: number;
  readonly storeKind: RagStoreKind;
  readonly sourceLabelAr: string;
  readonly relevanceScore: number;
}

export const ragQueryAuditLogs = mysqlTable(
  "rag_query_audit_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId"),
    actorUserId: int("actorUserId").notNull(),
    storesSearchedJson: json("storesSearchedJson").$type<RagStoreKind[]>().notNull(),
    /** SHA-256 hash of the redacted query — raw user query text is never stored in audit logs. */
    queryHashSha256: varchar("queryHashSha256", { length: 64 }).notNull(),
    redactedQueryLength: int("redactedQueryLength").default(0).notNull(),
    queryRedactionsCount: int("queryRedactionsCount").default(0).notNull(),
    executionMode: mysqlEnum("executionMode", RAG_QUERY_EXECUTION_MODES)
      .default("local_deterministic")
      .notNull(),
    aiOptOutActive: boolean("aiOptOutActive").default(false).notNull(),
    externalAiCalled: boolean("externalAiCalled").default(false).notNull(),
    egressClean: boolean("egressClean").default(true).notNull(),
    citationsCount: int("citationsCount").default(0).notNull(),
    citationsJson: json("citationsJson").$type<RagQueryAuditCitationMeta[]>().notNull(),
    latencyMs: int("latencyMs").default(0).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgCreatedIdx: index("rag_qlog_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    actorCreatedIdx: index("rag_qlog_actor_created_idx").on(
      table.actorUserId,
      table.createdAt,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "rag_qlog_org_fk",
    }).onDelete("set null"),
    actorFk: foreignKey({
      columns: [table.actorUserId],
      foreignColumns: [users.id],
      name: "rag_qlog_actor_fk",
    }).onDelete("cascade"),
  }),
);

export type RagQueryAuditLog = typeof ragQueryAuditLogs.$inferSelect;
export type InsertRagQueryAuditLog = typeof ragQueryAuditLogs.$inferInsert;

// ─── 3. billing_subscriptions (Moyasar / Tamara / PO + 21d Grace + Faris Archive) ─

export const billingSubscriptions = mysqlTable(
  "billing_subscriptions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    organizationId: int("organizationId"),
    planId: varchar("planId", { length: 48 }).notNull(),
    provider: mysqlEnum("provider", PAYMENT_PROVIDERS).notNull(),
    status: mysqlEnum("status", SUBSCRIPTION_STATUSES).default("trial").notNull(),
    billingPeriod: varchar("billingPeriod", { length: 16 }).default("annual").notNull(),
    amountHalalas: int("amountHalalas").default(0).notNull(),
    netHalalas: int("netHalalas").default(0).notNull(),
    vatHalalas: int("vatHalalas").default(0).notNull(),
    currency: varchar("currency", { length: 8 }).default("SAR").notNull(),
    consentsJson: json("consentsJson").$type<BillingConsentsSnapshot>().notNull(),
    providerCheckoutRef: varchar("providerCheckoutRef", { length: 128 }).notNull(),
    providerPaymentStatus: varchar("providerPaymentStatus", { length: 32 })
      .default("pending")
      .notNull(),
    poDocumentRef: varchar("poDocumentRef", { length: 160 }),
    buyerNameAr: varchar("buyerNameAr", { length: 180 }),
    buyerVatNumber: varchar("buyerVatNumber", { length: 32 }),
    currentPeriodStartAt: timestamp("currentPeriodStartAt"),
    currentPeriodEndAt: timestamp("currentPeriodEndAt"),
    graceEndsAt: timestamp("graceEndsAt"),
    canceledAt: timestamp("canceledAt"),
    invoiceCounter: int("invoiceCounter").default(0).notNull(),
    lastInvoiceHash: varchar("lastInvoiceHash", { length: 128 }),
    approvedByUserId: int("approvedByUserId"),
    approvedAt: timestamp("approvedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    checkoutRefUq: uniqueIndex("billing_sub_checkout_ref_uq").on(table.providerCheckoutRef),
    userStatusIdx: index("billing_sub_user_status_idx").on(
      table.userId,
      table.status,
      table.updatedAt,
    ),
    orgStatusIdx: index("billing_sub_org_status_idx").on(
      table.organizationId,
      table.status,
      table.updatedAt,
    ),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "billing_sub_user_fk",
    }).onDelete("cascade"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "billing_sub_org_fk",
    }).onDelete("cascade"),
    approverFk: foreignKey({
      columns: [table.approvedByUserId],
      foreignColumns: [users.id],
      name: "billing_sub_approver_fk",
    }).onDelete("set null"),
  }),
);

export type BillingSubscription = typeof billingSubscriptions.$inferSelect;
export type InsertBillingSubscription = typeof billingSubscriptions.$inferInsert;

// ─── 4. billing_invoices (Dual-Mode ZATCA Phase 1 TLV QR & Phase 2 UBL Sandbox) ─

export const billingInvoices = mysqlTable(
  "billing_invoices",
  {
    id: int("id").autoincrement().primaryKey(),
    subscriptionId: int("subscriptionId").notNull(),
    userId: int("userId").notNull(),
    organizationId: int("organizationId"),
    invoiceNumber: varchar("invoiceNumber", { length: 64 }).notNull(),
    invoiceUuid: varchar("invoiceUuid", { length: 64 }).notNull(),
    icv: int("icv").notNull(),
    pih: varchar("pih", { length: 128 }).notNull(),
    invoiceXmlHash: varchar("invoiceXmlHash", { length: 128 }).notNull(),
    zatcaMode: mysqlEnum("zatcaMode", ZATCA_MODES).default("phase1_tlv_qr").notNull(),
    invoiceKind: mysqlEnum("invoiceKind", BILLING_INVOICE_KINDS)
      .default("simplified")
      .notNull(),
    planId: varchar("planId", { length: 48 }).notNull(),
    planNameAr: varchar("planNameAr", { length: 160 }).notNull(),
    provider: mysqlEnum("provider", PAYMENT_PROVIDERS).notNull(),
    providerRef: varchar("providerRef", { length: 128 }),
    sellerNameAr: varchar("sellerNameAr", { length: 180 }).notNull(),
    sellerVatNumber: varchar("sellerVatNumber", { length: 32 }).notNull(),
    sellerCrNumber: varchar("sellerCrNumber", { length: 64 }).notNull(),
    buyerNameAr: varchar("buyerNameAr", { length: 180 }).notNull(),
    buyerVatNumber: varchar("buyerVatNumber", { length: 32 }),
    currency: varchar("currency", { length: 8 }).default("SAR").notNull(),
    netHalalas: int("netHalalas").notNull(),
    vatHalalas: int("vatHalalas").notNull(),
    totalHalalas: int("totalHalalas").notNull(),
    tlvQrBase64: text("tlvQrBase64").notNull(),
    ublXml: mediumtext("ublXml").notNull(),
    clearanceStatus: varchar("clearanceStatus", { length: 32 })
      .default("sandbox_cleared")
      .notNull(),
    issuedAt: timestamp("issuedAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    invoiceNumberUq: uniqueIndex("billing_inv_number_uq").on(table.invoiceNumber),
    invoiceUuidUq: uniqueIndex("billing_inv_uuid_uq").on(table.invoiceUuid),
    subIcvIdx: index("billing_inv_sub_icv_idx").on(table.subscriptionId, table.icv),
    userIssuedIdx: index("billing_inv_user_issued_idx").on(table.userId, table.issuedAt),
    orgIssuedIdx: index("billing_inv_org_issued_idx").on(table.organizationId, table.issuedAt),
    subFk: foreignKey({
      columns: [table.subscriptionId],
      foreignColumns: [billingSubscriptions.id],
      name: "billing_inv_sub_fk",
    }).onDelete("cascade"),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "billing_inv_user_fk",
    }).onDelete("restrict"),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "billing_inv_org_fk",
    }).onDelete("set null"),
  }),
);

export type BillingInvoice = typeof billingInvoices.$inferSelect;
export type InsertBillingInvoice = typeof billingInvoices.$inferInsert;

// ─── 5. billing_webhook_events (Idempotent Signed Payment Webhook Ledger) ────

export const billingWebhookEvents = mysqlTable(
  "billing_webhook_events",
  {
    id: int("id").autoincrement().primaryKey(),
    provider: mysqlEnum("provider", PAYMENT_PROVIDERS).notNull(),
    eventId: varchar("eventId", { length: 128 }).notNull(),
    eventType: varchar("eventType", { length: 64 }).notNull(),
    signatureVerified: boolean("signatureVerified").default(false).notNull(),
    payloadHashSha256: varchar("payloadHashSha256", { length: 64 }).notNull(),
    subscriptionId: int("subscriptionId"),
    invoiceId: int("invoiceId"),
    processingStatus: varchar("processingStatus", { length: 32 })
      .default("processed")
      .notNull(),
    processedAt: timestamp("processedAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    providerEventUq: uniqueIndex("billing_wh_provider_event_uq").on(
      table.provider,
      table.eventId,
    ),
    subCreatedIdx: index("billing_wh_sub_created_idx").on(
      table.subscriptionId,
      table.createdAt,
    ),
    subFk: foreignKey({
      columns: [table.subscriptionId],
      foreignColumns: [billingSubscriptions.id],
      name: "billing_wh_sub_fk",
    }).onDelete("set null"),
    invFk: foreignKey({
      columns: [table.invoiceId],
      foreignColumns: [billingInvoices.id],
      name: "billing_wh_inv_fk",
    }).onDelete("set null"),
  }),
);

export type BillingWebhookEvent = typeof billingWebhookEvents.$inferSelect;
export type InsertBillingWebhookEvent = typeof billingWebhookEvents.$inferInsert;

// ─── 6. org_governance_policies (S-04 AI Opt-Out & S-05 School Vacation Mode) ─

export const orgGovernancePolicies = mysqlTable(
  "org_governance_policies",
  {
    id: int("id").autoincrement().primaryKey(),
    scopeType: mysqlEnum("scopeType", AI_OPT_OUT_SCOPES).default("organization").notNull(),
    scopeKey: varchar("scopeKey", { length: 64 }).notNull(),
    organizationId: int("organizationId"),
    userId: int("userId"),
    aiProcessingOptOut: boolean("aiProcessingOptOut").default(false).notNull(),
    aiOptOutReasonAr: varchar("aiOptOutReasonAr", { length: 240 }),
    vacationModeEnabled: boolean("vacationModeEnabled").default(false).notNull(),
    vacationStartDateIso: varchar("vacationStartDateIso", { length: 16 }),
    vacationEndDateIso: varchar("vacationEndDateIso", { length: 16 }),
    vacationLabelAr: varchar("vacationLabelAr", { length: 160 }),
    pauseNonCriticalReminders: boolean("pauseNonCriticalReminders").default(true).notNull(),
    pauseSlaEscalations: boolean("pauseSlaEscalations").default(true).notNull(),
    vaultKeyVersion: int("vaultKeyVersion").default(1).notNull(),
    vaultShreddedAt: timestamp("vaultShreddedAt"),
    updatedByUserId: int("updatedByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    scopeKeyUq: uniqueIndex("org_gov_pol_scope_uq").on(table.scopeKey),
    orgIdx: index("org_gov_pol_org_idx").on(table.organizationId),
    userIdx: index("org_gov_pol_user_idx").on(table.userId),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "org_gov_pol_org_fk",
    }).onDelete("cascade"),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "org_gov_pol_user_fk",
    }).onDelete("cascade"),
    updatedByFk: foreignKey({
      columns: [table.updatedByUserId],
      foreignColumns: [users.id],
      name: "org_gov_pol_upd_fk",
    }).onDelete("set null"),
  }),
);

export type OrgGovernancePolicy = typeof orgGovernancePolicies.$inferSelect;
export type InsertOrgGovernancePolicy = typeof orgGovernancePolicies.$inferInsert;

// ─── 7. org_crypto_shred_events (S-03 Immutable Crypto-Shredding Receipt Log) ─

export const orgCryptoShredEvents = mysqlTable(
  "org_crypto_shred_events",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    executedByUserId: int("executedByUserId").notNull(),
    previousKeyVersion: int("previousKeyVersion").default(1).notNull(),
    shreddedRowsCount: int("shreddedRowsCount").default(0).notNull(),
    affectedAliasIdsCount: int("affectedAliasIdsCount").default(0).notNull(),
    confirmationPhraseHash: varchar("confirmationPhraseHash", { length: 64 }).notNull(),
    reasonAr: text("reasonAr").notNull(),
    destructionCertificateHash: varchar("destructionCertificateHash", { length: 64 }).notNull(),
    receiptCode: varchar("receiptCode", { length: 32 }).notNull(),
    executedAt: timestamp("executedAt").defaultNow().notNull(),
  },
  table => ({
    receiptUq: uniqueIndex("org_shred_receipt_uq").on(table.receiptCode),
    orgExecIdx: index("org_shred_org_exec_idx").on(table.organizationId, table.executedAt),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "org_shred_org_fk",
    }).onDelete("cascade"),
    actorFk: foreignKey({
      columns: [table.executedByUserId],
      foreignColumns: [users.id],
      name: "org_shred_actor_fk",
    }).onDelete("restrict"),
  }),
);

export type OrgCryptoShredEvent = typeof orgCryptoShredEvents.$inferSelect;
export type InsertOrgCryptoShredEvent = typeof orgCryptoShredEvents.$inferInsert;

// ─── 8. org_setup_wizard_progress (30-Minute School Setup Wizard Progress) ───

export const orgSetupWizardProgress = mysqlTable(
  "org_setup_wizard_progress",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    completedStepsJson: json("completedStepsJson").$type<string[]>().notNull(),
    stepNotesJson: json("stepNotesJson").$type<Record<string, Record<string, unknown>>>(),
    schoolStage: varchar("schoolStage", { length: 32 }),
    complexModeEnabled: boolean("complexModeEnabled").default(false).notNull(),
    schoolGenderMode: varchar("schoolGenderMode", { length: 32 }),
    calendarRegion: varchar("calendarRegion", { length: 48 }),
    cityId: varchar("cityId", { length: 32 }),
    completionPercent: int("completionPercent").default(0).notNull(),
    estimatedMinutesRemaining: int("estimatedMinutesRemaining").default(30).notNull(),
    startedAt: timestamp("startedAt").defaultNow().notNull(),
    completedAt: timestamp("completedAt"),
    updatedByUserId: int("updatedByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgUq: uniqueIndex("org_setup_wiz_org_uq").on(table.organizationId),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "org_setup_wiz_org_fk",
    }).onDelete("cascade"),
    updatedByFk: foreignKey({
      columns: [table.updatedByUserId],
      foreignColumns: [users.id],
      name: "org_setup_wiz_upd_fk",
    }).onDelete("set null"),
  }),
);

export type OrgSetupWizardProgress = typeof orgSetupWizardProgress.$inferSelect;
export type InsertOrgSetupWizardProgress = typeof orgSetupWizardProgress.$inferInsert;

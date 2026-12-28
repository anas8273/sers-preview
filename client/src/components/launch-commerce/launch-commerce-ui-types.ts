/**
 * SERS v8.1-S10b — Pure UI View-Model Types for Launch Commerce, Setup Wizard,
 * & AI Knowledge / PDPL Governance (`/billing`, `/account/setup-wizard`, `/support/ai-knowledge`).
 */

export type BillingSubscriptionStatus =
  | "trial"
  | "active"
  | "grace_21d"
  | "faris_archive_readonly"
  | "canceled";

export type BillingPaymentProvider = "moyasar" | "tamara" | "bank_po";

export type BillingZatcaMode = "phase1_tlv_qr" | "phase2_ubl_sandbox";

export interface BillingProviderReadinessView {
  readonly moyasarConfigured: boolean;
  readonly tamaraConfigured: boolean;
  readonly bankPoEnabled: boolean;
  readonly zatcaMode: BillingZatcaMode;
}

export interface BillingInvoiceRowView {
  readonly id: number;
  readonly invoiceNumber: string;
  readonly issuedAtIso: string;
  readonly planId: string;
  readonly planNameAr: string;
  readonly provider: BillingPaymentProvider;
  readonly zatcaMode: BillingZatcaMode;
  readonly netSar: number;
  readonly vatSar: number;
  readonly totalSar: number;
  readonly status: "paid" | "pending_po" | "voided" | "refunded";
  readonly icv?: number | null;
  readonly hasPhase1TlvQr: boolean;
  readonly hasPhase2UblXml: boolean;
}

export interface BillingSubscriptionOverviewView {
  readonly planId: string;
  readonly planNameAr: string;
  readonly status: BillingSubscriptionStatus;
  readonly expiresAtIso: string | null;
  readonly graceEndsAtIso: string | null;
  readonly graceDaysRemaining: number;
  readonly graceTotalDays: number;
  readonly farisArchiveReadOnlyAlwaysAccessible: boolean;
  readonly aiCreditsIncluded: number;
  readonly aiCreditsUsed: number;
  readonly providerReadiness: BillingProviderReadinessView;
  readonly invoices: readonly BillingInvoiceRowView[];
}

export interface FarisArchiveItemView {
  readonly id: number | string;
  readonly titleAr: string;
  readonly standardCode: string;
  readonly issuedAtIso: string;
  readonly verifyCode12: string;
  readonly outputKind: string;
}

export interface FarisPermanentArchiveView {
  readonly alwaysAccessible: boolean;
  readonly readOnlyMode: boolean;
  readonly noticeAr: string;
  readonly totalItemsCount: number;
  readonly items: readonly FarisArchiveItemView[];
}

export interface CheckoutIntentFeedbackView {
  readonly provider: BillingPaymentProvider;
  readonly referenceCode: string;
  readonly planNameAr: string;
  readonly totalSar: number;
  readonly installmentOf4Sar?: number | null;
  readonly statusLabelAr: string;
  readonly instructionsAr: string;
  readonly checkoutUrl?: string | null;
}

export type SetupWizardStepId =
  | "school_profile"
  | "roles_structure"
  | "timing_adhan"
  | "health_compliance"
  | "pdpl_ai_policy"
  | "etec_baseline";

export interface SetupWizardStepDefinitionView {
  readonly id: SetupWizardStepId;
  readonly stepNumber: number;
  readonly titleAr: string;
  readonly descriptionAr: string;
  readonly estimatedMinutes: number;
  readonly targetRoute: string;
  readonly targetActionLabelAr: string;
  readonly secondaryRoute?: string;
  readonly secondaryActionLabelAr?: string;
  readonly highlightsAr: readonly string[];
}

export interface SetupWizardStateView {
  readonly organizationId: number;
  readonly organizationNameAr: string;
  readonly completedSteps: readonly SetupWizardStepId[];
  readonly completionPercent: number;
  readonly estimatedMinutesRemaining: number;
  readonly totalEstimatedMinutes: number;
  readonly schoolStage: string;
  readonly complexModeEnabled: boolean;
  readonly schoolGenderMode: string;
  readonly calendarRegion: string;
  readonly cityId: string;
  readonly startedAtIso?: string | null;
  readonly completedAtIso?: string | null;
}

export type RagStoreKind =
  | "moe_regulations_1448"
  | "etec_evidence_rubrics"
  | "school_operational_templates"
  | "teacher_private_corpus";

export interface RagStoreSummaryView {
  readonly kind: RagStoreKind;
  readonly titleAr: string;
  readonly descriptionAr: string;
  readonly scopeLabelAr: string;
  readonly documentCount: number;
}

export interface RagDocumentRowView {
  readonly id: number;
  readonly storeKind: RagStoreKind;
  readonly titleAr: string;
  readonly sourceLabel: string;
  readonly contentHash: string;
  readonly redactionsCount: number;
  readonly faceBlurApplied: boolean;
  readonly chunkCount: number;
  readonly createdAtIso: string;
}

export interface RagCitationItemView {
  readonly documentId: number;
  readonly storeKind: RagStoreKind;
  readonly titleAr: string;
  readonly sourceLabel: string;
  readonly snippetAr: string;
  readonly score: number;
}

export interface RagQueryResultView {
  readonly queryText: string;
  readonly answerAr: string;
  readonly engineMode: "deterministic_local" | "ai_grounded";
  readonly egressClean: boolean;
  readonly aiOptOutActive: boolean;
  readonly citations: readonly RagCitationItemView[];
}

export interface RedactionPreviewResultView {
  readonly redactedText: string;
  readonly redactionsCount: number;
  readonly categories: Readonly<Record<string, number>>;
  readonly egressClean: boolean;
  readonly faceBlurApplied: boolean;
  readonly blurredFacesCount: number;
}

export interface GovernancePoliciesView {
  readonly organizationId: number;
  readonly aiProcessingOptOut: boolean;
  readonly aiOptOutReasonAr: string;
  readonly vacationModeEnabled: boolean;
  readonly vacationStartDateIso: string;
  readonly vacationEndDateIso: string;
  readonly vacationLabelAr: string;
  readonly pauseNonCriticalReminders: boolean;
  readonly pauseSlaEscalations: boolean;
  readonly vacationCurrentlyActive: boolean;
  readonly vaultKeyVersion: number;
  readonly vaultShreddedAtIso: string | null;
}

export interface CryptoShredEventView {
  readonly id: number;
  readonly receiptCode: string;
  readonly previousKeyVersion: number;
  readonly shreddedRowsCount: number;
  readonly affectedAliasIdsCount: number;
  readonly reasonAr: string;
  readonly destructionCertificateHash: string;
  readonly executedAtIso: string;
}

export interface PortabilityExportSummaryView {
  readonly format: "json" | "csv";
  readonly filename: string;
  readonly checksumSha256: string;
  readonly totalRecords: number;
  readonly exportedAtIso: string;
}

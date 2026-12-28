CREATE TABLE `billing_invoices` (
	`id` int AUTO_INCREMENT NOT NULL,
	`subscriptionId` int NOT NULL,
	`userId` int NOT NULL,
	`organizationId` int,
	`invoiceNumber` varchar(64) NOT NULL,
	`invoiceUuid` varchar(64) NOT NULL,
	`icv` int NOT NULL,
	`pih` varchar(128) NOT NULL,
	`invoiceXmlHash` varchar(128) NOT NULL,
	`zatcaMode` enum('phase1_tlv_qr','phase2_ubl_sandbox') NOT NULL DEFAULT 'phase1_tlv_qr',
	`invoiceKind` enum('simplified','standard') NOT NULL DEFAULT 'simplified',
	`planId` varchar(48) NOT NULL,
	`planNameAr` varchar(160) NOT NULL,
	`provider` enum('moyasar','tamara','bank_po') NOT NULL,
	`providerRef` varchar(128),
	`sellerNameAr` varchar(180) NOT NULL,
	`sellerVatNumber` varchar(32) NOT NULL,
	`sellerCrNumber` varchar(64) NOT NULL,
	`buyerNameAr` varchar(180) NOT NULL,
	`buyerVatNumber` varchar(32),
	`currency` varchar(8) NOT NULL DEFAULT 'SAR',
	`netHalalas` int NOT NULL,
	`vatHalalas` int NOT NULL,
	`totalHalalas` int NOT NULL,
	`tlvQrBase64` text NOT NULL,
	`ublXml` mediumtext NOT NULL,
	`clearanceStatus` varchar(32) NOT NULL DEFAULT 'sandbox_cleared',
	`issuedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `billing_invoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `billing_inv_number_uq` UNIQUE(`invoiceNumber`),
	CONSTRAINT `billing_inv_uuid_uq` UNIQUE(`invoiceUuid`)
);
--> statement-breakpoint
CREATE TABLE `billing_subscriptions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`organizationId` int,
	`planId` varchar(48) NOT NULL,
	`provider` enum('moyasar','tamara','bank_po') NOT NULL,
	`status` enum('trial','active','grace_21d','faris_archive_readonly','canceled') NOT NULL DEFAULT 'trial',
	`billingPeriod` varchar(16) NOT NULL DEFAULT 'annual',
	`amountHalalas` int NOT NULL DEFAULT 0,
	`netHalalas` int NOT NULL DEFAULT 0,
	`vatHalalas` int NOT NULL DEFAULT 0,
	`currency` varchar(8) NOT NULL DEFAULT 'SAR',
	`consentsJson` json NOT NULL,
	`providerCheckoutRef` varchar(128) NOT NULL,
	`providerPaymentStatus` varchar(32) NOT NULL DEFAULT 'pending',
	`poDocumentRef` varchar(160),
	`buyerNameAr` varchar(180),
	`buyerVatNumber` varchar(32),
	`currentPeriodStartAt` timestamp,
	`currentPeriodEndAt` timestamp,
	`graceEndsAt` timestamp,
	`canceledAt` timestamp,
	`invoiceCounter` int NOT NULL DEFAULT 0,
	`lastInvoiceHash` varchar(128),
	`approvedByUserId` int,
	`approvedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `billing_subscriptions_id` PRIMARY KEY(`id`),
	CONSTRAINT `billing_sub_checkout_ref_uq` UNIQUE(`providerCheckoutRef`)
);
--> statement-breakpoint
CREATE TABLE `billing_webhook_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`provider` enum('moyasar','tamara','bank_po') NOT NULL,
	`eventId` varchar(128) NOT NULL,
	`eventType` varchar(64) NOT NULL,
	`signatureVerified` boolean NOT NULL DEFAULT false,
	`payloadHashSha256` varchar(64) NOT NULL,
	`subscriptionId` int,
	`invoiceId` int,
	`processingStatus` varchar(32) NOT NULL DEFAULT 'processed',
	`processedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `billing_webhook_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `billing_wh_provider_event_uq` UNIQUE(`provider`,`eventId`)
);
--> statement-breakpoint
CREATE TABLE `org_crypto_shred_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`executedByUserId` int NOT NULL,
	`previousKeyVersion` int NOT NULL DEFAULT 1,
	`shreddedRowsCount` int NOT NULL DEFAULT 0,
	`affectedAliasIdsCount` int NOT NULL DEFAULT 0,
	`confirmationPhraseHash` varchar(64) NOT NULL,
	`reasonAr` text NOT NULL,
	`destructionCertificateHash` varchar(64) NOT NULL,
	`receiptCode` varchar(32) NOT NULL,
	`executedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `org_crypto_shred_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `org_shred_receipt_uq` UNIQUE(`receiptCode`)
);
--> statement-breakpoint
CREATE TABLE `org_governance_policies` (
	`id` int AUTO_INCREMENT NOT NULL,
	`scopeType` enum('organization','user') NOT NULL DEFAULT 'organization',
	`scopeKey` varchar(64) NOT NULL,
	`organizationId` int,
	`userId` int,
	`aiProcessingOptOut` boolean NOT NULL DEFAULT false,
	`aiOptOutReasonAr` varchar(240),
	`vacationModeEnabled` boolean NOT NULL DEFAULT false,
	`vacationStartDateIso` varchar(16),
	`vacationEndDateIso` varchar(16),
	`vacationLabelAr` varchar(160),
	`pauseNonCriticalReminders` boolean NOT NULL DEFAULT true,
	`pauseSlaEscalations` boolean NOT NULL DEFAULT true,
	`vaultKeyVersion` int NOT NULL DEFAULT 1,
	`vaultShreddedAt` timestamp,
	`updatedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `org_governance_policies_id` PRIMARY KEY(`id`),
	CONSTRAINT `org_gov_pol_scope_uq` UNIQUE(`scopeKey`)
);
--> statement-breakpoint
CREATE TABLE `org_setup_wizard_progress` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`completedStepsJson` json NOT NULL,
	`stepNotesJson` json,
	`schoolStage` varchar(32),
	`complexModeEnabled` boolean NOT NULL DEFAULT false,
	`schoolGenderMode` varchar(32),
	`calendarRegion` varchar(48),
	`cityId` varchar(32),
	`completionPercent` int NOT NULL DEFAULT 0,
	`estimatedMinutesRemaining` int NOT NULL DEFAULT 30,
	`startedAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	`updatedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `org_setup_wizard_progress_id` PRIMARY KEY(`id`),
	CONSTRAINT `org_setup_wiz_org_uq` UNIQUE(`organizationId`)
);
--> statement-breakpoint
CREATE TABLE `rag_knowledge_documents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storeKind` enum('moe_regulations_1448','etec_evidence_rubrics','school_operational_templates','teacher_private_corpus') NOT NULL,
	`organizationId` int,
	`ownerUserId` int,
	`titleAr` varchar(240) NOT NULL,
	`sourceKind` enum('drive_curated','official_pdf','school_template','teacher_upload','manual_entry') NOT NULL DEFAULT 'manual_entry',
	`sourceLabelAr` varchar(240) NOT NULL,
	`authorityTier` enum('official_moe_etec','sers_curated_template','school_approved','teacher_private') NOT NULL DEFAULT 'school_approved',
	`editionHijri` varchar(16) NOT NULL DEFAULT '1448',
	`roleTagsJson` json NOT NULL,
	`redactedChunksJson` json NOT NULL,
	`redactedText` mediumtext NOT NULL,
	`chunkCount` int NOT NULL DEFAULT 1,
	`contentHashSha256` varchar(64) NOT NULL,
	`redactionStatsJson` json NOT NULL,
	`faceBlurApplied` boolean NOT NULL DEFAULT false,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `rag_knowledge_documents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `rag_query_audit_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int,
	`actorUserId` int NOT NULL,
	`storesSearchedJson` json NOT NULL,
	`queryHashSha256` varchar(64) NOT NULL,
	`redactedQueryLength` int NOT NULL DEFAULT 0,
	`queryRedactionsCount` int NOT NULL DEFAULT 0,
	`executionMode` enum('local_deterministic','ai_grounded_redacted','ai_opt_out_local_only') NOT NULL DEFAULT 'local_deterministic',
	`aiOptOutActive` boolean NOT NULL DEFAULT false,
	`externalAiCalled` boolean NOT NULL DEFAULT false,
	`egressClean` boolean NOT NULL DEFAULT true,
	`citationsCount` int NOT NULL DEFAULT 0,
	`citationsJson` json NOT NULL,
	`latencyMs` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `rag_query_audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `billing_invoices` ADD CONSTRAINT `billing_inv_sub_fk` FOREIGN KEY (`subscriptionId`) REFERENCES `billing_subscriptions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `billing_invoices` ADD CONSTRAINT `billing_inv_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `billing_invoices` ADD CONSTRAINT `billing_inv_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `billing_subscriptions` ADD CONSTRAINT `billing_sub_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `billing_subscriptions` ADD CONSTRAINT `billing_sub_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `billing_subscriptions` ADD CONSTRAINT `billing_sub_approver_fk` FOREIGN KEY (`approvedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `billing_webhook_events` ADD CONSTRAINT `billing_wh_sub_fk` FOREIGN KEY (`subscriptionId`) REFERENCES `billing_subscriptions`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `billing_webhook_events` ADD CONSTRAINT `billing_wh_inv_fk` FOREIGN KEY (`invoiceId`) REFERENCES `billing_invoices`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_crypto_shred_events` ADD CONSTRAINT `org_shred_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_crypto_shred_events` ADD CONSTRAINT `org_shred_actor_fk` FOREIGN KEY (`executedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_governance_policies` ADD CONSTRAINT `org_gov_pol_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_governance_policies` ADD CONSTRAINT `org_gov_pol_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_governance_policies` ADD CONSTRAINT `org_gov_pol_upd_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_setup_wizard_progress` ADD CONSTRAINT `org_setup_wiz_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_setup_wizard_progress` ADD CONSTRAINT `org_setup_wiz_upd_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rag_knowledge_documents` ADD CONSTRAINT `rag_doc_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rag_knowledge_documents` ADD CONSTRAINT `rag_doc_owner_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rag_knowledge_documents` ADD CONSTRAINT `rag_doc_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rag_query_audit_logs` ADD CONSTRAINT `rag_qlog_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rag_query_audit_logs` ADD CONSTRAINT `rag_qlog_actor_fk` FOREIGN KEY (`actorUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `billing_inv_sub_icv_idx` ON `billing_invoices` (`subscriptionId`,`icv`);--> statement-breakpoint
CREATE INDEX `billing_inv_user_issued_idx` ON `billing_invoices` (`userId`,`issuedAt`);--> statement-breakpoint
CREATE INDEX `billing_inv_org_issued_idx` ON `billing_invoices` (`organizationId`,`issuedAt`);--> statement-breakpoint
CREATE INDEX `billing_sub_user_status_idx` ON `billing_subscriptions` (`userId`,`status`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `billing_sub_org_status_idx` ON `billing_subscriptions` (`organizationId`,`status`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `billing_wh_sub_created_idx` ON `billing_webhook_events` (`subscriptionId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `org_shred_org_exec_idx` ON `org_crypto_shred_events` (`organizationId`,`executedAt`);--> statement-breakpoint
CREATE INDEX `org_gov_pol_org_idx` ON `org_governance_policies` (`organizationId`);--> statement-breakpoint
CREATE INDEX `org_gov_pol_user_idx` ON `org_governance_policies` (`userId`);--> statement-breakpoint
CREATE INDEX `rag_doc_store_org_active_idx` ON `rag_knowledge_documents` (`storeKind`,`organizationId`,`isActive`);--> statement-breakpoint
CREATE INDEX `rag_doc_store_owner_active_idx` ON `rag_knowledge_documents` (`storeKind`,`ownerUserId`,`isActive`);--> statement-breakpoint
CREATE INDEX `rag_doc_hash_idx` ON `rag_knowledge_documents` (`contentHashSha256`);--> statement-breakpoint
CREATE INDEX `rag_qlog_org_created_idx` ON `rag_query_audit_logs` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `rag_qlog_actor_created_idx` ON `rag_query_audit_logs` (`actorUserId`,`createdAt`);
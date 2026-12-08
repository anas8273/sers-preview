CREATE TABLE `cert_batches` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`creatorUserId` int NOT NULL,
	`assignmentId` int,
	`workItemId` int,
	`title` varchar(255) NOT NULL,
	`totalRows` int NOT NULL,
	`cleanCount` int NOT NULL,
	`blankCount` int NOT NULL DEFAULT 0,
	`duplicateCount` int NOT NULL DEFAULT 0,
	`status` enum('preflight_blocked','issued') NOT NULL DEFAULT 'issued',
	`preflightJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `cert_batches_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `cert_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`batchId` int NOT NULL,
	`organizationId` int NOT NULL,
	`rowIndex` int NOT NULL,
	`recipientName` varchar(255) NOT NULL,
	`certTitle` varchar(255) NOT NULL,
	`issuedDate` varchar(64),
	`workVersionId` int NOT NULL,
	`outputId` int NOT NULL,
	`outputToken` varchar(128) NOT NULL,
	`qrUrl` varchar(512) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `cert_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `cert_item_batch_row_unique` UNIQUE(`batchId`,`rowIndex`),
	CONSTRAINT `cert_item_token_unique` UNIQUE(`outputToken`)
);
--> statement-breakpoint
CREATE TABLE `diagnostic_pair_entries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`diagnosticPairId` int NOT NULL,
	`organizationId` int,
	`studentCode` varchar(128) NOT NULL,
	`preRaw` varchar(64),
	`postRaw` varchar(64),
	`preScoreMilli` int,
	`postScoreMilli` int,
	`status` enum('paired','excluded_absent_pre','excluded_absent_post','excluded_missing_pre','excluded_missing_post','excluded_late_entry','excluded_invalid') NOT NULL,
	`exclusionReason` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `diagnostic_pair_entries_id` PRIMARY KEY(`id`),
	CONSTRAINT `diag_pair_entry_unique` UNIQUE(`diagnosticPairId`,`studentCode`)
);
--> statement-breakpoint
CREATE TABLE `diagnostic_pairs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int,
	`creatorUserId` int NOT NULL,
	`assignmentId` int,
	`academicYearId` int,
	`academicTermId` int,
	`workItemId` int,
	`title` varchar(255) NOT NULL,
	`subject` varchar(128),
	`grade` varchar(128),
	`indicatorKey` varchar(128),
	`scaleMax` int NOT NULL DEFAULT 20,
	`preScaleMax` int,
	`postScaleMax` int,
	`pairedCount` int NOT NULL DEFAULT 0,
	`excludedCount` int NOT NULL DEFAULT 0,
	`summaryJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `diagnostic_pairs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `exam_specs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`creatorUserId` int NOT NULL,
	`assignmentId` int,
	`workItemId` int,
	`title` varchar(255) NOT NULL,
	`subject` varchar(128) NOT NULL,
	`grade` varchar(128) NOT NULL,
	`semester` varchar(64) NOT NULL DEFAULT 'الأول',
	`maxScore` int NOT NULL,
	`totalWeight` int NOT NULL DEFAULT 100,
	`policyVersion` varchar(64) NOT NULL DEFAULT 'دليل الاختبارات 2025',
	`specTableJson` json NOT NULL,
	`examPaperText` text NOT NULL,
	`answerKeyJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `exam_specs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `cert_batches` ADD CONSTRAINT `cert_batches_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cert_batches` ADD CONSTRAINT `cert_batches_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cert_batches` ADD CONSTRAINT `cert_batches_assignmentId_work_assignments_id_fk` FOREIGN KEY (`assignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cert_batches` ADD CONSTRAINT `cert_batches_workItemId_work_items_id_fk` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cert_items` ADD CONSTRAINT `cert_items_batchId_cert_batches_id_fk` FOREIGN KEY (`batchId`) REFERENCES `cert_batches`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cert_items` ADD CONSTRAINT `cert_items_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cert_items` ADD CONSTRAINT `cert_items_workVersionId_work_versions_id_fk` FOREIGN KEY (`workVersionId`) REFERENCES `work_versions`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `cert_items` ADD CONSTRAINT `cert_items_outputId_outputs_id_fk` FOREIGN KEY (`outputId`) REFERENCES `outputs`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pair_entries` ADD CONSTRAINT `diagnostic_pair_entries_diagnosticPairId_diagnostic_pairs_id_fk` FOREIGN KEY (`diagnosticPairId`) REFERENCES `diagnostic_pairs`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pair_entries` ADD CONSTRAINT `diagnostic_pair_entries_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pairs` ADD CONSTRAINT `diagnostic_pairs_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pairs` ADD CONSTRAINT `diagnostic_pairs_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pairs` ADD CONSTRAINT `diagnostic_pairs_assignmentId_work_assignments_id_fk` FOREIGN KEY (`assignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pairs` ADD CONSTRAINT `diagnostic_pairs_academicYearId_academic_years_id_fk` FOREIGN KEY (`academicYearId`) REFERENCES `academic_years`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pairs` ADD CONSTRAINT `diagnostic_pairs_academicTermId_academic_terms_id_fk` FOREIGN KEY (`academicTermId`) REFERENCES `academic_terms`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `diagnostic_pairs` ADD CONSTRAINT `diagnostic_pairs_workItemId_work_items_id_fk` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_specs` ADD CONSTRAINT `exam_specs_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_specs` ADD CONSTRAINT `exam_specs_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_specs` ADD CONSTRAINT `exam_specs_assignmentId_work_assignments_id_fk` FOREIGN KEY (`assignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_specs` ADD CONSTRAINT `exam_specs_workItemId_work_items_id_fk` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `cert_batch_org_created_idx` ON `cert_batches` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `cert_item_output_idx` ON `cert_items` (`outputId`);--> statement-breakpoint
CREATE INDEX `cert_item_org_batch_idx` ON `cert_items` (`organizationId`,`batchId`);--> statement-breakpoint
CREATE INDEX `diag_pair_entry_org_idx` ON `diagnostic_pair_entries` (`organizationId`,`diagnosticPairId`);--> statement-breakpoint
CREATE INDEX `diag_pair_org_created_idx` ON `diagnostic_pairs` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `diag_pair_creator_idx` ON `diagnostic_pairs` (`creatorUserId`);--> statement-breakpoint
CREATE INDEX `diag_pair_work_item_idx` ON `diagnostic_pairs` (`workItemId`);--> statement-breakpoint
CREATE INDEX `exam_spec_org_creator_idx` ON `exam_specs` (`organizationId`,`creatorUserId`);--> statement-breakpoint
CREATE INDEX `exam_spec_work_item_idx` ON `exam_specs` (`workItemId`);
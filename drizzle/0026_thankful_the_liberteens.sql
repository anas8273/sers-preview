CREATE TABLE `adm_correspondence` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`creatorUserId` int NOT NULL,
	`assignmentId` int,
	`registryNumber` varchar(128) NOT NULL,
	`corrType` varchar(48) NOT NULL DEFAULT 'incoming',
	`subject` varchar(500) NOT NULL,
	`counterparty` varchar(255),
	`assignedToUserId` int,
	`dueDate` timestamp,
	`status` enum('registered','referred','acknowledged','delivered_pending_archive','archived','cancelled') NOT NULL DEFAULT 'registered',
	`isConfidentialLeave` boolean NOT NULL DEFAULT false,
	`deliveredByUserId` int,
	`deliveredAt` timestamp,
	`attachmentAssetId` int,
	`payloadJson` json NOT NULL,
	`revision` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `adm_correspondence_id` PRIMARY KEY(`id`),
	CONSTRAINT `adm_corr_org_registry_unique` UNIQUE(`organizationId`,`registryNumber`)
);
--> statement-breakpoint
CREATE TABLE `inventory_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`moduleCode` enum('LAB-INV','LRC-INV') NOT NULL,
	`itemCode` varchar(128) NOT NULL,
	`name` varchar(255) NOT NULL,
	`unit` varchar(64) NOT NULL DEFAULT 'قطعة',
	`itemType` varchar(64) NOT NULL DEFAULT 'standard',
	`openingBalance` int NOT NULL DEFAULT 0,
	`availableBalance` int NOT NULL DEFAULT 0,
	`reservedQuantity` int NOT NULL DEFAULT 0,
	`issuedOutQuantity` int NOT NULL DEFAULT 0,
	`damagedQuantity` int NOT NULL DEFAULT 0,
	`maintenanceStatus` varchar(64) NOT NULL DEFAULT 'operational',
	`revision` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `inventory_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `inv_item_org_mod_code_unique` UNIQUE(`organizationId`,`moduleCode`,`itemCode`)
);
--> statement-breakpoint
CREATE TABLE `inventory_transactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`itemId` int NOT NULL,
	`organizationId` int NOT NULL,
	`moduleCode` enum('LAB-INV','LRC-INV') NOT NULL,
	`requestedByUserId` int,
	`handledByUserId` int NOT NULL,
	`txType` varchar(48) NOT NULL,
	`quantity` int NOT NULL,
	`returnedQuantity` int NOT NULL DEFAULT 0,
	`status` varchar(48) NOT NULL DEFAULT 'completed',
	`idempotencyKey` varchar(128) NOT NULL,
	`purpose` varchar(500),
	`receiptJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `inventory_transactions_id` PRIMARY KEY(`id`),
	CONSTRAINT `inv_tx_org_mod_idemp_unique` UNIQUE(`organizationId`,`moduleCode`,`idempotencyKey`)
);
--> statement-breakpoint
CREATE TABLE `survey_polls` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`creatorUserId` int NOT NULL,
	`linkedWorkItemId` int,
	`title` varchar(255) NOT NULL,
	`purpose` varchar(500),
	`targetAudience` varchar(255),
	`isAnonymous` boolean NOT NULL DEFAULT true,
	`invitedCount` int,
	`questionsJson` json NOT NULL,
	`status` enum('draft','published_open','closed_analyzed','archived') NOT NULL DEFAULT 'draft',
	`batchSummaryJson` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `survey_polls_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `survey_responses` (
	`id` int AUTO_INCREMENT NOT NULL,
	`pollId` int NOT NULL,
	`organizationId` int NOT NULL,
	`respondentHash` varchar(128) NOT NULL,
	`idempotencyKey` varchar(128) NOT NULL,
	`score` int,
	`isComplete` boolean NOT NULL DEFAULT true,
	`isDuplicate` boolean NOT NULL DEFAULT false,
	`answersJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `survey_responses_id` PRIMARY KEY(`id`),
	CONSTRAINT `survey_resp_poll_idemp_unique` UNIQUE(`pollId`,`idempotencyKey`),
	CONSTRAINT `survey_resp_poll_hash_unique` UNIQUE(`pollId`,`respondentHash`)
);
--> statement-breakpoint
ALTER TABLE `adm_correspondence` ADD CONSTRAINT `adm_correspondence_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `adm_correspondence` ADD CONSTRAINT `adm_correspondence_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `adm_correspondence` ADD CONSTRAINT `adm_correspondence_assignmentId_work_assignments_id_fk` FOREIGN KEY (`assignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `adm_correspondence` ADD CONSTRAINT `adm_correspondence_assignedToUserId_users_id_fk` FOREIGN KEY (`assignedToUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `adm_correspondence` ADD CONSTRAINT `adm_correspondence_deliveredByUserId_users_id_fk` FOREIGN KEY (`deliveredByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `adm_correspondence` ADD CONSTRAINT `adm_correspondence_attachmentAssetId_assets_id_fk` FOREIGN KEY (`attachmentAssetId`) REFERENCES `assets`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `inventory_transactions` ADD CONSTRAINT `inventory_transactions_itemId_inventory_items_id_fk` FOREIGN KEY (`itemId`) REFERENCES `inventory_items`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `inventory_transactions` ADD CONSTRAINT `inventory_transactions_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `inventory_transactions` ADD CONSTRAINT `inventory_transactions_requestedByUserId_users_id_fk` FOREIGN KEY (`requestedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `inventory_transactions` ADD CONSTRAINT `inventory_transactions_handledByUserId_users_id_fk` FOREIGN KEY (`handledByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `survey_polls` ADD CONSTRAINT `survey_polls_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `survey_polls` ADD CONSTRAINT `survey_polls_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `survey_polls` ADD CONSTRAINT `survey_polls_linkedWorkItemId_work_items_id_fk` FOREIGN KEY (`linkedWorkItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `survey_responses` ADD CONSTRAINT `survey_responses_pollId_survey_polls_id_fk` FOREIGN KEY (`pollId`) REFERENCES `survey_polls`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `survey_responses` ADD CONSTRAINT `survey_responses_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `adm_corr_org_status_idx` ON `adm_correspondence` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `adm_corr_assigned_idx` ON `adm_correspondence` (`assignedToUserId`);--> statement-breakpoint
CREATE INDEX `inv_item_org_mod_idx` ON `inventory_items` (`organizationId`,`moduleCode`);--> statement-breakpoint
CREATE INDEX `inv_tx_item_idx` ON `inventory_transactions` (`itemId`);--> statement-breakpoint
CREATE INDEX `survey_poll_org_status_idx` ON `survey_polls` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `survey_poll_work_idx` ON `survey_polls` (`linkedWorkItemId`);--> statement-breakpoint
CREATE INDEX `survey_resp_org_poll_idx` ON `survey_responses` (`organizationId`,`pollId`);
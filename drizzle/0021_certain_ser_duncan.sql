CREATE TABLE `share_grants` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int,
	`createdByUserId` int NOT NULL,
	`sourceType` enum('asset','work_version','portfolio_items') NOT NULL,
	`sourceId` int NOT NULL,
	`granteeType` enum('user','token') NOT NULL,
	`granteeUserId` int,
	`token` varchar(128),
	`passwordHash` varchar(256),
	`purpose` enum('personal_performance_reuse','portfolio_item_read','portfolio_template_clone') NOT NULL,
	`selectedItemIds` json,
	`sanitizedTitle` varchar(255),
	`sanitizedSummary` text,
	`piiStripped` boolean NOT NULL DEFAULT true,
	`approvedByUserId` int NOT NULL,
	`approvedAt` timestamp NOT NULL DEFAULT (now()),
	`expiresAt` timestamp,
	`revokedAt` timestamp,
	`revokedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `share_grants_id` PRIMARY KEY(`id`),
	CONSTRAINT `share_grants_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `work_assignments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`assigneeUserId` int NOT NULL,
	`issuerUserId` int NOT NULL,
	`academicYearId` int,
	`academicTermId` int,
	`rolePackId` varchar(64) NOT NULL,
	`title` varchar(255),
	`scopeJson` json,
	`decisionRef` varchar(128),
	`startsAt` timestamp NOT NULL,
	`endsAt` timestamp NOT NULL,
	`status` enum('draft','active','expired','revoked','reassigned') NOT NULL DEFAULT 'active',
	`reassignedToAssignmentId` int,
	`revokedAt` timestamp,
	`revokedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `work_assignments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `work_asset_links` MODIFY COLUMN `role` varchar(64) NOT NULL DEFAULT 'supporting_material';--> statement-breakpoint
ALTER TABLE `asset_standard_links` ADD `observedAt` timestamp;--> statement-breakpoint
ALTER TABLE `asset_standard_links` ADD `verificationStatus` enum('pending_review','verified','rejected_relevance') DEFAULT 'pending_review' NOT NULL;--> statement-breakpoint
ALTER TABLE `asset_standard_links` ADD `verifiedByUserId` int;--> statement-breakpoint
ALTER TABLE `asset_standard_links` ADD `verifiedAt` timestamp;--> statement-breakpoint
ALTER TABLE `asset_standard_links` ADD `verificationNote` text;--> statement-breakpoint
ALTER TABLE `work_asset_links` ADD `observedAt` timestamp;--> statement-breakpoint
ALTER TABLE `work_asset_links` ADD `verificationStatus` enum('pending_review','verified','rejected_relevance') DEFAULT 'pending_review' NOT NULL;--> statement-breakpoint
ALTER TABLE `work_asset_links` ADD `verifiedByUserId` int;--> statement-breakpoint
ALTER TABLE `work_asset_links` ADD `verifiedAt` timestamp;--> statement-breakpoint
ALTER TABLE `work_asset_links` ADD `verificationNote` text;--> statement-breakpoint
ALTER TABLE `work_items` ADD `assignmentId` int;--> statement-breakpoint
ALTER TABLE `share_grants` ADD CONSTRAINT `share_grants_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `share_grants` ADD CONSTRAINT `share_grants_createdByUserId_users_id_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `share_grants` ADD CONSTRAINT `share_grants_granteeUserId_users_id_fk` FOREIGN KEY (`granteeUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `share_grants` ADD CONSTRAINT `share_grants_approvedByUserId_users_id_fk` FOREIGN KEY (`approvedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `share_grants` ADD CONSTRAINT `share_grants_revokedByUserId_users_id_fk` FOREIGN KEY (`revokedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `work_assignments` ADD CONSTRAINT `work_assignments_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `work_assignments` ADD CONSTRAINT `work_assignments_assigneeUserId_users_id_fk` FOREIGN KEY (`assigneeUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `work_assignments` ADD CONSTRAINT `work_assignments_issuerUserId_users_id_fk` FOREIGN KEY (`issuerUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `work_assignments` ADD CONSTRAINT `work_assignments_academicYearId_academic_years_id_fk` FOREIGN KEY (`academicYearId`) REFERENCES `academic_years`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `work_assignments` ADD CONSTRAINT `work_assignments_academicTermId_academic_terms_id_fk` FOREIGN KEY (`academicTermId`) REFERENCES `academic_terms`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `work_assignments` ADD CONSTRAINT `work_assignments_revokedByUserId_users_id_fk` FOREIGN KEY (`revokedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `share_grant_source_grantee_idx` ON `share_grants` (`sourceType`,`sourceId`,`granteeUserId`,`revokedAt`);--> statement-breakpoint
CREATE INDEX `share_grant_org_grantee_purpose_idx` ON `share_grants` (`organizationId`,`granteeUserId`,`purpose`);--> statement-breakpoint
CREATE INDEX `work_assignment_org_assignee_status_idx` ON `work_assignments` (`organizationId`,`assigneeUserId`,`status`);--> statement-breakpoint
CREATE INDEX `work_assignment_org_status_ends_idx` ON `work_assignments` (`organizationId`,`status`,`endsAt`);--> statement-breakpoint
ALTER TABLE `asset_standard_links` ADD CONSTRAINT `asset_standard_links_verifiedByUserId_users_id_fk` FOREIGN KEY (`verifiedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `work_asset_links` ADD CONSTRAINT `work_asset_links_verifiedByUserId_users_id_fk` FOREIGN KEY (`verifiedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `work_items_assignment_idx` ON `work_items` (`assignmentId`);
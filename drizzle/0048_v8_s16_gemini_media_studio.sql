CREATE TABLE `media_credit_accounts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`organizationId` int NOT NULL DEFAULT 0,
	`balanceCredits` int NOT NULL DEFAULT 100,
	`reservedCredits` int NOT NULL DEFAULT 0,
	`lifetimeDebitedCredits` int NOT NULL DEFAULT 0,
	`lifetimeRefundedCredits` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `media_credit_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_credit_acc_user_org_uq` UNIQUE(`userId`,`organizationId`)
);
--> statement-breakpoint
CREATE TABLE `media_credit_ledger` (
	`id` int AUTO_INCREMENT NOT NULL,
	`accountId` int NOT NULL,
	`jobId` int,
	`entryType` enum('grant','reserve','commit','refund','topup') NOT NULL,
	`amountCredits` int NOT NULL,
	`balanceAfter` int NOT NULL,
	`reservedAfter` int NOT NULL,
	`reasonAr` varchar(255) NOT NULL,
	`idempotencyKey` varchar(128) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `media_credit_ledger_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_credit_ledger_idem_uq` UNIQUE(`idempotencyKey`)
);
--> statement-breakpoint
CREATE TABLE `media_generation_jobs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerUserId` int NOT NULL,
	`organizationId` int,
	`accountId` int NOT NULL,
	`mediaKind` enum('svg_infographic','video_clip_10s','arabic_tts','lesson_transcribe') NOT NULL,
	`providerModel` varchar(64) NOT NULL,
	`executionMode` enum('live_gemini','byog_gemini','deterministic_sandbox') NOT NULL DEFAULT 'deterministic_sandbox',
	`promptRedactedAr` text NOT NULL,
	`subjectAr` varchar(120) NOT NULL,
	`gradeBandAr` varchar(120) NOT NULL,
	`creditCost` int NOT NULL,
	`status` enum('reserved','generating','succeeded','failed_refunded') NOT NULL DEFAULT 'reserved',
	`piiRedactedCount` int NOT NULL DEFAULT 0,
	`pedagogicalGateScore` int NOT NULL DEFAULT 0,
	`outputPayloadJson` json,
	`failureCode` varchar(64),
	`failureMessageAr` varchar(255),
	`teacherApproved` boolean NOT NULL DEFAULT false,
	`rawAudioExpiresAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `media_generation_jobs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `shared_media_library` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sourceJobId` int,
	`contributorUserId` int,
	`seedKey` varchar(64),
	`mediaKind` enum('svg_infographic','video_clip_10s','arabic_tts','lesson_transcribe') NOT NULL,
	`titleAr` varchar(180) NOT NULL,
	`subjectAr` varchar(120) NOT NULL,
	`gradeBandAr` varchar(120) NOT NULL,
	`tagsJson` json NOT NULL,
	`sanitizedPayloadJson` json NOT NULL,
	`piiScrubbedVerified` boolean NOT NULL DEFAULT true,
	`moderationStatus` enum('approved','pending','rejected') NOT NULL DEFAULT 'approved',
	`reuseCount` int NOT NULL DEFAULT 0,
	`upvotesCount` int NOT NULL DEFAULT 0,
	`creditCost` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `shared_media_library_id` PRIMARY KEY(`id`),
	CONSTRAINT `shared_media_seed_key_uq` UNIQUE(`seedKey`),
	CONSTRAINT `shared_media_source_job_uq` UNIQUE(`sourceJobId`)
);
--> statement-breakpoint
ALTER TABLE `media_credit_accounts` ADD CONSTRAINT `media_credit_acc_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_credit_ledger` ADD CONSTRAINT `media_credit_ledger_acc_fk` FOREIGN KEY (`accountId`) REFERENCES `media_credit_accounts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_generation_jobs` ADD CONSTRAINT `media_jobs_owner_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_generation_jobs` ADD CONSTRAINT `media_jobs_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_generation_jobs` ADD CONSTRAINT `media_jobs_acc_fk` FOREIGN KEY (`accountId`) REFERENCES `media_credit_accounts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `shared_media_library` ADD CONSTRAINT `shared_media_source_job_fk` FOREIGN KEY (`sourceJobId`) REFERENCES `media_generation_jobs`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `shared_media_library` ADD CONSTRAINT `shared_media_contrib_fk` FOREIGN KEY (`contributorUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `media_credit_acc_org_idx` ON `media_credit_accounts` (`organizationId`);--> statement-breakpoint
CREATE INDEX `media_credit_ledger_acc_cr_idx` ON `media_credit_ledger` (`accountId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `media_credit_ledger_job_idx` ON `media_credit_ledger` (`jobId`);--> statement-breakpoint
CREATE INDEX `media_jobs_owner_org_cr_idx` ON `media_generation_jobs` (`ownerUserId`,`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `media_jobs_acc_stat_idx` ON `media_generation_jobs` (`accountId`,`status`);--> statement-breakpoint
CREATE INDEX `shared_media_kind_mod_reuse_idx` ON `shared_media_library` (`mediaKind`,`moderationStatus`,`reuseCount`);--> statement-breakpoint
CREATE INDEX `shared_media_subject_idx` ON `shared_media_library` (`subjectAr`);
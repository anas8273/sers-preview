CREATE TABLE `family_student_portal_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`createdByUserId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`portalKind` enum('family','student') NOT NULL,
	`token` varchar(64) NOT NULL,
	`labelAr` varchar(120),
	`isRevoked` boolean NOT NULL DEFAULT false,
	`revokedAt` timestamp,
	`expiresAt` timestamp NOT NULL,
	`accessCount` int NOT NULL DEFAULT 0,
	`lastAccessedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `family_student_portal_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `fam_stu_portal_token_uq` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `sers_play_decks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`createdByUserId` int NOT NULL,
	`titleAr` varchar(180) NOT NULL,
	`subjectAr` varchar(120) NOT NULL,
	`gradeAr` varchar(120) NOT NULL,
	`gameKind` enum('quiz_race','memory_match','word_scramble','true_false_sprint','flashcards_srs','nafis_challenge') NOT NULL,
	`descriptionAr` text,
	`payloadJson` json NOT NULL,
	`linkedWorkItemId` int,
	`linkedInboxId` int,
	`d007LinkedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sers_play_decks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sers_play_whiteboards` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`createdByUserId` int NOT NULL,
	`joinToken` varchar(64) NOT NULL,
	`titleAr` varchar(160) NOT NULL,
	`promptAr` text NOT NULL,
	`subjectAr` varchar(100),
	`gradeAr` varchar(100),
	`isLocked` boolean NOT NULL DEFAULT false,
	`maxCards` int NOT NULL DEFAULT 60,
	`cardsJson` json NOT NULL,
	`lockedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sers_play_whiteboards_id` PRIMARY KEY(`id`),
	CONSTRAINT `sers_play_wb_join_token_uq` UNIQUE(`joinToken`)
);
--> statement-breakpoint
CREATE TABLE `user_byog_keys` (
	`id` int AUTO_INCREMENT NOT NULL,
	`scopeType` enum('user','organization') NOT NULL DEFAULT 'user',
	`scopeKey` varchar(64) NOT NULL,
	`userId` int,
	`organizationId` int,
	`provider` varchar(32) NOT NULL DEFAULT 'gemini',
	`encryptedKeyBlob` text NOT NULL,
	`iv` varchar(64) NOT NULL,
	`authTag` varchar(64) NOT NULL,
	`keyVersion` int NOT NULL DEFAULT 1,
	`keyLast4Mask` varchar(32) NOT NULL,
	`label` varchar(120),
	`isActive` boolean NOT NULL DEFAULT true,
	`createdByUserId` int NOT NULL,
	`revokedAt` timestamp,
	`lastUsedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `user_byog_keys_id` PRIMARY KEY(`id`),
	CONSTRAINT `byog_scope_key_uq` UNIQUE(`scopeKey`)
);
--> statement-breakpoint
ALTER TABLE `family_student_portal_tokens` ADD CONSTRAINT `fam_stu_portal_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `family_student_portal_tokens` ADD CONSTRAINT `fam_stu_portal_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `family_student_portal_tokens` ADD CONSTRAINT `fam_stu_portal_stu_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_play_decks` ADD CONSTRAINT `sers_play_decks_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_play_decks` ADD CONSTRAINT `sers_play_decks_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_play_decks` ADD CONSTRAINT `sers_play_decks_work_fk` FOREIGN KEY (`linkedWorkItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_play_decks` ADD CONSTRAINT `sers_play_decks_inbox_fk` FOREIGN KEY (`linkedInboxId`) REFERENCES `evidence_capture_inbox`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_play_whiteboards` ADD CONSTRAINT `sers_play_wb_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_play_whiteboards` ADD CONSTRAINT `sers_play_wb_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_byog_keys` ADD CONSTRAINT `byog_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_byog_keys` ADD CONSTRAINT `byog_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_byog_keys` ADD CONSTRAINT `byog_created_by_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `fam_stu_portal_org_kind_idx` ON `family_student_portal_tokens` (`organizationId`,`portalKind`,`isRevoked`);--> statement-breakpoint
CREATE INDEX `fam_stu_portal_org_stu_idx` ON `family_student_portal_tokens` (`organizationId`,`studentAliasId`);--> statement-breakpoint
CREATE INDEX `sers_play_decks_org_kind_idx` ON `sers_play_decks` (`organizationId`,`gameKind`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `sers_play_decks_org_creator_idx` ON `sers_play_decks` (`organizationId`,`createdByUserId`);--> statement-breakpoint
CREATE INDEX `sers_play_wb_org_created_idx` ON `sers_play_whiteboards` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `byog_user_active_idx` ON `user_byog_keys` (`userId`,`isActive`);--> statement-breakpoint
CREATE INDEX `byog_org_active_idx` ON `user_byog_keys` (`organizationId`,`isActive`);
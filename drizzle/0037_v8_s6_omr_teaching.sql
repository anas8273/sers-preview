CREATE TABLE `class_tool_presets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`name` varchar(120) NOT NULL,
	`className` varchar(120),
	`toolKind` varchar(32) NOT NULL,
	`payloadJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `class_tool_presets_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `omr_assessments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`creatorUserId` int NOT NULL,
	`organizationId` int,
	`title` varchar(200) NOT NULL,
	`subject` varchar(120),
	`grade` varchar(120),
	`assessmentType` enum('diagnostic','formative_quiz','nafs_drill','remedial_check','exit_ticket') NOT NULL,
	`sheetLayout` enum('a4_60_rtl','a4_30_rtl','a5_25_rtl','a5_15_rtl') NOT NULL DEFAULT 'a4_30_rtl',
	`questionCount` int NOT NULL,
	`choiceCount` int NOT NULL DEFAULT 4,
	`formCode` varchar(8) NOT NULL DEFAULT 'A',
	`passThresholdPercent` int NOT NULL DEFAULT 60,
	`answerKeyJson` json NOT NULL,
	`keyVersion` int NOT NULL DEFAULT 1,
	`diagnosticPairId` int,
	`diagnosticPhase` enum('pre','post'),
	`deletedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `omr_assessments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `omr_essay_drafts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`assessmentId` int NOT NULL,
	`submissionId` int,
	`creatorUserId` int NOT NULL,
	`studentCode` varchar(64) NOT NULL,
	`questionNumber` int NOT NULL,
	`questionPromptAr` text NOT NULL,
	`studentResponseText` text NOT NULL,
	`rubricJson` json NOT NULL,
	`criterionScoresJson` json NOT NULL,
	`suggestedScoreMilli` int NOT NULL DEFAULT 0,
	`maxScoreMilli` int NOT NULL DEFAULT 0,
	`finalScoreMilli` int,
	`feedbackAr` text NOT NULL,
	`teacherNoteAr` text,
	`source` enum('ai_router_2026','deterministic_local') NOT NULL DEFAULT 'deterministic_local',
	`status` enum('draft_unconfirmed','teacher_confirmed') NOT NULL DEFAULT 'draft_unconfirmed',
	`teacherConfirmed` boolean NOT NULL DEFAULT false,
	`confirmedByUserId` int,
	`confirmedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `omr_essay_drafts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `omr_scan_submissions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`assessmentId` int NOT NULL,
	`creatorUserId` int NOT NULL,
	`organizationId` int,
	`studentCode` varchar(64) NOT NULL,
	`studentName` varchar(160),
	`formCode` varchar(8) NOT NULL DEFAULT 'A',
	`sheetNonce` varchar(64),
	`idempotencyKey` varchar(128) NOT NULL,
	`rawAnswersJson` json NOT NULL,
	`teacherOverridesJson` json NOT NULL,
	`flaggedQuestionsJson` json NOT NULL,
	`meanConfidenceMilli` int NOT NULL DEFAULT 1000,
	`earnedPointsMilli` int NOT NULL DEFAULT 0,
	`maxPointsMilli` int NOT NULL DEFAULT 0,
	`percentageBasisPoints` int NOT NULL DEFAULT 0,
	`gradedKeyVersion` int NOT NULL DEFAULT 1,
	`status` enum('needs_review','verified','synced_to_diag') NOT NULL DEFAULT 'verified',
	`scannedAt` timestamp NOT NULL DEFAULT (now()),
	`verifiedByUserId` int,
	`verifiedAt` timestamp,
	`regradedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `omr_scan_submissions_id` PRIMARY KEY(`id`),
	CONSTRAINT `omr_sub_assess_student_uq` UNIQUE(`assessmentId`,`studentCode`),
	CONSTRAINT `omr_sub_assess_idemp_uq` UNIQUE(`assessmentId`,`idempotencyKey`)
);
--> statement-breakpoint
CREATE TABLE `qudrat_study_plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`title` varchar(160) NOT NULL,
	`track` varchar(32) NOT NULL,
	`studentLabel` varchar(120),
	`schoolName` varchar(160),
	`baselineScore` int NOT NULL,
	`targetScore` int NOT NULL,
	`weeklyHours` int NOT NULL,
	`durationWeeks` int NOT NULL,
	`planJson` json NOT NULL,
	`completedMilestonesJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `qudrat_study_plans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `class_tool_presets` ADD CONSTRAINT `class_presets_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_assessments` ADD CONSTRAINT `omr_assess_creator_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_assessments` ADD CONSTRAINT `omr_assess_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_assessments` ADD CONSTRAINT `omr_assess_diag_pair_fk` FOREIGN KEY (`diagnosticPairId`) REFERENCES `diagnostic_pairs`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_essay_drafts` ADD CONSTRAINT `omr_essay_assess_fk` FOREIGN KEY (`assessmentId`) REFERENCES `omr_assessments`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_essay_drafts` ADD CONSTRAINT `omr_essay_sub_fk` FOREIGN KEY (`submissionId`) REFERENCES `omr_scan_submissions`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_essay_drafts` ADD CONSTRAINT `omr_essay_creator_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_essay_drafts` ADD CONSTRAINT `omr_essay_confirmed_by_fk` FOREIGN KEY (`confirmedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_scan_submissions` ADD CONSTRAINT `omr_sub_assess_fk` FOREIGN KEY (`assessmentId`) REFERENCES `omr_assessments`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_scan_submissions` ADD CONSTRAINT `omr_sub_creator_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_scan_submissions` ADD CONSTRAINT `omr_sub_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `omr_scan_submissions` ADD CONSTRAINT `omr_sub_verified_by_fk` FOREIGN KEY (`verifiedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `qudrat_study_plans` ADD CONSTRAINT `qudrat_plans_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `class_presets_user_kind_idx` ON `class_tool_presets` (`userId`,`toolKind`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `omr_assess_creator_updated_idx` ON `omr_assessments` (`creatorUserId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `omr_assess_org_updated_idx` ON `omr_assessments` (`organizationId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `omr_assess_diag_pair_idx` ON `omr_assessments` (`diagnosticPairId`);--> statement-breakpoint
CREATE INDEX `omr_essay_assess_q_idx` ON `omr_essay_drafts` (`assessmentId`,`questionNumber`);--> statement-breakpoint
CREATE INDEX `omr_essay_creator_status_idx` ON `omr_essay_drafts` (`creatorUserId`,`status`);--> statement-breakpoint
CREATE INDEX `omr_sub_assess_status_idx` ON `omr_scan_submissions` (`assessmentId`,`status`);--> statement-breakpoint
CREATE INDEX `omr_sub_creator_updated_idx` ON `omr_scan_submissions` (`creatorUserId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `qudrat_plans_user_updated_idx` ON `qudrat_study_plans` (`userId`,`updatedAt`);
CREATE TABLE `timing_care_cards` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`teacherKey` varchar(160) NOT NULL,
	`teacherNameAr` varchar(160) NOT NULL,
	`ruleCode` varchar(64) NOT NULL,
	`ruleLabelAr` varchar(200) NOT NULL,
	`priorityLevel` enum('hard','soft') NOT NULL DEFAULT 'soft',
	`operationalNoteAr` varchar(280),
	`isActive` boolean NOT NULL DEFAULT true,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_care_cards_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_solver_runs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`runKind` enum('generate','midterm_repair') NOT NULL DEFAULT 'generate',
	`activityMode` enum('with_activity','without_activity') NOT NULL DEFAULT 'with_activity',
	`tracksJson` json NOT NULL,
	`fairnessScore100` int NOT NULL DEFAULT 0,
	`hardConflictsCount` int NOT NULL DEFAULT 0,
	`preserveRatioPct` double,
	`floorSwitchesCount` int NOT NULL DEFAULT 0,
	`elapsedMs` int NOT NULL DEFAULT 0,
	`inputSummaryJson` json,
	`resultSlotsJson` json NOT NULL,
	`diffSummaryJson` json,
	`publishedTimetableId` int,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `timing_solver_runs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `timing_care_cards` ADD CONSTRAINT `timing_care_card_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_care_cards` ADD CONSTRAINT `timing_care_card_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_solver_runs` ADD CONSTRAINT `timing_solver_run_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_solver_runs` ADD CONSTRAINT `timing_solver_run_pub_tt_fk` FOREIGN KEY (`publishedTimetableId`) REFERENCES `timing_timetables`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_solver_runs` ADD CONSTRAINT `timing_solver_run_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `timing_care_card_org_active_idx` ON `timing_care_cards` (`organizationId`,`isActive`);--> statement-breakpoint
CREATE INDEX `timing_care_card_org_teacher_idx` ON `timing_care_cards` (`organizationId`,`teacherKey`);--> statement-breakpoint
CREATE INDEX `timing_care_card_org_teacher_rule_idx` ON `timing_care_cards` (`organizationId`,`teacherKey`,`ruleCode`);--> statement-breakpoint
CREATE INDEX `timing_solver_run_org_created_idx` ON `timing_solver_runs` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `timing_solver_run_org_kind_idx` ON `timing_solver_runs` (`organizationId`,`runKind`);--> statement-breakpoint
CREATE INDEX `timing_solver_run_pub_tt_idx` ON `timing_solver_runs` (`publishedTimetableId`);
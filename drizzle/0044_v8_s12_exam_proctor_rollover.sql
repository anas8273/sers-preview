CREATE TABLE `academic_year_rollovers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`sourceAcademicYear` varchar(32) NOT NULL,
	`targetAcademicYear` varchar(32) NOT NULL,
	`status` enum('completed','dry_run') NOT NULL DEFAULT 'completed',
	`executedByUserId` int NOT NULL,
	`confirmationPhraseHash` varchar(64) NOT NULL,
	`resetOperationalDrafts` boolean NOT NULL DEFAULT false,
	`preservedArchiveCountsJson` json NOT NULL,
	`carriedOverSnapshotJson` json NOT NULL,
	`integrityHashSha256` varchar(64) NOT NULL,
	`receiptCode` varchar(32) NOT NULL,
	`notesAr` varchar(500),
	`executedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `academic_year_rollovers_id` PRIMARY KEY(`id`),
	CONSTRAINT `year_rollover_org_src_tgt_uq` UNIQUE(`organizationId`,`sourceAcademicYear`,`targetAcademicYear`),
	CONSTRAINT `year_rollover_receipt_uq` UNIQUE(`receiptCode`)
);
--> statement-breakpoint
CREATE TABLE `classroom_seating_plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int,
	`ownerUserId` int NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`classNameAr` varchar(120) NOT NULL,
	`academicYear` varchar(32) NOT NULL DEFAULT '1448هـ',
	`layoutMode` enum('rows','clusters','u_shape') NOT NULL DEFAULT 'rows',
	`rowsCount` int NOT NULL DEFAULT 4,
	`colsCount` int NOT NULL DEFAULT 6,
	`studentsJson` json NOT NULL,
	`separationPairsJson` json NOT NULL,
	`seatsJson` json NOT NULL,
	`metricsJson` json,
	`notesAr` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `classroom_seating_plans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `exam_committees` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`sessionId` int NOT NULL,
	`committeeNumber` int NOT NULL,
	`nameAr` varchar(160) NOT NULL,
	`roomLabelAr` varchar(120) NOT NULL,
	`floorNumber` int NOT NULL DEFAULT 0,
	`maxSeats` int NOT NULL DEFAULT 24,
	`columnsCount` int NOT NULL DEFAULT 3,
	`proctorsRequired` int NOT NULL DEFAULT 1,
	`isSpecialCommittee` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `exam_committees_id` PRIMARY KEY(`id`),
	CONSTRAINT `exam_committee_session_num_uq` UNIQUE(`sessionId`,`committeeNumber`)
);
--> statement-breakpoint
CREATE TABLE `exam_kinship_declarations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`sessionId` int,
	`proctorKey` varchar(128) NOT NULL,
	`proctorNameAr` varchar(160) NOT NULL,
	`studentCode` varchar(64) NOT NULL,
	`studentNameAr` varchar(160) NOT NULL,
	`relationCode` enum('parent','sibling','child','uncle_aunt','cousin','spouse','in_law','guardian') NOT NULL DEFAULT 'sibling',
	`notesAr` varchar(280),
	`isActive` boolean NOT NULL DEFAULT true,
	`declaredByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `exam_kinship_declarations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `exam_proctor_assignments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`sessionId` int NOT NULL,
	`committeeId` int NOT NULL,
	`examDateIso` varchar(10) NOT NULL,
	`periodIndex` int NOT NULL,
	`subjectNameAr` varchar(160) NOT NULL,
	`proctorKey` varchar(128) NOT NULL,
	`proctorNameAr` varchar(160) NOT NULL,
	`proctorSubjectsJson` json NOT NULL,
	`role` enum('proctor','reserve','control','grader') NOT NULL DEFAULT 'proctor',
	`assignedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `exam_proctor_assignments_id` PRIMARY KEY(`id`),
	CONSTRAINT `exam_proctor_session_slot_uq` UNIQUE(`sessionId`,`examDateIso`,`periodIndex`,`proctorKey`)
);
--> statement-breakpoint
CREATE TABLE `exam_seat_assignments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`sessionId` int NOT NULL,
	`committeeId` int NOT NULL,
	`studentCode` varchar(64) NOT NULL,
	`studentNameAr` varchar(160) NOT NULL,
	`gradeCode` varchar(64) NOT NULL,
	`gradeLabelAr` varchar(120) NOT NULL,
	`sectionLabelAr` varchar(64),
	`seatNumber` varchar(32) NOT NULL,
	`rowIndex` int NOT NULL,
	`columnIndex` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `exam_seat_assignments_id` PRIMARY KEY(`id`),
	CONSTRAINT `exam_seat_session_seat_uq` UNIQUE(`sessionId`,`seatNumber`),
	CONSTRAINT `exam_seat_session_student_uq` UNIQUE(`sessionId`,`studentCode`)
);
--> statement-breakpoint
CREATE TABLE `exam_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`academicYear` varchar(32) NOT NULL DEFAULT '1448هـ',
	`termLabelAr` varchar(64) NOT NULL DEFAULT 'الفصل الدراسي الثاني',
	`startDateIso` varchar(10) NOT NULL,
	`endDateIso` varchar(10) NOT NULL,
	`status` enum('draft','active','completed','archived') NOT NULL DEFAULT 'active',
	`publicLookupToken` varchar(64) NOT NULL,
	`publicLookupEnabled` boolean NOT NULL DEFAULT true,
	`notesAr` varchar(500),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `exam_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `exam_session_public_token_uq` UNIQUE(`publicLookupToken`)
);
--> statement-breakpoint
ALTER TABLE `academic_year_rollovers` ADD CONSTRAINT `year_rollover_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `academic_year_rollovers` ADD CONSTRAINT `year_rollover_actor_fk` FOREIGN KEY (`executedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_seating_plans` ADD CONSTRAINT `seating_plan_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_seating_plans` ADD CONSTRAINT `seating_plan_owner_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_committees` ADD CONSTRAINT `exam_committee_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_committees` ADD CONSTRAINT `exam_committee_session_fk` FOREIGN KEY (`sessionId`) REFERENCES `exam_sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_kinship_declarations` ADD CONSTRAINT `exam_kinship_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_kinship_declarations` ADD CONSTRAINT `exam_kinship_session_fk` FOREIGN KEY (`sessionId`) REFERENCES `exam_sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_kinship_declarations` ADD CONSTRAINT `exam_kinship_declarer_fk` FOREIGN KEY (`declaredByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_proctor_assignments` ADD CONSTRAINT `exam_proctor_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_proctor_assignments` ADD CONSTRAINT `exam_proctor_session_fk` FOREIGN KEY (`sessionId`) REFERENCES `exam_sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_proctor_assignments` ADD CONSTRAINT `exam_proctor_committee_fk` FOREIGN KEY (`committeeId`) REFERENCES `exam_committees`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_proctor_assignments` ADD CONSTRAINT `exam_proctor_assigner_fk` FOREIGN KEY (`assignedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_seat_assignments` ADD CONSTRAINT `exam_seat_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_seat_assignments` ADD CONSTRAINT `exam_seat_session_fk` FOREIGN KEY (`sessionId`) REFERENCES `exam_sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_seat_assignments` ADD CONSTRAINT `exam_seat_committee_fk` FOREIGN KEY (`committeeId`) REFERENCES `exam_committees`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_sessions` ADD CONSTRAINT `exam_session_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `exam_sessions` ADD CONSTRAINT `exam_session_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `year_rollover_org_exec_idx` ON `academic_year_rollovers` (`organizationId`,`executedAt`);--> statement-breakpoint
CREATE INDEX `seating_plan_owner_updated_idx` ON `classroom_seating_plans` (`ownerUserId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `seating_plan_org_updated_idx` ON `classroom_seating_plans` (`organizationId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `exam_committee_org_session_idx` ON `exam_committees` (`organizationId`,`sessionId`);--> statement-breakpoint
CREATE INDEX `exam_kinship_org_active_idx` ON `exam_kinship_declarations` (`organizationId`,`isActive`);--> statement-breakpoint
CREATE INDEX `exam_kinship_org_proctor_student_idx` ON `exam_kinship_declarations` (`organizationId`,`proctorKey`,`studentCode`);--> statement-breakpoint
CREATE INDEX `exam_kinship_session_idx` ON `exam_kinship_declarations` (`sessionId`);--> statement-breakpoint
CREATE INDEX `exam_proctor_org_session_idx` ON `exam_proctor_assignments` (`organizationId`,`sessionId`);--> statement-breakpoint
CREATE INDEX `exam_proctor_committee_slot_idx` ON `exam_proctor_assignments` (`committeeId`,`examDateIso`,`periodIndex`);--> statement-breakpoint
CREATE INDEX `exam_seat_org_session_idx` ON `exam_seat_assignments` (`organizationId`,`sessionId`);--> statement-breakpoint
CREATE INDEX `exam_seat_committee_grid_idx` ON `exam_seat_assignments` (`committeeId`,`rowIndex`,`columnIndex`);--> statement-breakpoint
CREATE INDEX `exam_session_org_created_idx` ON `exam_sessions` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `exam_session_org_status_idx` ON `exam_sessions` (`organizationId`,`status`);
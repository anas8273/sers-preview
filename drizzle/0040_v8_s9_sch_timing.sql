CREATE TABLE `timing_bell_profiles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`nameAr` varchar(160) NOT NULL,
	`mode` enum('winter','summer','ramadan','exam') NOT NULL DEFAULT 'winter',
	`stageKey` enum('primary','intermediate','secondary') NOT NULL DEFAULT 'primary',
	`complexStagesJson` json,
	`cityId` varchar(32) NOT NULL DEFAULT 'riyadh',
	`adhanEnabled` boolean NOT NULL DEFAULT true,
	`periodsJson` json NOT NULL,
	`isActive` boolean NOT NULL DEFAULT false,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_bell_profiles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_duty_rosters` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`dayOfWeek` int NOT NULL,
	`dutyKind` enum('morning_arrival','recess_supervision','prayer_supervision','dismissal_supervision','gate_safety') NOT NULL,
	`staffKey` varchar(160) NOT NULL,
	`staffName` varchar(160) NOT NULL,
	`zoneLabelAr` varchar(160) NOT NULL,
	`adjacentPeriodIndex` int,
	`stageKey` enum('primary','intermediate','secondary') NOT NULL DEFAULT 'primary',
	`notesAr` varchar(280),
	`isActive` boolean NOT NULL DEFAULT true,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_duty_rosters_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_kiosk_displays` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`displayNameAr` varchar(160) NOT NULL,
	`kioskToken` varchar(96) NOT NULL,
	`bellProfileId` int,
	`complexStagesJson` json,
	`tickerMessagesJson` json,
	`isActive` boolean NOT NULL DEFAULT true,
	`lastSyncedAt` timestamp,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_kiosk_displays_id` PRIMARY KEY(`id`),
	CONSTRAINT `timing_kiosk_token_uq` UNIQUE(`kioskToken`)
);
--> statement-breakpoint
CREATE TABLE `timing_safe_drills` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`drillType` enum('fire_evacuation','earthquake_drill','weather_shelter','medical_emergency','security_lockdown') NOT NULL DEFAULT 'fire_evacuation',
	`status` enum('active','completed','cancelled') NOT NULL DEFAULT 'active',
	`assemblyPointAr` varchar(200) NOT NULL,
	`instructionsAr` text,
	`startedAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	`durationSeconds` int,
	`evacuatedCount` int,
	`notesAr` text,
	`safeLogRecordId` int,
	`triggeredByUserId` int NOT NULL,
	`completedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_safe_drills_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_staff_absences` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`dateIso` varchar(10) NOT NULL,
	`teacherKey` varchar(160) NOT NULL,
	`teacherName` varchar(160) NOT NULL,
	`eventType` enum('full_day_absence','morning_tardy','early_exit_permission','official_assignment','sick_leave') NOT NULL DEFAULT 'full_day_absence',
	`source` enum('manual','huduri_csv','noor_csv','faris_csv') NOT NULL DEFAULT 'manual',
	`waitingReasonCode` enum('sick_leave','emergency_leave','early_exit','official_assignment','training','unexcused','other') NOT NULL DEFAULT 'other',
	`reasonAr` varchar(240),
	`effectiveFromTime` varchar(8),
	`affectedPeriodsJson` json,
	`farisReminderSent` boolean NOT NULL DEFAULT false,
	`cascadeProcessedAt` timestamp,
	`recordedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_staff_absences_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_staff_iqamas` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`staffNameAr` varchar(160) NOT NULL,
	`roleTitleAr` varchar(120) NOT NULL,
	`nationalityAr` varchar(80) NOT NULL,
	`iqamaLast4` varchar(4) NOT NULL,
	`expiryDateIso` varchar(10) NOT NULL,
	`alertLevel` enum('safe','warn_90d','warn_60d','urgent_30d','expired') NOT NULL DEFAULT 'safe',
	`status` enum('active','renewal_in_progress','renewed','archived') NOT NULL DEFAULT 'active',
	`notesAr` varchar(280),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_staff_iqamas_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_staff_poll_votes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`pollId` int NOT NULL,
	`organizationId` int NOT NULL,
	`optionId` varchar(64) NOT NULL,
	`voterFingerprintHash` varchar(128) NOT NULL,
	`noteAr` varchar(280),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `timing_staff_poll_votes_id` PRIMARY KEY(`id`),
	CONSTRAINT `timing_poll_vote_poll_fp_uq` UNIQUE(`pollId`,`voterFingerprintHash`)
);
--> statement-breakpoint
CREATE TABLE `timing_staff_polls` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`pollToken` varchar(96) NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`descriptionAr` text,
	`category` enum('term_plan','timing_preference','activity_schedule','committee_selection','general') NOT NULL DEFAULT 'term_plan',
	`optionsJson` json NOT NULL,
	`status` enum('open','closed') NOT NULL DEFAULT 'open',
	`closesAtIso` varchar(32),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_staff_polls_id` PRIMARY KEY(`id`),
	CONSTRAINT `timing_poll_token_uq` UNIQUE(`pollToken`)
);
--> statement-breakpoint
CREATE TABLE `timing_timetable_slots` (
	`id` int AUTO_INCREMENT NOT NULL,
	`timetableId` int NOT NULL,
	`organizationId` int NOT NULL,
	`dayOfWeek` int NOT NULL,
	`periodIndex` int NOT NULL,
	`teacherKey` varchar(160) NOT NULL,
	`teacherName` varchar(160) NOT NULL,
	`classLabel` varchar(80) NOT NULL,
	`subjectName` varchar(120) NOT NULL,
	`roomLabel` varchar(80),
	`stageKey` enum('primary','intermediate','secondary') NOT NULL DEFAULT 'primary',
	`durationPeriods` int NOT NULL DEFAULT 1,
	`isLocked` boolean NOT NULL DEFAULT false,
	`isWaitingReserve` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `timing_timetable_slots_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_timetables` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`sourceKind` enum('asc_oman_xml','alurf_mdb','excel_matrix','excel_flat') NOT NULL DEFAULT 'excel_matrix',
	`stageKey` enum('primary','intermediate','secondary') NOT NULL DEFAULT 'primary',
	`complexStagesJson` json,
	`daysPerWeek` int NOT NULL DEFAULT 5,
	`periodsPerDay` int NOT NULL DEFAULT 7,
	`teacherCount` int NOT NULL DEFAULT 0,
	`classCount` int NOT NULL DEFAULT 0,
	`slotCount` int NOT NULL DEFAULT 0,
	`fairnessScore` int NOT NULL DEFAULT 0,
	`fairnessGradeTier` varchar(32) NOT NULL DEFAULT 'good',
	`fairnessReportJson` json,
	`warningsJson` json,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_timetables_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `timing_waiting_assignments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`absenceId` int,
	`dateIso` varchar(10) NOT NULL,
	`periodIndex` int NOT NULL,
	`classLabel` varchar(80) NOT NULL,
	`subjectName` varchar(120) NOT NULL,
	`absentTeacherKey` varchar(160),
	`absentTeacherName` varchar(160) NOT NULL,
	`assignedTeacherKey` varchar(160) NOT NULL,
	`assignedTeacherName` varchar(160) NOT NULL,
	`previousAssignedTeacherKey` varchar(160),
	`previousAssignedTeacherName` varchar(160),
	`escalationTier` enum('tier1_free_teacher','tier2_activity_admin_backup','tier3_class_merge_vp') NOT NULL DEFAULT 'tier1_free_teacher',
	`escalationNoteAr` varchar(280),
	`mergedWithClassLabel` varchar(80),
	`waitingReasonCode` enum('sick_leave','emergency_leave','early_exit','official_assignment','training','unexcused','other') NOT NULL DEFAULT 'other',
	`waitingReasonAr` varchar(240),
	`fairnessCostMilli` int NOT NULL DEFAULT 0,
	`costBreakdownJson` json,
	`status` enum('assigned','accepted','declined','reassigned_after_exit','completed','cancelled') NOT NULL DEFAULT 'assigned',
	`whatsappSlipText` text,
	`farisReminderIncluded` boolean NOT NULL DEFAULT true,
	`reassignmentHistoryJson` json,
	`assignedByUserId` int NOT NULL,
	`reassignedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `timing_waiting_assignments_id` PRIMARY KEY(`id`),
	CONSTRAINT `timing_wait_org_date_period_class_uq` UNIQUE(`organizationId`,`dateIso`,`periodIndex`,`classLabel`)
);
--> statement-breakpoint
ALTER TABLE `timing_bell_profiles` ADD CONSTRAINT `timing_bell_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_bell_profiles` ADD CONSTRAINT `timing_bell_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_duty_rosters` ADD CONSTRAINT `timing_duty_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_duty_rosters` ADD CONSTRAINT `timing_duty_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_kiosk_displays` ADD CONSTRAINT `timing_kiosk_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_kiosk_displays` ADD CONSTRAINT `timing_kiosk_bell_fk` FOREIGN KEY (`bellProfileId`) REFERENCES `timing_bell_profiles`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_kiosk_displays` ADD CONSTRAINT `timing_kiosk_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_safe_drills` ADD CONSTRAINT `timing_drill_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_safe_drills` ADD CONSTRAINT `timing_drill_safelog_fk` FOREIGN KEY (`safeLogRecordId`) REFERENCES `school_module_records`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_safe_drills` ADD CONSTRAINT `timing_drill_trigger_fk` FOREIGN KEY (`triggeredByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_absences` ADD CONSTRAINT `timing_abs_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_absences` ADD CONSTRAINT `timing_abs_recorder_fk` FOREIGN KEY (`recordedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_iqamas` ADD CONSTRAINT `timing_iqama_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_iqamas` ADD CONSTRAINT `timing_iqama_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_poll_votes` ADD CONSTRAINT `timing_poll_vote_poll_fk` FOREIGN KEY (`pollId`) REFERENCES `timing_staff_polls`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_poll_votes` ADD CONSTRAINT `timing_poll_vote_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_polls` ADD CONSTRAINT `timing_poll_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_staff_polls` ADD CONSTRAINT `timing_poll_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_timetable_slots` ADD CONSTRAINT `timing_slot_tt_fk` FOREIGN KEY (`timetableId`) REFERENCES `timing_timetables`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_timetable_slots` ADD CONSTRAINT `timing_slot_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_timetables` ADD CONSTRAINT `timing_tt_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_timetables` ADD CONSTRAINT `timing_tt_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_waiting_assignments` ADD CONSTRAINT `timing_wait_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_waiting_assignments` ADD CONSTRAINT `timing_wait_absence_fk` FOREIGN KEY (`absenceId`) REFERENCES `timing_staff_absences`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `timing_waiting_assignments` ADD CONSTRAINT `timing_wait_assigner_fk` FOREIGN KEY (`assignedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `timing_bell_org_active_idx` ON `timing_bell_profiles` (`organizationId`,`isActive`);--> statement-breakpoint
CREATE INDEX `timing_bell_org_stage_idx` ON `timing_bell_profiles` (`organizationId`,`stageKey`);--> statement-breakpoint
CREATE INDEX `timing_duty_org_day_active_idx` ON `timing_duty_rosters` (`organizationId`,`dayOfWeek`,`isActive`);--> statement-breakpoint
CREATE INDEX `timing_duty_org_staff_idx` ON `timing_duty_rosters` (`organizationId`,`staffKey`);--> statement-breakpoint
CREATE INDEX `timing_kiosk_org_active_idx` ON `timing_kiosk_displays` (`organizationId`,`isActive`);--> statement-breakpoint
CREATE INDEX `timing_drill_org_status_started_idx` ON `timing_safe_drills` (`organizationId`,`status`,`startedAt`);--> statement-breakpoint
CREATE INDEX `timing_abs_org_date_idx` ON `timing_staff_absences` (`organizationId`,`dateIso`);--> statement-breakpoint
CREATE INDEX `timing_abs_org_date_teacher_idx` ON `timing_staff_absences` (`organizationId`,`dateIso`,`teacherKey`);--> statement-breakpoint
CREATE INDEX `timing_iqama_org_expiry_idx` ON `timing_staff_iqamas` (`organizationId`,`expiryDateIso`);--> statement-breakpoint
CREATE INDEX `timing_iqama_org_alert_idx` ON `timing_staff_iqamas` (`organizationId`,`alertLevel`);--> statement-breakpoint
CREATE INDEX `timing_poll_vote_poll_option_idx` ON `timing_staff_poll_votes` (`pollId`,`optionId`);--> statement-breakpoint
CREATE INDEX `timing_poll_org_status_idx` ON `timing_staff_polls` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `timing_slot_tt_day_period_idx` ON `timing_timetable_slots` (`timetableId`,`dayOfWeek`,`periodIndex`);--> statement-breakpoint
CREATE INDEX `timing_slot_org_teacher_idx` ON `timing_timetable_slots` (`organizationId`,`teacherKey`,`dayOfWeek`,`periodIndex`);--> statement-breakpoint
CREATE INDEX `timing_slot_org_class_idx` ON `timing_timetable_slots` (`organizationId`,`classLabel`,`dayOfWeek`,`periodIndex`);--> statement-breakpoint
CREATE INDEX `timing_tt_org_active_idx` ON `timing_timetables` (`organizationId`,`isActive`);--> statement-breakpoint
CREATE INDEX `timing_tt_org_stage_idx` ON `timing_timetables` (`organizationId`,`stageKey`);--> statement-breakpoint
CREATE INDEX `timing_wait_org_date_teacher_idx` ON `timing_waiting_assignments` (`organizationId`,`dateIso`,`assignedTeacherKey`);--> statement-breakpoint
CREATE INDEX `timing_wait_org_date_status_idx` ON `timing_waiting_assignments` (`organizationId`,`dateIso`,`status`);
CREATE TABLE `act_club_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`gradeCode` varchar(64) NOT NULL,
	`gradeLabelAr` varchar(120) NOT NULL,
	`academicTerm` varchar(64) NOT NULL,
	`clubNameAr` varchar(180) NOT NULL,
	`clubDomain` enum('cultural','scientific','sports','artistic','social_volunteer','scouting','media_radio') NOT NULL DEFAULT 'cultural',
	`activityTitleAr` varchar(200) NOT NULL,
	`sessionDateIso` varchar(10) NOT NULL,
	`scheduledSlot` enum('class_period','morning_assembly','recess','after_school') NOT NULL DEFAULT 'class_period',
	`periodsConsumed` int NOT NULL,
	`termQuotaPeriods` int NOT NULL DEFAULT 420,
	`participantsCount` int NOT NULL,
	`notesAr` varchar(500),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `act_club_sessions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `act_radio_episodes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`episodeDateIso` varchar(10) NOT NULL,
	`themeTopicAr` varchar(160) NOT NULL,
	`linkedModuleCode` varchar(32),
	`gradeScopeAr` varchar(120),
	`supervisorNameAr` varchar(160),
	`segmentsJson` json NOT NULL,
	`readinessScore` int NOT NULL DEFAULT 0,
	`status` enum('draft','ready','aired','archived') NOT NULL DEFAULT 'draft',
	`revision` int NOT NULL DEFAULT 1,
	`createdByUserId` int NOT NULL,
	`updatedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `act_radio_episodes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `act_volunteer_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` varchar(64) NOT NULL,
	`studentGradeLabelAr` varchar(120),
	`academicYear` varchar(32) NOT NULL DEFAULT '1448هـ',
	`opportunityTitleAr` varchar(200) NOT NULL,
	`category` enum('school_service','environmental','health_awareness','peer_tutoring','community_partner') NOT NULL DEFAULT 'school_service',
	`activityDateIso` varchar(10) NOT NULL,
	`dayType` enum('school_day','holiday') NOT NULL DEFAULT 'school_day',
	`startMinutes` int NOT NULL,
	`endMinutes` int NOT NULL,
	`hoursDecimal` decimal(4,2) NOT NULL,
	`verificationStatus` enum('registered','verified','rejected') NOT NULL DEFAULT 'verified',
	`externalPlatformRef` varchar(120),
	`notesAr` varchar(500),
	`verifiedByUserId` int,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `act_volunteer_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `beh_case_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` varchar(64) NOT NULL,
	`gradeCode` varchar(64) NOT NULL,
	`gradeLabelAr` varchar(120) NOT NULL,
	`academicYear` varchar(32) NOT NULL DEFAULT '1448هـ',
	`academicTerm` varchar(64) NOT NULL DEFAULT 'الفصل الدراسي الثاني',
	`track` enum('behavior','attendance') NOT NULL DEFAULT 'behavior',
	`caseKind` enum('behavior_violation','absence_unclassified','absence_classified','positive_note') NOT NULL DEFAULT 'behavior_violation',
	`violationDegree` int,
	`phenomenonCategory` enum('tardiness','unexcused_absence','classroom_disruption','bullying_peer_conflict','digital_misuse','property_damage','dress_conduct','positive_reinforcement') NOT NULL DEFAULT 'classroom_disruption',
	`incidentDateIso` varchar(10) NOT NULL,
	`weekdayIndex` int NOT NULL DEFAULT 0,
	`periodSlot` int NOT NULL DEFAULT 1,
	`absenceClassification` enum('unclassified','excused','unexcused'),
	`disciplineActionBlocked` boolean NOT NULL DEFAULT false,
	`deductedPoints` int NOT NULL DEFAULT 0,
	`compensatedPoints` int NOT NULL DEFAULT 0,
	`excellenceBonusPoints` int NOT NULL DEFAULT 0,
	`status` enum('awaiting_absence_classification','open','compensated','resolved','escalated') NOT NULL DEFAULT 'open',
	`summaryAr` text NOT NULL,
	`compensationHistoryJson` json NOT NULL,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `beh_case_records_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `kg_child_observations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`childAliasId` varchar(64) NOT NULL,
	`kgLevel` enum('kg1','kg2','kg3_prep') NOT NULL DEFAULT 'kg2',
	`academicYear` varchar(32) NOT NULL DEFAULT '1448هـ',
	`academicTerm` varchar(64) NOT NULL DEFAULT 'الفصل الدراسي الثاني',
	`unitTitleAr` varchar(180) NOT NULL,
	`observationDateIso` varchar(10) NOT NULL,
	`indicatorsJson` json NOT NULL,
	`observedCount` int NOT NULL DEFAULT 0,
	`notShownCount` int NOT NULL DEFAULT 0,
	`noOpportunityCount` int NOT NULL DEFAULT 0,
	`progressPercent` decimal(5,1),
	`guardianPhotoConsentVerified` boolean NOT NULL DEFAULT false,
	`earlyReferralRecommended` boolean NOT NULL DEFAULT false,
	`familySummaryNoteAr` text,
	`revision` int NOT NULL DEFAULT 1,
	`createdByUserId` int NOT NULL,
	`updatedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `kg_child_observations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `partnership_culture_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`formCode` varchar(16) NOT NULL,
	`programTrack` enum('hayyak','nahtam_bik','family_partnership','community_partnership') NOT NULL DEFAULT 'hayyak',
	`titleAr` varchar(200) NOT NULL,
	`academicYear` varchar(32) NOT NULL DEFAULT '1448هـ',
	`eventDateIso` varchar(10) NOT NULL,
	`partnerNameAr` varchar(180),
	`ambassadorNameAr` varchar(160),
	`beneficiariesCount` int NOT NULL DEFAULT 0,
	`summaryAr` text NOT NULL,
	`formFieldsJson` json NOT NULL,
	`status` enum('draft','published','completed','archived') NOT NULL DEFAULT 'published',
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `partnership_culture_records_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sped_iep_handovers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`iepPlanId` int NOT NULL,
	`fromTeacherUserId` int NOT NULL,
	`toTeacherUserId` int NOT NULL,
	`initiatedByUserId` int NOT NULL,
	`reasonAr` varchar(400) NOT NULL,
	`handoverSummaryAr` text NOT NULL,
	`goalsSnapshotCount` int NOT NULL DEFAULT 0,
	`masteryAtHandoverPercent` int NOT NULL DEFAULT 0,
	`status` enum('completed','pending_acceptance','cancelled') NOT NULL DEFAULT 'completed',
	`completedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sped_iep_handovers_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sped_iep_plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` varchar(64) NOT NULL,
	`gradeLabelAr` varchar(120) NOT NULL,
	`academicYear` varchar(32) NOT NULL DEFAULT '1448هـ',
	`academicTerm` varchar(64) NOT NULL DEFAULT 'الفصل الدراسي الثاني',
	`supportCategory` enum('learning_disabilities','autism_spectrum','intellectual_disability','speech_language','hearing_visual','adhd_behavioral_support') NOT NULL,
	`isEarlyInterventionTrack` boolean NOT NULL DEFAULT false,
	`assignedTeacherUserId` int NOT NULL,
	`planTitleAr` varchar(200) NOT NULL,
	`baselineSummaryAr` text NOT NULL,
	`goalsJson` json NOT NULL,
	`accommodationsJson` json NOT NULL,
	`mdtMembersJson` json NOT NULL,
	`guardianConsentStatus` enum('draft','pending_guardian','signed_active','revision_requested','declined_logged') NOT NULL DEFAULT 'draft',
	`status` enum('draft','active','under_review','handed_over','completed') NOT NULL DEFAULT 'active',
	`overallMasteryPercent` int NOT NULL DEFAULT 0,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sped_iep_plans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `act_club_sessions` ADD CONSTRAINT `act_club_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `act_club_sessions` ADD CONSTRAINT `act_club_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `act_radio_episodes` ADD CONSTRAINT `act_radio_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `act_radio_episodes` ADD CONSTRAINT `act_radio_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `act_radio_episodes` ADD CONSTRAINT `act_radio_updater_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `act_volunteer_logs` ADD CONSTRAINT `act_vol_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `act_volunteer_logs` ADD CONSTRAINT `act_vol_verifier_fk` FOREIGN KEY (`verifiedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `act_volunteer_logs` ADD CONSTRAINT `act_vol_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `beh_case_records` ADD CONSTRAINT `beh_case_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `beh_case_records` ADD CONSTRAINT `beh_case_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kg_child_observations` ADD CONSTRAINT `kg_obs_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kg_child_observations` ADD CONSTRAINT `kg_obs_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `kg_child_observations` ADD CONSTRAINT `kg_obs_updater_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `partnership_culture_records` ADD CONSTRAINT `prt_cult_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `partnership_culture_records` ADD CONSTRAINT `prt_cult_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_handovers` ADD CONSTRAINT `sped_handover_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_handovers` ADD CONSTRAINT `sped_handover_plan_fk` FOREIGN KEY (`iepPlanId`) REFERENCES `sped_iep_plans`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_handovers` ADD CONSTRAINT `sped_handover_from_fk` FOREIGN KEY (`fromTeacherUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_handovers` ADD CONSTRAINT `sped_handover_to_fk` FOREIGN KEY (`toTeacherUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_handovers` ADD CONSTRAINT `sped_handover_init_fk` FOREIGN KEY (`initiatedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_plans` ADD CONSTRAINT `sped_iep_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_plans` ADD CONSTRAINT `sped_iep_teacher_fk` FOREIGN KEY (`assignedTeacherUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sped_iep_plans` ADD CONSTRAINT `sped_iep_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `act_club_org_grade_term_idx` ON `act_club_sessions` (`organizationId`,`gradeCode`,`academicTerm`);--> statement-breakpoint
CREATE INDEX `act_club_org_date_idx` ON `act_club_sessions` (`organizationId`,`sessionDateIso`);--> statement-breakpoint
CREATE INDEX `act_radio_org_date_idx` ON `act_radio_episodes` (`organizationId`,`episodeDateIso`);--> statement-breakpoint
CREATE INDEX `act_radio_org_status_idx` ON `act_radio_episodes` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `act_vol_org_student_date_idx` ON `act_volunteer_logs` (`organizationId`,`studentAliasId`,`activityDateIso`);--> statement-breakpoint
CREATE INDEX `act_vol_org_student_status_idx` ON `act_volunteer_logs` (`organizationId`,`studentAliasId`,`verificationStatus`);--> statement-breakpoint
CREATE INDEX `beh_case_org_student_idx` ON `beh_case_records` (`organizationId`,`studentAliasId`);--> statement-breakpoint
CREATE INDEX `beh_case_org_grade_term_idx` ON `beh_case_records` (`organizationId`,`gradeCode`,`academicTerm`);--> statement-breakpoint
CREATE INDEX `beh_case_org_status_idx` ON `beh_case_records` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `beh_case_org_date_idx` ON `beh_case_records` (`organizationId`,`incidentDateIso`);--> statement-breakpoint
CREATE INDEX `kg_obs_org_child_idx` ON `kg_child_observations` (`organizationId`,`childAliasId`);--> statement-breakpoint
CREATE INDEX `kg_obs_org_level_term_idx` ON `kg_child_observations` (`organizationId`,`kgLevel`,`academicTerm`);--> statement-breakpoint
CREATE INDEX `kg_obs_org_date_idx` ON `kg_child_observations` (`organizationId`,`observationDateIso`);--> statement-breakpoint
CREATE INDEX `prt_cult_org_form_idx` ON `partnership_culture_records` (`organizationId`,`formCode`);--> statement-breakpoint
CREATE INDEX `prt_cult_org_track_idx` ON `partnership_culture_records` (`organizationId`,`programTrack`);--> statement-breakpoint
CREATE INDEX `prt_cult_org_date_idx` ON `partnership_culture_records` (`organizationId`,`eventDateIso`);--> statement-breakpoint
CREATE INDEX `sped_handover_org_plan_idx` ON `sped_iep_handovers` (`organizationId`,`iepPlanId`);--> statement-breakpoint
CREATE INDEX `sped_handover_org_to_idx` ON `sped_iep_handovers` (`organizationId`,`toTeacherUserId`);--> statement-breakpoint
CREATE INDEX `sped_handover_org_from_idx` ON `sped_iep_handovers` (`organizationId`,`fromTeacherUserId`);--> statement-breakpoint
CREATE INDEX `sped_iep_org_student_idx` ON `sped_iep_plans` (`organizationId`,`studentAliasId`);--> statement-breakpoint
CREATE INDEX `sped_iep_org_teacher_idx` ON `sped_iep_plans` (`organizationId`,`assignedTeacherUserId`);--> statement-breakpoint
CREATE INDEX `sped_iep_org_cat_idx` ON `sped_iep_plans` (`organizationId`,`supportCategory`);
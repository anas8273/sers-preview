CREATE TABLE `pe_equipment_inventory` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`itemCode` varchar(48) NOT NULL,
	`nameAr` varchar(180) NOT NULL,
	`category` enum('balls','nets_goals','cones_markers','athletics_gear','fitness_mats','whistles_timers','safety_pads','rackets_tables','other') NOT NULL,
	`quantityTotal` int NOT NULL DEFAULT 0,
	`quantityAvailable` int NOT NULL DEFAULT 0,
	`minThreshold` int NOT NULL DEFAULT 2,
	`status` enum('good','damaged','lost','replaced') NOT NULL DEFAULT 'good',
	`storageLocationAr` varchar(120),
	`custodianUserId` int,
	`lastAuditNoteAr` varchar(300),
	`auditTrailJson` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pe_equipment_inventory_id` PRIMARY KEY(`id`),
	CONSTRAINT `pe_eq_org_code_uq` UNIQUE(`organizationId`,`itemCode`)
);
--> statement-breakpoint
CREATE TABLE `pe_field_injuries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`tournamentId` int,
	`matchId` int,
	`courtLabel` varchar(96) NOT NULL,
	`injuryType` enum('sprain_strain','abrasion_cut','head_impact','heat_exhaustion','fracture_suspected','fainting_dizziness','other') NOT NULL,
	`severity` enum('mild','moderate','urgent_emergency') NOT NULL,
	`courtHazardFlag` boolean NOT NULL DEFAULT false,
	`hazardDescriptionAr` varchar(300),
	`firstAidTakenAr` text,
	`occurredAt` timestamp NOT NULL DEFAULT (now()),
	`linkedClinicVisitId` int,
	`linkedSafeLogRecordId` int,
	`reportedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pe_field_injuries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `pe_fitness_measurements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`grade` varchar(64) NOT NULL,
	`section` varchar(32) NOT NULL,
	`academicTermLabel` varchar(64) NOT NULL DEFAULT 'الفصل الأول 1448هـ',
	`metricKey` enum('sprint_50m','beep_test','pushups_60s','sit_and_reach','standing_long_jump','agility_shuttle','bmi_private_health') NOT NULL,
	`unitAr` varchar(32) NOT NULL,
	`preValue` double,
	`postValue` double,
	`exclusionReason` enum('none','excluded_medical_exemption','excluded_absent_pre') NOT NULL DEFAULT 'none',
	`privacyClass` enum('general_fitness','strict_health_private_only') NOT NULL DEFAULT 'general_fitness',
	`notesAr` varchar(300),
	`recordedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pe_fitness_measurements_id` PRIMARY KEY(`id`),
	CONSTRAINT `pe_fit_org_alias_metric_uq` UNIQUE(`organizationId`,`studentAliasId`,`metricKey`,`academicTermLabel`)
);
--> statement-breakpoint
CREATE TABLE `pe_matches` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tournamentId` int NOT NULL,
	`organizationId` int NOT NULL,
	`roundNumber` int NOT NULL DEFAULT 1,
	`matchLabelAr` varchar(120),
	`homeTeamId` int NOT NULL,
	`awayTeamId` int NOT NULL,
	`courtLabel` varchar(96) NOT NULL,
	`scheduledDate` varchar(16) NOT NULL,
	`scheduledPeriodSlot` varchar(32) NOT NULL,
	`refereeUserId` int,
	`status` enum('scheduled','completed','forfeited','postponed_weather','cancelled') NOT NULL DEFAULT 'scheduled',
	`homeScore` int,
	`awayScore` int,
	`homeFairPlayPenalty` int NOT NULL DEFAULT 0,
	`awayFairPlayPenalty` int NOT NULL DEFAULT 0,
	`winnerTeamId` int,
	`forfeitTeamId` int,
	`forfeitReasonAr` varchar(255),
	`weatherPostponeReason` enum('heatwave_extreme','dust_storm','heavy_rain','strong_winds','maintenance_safety'),
	`weatherPostponeNoteAr` varchar(255),
	`originalScheduledDate` varchar(16),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pe_matches_id` PRIMARY KEY(`id`),
	CONSTRAINT `pe_mat_org_court_slot_uq` UNIQUE(`organizationId`,`courtLabel`,`scheduledDate`,`scheduledPeriodSlot`)
);
--> statement-breakpoint
CREATE TABLE `pe_tournament_roster` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tournamentId` int NOT NULL,
	`teamId` int NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`participationMode` enum('athlete','safe_role') NOT NULL DEFAULT 'athlete',
	`safeRoleId` enum('assistant_referee','scorekeeper','tournament_media','warmup_logistics'),
	`safeRoleAr` varchar(120),
	`jerseyNumber` int,
	`addedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pe_tournament_roster_id` PRIMARY KEY(`id`),
	CONSTRAINT `pe_ros_tourn_alias_uq` UNIQUE(`tournamentId`,`studentAliasId`)
);
--> statement-breakpoint
CREATE TABLE `pe_tournament_teams` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tournamentId` int NOT NULL,
	`organizationId` int NOT NULL,
	`teamNameAr` varchar(160) NOT NULL,
	`gradeSection` varchar(80) NOT NULL,
	`groupLabel` varchar(32),
	`captainAliasId` int,
	`fairPlayDeductions` int NOT NULL DEFAULT 0,
	`status` enum('active','withdrawn','disqualified') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pe_tournament_teams_id` PRIMARY KEY(`id`),
	CONSTRAINT `pe_team_tourn_name_uq` UNIQUE(`tournamentId`,`teamNameAr`)
);
--> statement-breakpoint
CREATE TABLE `pe_tournaments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`sportType` enum('football','volleyball','basketball','athletics','table_tennis','badminton','other') NOT NULL DEFAULT 'football',
	`format` enum('round_robin','knockout','groups_knockout') NOT NULL DEFAULT 'round_robin',
	`academicYearLabel` varchar(32) NOT NULL DEFAULT '1448هـ',
	`pointsWin` int NOT NULL DEFAULT 3,
	`pointsDraw` int NOT NULL DEFAULT 1,
	`pointsLoss` int NOT NULL DEFAULT 0,
	`forfeitScoreFor` int NOT NULL DEFAULT 3,
	`forfeitScoreAgainst` int NOT NULL DEFAULT 0,
	`status` enum('draft','registration_open','in_progress','completed','archived') NOT NULL DEFAULT 'registration_open',
	`tieBreakerRulesJson` json,
	`notesAr` text,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pe_tournaments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `portfolio_share_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`portfolioId` int,
	`shareToken` varchar(96) NOT NULL,
	`titleAr` varchar(160) NOT NULL,
	`ownerDisplayName` varchar(120) NOT NULL,
	`ownerRoleAr` varchar(100),
	`schoolName` varchar(160),
	`defaultViewMode` enum('executive','gallery','timeline') NOT NULL DEFAULT 'executive',
	`isCumulativeMultiYear` boolean NOT NULL DEFAULT false,
	`academicYearsJson` json NOT NULL,
	`youtubeVideoUrl` varchar(512),
	`youtubeVideoTitleAr` varchar(160),
	`recipientPhoneMasked` varchar(32),
	`snapshotJson` json NOT NULL,
	`qrScanCount` int NOT NULL DEFAULT 0,
	`lastScannedAt` timestamp,
	`isRevoked` boolean NOT NULL DEFAULT false,
	`revokedAt` timestamp,
	`expiresAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `portfolio_share_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `pst_share_token_uq` UNIQUE(`shareToken`)
);
--> statement-breakpoint
CREATE TABLE `teacher_license_progress` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`licenseTier` enum('practitioner','advanced','expert') NOT NULL DEFAULT 'practitioner',
	`specialtyAr` varchar(120),
	`licenseNumber` varchar(64),
	`issueDate` varchar(32),
	`expiryDate` varchar(32),
	`targetPdHours` int NOT NULL DEFAULT 50,
	`completedPdHours` int NOT NULL DEFAULT 0,
	`generalScore` int,
	`specialtyScore` int,
	`completedStandardsJson` json NOT NULL,
	`pdEntriesJson` json NOT NULL,
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `teacher_license_progress_id` PRIMARY KEY(`id`),
	CONSTRAINT `tlp_user_uq` UNIQUE(`userId`)
);
--> statement-breakpoint
CREATE TABLE `teacher_tracking_sheets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`organizationId` int,
	`titleAr` varchar(160) NOT NULL,
	`subjectAr` varchar(120) NOT NULL,
	`gradeAr` varchar(80) NOT NULL,
	`sectionAr` varchar(40),
	`schoolName` varchar(160),
	`academicTerm` varchar(64),
	`academicYear` varchar(32),
	`columnsJson` json NOT NULL,
	`rowsJson` json NOT NULL,
	`notes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `teacher_tracking_sheets_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `teacher_weekly_plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`organizationId` int,
	`titleAr` varchar(160) NOT NULL,
	`subjectAr` varchar(120) NOT NULL,
	`gradeAr` varchar(80) NOT NULL,
	`sectionAr` varchar(40),
	`schoolName` varchar(160),
	`weekNumber` int NOT NULL DEFAULT 1,
	`academicTerm` varchar(64),
	`academicYear` varchar(32),
	`hijriDateRange` varchar(96),
	`daysJson` json NOT NULL,
	`generalNotes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `teacher_weekly_plans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `pe_equipment_inventory` ADD CONSTRAINT `pe_eq_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_equipment_inventory` ADD CONSTRAINT `pe_eq_cust_fk` FOREIGN KEY (`custodianUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_field_injuries` ADD CONSTRAINT `pe_inj_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_field_injuries` ADD CONSTRAINT `pe_inj_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_field_injuries` ADD CONSTRAINT `pe_inj_tourn_fk` FOREIGN KEY (`tournamentId`) REFERENCES `pe_tournaments`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_field_injuries` ADD CONSTRAINT `pe_inj_mat_fk` FOREIGN KEY (`matchId`) REFERENCES `pe_matches`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_field_injuries` ADD CONSTRAINT `pe_inj_clinic_fk` FOREIGN KEY (`linkedClinicVisitId`) REFERENCES `health_clinic_visits`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_field_injuries` ADD CONSTRAINT `pe_inj_safelog_fk` FOREIGN KEY (`linkedSafeLogRecordId`) REFERENCES `school_module_records`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_field_injuries` ADD CONSTRAINT `pe_inj_rep_fk` FOREIGN KEY (`reportedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_fitness_measurements` ADD CONSTRAINT `pe_fit_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_fitness_measurements` ADD CONSTRAINT `pe_fit_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_fitness_measurements` ADD CONSTRAINT `pe_fit_rec_fk` FOREIGN KEY (`recordedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_matches` ADD CONSTRAINT `pe_mat_tourn_fk` FOREIGN KEY (`tournamentId`) REFERENCES `pe_tournaments`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_matches` ADD CONSTRAINT `pe_mat_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_matches` ADD CONSTRAINT `pe_mat_home_fk` FOREIGN KEY (`homeTeamId`) REFERENCES `pe_tournament_teams`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_matches` ADD CONSTRAINT `pe_mat_away_fk` FOREIGN KEY (`awayTeamId`) REFERENCES `pe_tournament_teams`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_matches` ADD CONSTRAINT `pe_mat_ref_fk` FOREIGN KEY (`refereeUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_matches` ADD CONSTRAINT `pe_mat_win_fk` FOREIGN KEY (`winnerTeamId`) REFERENCES `pe_tournament_teams`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_matches` ADD CONSTRAINT `pe_mat_forf_fk` FOREIGN KEY (`forfeitTeamId`) REFERENCES `pe_tournament_teams`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_roster` ADD CONSTRAINT `pe_ros_tourn_fk` FOREIGN KEY (`tournamentId`) REFERENCES `pe_tournaments`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_roster` ADD CONSTRAINT `pe_ros_team_fk` FOREIGN KEY (`teamId`) REFERENCES `pe_tournament_teams`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_roster` ADD CONSTRAINT `pe_ros_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_roster` ADD CONSTRAINT `pe_ros_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_roster` ADD CONSTRAINT `pe_ros_adder_fk` FOREIGN KEY (`addedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_teams` ADD CONSTRAINT `pe_team_tourn_fk` FOREIGN KEY (`tournamentId`) REFERENCES `pe_tournaments`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_teams` ADD CONSTRAINT `pe_team_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournament_teams` ADD CONSTRAINT `pe_team_cap_fk` FOREIGN KEY (`captainAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournaments` ADD CONSTRAINT `pe_tourn_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `pe_tournaments` ADD CONSTRAINT `pe_tourn_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `portfolio_share_tokens` ADD CONSTRAINT `pst_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `portfolio_share_tokens` ADD CONSTRAINT `pst_portfolio_fk` FOREIGN KEY (`portfolioId`) REFERENCES `portfolios`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `teacher_license_progress` ADD CONSTRAINT `tlp_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `teacher_tracking_sheets` ADD CONSTRAINT `tts_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `teacher_tracking_sheets` ADD CONSTRAINT `tts_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `teacher_weekly_plans` ADD CONSTRAINT `twp_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `teacher_weekly_plans` ADD CONSTRAINT `twp_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `pe_eq_org_status_idx` ON `pe_equipment_inventory` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `pe_inj_org_at_idx` ON `pe_field_injuries` (`organizationId`,`occurredAt`);--> statement-breakpoint
CREATE INDEX `pe_inj_org_sev_idx` ON `pe_field_injuries` (`organizationId`,`severity`);--> statement-breakpoint
CREATE INDEX `pe_fit_org_cls_metric_idx` ON `pe_fitness_measurements` (`organizationId`,`grade`,`section`,`metricKey`);--> statement-breakpoint
CREATE INDEX `pe_mat_org_ref_slot_idx` ON `pe_matches` (`organizationId`,`refereeUserId`,`scheduledDate`,`scheduledPeriodSlot`);--> statement-breakpoint
CREATE INDEX `pe_mat_tourn_status_idx` ON `pe_matches` (`tournamentId`,`status`);--> statement-breakpoint
CREATE INDEX `pe_ros_org_team_idx` ON `pe_tournament_roster` (`organizationId`,`teamId`);--> statement-breakpoint
CREATE INDEX `pe_ros_org_mode_idx` ON `pe_tournament_roster` (`organizationId`,`participationMode`);--> statement-breakpoint
CREATE INDEX `pe_team_org_tourn_idx` ON `pe_tournament_teams` (`organizationId`,`tournamentId`);--> statement-breakpoint
CREATE INDEX `pe_tourn_org_status_idx` ON `pe_tournaments` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `pst_user_created_idx` ON `portfolio_share_tokens` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `pst_user_revoked_idx` ON `portfolio_share_tokens` (`userId`,`isRevoked`);--> statement-breakpoint
CREATE INDEX `tts_user_updated_idx` ON `teacher_tracking_sheets` (`userId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `twp_user_updated_idx` ON `teacher_weekly_plans` (`userId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `twp_user_week_idx` ON `teacher_weekly_plans` (`userId`,`weekNumber`);
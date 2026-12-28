CREATE TABLE `evidence_capture_inbox` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`userId` int NOT NULL,
	`sourceChannel` enum('web_upload','voice_note','module_auto','health_event','pe_event','timing_event','companion_capture') NOT NULL,
	`sourceModuleCode` varchar(64) NOT NULL,
	`sourceRecordId` varchar(128) NOT NULL,
	`titleAr` varchar(255) NOT NULL,
	`summaryAr` text,
	`assetId` int,
	`triageStatus` enum('pending','accepted','linked','dismissed') NOT NULL DEFAULT 'pending',
	`suggestedStandardCodesJson` json,
	`linkedWorkItemId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `evidence_capture_inbox_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `evidence_multi_standard_links` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`workItemId` int NOT NULL,
	`sourceModuleCode` varchar(64) NOT NULL,
	`sourceRecordId` varchar(128) NOT NULL,
	`framework` enum('moe_teacher_1447','etec_2026_v2','compliance_8','learner_rights_5') NOT NULL,
	`standardCode` varchar(64) NOT NULL,
	`indicatorCode` varchar(64) NOT NULL,
	`weightContribution` int NOT NULL DEFAULT 0,
	`verifiedByUserId` int,
	`verifiedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `evidence_multi_standard_links_id` PRIMARY KEY(`id`),
	CONSTRAINT `evid_multi_std_no_dup_ind_uq` UNIQUE(`organizationId`,`workItemId`,`framework`,`standardCode`,`indicatorCode`)
);
--> statement-breakpoint
CREATE TABLE `external_action_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`tokenHash` varchar(64) NOT NULL,
	`purpose` enum('parent_absence_excuse','parent_disclosure','student_exam_access','health_campaign_qr','staff_vote','committee_sign','verify_document') NOT NULL,
	`targetType` varchar(64) NOT NULL,
	`targetId` varchar(128) NOT NULL,
	`recipientLabel` varchar(191),
	`expiresAt` timestamp NOT NULL,
	`consumedAt` timestamp,
	`revokedAt` timestamp,
	`maxUses` int NOT NULL DEFAULT 1,
	`useCount` int NOT NULL DEFAULT 0,
	`payloadJson` json,
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `external_action_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `ext_action_tok_hash_uq` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `feature_flags` (
	`id` int AUTO_INCREMENT NOT NULL,
	`flagKey` varchar(128) NOT NULL,
	`descriptionAr` text NOT NULL,
	`enabledGlobally` boolean NOT NULL DEFAULT false,
	`rolloutPercent` int NOT NULL DEFAULT 0,
	`targetOrgIdsJson` json,
	`targetPlansJson` json,
	`updatedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `feature_flags_id` PRIMARY KEY(`id`),
	CONSTRAINT `feature_flags_key_uq` UNIQUE(`flagKey`)
);
--> statement-breakpoint
CREATE TABLE `organization_governance_settings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`hijriDayOffset` int NOT NULL DEFAULT 0,
	`schoolGenderMode` enum('boys','girls','early_childhood') NOT NULL DEFAULT 'boys',
	`calendarRegion` enum('western_makkah_madinah_jeddah_taif','general_kingdom') NOT NULL DEFAULT 'general_kingdom',
	`complexMode` boolean NOT NULL DEFAULT false,
	`complexStagesJson` json,
	`numeralMode` enum('arabic_indic','western') NOT NULL DEFAULT 'arabic_indic',
	`etecTrack` enum('public_49','early_childhood_50','private_international_52') NOT NULL DEFAULT 'public_49',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `organization_governance_settings_id` PRIMARY KEY(`id`),
	CONSTRAINT `org_gov_settings_org_uq` UNIQUE(`organizationId`)
);
--> statement-breakpoint
CREATE TABLE `saas_announcements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`titleAr` varchar(255) NOT NULL,
	`bodyAr` text NOT NULL,
	`severity` enum('info','warning','maintenance','release') NOT NULL DEFAULT 'info',
	`targetRolesJson` json,
	`startsAt` timestamp NOT NULL,
	`endsAt` timestamp,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `saas_announcements_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `school_academic_years` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`coreAcademicYearId` int,
	`hijriLabel` varchar(64) NOT NULL,
	`gregorianStart` varchar(10) NOT NULL,
	`gregorianEnd` varchar(10) NOT NULL,
	`calendarRegion` enum('western_makkah_madinah_jeddah_taif','general_kingdom') NOT NULL DEFAULT 'general_kingdom',
	`hijriDayOffset` int NOT NULL DEFAULT 0,
	`isCurrent` boolean NOT NULL DEFAULT false,
	`status` enum('planned','active','archived') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `school_academic_years_id` PRIMARY KEY(`id`),
	CONSTRAINT `school_acad_years_org_hijri_uq` UNIQUE(`organizationId`,`hijriLabel`)
);
--> statement-breakpoint
CREATE TABLE `school_sections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`academicYearId` int NOT NULL,
	`stage` enum('kg','primary','intermediate','secondary') NOT NULL,
	`gradeCode` varchar(32) NOT NULL,
	`sectionName` varchar(64) NOT NULL,
	`trackType` varchar(64),
	`genderMode` enum('boys','girls','early_childhood') NOT NULL DEFAULT 'boys',
	`homeroomTeacherUserId` int,
	`capacity` int NOT NULL DEFAULT 30,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `school_sections_id` PRIMARY KEY(`id`),
	CONSTRAINT `school_sec_org_yr_grd_sec_uq` UNIQUE(`organizationId`,`academicYearId`,`stage`,`gradeCode`,`sectionName`)
);
--> statement-breakpoint
CREATE TABLE `shared_device_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`sessionTokenHash` varchar(64) NOT NULL,
	`deviceLabel` varchar(191),
	`isSharedDevice` boolean NOT NULL DEFAULT true,
	`idleTimeoutMinutes` int NOT NULL DEFAULT 15,
	`hardCapMinutes` int NOT NULL DEFAULT 120,
	`lastActivityAt` timestamp NOT NULL DEFAULT (now()),
	`expiresAt` timestamp NOT NULL,
	`revokedAt` timestamp,
	`revokedReason` varchar(191),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `shared_device_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `shared_dev_sess_tok_hash_uq` UNIQUE(`sessionTokenHash`)
);
--> statement-breakpoint
CREATE TABLE `staff_assignments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`academicYearId` int NOT NULL,
	`userId` int NOT NULL,
	`canonicalRoleId` varchar(64) NOT NULL,
	`rolePackId` varchar(64) NOT NULL,
	`subjectName` varchar(128),
	`weeklyQuotaPeriods` int NOT NULL DEFAULT 0,
	`isDeputyDelegated` boolean NOT NULL DEFAULT false,
	`delegationExpiresAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `staff_assignments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `student_rosters` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`academicYearId` int NOT NULL,
	`sectionId` int,
	`studentCode` varchar(64) NOT NULL,
	`displayNameAr` varchar(191) NOT NULL,
	`guardianPhoneHash` varchar(64),
	`enrollmentStatus` enum('active','absent_chronic','withdrawn','exempt') NOT NULL DEFAULT 'active',
	`hasMedicalFlag` boolean NOT NULL DEFAULT false,
	`hasSpecialEdFlag` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `student_rosters_id` PRIMARY KEY(`id`),
	CONSTRAINT `student_rosters_org_yr_code_uq` UNIQUE(`organizationId`,`academicYearId`,`studentCode`)
);
--> statement-breakpoint
CREATE TABLE `support_tickets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ticketNumber` varchar(64) NOT NULL,
	`organizationId` int,
	`userId` int NOT NULL,
	`category` varchar(64) NOT NULL,
	`priority` enum('low','normal','high','urgent') NOT NULL DEFAULT 'normal',
	`status` enum('open','in_progress','waiting_user','resolved','closed') NOT NULL DEFAULT 'open',
	`subjectAr` varchar(255) NOT NULL,
	`descriptionAr` text NOT NULL,
	`resolutionAr` text,
	`assignedAdminUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `support_tickets_id` PRIMARY KEY(`id`),
	CONSTRAINT `support_tickets_num_uq` UNIQUE(`ticketNumber`)
);
--> statement-breakpoint
CREATE TABLE `whatsapp_dispatch_templates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int,
	`templateCode` varchar(64) NOT NULL,
	`category` varchar(64) NOT NULL,
	`titleAr` varchar(191) NOT NULL,
	`bodyTemplateAr` text NOT NULL,
	`placeholdersJson` json NOT NULL,
	`isSystemDefault` boolean NOT NULL DEFAULT false,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `whatsapp_dispatch_templates_id` PRIMARY KEY(`id`),
	CONSTRAINT `wa_tpl_org_code_uq` UNIQUE(`organizationId`,`templateCode`)
);
--> statement-breakpoint
ALTER TABLE `evidence_capture_inbox` ADD CONSTRAINT `evid_inbox_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `evidence_capture_inbox` ADD CONSTRAINT `evid_inbox_usr_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `evidence_capture_inbox` ADD CONSTRAINT `evid_inbox_asset_fk` FOREIGN KEY (`assetId`) REFERENCES `assets`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `evidence_capture_inbox` ADD CONSTRAINT `evid_inbox_work_fk` FOREIGN KEY (`linkedWorkItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `evidence_multi_standard_links` ADD CONSTRAINT `evid_multi_std_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `evidence_multi_standard_links` ADD CONSTRAINT `evid_multi_std_work_fk` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `evidence_multi_standard_links` ADD CONSTRAINT `evid_multi_std_ver_usr_fk` FOREIGN KEY (`verifiedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `external_action_tokens` ADD CONSTRAINT `ext_action_tok_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `external_action_tokens` ADD CONSTRAINT `ext_action_tok_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `feature_flags` ADD CONSTRAINT `feature_flags_upd_usr_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `organization_governance_settings` ADD CONSTRAINT `org_gov_settings_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saas_announcements` ADD CONSTRAINT `saas_ann_creator_usr_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_academic_years` ADD CONSTRAINT `school_acad_years_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_academic_years` ADD CONSTRAINT `school_acad_years_core_fk` FOREIGN KEY (`coreAcademicYearId`) REFERENCES `academic_years`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_sections` ADD CONSTRAINT `school_sec_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_sections` ADD CONSTRAINT `school_sec_acad_yr_fk` FOREIGN KEY (`academicYearId`) REFERENCES `school_academic_years`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_sections` ADD CONSTRAINT `school_sec_homeroom_usr_fk` FOREIGN KEY (`homeroomTeacherUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `shared_device_sessions` ADD CONSTRAINT `shared_dev_sess_usr_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `staff_assignments` ADD CONSTRAINT `staff_assign_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `staff_assignments` ADD CONSTRAINT `staff_assign_acad_yr_fk` FOREIGN KEY (`academicYearId`) REFERENCES `school_academic_years`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `staff_assignments` ADD CONSTRAINT `staff_assign_usr_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_rosters` ADD CONSTRAINT `student_rosters_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_rosters` ADD CONSTRAINT `student_rosters_acad_yr_fk` FOREIGN KEY (`academicYearId`) REFERENCES `school_academic_years`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_rosters` ADD CONSTRAINT `student_rosters_section_fk` FOREIGN KEY (`sectionId`) REFERENCES `school_sections`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_usr_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `support_tickets` ADD CONSTRAINT `support_tickets_adm_usr_fk` FOREIGN KEY (`assignedAdminUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `whatsapp_dispatch_templates` ADD CONSTRAINT `wa_tpl_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `evid_inbox_org_usr_stat_cr_idx` ON `evidence_capture_inbox` (`organizationId`,`userId`,`triageStatus`,`createdAt`);--> statement-breakpoint
CREATE INDEX `evid_inbox_org_src_mod_rec_idx` ON `evidence_capture_inbox` (`organizationId`,`sourceModuleCode`,`sourceRecordId`);--> statement-breakpoint
CREATE INDEX `evid_inbox_linked_work_idx` ON `evidence_capture_inbox` (`linkedWorkItemId`);--> statement-breakpoint
CREATE INDEX `evid_multi_std_org_fw_ind_idx` ON `evidence_multi_standard_links` (`organizationId`,`framework`,`standardCode`,`indicatorCode`);--> statement-breakpoint
CREATE INDEX `evid_multi_std_org_src_idx` ON `evidence_multi_standard_links` (`organizationId`,`sourceModuleCode`,`sourceRecordId`);--> statement-breakpoint
CREATE INDEX `evid_multi_std_verified_idx` ON `evidence_multi_standard_links` (`verifiedByUserId`,`verifiedAt`);--> statement-breakpoint
CREATE INDEX `ext_action_tok_org_purp_exp_idx` ON `external_action_tokens` (`organizationId`,`purpose`,`expiresAt`);--> statement-breakpoint
CREATE INDEX `ext_action_tok_target_rev_idx` ON `external_action_tokens` (`targetType`,`targetId`,`revokedAt`);--> statement-breakpoint
CREATE INDEX `ext_action_tok_creator_cr_idx` ON `external_action_tokens` (`createdByUserId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `feature_flags_en_roll_idx` ON `feature_flags` (`enabledGlobally`,`rolloutPercent`);--> statement-breakpoint
CREATE INDEX `org_gov_settings_reg_trk_idx` ON `organization_governance_settings` (`calendarRegion`,`etecTrack`);--> statement-breakpoint
CREATE INDEX `org_gov_settings_gen_cplx_idx` ON `organization_governance_settings` (`schoolGenderMode`,`complexMode`);--> statement-breakpoint
CREATE INDEX `saas_ann_active_win_idx` ON `saas_announcements` (`isActive`,`startsAt`,`endsAt`);--> statement-breakpoint
CREATE INDEX `saas_ann_sev_active_idx` ON `saas_announcements` (`severity`,`isActive`);--> statement-breakpoint
CREATE INDEX `school_acad_years_org_cur_stat_idx` ON `school_academic_years` (`organizationId`,`isCurrent`,`status`);--> statement-breakpoint
CREATE INDEX `school_acad_years_region_stat_idx` ON `school_academic_years` (`calendarRegion`,`status`);--> statement-breakpoint
CREATE INDEX `school_acad_years_core_year_idx` ON `school_academic_years` (`coreAcademicYearId`);--> statement-breakpoint
CREATE INDEX `school_sec_org_yr_stage_idx` ON `school_sections` (`organizationId`,`academicYearId`,`stage`);--> statement-breakpoint
CREATE INDEX `school_sec_homeroom_user_idx` ON `school_sections` (`homeroomTeacherUserId`);--> statement-breakpoint
CREATE INDEX `shared_dev_sess_usr_rev_exp_idx` ON `shared_device_sessions` (`userId`,`revokedAt`,`expiresAt`);--> statement-breakpoint
CREATE INDEX `shared_dev_sess_sh_act_idx` ON `shared_device_sessions` (`isSharedDevice`,`lastActivityAt`);--> statement-breakpoint
CREATE INDEX `staff_assign_org_yr_user_idx` ON `staff_assignments` (`organizationId`,`academicYearId`,`userId`);--> statement-breakpoint
CREATE INDEX `staff_assign_org_role_pack_idx` ON `staff_assignments` (`organizationId`,`canonicalRoleId`,`rolePackId`);--> statement-breakpoint
CREATE INDEX `staff_assign_deputy_exp_idx` ON `staff_assignments` (`organizationId`,`isDeputyDelegated`,`delegationExpiresAt`);--> statement-breakpoint
CREATE INDEX `student_rosters_org_sec_stat_idx` ON `student_rosters` (`organizationId`,`sectionId`,`enrollmentStatus`);--> statement-breakpoint
CREATE INDEX `student_rosters_org_flags_idx` ON `student_rosters` (`organizationId`,`hasMedicalFlag`,`hasSpecialEdFlag`);--> statement-breakpoint
CREATE INDEX `support_tickets_org_st_pr_idx` ON `support_tickets` (`organizationId`,`status`,`priority`);--> statement-breakpoint
CREATE INDEX `support_tickets_usr_st_cr_idx` ON `support_tickets` (`userId`,`status`,`createdAt`);--> statement-breakpoint
CREATE INDEX `support_tickets_asgn_st_idx` ON `support_tickets` (`assignedAdminUserId`,`status`);--> statement-breakpoint
CREATE INDEX `wa_tpl_cat_active_def_idx` ON `whatsapp_dispatch_templates` (`category`,`isActive`,`isSystemDefault`);
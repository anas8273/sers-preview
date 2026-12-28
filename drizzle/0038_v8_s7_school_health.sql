CREATE TABLE `health_canteen_inspections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`inspectionDate` varchar(10) NOT NULL,
	`inspectorUserId` int NOT NULL,
	`operatorNameAr` varchar(160),
	`checklistItemsJson` json NOT NULL,
	`scorePercent` int NOT NULL,
	`criticalFailuresCount` int NOT NULL DEFAULT 0,
	`failedItemCodesJson` json NOT NULL,
	`photoAssetIdsJson` json NOT NULL,
	`operatorAcknowledged` boolean NOT NULL DEFAULT false,
	`notesAr` text,
	`consecutiveFailCount` int NOT NULL DEFAULT 0,
	`escalationStatus` enum('none','operator_warning','escalated_to_principal','resolved_verified') NOT NULL DEFAULT 'none',
	`linkedSafeLogRecordId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_canteen_inspections_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_canteen_org_date_uq` UNIQUE(`organizationId`,`inspectionDate`)
);
--> statement-breakpoint
CREATE TABLE `health_case_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`campaignId` int,
	`submissionNonce` varchar(96),
	`conditionCodesJson` json NOT NULL,
	`primaryConditionCode` varchar(16) NOT NULL,
	`severity` enum('low','moderate','high','critical') NOT NULL DEFAULT 'moderate',
	`triageStatus` enum('pending_triage','verified_active','resolved','rejected_invalid') NOT NULL DEFAULT 'pending_triage',
	`clinicalNotesAr` text,
	`emergencyProtocolAr` text,
	`hasMedicationAtSchool` boolean NOT NULL DEFAULT false,
	`medicationNameAr` varchar(200),
	`requestsPeExemption` boolean NOT NULL DEFAULT false,
	`guardianConsentAccepted` boolean NOT NULL DEFAULT true,
	`canteenAlertTriggered` boolean NOT NULL DEFAULT false,
	`canteenAnonymousNoticeAr` varchar(320),
	`triagedByUserId` int,
	`triagedAt` timestamp,
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_case_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_case_org_nonce_uq` UNIQUE(`organizationId`,`submissionNonce`)
);
--> statement-breakpoint
CREATE TABLE `health_clinic_visits` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`sourceModule` enum('SCH-HEALTH','PE-SPORTS','CLASSROOM') NOT NULL DEFAULT 'SCH-HEALTH',
	`sourceRefId` int,
	`visitedAt` timestamp NOT NULL DEFAULT (now()),
	`complaintCategory` enum('fainting_dizziness','respiratory_distress','metabolic_fatigue','injury_yard','injury_classroom','fever_infectious','abdominal_pain','headache_dehydration','allergic_reaction','other') NOT NULL DEFAULT 'other',
	`severity` enum('mild','moderate','urgent_emergency') NOT NULL DEFAULT 'mild',
	`symptomsNoteAr` text,
	`firstAidActionAr` text,
	`medicationDispensedAr` varchar(200),
	`medicationConsentVerified` boolean NOT NULL DEFAULT false,
	`disposition` enum('returned_to_class','clinic_rest','guardian_pickup','phc_referral','ems_997') NOT NULL DEFAULT 'returned_to_class',
	`guardianNotifiedAt` timestamp,
	`triggeredAlertsJson` json NOT NULL,
	`loggedByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_clinic_visits_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `health_committee_minutes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`academicYearLabel` varchar(32) NOT NULL DEFAULT '1448هـ',
	`minuteCode` varchar(32) NOT NULL,
	`meetingNumber` int NOT NULL,
	`titleAr` varchar(240) NOT NULL,
	`meetingDate` varchar(10) NOT NULL,
	`locationAr` varchar(160) NOT NULL DEFAULT 'مقر المدرسة',
	`attendeesJson` json NOT NULL,
	`agendaItemsJson` json NOT NULL,
	`decisionsJson` json NOT NULL,
	`linkedStandardsJson` json NOT NULL,
	`status` enum('draft','approved','archived') NOT NULL DEFAULT 'draft',
	`verifyCode` varchar(32) NOT NULL,
	`createdByUserId` int NOT NULL,
	`approvedByUserId` int,
	`approvedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_committee_minutes_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_min_org_yr_code_uq` UNIQUE(`organizationId`,`academicYearLabel`,`minuteCode`)
);
--> statement-breakpoint
CREATE TABLE `health_first_aid_inventory` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`itemCode` varchar(64) NOT NULL,
	`itemNameAr` varchar(200) NOT NULL,
	`categoryAr` varchar(100) NOT NULL DEFAULT 'إسعافات أولية',
	`unitAr` varchar(48) NOT NULL DEFAULT 'عبوة',
	`locationLabelAr` varchar(128) NOT NULL DEFAULT 'العيادة المدرسية',
	`batchesJson` json NOT NULL,
	`totalQty` int NOT NULL DEFAULT 0,
	`nearestExpiryDate` timestamp,
	`minStockThreshold` int NOT NULL DEFAULT 5,
	`studentAliasId` int,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_first_aid_inventory_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_inv_org_code_uq` UNIQUE(`organizationId`,`itemCode`)
);
--> statement-breakpoint
CREATE TABLE `health_inventory_transactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`inventoryItemId` int NOT NULL,
	`txType` enum('initial_stock','restock','dispense','expired_disposal','adjustment') NOT NULL,
	`batchNo` varchar(64) NOT NULL,
	`qtyDelta` int NOT NULL,
	`expiryDate` varchar(10),
	`clinicVisitId` int,
	`noteAr` text,
	`actorUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `health_inventory_transactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `health_joint_plan_programs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`academicYearLabel` varchar(32) NOT NULL DEFAULT '1448هـ',
	`termLabel` varchar(32) NOT NULL DEFAULT 'year_round',
	`programCode` varchar(32) NOT NULL,
	`ordinal` int NOT NULL,
	`titleAr` varchar(240) NOT NULL,
	`domainAr` varchar(120) NOT NULL,
	`targetGroupAr` varchar(200) NOT NULL,
	`status` enum('planned','in_progress','completed','completed_with_impact') NOT NULL DEFAULT 'planned',
	`targetCount` int NOT NULL DEFAULT 0,
	`reachedCount` int NOT NULL DEFAULT 0,
	`preScorePercent` int,
	`postScorePercent` int,
	`impactSummaryAr` text,
	`linkedStandardsJson` json NOT NULL,
	`completedAt` timestamp,
	`updatedByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_joint_plan_programs_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_jp_org_yr_prog_uq` UNIQUE(`organizationId`,`academicYearLabel`,`programCode`)
);
--> statement-breakpoint
CREATE TABLE `health_phc_referrals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`clinicVisitId` int,
	`referralCode` varchar(64) NOT NULL,
	`phcCenterNameAr` varchar(200) NOT NULL,
	`reasonSummaryAr` text NOT NULL,
	`issuedAt` timestamp NOT NULL DEFAULT (now()),
	`dueFollowUpAt` timestamp NOT NULL,
	`status` enum('issued','guardian_received','awaiting_phc_reply','overdue_followup','reply_received','closed') NOT NULL DEFAULT 'issued',
	`feedbackSummaryAr` text,
	`replyReceivedAt` timestamp,
	`resultedInPeExemption` boolean NOT NULL DEFAULT false,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_phc_referrals_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_phc_ref_code_uq` UNIQUE(`referralCode`)
);
--> statement-breakpoint
CREATE TABLE `health_qr_campaigns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`campaignType` enum('intake_16_conditions','vaccination_consent') NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`vaccineNameAr` varchar(160),
	`academicYearLabel` varchar(32) NOT NULL DEFAULT '1448هـ',
	`publicToken` varchar(64) NOT NULL,
	`allowedGradesJson` json,
	`expiresAt` timestamp NOT NULL,
	`isActive` boolean NOT NULL DEFAULT true,
	`submissionsCount` int NOT NULL DEFAULT 0,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `health_qr_campaigns_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_qr_camp_token_uq` UNIQUE(`publicToken`)
);
--> statement-breakpoint
CREATE TABLE `health_vaccination_consents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`campaignId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`vaccineNameAr` varchar(160) NOT NULL,
	`decision` enum('consented','declined','already_vaccinated','medical_deferral') NOT NULL,
	`submissionNonce` varchar(96),
	`guardianNoteAr` text,
	`guardianAcknowledgedPdpl` boolean NOT NULL DEFAULT true,
	`submittedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `health_vaccination_consents_id` PRIMARY KEY(`id`),
	CONSTRAINT `hlt_vac_camp_alias_uq` UNIQUE(`campaignId`,`studentAliasId`),
	CONSTRAINT `hlt_vac_org_nonce_uq` UNIQUE(`organizationId`,`submissionNonce`)
);
--> statement-breakpoint
CREATE TABLE `school_student_aliases` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`aliasCode` varchar(64) NOT NULL,
	`grade` varchar(64) NOT NULL,
	`section` varchar(32) NOT NULL,
	`gender` enum('male','female') NOT NULL DEFAULT 'male',
	`birthYearMonth` varchar(7),
	`noorHashFingerprint` varchar(64),
	`homeroomTeacherUserId` int,
	`peTeacherUserId` int,
	`guardianPhotoConsent` boolean NOT NULL DEFAULT false,
	`status` enum('active','transferred','graduated','withdrawn') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `school_student_aliases_id` PRIMARY KEY(`id`),
	CONSTRAINT `stu_alias_org_code_uq` UNIQUE(`organizationId`,`aliasCode`)
);
--> statement-breakpoint
CREATE TABLE `student_identity_vault` (
	`studentAliasId` int NOT NULL,
	`organizationId` int NOT NULL,
	`encryptedPayloadBlob` text NOT NULL,
	`iv` varchar(48) NOT NULL,
	`authTag` varchar(48) NOT NULL,
	`keyVersion` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `student_identity_vault_studentAliasId` PRIMARY KEY(`studentAliasId`)
);
--> statement-breakpoint
CREATE TABLE `student_safety_badges` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int NOT NULL,
	`sourceModuleCode` enum('SCH-HEALTH','SPED-IEP') NOT NULL DEFAULT 'SCH-HEALTH',
	`sourceRecordId` int,
	`badgeCategory` enum('health_safety_alert','pe_medical_exemption','pe_modified_activity','classroom_accommodation','emergency_action_card') NOT NULL,
	`badgeLabelAr` varchar(180) NOT NULL,
	`safeActionGuidanceAr` varchar(320) NOT NULL,
	`peExemptionLevel` enum('none','modified','full_exemption') NOT NULL DEFAULT 'none',
	`isActive` boolean NOT NULL DEFAULT true,
	`validFrom` timestamp NOT NULL DEFAULT (now()),
	`validUntil` timestamp,
	`acknowledgedByJson` json,
	`createdByUserId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `student_safety_badges_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `health_canteen_inspections` ADD CONSTRAINT `hlt_canteen_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_canteen_inspections` ADD CONSTRAINT `hlt_canteen_insp_fk` FOREIGN KEY (`inspectorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_canteen_inspections` ADD CONSTRAINT `hlt_canteen_safelog_fk` FOREIGN KEY (`linkedSafeLogRecordId`) REFERENCES `school_module_records`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_case_records` ADD CONSTRAINT `hlt_case_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_case_records` ADD CONSTRAINT `hlt_case_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_case_records` ADD CONSTRAINT `hlt_case_camp_fk` FOREIGN KEY (`campaignId`) REFERENCES `health_qr_campaigns`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_case_records` ADD CONSTRAINT `hlt_case_triager_fk` FOREIGN KEY (`triagedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_case_records` ADD CONSTRAINT `hlt_case_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_clinic_visits` ADD CONSTRAINT `hlt_visit_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_clinic_visits` ADD CONSTRAINT `hlt_visit_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_clinic_visits` ADD CONSTRAINT `hlt_visit_logger_fk` FOREIGN KEY (`loggedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_committee_minutes` ADD CONSTRAINT `hlt_min_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_committee_minutes` ADD CONSTRAINT `hlt_min_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_committee_minutes` ADD CONSTRAINT `hlt_min_approver_fk` FOREIGN KEY (`approvedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_first_aid_inventory` ADD CONSTRAINT `hlt_inv_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_first_aid_inventory` ADD CONSTRAINT `hlt_inv_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_first_aid_inventory` ADD CONSTRAINT `hlt_inv_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_inventory_transactions` ADD CONSTRAINT `hlt_inv_tx_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_inventory_transactions` ADD CONSTRAINT `hlt_inv_tx_item_fk` FOREIGN KEY (`inventoryItemId`) REFERENCES `health_first_aid_inventory`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_inventory_transactions` ADD CONSTRAINT `hlt_inv_tx_visit_fk` FOREIGN KEY (`clinicVisitId`) REFERENCES `health_clinic_visits`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_inventory_transactions` ADD CONSTRAINT `hlt_inv_tx_actor_fk` FOREIGN KEY (`actorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_joint_plan_programs` ADD CONSTRAINT `hlt_jp_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_joint_plan_programs` ADD CONSTRAINT `hlt_jp_updater_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_phc_referrals` ADD CONSTRAINT `hlt_phc_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_phc_referrals` ADD CONSTRAINT `hlt_phc_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_phc_referrals` ADD CONSTRAINT `hlt_phc_visit_fk` FOREIGN KEY (`clinicVisitId`) REFERENCES `health_clinic_visits`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_phc_referrals` ADD CONSTRAINT `hlt_phc_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_qr_campaigns` ADD CONSTRAINT `hlt_qr_camp_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_qr_campaigns` ADD CONSTRAINT `hlt_qr_camp_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_vaccination_consents` ADD CONSTRAINT `hlt_vac_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_vaccination_consents` ADD CONSTRAINT `hlt_vac_camp_fk` FOREIGN KEY (`campaignId`) REFERENCES `health_qr_campaigns`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `health_vaccination_consents` ADD CONSTRAINT `hlt_vac_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_student_aliases` ADD CONSTRAINT `stu_alias_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_student_aliases` ADD CONSTRAINT `stu_alias_homeroom_fk` FOREIGN KEY (`homeroomTeacherUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_student_aliases` ADD CONSTRAINT `stu_alias_pe_teacher_fk` FOREIGN KEY (`peTeacherUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_identity_vault` ADD CONSTRAINT `stu_vault_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_identity_vault` ADD CONSTRAINT `stu_vault_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_safety_badges` ADD CONSTRAINT `stu_badge_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_safety_badges` ADD CONSTRAINT `stu_badge_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `student_safety_badges` ADD CONSTRAINT `stu_badge_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `hlt_canteen_org_esc_idx` ON `health_canteen_inspections` (`organizationId`,`escalationStatus`);--> statement-breakpoint
CREATE INDEX `hlt_case_org_alias_stat_idx` ON `health_case_records` (`organizationId`,`studentAliasId`,`triageStatus`);--> statement-breakpoint
CREATE INDEX `hlt_case_org_sev_stat_idx` ON `health_case_records` (`organizationId`,`severity`,`triageStatus`);--> statement-breakpoint
CREATE INDEX `hlt_visit_org_alias_at_idx` ON `health_clinic_visits` (`organizationId`,`studentAliasId`,`visitedAt`);--> statement-breakpoint
CREATE INDEX `hlt_visit_org_comp_at_idx` ON `health_clinic_visits` (`organizationId`,`complaintCategory`,`visitedAt`);--> statement-breakpoint
CREATE INDEX `hlt_visit_org_at_idx` ON `health_clinic_visits` (`organizationId`,`visitedAt`);--> statement-breakpoint
CREATE INDEX `hlt_min_org_stat_num_idx` ON `health_committee_minutes` (`organizationId`,`status`,`meetingNumber`);--> statement-breakpoint
CREATE INDEX `hlt_inv_org_exp_idx` ON `health_first_aid_inventory` (`organizationId`,`nearestExpiryDate`);--> statement-breakpoint
CREATE INDEX `hlt_inv_org_alias_idx` ON `health_first_aid_inventory` (`organizationId`,`studentAliasId`);--> statement-breakpoint
CREATE INDEX `hlt_inv_tx_org_item_at_idx` ON `health_inventory_transactions` (`organizationId`,`inventoryItemId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `hlt_jp_org_stat_ord_idx` ON `health_joint_plan_programs` (`organizationId`,`status`,`ordinal`);--> statement-breakpoint
CREATE INDEX `hlt_phc_org_stat_due_idx` ON `health_phc_referrals` (`organizationId`,`status`,`dueFollowUpAt`);--> statement-breakpoint
CREATE INDEX `hlt_phc_org_alias_idx` ON `health_phc_referrals` (`organizationId`,`studentAliasId`);--> statement-breakpoint
CREATE INDEX `hlt_qr_camp_org_type_act_idx` ON `health_qr_campaigns` (`organizationId`,`campaignType`,`isActive`);--> statement-breakpoint
CREATE INDEX `hlt_vac_org_camp_dec_idx` ON `health_vaccination_consents` (`organizationId`,`campaignId`,`decision`);--> statement-breakpoint
CREATE INDEX `stu_alias_org_grade_sec_idx` ON `school_student_aliases` (`organizationId`,`grade`,`section`);--> statement-breakpoint
CREATE INDEX `stu_alias_org_status_idx` ON `school_student_aliases` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `stu_vault_org_keyver_idx` ON `student_identity_vault` (`organizationId`,`keyVersion`);--> statement-breakpoint
CREATE INDEX `stu_badge_org_alias_act_idx` ON `student_safety_badges` (`organizationId`,`studentAliasId`,`isActive`);--> statement-breakpoint
CREATE INDEX `stu_badge_org_src_act_idx` ON `student_safety_badges` (`organizationId`,`sourceModuleCode`,`isActive`);--> statement-breakpoint
CREATE INDEX `stu_badge_org_pe_act_idx` ON `student_safety_badges` (`organizationId`,`peExemptionLevel`,`isActive`);
CREATE TABLE `classroom_visit_appeals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`observationId` int NOT NULL,
	`teacherUserId` int NOT NULL,
	`disputedCriteriaCodesJson` json NOT NULL,
	`reasonAr` text NOT NULL,
	`supportingEvidenceNoteAr` text,
	`status` enum('pending','under_review','upheld','partially_upheld','dismissed') NOT NULL DEFAULT 'pending',
	`activeLockKey` varchar(64),
	`resolvedByUserId` int,
	`resolutionNoteAr` text,
	`adjustedWeightedScore100` int,
	`resolvedAt` timestamp,
	`slaDueDateIso` varchar(16) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `classroom_visit_appeals_id` PRIMARY KEY(`id`),
	CONSTRAINT `cls_appeal_active_lock_uq` UNIQUE(`activeLockKey`)
);
--> statement-breakpoint
CREATE TABLE `classroom_visit_observations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`teacherUserId` int NOT NULL,
	`observerUserId` int NOT NULL,
	`teacherNameAr` varchar(160) NOT NULL,
	`observerNameAr` varchar(160) NOT NULL,
	`subjectAr` varchar(120) NOT NULL,
	`gradeLabelAr` varchar(120) NOT NULL,
	`lessonTitleAr` varchar(240) NOT NULL,
	`visitDateIso` varchar(16) NOT NULL,
	`periodIndex` int NOT NULL DEFAULT 1,
	`visitType` enum('planned','unannounced','peer','follow_up') NOT NULL DEFAULT 'planned',
	`criteriaScoresJson` json NOT NULL,
	`domainAveragesJson` json NOT NULL,
	`weightedScore100` int NOT NULL DEFAULT 0,
	`performanceTierAr` varchar(64) NOT NULL,
	`strengthsAr` text,
	`improvementAreasAr` text,
	`recommendationsAr` text,
	`status` enum('submitted','acknowledged','appealed','finalized') NOT NULL DEFAULT 'submitted',
	`acknowledgedByTeacherAt` timestamp,
	`teacherAckNoteAr` text,
	`appealDeadlineIso` varchar(16) NOT NULL,
	`verifyCode12` varchar(16) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `classroom_visit_observations_id` PRIMARY KEY(`id`),
	CONSTRAINT `cls_visit_verify_uq` UNIQUE(`verifyCode12`)
);
--> statement-breakpoint
CREATE TABLE `legacy_pdf_audit_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`organizationId` int,
	`sourceKind` enum('pdf_upload','pasted_text') NOT NULL DEFAULT 'pdf_upload',
	`fileNameLabel` varchar(180) NOT NULL,
	`fileSizeBytes` int NOT NULL DEFAULT 0,
	`pageCountEstimate` int NOT NULL DEFAULT 1,
	`extractedCharCount` int NOT NULL DEFAULT 0,
	`readinessScore` int NOT NULL DEFAULT 0,
	`readinessTier` enum('ready','minor_fixes','needs_upgrade','critical_pdpl_risk') NOT NULL DEFAULT 'needs_upgrade',
	`issueCount` int NOT NULL DEFAULT 0,
	`criticalIssueCount` int NOT NULL DEFAULT 0,
	`hasLegacyTerminology` boolean NOT NULL DEFAULT false,
	`hasPdplRisk` boolean NOT NULL DEFAULT false,
	`usedAiEnhancement` boolean NOT NULL DEFAULT false,
	`detectedIssueCodesJson` json NOT NULL,
	`recommendedDocCodesJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `legacy_pdf_audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `parent_absence_excuses` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`packetId` int NOT NULL,
	`studentAliasId` int,
	`studentAliasLabel` varchar(120) NOT NULL,
	`excuseCategory` enum('sick_with_report','family_emergency','official_appointment','other') NOT NULL,
	`absenceDateIso` varchar(16) NOT NULL,
	`guardianName` varchar(160) NOT NULL,
	`guardianNoteAr` text NOT NULL,
	`attachmentMetaJson` json,
	`status` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending',
	`reviewedByUserId` int,
	`reviewNoteAr` text,
	`reviewedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `parent_absence_excuses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `parent_disclosure_packets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`studentAliasId` int,
	`studentAliasLabel` varchar(120) NOT NULL,
	`gradeSectionLabel` varchar(80),
	`toolKind` enum('student_early_dismissal','parent_pledge','behavioral_commitment','textbook_custody','school_trip_consent','parent_meeting_minute','absence_tardiness_notice','certificate_handover','counseling_interview','bus_exit_permit') NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`approvedParentSummaryAr` text NOT NULL,
	`actionDateIso` varchar(16) NOT NULL,
	`actionToken` varchar(96) NOT NULL,
	`verifyCode12` varchar(16) NOT NULL,
	`status` enum('pending','signed','revoked','expired') NOT NULL DEFAULT 'pending',
	`expiresAt` timestamp NOT NULL,
	`signedByName` varchar(160),
	`guardianRelationAr` varchar(60),
	`guardianNoteAr` text,
	`signatureSvg` mediumtext,
	`signatureSvgHash` varchar(64),
	`signedAt` timestamp,
	`revokedAt` timestamp,
	`revokedByUserId` int,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `parent_disclosure_packets_id` PRIMARY KEY(`id`),
	CONSTRAINT `parent_pkt_token_uq` UNIQUE(`actionToken`),
	CONSTRAINT `parent_pkt_verify_uq` UNIQUE(`verifyCode12`)
);
--> statement-breakpoint
CREATE TABLE `reviewer_portal_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`portalKind` enum('etec_evaluator','moe_supervisor') NOT NULL,
	`token` varchar(96) NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`reviewerNameAr` varchar(160),
	`reviewerAffiliationAr` varchar(200),
	`allowedBookletCodesJson` json,
	`status` enum('active','revoked','expired') NOT NULL DEFAULT 'active',
	`expiresAt` timestamp NOT NULL,
	`revokedAt` timestamp,
	`revokedByUserId` int,
	`accessCount` int NOT NULL DEFAULT 0,
	`lastAccessedAt` timestamp,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `reviewer_portal_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `rev_portal_token_uq` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `visit_simulation_runs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`trackKey` enum('public_49','early_childhood_50','private_international_52') NOT NULL DEFAULT 'public_49',
	`overallScore100` int NOT NULL DEFAULT 0,
	`etecLevel` int NOT NULL DEFAULT 1,
	`etecLevelLabelAr` varchar(64) NOT NULL,
	`compliance8Score` int NOT NULL DEFAULT 0,
	`readinessSnapshotJson` json NOT NULL,
	`interviewQaJson` json NOT NULL,
	`redFlagsJson` json NOT NULL,
	`actionPlan7DaysJson` json NOT NULL,
	`aiEngineMode` enum('gemini_2026','deterministic_fallback') NOT NULL DEFAULT 'deterministic_fallback',
	`aiModelUsed` varchar(96),
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `visit_simulation_runs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `classroom_visit_appeals` ADD CONSTRAINT `cls_appeal_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_visit_appeals` ADD CONSTRAINT `cls_appeal_obs_fk` FOREIGN KEY (`observationId`) REFERENCES `classroom_visit_observations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_visit_appeals` ADD CONSTRAINT `cls_appeal_teacher_fk` FOREIGN KEY (`teacherUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_visit_appeals` ADD CONSTRAINT `cls_appeal_resolver_fk` FOREIGN KEY (`resolvedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_visit_observations` ADD CONSTRAINT `cls_visit_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_visit_observations` ADD CONSTRAINT `cls_visit_teacher_fk` FOREIGN KEY (`teacherUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `classroom_visit_observations` ADD CONSTRAINT `cls_visit_observer_fk` FOREIGN KEY (`observerUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `legacy_pdf_audit_logs` ADD CONSTRAINT `legacy_pdf_audit_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `legacy_pdf_audit_logs` ADD CONSTRAINT `legacy_pdf_audit_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_absence_excuses` ADD CONSTRAINT `parent_excuse_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_absence_excuses` ADD CONSTRAINT `parent_excuse_pkt_fk` FOREIGN KEY (`packetId`) REFERENCES `parent_disclosure_packets`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_absence_excuses` ADD CONSTRAINT `parent_excuse_stu_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_absence_excuses` ADD CONSTRAINT `parent_excuse_reviewer_fk` FOREIGN KEY (`reviewedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_disclosure_packets` ADD CONSTRAINT `parent_pkt_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_disclosure_packets` ADD CONSTRAINT `parent_pkt_stu_alias_fk` FOREIGN KEY (`studentAliasId`) REFERENCES `school_student_aliases`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_disclosure_packets` ADD CONSTRAINT `parent_pkt_revoker_fk` FOREIGN KEY (`revokedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `parent_disclosure_packets` ADD CONSTRAINT `parent_pkt_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reviewer_portal_tokens` ADD CONSTRAINT `rev_portal_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reviewer_portal_tokens` ADD CONSTRAINT `rev_portal_revoker_fk` FOREIGN KEY (`revokedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reviewer_portal_tokens` ADD CONSTRAINT `rev_portal_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visit_simulation_runs` ADD CONSTRAINT `visit_sim_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `visit_simulation_runs` ADD CONSTRAINT `visit_sim_creator_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `cls_appeal_org_obs_idx` ON `classroom_visit_appeals` (`organizationId`,`observationId`);--> statement-breakpoint
CREATE INDEX `cls_appeal_org_teacher_idx` ON `classroom_visit_appeals` (`organizationId`,`teacherUserId`);--> statement-breakpoint
CREATE INDEX `cls_visit_org_teacher_date_idx` ON `classroom_visit_observations` (`organizationId`,`teacherUserId`,`visitDateIso`);--> statement-breakpoint
CREATE INDEX `cls_visit_org_observer_idx` ON `classroom_visit_observations` (`organizationId`,`observerUserId`);--> statement-breakpoint
CREATE INDEX `legacy_pdf_audit_user_created_idx` ON `legacy_pdf_audit_logs` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `legacy_pdf_audit_org_created_idx` ON `legacy_pdf_audit_logs` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `parent_excuse_org_status_idx` ON `parent_absence_excuses` (`organizationId`,`status`,`absenceDateIso`);--> statement-breakpoint
CREATE INDEX `parent_excuse_pkt_idx` ON `parent_absence_excuses` (`packetId`);--> statement-breakpoint
CREATE INDEX `parent_pkt_org_status_idx` ON `parent_disclosure_packets` (`organizationId`,`status`,`createdAt`);--> statement-breakpoint
CREATE INDEX `parent_pkt_org_tool_idx` ON `parent_disclosure_packets` (`organizationId`,`toolKind`);--> statement-breakpoint
CREATE INDEX `parent_pkt_student_alias_idx` ON `parent_disclosure_packets` (`studentAliasId`);--> statement-breakpoint
CREATE INDEX `rev_portal_org_kind_stat_idx` ON `reviewer_portal_tokens` (`organizationId`,`portalKind`,`status`);--> statement-breakpoint
CREATE INDEX `visit_sim_org_created_idx` ON `visit_simulation_runs` (`organizationId`,`createdAt`);
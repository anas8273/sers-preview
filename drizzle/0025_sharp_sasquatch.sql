CREATE TABLE `gifted_nominations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`creatorUserId` int NOT NULL,
	`assignmentId` int,
	`linkedProgramWorkItemId` int,
	`opportunityKey` varchar(128) NOT NULL,
	`opportunityTitle` varchar(255) NOT NULL,
	`studentCode` varchar(128) NOT NULL,
	`nominationStatus` enum('nominated','participated','withdrawn_no_show','result_recorded') NOT NULL DEFAULT 'nominated',
	`nominationEventJson` json NOT NULL,
	`participationEventJson` json,
	`resultEventJson` json,
	`carePlanJson` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `gifted_nominations_id` PRIMARY KEY(`id`),
	CONSTRAINT `gifted_nom_org_opp_student_unique` UNIQUE(`organizationId`,`opportunityKey`,`studentCode`)
);
--> statement-breakpoint
CREATE TABLE `specialist_case_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`recordId` int NOT NULL,
	`organizationId` int NOT NULL,
	`actorUserId` int NOT NULL,
	`eventType` varchar(64) NOT NULL,
	`idempotencyKey` varchar(128) NOT NULL,
	`isAiSuggested` boolean NOT NULL DEFAULT false,
	`approvedBySpecialistUserId` int,
	`payloadJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `specialist_case_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `specialist_event_record_idemp_unique` UNIQUE(`recordId`,`idempotencyKey`)
);
--> statement-breakpoint
CREATE TABLE `specialist_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`moduleCode` enum('BEH-CASE','HEALTH-NOTICE','OBS-CHILD','SPED-IEP') NOT NULL,
	`creatorUserId` int NOT NULL,
	`assignedSpecialistUserId` int,
	`assignmentId` int,
	`academicYearId` int,
	`academicTermId` int,
	`workItemId` int,
	`studentAliasCode` varchar(128) NOT NULL,
	`confidentialityLevel` enum('restricted','high_confidential') NOT NULL DEFAULT 'high_confidential',
	`pathway` varchar(64) NOT NULL,
	`status` varchar(48) NOT NULL,
	`accessUserIdsJson` json NOT NULL,
	`payloadJson` json NOT NULL,
	`revision` int NOT NULL DEFAULT 1,
	`deletedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `specialist_records_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `gifted_nominations` ADD CONSTRAINT `gifted_nominations_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `gifted_nominations` ADD CONSTRAINT `gifted_nominations_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `gifted_nominations` ADD CONSTRAINT `gifted_nominations_assignmentId_work_assignments_id_fk` FOREIGN KEY (`assignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `gifted_nominations` ADD CONSTRAINT `gifted_nominations_linkedProgramWorkItemId_work_items_id_fk` FOREIGN KEY (`linkedProgramWorkItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_case_events` ADD CONSTRAINT `specialist_case_events_recordId_specialist_records_id_fk` FOREIGN KEY (`recordId`) REFERENCES `specialist_records`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_case_events` ADD CONSTRAINT `specialist_case_events_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_case_events` ADD CONSTRAINT `specialist_case_events_actorUserId_users_id_fk` FOREIGN KEY (`actorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_case_events` ADD CONSTRAINT `specialist_case_events_approvedBySpecialistUserId_users_id_fk` FOREIGN KEY (`approvedBySpecialistUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_records` ADD CONSTRAINT `specialist_records_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_records` ADD CONSTRAINT `specialist_records_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_records` ADD CONSTRAINT `specialist_records_assignedSpecialistUserId_users_id_fk` FOREIGN KEY (`assignedSpecialistUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_records` ADD CONSTRAINT `specialist_records_assignmentId_work_assignments_id_fk` FOREIGN KEY (`assignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_records` ADD CONSTRAINT `specialist_records_academicYearId_academic_years_id_fk` FOREIGN KEY (`academicYearId`) REFERENCES `academic_years`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_records` ADD CONSTRAINT `specialist_records_academicTermId_academic_terms_id_fk` FOREIGN KEY (`academicTermId`) REFERENCES `academic_terms`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `specialist_records` ADD CONSTRAINT `specialist_records_workItemId_work_items_id_fk` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `gifted_nom_linked_work_idx` ON `gifted_nominations` (`linkedProgramWorkItemId`);--> statement-breakpoint
CREATE INDEX `gifted_nom_org_opp_idx` ON `gifted_nominations` (`organizationId`,`opportunityKey`);--> statement-breakpoint
CREATE INDEX `specialist_event_org_record_idx` ON `specialist_case_events` (`organizationId`,`recordId`);--> statement-breakpoint
CREATE INDEX `specialist_rec_org_mod_status_idx` ON `specialist_records` (`organizationId`,`moduleCode`,`status`);--> statement-breakpoint
CREATE INDEX `specialist_rec_org_assigned_idx` ON `specialist_records` (`organizationId`,`assignedSpecialistUserId`);--> statement-breakpoint
CREATE INDEX `specialist_rec_org_student_idx` ON `specialist_records` (`organizationId`,`moduleCode`,`studentAliasCode`);--> statement-breakpoint
CREATE INDEX `specialist_rec_work_item_idx` ON `specialist_records` (`workItemId`);
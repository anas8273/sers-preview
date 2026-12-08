CREATE TABLE `school_module_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`moduleCode` varchar(32) NOT NULL,
	`ownerType` enum('personal','organization') NOT NULL,
	`ownerUserId` int,
	`organizationId` int,
	`creatorUserId` int NOT NULL,
	`assigneeUserId` int,
	`assignmentId` int,
	`academicYearId` int,
	`academicTermId` int,
	`workItemId` int,
	`title` varchar(255) NOT NULL,
	`status` varchar(48) NOT NULL,
	`dueDate` timestamp,
	`linkedSourceCode` varchar(32),
	`linkedSourceRef` varchar(128),
	`revision` int NOT NULL DEFAULT 1,
	`payloadJson` json NOT NULL,
	`deletedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `school_module_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `school_module_records_owner_check` CHECK((
        (`school_module_records`.`ownerType` = 'personal' AND `school_module_records`.`ownerUserId` IS NOT NULL AND `school_module_records`.`organizationId` IS NULL)
        OR
        (`school_module_records`.`ownerType` = 'organization' AND `school_module_records`.`organizationId` IS NOT NULL AND `school_module_records`.`ownerUserId` IS NULL)
      ))
);
--> statement-breakpoint
CREATE TABLE `wait_duty_executions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`dutyId` int NOT NULL,
	`organizationId` int NOT NULL,
	`submittedByUserId` int NOT NULL,
	`idempotencyKey` varchar(128) NOT NULL,
	`activityTitle` varchar(255) NOT NULL,
	`summary` text NOT NULL,
	`notes` text,
	`assetId` int,
	`reportId` int,
	`responseReceiptJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `wait_duty_executions_id` PRIMARY KEY(`id`),
	CONSTRAINT `wait_duty_exec_duty_idempotency_unique` UNIQUE(`dutyId`,`idempotencyKey`)
);
--> statement-breakpoint
CREATE TABLE `wait_duty_records` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`academicYearId` int,
	`academicTermId` int,
	`deputyAssignmentId` int,
	`teacherAssignmentId` int,
	`assignedByUserId` int NOT NULL,
	`teacherUserId` int NOT NULL,
	`dutyType` enum('wait_period','daily_supervision') NOT NULL DEFAULT 'wait_period',
	`dutyDate` varchar(32) NOT NULL,
	`periodSlot` varchar(64) NOT NULL,
	`classroom` varchar(120) NOT NULL,
	`absentTeacherLabel` varchar(120),
	`status` enum('assigned','submitted','acknowledged') NOT NULL DEFAULT 'assigned',
	`idempotencyKey` varchar(128) NOT NULL,
	`executionReportJson` json,
	`evidenceAssetId` int,
	`workItemId` int,
	`acknowledgedByUserId` int,
	`acknowledgedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `wait_duty_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `wait_duty_org_teacher_slot_unique` UNIQUE(`organizationId`,`dutyDate`,`periodSlot`,`teacherUserId`),
	CONSTRAINT `wait_duty_org_room_slot_unique` UNIQUE(`organizationId`,`dutyDate`,`periodSlot`,`classroom`),
	CONSTRAINT `wait_duty_org_idempotency_unique` UNIQUE(`organizationId`,`idempotencyKey`)
);
--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_ownerUserId_users_id_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_creatorUserId_users_id_fk` FOREIGN KEY (`creatorUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_assigneeUserId_users_id_fk` FOREIGN KEY (`assigneeUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_assignmentId_work_assignments_id_fk` FOREIGN KEY (`assignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_academicYearId_academic_years_id_fk` FOREIGN KEY (`academicYearId`) REFERENCES `academic_years`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_academicTermId_academic_terms_id_fk` FOREIGN KEY (`academicTermId`) REFERENCES `academic_terms`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_module_records` ADD CONSTRAINT `school_module_records_workItemId_work_items_id_fk` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_executions` ADD CONSTRAINT `wait_duty_executions_dutyId_wait_duty_records_id_fk` FOREIGN KEY (`dutyId`) REFERENCES `wait_duty_records`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_executions` ADD CONSTRAINT `wait_duty_executions_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_executions` ADD CONSTRAINT `wait_duty_executions_submittedByUserId_users_id_fk` FOREIGN KEY (`submittedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_executions` ADD CONSTRAINT `wait_duty_executions_assetId_assets_id_fk` FOREIGN KEY (`assetId`) REFERENCES `assets`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_executions` ADD CONSTRAINT `wait_duty_executions_reportId_work_items_id_fk` FOREIGN KEY (`reportId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_organizationId_organizations_id_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_academicYearId_academic_years_id_fk` FOREIGN KEY (`academicYearId`) REFERENCES `academic_years`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_academicTermId_academic_terms_id_fk` FOREIGN KEY (`academicTermId`) REFERENCES `academic_terms`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_deputyAssignmentId_work_assignments_id_fk` FOREIGN KEY (`deputyAssignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_teacherAssignmentId_work_assignments_id_fk` FOREIGN KEY (`teacherAssignmentId`) REFERENCES `work_assignments`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_assignedByUserId_users_id_fk` FOREIGN KEY (`assignedByUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_teacherUserId_users_id_fk` FOREIGN KEY (`teacherUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_evidenceAssetId_assets_id_fk` FOREIGN KEY (`evidenceAssetId`) REFERENCES `assets`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_workItemId_work_items_id_fk` FOREIGN KEY (`workItemId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `wait_duty_records` ADD CONSTRAINT `wait_duty_records_acknowledgedByUserId_users_id_fk` FOREIGN KEY (`acknowledgedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `school_module_org_code_status_idx` ON `school_module_records` (`organizationId`,`moduleCode`,`status`);--> statement-breakpoint
CREATE INDEX `school_module_assignee_status_due_idx` ON `school_module_records` (`assigneeUserId`,`status`,`dueDate`);--> statement-breakpoint
CREATE INDEX `school_module_work_item_idx` ON `school_module_records` (`workItemId`);--> statement-breakpoint
CREATE INDEX `wait_duty_exec_org_duty_idx` ON `wait_duty_executions` (`organizationId`,`dutyId`);--> statement-breakpoint
CREATE INDEX `wait_duty_org_teacher_date_idx` ON `wait_duty_records` (`organizationId`,`teacherUserId`,`dutyDate`);
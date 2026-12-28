CREATE TABLE `data_lifecycle_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`kind` enum('account_deletion') NOT NULL,
	`status` enum('pending','cancelled','completed') NOT NULL DEFAULT 'pending',
	`activeUserKey` int,
	`reAuthMethod` varchar(32) NOT NULL,
	`reasonCode` varchar(64),
	`requestedAt` timestamp NOT NULL DEFAULT (now()),
	`scheduledPurgeAt` timestamp NOT NULL,
	`cancelledAt` timestamp,
	`completedAt` timestamp,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `data_lifecycle_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `dlr_active_user_uq` UNIQUE(`activeUserKey`)
);
--> statement-breakpoint
CREATE TABLE `school_quotes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`quoteNumber` varchar(32) NOT NULL,
	`verifyCode12` varchar(12) NOT NULL,
	`schoolName` varchar(160) NOT NULL,
	`educationDepartment` varchar(120),
	`stage` enum('kindergarten','primary','intermediate','secondary','complex') NOT NULL,
	`studentCount` int NOT NULL,
	`teacherCount` int NOT NULL,
	`planId` varchar(48) NOT NULL,
	`planNameAr` varchar(120) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`totalHalalas` int NOT NULL,
	`netHalalas` int NOT NULL,
	`vatHalalas` int NOT NULL,
	`contactName` varchar(120),
	`contactEmail` varchar(320),
	`requestedByUserId` int,
	`requesterIpHash` varchar(64),
	`issuedAt` timestamp NOT NULL DEFAULT (now()),
	`validUntil` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `school_quotes_id` PRIMARY KEY(`id`),
	CONSTRAINT `school_quotes_number_uq` UNIQUE(`quoteNumber`),
	CONSTRAINT `school_quotes_code12_uq` UNIQUE(`verifyCode12`)
);
--> statement-breakpoint
ALTER TABLE `data_lifecycle_requests` ADD CONSTRAINT `dlr_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `school_quotes` ADD CONSTRAINT `school_quotes_user_fk` FOREIGN KEY (`requestedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `dlr_user_requested_idx` ON `data_lifecycle_requests` (`userId`,`requestedAt`);--> statement-breakpoint
CREATE INDEX `dlr_status_purge_idx` ON `data_lifecycle_requests` (`status`,`scheduledPurgeAt`);--> statement-breakpoint
CREATE INDEX `school_quotes_requester_idx` ON `school_quotes` (`requestedByUserId`,`createdAt`);
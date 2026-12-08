CREATE TABLE `auth_local_credentials` (
	`userId` int NOT NULL,
	`emailNormalized` varchar(320) NOT NULL,
	`passwordHash` varchar(256) NOT NULL,
	`failedAttempts` int NOT NULL DEFAULT 0,
	`lockedUntil` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `auth_local_credentials_userId` PRIMARY KEY(`userId`),
	CONSTRAINT `auth_local_credentials_emailNormalized_unique` UNIQUE(`emailNormalized`)
);
--> statement-breakpoint
ALTER TABLE `auth_local_credentials` ADD CONSTRAINT `auth_local_credentials_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `auth_local_email_idx` ON `auth_local_credentials` (`emailNormalized`);
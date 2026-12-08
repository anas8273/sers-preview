CREATE TABLE IF NOT EXISTS `auth_local_credentials` (
	`userId` int NOT NULL,
	`emailNormalized` varchar(320) NOT NULL,
	`passwordHash` varchar(256) NOT NULL,
	`failedAttempts` int NOT NULL DEFAULT 0,
	`lockedUntil` timestamp NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `auth_local_credentials_userId` PRIMARY KEY(`userId`),
	CONSTRAINT `auth_local_credentials_emailNormalized_unique` UNIQUE(`emailNormalized`),
	CONSTRAINT `auth_local_credentials_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `auth_local_email_idx` ON `auth_local_credentials` (`emailNormalized`);

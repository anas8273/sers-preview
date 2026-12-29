CREATE TABLE `companion_device_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`organizationId` int,
	`deviceLabelAr` varchar(120) NOT NULL,
	`browserFamily` enum('chrome','edge','orion_ios','safari') NOT NULL,
	`tokenPrefix` varchar(20) NOT NULL,
	`tokenHash` varchar(128) NOT NULL,
	`scopesJson` json NOT NULL,
	`privacyMode` enum('aggregates_only','tokenized_local') NOT NULL DEFAULT 'aggregates_only',
	`lastUsedAt` timestamp,
	`expiresAt` timestamp NOT NULL,
	`revokedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `companion_device_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `companion_tokens_hash_uq` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `companion_selector_packs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`version` varchar(32) NOT NULL,
	`manifestJson` json NOT NULL,
	`signatureHex` varchar(128) NOT NULL,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `companion_selector_packs_id` PRIMARY KEY(`id`),
	CONSTRAINT `companion_packs_version_uq` UNIQUE(`version`)
);
--> statement-breakpoint
CREATE TABLE `companion_sync_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tokenId` int,
	`userId` int NOT NULL,
	`organizationId` int,
	`portal` enum('noor','madrasati','hadori','faris') NOT NULL,
	`actionKind` enum('evidence_capture','kpi_sync','hadori_attendance','assisted_prefill_audit','canary_telemetry') NOT NULL,
	`schoolMinistryCode` varchar(32),
	`itemCount` int NOT NULL DEFAULT 0,
	`piiRedactedCount` int NOT NULL DEFAULT 0,
	`evidenceAssetId` int,
	`idempotencyKey` varchar(128) NOT NULL,
	`status` enum('accepted','deduplicated','rejected_pii','circuit_breaker_tripped') NOT NULL,
	`summaryAr` varchar(255) NOT NULL,
	`payloadSummaryJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `companion_sync_logs_id` PRIMARY KEY(`id`),
	CONSTRAINT `companion_logs_idem_uq` UNIQUE(`idempotencyKey`)
);
--> statement-breakpoint
ALTER TABLE `companion_device_tokens` ADD CONSTRAINT `companion_tokens_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `companion_device_tokens` ADD CONSTRAINT `companion_tokens_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `companion_sync_logs` ADD CONSTRAINT `companion_logs_token_fk` FOREIGN KEY (`tokenId`) REFERENCES `companion_device_tokens`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `companion_sync_logs` ADD CONSTRAINT `companion_logs_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `companion_sync_logs` ADD CONSTRAINT `companion_logs_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `companion_sync_logs` ADD CONSTRAINT `companion_logs_asset_fk` FOREIGN KEY (`evidenceAssetId`) REFERENCES `assets`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `companion_tokens_user_revoked_idx` ON `companion_device_tokens` (`userId`,`revokedAt`,`createdAt`);--> statement-breakpoint
CREATE INDEX `companion_tokens_org_idx` ON `companion_device_tokens` (`organizationId`);--> statement-breakpoint
CREATE INDEX `companion_packs_active_idx` ON `companion_selector_packs` (`isActive`,`createdAt`);--> statement-breakpoint
CREATE INDEX `companion_logs_user_org_cr_idx` ON `companion_sync_logs` (`userId`,`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `companion_logs_portal_status_idx` ON `companion_sync_logs` (`portal`,`status`,`createdAt`);--> statement-breakpoint
CREATE INDEX `companion_logs_token_idx` ON `companion_sync_logs` (`tokenId`);--> statement-breakpoint
CREATE INDEX `companion_logs_asset_idx` ON `companion_sync_logs` (`evidenceAssetId`);
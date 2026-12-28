CREATE TABLE `sers_3d_asset_audits` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sceneId` int,
	`ownerUserId` int NOT NULL,
	`organizationId` int,
	`fileName` varchar(255) NOT NULL,
	`rawBytes` int NOT NULL,
	`optimizedBytes` int,
	`triangleCount` int NOT NULL,
	`maxTexturePx` int NOT NULL,
	`compressionCodec` enum('meshopt','draco','procedural','uncompressed') NOT NULL,
	`gatePassed` boolean NOT NULL DEFAULT false,
	`gateDiagnosticsJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sers_3d_asset_audits_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sers_3d_scenes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerUserId` int NOT NULL,
	`organizationId` int,
	`modelCatalogId` varchar(80) NOT NULL,
	`titleAr` varchar(200) NOT NULL,
	`subject` enum('biology','chemistry','physics','astronomy','earth_science','geometry') NOT NULL,
	`gradeBandAr` varchar(120) NOT NULL,
	`customHotspotsJson` json NOT NULL,
	`assetFormat` enum('procedural','glb_optimized','gltf_optimized') NOT NULL DEFAULT 'procedural',
	`assetBytes` int NOT NULL DEFAULT 0,
	`triangleCount` int NOT NULL DEFAULT 0,
	`maxTexturePx` int NOT NULL DEFAULT 1024,
	`compressionCodec` enum('meshopt','draco','procedural','uncompressed') NOT NULL DEFAULT 'procedural',
	`defaultQualityTier` enum('tier3_full_3d','tier2_lite_3d','tier1_interactive_svg','tier0_static_print') NOT NULL DEFAULT 'tier2_lite_3d',
	`projectorModeDefault` boolean NOT NULL DEFAULT false,
	`offlinePackReady` boolean NOT NULL DEFAULT true,
	`status` enum('draft','teacher_approved','classroom_ready') NOT NULL DEFAULT 'draft',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sers_3d_scenes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sers_3d_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sceneId` int NOT NULL,
	`ownerUserId` int NOT NULL,
	`organizationId` int,
	`qualityTierUsed` enum('tier3_full_3d','tier2_lite_3d','tier1_interactive_svg','tier0_static_print') NOT NULL DEFAULT 'tier2_lite_3d',
	`contextLossCount` int NOT NULL DEFAULT 0,
	`lastRecoveryMs` int,
	`projectorModeUsed` boolean NOT NULL DEFAULT false,
	`hotspotsInspectedCount` int NOT NULL DEFAULT 0,
	`explodedViewUsed` boolean NOT NULL DEFAULT false,
	`exitTicketResponsesCount` int NOT NULL DEFAULT 0,
	`exitTicketAvgScorePct` int NOT NULL DEFAULT 0,
	`durationSeconds` int NOT NULL DEFAULT 0,
	`startedAt` timestamp NOT NULL DEFAULT (now()),
	`endedAt` timestamp,
	`evidenceAssetId` int,
	`evidenceWorkId` int,
	`status` enum('active','completed','documented') NOT NULL DEFAULT 'active',
	CONSTRAINT `sers_3d_sessions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `sers_3d_asset_audits` ADD CONSTRAINT `sers_3d_audits_scene_fk` FOREIGN KEY (`sceneId`) REFERENCES `sers_3d_scenes`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_asset_audits` ADD CONSTRAINT `sers_3d_audits_owner_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_asset_audits` ADD CONSTRAINT `sers_3d_audits_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_scenes` ADD CONSTRAINT `sers_3d_scenes_owner_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_scenes` ADD CONSTRAINT `sers_3d_scenes_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_sessions` ADD CONSTRAINT `sers_3d_sessions_scene_fk` FOREIGN KEY (`sceneId`) REFERENCES `sers_3d_scenes`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_sessions` ADD CONSTRAINT `sers_3d_sessions_owner_fk` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_sessions` ADD CONSTRAINT `sers_3d_sessions_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_sessions` ADD CONSTRAINT `sers_3d_sessions_asset_fk` FOREIGN KEY (`evidenceAssetId`) REFERENCES `assets`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sers_3d_sessions` ADD CONSTRAINT `sers_3d_sessions_work_fk` FOREIGN KEY (`evidenceWorkId`) REFERENCES `work_items`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `sers_3d_audits_owner_org_cr_idx` ON `sers_3d_asset_audits` (`ownerUserId`,`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `sers_3d_audits_scene_cr_idx` ON `sers_3d_asset_audits` (`sceneId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `sers_3d_scenes_owner_org_upd_idx` ON `sers_3d_scenes` (`ownerUserId`,`organizationId`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `sers_3d_scenes_org_subj_stat_idx` ON `sers_3d_scenes` (`organizationId`,`subject`,`status`);--> statement-breakpoint
CREATE INDEX `sers_3d_sessions_scene_started_idx` ON `sers_3d_sessions` (`sceneId`,`startedAt`);--> statement-breakpoint
CREATE INDEX `sers_3d_sessions_owner_org_stat_idx` ON `sers_3d_sessions` (`ownerUserId`,`organizationId`,`status`);
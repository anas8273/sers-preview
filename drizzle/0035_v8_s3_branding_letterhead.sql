ALTER TABLE `users` ADD `signatureAssetId` int;--> statement-breakpoint
ALTER TABLE `users` ADD `signatureDataUrl` mediumtext;--> statement-breakpoint
ALTER TABLE `users` ADD `preferredVisualThemeId` varchar(64);--> statement-breakpoint
ALTER TABLE `users` ADD `preferredNumeralMode` enum('arabic_indic','western');--> statement-breakpoint
ALTER TABLE `organizations` ADD `letterheadHeaderJson` json;--> statement-breakpoint
ALTER TABLE `organizations` ADD `transparentStampAssetId` int;--> statement-breakpoint
ALTER TABLE `organizations` ADD `defaultVisualThemeId` varchar(64);--> statement-breakpoint
ALTER TABLE `organizations` ADD `defaultNumeralMode` enum('arabic_indic','western');
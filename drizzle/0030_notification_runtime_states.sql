CREATE TABLE IF NOT EXISTS `notification_runtime_states` (
	`stateKey` varchar(191) NOT NULL,
	`category` enum('preference','snooze','reminder','cancelled_target') NOT NULL,
	`userId` int,
	`payloadJson` json NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `notification_runtime_states_stateKey` PRIMARY KEY(`stateKey`)
);
--> statement-breakpoint
CREATE INDEX `notif_runtime_cat_user_idx` ON `notification_runtime_states` (`category`,`userId`);

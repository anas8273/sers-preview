CREATE TABLE `school_executive_hub_states` (
	`id` int AUTO_INCREMENT NOT NULL,
	`scopeKey` varchar(96) NOT NULL,
	`organizationId` int,
	`updatedByUserId` int NOT NULL,
	`stateJson` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `school_executive_hub_states_id` PRIMARY KEY(`id`),
	CONSTRAINT `school_executive_hub_states_scopeKey_unique` UNIQUE(`scopeKey`)
);
--> statement-breakpoint
CREATE INDEX `school_hub_state_org_idx` ON `school_executive_hub_states` (`organizationId`);
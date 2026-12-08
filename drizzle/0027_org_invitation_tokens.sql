CREATE TABLE `organization_invitation_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`membershipId` int NOT NULL,
	`targetUserId` int NOT NULL,
	`token` varchar(128) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`consumedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `organization_invitation_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `org_inv_tok_unique` UNIQUE(`token`)
);
--> statement-breakpoint
ALTER TABLE `organization_invitation_tokens` ADD CONSTRAINT `org_inv_tok_org_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `organization_invitation_tokens` ADD CONSTRAINT `org_inv_tok_mem_fk` FOREIGN KEY (`membershipId`) REFERENCES `memberships`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `organization_invitation_tokens` ADD CONSTRAINT `org_inv_tok_usr_fk` FOREIGN KEY (`targetUserId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `org_inv_tok_org_user_idx` ON `organization_invitation_tokens` (`organizationId`,`targetUserId`);
CREATE TABLE `compliance_attestations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL DEFAULT 0,
	`controlId` varchar(64) NOT NULL,
	`pillar` enum('sdaia_pdpl','nca_ecc','saip_moe') NOT NULL,
	`status` enum('verified','in_review','pending_external') NOT NULL,
	`evidenceRef` varchar(255) NOT NULL,
	`notesAr` text,
	`updatedByUserId` int,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `compliance_attestations_id` PRIMARY KEY(`id`),
	CONSTRAINT `compliance_att_org_ctrl_uq` UNIQUE(`organizationId`,`controlId`)
);
--> statement-breakpoint
CREATE TABLE `user_passkeys` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`credentialId` varchar(255) NOT NULL,
	`publicKeySpkiPem` text NOT NULL,
	`coseAlgorithm` int NOT NULL DEFAULT -7,
	`signCount` int NOT NULL DEFAULT 0,
	`transportsJson` json NOT NULL,
	`deviceLabelAr` varchar(120) NOT NULL,
	`aaguid` varchar(64),
	`backedUp` boolean NOT NULL DEFAULT false,
	`lastUsedAt` timestamp,
	`revokedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `user_passkeys_id` PRIMARY KEY(`id`),
	CONSTRAINT `user_passkeys_cred_uq` UNIQUE(`credentialId`)
);
--> statement-breakpoint
CREATE TABLE `webauthn_challenges` (
	`id` int AUTO_INCREMENT NOT NULL,
	`challenge` varchar(128) NOT NULL,
	`userId` int,
	`emailNormalized` varchar(320),
	`purpose` enum('registration','authentication') NOT NULL,
	`rpId` varchar(255) NOT NULL,
	`origin` varchar(255) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`consumedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `webauthn_challenges_id` PRIMARY KEY(`id`),
	CONSTRAINT `webauthn_challenges_ch_uq` UNIQUE(`challenge`)
);
--> statement-breakpoint
ALTER TABLE `compliance_attestations` ADD CONSTRAINT `compliance_att_user_fk` FOREIGN KEY (`updatedByUserId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_passkeys` ADD CONSTRAINT `user_passkeys_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `webauthn_challenges` ADD CONSTRAINT `webauthn_challenges_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `compliance_att_org_pillar_idx` ON `compliance_attestations` (`organizationId`,`pillar`,`status`);--> statement-breakpoint
CREATE INDEX `user_passkeys_user_revoked_idx` ON `user_passkeys` (`userId`,`revokedAt`,`createdAt`);--> statement-breakpoint
CREATE INDEX `webauthn_challenges_user_purpose_idx` ON `webauthn_challenges` (`userId`,`purpose`,`expiresAt`);--> statement-breakpoint
CREATE INDEX `webauthn_challenges_exp_cons_idx` ON `webauthn_challenges` (`expiresAt`,`consumedAt`);
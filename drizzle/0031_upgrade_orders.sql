CREATE TABLE IF NOT EXISTS `upgrade_orders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orderId` varchar(64) NOT NULL,
	`orderRef` varchar(64) NOT NULL,
	`customerId` varchar(128) NOT NULL,
	`schoolContext` varchar(255) NOT NULL,
	`track` enum('pdf_design','hybrid_google_sites') NOT NULL,
	`designId` varchar(64),
	`templateLabel` varchar(255) NOT NULL,
	`status` varchar(64) NOT NULL,
	`assignedStaffId` varchar(128),
	`recordJson` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `upgrade_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `upgrade_orders_order_id_unique` UNIQUE(`orderId`),
	CONSTRAINT `upgrade_orders_order_ref_unique` UNIQUE(`orderRef`)
);
--> statement-breakpoint
CREATE INDEX `upgrade_orders_customer_idx` ON `upgrade_orders` (`customerId`);
--> statement-breakpoint
CREATE INDEX `upgrade_orders_status_idx` ON `upgrade_orders` (`status`);

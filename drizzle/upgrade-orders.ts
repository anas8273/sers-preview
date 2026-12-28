import { index, int, json, mysqlEnum, mysqlTable, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";
import type { UpgradeOrderRecord } from "../server/upgrade-service";

/**
 * Persistent MySQL storage for P8.2/P8.3 Upgrade Designs & Electronic Order Service (A33/A34/V12/J6).
 * Standalone schema module ready to be re-exported from `drizzle/schema.ts` during router/schema wiring.
 */
export const upgradeOrders = mysqlTable(
  "upgrade_orders",
  {
    id: int("id").autoincrement().primaryKey(),
    orderId: varchar("orderId", { length: 64 }).notNull(),
    orderRef: varchar("orderRef", { length: 64 }).notNull(),
    customerId: varchar("customerId", { length: 128 }).notNull(),
    schoolContext: varchar("schoolContext", { length: 255 }).notNull(),
    track: mysqlEnum("track", ["pdf_design", "hybrid_google_sites"]).notNull(),
    designId: varchar("designId", { length: 64 }),
    templateLabel: varchar("templateLabel", { length: 255 }).notNull(),
    status: varchar("status", { length: 64 }).notNull(),
    assignedStaffId: varchar("assignedStaffId", { length: 128 }),
    recordJson: json("recordJson").$type<UpgradeOrderRecord>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orderIdUnique: uniqueIndex("upgrade_orders_order_id_unique").on(table.orderId),
    orderRefUnique: uniqueIndex("upgrade_orders_order_ref_unique").on(table.orderRef),
    customerStatusCreatedIdx: index("upgrade_orders_customer_status_created_idx").on(
      table.customerId,
      table.status,
      table.createdAt,
    ),
    statusUpdatedIdx: index("upgrade_orders_status_updated_idx").on(table.status, table.updatedAt),
  }),
);

export type UpgradeOrderRow = typeof upgradeOrders.$inferSelect;
export type InsertUpgradeOrderRow = typeof upgradeOrders.$inferInsert;

export const UPGRADE_ORDERS_CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS upgrade_orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  orderId VARCHAR(64) NOT NULL,
  orderRef VARCHAR(64) NOT NULL,
  customerId VARCHAR(128) NOT NULL,
  schoolContext VARCHAR(255) NOT NULL,
  track ENUM('pdf_design', 'hybrid_google_sites') NOT NULL,
  designId VARCHAR(64) NULL,
  templateLabel VARCHAR(255) NOT NULL,
  status VARCHAR(64) NOT NULL,
  assignedStaffId VARCHAR(128) NULL,
  recordJson JSON NOT NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY upgrade_orders_order_id_unique (orderId),
  UNIQUE KEY upgrade_orders_order_ref_unique (orderRef),
  KEY upgrade_orders_customer_idx (customerId),
  KEY upgrade_orders_status_idx (status),
  KEY upgrade_orders_customer_status_created_idx (customerId, status, createdAt),
  KEY upgrade_orders_status_updated_idx (status, updatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`.trim();

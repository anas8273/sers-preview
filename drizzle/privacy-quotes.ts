import {
  foreignKey,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { users } from "./schema";

// ─── v8.0-S5: PDPL Data Lifecycle Requests (S-06 — Account Deletion Grace) ────
// One active (pending) deletion request per user is enforced by `activeUserKey`:
// it equals `userId` while pending and becomes NULL once cancelled/completed
// (MySQL unique indexes allow multiple NULLs).
export const DATA_LIFECYCLE_REQUEST_KINDS = ["account_deletion"] as const;
export const DATA_LIFECYCLE_REQUEST_STATUSES = [
  "pending",
  "cancelled",
  "completed",
] as const;

export const dataLifecycleRequests = mysqlTable(
  "data_lifecycle_requests",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    kind: mysqlEnum("kind", DATA_LIFECYCLE_REQUEST_KINDS).notNull(),
    status: mysqlEnum("status", DATA_LIFECYCLE_REQUEST_STATUSES)
      .default("pending")
      .notNull(),
    activeUserKey: int("activeUserKey"),
    reAuthMethod: varchar("reAuthMethod", { length: 32 }).notNull(),
    reasonCode: varchar("reasonCode", { length: 64 }),
    requestedAt: timestamp("requestedAt").defaultNow().notNull(),
    scheduledPurgeAt: timestamp("scheduledPurgeAt").notNull(),
    cancelledAt: timestamp("cancelledAt"),
    completedAt: timestamp("completedAt"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    activeUserUnique: uniqueIndex("dlr_active_user_uq").on(table.activeUserKey),
    userRequestedIdx: index("dlr_user_requested_idx").on(table.userId, table.requestedAt),
    statusPurgeIdx: index("dlr_status_purge_idx").on(table.status, table.scheduledPurgeAt),
    userFk: foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "dlr_user_fk",
    }).onDelete("cascade"),
  }),
);

export type DataLifecycleRequest = typeof dataLifecycleRequests.$inferSelect;
export type InsertDataLifecycleRequest = typeof dataLifecycleRequests.$inferInsert;

// ─── v8.0-S5: Instant Official School Quotes (KS-05 / C-10) ───────────────────
// Amounts are stored in halalas (integer) — prices are VAT-inclusive (15%).
export const SCHOOL_QUOTE_STAGES = [
  "kindergarten",
  "primary",
  "intermediate",
  "secondary",
  "complex",
] as const;

export const schoolQuotes = mysqlTable(
  "school_quotes",
  {
    id: int("id").autoincrement().primaryKey(),
    quoteNumber: varchar("quoteNumber", { length: 32 }).notNull(),
    verifyCode12: varchar("verifyCode12", { length: 12 }).notNull(),
    schoolName: varchar("schoolName", { length: 160 }).notNull(),
    educationDepartment: varchar("educationDepartment", { length: 120 }),
    stage: mysqlEnum("stage", SCHOOL_QUOTE_STAGES).notNull(),
    studentCount: int("studentCount").notNull(),
    teacherCount: int("teacherCount").notNull(),
    planId: varchar("planId", { length: 48 }).notNull(),
    planNameAr: varchar("planNameAr", { length: 120 }).notNull(),
    quantity: int("quantity").default(1).notNull(),
    totalHalalas: int("totalHalalas").notNull(),
    netHalalas: int("netHalalas").notNull(),
    vatHalalas: int("vatHalalas").notNull(),
    contactName: varchar("contactName", { length: 120 }),
    contactEmail: varchar("contactEmail", { length: 320 }),
    requestedByUserId: int("requestedByUserId"),
    requesterIpHash: varchar("requesterIpHash", { length: 64 }),
    issuedAt: timestamp("issuedAt").defaultNow().notNull(),
    validUntil: timestamp("validUntil").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    quoteNumberUnique: uniqueIndex("school_quotes_number_uq").on(table.quoteNumber),
    verifyCodeUnique: uniqueIndex("school_quotes_code12_uq").on(table.verifyCode12),
    requesterIdx: index("school_quotes_requester_idx").on(table.requestedByUserId, table.createdAt),
    requestedByFk: foreignKey({
      columns: [table.requestedByUserId],
      foreignColumns: [users.id],
      name: "school_quotes_user_fk",
    }).onDelete("set null"),
  }),
);

export type SchoolQuote = typeof schoolQuotes.$inferSelect;
export type InsertSchoolQuote = typeof schoolQuotes.$inferInsert;

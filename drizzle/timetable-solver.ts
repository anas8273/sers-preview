import {
  boolean,
  double,
  foreignKey,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";
import {
  ACTIVITY_SCHEDULE_MODES,
  CARE_CARD_PRIORITY_LEVELS,
  SOLVER_RUN_KINDS,
  type DayPeriodCoord,
  type MidTermChangedSlotDiff,
  type MidTermChangeKind,
  type PlcScheduledSlot,
  type SaudiHsTrackCode,
  type SolvedTimetableSlot,
  type SolverConstraintAuditItem,
  type SolverFloorMetrics,
  type SolveTimetableInput,
} from "../shared/hs-tracks-solver-contracts";
import type { TimetableFairnessReport } from "../shared/sch-timing-contracts";
import { organizations } from "./domain-core";
import { timingTimetables } from "./sch-timing";
import { users } from "./schema";

export const TIMING_SOLVER_RUN_KINDS = SOLVER_RUN_KINDS;
export type TimingSolverRunKind = (typeof TIMING_SOLVER_RUN_KINDS)[number];

export const TIMING_SOLVER_ACTIVITY_MODES = ACTIVITY_SCHEDULE_MODES;
export type TimingSolverActivityMode =
  (typeof TIMING_SOLVER_ACTIVITY_MODES)[number];

export const TIMING_CARE_CARD_PRIORITIES = CARE_CARD_PRIORITY_LEVELS;
export type TimingCareCardPriority =
  (typeof TIMING_CARE_CARD_PRIORITIES)[number];

export interface SolverRunInputSummary {
  readonly daysPerWeek: number;
  readonly periodsPerDay: number;
  readonly classCount: number;
  readonly teacherCount: number;
  readonly roomCount: number;
  readonly lessonCount: number;
  readonly careCardsAppliedCount: number;
  readonly plcGroupsCount: number;
  readonly activitySlot: DayPeriodCoord | null;
  readonly seed: number;
  readonly executedInWorker?: boolean;
  /** Stored snapshot of problem inputs so Kempe swaps & mid-term repairs can reload seamlessly. */
  readonly problemSnapshot?: SolveTimetableInput;
  readonly plcSlots?: readonly PlcScheduledSlot[];
  readonly fairnessReport?: TimetableFairnessReport;
  readonly floorMetrics?: SolverFloorMetrics;
  readonly constraintAudit?: readonly SolverConstraintAuditItem[];
  readonly diagnosticsAr?: readonly string[];
}

export interface SolverRunDiffSummary {
  readonly baseRunId?: number | null;
  readonly baseTimetableId?: number | null;
  readonly changeKind?: MidTermChangeKind;
  readonly totalBaseSlots: number;
  readonly unchangedSlotsCount: number;
  readonly changedSlotsCount: number;
  readonly preserveRatioPct: number;
  readonly beforeFairnessScore100?: number;
  readonly afterFairnessScore100?: number;
  readonly affectedTeacherKeys: readonly string[];
  readonly affectedClassKeys: readonly string[];
  readonly changedSlots: readonly MidTermChangedSlotDiff[];
  readonly summaryAr: string;
}

// ─── 1. timing_solver_runs ───────────────────────────────────────────────────

export const timingSolverRuns = mysqlTable(
  "timing_solver_runs",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    titleAr: varchar("titleAr", { length: 200 }).notNull(),
    runKind: mysqlEnum("runKind", TIMING_SOLVER_RUN_KINDS)
      .default("generate")
      .notNull(),
    activityMode: mysqlEnum("activityMode", TIMING_SOLVER_ACTIVITY_MODES)
      .default("with_activity")
      .notNull(),
    tracksJson: json("tracksJson").$type<SaudiHsTrackCode[]>().notNull(),
    fairnessScore100: int("fairnessScore100").default(0).notNull(),
    hardConflictsCount: int("hardConflictsCount").default(0).notNull(),
    preserveRatioPct: double("preserveRatioPct"),
    floorSwitchesCount: int("floorSwitchesCount").default(0).notNull(),
    elapsedMs: int("elapsedMs").default(0).notNull(),
    inputSummaryJson: json("inputSummaryJson").$type<SolverRunInputSummary | null>(),
    resultSlotsJson: json("resultSlotsJson")
      .$type<SolvedTimetableSlot[]>()
      .notNull(),
    diffSummaryJson: json("diffSummaryJson").$type<SolverRunDiffSummary | null>(),
    publishedTimetableId: int("publishedTimetableId"),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    orgCreatedIdx: index("timing_solver_run_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
    orgKindIdx: index("timing_solver_run_org_kind_idx").on(
      table.organizationId,
      table.runKind,
    ),
    pubTimetableIdx: index("timing_solver_run_pub_tt_idx").on(
      table.publishedTimetableId,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_solver_run_org_fk",
    }).onDelete("cascade"),
    pubTimetableFk: foreignKey({
      columns: [table.publishedTimetableId],
      foreignColumns: [timingTimetables.id],
      name: "timing_solver_run_pub_tt_fk",
    }).onDelete("set null"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_solver_run_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingSolverRun = typeof timingSolverRuns.$inferSelect;
export type InsertTimingSolverRun = typeof timingSolverRuns.$inferInsert;

// ─── 2. timing_care_cards (Strictly Non-Medical Operational Scheduling Rules) ─

export const timingCareCards = mysqlTable(
  "timing_care_cards",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    teacherKey: varchar("teacherKey", { length: 160 }).notNull(),
    teacherNameAr: varchar("teacherNameAr", { length: 160 }).notNull(),
    ruleCode: varchar("ruleCode", { length: 64 }).notNull(),
    ruleLabelAr: varchar("ruleLabelAr", { length: 200 }).notNull(),
    priorityLevel: mysqlEnum("priorityLevel", TIMING_CARE_CARD_PRIORITIES)
      .default("soft")
      .notNull(),
    /** Strictly non-medical operational scheduling note (PDPL zero-diagnosis guarded). */
    operationalNoteAr: varchar("operationalNoteAr", { length: 280 }),
    isActive: boolean("isActive").default(true).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    orgActiveIdx: index("timing_care_card_org_active_idx").on(
      table.organizationId,
      table.isActive,
    ),
    orgTeacherIdx: index("timing_care_card_org_teacher_idx").on(
      table.organizationId,
      table.teacherKey,
    ),
    orgTeacherRuleIdx: index("timing_care_card_org_teacher_rule_idx").on(
      table.organizationId,
      table.teacherKey,
      table.ruleCode,
    ),
    orgFk: foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "timing_care_card_org_fk",
    }).onDelete("cascade"),
    creatorFk: foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "timing_care_card_creator_fk",
    }).onDelete("restrict"),
  }),
);

export type TimingCareCard = typeof timingCareCards.$inferSelect;
export type InsertTimingCareCard = typeof timingCareCards.$inferInsert;

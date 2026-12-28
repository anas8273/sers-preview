/**
 * SERS v8.2-S11 — UI View Models for `/support/timetable-solver`
 * Cleanly decoupled presentation DTOs consumed by all 5 solver tabs & SSR tests.
 */
import type { TimetableFairnessReport } from "@shared/sch-timing-contracts";
import type {
  ActivityScheduleMode,
  CareCardPriorityLevel,
  CareCardRuleCode,
  DayPeriodCoord,
  KempeSwapOutput,
  MidTermRepairOutput,
  PlcScheduledSlot,
  SaudiHsTrackCode,
  SolvedTimetableSlot,
  SolverConstraintAuditItem,
  SolverFloorMetrics,
  SolverRunKind,
  SolveTimetableInput,
} from "@shared/hs-tracks-solver-contracts";

export type SolverTabId =
  | "generator"
  | "kempe"
  | "midterm"
  | "care-cards"
  | "history";

export interface SolverRunSummaryView {
  id: number;
  titleAr: string;
  runKind: SolverRunKind;
  activityMode: ActivityScheduleMode;
  activitySlot?: DayPeriodCoord | null;
  tracksEnabled: SaudiHsTrackCode[];
  fairnessScore100: number;
  initialFairnessScore100?: number | null;
  hardConflictsCount: number;
  preserveRatioPct: number | null;
  floorSwitchesCount: number;
  elapsedMs: number;
  publishedTimetableId: number | null;
  createdAtIso: string;
  slotCount: number;
  classCount: number;
  teacherCount: number;
}

export interface SolverRunDetailView extends SolverRunSummaryView {
  slots: SolvedTimetableSlot[];
  fairnessReport?: TimetableFairnessReport | null;
  floorMetrics?: SolverFloorMetrics | null;
  plcSlots?: PlcScheduledSlot[];
  constraintAudit?: SolverConstraintAuditItem[];
  diagnosticsAr?: string[];
  executedInWorker?: boolean;
  problemSnapshot?: SolveTimetableInput | null;
  diffSummary?: {
    totalBaseSlots?: number;
    unchangedSlotsCount?: number;
    changedSlotsCount?: number;
    preserveRatioPct?: number;
    summaryAr?: string;
    changedSlots?: MidTermRepairOutput["changedSlots"];
  } | null;
}

export interface CareCardRecordView {
  id: number;
  teacherKey: string;
  teacherNameAr: string;
  ruleCode: CareCardRuleCode;
  ruleLabelAr: string;
  priorityLevel: CareCardPriorityLevel;
  operationalNoteAr: string | null;
  isActive: boolean;
  createdAtIso: string;
}

export interface KempePreviewResultView {
  runId: number;
  sourceSlotId: string;
  targetDayOfWeek: number;
  targetPeriodIndex: number;
  committed: boolean;
  output: KempeSwapOutput;
}

export interface MidTermRepairView {
  runId: number;
  baseRunId: number | null;
  output: MidTermRepairOutput;
}

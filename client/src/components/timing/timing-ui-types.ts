/**
 * SERS v8.1-S9 (`SCH-TIMING`) — UI View-Model Types for SchoolTimingPage & 7 Modular Tabs.
 * Aligned directly with canonical types in `@shared/sch-timing-contracts`.
 */
import type {
  AbsenceEventType,
  AbsenceSource,
  BellPeriodItem,
  BellScheduleMode,
  ComplexStageKey,
  DutyKind,
  FairnessDimensionScore,
  FairnessGradeTier,
  ImportSourceKind,
  IqamaAlertLevel,
  IqamaStatus,
  SafeDrillStatus,
  SafeDrillType,
  SaudiCityId,
  StaffPollCategory,
  StaffPollStatus,
  WaitingAssignmentStatus,
  WaitingEscalationTier,
  WaitingReasonCode,
} from "@shared/sch-timing-contracts";

export type TimingTabId =
  | "fairness"
  | "waiting"
  | "bell-kiosk"
  | "duties-drill"
  | "iqama"
  | "term-vote"
  | "smart-docs";

export interface TimingFairnessCertificateView {
  totalScore: number;
  gradeTier: FairnessGradeTier;
  gradeLabelAr: string;
  dimensions: readonly FairnessDimensionScore[];
  recommendationsAr: readonly string[];
  teacherCount: number;
  totalSlots: number;
}

export interface TimingTimetableView {
  id: number;
  titleAr: string;
  sourceKind: ImportSourceKind;
  stageKey: ComplexStageKey;
  complexStagesEnabled: ComplexStageKey[];
  isActive: boolean;
  fairnessScore: number;
  fairnessGradeAr: string;
  teacherCount: number;
  classCount: number;
  slotCount: number;
  createdAtIso: string;
  fairnessReport?: TimingFairnessCertificateView | null;
}

export interface TimingWaitingAssignmentView {
  id: number;
  dateIso: string;
  periodIndex: number;
  classLabel: string;
  subjectName: string;
  absentTeacherName: string;
  assignedTeacherName: string;
  escalationTier: WaitingEscalationTier;
  status: WaitingAssignmentStatus;
  waitingReasonCode: WaitingReasonCode;
  waitingReasonAr: string;
  fairnessCost: number;
  whatsappSlipText: string;
  whatsappShareUrl: string;
  mergedWithClassLabel?: string | null;
  escalationNoteAr?: string | null;
}

export interface TimingAbsenceView {
  id: number;
  dateIso: string;
  teacherName: string;
  eventType: AbsenceEventType;
  source: AbsenceSource;
  effectiveFromTime?: string | null;
  waitingReasonCode: WaitingReasonCode;
  reasonAr: string;
  farisReminderNotified?: boolean;
  affectedPeriodsCount: number;
}

export interface TimingBellProfileView {
  id: number;
  nameAr: string;
  mode: BellScheduleMode;
  stageKey: ComplexStageKey;
  complexStagesEnabled: ComplexStageKey[];
  cityId: SaudiCityId;
  cityNameAr: string;
  dhuhrTime: string;
  asrTime: string;
  isActive: boolean;
  periods: BellPeriodItem[];
}

export interface TimingKioskDisplayView {
  id: number;
  displayNameAr: string;
  token: string;
  isActive: boolean;
  tickerMessagesAr: string[];
  complexStagesEnabled: ComplexStageKey[];
  lastSeenAtIso?: string | null;
}

export interface TimingDutyRosterView {
  id: number;
  dayOfWeek: number;
  dayLabelAr: string;
  dutyKind: DutyKind;
  dutyKindLabelAr: string;
  staffName: string;
  zoneLabelAr: string;
  stageKey: ComplexStageKey;
  notesAr?: string | null;
}

export interface TimingSafeDrillView {
  id: number;
  drillType: SafeDrillType;
  drillTypeLabelAr: string;
  status: SafeDrillStatus;
  assemblyPointAr: string;
  instructionsAr: string;
  startedAtIso: string;
  completedAtIso?: string | null;
  durationSeconds?: number | null;
  participantsCount?: number | null;
  notesAr?: string | null;
  linkedSafeLogRecordId?: number | null;
}

export interface TimingStaffIqamaView {
  id: number;
  staffNameAr: string;
  jobTitleAr: string;
  nationalityAr: string;
  iqamaLast4: string;
  expiryDateIso: string;
  daysRemaining: number;
  alertLevel: IqamaAlertLevel;
  alertLabelAr: string;
  status: IqamaStatus;
  notesAr?: string | null;
}

export interface TimingStaffPollOptionView {
  id: string;
  labelAr: string;
  descriptionAr?: string;
  voteCount: number;
  percent: number;
}

export interface TimingStaffPollView {
  id: number;
  titleAr: string;
  descriptionAr: string | null;
  category: StaffPollCategory;
  token: string;
  status: StaffPollStatus;
  totalVotes: number;
  closesAtIso: string | null;
  createdAtIso: string;
  options: TimingStaffPollOptionView[];
}

export interface TimingOverviewKpis {
  activeFairnessScore: number | null;
  todayWaitingCount: number;
  todayEscalationsCount: number;
  activeBellModeLabelAr: string;
  activeCityNameAr: string;
  activeDrillsCount: number;
  expiringIqamasCount: number;
  openPollsCount: number;
  liveSmartDocsCount: number;
}

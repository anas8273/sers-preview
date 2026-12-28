/**
 * SERS v8.1-S8 (`PE-SPORTS`) — Normalized UI View-Model Types for all 5 PE Studio Tabs.
 */
import type {
  PeClassFitnessAggregateSummary,
  PeEquipmentCategory,
  PeEquipmentStatus,
  PeFieldInjurySeverity,
  PeFieldInjuryType,
  PeFitnessExclusionReason,
  PeFitnessMetricKey,
  PeFitnessPrivacyClass,
  PeMatchStatus,
  PeMedicalExemptionBlockPayload,
  PeParticipationMode,
  PePeriodSlot,
  PeSafeRoleId,
  PeSportType,
  PeStandingRow,
  PeTeamStatus,
  PeTournamentFormat,
  PeTournamentStatus,
  PeWeatherPostponeReason,
} from "@shared/pe-sports-contracts";

export type PeSportsTabId =
  | "tournaments"
  | "fitness"
  | "injuries"
  | "equipment"
  | "docs-standards";

export interface PeOverviewKpisView {
  organizationName: string;
  activeTournamentsCount: number;
  totalTeamsCount: number;
  safeRoleInclusionsCount: number;
  fitnessExcludedExemptionsCount: number;
  fieldInjuriesRoutedToClinicCount: number;
  fieldInjuriesEscalatedSafeLogCount: number;
  equipmentTotalItems: number;
  equipmentDamagedOrLostCount: number;
  liveSmartDocsCount: number;
}

export interface PeStudentAliasOption {
  id: number;
  studentAliasCode: string;
  grade: string;
  section: string;
  hasPeExemption?: boolean;
  peExemptionLevel?: "none" | "modified" | "full_exemption";
}

export interface PeTournamentView {
  id: number;
  titleAr: string;
  sportType: PeSportType;
  format: PeTournamentFormat;
  status: PeTournamentStatus;
  academicYearLabel: string;
  startDateIso: string | null;
  teamsCount: number;
  matchesCount: number;
  safeRoleMembersCount: number;
}

export interface PeTeamView {
  id: number;
  tournamentId: number;
  teamNameAr: string;
  gradeSection: string;
  groupLabel: string | null;
  status: PeTeamStatus;
  fairPlayDeductions: number;
  rosterCount: number;
  safeRoleCount: number;
}

export interface PeRosterMemberView {
  id: number;
  tournamentId: number;
  teamId: number;
  studentAliasId: number;
  studentAliasCode: string;
  gradeSectionAr: string;
  participationMode: PeParticipationMode;
  safeRoleId: PeSafeRoleId | null;
  safeRoleAr: string | null;
  jerseyNumber: number | null;
  createdAtIso: string;
}

export interface PeMatchView {
  id: number;
  tournamentId: number;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamNameAr: string;
  awayTeamNameAr: string;
  courtLabel: string;
  scheduledDate: string;
  scheduledPeriodSlot: PePeriodSlot;
  refereeUserId: number | null;
  refereeNameAr: string | null;
  status: PeMatchStatus;
  homeScore: number | null;
  awayScore: number | null;
  postponementReason: PeWeatherPostponeReason | null;
}

export interface PeExemptionConflictState {
  tournamentId: number;
  teamId: number;
  studentAliasId: number;
  payload: PeMedicalExemptionBlockPayload;
}

export interface PeFitnessRecordView {
  id: number;
  studentAliasId: number;
  studentAliasCode: string;
  gradeSectionAr: string;
  metricKey: PeFitnessMetricKey;
  preValue: number | null;
  postValue: number | null;
  exclusionReason: PeFitnessExclusionReason;
  privacyClass: PeFitnessPrivacyClass;
  measuredAtIso: string;
}

export interface PeClassFitnessView {
  gradeSectionAr: string;
  summary: PeClassFitnessAggregateSummary;
  records: PeFitnessRecordView[];
}

export interface PeFieldInjuryView {
  id: number;
  studentAliasId: number;
  studentAliasCode: string;
  gradeSectionAr: string;
  injuryType: PeFieldInjuryType;
  severity: PeFieldInjurySeverity;
  courtLocationAr: string;
  courtHazardFlag: boolean;
  firstAidSummaryAr: string;
  linkedClinicVisitId: number | null;
  linkedSafeLogRecordId: number | null;
  principalNotified: boolean;
  healthCounselorNotified: boolean;
  occurredAtIso: string;
}

export interface PeEquipmentItemView {
  id: number;
  itemCode: string;
  itemNameAr: string;
  category: PeEquipmentCategory;
  quantityTotal: number;
  quantityAvailable: number;
  minStockThreshold: number;
  conditionStatus: PeEquipmentStatus;
  storageLocationAr: string;
  custodianNameAr: string | null;
  lastAuditNoteAr: string | null;
  updatedAtIso: string;
}

export interface PeStandardReadinessView {
  standardCode: string;
  titleAr: string;
  weightPercent: number;
  evidenceSourceAr: string;
  linkedDocCodes: readonly string[];
  evidenceCount: number;
  isReady: boolean;
}

export type PeStandingRowView = PeStandingRow;

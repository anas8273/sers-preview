/**
 * SERS v8.1-S7 (SCH-HEALTH) — Strictly Typed UI View Models for all 7 School Health Tabs.
 * Guarantees PDPL zero-diagnosis separation between non-clinical views and clinical vault views.
 */
import type {
  CanteenChecklistEntry,
  CanteenEscalationStatus,
  ClinicTriggeredAlert,
  ClinicVisitComplaint,
  ClinicVisitDisposition,
  ClinicVisitSeverity,
  ClinicVisitSourceModule,
  CommitteeMinuteStatus,
  HealthCaseSeverity,
  HealthCaseTriageStatus,
  HealthCommitteeAttendee,
  HealthCommitteeMinuteCode,
  HealthConditionId,
  HealthInventoryBatch,
  HealthQrCampaignType,
  JointPlanProgramStatus,
  PeExemptionLevel,
  PhcReferralStatus,
  SafetyBadgeCategory,
  SafetyBadgeSourceModule,
  VaccinationConsentDecision,
} from "@shared/school-health-contracts";

export type SchoolHealthTabId =
  | "overview"
  | "intake-badges"
  | "clinic-referrals"
  | "canteen"
  | "inventory"
  | "joint-plan"
  | "docs-standards";

export interface HealthOverviewAlertItem {
  id: string;
  alertType: ClinicTriggeredAlert["alertType"] | "EXPIRING_INVENTORY" | "OVERDUE_PHC" | "CANTEEN_ESCALATION";
  severity: "high" | "critical" | "warning";
  titleAr: string;
  messageAr: string;
  gradeSectionAr?: string | null;
  createdAtIso?: string | null;
}

export interface HealthOverviewView {
  organizationName: string;
  totalStudentAliases: number;
  activeSafetyBadgesCount: number;
  peExemptionBadgesCount: number;
  clinicVisitsLast7Days: number;
  clinicVisitsTotal: number;
  activePatternAlertsCount: number;
  overduePhcReferralsCount: number;
  openPhcReferralsCount: number;
  latestCanteenScorePercent: number | null;
  canteenEscalatedCount: number;
  expiringInventoryCount: number;
  expiredInventoryCount: number;
  jointPlanCompletedCount: number;
  jointPlanTotalCount: number;
  vaccinationConsentsCount: number;
  committeeMinutesApprovedCount: number;
  standardsReadyCount: number;
  standardsTotalCount: number;
  patternAlerts: HealthOverviewAlertItem[];
  anonymousCanteenNotices: string[];
}

export interface HealthQrCampaignView {
  id: number;
  title: string;
  campaignType: HealthQrCampaignType;
  publicToken: string;
  isActive: boolean;
  expiresAt: string | null;
  submissionsCount?: number;
  createdAt: string;
}

/**
 * Strictly non-diagnostic safety badge view model for teachers / PE / non-clinical views.
 * Intentionally excludes ALL clinical condition codes, diagnoses, medications, and student names.
 */
export interface SafetyBadgeView {
  id: number;
  studentAliasId: number;
  studentAliasCode: string;
  grade: string;
  section: string;
  sourceModuleCode: SafetyBadgeSourceModule;
  badgeCategory: SafetyBadgeCategory;
  safeActionGuidanceAr: string;
  peExemptionLevel: PeExemptionLevel;
  isActive: boolean;
  updatedAt?: string;
}

/**
 * Authorized clinical case record (strictly restricted to authorized health counselor / school admin).
 */
export interface ClinicalCaseView {
  id: number;
  studentAliasId: number;
  studentAliasCode: string;
  grade: string;
  section: string;
  conditionCodes: HealthConditionId[];
  severity: HealthCaseSeverity;
  triageStatus: HealthCaseTriageStatus;
  emergencyProtocolText: string | null;
  medicationName: string | null;
  hasMedicationAtSchool: boolean;
  requestsPeExemption: boolean;
  createdAt: string;
}

export interface RevealedIdentityView {
  studentAliasId: number;
  studentAliasCode: string;
  studentFullName: string;
  guardianPhone: string;
  guardianName?: string;
  emergencyContactPhone?: string;
  auditLogId?: number | string;
  revealedAtIso: string;
}

export interface ClinicVisitView {
  id: number;
  studentAliasId: number;
  studentAliasCode: string;
  grade?: string;
  section?: string;
  sourceModule: ClinicVisitSourceModule;
  complaintCategory: ClinicVisitComplaint;
  severity: ClinicVisitSeverity;
  firstAidAction: string;
  medicationDispensed: string | null;
  medicationConsentVerified: boolean;
  disposition: ClinicVisitDisposition;
  guardianNotified: boolean;
  triggeredAlerts: ClinicTriggeredAlert[];
  visitedAt: string;
}

export interface PhcReferralView {
  id: number;
  referralCode: string;
  studentAliasId: number;
  studentAliasCode: string;
  clinicVisitId: number | null;
  phcCenterName: string;
  reasonSummary: string;
  issuedAt: string;
  dueFollowUpAt: string;
  status: PhcReferralStatus;
  isOverdue: boolean;
  phcReplySummary: string | null;
  resultedInPeExemption: boolean;
}

export interface CanteenInspectionView {
  id: number;
  inspectionDate: string;
  operatorName: string;
  scorePercent: number;
  criticalFailuresCount: number;
  consecutiveFailCount: number;
  escalationStatus: CanteenEscalationStatus;
  linkedSafeLogRecordId: number | null;
  operatorAcknowledged: boolean;
  checklistItems: CanteenChecklistEntry[];
  createdAt: string;
}

export interface HealthInventoryItemView {
  id: number;
  itemNameAr: string;
  skuCode: string;
  unitLabelAr: string;
  totalQty: number;
  minStockThreshold: number;
  locationLabel: string | null;
  nearestExpiryDate: string | null;
  batches: HealthInventoryBatch[];
  hasExpiredBatch: boolean;
  hasExpiringSoonBatch: boolean;
}

export interface JointPlanProgramView {
  id: number;
  programCode: string;
  ordinal: number;
  titleAr: string;
  domainAr: string;
  targetGroupAr: string;
  recommendedTerm: string;
  status: JointPlanProgramStatus;
  targetBeneficiaries: number;
  reachedBeneficiaries: number;
  preScorePercent: number | null;
  postScorePercent: number | null;
  impactNotesAr: string | null;
  linkedStandardCodes: string[];
}

export interface VaccinationConsentView {
  id: number;
  campaignId: number;
  studentAliasCode: string;
  grade: string;
  section: string;
  vaccineNameAr: string;
  decision: VaccinationConsentDecision;
  guardianNotesAr: string | null;
  submittedAt: string;
}

export interface CommitteeMinuteView {
  id?: number;
  minuteCode: HealthCommitteeMinuteCode;
  titleAr: string;
  meetingDate: string;
  status: CommitteeMinuteStatus;
  attendees: HealthCommitteeAttendee[];
  agendaItems: string[];
  decisions: string[];
  verifyCode?: string | null;
}

export interface HealthStandardReadinessView {
  ordinal: number;
  standardCode: string;
  titleAr: string;
  weightPct: number;
  etecIndicatorCodes: readonly string[];
  smartDocCodes: readonly string[];
  automatedEvidenceSourceAr: string;
  isHealthSpecialized: boolean;
  evidenceCount: number;
  readinessStatus: "ready" | "in_progress" | "pending";
}

/**
 * SERS v8.1-S10a — Clean UI View-Model Types for Launch Operations Pages & Components.
 */
import type { CanonicalSaudiRoleId } from "@shared/role-pack-registry";
import type {
  ClassroomVisitAppealStatus,
  ClassroomVisitStatus,
  ClassroomVisitType,
  EtecReadinessBookletId,
  LegacyPdfAuditSeverity,
  LegacyPdfAuditSourceKind,
  LegacyPdfReadinessTier,
  PaperlessToolKind,
  ParentAbsenceExcuseCategory,
  ParentAbsenceExcuseStatus,
  ParentDisclosurePacketStatus,
  ReviewerPortalKind,
  ReviewerPortalStatus,
  VisitSimulationActionDay,
  VisitSimulationAiMode,
  VisitSimulationDomainScore,
  VisitSimulationGapFlag,
  VisitSimulationInterviewQa,
  VisitSimulationTrack,
  VoiceExtractedField,
} from "@shared/launch-ops-contracts";

export interface PaperlessPacketView {
  id: number;
  toolKind: PaperlessToolKind;
  titleAr: string;
  studentAliasLabel: string;
  gradeSectionLabel?: string | null;
  approvedParentSummaryAr: string;
  actionToken: string;
  verifyCode12: string;
  status: ParentDisclosurePacketStatus;
  signedByName?: string | null;
  guardianRelationAr?: string | null;
  signedAtIso?: string | null;
  expiresAtIso?: string | null;
  createdAtIso: string;
}

export interface PaperlessExcuseView {
  id: number;
  packetId?: number | null;
  studentAliasLabel: string;
  gradeSectionLabel?: string | null;
  excuseCategory: ParentAbsenceExcuseCategory;
  absenceDateIso: string;
  guardianName: string;
  guardianNoteAr: string;
  attachmentFileName?: string | null;
  status: ParentAbsenceExcuseStatus;
  reviewNoteAr?: string | null;
  createdAtIso: string;
}

export interface PublicActionPacketView {
  schoolNameAr: string;
  toolKind: PaperlessToolKind;
  toolTitleAr: string;
  toolLegalFooterAr: string;
  titleAr: string;
  studentAliasLabel: string;
  gradeSectionLabel?: string | null;
  approvedParentSummaryAr: string;
  actionDateIso?: string | null;
  status: ParentDisclosurePacketStatus;
  verifyCode12: string;
  signedByName?: string | null;
  signedAtIso?: string | null;
  expiresAtIso?: string | null;
}

export interface VisitSimulationView {
  id: number;
  trackKey: VisitSimulationTrack;
  overallScore100: number;
  etecLevel: number;
  etecLevelLabelAr: string;
  compliance8Score: number;
  aiEngineMode: VisitSimulationAiMode;
  aiModelUsed?: string | null;
  domainScores: readonly VisitSimulationDomainScore[];
  interviewQa: readonly VisitSimulationInterviewQa[];
  redFlags: readonly VisitSimulationGapFlag[];
  actionPlan7Days: readonly VisitSimulationActionDay[];
  createdAtIso: string;
}

export interface ReadinessBookletView {
  id: EtecReadinessBookletId;
  order: number;
  code: string;
  titleAr: string;
  domainAr: string;
  ownerRoleAr: string;
  etecIndicatorCount: number;
  descriptionAr: string;
  progressPercent: number;
  verifiedItemsCount: number;
  totalItemsCount: number;
  statusLabelAr: string;
  smartDocCodes: readonly string[];
}

export interface ReviewerPortalTokenView {
  id: number;
  portalKind: ReviewerPortalKind;
  token: string;
  titleAr: string;
  reviewerNameAr?: string | null;
  reviewerAffiliationAr?: string | null;
  status: ReviewerPortalStatus;
  accessCount: number;
  expiresAtIso: string;
  lastAccessedAtIso?: string | null;
  createdAtIso: string;
}

export interface PublicReviewerPortalView {
  portalKind: ReviewerPortalKind;
  titleAr: string;
  schoolNameAr: string;
  educationDirectorateAr?: string | null;
  reviewerNameAr?: string | null;
  reviewerAffiliationAr?: string | null;
  expiresAtIso: string;
  accessCount: number;
  overallReadinessScore100: number;
  etecLevel: number;
  etecLevelLabelAr: string;
  compliance8Score: number;
  verifiedEvidenceCount: number;
  approvedPlansCount: number;
  classroomVisitsCount: number;
  paperlessSignedCount: number;
  booklets: readonly ReadinessBookletView[];
}

export interface ClassroomVisitAppealView {
  id: number;
  observationId: number;
  disputedCriteriaCodes: readonly string[];
  reasonAr: string;
  supportingEvidenceNoteAr?: string | null;
  status: ClassroomVisitAppealStatus;
  resolutionNoteAr?: string | null;
  adjustedWeightedScore100?: number | null;
  slaDueDateIso: string;
  createdAtIso: string;
}

export interface ClassroomVisitView {
  id: number;
  teacherUserId: number;
  observerUserId: number;
  teacherNameAr: string;
  observerNameAr: string;
  subjectAr: string;
  gradeLabelAr: string;
  lessonTitleAr: string;
  visitDateIso: string;
  periodIndex: number;
  visitType: ClassroomVisitType;
  criteriaScores: Readonly<Record<string, number>>;
  domainAverages: Readonly<Record<string, number>>;
  weightedScore100: number;
  performanceTierAr: string;
  strengthsAr?: string | null;
  improvementAreasAr?: string | null;
  recommendationsAr?: string | null;
  status: ClassroomVisitStatus;
  acknowledgedByTeacherAtIso?: string | null;
  teacherAckNoteAr?: string | null;
  appealDeadlineIso: string;
  verifyCode12: string;
  activeAppeal?: ClassroomVisitAppealView | null;
  canAcknowledge?: boolean;
  canSubmitAppeal?: boolean;
  canResolveAppeal?: boolean;
}

export interface VoiceExtractionResultView {
  roleId: CanonicalSaudiRoleId;
  roleTitleAr: string;
  formTitleAr: string;
  redactedTranscriptAr: string;
  pdplRedactionsCount: number;
  extractedFields: readonly VoiceExtractedField[];
  missingRequiredKeys: readonly string[];
  overallConfidence: number;
  requiresUserConfirmation: true;
  engineMode: "ai" | "deterministic_fallback";
}

export interface LegacyPdfAuditIssueView {
  code: string;
  titleAr: string;
  category: "terminology" | "truth_slots" | "etec_impact" | "pdpl_privacy";
  severity: LegacyPdfAuditSeverity;
  deductionPoints: number;
  descriptionAr: string;
  remediationAr: string;
  matchedExcerptAr?: string | null;
}

export interface LegacyPdfAuditUpgradeRecView {
  code: string;
  titleAr: string;
  reasonAr: string;
  launchPath: string;
}

export interface LegacyPdfAuditResultView {
  fileNameLabel: string;
  sourceKind: LegacyPdfAuditSourceKind;
  readinessScore: number;
  readinessTier: LegacyPdfReadinessTier;
  readinessTierLabelAr: string;
  extractedCharCount: number;
  pageCountEstimate: number;
  hasLegacyTerminology: boolean;
  hasPdplRisk: boolean;
  usedAiEnhancement: boolean;
  summaryAr: string;
  issues: readonly LegacyPdfAuditIssueView[];
  upgradedTemplateRecommendations: readonly LegacyPdfAuditUpgradeRecView[];
}

export interface LegacyPdfAuditHistoryItem {
  id: number;
  fileNameLabel: string;
  sourceKind: LegacyPdfAuditSourceKind;
  readinessScore: number;
  readinessTier: LegacyPdfReadinessTier;
  issueCount: number;
  criticalIssueCount: number;
  hasLegacyTerminology: boolean;
  hasPdplRisk: boolean;
  createdAtIso: string;
}

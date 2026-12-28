/**
 * SERS v8.2-S13 — Strongly-typed UI View DTOs for Specialists Deepening
 * (`/support/specialists-v2`) & Activity / Culture (`/support/activity-culture`).
 *
 * Mirrors `shared/specialist-deepening-contracts.ts` and the server tRPC DTOs
 * directly so page components consume typed payloads with ZERO `unknown as Record` casts.
 */
import type {
  ActClubDomain,
  ActScheduledSlot,
  ActivityCeilingAlternative,
  AnonymizedPhenomenaMapResult,
  BehAbsenceClassification,
  BehCaseKind,
  BehCaseStatus,
  BehEarlyWarningLevel,
  BehPhenomenonCategory,
  BehTrack,
  Behavior100Plus100Score,
  BehaviorCompensationEntry,
  GiftedAwardLevel,
  GiftedCarePlanPayload,
  GiftedWorkflowStatus,
  KgLevel,
  KgObservationProgressSummary,
  KgSelsIndicatorObservation,
  PartnershipFormCode,
  PartnershipProgramTrack,
  PartnershipRecordStatus,
  RadioEpisodeSegment,
  RadioEpisodeStatus,
  SpedGuardianConsentStatus,
  SpedHandoverStatus,
  SpedIepPlanGoalItem,
  SpedIepPlanStatus,
  SpedSupportCategory,
  StudentVolunteerProgress40h,
  VolunteerCategory,
  VolunteerDayType,
  VolunteerVerificationStatus,
} from "@shared/specialist-deepening-contracts";

export type SpecialistsDeepTabId =
  | "behavior-early-warning"
  | "sped-iep-bank"
  | "kg-sels"
  | "gifted-care"
  | "smart-docs-136";

export type ActivityCultureTabId =
  | "act-club-ceiling"
  | "volunteer-40h"
  | "school-radio"
  | "partnership-13";

// ─── Tab 1: BEH-CASE 100+100 & Early Warning (KS-13) ─────────────────────────

export interface BehCaseRecordView {
  readonly id: number;
  readonly organizationId: number;
  readonly studentAliasId: string;
  readonly gradeCode: string;
  readonly gradeLabelAr: string;
  readonly academicTerm: string;
  readonly track: BehTrack;
  readonly caseKind: BehCaseKind;
  readonly violationDegree: number | null;
  readonly phenomenonCategory: BehPhenomenonCategory;
  readonly absenceClassification: BehAbsenceClassification | null;
  readonly incidentDateIso: string;
  readonly weekdayIndex: number;
  readonly periodSlot: number;
  readonly deductedPoints: number;
  readonly compensatedPoints: number;
  readonly excellenceBonusPoints: number;
  readonly status: BehCaseStatus;
  readonly summaryAr: string;
  readonly compensationLog: readonly BehaviorCompensationEntry[];
  readonly createdAtIso: string;
}

export interface EarlyWarningStudentSummaryView {
  readonly studentAliasId: string;
  readonly gradeCode: string;
  readonly gradeLabelAr: string;
  readonly score: Behavior100Plus100Score;
  readonly riskScore100: number;
  readonly riskLevel: BehEarlyWarningLevel;
  readonly riskLabelAr: string;
  readonly triggersAr: readonly string[];
  readonly recommendedInterventionsAr: readonly string[];
}

export type PhenomenaMapView = AnonymizedPhenomenaMapResult;

// ─── Tab 2: SPED-IEP Goal Bank & Teacher Handover (KS-13) ────────────────────

export interface SpedIepPlanView {
  readonly id: number;
  readonly organizationId: number;
  readonly studentAliasId: string;
  readonly gradeLabelAr: string;
  readonly academicYear: string;
  readonly supportCategory: SpedSupportCategory;
  readonly guardianConsentStatus: SpedGuardianConsentStatus;
  readonly status: SpedIepPlanStatus;
  readonly assignedTeacherUserId: number;
  readonly assignedTeacherNameAr?: string | null;
  readonly overallMasteryPercent: number;
  readonly goals: readonly SpedIepPlanGoalItem[];
  readonly accommodationsAr: readonly string[];
  readonly notesAr: string | null;
  readonly updatedAtIso: string;
}

export interface SpedIepHandoverView {
  readonly id: number;
  readonly planId: number;
  readonly studentAliasId?: string | null;
  readonly fromTeacherUserId: number;
  readonly fromTeacherNameAr?: string | null;
  readonly toTeacherUserId: number;
  readonly toTeacherNameAr?: string | null;
  readonly handoverSummaryAr: string;
  readonly continuityChecklist: readonly string[];
  readonly status: SpedHandoverStatus;
  readonly handedOverAtIso: string;
}

export interface ActiveTeacherOptionView {
  readonly userId: number;
  readonly nameAr: string;
  readonly roleAr?: string;
}

// ─── Tab 3: KG OBS-CHILD SELS (7 Domains + Optimistic Revision 409) ──────────

export interface KgChildObservationView {
  readonly id: number;
  readonly organizationId: number;
  readonly childAliasId: string;
  readonly kgLevel: KgLevel;
  readonly academicTerm: string;
  readonly observationDateIso: string;
  readonly revision: number;
  readonly indicators: readonly KgSelsIndicatorObservation[];
  readonly progress: KgObservationProgressSummary;
  readonly teacherSummaryAr: string | null;
  readonly updatedAtIso: string;
}

// ─── Tab 4: GIFT-NOM Staged Workflow & Care Plan ─────────────────────────────

export interface GiftedNominationCareView {
  readonly id: number;
  readonly organizationId: number;
  readonly studentAliasId: string;
  readonly gradeLabelAr: string;
  readonly opportunityKey: string;
  readonly opportunityTitleAr: string;
  readonly status: GiftedWorkflowStatus;
  readonly awardLevel: GiftedAwardLevel | null;
  readonly carePlan: GiftedCarePlanPayload | null;
  readonly updatedAtIso: string;
}

// ─── Activity & Culture Page Views ───────────────────────────────────────────

export interface ActClubSessionView {
  readonly id: number;
  readonly organizationId: number;
  readonly gradeCode: string;
  readonly gradeLabelAr: string;
  readonly academicTerm: string;
  readonly clubNameAr: string;
  readonly clubDomain: ActClubDomain;
  readonly activityTitleAr: string;
  readonly sessionDateIso: string;
  readonly scheduledSlot: ActScheduledSlot;
  readonly periodsConsumed: number;
  readonly termQuotaPeriods: number;
  readonly participantsCount: number;
  readonly notesAr: string | null;
  readonly createdAtIso: string;
}

export interface ActClubCeilingSummaryView {
  readonly gradeCode: string;
  readonly academicTerm: string;
  readonly termQuotaPeriods: number;
  readonly ceilingPercent: number;
  readonly maxAllowedPeriods: number;
  readonly consumedPeriods: number;
  readonly remainingPeriods: number;
  readonly utilizationPercent: number;
  readonly exceeded: boolean;
}

export interface ActClubCeilingConflictAlert {
  readonly messageAr: string;
  readonly alternatives: readonly ActivityCeilingAlternative[];
}

export interface VolunteerLogView {
  readonly id: number;
  readonly organizationId: number;
  readonly studentAliasId: string;
  readonly studentGradeLabelAr: string | null;
  readonly academicYear: string;
  readonly opportunityTitleAr: string;
  readonly category: VolunteerCategory;
  readonly activityDateIso: string;
  readonly dayType: VolunteerDayType;
  readonly startMinutes: number;
  readonly endMinutes: number;
  readonly hoursDecimal: number;
  readonly verificationStatus: VolunteerVerificationStatus;
  readonly externalPlatformRef: string | null;
  readonly notesAr: string | null;
  readonly createdAtIso: string;
}

export type VolunteerProgressSummaryView = StudentVolunteerProgress40h;

export interface RadioEpisodeView {
  readonly id: number;
  readonly organizationId: number;
  readonly titleAr: string;
  readonly episodeDateIso: string;
  readonly themeTopicAr: string;
  readonly linkedModuleCode: string | null;
  readonly gradeScopeAr: string | null;
  readonly supervisorNameAr: string | null;
  readonly segments: readonly RadioEpisodeSegment[];
  readonly readinessScore: number;
  readonly status: RadioEpisodeStatus;
  readonly revision: number;
  readonly updatedAtIso: string;
}

export interface PartnershipRecordView {
  readonly id: number;
  readonly organizationId: number;
  readonly formCode: PartnershipFormCode;
  readonly programTrack: PartnershipProgramTrack;
  readonly titleAr: string;
  readonly academicYear: string;
  readonly eventDateIso: string;
  readonly partnerNameAr: string | null;
  readonly ambassadorNameAr: string | null;
  readonly beneficiariesCount: number;
  readonly summaryAr: string;
  readonly formFields: Readonly<Record<string, string>>;
  readonly status: PartnershipRecordStatus;
  readonly createdAtIso: string;
}

/**
 * SERS v8.1-S6 — Shared View-Model Types for SERS-OMR Modular UI Tabs.
 * Strictly aligned with `@shared/omr-contracts` and `trpc.omr.*`.
 */
import type {
  OmrAllowedAssessmentType,
  OmrAssessmentTypeInput,
  OmrChoiceCount,
  OmrDiagnosticPhase,
  OmrEssayCriterionScore,
  OmrEssayDraftStatus,
  OmrEssayRubricCriterion,
  OmrFormCode,
  OmrHitlOverride,
  OmrItemAnalysisReport,
  OmrQuestionKey,
  OmrScannedQuestionAnswer,
  OmrSheetLayout,
  OmrSubmissionStatus,
} from "@shared/omr-contracts";

export interface OmrAssessmentSummary {
  id: number;
  title: string;
  subject?: string | null;
  grade?: string | null;
  assessmentType: OmrAllowedAssessmentType;
  sheetLayout: OmrSheetLayout;
  questionCount: number;
  choiceCount: OmrChoiceCount;
  formCode: OmrFormCode;
  passThresholdPercent: number;
  answerKey: OmrQuestionKey[];
  diagnosticPairId?: number | null;
  diagnosticPhase?: OmrDiagnosticPhase | null;
  submissionCount?: number;
  needsReviewCount?: number;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export interface OmrSubmissionView {
  id: number;
  assessmentId: number;
  studentCode: string;
  studentName?: string | null;
  formCode: OmrFormCode;
  sheetNonce?: string | null;
  idempotencyKey?: string;
  status: OmrSubmissionStatus;
  meanConfidence: number;
  score: number;
  maxScore: number;
  percentage: number;
  rawAnswers: OmrScannedQuestionAnswer[];
  overrides: OmrHitlOverride[];
  flaggedQuestions: number[];
  scannedAt?: string | Date;
}

export interface OmrEssayDraftView {
  id: number;
  assessmentId: number;
  submissionId?: number | null;
  studentCode: string;
  questionNumber: number;
  questionPromptAr: string;
  modelAnswerAr?: string | null;
  studentResponseText: string;
  rubricCriteria: OmrEssayRubricCriterion[];
  criterionScores: OmrEssayCriterionScore[];
  suggestedScore: number;
  maxScore: number;
  finalScore?: number | null;
  feedbackDraftAr: string;
  strengthsAr?: string[];
  improvementsAr?: string[];
  teacherNoteAr?: string | null;
  status: OmrEssayDraftStatus;
  teacherConfirmed: boolean;
  providerLabelAr?: string;
  createdAt?: string | Date;
}

export interface OmrCreateAssessmentPayload {
  title: string;
  subject?: string;
  grade?: string;
  assessmentType: OmrAssessmentTypeInput;
  sheetLayout: OmrSheetLayout;
  questionCount: number;
  choiceCount: OmrChoiceCount;
  formCode: OmrFormCode;
  answerKey: OmrQuestionKey[];
  passThresholdPercent: number;
}

export type OmrStudioTabId =
  | "builder"
  | "scanner"
  | "hitl"
  | "analysis"
  | "essay";

export type { OmrItemAnalysisReport };

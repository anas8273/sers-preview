import { z } from "zod";

// ─── Regulatory & Compliance Constants (Saudi 2025 Exam Guide & PDPL) ────────

export const OMR_ALLOWED_ASSESSMENT_TYPES = [
  "diagnostic",
  "formative_quiz",
  "nafs_drill",
  "remedial_check",
  "exit_ticket",
] as const;

export type OmrAllowedAssessmentType = (typeof OMR_ALLOWED_ASSESSMENT_TYPES)[number];

export const OMR_PROHIBITED_ASSESSMENT_TYPE = "official_final_exam" as const;

export const OMR_ALL_ASSESSMENT_TYPES = [
  ...OMR_ALLOWED_ASSESSMENT_TYPES,
  OMR_PROHIBITED_ASSESSMENT_TYPE,
] as const;

export type OmrAssessmentTypeInput = (typeof OMR_ALL_ASSESSMENT_TYPES)[number];

export const OMR_ASSESSMENT_TYPE_LABELS_AR: Readonly<Record<OmrAssessmentTypeInput, string>> = {
  diagnostic: "اختبار تشخيصي (قبلي / بعدي)",
  formative_quiz: "اختبار تكويني قصير",
  nafs_drill: "تدريب محاكاة نافس",
  remedial_check: "قياس أثر خطة علاجية",
  exit_ticket: "بطاقة خروج صفية",
  official_final_exam: "اختبار نهائي رسمي (محظور بالكاميرا)",
};

export const OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR =
  "يُحظر تصحيح الاختبارات النهائية الرسمية عبر الكاميرا أو التطبيقات السحابية وفق دليل أنظمة وإجراءات الاختبارات 2025م (1447هـ). هذا المحرك مخصص فقط للاختبارات التشخيصية والتكوينية وتدريبات نافس وقياس أثر الخطط العلاجية وتذاكر الخروج." as const;

export const OMR_SHEET_NON_SUMMATIVE_HEADER_AR =
  "ورقة إجابة تقييم تكويني/تشخيصي — غير مخصصة للاختبارات النهائية الرسمية وفق دليل الاختبارات 2025م" as const;

export const OMR_PDPL_LOCAL_ONLY_NOTICE_AR =
  "معالجة محلية 100% — لا تُرفع أي صور للسحابة" as const;

export const OMR_PDPL_IMAGE_REJECTED_MESSAGE_AR =
  "مرفوض لمتطلبات الخصوصية (PDPL): يُمنع إرسال صور أوراق الطلاب أو البيانات الثنائية إلى الخادم السحابي. تُعالج الورقة محلياً على الجهاز وتُرفع الإجابات المهيكلة فقط." as const;

// ─── Sheet Layout, Choice & Bubble Constants ─────────────────────────────────

export const OMR_SHEET_LAYOUTS = [
  "a4_60_rtl",
  "a4_30_rtl",
  "a5_25_rtl",
  "a5_15_rtl",
] as const;

export type OmrSheetLayout = (typeof OMR_SHEET_LAYOUTS)[number];

export interface OmrSheetLayoutSpec {
  readonly code: OmrSheetLayout;
  readonly pageSize: "A4" | "A5";
  readonly maxQuestions: number;
  readonly columns: number;
  readonly rowsPerColumn: number;
  readonly labelAr: string;
}

export const OMR_SHEET_LAYOUT_SPECS: Readonly<Record<OmrSheetLayout, OmrSheetLayoutSpec>> = {
  a4_60_rtl: {
    code: "a4_60_rtl",
    pageSize: "A4",
    maxQuestions: 60,
    columns: 3,
    rowsPerColumn: 20,
    labelAr: "ورقة A4 قياسية (حتى 60 سؤالاً — 3 أعمدة)",
  },
  a4_30_rtl: {
    code: "a4_30_rtl",
    pageSize: "A4",
    maxQuestions: 30,
    columns: 2,
    rowsPerColumn: 15,
    labelAr: "ورقة A4 مريحة (حتى 30 سؤالاً — عمودان)",
  },
  a5_25_rtl: {
    code: "a5_25_rtl",
    pageSize: "A5",
    maxQuestions: 25,
    columns: 2,
    rowsPerColumn: 13,
    labelAr: "ورقة A5 اقتصادية (حتى 25 سؤالاً — توفير 50% ورق)",
  },
  a5_15_rtl: {
    code: "a5_15_rtl",
    pageSize: "A5",
    maxQuestions: 15,
    columns: 1,
    rowsPerColumn: 15,
    labelAr: "بطاقة A5 سريعة (حتى 15 سؤالاً)",
  },
};

export const OMR_MIN_QUESTIONS = 5;
export const OMR_MAX_QUESTIONS = 60;

export const OMR_CHOICE_COUNTS = [4, 5] as const;
export type OmrChoiceCount = (typeof OMR_CHOICE_COUNTS)[number];

export const OMR_ARABIC_CHOICES_4 = ["أ", "ب", "ج", "د"] as const;
export const OMR_ARABIC_CHOICES_5 = ["أ", "ب", "ج", "د", "هـ"] as const;

export function getOmrChoiceLabels(choiceCount: OmrChoiceCount): readonly string[] {
  return choiceCount === 5 ? OMR_ARABIC_CHOICES_5 : OMR_ARABIC_CHOICES_4;
}

export const OMR_FORM_CODES = ["A", "B", "C", "D"] as const;
export type OmrFormCode = (typeof OMR_FORM_CODES)[number];

export const OMR_BUBBLE_STATUSES = [
  "selected",
  "blank",
  "double_mark",
  "crossed_out",
  "low_confidence",
] as const;
export type OmrBubbleStatus = (typeof OMR_BUBBLE_STATUSES)[number];

export const OMR_SUBMISSION_STATUSES = [
  "needs_review",
  "verified",
  "synced_to_diag",
] as const;
export type OmrSubmissionStatus = (typeof OMR_SUBMISSION_STATUSES)[number];

export const OMR_DIAGNOSTIC_PHASES = ["pre", "post"] as const;
export type OmrDiagnosticPhase = (typeof OMR_DIAGNOSTIC_PHASES)[number];

export const OMR_ESSAY_DRAFT_STATUSES = ["draft_unconfirmed", "teacher_confirmed"] as const;
export type OmrEssayDraftStatus = (typeof OMR_ESSAY_DRAFT_STATUSES)[number];

export const OMR_AUTO_ACCEPT_CONFIDENCE = 0.85;

export function isOfficialFinalExamType(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === OMR_PROHIBITED_ASSESSMENT_TYPE;
}

// ─── PDPL Zero-Cloud-Image Guard ─────────────────────────────────────────────

const FORBIDDEN_IMAGE_KEY_RE =
  /^(image|img|photo|scan|sheetImage|imageData|imageBase64|dataUrl|rawImage|frame|frameData|blob|png|jpeg|jpg|webp|rgba|pixelBuffer|pixels|thumbnail|previewImage|canvasData|fileContent|attachmentBase64)$/i;

const FORBIDDEN_IMAGE_KEY_SUFFIX_RE =
  /(ImageBase64|DataUrl|ImageData|PixelBuffer|Pixels|RawImage|SheetImage|Thumbnail)$/i;

const DATA_IMAGE_URI_RE = /data\s*:\s*image\/[a-z0-9.+-]+/i;
const BASE64_IMAGE_MAGIC_RE = /^(\/9j\/|iVBORw0KGgo|R0lGOD[79]a|UklGR)/;
const LONG_PURE_BASE64_RE = /^[A-Za-z0-9+/=\s]{2048,}$/;

export function containsForbiddenImagePayload(
  value: unknown,
  depth = 0,
): { detected: boolean; reason?: string } {
  if (depth > 12 || value === null || value === undefined) {
    return { detected: false };
  }

  if (
    value instanceof Uint8Array ||
    value instanceof Uint8ClampedArray ||
    value instanceof ArrayBuffer ||
    (typeof Buffer !== "undefined" && Buffer.isBuffer(value))
  ) {
    return { detected: true, reason: "binary_buffer_payload" };
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (DATA_IMAGE_URI_RE.test(trimmed)) {
      return { detected: true, reason: "data_image_uri" };
    }
    if (trimmed.length >= 64 && BASE64_IMAGE_MAGIC_RE.test(trimmed)) {
      return { detected: true, reason: "base64_image_magic_header" };
    }
    if (trimmed.length >= 2048 && LONG_PURE_BASE64_RE.test(trimmed)) {
      return { detected: true, reason: "large_base64_blob" };
    }
    return { detected: false };
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const check = containsForbiddenImagePayload(value[i], depth + 1);
      if (check.detected) return check;
    }
    return { detected: false };
  }

  if (typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_IMAGE_KEY_RE.test(key) || FORBIDDEN_IMAGE_KEY_SUFFIX_RE.test(key)) {
        if (entry !== undefined && entry !== null && entry !== "") {
          return { detected: true, reason: `forbidden_key:${key}` };
        }
      }
      const check = containsForbiddenImagePayload(entry, depth + 1);
      if (check.detected) return check;
    }
  }

  return { detected: false };
}

// ─── Core Zod Schemas ────────────────────────────────────────────────────────

export const omrAllowedAssessmentTypeSchema = z.enum(OMR_ALLOWED_ASSESSMENT_TYPES);
export const omrAssessmentTypeInputSchema = z.enum(OMR_ALL_ASSESSMENT_TYPES);
export const omrSheetLayoutSchema = z.enum(OMR_SHEET_LAYOUTS);
export const omrChoiceCountSchema = z.union([z.literal(4), z.literal(5)]);
export const omrFormCodeSchema = z.enum(OMR_FORM_CODES);
export const omrBubbleStatusSchema = z.enum(OMR_BUBBLE_STATUSES);
export const omrSubmissionStatusSchema = z.enum(OMR_SUBMISSION_STATUSES);
export const omrDiagnosticPhaseSchema = z.enum(OMR_DIAGNOSTIC_PHASES);

export const omrQuestionKeySchema = z.object({
  questionNumber: z.number().int().min(1).max(OMR_MAX_QUESTIONS),
  correctChoiceIndex: z.number().int().min(0).max(4).nullable(),
  acceptedChoiceIndices: z.array(z.number().int().min(0).max(4)).max(5).optional(),
  points: z.number().finite().positive().max(100).default(1),
  skillTag: z.string().trim().max(120).optional(),
  cancelled: z.boolean().optional(),
});

export type OmrQuestionKey = z.infer<typeof omrQuestionKeySchema>;

export const omrQrPayloadSchema = z.object({
  v: z.literal(1),
  assessmentId: z.number().int().positive(),
  sheetLayout: omrSheetLayoutSchema,
  questionCount: z.number().int().min(OMR_MIN_QUESTIONS).max(OMR_MAX_QUESTIONS),
  choiceCount: omrChoiceCountSchema,
  formCode: omrFormCodeSchema.optional(),
  studentCode: z.string().trim().max(64).optional(),
  sheetNonce: z.string().trim().max(64).optional(),
});

export type OmrQrPayload = z.infer<typeof omrQrPayloadSchema>;

export const omrScannedQuestionAnswerSchema = z.object({
  questionNumber: z.number().int().min(1).max(OMR_MAX_QUESTIONS),
  selectedChoiceIndex: z.number().int().min(0).max(4).nullable(),
  selectedChoiceLabel: z.string().trim().max(8).nullable().optional(),
  status: omrBubbleStatusSchema,
  confidence: z.number().finite().min(0).max(1),
  fillRatios: z.array(z.number().finite().min(0).max(1)).min(4).max(5),
  crossedOutIndices: z.array(z.number().int().min(0).max(4)).max(5).optional(),
  suggestedChoiceIndex: z.number().int().min(0).max(4).nullable().optional(),
  needsHitl: z.boolean(),
});

export type OmrScannedQuestionAnswer = z.infer<typeof omrScannedQuestionAnswerSchema>;

export const omrHitlOverrideSchema = z.object({
  questionNumber: z.number().int().min(1).max(OMR_MAX_QUESTIONS),
  previousChoiceIndex: z.number().int().min(0).max(4).nullable(),
  resolvedChoiceIndex: z.number().int().min(0).max(4).nullable(),
  resolutionAction: z.enum(["accept_choice", "mark_blank", "mark_double_zero"]),
  reason: z.string().trim().max(240).optional(),
  resolvedByUserId: z.number().int().positive().optional(),
  resolvedAt: z.string().datetime().optional(),
});

export type OmrHitlOverride = z.infer<typeof omrHitlOverrideSchema>;

export const omrCvScanResultSchema = z.object({
  schemaVersion: z.literal(1),
  assessmentId: z.number().int().positive().optional(),
  sheetLayout: omrSheetLayoutSchema,
  questionCount: z.number().int().min(OMR_MIN_QUESTIONS).max(OMR_MAX_QUESTIONS),
  choiceCount: omrChoiceCountSchema,
  formCode: omrFormCodeSchema.default("A"),
  studentCode: z.string().trim().max(64).optional(),
  sheetNonce: z.string().trim().max(64).optional(),
  orientationDeg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  fiducialsDetected: z.number().int().min(0).max(4),
  meanConfidence: z.number().finite().min(0).max(1),
  needsHitlCount: z.number().int().min(0).max(OMR_MAX_QUESTIONS),
  answers: z.array(omrScannedQuestionAnswerSchema).min(1).max(OMR_MAX_QUESTIONS),
  processingTimeMs: z.number().finite().min(0),
  warnings: z.array(z.string().max(240)).max(20).default([]),
});

export type OmrCvScanResult = z.infer<typeof omrCvScanResultSchema>;

// ─── PDF Sheet Render Spec (Shared between sheet-cv & schema-api) ────────────

export interface OmrSheetRenderSpec {
  assessmentId: number;
  title: string;
  subject?: string | null;
  grade?: string | null;
  assessmentType: OmrAssessmentTypeInput;
  sheetLayout: OmrSheetLayout;
  questionCount: number;
  choiceCount: OmrChoiceCount;
  formCode: OmrFormCode;
  schoolName?: string | null;
  teacherName?: string | null;
  studentCode?: string | null;
  studentName?: string | null;
  sheetNonce?: string | null;
  numeralMode?: "arabic" | "western";
}

export interface OmrSheetRenderOutput {
  pdfBuffer: Buffer;
  filename: string;
  mimeType: "application/pdf";
  qrPayload: OmrQrPayload;
  headerNoticeAr: string;
}

// ─── API Input Schemas ───────────────────────────────────────────────────────

export const omrCreateAssessmentInputSchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(2).max(200),
  subject: z.string().trim().max(120).optional(),
  grade: z.string().trim().max(120).optional(),
  assessmentType: omrAssessmentTypeInputSchema,
  sheetLayout: omrSheetLayoutSchema.default("a4_30_rtl"),
  questionCount: z.number().int().min(OMR_MIN_QUESTIONS).max(OMR_MAX_QUESTIONS),
  choiceCount: omrChoiceCountSchema.default(4),
  formCode: omrFormCodeSchema.default("A"),
  answerKey: z.array(omrQuestionKeySchema).min(OMR_MIN_QUESTIONS).max(OMR_MAX_QUESTIONS),
  passThresholdPercent: z.number().finite().min(10).max(100).default(60),
  diagnosticPairId: z.number().int().positive().nullable().optional(),
  diagnosticPhase: omrDiagnosticPhaseSchema.nullable().optional(),
});

export type OmrCreateAssessmentInput = z.infer<typeof omrCreateAssessmentInputSchema>;

export const omrUpdateAssessmentKeyInputSchema = z.object({
  assessmentId: z.number().int().positive(),
  title: z.string().trim().min(2).max(200).optional(),
  subject: z.string().trim().max(120).optional(),
  grade: z.string().trim().max(120).optional(),
  passThresholdPercent: z.number().finite().min(10).max(100).optional(),
  answerKey: z.array(omrQuestionKeySchema).min(OMR_MIN_QUESTIONS).max(OMR_MAX_QUESTIONS),
});

export type OmrUpdateAssessmentKeyInput = z.infer<typeof omrUpdateAssessmentKeyInputSchema>;

export const omrIngestSubmissionBaseSchema = z.object({
  assessmentId: z.number().int().positive(),
  studentCode: z.string().trim().min(1).max(64),
  studentName: z.string().trim().max(160).optional(),
  formCode: omrFormCodeSchema.default("A"),
  sheetNonce: z.string().trim().min(4).max(64).optional(),
  idempotencyKey: z.string().trim().min(6).max(128),
  replaceExisting: z.boolean().default(false),
  meanConfidence: z.number().finite().min(0).max(1),
  answers: z.array(omrScannedQuestionAnswerSchema).min(1).max(OMR_MAX_QUESTIONS),
  scannedAt: z.string().datetime().optional(),
});

export type OmrIngestSubmissionInput = z.infer<typeof omrIngestSubmissionBaseSchema>;

export const omrResolveHitlInputSchema = z.object({
  submissionId: z.number().int().positive(),
  overrides: z.array(omrHitlOverrideSchema).min(1).max(OMR_MAX_QUESTIONS),
  markVerified: z.boolean().default(true),
});

export type OmrResolveHitlInput = z.infer<typeof omrResolveHitlInputSchema>;

export const omrLinkDiagnosticPairInputSchema = z.object({
  assessmentId: z.number().int().positive(),
  diagnosticPairId: z.number().int().positive().nullable().optional(),
  phase: omrDiagnosticPhaseSchema,
  createNewPairTitle: z.string().trim().min(2).max(200).optional(),
});

export type OmrLinkDiagnosticPairInput = z.infer<typeof omrLinkDiagnosticPairInputSchema>;

// ─── KS-10 Item Analysis Contracts ───────────────────────────────────────────

export type OmrDifficultyBand = "too_easy" | "easy" | "optimal" | "hard" | "too_hard";
export type OmrDiscriminationBand = "excellent" | "good" | "fair" | "poor" | "negative";

export interface OmrDistractorStat {
  choiceIndex: number;
  choiceLabel: string;
  count: number;
  percentage: number;
  isCorrect: boolean;
  isPlausibleDistractor: boolean;
}

export interface OmrItemMetric {
  questionNumber: number;
  skillTag: string | null;
  correctChoiceIndex: number | null;
  correctChoiceLabel: string | null;
  cancelled: boolean;
  attemptedCount: number;
  correctCount: number;
  blankCount: number;
  doubleMarkCount: number;
  difficultyIndexP: number;
  difficultyBand: OmrDifficultyBand;
  difficultyLabelAr: string;
  discriminationIndexD: number;
  discriminationBand: OmrDiscriminationBand;
  discriminationLabelAr: string;
  distractorDistribution: OmrDistractorStat[];
  flaggedForReview: boolean;
  recommendationAr: string;
}

export interface OmrWeakSkillSummary {
  skillTag: string;
  averageDifficultyP: number;
  questionNumbers: number[];
  masteryPercent: number;
}

export interface OmrItemAnalysisReport {
  assessmentId: number;
  totalSubmissions: number;
  upperGroupSize: number;
  lowerGroupSize: number;
  meanScore: number;
  maxPossibleScore: number;
  meanPercentage: number;
  stdDevScore: number;
  passRatePercent: number;
  passThresholdPercent: number;
  kr20Reliability: number | null;
  kr20InterpretationAr: string;
  items: OmrItemMetric[];
  weakestSkills: OmrWeakSkillSummary[];
  summaryRecommendationsAr: string[];
}

// ─── C-12 Essay Assist Contracts (Mandatory Teacher Confirmation) ────────────

export const omrEssayRubricCriterionSchema = z.object({
  id: z.string().trim().min(1).max(48),
  titleAr: z.string().trim().min(2).max(160),
  descriptionAr: z.string().trim().max(400).optional(),
  maxPoints: z.number().finite().positive().max(100),
  keywords: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
});

export type OmrEssayRubricCriterion = z.infer<typeof omrEssayRubricCriterionSchema>;

export const omrEssayCriterionScoreSchema = z.object({
  criterionId: z.string().trim().min(1).max(48),
  titleAr: z.string().trim().min(1).max(160),
  suggestedPoints: z.number().finite().min(0).max(100),
  maxPoints: z.number().finite().positive().max(100),
  rationaleAr: z.string().trim().max(500),
});

export type OmrEssayCriterionScore = z.infer<typeof omrEssayCriterionScoreSchema>;

export const omrEssaySuggestInputSchema = z.object({
  assessmentId: z.number().int().positive(),
  submissionId: z.number().int().positive().nullable().optional(),
  studentCode: z.string().trim().min(1).max(64),
  questionNumber: z.number().int().min(1).max(OMR_MAX_QUESTIONS),
  questionPromptAr: z.string().trim().min(4).max(1500),
  modelAnswerAr: z.string().trim().max(2000).optional(),
  studentResponseText: z.string().trim().min(1).max(4000),
  rubricCriteria: z.array(omrEssayRubricCriterionSchema).min(1).max(10),
});

export type OmrEssaySuggestInput = z.infer<typeof omrEssaySuggestInputSchema>;

export const omrEssayConfirmInputSchema = z.object({
  draftId: z.number().int().positive(),
  teacherConfirmed: z.boolean(),
  finalScore: z.number().finite().min(0).max(500),
  criterionScores: z.array(omrEssayCriterionScoreSchema).min(1).max(10).optional(),
  teacherNoteAr: z.string().trim().max(800).optional(),
});

export type OmrEssayConfirmInput = z.infer<typeof omrEssayConfirmInputSchema>;

// ─── Offline Queue Contract (UI IndexedDB — Zero Image Blobs) ────────────────

export interface OmrOfflineQueueItem {
  idempotencyKey: string;
  assessmentId: number;
  studentCode: string;
  studentName?: string;
  formCode: OmrFormCode;
  sheetNonce?: string;
  meanConfidence: number;
  answers: OmrScannedQuestionAnswer[];
  createdAt: string;
  syncStatus: "pending" | "syncing" | "synced" | "failed";
  lastError?: string;
}

// ─── Deterministic Scoring Engine (Shared Server + Client) ───────────────────

export interface OmrPerQuestionScore {
  questionNumber: number;
  effectiveChoiceIndex: number | null;
  correctChoiceIndex: number | null;
  isCorrect: boolean;
  isBlank: boolean;
  isDoubleMark: boolean;
  isCancelled: boolean;
  wasOverridden: boolean;
  earnedPointsMilli: number;
  maxPointsMilli: number;
}

export interface OmrScoreComputation {
  earnedPointsMilli: number;
  maxPointsMilli: number;
  score: number;
  maxScore: number;
  percentage: number;
  correctCount: number;
  incorrectCount: number;
  blankCount: number;
  doubleMarkCount: number;
  flaggedQuestionNumbers: number[];
  perQuestion: OmrPerQuestionScore[];
}

export function scoreOmrSubmission(params: {
  answerKey: readonly OmrQuestionKey[];
  rawAnswers: readonly OmrScannedQuestionAnswer[];
  overrides?: readonly OmrHitlOverride[];
}): OmrScoreComputation {
  const answerByQ = new Map<number, OmrScannedQuestionAnswer>();
  for (const ans of params.rawAnswers) {
    answerByQ.set(ans.questionNumber, ans);
  }
  const overrideByQ = new Map<number, OmrHitlOverride>();
  for (const ov of params.overrides ?? []) {
    overrideByQ.set(ov.questionNumber, ov);
  }

  let earnedPointsMilli = 0;
  let maxPointsMilli = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let blankCount = 0;
  let doubleMarkCount = 0;
  const flaggedQuestionNumbers: number[] = [];
  const perQuestion: OmrPerQuestionScore[] = [];

  const sortedKeys = [...params.answerKey].sort((a, b) => a.questionNumber - b.questionNumber);

  for (const key of sortedKeys) {
    const raw = answerByQ.get(key.questionNumber);
    const override = overrideByQ.get(key.questionNumber);
    const qMaxMilli = Math.round(key.points * 1000);
    const isCancelled = Boolean(key.cancelled);

    let effectiveChoiceIndex: number | null = raw?.selectedChoiceIndex ?? null;
    let isBlank = false;
    let isDoubleMark = false;
    let wasOverridden = false;

    if (override) {
      wasOverridden = true;
      if (override.resolutionAction === "accept_choice") {
        effectiveChoiceIndex = override.resolvedChoiceIndex;
        isBlank = effectiveChoiceIndex === null;
      } else if (override.resolutionAction === "mark_blank") {
        effectiveChoiceIndex = null;
        isBlank = true;
      } else {
        effectiveChoiceIndex = null;
        isDoubleMark = true;
      }
    } else if (raw) {
      if (raw.needsHitl) {
        flaggedQuestionNumbers.push(key.questionNumber);
      }
      if (raw.status === "double_mark") {
        isDoubleMark = true;
        effectiveChoiceIndex = null;
      } else if (raw.status === "blank" || raw.selectedChoiceIndex === null) {
        isBlank = true;
        effectiveChoiceIndex = null;
      }
    } else {
      isBlank = true;
    }

    const acceptedSet = new Set<number>();
    if (key.correctChoiceIndex !== null && key.correctChoiceIndex !== undefined) {
      acceptedSet.add(key.correctChoiceIndex);
    }
    for (const idx of key.acceptedChoiceIndices ?? []) {
      acceptedSet.add(idx);
    }

    let isCorrect = false;
    let qEarnedMilli = 0;

    if (isCancelled) {
      // Cancelled question: excluded from denominator or full credit? Excluding from denominator avoids distortion.
      isCorrect = false;
      qEarnedMilli = 0;
    } else {
      maxPointsMilli += qMaxMilli;
      if (!isBlank && !isDoubleMark && effectiveChoiceIndex !== null && acceptedSet.has(effectiveChoiceIndex)) {
        isCorrect = true;
        qEarnedMilli = qMaxMilli;
        earnedPointsMilli += qEarnedMilli;
        correctCount += 1;
      } else if (isDoubleMark) {
        doubleMarkCount += 1;
        incorrectCount += 1;
      } else if (isBlank) {
        blankCount += 1;
        incorrectCount += 1;
      } else {
        incorrectCount += 1;
      }
    }

    perQuestion.push({
      questionNumber: key.questionNumber,
      effectiveChoiceIndex,
      correctChoiceIndex: key.correctChoiceIndex,
      isCorrect,
      isBlank,
      isDoubleMark,
      isCancelled,
      wasOverridden,
      earnedPointsMilli: qEarnedMilli,
      maxPointsMilli: isCancelled ? 0 : qMaxMilli,
    });
  }

  const score = Math.round(earnedPointsMilli) / 1000;
  const maxScore = Math.round(maxPointsMilli) / 1000;
  const percentage =
    maxPointsMilli > 0 ? Math.round((earnedPointsMilli / maxPointsMilli) * 10_000) / 100 : 0;

  return {
    earnedPointsMilli,
    maxPointsMilli,
    score,
    maxScore,
    percentage,
    correctCount,
    incorrectCount,
    blankCount,
    doubleMarkCount,
    flaggedQuestionNumbers,
    perQuestion,
  };
}

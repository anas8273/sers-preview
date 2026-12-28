// ============================================================================
// Shared ExamBuilder & Online Exam Domain Rules (SERS v8.0-S2)
// Pure, strongly typed helpers:
//   - Arabic MCQ labels: أ، ب، ج، د (replacing buggy UTF-16 charCode math!)
//   - Saudi NAT 100/د capacity & 100-mark / time-per-mark / weight validation
//   - Essay & objective decimal point aggregation (0.25, 0.5, 1.5) without float drift
//   - findUnansweredQuestions() pre-submission review guard
// ============================================================================

export const ARABIC_MCQ_STANDARD_LABELS = ["أ", "ب", "ج", "د"] as const;
export const ARABIC_MCQ_LABELS = ["أ", "ب", "ج", "د", "هـ", "و"] as const;

export type ArabicMcqLabel = (typeof ARABIC_MCQ_LABELS)[number];

/** Minimum classroom NAT submission throughput per minute (30–35+ students behind 1 school IP). */
export const SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE = 100 as const;
export const SAUDI_NAT_RATE_LABEL_AR = "NAT 100/د" as const;

export type ExamQuestionType =
  | "multiple-choice"
  | "true-false"
  | "essay"
  | "fill-blank"
  | "short-answer";

export type ExamQuestionLike = {
  id: string;
  type: ExamQuestionType;
  text: string;
  points: number | string;
  options?: readonly string[];
  correctIndex?: number | null;
  correctAnswer?: string | null;
};

/**
 * Returns the canonical Arabic MCQ option letter label (`أ`، `ب`، `ج`، `د`، `هـ`، `و`)
 * for a 0-based option index — never producing corrupted Unicode (`أ، ؤ، إ، ئ`).
 */
export function getArabicMcqLabel(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    return ARABIC_MCQ_LABELS[0];
  }
  return ARABIC_MCQ_LABELS[index] ?? String(index + 1);
}

/**
 * Formats an array of MCQ option texts with canonical Arabic choice labels (`أ`، `ب`، `ج`، `د`).
 */
export function labelArabicMcqOptions(
  options: readonly string[],
): Array<{ index: number; label: string; text: string }> {
  return options.map((text, index) => ({
    index,
    label: getArabicMcqLabel(index),
    text,
  }));
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/**
 * Normalizes a numeric or Arabic-Indic decimal score string (`0.5`, `0.25`, `٢٫٥`, `١.٢٥`)
 * into a clean 2-decimal-place number without floating-point artifacts.
 */
export function normalizeDecimalPoints(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return Math.round(raw * 100) / 100;
  }
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .replace(/[٠-٩]/g, ch => String(ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/\u066B/g, ".")
    .replace(/،/g, ".");
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100) / 100;
}

function toHundredths(val: number): number {
  return Math.round(val * 100);
}

function fromHundredths(hundredths: number): number {
  return Math.round(hundredths) / 100;
}

export function isSubjectiveQuestionType(type: ExamQuestionType): boolean {
  return type === "essay" || type === "short-answer";
}

export type ExamPointsAggregation = {
  totalPoints: number;
  objectivePoints: number;
  essayPoints: number;
  questionCount: number;
  objectiveCount: number;
  essayCount: number;
  requiresManualReview: boolean;
  hasDecimalPoints: boolean;
  invalidPointQuestionIds: string[];
  byType: Record<string, { count: number; points: number }>;
};

/**
 * Aggregates exam question points (objective + essay/subjective) with exact
 * decimal arithmetic (`0.25`, `0.5`, `1.5`, etc.) using integer hundredths.
 */
export function aggregateExamPoints(
  questions: readonly ExamQuestionLike[],
): ExamPointsAggregation {
  let totalH = 0;
  let objectiveH = 0;
  let essayH = 0;
  let objectiveCount = 0;
  let essayCount = 0;
  let hasDecimalPoints = false;
  const invalidPointQuestionIds: string[] = [];
  const byTypeH: Record<string, { count: number; pointsH: number }> = {};

  for (const q of questions) {
    const pts = normalizeDecimalPoints(q.points);
    if (pts === null || pts <= 0) {
      invalidPointQuestionIds.push(q.id);
      continue;
    }
    const h = toHundredths(pts);
    if (h % 100 !== 0) {
      hasDecimalPoints = true;
    }
    totalH += h;
    if (isSubjectiveQuestionType(q.type)) {
      essayH += h;
      essayCount += 1;
    } else {
      objectiveH += h;
      objectiveCount += 1;
    }

    const bucket = byTypeH[q.type] ?? { count: 0, pointsH: 0 };
    bucket.count += 1;
    bucket.pointsH += h;
    byTypeH[q.type] = bucket;
  }

  const byType: Record<string, { count: number; points: number }> = {};
  for (const [key, val] of Object.entries(byTypeH)) {
    byType[key] = {
      count: val.count,
      points: fromHundredths(val.pointsH),
    };
  }

  return {
    totalPoints: fromHundredths(totalH),
    objectivePoints: fromHundredths(objectiveH),
    essayPoints: fromHundredths(essayH),
    questionCount: questions.length,
    objectiveCount,
    essayCount,
    requiresManualReview: essayCount > 0,
    hasDecimalPoints,
    invalidPointQuestionIds,
    byType,
  };
}

export type SaudiNatExamValidationInput = {
  questions: readonly ExamQuestionLike[];
  /** Target total mark scale (e.g. 100 for standard Saudi NAT/final scale, or 20/40/etc.) */
  targetMaxScore?: number;
  /** Exam duration in minutes for time-per-mark check */
  durationMinutes?: number;
  /** Optional blueprint skill weights (must sum to 100%) */
  skillWeights?: ReadonlyArray<{ name: string; weightPercent: number }>;
  /** Configured NAT classroom submission burst limit (requests/min per IP) */
  natRateLimitPerMinute?: number;
  /** Expected simultaneous students in a single school computer lab */
  expectedLabStudents?: number;
};

export type SaudiNatExamValidationResult = {
  isValid: boolean;
  natCapacityLabel: typeof SAUDI_NAT_RATE_LABEL_AR;
  natRateLimitPerMinute: number;
  natLabCapacitySufficient: boolean;
  aggregation: ExamPointsAggregation;
  targetMaxScore: number;
  marksMatchTarget: boolean;
  minutesPerMark: number | null;
  weightSum: number | null;
  weightsValid: boolean;
  errors: string[];
  warnings: string[];
};

/**
 * Validates Saudi NAT `100/د` exam rules:
 * - School computer lab NAT throughput >= 100 requests/minute (`NAT 100/د`)
 * - Total question marks match target scale (default `100` marks, supporting `0.25`/`0.5` decimals)
 * - Time-per-mark sanity bounds (minutes / totalPoints)
 * - Blueprint skill weight sum === `100%`
 */
export function validateSaudiNatExamPolicy(
  input: SaudiNatExamValidationInput,
): SaudiNatExamValidationResult {
  const aggregation = aggregateExamPoints(input.questions);
  const targetMaxScore = input.targetMaxScore ?? 100;
  const natRateLimitPerMinute =
    input.natRateLimitPerMinute ?? SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE;
  const expectedLabStudents = input.expectedLabStudents ?? 35;

  const errors: string[] = [];
  const warnings: string[] = [];

  if (aggregation.questionCount === 0) {
    errors.push("يجب إضافة سؤال واحد على الأقل قبل اعتماد الاختبار.");
  }

  if (aggregation.invalidPointQuestionIds.length > 0) {
    errors.push(
      `توجد أسئلة بدرجات غير صالحة (${aggregation.invalidPointQuestionIds.length}) — يجب أن تكون الدرجة أكبر من صفر.`,
    );
  }

  if (!Number.isFinite(targetMaxScore) || targetMaxScore <= 0) {
    errors.push("الدرجة العظمى للاختبار يجب أن تكون أكبر من صفر.");
  }

  const marksDiffH = Math.abs(toHundredths(aggregation.totalPoints) - toHundredths(targetMaxScore));
  const marksMatchTarget = marksDiffH === 0;
  if (aggregation.questionCount > 0 && !marksMatchTarget) {
    errors.push(
      `مجموع درجات الأسئلة (${aggregation.totalPoints}) لا يطابق الدرجة المستهدفة للاختبار (${targetMaxScore}).`,
    );
  }

  const natLabCapacitySufficient =
    natRateLimitPerMinute >= SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE &&
    natRateLimitPerMinute >= expectedLabStudents;
  if (!natLabCapacitySufficient) {
    errors.push(
      `حد تسليمات معامل المدرسة (${natRateLimitPerMinute} طلب/دقيقة) أقل من متطلب NAT 100/د (${SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE} طلب/دقيقة).`,
    );
  }

  let minutesPerMark: number | null = null;
  if (input.durationMinutes !== undefined) {
    if (!Number.isFinite(input.durationMinutes) || input.durationMinutes <= 0) {
      errors.push("مدة الاختبار بالدقائق يجب أن تكون أكبر من صفر.");
    } else if (aggregation.totalPoints > 0) {
      minutesPerMark =
        Math.round((input.durationMinutes / aggregation.totalPoints) * 100) / 100;
      if (minutesPerMark < 0.5) {
        warnings.push(
          `زمن الاختبار لكل درجة (${minutesPerMark} دقيقة/درجة) قصير جداً مقارنة بمجموع الدرجات (${aggregation.totalPoints}).`,
        );
      } else if (minutesPerMark > 10) {
        warnings.push(
          `زمن الاختبار لكل درجة (${minutesPerMark} دقيقة/درجة) مرتفع عن المعتاد.`,
        );
      }
    }
  }

  let weightSum: number | null = null;
  let weightsValid = true;
  if (input.skillWeights && input.skillWeights.length > 0) {
    const sumH = input.skillWeights.reduce((acc, s) => {
      if (!Number.isFinite(s.weightPercent) || s.weightPercent < 0) {
        weightsValid = false;
        return acc;
      }
      return acc + toHundredths(s.weightPercent);
    }, 0);
    weightSum = fromHundredths(sumH);
    if (!weightsValid || Math.abs(sumH - 10_000) > 1) {
      weightsValid = false;
      errors.push(`مجموع الأوزان النسبية للمهارات (${weightSum}%) يجب أن يساوي 100%.`);
    }
  }

  if (aggregation.requiresManualReview) {
    warnings.push(
      `يتضمن الاختبار ${aggregation.essayCount} سؤال مقالي (${aggregation.essayPoints} درجة) يتطلب تصحيحاً يدوياً من المعلم.`,
    );
  }

  return {
    isValid: errors.length === 0,
    natCapacityLabel: SAUDI_NAT_RATE_LABEL_AR,
    natRateLimitPerMinute,
    natLabCapacitySufficient,
    aggregation,
    targetMaxScore,
    marksMatchTarget,
    minutesPerMark,
    weightSum,
    weightsValid,
    errors,
    warnings,
  };
}

export type ExamAnswerEntry = {
  questionId: string;
  answer?: unknown;
  selectedIndex?: number | null;
};

export type UnansweredQuestionsReport = {
  unansweredIds: string[];
  unansweredNumbers: number[];
  unansweredCount: number;
  answeredCount: number;
  totalCount: number;
  allAnswered: boolean;
  warningMessageAr: string | null;
};

const INVISIBLE_WS_RE = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;

function isQuestionAnswered(
  question: ExamQuestionLike,
  rawAnswer: unknown,
  explicitSelectedIndex?: number | null,
): boolean {
  if (question.type === "multiple-choice") {
    const maxOpts = question.options?.length ?? 0;
    const candidateIdx =
      explicitSelectedIndex !== undefined && explicitSelectedIndex !== null
        ? explicitSelectedIndex
        : typeof rawAnswer === "number"
          ? rawAnswer
          : null;
    if (candidateIdx !== null) {
      return (
        Number.isInteger(candidateIdx) &&
        candidateIdx >= 0 &&
        (maxOpts === 0 || candidateIdx < maxOpts)
      );
    }
    if (typeof rawAnswer === "string") {
      return rawAnswer.replace(INVISIBLE_WS_RE, "").trim().length > 0;
    }
    return false;
  }

  if (question.type === "true-false") {
    if (typeof rawAnswer === "boolean") return true;
    if (typeof rawAnswer === "string") {
      const cleaned = rawAnswer.replace(INVISIBLE_WS_RE, "").trim();
      return cleaned.length > 0;
    }
    return false;
  }

  // essay / short-answer / fill-blank
  if (typeof rawAnswer === "string") {
    return rawAnswer.replace(INVISIBLE_WS_RE, "").trim().length > 0;
  }
  if (typeof rawAnswer === "number" && Number.isFinite(rawAnswer)) {
    return true;
  }
  return false;
}

/**
 * Review guard before student submission or teacher export:
 * identifies all unanswered questions (1-based numbers + IDs) and builds a clear Arabic warning.
 */
export function findUnansweredQuestions(
  questions: readonly ExamQuestionLike[],
  answers: Record<string, unknown> | readonly ExamAnswerEntry[],
): UnansweredQuestionsReport {
  const answerMap = new Map<string, { answer?: unknown; selectedIndex?: number | null }>();

  if (Array.isArray(answers)) {
    for (const entry of answers) {
      answerMap.set(entry.questionId, {
        answer: entry.answer,
        selectedIndex: entry.selectedIndex,
      });
    }
  } else {
    for (const [qId, val] of Object.entries(answers)) {
      if (val && typeof val === "object" && !Array.isArray(val) && ("answer" in val || "selectedIndex" in val)) {
        const obj = val as { answer?: unknown; selectedIndex?: number | null };
        answerMap.set(qId, { answer: obj.answer, selectedIndex: obj.selectedIndex });
      } else {
        answerMap.set(qId, { answer: val });
      }
    }
  }

  const unansweredIds: string[] = [];
  const unansweredNumbers: number[] = [];

  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i]!;
    const entry = answerMap.get(q.id);
    const answered = entry
      ? isQuestionAnswered(q, entry.answer, entry.selectedIndex)
      : false;
    if (!answered) {
      unansweredIds.push(q.id);
      unansweredNumbers.push(i + 1);
    }
  }

  const totalCount = questions.length;
  const unansweredCount = unansweredIds.length;
  const answeredCount = totalCount - unansweredCount;
  const allAnswered = unansweredCount === 0;

  let warningMessageAr: string | null = null;
  if (!allAnswered) {
    const numsText = unansweredNumbers.join("، ");
    if (unansweredCount === 1) {
      warningMessageAr = `يوجد سؤال واحد لم تتم الإجابة عنه بعد (السؤال ${numsText}) — يرجى المراجعة قبل التسليم.`;
    } else if (unansweredCount === 2) {
      warningMessageAr = `يوجد سؤالان لم تتم الإجابة عنهما بعد (الأسئلة: ${numsText}) — يرجى المراجعة قبل التسليم.`;
    } else {
      warningMessageAr = `توجد ${unansweredCount} أسئلة لم تتم الإجابة عنها بعد (الأسئلة: ${numsText}) — يرجى المراجعة قبل التسليم.`;
    }
  }

  return {
    unansweredIds,
    unansweredNumbers,
    unansweredCount,
    answeredCount,
    totalCount,
    allAnswered,
    warningMessageAr,
  };
}

/**
 * Validates question answer keys prior to publishing an online exam
 * (guards against missing true-false / fill-blank keys and invalid MCQ correctIndex).
 */
export function validateExamQuestionAnswerKeys(
  questions: readonly ExamQuestionLike[],
): { valid: boolean; issues: Array<{ questionId: string; questionNumber: number; reasonAr: string }> } {
  const issues: Array<{ questionId: string; questionNumber: number; reasonAr: string }> = [];

  questions.forEach((q, idx) => {
    const num = idx + 1;
    if (!q.text || !q.text.replace(INVISIBLE_WS_RE, "").trim()) {
      issues.push({ questionId: q.id, questionNumber: num, reasonAr: "نص السؤال فارغ" });
    }
    if (q.type === "multiple-choice") {
      const opts = q.options ?? [];
      if (opts.length < 2 || opts.length > ARABIC_MCQ_LABELS.length) {
        issues.push({
          questionId: q.id,
          questionNumber: num,
          reasonAr: `عدد خيارات الاختيار من متعدد يجب أن يكون بين 2 و ${ARABIC_MCQ_LABELS.length}`,
        });
      }
      if (
        q.correctIndex === undefined ||
        q.correctIndex === null ||
        !Number.isInteger(q.correctIndex) ||
        q.correctIndex < 0 ||
        q.correctIndex >= opts.length
      ) {
        issues.push({
          questionId: q.id,
          questionNumber: num,
          reasonAr: "يجب تحديد الإجابة الصحيحة لسؤال الاختيار من متعدد",
        });
      }
    } else if (q.type === "true-false") {
      const ans = (q.correctAnswer ?? "").trim();
      if (ans !== "صح" && ans !== "خطأ") {
        issues.push({
          questionId: q.id,
          questionNumber: num,
          reasonAr: "يجب تحديد مفتاح الإجابة (صح أو خطأ) لسؤال الصح والخطأ",
        });
      }
    } else if (q.type === "fill-blank") {
      const ans = (q.correctAnswer ?? "").replace(INVISIBLE_WS_RE, "").trim();
      if (!ans) {
        issues.push({
          questionId: q.id,
          questionNumber: num,
          reasonAr: "يجب تحديد الإجابة النموذجية لسؤال أكمل الفراغ",
        });
      }
    }
  });

  return { valid: issues.length === 0, issues };
}

import { z } from "zod";
import {
  getOmrChoiceLabels,
  scoreOmrSubmission,
  type OmrChoiceCount,
  type OmrDifficultyBand,
  type OmrDiscriminationBand,
  type OmrDistractorStat,
  type OmrEssayCriterionScore,
  type OmrEssayRubricCriterion,
  type OmrHitlOverride,
  type OmrItemAnalysisReport,
  type OmrItemMetric,
  type OmrQuestionKey,
  type OmrScannedQuestionAnswer,
  type OmrWeakSkillSummary,
} from "../shared/omr-contracts";
import { getConfiguredGeminiKeySlots } from "./ai-provider-policy";
import { invokeAiRouter2026 } from "./ai-router-2026";

// ─── Numeric Helpers ─────────────────────────────────────────────────────────

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function roundHalfPoint(value: number): number {
  return Math.round(value * 2) / 2;
}

// ─── KS-10: Item Analysis (P, D upper/lower 27%, Distractors, KR-20) ─────────

export interface OmrAnalyticsSubmissionInput {
  studentCode: string;
  rawAnswers: readonly OmrScannedQuestionAnswer[];
  teacherOverrides?: readonly OmrHitlOverride[];
}

function classifyDifficulty(p: number): {
  band: OmrDifficultyBand;
  labelAr: string;
} {
  if (p > 0.85) return { band: "too_easy", labelAr: "سهلة جداً" };
  if (p > 0.7) return { band: "easy", labelAr: "سهلة" };
  if (p >= 0.3) return { band: "optimal", labelAr: "مثالية" };
  if (p >= 0.15) return { band: "hard", labelAr: "صعبة" };
  return { band: "too_hard", labelAr: "صعبة جداً" };
}

function classifyDiscrimination(d: number): {
  band: OmrDiscriminationBand;
  labelAr: string;
} {
  if (d >= 0.4) return { band: "excellent", labelAr: "تمييز ممتاز" };
  if (d >= 0.3) return { band: "good", labelAr: "تمييز جيد" };
  if (d >= 0.2) return { band: "fair", labelAr: "تمييز مقبول" };
  if (d >= 0) return { band: "poor", labelAr: "تمييز ضعيف" };
  return { band: "negative", labelAr: "تمييز سالب" };
}

function interpretKr20Ar(kr20: number | null): string {
  if (kr20 === null) {
    return "يتطلب حساب معامل الثبات (KR-20) وجود فقرتين نشطتين وطالبين على الأقل بتباين في الدرجات.";
  }
  if (kr20 >= 0.8) {
    return "ثبات مرتفع وممتاز — الاختبار موثوق جداً لقياس المهارات المستهدفة.";
  }
  if (kr20 >= 0.7) {
    return "ثبات جيد ومقبول تربوياً للاختبارات التشخيصية والتكوينية.";
  }
  if (kr20 >= 0.5) {
    return "ثبات متوسط — يُوصى بمراجعة الفقرات ضعيفة التمييز أو إضافة فقرات داعمة.";
  }
  return "ثبات منخفض — يُوصى بمراجعة صياغة الأسئلة ومفتاح الإجابة وتوازن مستويات الصعوبة.";
}

function buildItemRecommendationAr(params: {
  cancelled: boolean;
  p: number;
  d: number;
  doubleMarkCount: number;
  blankCount: number;
  total: number;
  nonPlausibleDistractors: number;
  skillTag: string | null;
}): string {
  if (params.cancelled) {
    return "فقرة ملغاة ومستبعدة من حساب الدرجة الكلية.";
  }
  if (params.total === 0) {
    return "لا توجد استجابات ممسوحة بعد لهذه الفقرة.";
  }
  if (params.d < 0) {
    return "تنبيه عاجل: معامل التمييز سالب — تحقق من صحة مفتاح الإجابة أو وجود لبس في صياغة السؤال.";
  }
  if (params.p < 0.25) {
    return params.skillTag
      ? `فقرة صعبة جداً (نسبة الإتقان ${Math.round(params.p * 100)}%) — يُوصى بإدراج مهارة «${params.skillTag}» ضمن الخطة العلاجية.`
      : `فقرة صعبة جداً (نسبة الإتقان ${Math.round(params.p * 100)}%) — تحتاج إعادة شرح أو تضمينها في الخطة العلاجية.`;
  }
  if (params.p > 0.9 && params.d < 0.2) {
    return "فقرة شديدة السهولة ولم تميّز بين مستويات الطلاب — يُقترح رفع مستوى التفكير في التطبيق القادم.";
  }
  if (params.d < 0.2 && params.total >= 4) {
    return "تمييز ضعيف — راجع فعالية المشتتات أو وضوح صياغة البدائل.";
  }
  if (params.doubleMarkCount / params.total >= 0.15) {
    return "نسبة تظليل مزدوج مرتفعة — راجع وضوح بدائل السؤال أو إرشادات التظليل.";
  }
  if (params.nonPlausibleDistractors >= 2) {
    return "أداء الفقرة جيد إجمالاً مع وجود مشتتات غير جاذبة يمكن تحسينها مستقبلاً.";
  }
  return "فقرة متوازنة وفعّالة في التمييز بين مستويات إتقان الطلاب.";
}

export function computeOmrItemAnalysis(params: {
  assessmentId: number;
  choiceCount: OmrChoiceCount;
  answerKey: readonly OmrQuestionKey[];
  passThresholdPercent: number;
  submissions: readonly OmrAnalyticsSubmissionInput[];
}): OmrItemAnalysisReport {
  const labels = getOmrChoiceLabels(params.choiceCount);
  const sortedKey = [...params.answerKey].sort((a, b) => a.questionNumber - b.questionNumber);
  const totalSubmissions = params.submissions.length;

  const scoredRows = params.submissions.map(sub => {
    const computed = scoreOmrSubmission({
      answerKey: sortedKey,
      rawAnswers: sub.rawAnswers,
      overrides: sub.teacherOverrides,
    });
    return {
      studentCode: sub.studentCode,
      computed,
    };
  });

  const maxPossibleScore =
    sortedKey
      .filter(k => !k.cancelled)
      .reduce((acc, k) => acc + Math.round(k.points * 1000), 0) / 1000;

  let meanScore = 0;
  let stdDevScore = 0;
  let meanPercentage = 0;
  let passRatePercent = 0;

  if (totalSubmissions > 0) {
    const totalScoreSum = scoredRows.reduce((acc, r) => acc + r.computed.score, 0);
    meanScore = round2(totalScoreSum / totalSubmissions);
    meanPercentage =
      maxPossibleScore > 0 ? round2((meanScore / maxPossibleScore) * 100) : 0;

    const variance =
      scoredRows.reduce((acc, r) => {
        const diff = r.computed.score - meanScore;
        return acc + diff * diff;
      }, 0) / totalSubmissions;
    stdDevScore = round2(Math.sqrt(variance));

    const passedCount = scoredRows.filter(
      r => r.computed.percentage >= params.passThresholdPercent,
    ).length;
    passRatePercent = round2((passedCount / totalSubmissions) * 100);
  }

  // Kelley upper/lower 27% groups (deterministic tie-break by studentCode)
  const sortedByScore = [...scoredRows].sort((a, b) => {
    if (b.computed.earnedPointsMilli !== a.computed.earnedPointsMilli) {
      return b.computed.earnedPointsMilli - a.computed.earnedPointsMilli;
    }
    return a.studentCode.localeCompare(b.studentCode);
  });

  const groupSize =
    totalSubmissions >= 2
      ? Math.max(1, Math.min(Math.floor(totalSubmissions / 2), Math.round(totalSubmissions * 0.27)))
      : 0;
  const upperGroup = groupSize > 0 ? sortedByScore.slice(0, groupSize) : [];
  const lowerGroup = groupSize > 0 ? sortedByScore.slice(totalSubmissions - groupSize) : [];

  const items: OmrItemMetric[] = [];
  const activeKeyItems = sortedKey.filter(k => !k.cancelled);
  let sumPq = 0;

  for (let keyIdx = 0; keyIdx < sortedKey.length; keyIdx += 1) {
    const key = sortedKey[keyIdx]!;
    const isCancelled = Boolean(key.cancelled);
    const acceptedSet = new Set<number>();
    if (key.correctChoiceIndex !== null && key.correctChoiceIndex !== undefined) {
      acceptedSet.add(key.correctChoiceIndex);
    }
    for (const idx of key.acceptedChoiceIndices ?? []) {
      acceptedSet.add(idx);
    }

    const choiceCounts = new Array<number>(params.choiceCount).fill(0);
    let correctCount = 0;
    let blankCount = 0;
    let doubleMarkCount = 0;
    let attemptedCount = 0;

    for (const row of scoredRows) {
      const qScore = row.computed.perQuestion[keyIdx];
      if (!qScore) continue;
      if (qScore.isDoubleMark) {
        doubleMarkCount += 1;
      } else if (qScore.isBlank || qScore.effectiveChoiceIndex === null) {
        blankCount += 1;
      } else {
        attemptedCount += 1;
        if (qScore.effectiveChoiceIndex >= 0 && qScore.effectiveChoiceIndex < params.choiceCount) {
          choiceCounts[qScore.effectiveChoiceIndex] =
            (choiceCounts[qScore.effectiveChoiceIndex] ?? 0) + 1;
        }
      }
      if (qScore.isCorrect) {
        correctCount += 1;
      }
    }

    const p = totalSubmissions > 0 ? round4(correctCount / totalSubmissions) : 0;
    if (!isCancelled && totalSubmissions > 0) {
      sumPq += p * (1 - p);
    }

    let d = 0;
    if (groupSize > 0) {
      const upperCorrect = upperGroup.filter(r => r.computed.perQuestion[keyIdx]?.isCorrect).length;
      const lowerCorrect = lowerGroup.filter(r => r.computed.perQuestion[keyIdx]?.isCorrect).length;
      d = round4(upperCorrect / groupSize - lowerCorrect / groupSize);
    }

    const diffClass = classifyDifficulty(p);
    const discClass = classifyDiscrimination(d);

    const distractorDistribution: OmrDistractorStat[] = [];
    let nonPlausibleDistractors = 0;
    for (let c = 0; c < params.choiceCount; c += 1) {
      const count = choiceCounts[c] ?? 0;
      const percentage = totalSubmissions > 0 ? round2((count / totalSubmissions) * 100) : 0;
      const isCorrect = acceptedSet.has(c);
      const isPlausibleDistractor = !isCorrect && totalSubmissions > 0 && count / totalSubmissions >= 0.05;
      if (!isCorrect && !isPlausibleDistractor && totalSubmissions >= 4) {
        nonPlausibleDistractors += 1;
      }
      distractorDistribution.push({
        choiceIndex: c,
        choiceLabel: labels[c] ?? String(c + 1),
        count,
        percentage,
        isCorrect,
        isPlausibleDistractor,
      });
    }

    const flaggedForReview =
      !isCancelled && totalSubmissions >= 2 && (d < 0.15 || p < 0.2 || p > 0.92);

    const recommendationAr = buildItemRecommendationAr({
      cancelled: isCancelled,
      p,
      d,
      doubleMarkCount,
      blankCount,
      total: totalSubmissions,
      nonPlausibleDistractors,
      skillTag: key.skillTag?.trim() || null,
    });

    items.push({
      questionNumber: key.questionNumber,
      skillTag: key.skillTag?.trim() || null,
      correctChoiceIndex: key.correctChoiceIndex,
      correctChoiceLabel:
        key.correctChoiceIndex !== null && key.correctChoiceIndex !== undefined
          ? (labels[key.correctChoiceIndex] ?? null)
          : null,
      cancelled: isCancelled,
      attemptedCount,
      correctCount,
      blankCount,
      doubleMarkCount,
      difficultyIndexP: p,
      difficultyBand: diffClass.band,
      difficultyLabelAr: diffClass.labelAr,
      discriminationIndexD: d,
      discriminationBand: discClass.band,
      discriminationLabelAr: discClass.labelAr,
      distractorDistribution,
      flaggedForReview,
      recommendationAr,
    });
  }

  // Kuder-Richardson Formula 20 (KR-20) over active dichotomous items
  let kr20Reliability: number | null = null;
  const k = activeKeyItems.length;
  if (k >= 2 && totalSubmissions >= 2) {
    const dichotomousTotals = scoredRows.map(row =>
      row.computed.perQuestion.reduce((acc, q) => acc + (!q.isCancelled && q.isCorrect ? 1 : 0), 0),
    );
    const meanBinary =
      dichotomousTotals.reduce((acc, val) => acc + val, 0) / totalSubmissions;
    const sampleVariance =
      dichotomousTotals.reduce((acc, val) => {
        const diff = val - meanBinary;
        return acc + diff * diff;
      }, 0) /
      (totalSubmissions - 1);

    if (sampleVariance > 1e-9) {
      const rawKr20 = (k / (k - 1)) * (1 - sumPq / sampleVariance);
      kr20Reliability = round4(Math.max(-1, Math.min(1, rawKr20)));
    }
  }

  // Weakest skills aggregation
  const skillBuckets = new Map<string, { sumP: number; count: number; questions: number[] }>();
  for (const item of items) {
    if (item.cancelled || !item.skillTag) continue;
    const bucket = skillBuckets.get(item.skillTag) ?? { sumP: 0, count: 0, questions: [] };
    bucket.sumP += item.difficultyIndexP;
    bucket.count += 1;
    bucket.questions.push(item.questionNumber);
    skillBuckets.set(item.skillTag, bucket);
  }

  const weakestSkills: OmrWeakSkillSummary[] = Array.from(skillBuckets.entries())
    .map(([skillTag, bucket]) => {
      const avgP = bucket.count > 0 ? round4(bucket.sumP / bucket.count) : 0;
      return {
        skillTag,
        averageDifficultyP: avgP,
        questionNumbers: bucket.questions,
        masteryPercent: round2(avgP * 100),
      };
    })
    .sort((a, b) => a.averageDifficultyP - b.averageDifficultyP)
    .slice(0, 6);

  // Summary pedagogical recommendations
  const summaryRecommendationsAr: string[] = [];
  if (totalSubmissions === 0) {
    summaryRecommendationsAr.push(
      "امسح أوراق الطلاب محلياً لبدء حساب معاملات الصعوبة والتمييز وثبات KR-20 تلقائياً.",
    );
  } else {
    const negativeItems = items.filter(i => !i.cancelled && i.discriminationIndexD < 0);
    if (negativeItems.length > 0) {
      summaryRecommendationsAr.push(
        `يوجد ${negativeItems.length} فقرة بتمييز سالب (${negativeItems.map(i => `س${i.questionNumber}`).join("، ")}) — راجع مفتاح الإجابة ويمكنك إعادة التصحيح الذري الفوري.`,
      );
    }
    const hardItems = items.filter(i => !i.cancelled && i.difficultyIndexP < 0.35);
    if (hardItems.length > 0) {
      summaryRecommendationsAr.push(
        `تركيز علاجي مقترح على الفقرات الأقل إتقاناً (${hardItems.map(i => `س${i.questionNumber}`).join("، ")}) وربط النتائج بخطة علاجية عبر DIAG-PAIR.`,
      );
    }
    if (passRatePercent < 60) {
      summaryRecommendationsAr.push(
        `نسبة الاجتياز (${passRatePercent}%) دون المستهدف — يُنصح بتفعيل خطة معالجة جماعية وإعادة قياس بعدي.`,
      );
    } else if (passRatePercent >= 85) {
      summaryRecommendationsAr.push(
        `نسبة اجتياز مرتفعة (${passRatePercent}%) — يمكن توجيه الطلاب المتقنين لأنشطة إثرائية وتدريبات نافس المتقدمة.`,
      );
    }
    if (summaryRecommendationsAr.length === 0) {
      summaryRecommendationsAr.push(
        "توزيع الصعوبة والتمييز متوازن — النتائج جاهزة للتوثيق والربط بالقياس التشخيصي.",
      );
    }
  }

  return {
    assessmentId: params.assessmentId,
    totalSubmissions,
    upperGroupSize: groupSize,
    lowerGroupSize: groupSize,
    meanScore,
    maxPossibleScore,
    meanPercentage,
    stdDevScore,
    passRatePercent,
    passThresholdPercent: params.passThresholdPercent,
    kr20Reliability,
    kr20InterpretationAr: interpretKr20Ar(kr20Reliability),
    items,
    weakestSkills,
    summaryRecommendationsAr,
  };
}

// ─── C-12: Essay Grading Assist (ai-router-2026 + Deterministic Fallback) ─────

const ARABIC_STOPWORDS = new Set([
  "في",
  "من",
  "على",
  "الى",
  "عن",
  "مع",
  "هذا",
  "هذه",
  "التي",
  "الذي",
  "كان",
  "ان",
  "او",
  "ثم",
  "كما",
  "بين",
  "بعد",
  "قبل",
  "عند",
  "كل",
  "غير",
  "هو",
  "هي",
  "هم",
  "ما",
  "لا",
  "لم",
  "لن",
  "قد",
  "حيث",
  "ذلك",
  "تلك",
  "جدا",
  "ايضا",
  "مثل",
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
]);

export function normalizeArabicEssayText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // strip tashkeel & tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[^0-9A-Za-z\u0600-\u06FF\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function tokenizeSignificant(text: string): string[] {
  return normalizeArabicEssayText(text)
    .split(" ")
    .map(t => t.replace(/^ال(?=\S{2,})/, "")) // strip Arabic definite prefix "ال" for stem matching
    .filter(t => t.length >= 2 && !ARABIC_STOPWORDS.has(t));
}

export interface EssaySuggestDraftOutput {
  suggestedScore: number;
  maxScore: number;
  criterionScores: OmrEssayCriterionScore[];
  feedbackAr: string;
  source: "ai_router_2026" | "deterministic_local";
  teacherConfirmed: false;
  status: "draft_unconfirmed";
}

export function scoreEssayDeterministicLocal(params: {
  questionPromptAr: string;
  modelAnswerAr?: string;
  studentResponseText: string;
  rubricCriteria: readonly OmrEssayRubricCriterion[];
}): EssaySuggestDraftOutput {
  const studentNorm = normalizeArabicEssayText(params.studentResponseText);
  const studentTokens = tokenizeSignificant(params.studentResponseText);
  const studentTokenSet = new Set(studentTokens);
  const modelTokens = params.modelAnswerAr ? tokenizeSignificant(params.modelAnswerAr) : [];

  const criterionScores: OmrEssayCriterionScore[] = [];
  let suggestedTotal = 0;
  let maxTotal = 0;

  for (const criterion of params.rubricCriteria) {
    maxTotal += criterion.maxPoints;

    const explicitKeywords = (criterion.keywords ?? [])
      .map(kw => normalizeArabicEssayText(kw))
      .filter(Boolean);
    const derivedTerms = tokenizeSignificant(
      `${criterion.titleAr} ${criterion.descriptionAr ?? ""}`,
    );

    let coverageRatio = 0;
    let matchedCount = 0;
    let targetCount = 0;

    if (explicitKeywords.length > 0) {
      targetCount = explicitKeywords.length;
      for (const kw of explicitKeywords) {
        const kwStem = kw.replace(/^ال(?=\S{2,})/, "");
        if (studentNorm.includes(kw) || studentTokenSet.has(kwStem)) {
          matchedCount += 1;
        }
      }
      coverageRatio = matchedCount / targetCount;
    } else if (modelTokens.length > 0) {
      const uniqueModel = Array.from(new Set(modelTokens));
      targetCount = uniqueModel.length;
      for (const tok of uniqueModel) {
        if (studentTokenSet.has(tok)) matchedCount += 1;
      }
      coverageRatio = targetCount > 0 ? Math.min(1, (matchedCount / targetCount) * 1.25) : 0;
    } else if (derivedTerms.length > 0) {
      const uniqueDerived = Array.from(new Set(derivedTerms));
      targetCount = uniqueDerived.length;
      for (const tok of uniqueDerived) {
        if (studentTokenSet.has(tok)) matchedCount += 1;
      }
      const overlap = matchedCount / targetCount;
      const lengthBonus = Math.min(0.45, studentTokens.length / 24);
      coverageRatio = Math.min(1, overlap * 0.7 + lengthBonus);
    } else {
      coverageRatio = studentTokens.length >= 8 ? 0.6 : studentTokens.length >= 3 ? 0.35 : 0;
    }

    // Empty or ultra-short response gets 0
    if (studentTokens.length === 0) {
      coverageRatio = 0;
    }

    const rawPoints = criterion.maxPoints * Math.max(0, Math.min(1, coverageRatio));
    const suggestedPoints = Math.max(0, Math.min(criterion.maxPoints, roundHalfPoint(rawPoints)));
    suggestedTotal += suggestedPoints;

    const rationaleAr =
      studentTokens.length === 0
        ? "إجابة فارغة أو غير كافية للتقييم — يُرجى المراجعة اليدوية."
        : explicitKeywords.length > 0
          ? `تغطية ${matchedCount} من أصل ${targetCount} من الكلمات المفتاحية للمعيار (مسودة أولية للمراجعة).`
          : `تطابق مفهومي تقديري بنسبة ${Math.round(coverageRatio * 100)}% بناءً على طول الإجابة ومفرداتها (مسودة أولية للمراجعة).`;

    criterionScores.push({
      criterionId: criterion.id,
      titleAr: criterion.titleAr,
      suggestedPoints,
      maxPoints: criterion.maxPoints,
      rationaleAr,
    });
  }

  suggestedTotal = round2(suggestedTotal);
  maxTotal = round2(maxTotal);
  const pct = maxTotal > 0 ? Math.round((suggestedTotal / maxTotal) * 100) : 0;

  const feedbackAr =
    pct >= 80
      ? "مسودة مقترحة (تتطلب تأكيد المعلم): تغطية قوية لمعظم عناصر معيار التصحيح."
      : pct >= 50
        ? "مسودة مقترحة (تتطلب تأكيد المعلم): تغطية جزئية مع وجود نقاط تحتاج استكمالاً وتدقيقاً من المعلم."
        : "مسودة مقترحة (تتطلب تأكيد المعلم): الإجابة تحتاج تدقيقاً يدوياً مباشراً من المعلم قبل اعتماد الدرجة.";

  return {
    suggestedScore: suggestedTotal,
    maxScore: maxTotal,
    criterionScores,
    feedbackAr,
    source: "deterministic_local",
    teacherConfirmed: false,
    status: "draft_unconfirmed",
  };
}

const aiEssayResponseSchema = z.object({
  criterionScores: z.array(
    z.object({
      criterionId: z.string().min(1),
      suggestedPoints: z.number().finite().min(0),
      rationaleAr: z.string().min(1).max(500),
    }),
  ),
  feedbackAr: z.string().min(4).max(800),
});

export async function suggestEssayRubricScore(
  params: {
    questionPromptAr: string;
    modelAnswerAr?: string;
    studentResponseText: string;
    rubricCriteria: readonly OmrEssayRubricCriterion[];
  },
  options?: {
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    disableAi?: boolean;
  },
): Promise<EssaySuggestDraftOutput> {
  const env = options?.env ?? process.env;
  const keySlots = options?.disableAi ? [] : getConfiguredGeminiKeySlots(env);

  if (keySlots.length === 0) {
    return scoreEssayDeterministicLocal(params);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const signal = options?.signal ?? controller.signal;

  try {
    const rubricSummary = params.rubricCriteria
      .map(
        c =>
          `- id="${c.id}" | المعيار: ${c.titleAr} | الدرجة القصوى: ${c.maxPoints}${
            c.keywords?.length ? ` | كلمات مفتاحية: ${c.keywords.join("، ")}` : ""
          }`,
      )
      .join("\n");

    const prompt = [
      "أنت مساعد تربوي سعودي لتقديم مسودة تصحيح أولية لسؤال مقالي وفق سلم التقدير المرفق.",
      "ممنوع اعتماد الدرجة نهائياً؛ مهمتك فقط اقتراح مسودة شفافة يراجعها المعلم ويؤكدها.",
      `السؤال: ${params.questionPromptAr}`,
      params.modelAnswerAr ? `الإجابة النموذجية: ${params.modelAnswerAr}` : "",
      `سلم التقدير:\n${rubricSummary}`,
      `إجابة الطالب (مجهولة الهوية):\n${params.studentResponseText}`,
      'أعد JSON مطابقاً للمخطط فقط: {"criterionScores":[{"criterionId":"...","suggestedPoints":0,"rationaleAr":"..."}],"feedbackAr":"..."}',
    ]
      .filter(Boolean)
      .join("\n\n");

    const result = await invokeAiRouter2026({
      taskClass: "structured_form",
      prompt,
      systemInstruction:
        "أجب بـ JSON عربي فصيح فقط وفق سلم التقدير دون تجاوز الدرجة القصوى لأي معيار.",
      maxOutputTokens: 2048,
      signal,
      env,
      responseJsonSchema: {
        type: "object",
        properties: {
          criterionScores: {
            type: "array",
            items: {
              type: "object",
              properties: {
                criterionId: { type: "string" },
                suggestedPoints: { type: "number" },
                rationaleAr: { type: "string" },
              },
              required: ["criterionId", "suggestedPoints", "rationaleAr"],
            },
          },
          feedbackAr: { type: "string" },
        },
        required: ["criterionScores", "feedbackAr"],
      },
    });

    const rawText = String(result.choices[0]?.message?.content ?? "").trim();
    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = aiEssayResponseSchema.parse(JSON.parse(cleaned));

    const aiById = new Map(parsed.criterionScores.map(c => [c.criterionId, c]));
    let suggestedTotal = 0;
    let maxTotal = 0;

    const criterionScores: OmrEssayCriterionScore[] = params.rubricCriteria.map(criterion => {
      maxTotal += criterion.maxPoints;
      const aiRow = aiById.get(criterion.id);
      const pts = aiRow
        ? Math.max(0, Math.min(criterion.maxPoints, roundHalfPoint(aiRow.suggestedPoints)))
        : 0;
      suggestedTotal += pts;
      return {
        criterionId: criterion.id,
        titleAr: criterion.titleAr,
        suggestedPoints: pts,
        maxPoints: criterion.maxPoints,
        rationaleAr:
          aiRow?.rationaleAr ?? "يتطلب مراجعة مباشرة من المعلم لتقدير هذا المعيار.",
      };
    });

    return {
      suggestedScore: round2(suggestedTotal),
      maxScore: round2(maxTotal),
      criterionScores,
      feedbackAr: `${parsed.feedbackAr} (مسودة مقترحة تتطلب تأكيد المعلم قبل الاعتماد النهائي).`,
      source: "ai_router_2026",
      teacherConfirmed: false,
      status: "draft_unconfirmed",
    };
  } catch {
    // Graceful deterministic local fallback when AI is unavailable/unconfigured
    return scoreEssayDeterministicLocal(params);
  } finally {
    clearTimeout(timeout);
  }
}

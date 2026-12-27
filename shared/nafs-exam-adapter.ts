export type OnlineExamAdaptedQuestion = {
  id: string;
  type: "multiple-choice" | "true-false" | "fill-blank";
  text: string;
  points: number;
  options?: string[];
  correctIndex?: number;
  correctAnswer?: string;
  needsReview?: boolean;
  validationError?: string;
};

export interface NafsRawQuestion {
  number?: number;
  type?: string;
  stem?: string;
  text?: string;
  options?: unknown[];
  correctAnswer?: unknown;
  marks?: unknown;
}

export interface NafsAdaptationSummary {
  questions: OnlineExamAdaptedQuestion[];
  gradableQuestions: OnlineExamAdaptedQuestion[];
  invalidQuestions: Array<{
    index: number;
    id: string;
    reason: string;
  }>;
  hasBlockingErrors: boolean;
}

const ARABIC_INDIC_DIGIT_MAP: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, ch => ARABIC_INDIC_DIGIT_MAP[ch] ?? ch);
}

function normalizeChoiceText(value: unknown): string {
  return String(value ?? "").trim().slice(0, 2000);
}

function normalizeForComparison(text: string): string {
  return normalizeDigits(text.replace(/([\d٠-٩۰-۹])[,،]([\d٠-٩۰-۹])/g, "$1.$2"))
    .replace(/\u200f|\u200e|\ufeff/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function optionSemanticValue(option: string): string {
  const stripped = normalizeForComparison(stripNafsOptionPrefix(option));
  return stripped || normalizeForComparison(option);
}

function isOptionValueDuplicated(options: readonly string[], targetIdx: number): boolean {
  const targetKey = optionSemanticValue(options[targetIdx] ?? "");
  if (!targetKey) return false;
  let matches = 0;
  for (let i = 0; i < options.length; i += 1) {
    if (optionSemanticValue(options[i] ?? "") === targetKey) {
      matches += 1;
      if (matches > 1) return true;
    }
  }
  return false;
}

/**
 * Strips explicit option ordinal prefixes ("أ)", "ب.", "A)", "1) ", "2. ")
 * while NEVER stripping numeric decimals such as "1.5", "2.5", or "١.٥".
 */
export function stripNafsOptionPrefix(text: string): string {
  const trimmed = text.trim();
  const withoutLetter = trimmed.replace(
    /^(?:[أإآابجدهـ]|[a-dA-D])(?:\s*[).:-]\s*|\s+)(?=\S)/,
    "",
  );
  if (withoutLetter !== trimmed) return withoutLetter.trim();

  // Only treat leading 1-4 / ١-٤ as an option ordinal if followed by ")", ":", "-", or ". " (space after dot).
  // Never strip "1.5" / "2.5" / "١.٥" where a dot is immediately followed by a digit.
  const withoutOrdinal = trimmed.replace(
    /^[1-4١-٤](?:\s*[):-]\s*|\.\s+)(?=\S)/,
    "",
  );
  return withoutOrdinal.trim();
}

const LETTER_OR_ORDINAL_INDEX: Record<string, number> = {
  "أ": 0, "ا": 0, "إ": 0, "آ": 0, "a": 0, "1": 0,
  "ب": 1, "b": 1, "2": 1,
  "ج": 2, "c": 2, "3": 2,
  "د": 3, "d": 3, "4": 3,
};

/**
 * Resolves the exact zero-based index of the correct MCQ option, or returns `null`
 * if the answer key is missing, unrecognized, or ambiguous (never defaults to index 0).
 */
export function resolveNafsCorrectOptionIndex(
  options: string[],
  rawCorrect: unknown,
): number | null {
  if (!Array.isArray(options) || options.length < 2) return null;
  if (rawCorrect === null || rawCorrect === undefined) return null;
  const answer = String(rawCorrect).trim();
  if (!answer) return null;

  const normalizedAnswer = normalizeForComparison(answer);

  // 1. Exact option match BEFORE any prefix stripping (preserves decimal values like "1.5", "2.5").
  const exactMatches: number[] = [];
  options.forEach((opt, idx) => {
    if (opt.trim() === answer || normalizeForComparison(opt) === normalizedAnswer) {
      exactMatches.push(idx);
    }
  });
  if (exactMatches.length === 1) {
    return isOptionValueDuplicated(options, exactMatches[0]!) ? null : exactMatches[0]!;
  }
  if (exactMatches.length > 1) return null;

  // 2. Prefix-stripped exact match (only accepts an unambiguous unique match).
  const strippedAnswer = normalizeForComparison(stripNafsOptionPrefix(answer));
  if (strippedAnswer) {
    const strippedMatches: number[] = [];
    options.forEach((opt, idx) => {
      const strippedOpt = normalizeForComparison(stripNafsOptionPrefix(opt));
      if (strippedOpt && strippedOpt === strippedAnswer) {
        strippedMatches.push(idx);
      }
    });
    if (strippedMatches.length === 1) {
      return isOptionValueDuplicated(options, strippedMatches[0]!) ? null : strippedMatches[0]!;
    }
    if (strippedMatches.length > 1) return null;
  }

  // 3. Explicit letter or 1-based ordinal answer key ("أ", "ب)", "B.", "2", "٢")
  //    Only when answer itself is strictly a single letter/ordinal marker AND the referenced option is unambiguous.
  const token = normalizeForComparison(answer).replace(/[).:\-–—]+$/g, "").trim();
  if (token in LETTER_OR_ORDINAL_INDEX) {
    const idx = LETTER_OR_ORDINAL_INDEX[token]!;
    if (idx >= 0 && idx < options.length) {
      return isOptionValueDuplicated(options, idx) ? null : idx;
    }
    return null;
  }

  // 4. Unique long-phrase containment fallback (never for short numeric tokens like "5" or "1.5").
  if (normalizedAnswer.length >= 6 && !/^[0-9.,+\-/%]+$/.test(normalizedAnswer)) {
    const containsMatches: number[] = [];
    options.forEach((opt, idx) => {
      const normOpt = normalizeForComparison(stripNafsOptionPrefix(opt));
      if (normOpt.length >= 4 && (normOpt.includes(normalizedAnswer) || normalizedAnswer.includes(normOpt))) {
        containsMatches.push(idx);
      }
    });
    if (containsMatches.length === 1) {
      return isOptionValueDuplicated(options, containsMatches[0]!) ? null : containsMatches[0]!;
    }
  }

  return null;
}

function normalizeTrueFalse(rawCorrect: unknown): "صح" | "خطأ" | null {
  if (rawCorrect === null || rawCorrect === undefined) return null;
  if (typeof rawCorrect === "boolean") return rawCorrect ? "صح" : "خطأ";
  const v = normalizeForComparison(String(rawCorrect));
  if (!v) return null;
  if (v === "خطأ" || v === "خطا" || v === "false" || v === "no" || v === "لا" || v === "f") {
    return "خطأ";
  }
  if (v === "صح" || v === "صحيح" || v === "true" || v === "yes" || v === "نعم" || v === "t") {
    return "صح";
  }
  return null;
}

/**
 * Adapts AI-generated NAFES/TIMSS drill questions into the strict canonical schema
 * enforced by `trpc.onlineExam.create` (`canonicalizeOnlineExamQuestions`).
 * Missing or ambiguous answer keys are NEVER silently defaulted to option 0 or "صح".
 */
export function adaptNafsQuestionsToOnlineExam(rawQuestions: unknown): OnlineExamAdaptedQuestion[] {
  if (!Array.isArray(rawQuestions)) return [];

  const adapted: OnlineExamAdaptedQuestion[] = [];
  for (let i = 0; i < rawQuestions.length && adapted.length < 100; i++) {
    const raw = (rawQuestions[i] ?? {}) as NafsRawQuestion;
    const text = String(raw.stem ?? raw.text ?? "").trim().slice(0, 6000);
    if (!text) continue;

    const rawPoints = Number(raw.marks);
    const points = Number.isFinite(rawPoints) && rawPoints >= 0 ? Math.min(1000, Math.round(rawPoints)) : 1;
    const id = `q-${adapted.length + 1}`;
    const rawType = String(raw.type ?? "").toLowerCase();

    if (rawType === "tf" || rawType === "true-false" || rawType === "true_false") {
      const normalizedTf = normalizeTrueFalse(raw.correctAnswer);
      adapted.push({
        id,
        type: "true-false",
        text,
        points,
        ...(normalizedTf
          ? { correctAnswer: normalizedTf }
          : {
              needsReview: true,
              validationError: "مفتاح الإجابة لسؤال الصواب والخطأ مفقود أو غير واضح ويلزم مراجعته قبل النشر",
            }),
      });
      continue;
    }

    // A46: Evaluate answer-key ambiguity on RAW options BEFORE deduplication so duplicate identical
    // options matching correctAnswer (e.g. ["12", "12", "18", "24"]) are NEVER silently collapsed to index 0!
    const rawOptions = Array.isArray(raw.options)
      ? raw.options.map(normalizeChoiceText).filter(Boolean).slice(0, 4)
      : [];

    if ((rawType === "mcq" || rawType === "multiple-choice" || rawOptions.length >= 2) && rawOptions.length >= 2) {
      const rawResolvedIndex = resolveNafsCorrectOptionIndex(rawOptions, raw.correctAnswer);
      const dedupedOptions = Array.from(new Set(rawOptions));
      const resolvedRawOptionText = rawResolvedIndex !== null ? rawOptions[rawResolvedIndex]! : null;
      const finalOptions =
        resolvedRawOptionText !== null && dedupedOptions.length >= 2 ? dedupedOptions : rawOptions;
      const mappedIndex =
        resolvedRawOptionText !== null && dedupedOptions.length >= 2
          ? dedupedOptions.indexOf(resolvedRawOptionText)
          : -1;
      const finalResolvedIndex = mappedIndex >= 0 ? mappedIndex : null;

      adapted.push({
        id,
        type: "multiple-choice",
        text,
        points,
        options: finalOptions,
        ...(finalResolvedIndex !== null
          ? { correctIndex: finalResolvedIndex }
          : {
              needsReview: true,
              validationError:
                rawResolvedIndex === null && dedupedOptions.length < rawOptions.length
                  ? "توجد خيارات مكررة متطابقة مع الإجابة الصحيحة؛ يلزم تنقيح الخيارات وتحديد مفتاح إجابة وحيد قبل النشر"
                  : "تعذر مطابقة الإجابة الصحيحة مع خيارات السؤال بشكل مؤكد؛ يلزم تحديد الإجابة يدويًا قبل النشر",
            }),
      });
      continue;
    }

    const fillAnswer = String(raw.correctAnswer ?? "").trim().slice(0, 6000);
    adapted.push({
      id,
      type: "fill-blank",
      text,
      points,
      ...(fillAnswer ? { correctAnswer: fillAnswer } : {}),
    });
  }

  return adapted;
}

export function adaptNafsQuestionsWithValidation(rawQuestions: unknown): NafsAdaptationSummary {
  const questions = adaptNafsQuestionsToOnlineExam(rawQuestions);
  const invalidQuestions: NafsAdaptationSummary["invalidQuestions"] = [];
  const gradableQuestions: OnlineExamAdaptedQuestion[] = [];

  questions.forEach((q, idx) => {
    if (q.needsReview || (q.type === "multiple-choice" && q.correctIndex === undefined)) {
      invalidQuestions.push({
        index: idx,
        id: q.id,
        reason:
          q.validationError ??
          "السؤال غير مكتمل الإجابة الصحيحة ويلزم مراجعته قبل اعتماده في التصحيح التلقائي",
      });
    } else {
      gradableQuestions.push(q);
    }
  });

  return {
    questions,
    gradableQuestions,
    invalidQuestions,
    hasBlockingErrors: invalidQuestions.length > 0,
  };
}

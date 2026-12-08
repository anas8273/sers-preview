export type OnlineExamAdaptedQuestion = {
  id: string;
  type: "multiple-choice" | "true-false" | "fill-blank";
  text: string;
  points: number;
  options?: string[];
  correctIndex?: number;
  correctAnswer?: string;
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

function normalizeChoiceText(value: unknown): string {
  return String(value ?? "").trim().slice(0, 2000);
}

function stripOptionPrefix(text: string): string {
  return text.replace(/^[أبجدهـa-dA-D0-9١-٤][\s).:-]+/, "").trim();
}

function resolveCorrectOptionIndex(options: string[], rawCorrect: unknown): number {
  const answer = String(rawCorrect ?? "").trim();
  if (!answer) return 0;

  // 1. Exact or normalized match
  const exactIdx = options.findIndex(opt => opt === answer || stripOptionPrefix(opt) === stripOptionPrefix(answer));
  if (exactIdx >= 0) return exactIdx;

  // 2. Arabic/Latin letter prefix match (أ/ب/ج/د or A/B/C/D)
  const letterMap: Record<string, number> = {
    "أ": 0, "ا": 0, "a": 0, "A": 0, "1": 0, "١": 0,
    "ب": 1, "b": 1, "B": 1, "2": 1, "٢": 1,
    "ج": 2, "c": 2, "C": 2, "3": 2, "٣": 2,
    "د": 3, "d": 3, "D": 3, "4": 3, "٤": 3,
  };
  const firstToken = answer.replace(/[).:\s-]+$/g, "").trim();
  if (firstToken in letterMap && letterMap[firstToken] < options.length) {
    return letterMap[firstToken];
  }

  // 3. Substring containment
  const containsIdx = options.findIndex(opt => opt.includes(answer) || answer.includes(opt));
  if (containsIdx >= 0) return containsIdx;

  return 0;
}

function normalizeTrueFalse(rawCorrect: unknown): "صح" | "خطأ" {
  const v = String(rawCorrect ?? "").trim().toLowerCase();
  if (v.includes("خطأ") || v.includes("خطا") || v === "false" || v === "no" || v === "لا") {
    return "خطأ";
  }
  return "صح";
}

/**
 * Adapts AI-generated NAFES/TIMSS drill questions into the strict canonical schema
 * enforced by `trpc.onlineExam.create` (`canonicalizeOnlineExamQuestions`).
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
      adapted.push({
        id,
        type: "true-false",
        text,
        points,
        correctAnswer: normalizeTrueFalse(raw.correctAnswer),
      });
      continue;
    }

    const dedupedOptions = Array.isArray(raw.options)
      ? Array.from(new Set(raw.options.map(normalizeChoiceText).filter(Boolean))).slice(0, 4)
      : [];

    if ((rawType === "mcq" || rawType === "multiple-choice" || dedupedOptions.length >= 2) && dedupedOptions.length >= 2) {
      adapted.push({
        id,
        type: "multiple-choice",
        text,
        points,
        options: dedupedOptions,
        correctIndex: resolveCorrectOptionIndex(dedupedOptions, raw.correctAnswer),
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

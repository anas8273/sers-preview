export type AntiCheatQuestionType = "multiple-choice" | "true-false" | "essay" | "fill-blank";

export interface AntiCheatQuestion {
  id: string;
  type: AntiCheatQuestionType;
  text: string;
  points: number;
  options?: string[];
  correctAnswer?: string;
  correctIndex?: number;
}

export interface AntiCheatAnswerKeyEntry {
  questionNumber: number;
  originalQuestionId: string;
  correctDisplay: string;
  correctIndex?: number;
}

export interface AntiCheatExamVersion {
  code: "أ" | "ب" | "ج" | "د";
  label: string;
  questions: AntiCheatQuestion[];
  answerKey: AntiCheatAnswerKeyEntry[];
}

const VERSION_CODES: readonly ("أ" | "ب" | "ج" | "د")[] = ["أ", "ب", "ج", "د"] as const;
const OPTION_LETTERS = ["أ", "ب", "ج", "د", "هـ", "و"] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fisherYates<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function shuffleQuestionOptions(question: AntiCheatQuestion, rng: () => number, preserveOrder: boolean): AntiCheatQuestion {
  if (question.type !== "multiple-choice" || !Array.isArray(question.options) || question.options.length < 2) {
    return { ...question, options: question.options ? [...question.options] : undefined };
  }
  const indexed = question.options.map((text, idx) => ({
    text,
    isCorrect: idx === question.correctIndex,
  }));
  const ordered = preserveOrder ? indexed : fisherYates(indexed, rng);
  const newCorrectIndex = ordered.findIndex(item => item.isCorrect);
  return {
    ...question,
    options: ordered.map(item => item.text),
    correctIndex: newCorrectIndex >= 0 ? newCorrectIndex : question.correctIndex,
  };
}

function versionSignature(questions: readonly AntiCheatQuestion[]): string {
  return questions
    .map(q => `${q.id}:${q.options ? q.options.join("|") : ""}`)
    .join(";");
}

function formatAnswerKeyEntry(q: AntiCheatQuestion, questionNumber: number): AntiCheatAnswerKeyEntry {
  if (q.type === "multiple-choice" && Array.isArray(q.options) && typeof q.correctIndex === "number") {
    const letter = OPTION_LETTERS[q.correctIndex] ?? String(q.correctIndex + 1);
    const optText = q.options[q.correctIndex] ?? "";
    return {
      questionNumber,
      originalQuestionId: q.id,
      correctIndex: q.correctIndex,
      correctDisplay: optText ? `${letter}) ${optText}` : letter,
    };
  }
  return {
    questionNumber,
    originalQuestionId: q.id,
    correctDisplay: q.correctAnswer?.trim() || "إجابة مقالية",
  };
}

/**
 * Generates 4 equivalent anti-cheat exam versions (أ / ب / ج / د)
 * using deterministic Fisher-Yates shuffling of both question order and MCQ options,
 * with an independent, mathematically verified answer key per version.
 */
export function generateFourAntiCheatExamVersions(
  questions: readonly AntiCheatQuestion[],
  baseSeed = 20260401,
): AntiCheatExamVersion[] {
  const seenSignatures = new Set<string>();

  return VERSION_CODES.map((code, versionIdx) => {
    const isBaseline = versionIdx === 0;
    let chosenQuestions: AntiCheatQuestion[] = [];

    for (let attempt = 0; attempt < 16; attempt++) {
      const rng = mulberry32(baseSeed + versionIdx * 7919 + attempt * 997);
      const orderedBase = isBaseline ? [...questions] : fisherYates(questions, rng);
      const withShuffledOptions = orderedBase.map(q => shuffleQuestionOptions(q, rng, isBaseline));
      const sig = versionSignature(withShuffledOptions);
      chosenQuestions = withShuffledOptions;
      if (!seenSignatures.has(sig)) {
        seenSignatures.add(sig);
        break;
      }
    }

    return {
      code,
      label: `نموذج (${code})`,
      questions: chosenQuestions,
      answerKey: chosenQuestions.map((q, idx) => formatAnswerKeyEntry(q, idx + 1)),
    };
  });
}

function esc(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function buildFourVersionsPrintHtml(
  meta: {
    title: string;
    subject: string;
    grade: string;
    semester: string;
    duration: string;
  },
  versions: readonly AntiCheatExamVersion[],
): string {
  const totalPoints = versions[0]?.questions.reduce((sum, q) => sum + (q.points || 0), 0) ?? 0;

  const pagesHtml = versions
    .map(version => {
      const questionsHtml = version.questions
        .map((q, idx) => {
          const optsHtml =
            q.type === "multiple-choice" && q.options
              ? `<div class="opts">${q.options
                  .map((opt, i) => `<div><strong>${OPTION_LETTERS[i] ?? i + 1})</strong> ${esc(opt)}</div>`)
                  .join("")}</div>`
              : q.type === "true-false"
                ? `<div class="opts"><div>( &nbsp; ) صح</div><div>( &nbsp; ) خطأ</div></div>`
                : `<div class="answer-lines"></div>`;
          return `<div class="q-item">
            <div class="q-head"><strong>س${idx + 1}:</strong> ${esc(q.text)} <span class="pts">(${q.points} درجة)</span></div>
            ${optsHtml}
          </div>`;
        })
        .join("");

      return `<section class="exam-page">
        <header class="exam-header">
          <div>
            <strong>المملكة العربية السعودية — وزارة التعليم</strong>
            <h1>${esc(meta.title || `اختبار ${meta.subject}`)}</h1>
            <div class="meta-row">
              <span>المادة: ${esc(meta.subject || "—")}</span>
              <span>الصف: ${esc(meta.grade || "—")}</span>
              <span>الفصل: ${esc(meta.semester || "—")}</span>
              <span>المدة: ${esc(meta.duration || "—")}</span>
              <span>الدرجة: ${totalPoints}</span>
            </div>
          </div>
          <div class="version-badge">${esc(version.label)}</div>
        </header>
        <div class="student-bar">اسم الطالب: ............................................................ &nbsp;&nbsp; الصف/الشعبة: .......................</div>
        <div class="questions">${questionsHtml}</div>
      </section>`;
    })
    .join("");

  const maxQ = versions[0]?.questions.length ?? 0;
  const answerRows = Array.from({ length: maxQ })
    .map((_, idx) => {
      const cells = versions
        .map(v => `<td>${esc(v.answerKey[idx]?.correctDisplay ?? "—")}</td>`)
        .join("");
      return `<tr><th>س${idx + 1}</th>${cells}</tr>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${esc(meta.title || "النماذج الأربعة للاختبار")}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    body { font-family: 'Cairo', 'Tajawal', Arial, sans-serif; direction: rtl; color: #0f172a; margin: 0; font-size: 10.5pt; }
    .exam-page { page-break-after: always; }
    .exam-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f766e; padding-bottom: 8px; margin-bottom: 10px; }
    .exam-header h1 { margin: 4px 0; font-size: 14pt; color: #0f766e; }
    .meta-row { display: flex; flex-wrap: wrap; gap: 10px; font-size: 9pt; color: #334155; }
    .version-badge { background: #0f766e; color: #fff; font-weight: 800; font-size: 13pt; padding: 8px 16px; border-radius: 8px; white-space: nowrap; }
    .student-bar { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; margin-bottom: 12px; font-size: 9.5pt; }
    .q-item { margin-bottom: 10px; break-inside: avoid; }
    .q-head { margin-bottom: 5px; }
    .pts { color: #64748b; font-size: 8.5pt; }
    .opts { display: grid; grid-template-columns: repeat(2, 1fr); gap: 5px 14px; padding-right: 16px; font-size: 9.5pt; }
    .answer-lines { height: 22mm; border-bottom: 1px dashed #94a3b8; margin-top: 6px; }
    .key-page { break-inside: avoid-page; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 9.5pt; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: right; }
    th { background: #f0fdfa; color: #115e59; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>
  ${pagesHtml}
  <section class="key-page">
    <h1 style="color:#0f766e;font-size:15pt;margin-bottom:4px;">مفتاح الإجابة المجمّع للنماذج الأربعة (أ / ب / ج / د) — للمعلم فقط</h1>
    <p style="font-size:9.5pt;color:#475569;margin-top:0;">${esc(meta.title || meta.subject)} — عدد الأسئلة: ${maxQ}</p>
    <table>
      <thead>
        <tr>
          <th>رقم السؤال</th>
          ${versions.map(v => `<th>${esc(v.label)}</th>`).join("")}
        </tr>
      </thead>
      <tbody>${answerRows}</tbody>
    </table>
  </section>
</body>
</html>`;
}

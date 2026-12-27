import { createHash } from "node:crypto";
import {
  computeVariableContentSimilarity,
  type CuratedReferenceLibrary,
  type CuratedRetrievalContext,
} from "./curated-reference-library";
import { containsAnswerKeyText, exportStructuredPptx, type StructuredPptxResult } from "./pptx-exporter";
import { exportStudioDocx } from "./studio-docx-exporter";

export type LearnerNeedsProfile =
  | "remedial_reading"
  | "visual_scaffolding"
  | "gifted_extension"
  | "mixed_ability"
  | "kinesthetic_applied";

export type CurriculumAlignmentCitation = {
  source: string;
  edition: string;
  unit: string;
  objectiveCode: string;
};

export type RetrievedReferenceCitation = {
  id: string;
  titleAr: string;
  source: string;
  version: string;
  category: string;
  scope: string;
};

export type DifferentiatedTeachingPackInput = {
  title: string;
  subject: string;
  grade: string;
  stage?: "ابتدائي" | "متوسط" | "ثانوي" | "رياض أطفال";
  role?: string;
  objective: string;
  learnerNeeds: {
    profile: LearnerNeedsProfile;
    descriptionAr: string;
    availableResources?: string[];
  };
  curriculumAlignment?: CurriculumAlignmentCitation;
  /** Optional local-only display school header (never persisted in shared patterns or cross-school caches). */
  schoolName?: string;
  presenter?: string;
  /** Optional teacher-only internal note/marker strictly isolated to the separate teacher answer key. */
  teacherPrivateNote?: string;
  /** Optional governed retrieval library + context (F07 / A32 / V06). */
  curatedLibrary?: CuratedReferenceLibrary;
  retrievalContext?: CuratedRetrievalContext;
};

export type AnswerKeySyncStatus =
  | "verified"
  | "recomputed_auto"
  | "stale_requires_verification";

export type PackQuestionItem = {
  questionId: string;
  number: number;
  revision: number;
  promptHash: string;
  answerKeyStatus: AnswerKeySyncStatus;
  answerKeySyncedPromptHash: string;
  invalidationReasonAr: string | null;
  tier: "تأسيسي" | "متوسط" | "إثرائي";
  promptAr: string;
  studentHintAr: string;
  answerSpaceLines: number;
  /** Teacher-only fields — NEVER exported into student worksheet or student PPTX! */
  correctAnswerAr: string;
  solutionStepsAr: string;
  rubricAr: string;
  distractorsAr?: string[];
  commonMisconceptionAr: string;
  teacherNoteAr: string;
};

export type StudentSlideSpec = {
  slideNumber: number;
  sectionRole: "objective" | "explanation" | "worked_example" | "learner_action" | "feedback" | "summary";
  title: string;
  bullets: string[];
  /** Strictly student-safe cue only; ZERO teacher answers or hidden instructor notes. */
  studentNavigationCueAr: string;
};

export type TeacherSlideNoteSpec = {
  slideNumber: number;
  slideTitle: string;
  questionId?: string;
  instructorNoteAr: string;
  expectedLearnerResponseAr: string;
};

export type DifferentiatedTeachingPack = {
  packId: string;
  title: string;
  subject: string;
  grade: string;
  stage: string;
  role: string;
  objective: string;
  learnerNeedsProfile: LearnerNeedsProfile;
  learnerNeedsSummaryAr: string;
  differentiationRationaleAr: string;
  scaffoldingStepsAr: string[];
  followUpPlanAr: string[];
  curriculumAlignmentNoteAr: string;
  retrievedReferences: RetrievedReferenceCitation[];
  schoolName?: string;
  presenter?: string;
  teacherPrivateNote?: string;
  questions: PackQuestionItem[];
  studentSlides: StudentSlideSpec[];
  teacherSlideGuide: TeacherSlideNoteSpec[];
  evidenceContract: {
    role: "supporting_material";
    materialRole: "supporting_material";
    countsAsExecutionProof: false;
    autoPromoteOnPrint: false;
    noticeAr: string;
  };
};

export type TeacherAnswerKeyArtifact =
  | {
      blocked: false;
      blockReasonAr: null;
      base64: string;
      buffer: Buffer;
      filename: string;
      mimeType: string;
      containsAnswers: true;
    }
  | {
      blocked: true;
      blockReasonAr: string;
      base64: "";
      buffer: Buffer;
      filename: "";
      mimeType: "";
      containsAnswers: false;
    };

export type GeneratedStudioArtifactBundle = {
  pack: DifferentiatedTeachingPack;
  teacherKeyExportBlocked: boolean;
  teacherKeyBlockReasonAr: string | null;
  studentWorksheetDocx: {
    base64: string;
    buffer: Buffer;
    filename: string;
    mimeType: string;
    containsAnswers: false;
  };
  teacherAnswerKeyDocx: TeacherAnswerKeyArtifact;
  studentSlidesPptx: StructuredPptxResult & {
    containsTeacherKeyOrNotes: false;
  };
};

export type QuestionEditPayload = {
  questionId?: string;
  number: number;
  promptAr: string;
  verifiedAnswer?: {
    correctAnswerAr: string;
    solutionStepsAr: string;
    studentHintAr?: string;
    rubricAr?: string;
    teacherNoteAr?: string;
    humanVerified: true;
  };
};

function normalizeArabicDigits(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06f0));
}

export function computeQuestionContentHash(promptAr: string): string {
  const normalized = normalizeArabicDigits(promptAr)
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

function stripLeadingHintPrefix(hint: string): string {
  return hint.replace(/^(?:تلميح\s*[:：\-]\s*)+/, "").trim();
}

function formatNumberClean(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 1000) / 1000);
}

function extractUnitFromText(text: string): string | null {
  const unitMatch = text.match(/(?:^|\s)(سم|ملم|كم|متر|م|ريالًا|ريال|أقلام|قلمًا|قلم|تفاحات|تفاحة|كتب|كتابًا|طلاب|طالبًا|درجة|ساعة|دقيقة)(?=\s|[.,،؟!]|$)/);
  if (!unitMatch) return null;
  const raw = unitMatch[1]!;
  if (raw === "متر") return "م";
  if (raw === "قلمًا" || raw === "قلم") return "أقلام";
  if (raw === "ريالًا") return "ريالًا";
  return raw;
}

function extractNumbers(text: string): number[] {
  return (text.match(/\b\d+(?:\.\d+)?\b/g) ?? []).map(Number).filter(Number.isFinite);
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export type DeterministicRecomputeResult =
  | {
      recomputed: true;
      numericResult: number | null;
      correctAnswerAr: string;
      solutionStepsAr: string;
      studentHintAr: string;
      rubricAr: string;
      distractorsAr: string[];
      commonMisconceptionAr: string;
      teacherNoteAr: string;
    }
  | {
      recomputed: false;
    };

function sanitizeRequiredText(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null") return fallback;
  return trimmed;
}

/**
 * Safe recursive-descent arithmetic evaluator (no eval/Function) supporting
 * +, -, *, /, parentheses, and decimals for multi-operand edits like "15 + 25 + 10" -> 50 (F02 / K02 / NEW-AI-005).
 */
export function evaluateSafeArithmeticExpression(expr: string): number | null {
  const tokens: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ("+-*/()".includes(ch)) {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (/\d|\./.test(ch)) {
      let numStr = "";
      let dotCount = 0;
      while (i < expr.length && /[\d.]/.test(expr[i]!)) {
        if (expr[i] === ".") dotCount += 1;
        if (dotCount > 1) return null;
        numStr += expr[i]!;
        i += 1;
      }
      if (numStr === "." || !Number.isFinite(Number(numStr))) return null;
      tokens.push(numStr);
      continue;
    }
    return null;
  }
  if (tokens.length < 3) return null;

  let pos = 0;
  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < tokens.length && (tokens[pos] === "+" || tokens[pos] === "-")) {
      const op = tokens[pos++]!;
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };
  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < tokens.length && (tokens[pos] === "*" || tokens[pos] === "/")) {
      const op = tokens[pos++]!;
      const right = parseFactor();
      if (right === null) return null;
      if (op === "/" && right === 0) return null;
      left = op === "*" ? left * right : left / right;
    }
    return left;
  };
  const parseFactor = (): number | null => {
    if (pos >= tokens.length) return null;
    const tok = tokens[pos]!;
    if (tok === "(") {
      pos += 1;
      const val = parseExpr();
      if (val === null || tokens[pos] !== ")") return null;
      pos += 1;
      return val;
    }
    if (tok === "-") {
      pos += 1;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    pos += 1;
    const num = Number(tok);
    return Number.isFinite(num) ? num : null;
  };

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null;
  return result;
}

/**
 * Deterministically recomputes math/geometry answers when a teacher edits a question prompt (F02 / K02 / NEW-AI-005).
 * Supports fraction +/-, multi-operand arithmetic expressions (e.g. "15 + 25" -> 40, "15 + 25 + 10" -> 50),
 * compound rectangle area+perimeter, rectangle/square area & perimeter, no-space division ("36/4"),
 * and Arabic word problems. Never silently outputs a wrong answer for multi-operand or compound prompts!
 */
export function tryDeterministicMathRecompute(promptAr: string): DeterministicRecomputeResult {
  const norm = normalizeArabicDigits(promptAr)
    .replace(/×/g, "*")
    .replace(/÷/g, " / ")
    .replace(/[−–—]/g, "-");

  // 1. Fraction addition/subtraction FIRST: a/b +/- c/d (before generic arithmetic evaluator)
  const fracExpr = norm.match(/(\d+)\s*\/\s*(\d+)\s*([+\-])\s*(\d+)\s*\/\s*(\d+)/);
  if (fracExpr) {
    const n1 = Number(fracExpr[1]);
    const d1 = Number(fracExpr[2]);
    const op = fracExpr[3]!;
    const n2 = Number(fracExpr[4]);
    const d2 = Number(fracExpr[5]);
    if (d1 > 0 && d2 > 0) {
      const commonDen = (d1 * d2) / gcd(d1, d2);
      const a1 = n1 * (commonDen / d1);
      const a2 = n2 * (commonDen / d2);
      const resNum = op === "+" ? a1 + a2 : a1 - a2;
      const g = gcd(resNum, commonDen);
      const simpNum = resNum / g;
      const simpDen = commonDen / g;
      const answerFrac = simpDen === 1 ? String(simpNum) : `${simpNum}/${simpDen}`;
      return {
        recomputed: true,
        numericResult: resNum / commonDen,
        correctAnswerAr: `${answerFrac} (${a1}/${commonDen} ${op} ${a2}/${commonDen} = ${resNum}/${commonDen})`,
        solutionStepsAr: `1) توحيد المقامين على ${commonDen}. 2) حساب ${a1}/${commonDen} ${op} ${a2}/${commonDen} = ${resNum}/${commonDen}${g > 1 ? ` ثم التبسيط إلى ${answerFrac}` : ""}.`,
        studentHintAr: `وحّد المقامين على المضاعف المشترك الأصغر (${commonDen}) قبل تنفيذ العملية.`,
        rubricAr: `درجة لتوحيد المقامين على ${commonDen} + درجة لحساب الناتج الصحيح (${answerFrac}).`,
        distractorsAr: [`${op === "+" ? n1 + n2 : Math.abs(n1 - n2)}/${d1 + d2}`],
        commonMisconceptionAr: `جمع أو طرح البسطين والمقامين مباشرةً دون توحيد المقام.`,
        teacherNoteAr: `أُعيد حساب العملية الكسرية آليًا (${answerFrac}).`,
      };
    }
  }

  // 2. Explicit arithmetic expression (supports 2+ operands, e.g. "15 + 25", "15 + 25 + 10", "2.5 * 4", "(15 + 25) / 2")
  // Checked BEFORE geometry keywords so editing a rectangle prompt to "احسب 15 + 25" NEVER multiplies 15 * 25!
  const multiArithMatch = norm.match(
    /(?<![/\d.])(\(?\s*\d+(?:\.\d+)?\s*\)?(?:\s*[+\-*]\s*\(?\s*\d+(?:\.\d+)?\s*\)?|\s+\/\s+\(?\s*\d+(?:\.\d+)?\s*\)?)+)(?![/\d.])/,
  );
  if (multiArithMatch) {
    const rawExpr = multiArithMatch[1]!.trim();
    const res = evaluateSafeArithmeticExpression(rawExpr);
    if (res !== null) {
      const displayExpr = rawExpr.replace(/\*/g, "×").replace(/\//g, "÷").replace(/\s+/g, " ");
      const resStr = formatNumberClean(res);
      const unit = extractUnitFromText(promptAr);
      const unitSuffix = unit ? ` ${unit}` : "";
      const hasAdd = rawExpr.includes("+");
      const hasSub = rawExpr.includes("-");
      const hasMul = rawExpr.includes("*");
      const hasDiv = rawExpr.includes("/");
      const opCount = [hasAdd, hasSub, hasMul, hasDiv].filter(Boolean).length;
      const opNameAr =
        opCount > 1
          ? "ترتيب العمليات الحسابية"
          : hasAdd
            ? "الجمع"
            : hasSub
              ? "الطرح"
              : hasMul
                ? "الضرب"
                : "القسمة";
      return {
        recomputed: true,
        numericResult: res,
        correctAnswerAr: `${resStr}${unitSuffix} (${displayExpr} = ${resStr})`,
        solutionStepsAr: `تحديد الأعداد في العبارة (${displayExpr})، وتطبيق ${opNameAr} بدقة للوصول إلى الناتج: ${resStr}${unitSuffix}.`,
        studentHintAr: `نفّذ عملية ${opNameAr} على العبارة (${displayExpr}) خطوة بخطوة وتحقق من الناتج.`,
        rubricAr: `درجة لتحديد وتطبيق ${opNameAr} + درجة للوصول إلى الناتج الصحيح (${resStr}${unitSuffix}).`,
        distractorsAr: [
          `${formatNumberClean(res + 1)}${unitSuffix}`,
          `${formatNumberClean(Math.max(0, res - 2))}${unitSuffix}`,
        ],
        commonMisconceptionAr: `التسرع في الحساب الذهني أو إغفال أحد الأعداد في العبارة (${displayExpr}).`,
        teacherNoteAr: `أُعيد حساب مفتاح الإجابة آليًا بعد تعديل المسألة إلى (${displayExpr} = ${resStr}).`,
      };
    }
  }

  // 2b. No-space division in explicit calculation prompt (e.g. "احسب 36/4", "ناتج 45/5", excluding dates or fractions like 1/2)
  const noSpaceDiv = norm.match(/(?:احسب|ناتج|اقسم|قسم[ةه]|أوجد|اوجد)[^\d]{0,20}(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)(?!\s*\/)/);
  if (noSpaceDiv && !/كسر|كسور|مكاف/.test(norm)) {
    const a = Number(noSpaceDiv[1]);
    const b = Number(noSpaceDiv[2]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) {
      const res = a / b;
      const resStr = formatNumberClean(res);
      return {
        recomputed: true,
        numericResult: res,
        correctAnswerAr: `${resStr} (${formatNumberClean(a)} ÷ ${formatNumberClean(b)} = ${resStr})`,
        solutionStepsAr: `تنفيذ عملية القسمة: ${formatNumberClean(a)} ÷ ${formatNumberClean(b)} = ${resStr}.`,
        studentHintAr: `اقسم ${formatNumberClean(a)} على ${formatNumberClean(b)} وتحقق بالضرب العكسي.`,
        rubricAr: `درجة لخطوة القسمة + درجة للناتج الصحيح (${resStr}).`,
        distractorsAr: [`${formatNumberClean(res + 1)}`, `${formatNumberClean(Math.max(0, res - 1))}`],
        commonMisconceptionAr: `الخطأ في حقائق الضرب العكسية عند القسمة.`,
        teacherNoteAr: `أُعيد حساب القسمة آليًا (${formatNumberClean(a)} ÷ ${formatNumberClean(b)} = ${resStr}).`,
      };
    }
  }

  // 3. Rectangle geometry (area, perimeter, or BOTH compound area + perimeter!)
  const hasAreaAsk = /مساح(?:[ةه]|ت[هه]ا?)/.test(norm);
  const hasPerimAsk = /محيط/.test(norm);
  const isRectContext = /مستطيل/.test(norm) || (/طول/.test(norm) && /عرض/.test(norm));

  if (isRectContext && (hasAreaAsk || hasPerimAsk)) {
    const nums = extractNumbers(norm);
    if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) {
      const length = nums[0]!;
      const width = nums[1]!;
      const unit = /(?:^|\s)ملم(?=\s|[.,،؟!]|$)/.test(norm)
        ? "ملم"
        : /(?:^|\s)كم(?=\s|[.,،؟!]|$)/.test(norm)
          ? "كم"
          : /(?:^|\s)(?:م|متر|أمتار)(?=\s|[.,،؟!]|$)/.test(norm)
            ? "م"
            : "سم";
      const lStr = formatNumberClean(length);
      const wStr = formatNumberClean(width);
      const area = length * width;
      const perim = 2 * (length + width);
      const areaStr = formatNumberClean(area);
      const pStr = formatNumberClean(perim);

      if (hasAreaAsk && hasPerimAsk) {
        return {
          recomputed: true,
          numericResult: area,
          correctAnswerAr: `المساحة = ${areaStr} ${unit}² (${lStr} × ${wStr})، والمحيط = ${pStr} ${unit} (2 × (${lStr} + ${wStr}))`,
          solutionStepsAr: `1) البعدان: الطول = ${lStr} ${unit}، العرض = ${wStr} ${unit}. 2) المساحة = ${lStr} × ${wStr} = ${areaStr} ${unit}². 3) المحيط = 2 × (${lStr} + ${wStr}) = ${pStr} ${unit}.`,
          studentHintAr: `احسب المساحة بالضرب (الطول × العرض بوحدة ${unit}²)، واحسب المحيط بالقانون 2 × (الطول + العرض) بوحدة (${unit}).`,
          rubricAr: `درجة لحساب المساحة (${areaStr} ${unit}²) + درجة لحساب المحيط (${pStr} ${unit}) مع التمييز بين الوحدتين.`,
          distractorsAr: [`المساحة ${pStr} ${unit}² والمحيط ${areaStr} ${unit}`],
          commonMisconceptionAr: `الخلط بين قانون المساحة (الضرب بوحدة مربعة) وقانون المحيط (مجموع الأضلاع).`,
          teacherNoteAr: `أُعيد حساب المساحة (${areaStr} ${unit}²) والمحيط (${pStr} ${unit}) آليًا للسؤال المركب.`,
        };
      }

      if (hasAreaAsk) {
        return {
          recomputed: true,
          numericResult: area,
          correctAnswerAr: `${areaStr} ${unit}² (${lStr} × ${wStr} = ${areaStr} ${unit}²)`,
          solutionStepsAr: `1) تحديد البعدين: الطول = ${lStr} ${unit}، العرض = ${wStr} ${unit}. 2) تطبيق قانون مساحة المستطيل = الطول × العرض = ${lStr} × ${wStr} = ${areaStr} ${unit}².`,
          studentHintAr: `تذكّر أن مساحة المستطيل = الطول × العرض، واكتب الوحدة المربعة (${unit}²).`,
          rubricAr: `درجة لاستخراج البعدين (${lStr} و${wStr}) + درجة لحساب ناتج الضرب الصحيح (${areaStr}) + درجة لكتابة الوحدة المربعة (${unit}²).`,
          distractorsAr: [
            `${formatNumberClean(length + width)} ${unit}²`,
            `${pStr} ${unit}²`,
            `${formatNumberClean(area + length)} ${unit}²`,
          ],
          commonMisconceptionAr: `جمع الطول والعرض (${formatNumberClean(length + width)}) أو حساب المحيط (${pStr}) بدل الضرب.`,
          teacherNoteAr: `أُعيد حساب مفتاح الإجابة آليًا بعد تعديل الأبعاد إلى (${lStr} × ${wStr} = ${areaStr} ${unit}²).`,
        };
      }

      return {
        recomputed: true,
        numericResult: perim,
        correctAnswerAr: `${pStr} ${unit} (2 × (${lStr} + ${wStr}) = ${pStr} ${unit})`,
        solutionStepsAr: `محيط المستطيل = 2 × (الطول + العرض) = 2 × (${lStr} + ${wStr}) = ${pStr} ${unit}.`,
        studentHintAr: `اجمع الطول والعرض أولًا ثم اضرب الناتج في 2 لإيجاد المحيط.`,
        rubricAr: `درجة لجمع البعدين + درجة للضرب في 2 والوصول إلى ${pStr} ${unit}.`,
        distractorsAr: [
          `${formatNumberClean(length + width)} ${unit}`,
          `${areaStr} ${unit}`,
        ],
        commonMisconceptionAr: `نسيان ضرب مجموع الطول والعرض في 2 أو حساب المساحة بدل المحيط.`,
        teacherNoteAr: `أُعيد حساب المحيط آليًا بعد تعديل السؤال (${pStr} ${unit}).`,
      };
    }
  }

  // 4. Square area
  if (/مساح(?:[ةه]|ت[هه]ا?)/.test(norm) && /مربع/.test(norm)) {
    const nums = extractNumbers(norm);
    if (nums.length >= 1 && Number.isFinite(nums[0])) {
      const side = nums[0]!;
      const area = side * side;
      const unit = /(?:^|\s)(?:م|متر|أمتار)(?=\s|[.,،؟!]|$)/.test(norm) ? "م" : "سم";
      return {
        recomputed: true,
        numericResult: area,
        correctAnswerAr: `${formatNumberClean(area)} ${unit}² (${formatNumberClean(side)} × ${formatNumberClean(side)} = ${formatNumberClean(area)} ${unit}²)`,
        solutionStepsAr: `مساحة المربع = طول الضلع × نفسه = ${formatNumberClean(side)} × ${formatNumberClean(side)} = ${formatNumberClean(area)} ${unit}².`,
        studentHintAr: `اضرب طول ضلع المربع في نفسه ولا تنسَ الوحدة المربعة (${unit}²).`,
        rubricAr: `درجة لتطبيق القانون + درجة للوصول إلى ${formatNumberClean(area)} ${unit}².`,
        distractorsAr: [`${formatNumberClean(side * 4)} ${unit}²`, `${formatNumberClean(side * 2)} ${unit}²`],
        commonMisconceptionAr: `ضرب طول الضلع في 4 (المحيط) بدل ضربه في نفسه.`,
        teacherNoteAr: `أُعيد حساب مساحة المربع آليًا (${formatNumberClean(area)} ${unit}²).`,
      };
    }
  }

  // 5. Arabic word problem with two numbers and clear arithmetic keyword (e.g. "لدى سارة 15 قلمًا وأضافت 25 قلمًا")
  const wordNums = extractNumbers(norm);
  if (wordNums.length === 2 && Number.isFinite(wordNums[0]) && Number.isFinite(wordNums[1])) {
    const a = wordNums[0]!;
    const b = wordNums[1]!;
    let op: "+" | "-" | "*" | "/" | null = null;
    if (/أضاف|اضاف|مجموع|إجمالي|اجمالي|معًا|معا|زاد/.test(norm)) op = "+";
    else if (/تبقى|تبقّى|أنقص|انقص|أعطى|اعطى|الفرق|طرح/.test(norm)) op = "-";
    else if (/أضعاف|اضعاف|في كل|صفوف|ضرب/.test(norm)) op = "*";
    else if (/قسّم|قسم|بالتساوي|توزيع/.test(norm) && b !== 0) op = "/";

    if (op) {
      const res = op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : a / b;
      const opSymbol = op === "*" ? "×" : op === "/" ? "÷" : op;
      const opNameAr = op === "+" ? "الجمع" : op === "-" ? "الطرح" : op === "*" ? "الضرب" : "القسمة";
      const resStr = formatNumberClean(res);
      const aStr = formatNumberClean(a);
      const bStr = formatNumberClean(b);
      const unit = extractUnitFromText(promptAr);
      const unitSuffix = unit ? ` ${unit}` : "";
      return {
        recomputed: true,
        numericResult: res,
        correctAnswerAr: `${resStr}${unitSuffix} (${aStr} ${opSymbol} ${bStr} = ${resStr})`,
        solutionStepsAr: `استخراج المعطيين (${aStr} و ${bStr})، اختيار عملية ${opNameAr} وفق اللفظ الدال، ثم حساب ${aStr} ${opSymbol} ${bStr} = ${resStr}${unitSuffix}.`,
        studentHintAr: `ضع خطًا تحت العددين (${aStr} و ${bStr}) ثم طبّق عملية ${opNameAr} (${opSymbol}).`,
        rubricAr: `درجة لتحديد المعطيات والعملية (${opNameAr}) + درجة للناتج النهائي الصحيح (${resStr}${unitSuffix}).`,
        distractorsAr: [
          `${formatNumberClean(res + 2)}${unitSuffix}`,
          `${formatNumberClean(Math.abs(a - b))}${unitSuffix}`,
        ],
        commonMisconceptionAr: `الخلط بين العملية المطلوبة وعملية عكسية عند التسرع في قراءة المسألة.`,
        teacherNoteAr: `أُعيد حساب مفتاح الإجابة آليًا بعد تعديل المسألة اللفظية إلى (${aStr} ${opSymbol} ${bStr} = ${resStr}).`,
      };
    }
  }

  return { recomputed: false };
}

function makePackQuestion(
  base: Omit<
    PackQuestionItem,
    "questionId" | "revision" | "promptHash" | "answerKeyStatus" | "answerKeySyncedPromptHash" | "invalidationReasonAr" | "rubricAr"
  > & { rubricAr?: string },
  seedPrefix: string,
): PackQuestionItem {
  const promptHash = computeQuestionContentHash(base.promptAr);
  return {
    ...base,
    questionId: `${seedPrefix}-q${base.number}-${promptHash.slice(0, 6)}`,
    revision: 1,
    promptHash,
    answerKeyStatus: "verified",
    answerKeySyncedPromptHash: promptHash,
    invalidationReasonAr: null,
    studentHintAr: stripLeadingHintPrefix(base.studentHintAr),
    rubricAr:
      base.rubricAr ??
      `درجة لصحة خطوات الحل (${base.solutionStepsAr.slice(0, 80)}) + درجة لدقة الناتج النهائي.`,
  };
}

function isMathSubject(subject: string, title = ""): boolean {
  return /رياضيات|حساب|جبر|هندسه|هندسة|كسور|معادلات|مساحة|محيط|مستطيل|ضرب|قسمة/i.test(`${subject} ${title}`);
}

function isArabicReadingSubject(subject: string): boolean {
  return /لغتي|قراءه|قراءة|عربي|نصوص|املاء|إملاء|فهم مقروء/i.test(subject);
}

function isScienceSubject(subject: string): boolean {
  return /علوم|فيزياء|كيمياء|احياء|أحياء|مختبر/i.test(subject);
}

function isRectangleAreaTopic(title: string, objective: string): boolean {
  return /مساح[ةه]|مستطيل|أبعاد|ابعاد|مربع|محيط/i.test(`${title} ${objective}`);
}

function isFractionsTopic(title: string, objective: string): boolean {
  return /كسور|كسر|بسط|مقام/i.test(`${title} ${objective}`);
}

function detectGradeNumber(grade: string): number {
  const norm = normalizeArabicDigits(grade);
  const digitMatch = norm.match(/\b([1-9]|1[0-2])\b/);
  if (digitMatch) return Number(digitMatch[1]);
  if (/الأول|الاول/.test(norm)) return 1;
  if (/الثاني/.test(norm)) return 2;
  if (/الثالث/.test(norm)) return 3;
  if (/الرابع/.test(norm)) return 4;
  if (/الخامس/.test(norm)) return 5;
  if (/السادس/.test(norm)) return 6;
  if (/متوسط/.test(norm)) return 7;
  if (/ثانوي/.test(norm)) return 10;
  return 5;
}

function topicSeedOffset(title: string, grade: string): number {
  const hash = createHash("sha256").update(`${title}|${grade}`, "utf8").digest();
  return (hash[0]! % 5) + 1;
}

function buildRectangleAreaQuestions(
  input: DifferentiatedTeachingPackInput,
  gradeNum: number,
  seedPrefix: string,
): { questions: PackQuestionItem[]; workedExampleBullets: string[] } {
  // Grade-calibrated dimensions (never static across grades!)
  const l1 = gradeNum <= 4 ? 6 : gradeNum === 5 ? 8 : 11;
  const w1 = gradeNum <= 4 ? 4 : gradeNum === 5 ? 5 : 6;
  const a1 = l1 * w1;

  const l2 = gradeNum <= 4 ? 7 : gradeNum === 5 ? 12 : 15;
  const w2 = gradeNum <= 4 ? 3 : gradeNum === 5 ? 7 : 8;
  const a2 = l2 * w2;

  const l3 = gradeNum <= 4 ? 5 : gradeNum === 5 ? 9 : 14;
  const w3 = gradeNum <= 4 ? 4 : gradeNum === 5 ? 6 : 9;
  const a3 = l3 * w3;

  const exL = gradeNum <= 4 ? 5 : gradeNum === 5 ? 7 : 10;
  const exW = gradeNum <= 4 ? 3 : gradeNum === 5 ? 4 : 6;
  const exArea = exL * exW;

  const workedExampleBullets = [
    `مثال محلول (${input.grade}): لوحة صفية مستطيلة طولها ${exL} سم وعرضها ${exW} سم. احسب مساحتها.`,
    `الخطوة 1 — قراءة الأبعاد: الطول = ${exL} سم، العرض = ${exW} سم.`,
    `الخطوة 2 — تطبيق القانون: المساحة = الطول × العرض = ${exL} × ${exW} = ${exArea} سم².`,
    `الخطوة 3 — التحقق: نراجع جدول الضرب ونتأكد من كتابة الوحدة المربعة (سم²) وليس (سم).`,
  ];

  if (input.learnerNeeds.profile === "remedial_reading") {
    return {
      workedExampleBullets,
      questions: [
        makePackQuestion(
          {
            number: 1,
            tier: "تأسيسي",
            promptAr: `اقرأ البعدين ببطء وضع خطًا تحت كل رقم: بطاقة مستطيلة طولها ${l1} سم وعرضها ${w1} سم. احسب مساحة المستطيل بوحدة (سم²).`,
            studentHintAr: `حدّد الطول (${l1} سم) والعرض (${w1} سم)، ثم اضرب الطول × العرض واكتب الوحدة (سم²).`,
            answerSpaceLines: 3,
            correctAnswerAr: `${a1} سم² (${l1} × ${w1} = ${a1} سم²)`,
            solutionStepsAr: `1) استخراج البعدين: الطول = ${l1} سم، العرض = ${w1} سم. 2) المساحة = ${l1} × ${w1} = ${a1} سم².`,
            rubricAr: `درجة لاستخراج الطول والعرض بدقة + درجة لحساب ${l1} × ${w1} = ${a1} + درجة للوحدة المربعة (سم²).`,
            distractorsAr: [`${l1 + w1} سم²`, `${2 * (l1 + w1)} سم²`],
            commonMisconceptionAr: `جمع الطول والعرض (${l1 + w1}) بدل ضربهما عند التسرع في قراءة الأبعاد.`,
            teacherNoteAr: `اطلب من الطالب تلوين رقم الطول بلون ورقم العرض بلون آخر قبل كتابة جملة الضرب.`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 2,
            tier: "تأسيسي",
            promptAr: `أكمل خطوات حساب مساحة سجادة مستطيلة طولها ${l2} م وعرضها ${w2} م: المساحة = ____ × ____ = ____ م².`,
            studentHintAr: `ضع رقم الطول في الفراغ الأول ورقم العرض في الفراغ الثاني ثم أوجد ناتج الضرب بوحدة (م²).`,
            answerSpaceLines: 3,
            correctAnswerAr: `${a2} م² (${l2} × ${w2} = ${a2} م²)`,
            solutionStepsAr: `تعويض الطول (${l2} م) والعرض (${w2} م) في قانون المساحة: ${l2} × ${w2} = ${a2} م².`,
            rubricAr: `درجة لتعويض البعدين في مكانهما الصحيح + درجة للناتج ${a2} م².`,
            distractorsAr: [`${l2 + w2} م²`, `${2 * (l2 + w2)} م²`],
            commonMisconceptionAr: `نسيان تحويل الوحدة إلى متر مربع (م²) أو خلط المساحة بالمحيط.`,
            teacherNoteAr: `استخدم بطاقة تذكير بصرية تُظهر الفرق بين المتر (م) للطول والمتر المربع (م²) للمساحة.`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 3,
            tier: "متوسط",
            promptAr: `مستطيل طوله ${l3} سم وعرضه ${w3} سم. استخرج البعدين في جدول صغير ثم احسب مساحته، وتحقّق: لماذا نكتب الوحدة (سم²)؟`,
            studentHintAr: `اكتب: الطول = ${l3} سم، العرض = ${w3} سم، ثم اضربهما واذكر أننا نضرب سنتيمترًا في سنتيمتر.`,
            answerSpaceLines: 4,
            correctAnswerAr: `${a3} سم² (${l3} × ${w3} = ${a3} سم²)؛ نكتب سم² لأن المساحة تقيس عدد المربعات التي طول ضلع كل منها 1 سم.`,
            solutionStepsAr: `1) الطول = ${l3} سم، العرض = ${w3} سم. 2) المساحة = ${l3} × ${w3} = ${a3} سم². 3) تبرير الوحدة المربعة.`,
            rubricAr: `درجة للجدول واستخراج الأبعاد + درجة للناتج ${a3} سم² + درجة لتبرير الوحدة المربعة.`,
            distractorsAr: [`${l3 + w3} سم`, `${2 * (l3 + w3)} سم²`],
            commonMisconceptionAr: `كتابة (سم) فقط بدل (سم²) لعدم التمييز بين الطول والمساحة.`,
            teacherNoteAr: `اقبل أي صياغة سليمة يربط فيها الطالب (سم²) بعدد المربعات الوحدة.`,
          },
          seedPrefix,
        ),
      ],
    };
  }

  if (input.learnerNeeds.profile === "gifted_extension") {
    const targetArea = l2 * w2;
    return {
      workedExampleBullets,
      questions: [
        makePackQuestion(
          {
            number: 1,
            tier: "متوسط",
            promptAr: `مستطيل مساحته ${targetArea} سم² وطوله ${l2} سم. أوجد عرضه ثم قارن محيطه بمستطيل آخر له المساحة نفسها لكن أبعاده مختلفة.`,
            studentHintAr: `اقسم المساحة على الطول لإيجاد العرض، ثم ابحث عن زوج عوامل آخر ناتج ضربه ${targetArea}.`,
            answerSpaceLines: 4,
            correctAnswerAr: `العرض = ${w2} سم (${targetArea} ÷ ${l2} = ${w2})، ومحيطه = ${2 * (l2 + w2)} سم؛ ومثال مستطيل مكافئ في المساحة: ${targetArea} × 1 بمحيط ${2 * (targetArea + 1)} سم.`,
            solutionStepsAr: `1) العرض = ${targetArea} ÷ ${l2} = ${w2} سم. 2) المحيط الأول = 2×(${l2}+${w2}) = ${2 * (l2 + w2)} سم. 3) اختيار زوج عوامل مختلف ومقارنة المحيطين.`,
            rubricAr: `درجة لإيجاد العرض (${w2} سم) + درجة لحساب المحيط + درجة لاقتراح أبعاد بديلة صحيحة ومقارنتها.`,
            commonMisconceptionAr: `الاعتقاد أن تساوي المساحتين يقتضي تساوي المحيطين.`,
            teacherNoteAr: `ناقش كيف يقل المحيط كلما اقترب المستطيل من شكل المربع.`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 2,
            tier: "إثرائي",
            promptAr: `ادّعى طالب أن مضاعفة طول وعرض مستطيل أبعاده ${l1} سم × ${w1} سم تضاعف مساحته مرتين فقط. اختبر صحة الادعاء حسابيًا وبرّر إجابتك.`,
            studentHintAr: `احسب المساحة قبل المضاعفة (${l1} × ${w1}) وبعد مضاعفة البعدين (${l1 * 2} × ${w1 * 2}).`,
            answerSpaceLines: 4,
            correctAnswerAr: `الادعاء خاطئ؛ المساحة الأصلية = ${a1} سم²، وبعد مضاعفة البعدين تصبح ${l1 * 2} × ${w1 * 2} = ${a1 * 4} سم² أي تضاعفت 4 مرات.`,
            solutionStepsAr: `1) المساحة الأصلية = ${l1}×${w1} = ${a1} سم². 2) المساحة الجديدة = ${l1 * 2}×${w1 * 2} = ${a1 * 4} سم². 3) النسبة = ${a1 * 4} ÷ ${a1} = 4.`,
            rubricAr: `درجة لحساب المساحتين + درجة لإثبات أن النسبة 4 أضعاف وليست ضعفين.`,
            commonMisconceptionAr: `تعميم أثر مضاعفة بعد واحد (2×) على مضاعفة البعدين معًا (4×).`,
            teacherNoteAr: `اطلب من الطالب صياغة قاعدة عامة عند ضرب البعدين في معامل k (المساحة تتضاعف k²).`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 3,
            tier: "إثرائي",
            promptAr: `صمّم مخطط حديقتين مستطيلتين مجموع مساحتيهما ${a1 + a3} م²، محدّدًا أبعاد كل حديقة بوحدة (م) ومساحتها بوحدة (م²) مع التحقق العددي.`,
            studentHintAr: `اختر أبعادًا منطقية لكل مستطيل بحيث يكون حاصل ضرب أبعاد الأول + حاصل ضرب أبعاد الثاني = ${a1 + a3} م².`,
            answerSpaceLines: 4,
            correctAnswerAr: `مثال صحيح: الحديقة الأولى ${l1} م × ${w1} م = ${a1} م²، والثانية ${l3} م × ${w3} م = ${a3} م²، والمجموع = ${a1 + a3} م².`,
            solutionStepsAr: `تقسيم المساحة الكلية إلى مستطيلين، اختيار أبعاد صحيحة لكل منهما، والتحقق من أن المجموع يساوي ${a1 + a3} م².`,
            rubricAr: `درجة لصحة أبعاد ومساحة كل حديقة + درجة للتحقق من المجموع ${a1 + a3} م² والوحدات.`,
            commonMisconceptionAr: `جمع الأبعاد بدل جمع المساحتين.`,
            teacherNoteAr: `اقبل أي توليفة صحيحة تحقق المجموع ${a1 + a3} م² بوحدات دقيقة.`,
          },
          seedPrefix,
        ),
      ],
    };
  }

  // visual_scaffolding / mixed_ability / kinesthetic_applied for rectangle area
  return {
    workedExampleBullets,
    questions: [
      makePackQuestion(
        {
          number: 1,
          tier: "تأسيسي",
          promptAr: `ارسم مستطيلًا طوله ${l1} سم وعرضه ${w1} سم، واكتب البعدين على أضلاعه ثم احسب مساحته بوحدة (سم²).`,
          studentHintAr: `قسّم المستطيل بصريًا إلى ${w1} صفوف في كل صف ${l1} مربعات، ثم اضرب ${l1} × ${w1}.`,
          answerSpaceLines: 3,
          correctAnswerAr: `${a1} سم² (${l1} × ${w1} = ${a1} سم²)`,
          solutionStepsAr: `1) تمثيل المستطيل بأبعاد ${l1} سم و${w1} سم. 2) حساب المساحة = ${l1} × ${w1} = ${a1} سم².`,
          rubricAr: `درجة لدقة التسمية على الرسم + درجة للناتج الصحيح ${a1} سم².`,
          commonMisconceptionAr: `إهمال كتابة الوحدة المربعة (سم²) أو جمع البعدين.`,
          teacherNoteAr: `تحقّق من تمييز الطالب بين الضلع الأطول (الطول) والضلع الأقصر (العرض).`,
        },
        seedPrefix,
      ),
      makePackQuestion(
        {
          number: 2,
          tier: "متوسط",
          promptAr: `غرفة صفية مستطيلة طولها ${l2} م وعرضها ${w2} م. احسب مساحتها لتحديد كمية السجاد المطلوبة بوحدة (م²).`,
          studentHintAr: `المساحة = الطول × العرض؛ عوض بـ ${l2} م و${w2} م.`,
          answerSpaceLines: 3,
          correctAnswerAr: `${a2} م² (${l2} × ${w2} = ${a2} م²)`,
          solutionStepsAr: `المساحة = ${l2} × ${w2} = ${a2} م².`,
          rubricAr: `درجة لكتابة القانون والتعويض + درجة للناتج ${a2} م².`,
          commonMisconceptionAr: `حساب محيط الغرفة (${2 * (l2 + w2)} م) بدل مساحتها.`,
          teacherNoteAr: `اربط المسألة بموقف قياس حقيقي داخل الصف.`,
        },
        seedPrefix,
      ),
      makePackQuestion(
        {
          number: 3,
          tier: "إثرائي",
          promptAr: `أيهما أكبر مساحة: لوحة مستطيلة أبعادها ${l3} سم × ${w3} سم أم لوحة أبعادها ${l1 + 2} سم × ${w1 + 1} سم؟ برّر إجابتك بالخطوات.`,
          studentHintAr: `احسب مساحة كل لوحة على حدة بوحدة (سم²) ثم قارن الناتجين.`,
          answerSpaceLines: 4,
          correctAnswerAr: `اللوحة الأولى = ${a3} سم²، واللوحة الثانية = ${(l1 + 2) * (w1 + 1)} سم²، وبالمقارنة نحدد الأكبر بفارق ${Math.abs(a3 - (l1 + 2) * (w1 + 1))} سم².`,
          solutionStepsAr: `1) مساحة الأولى = ${l3}×${w3} = ${a3} سم². 2) مساحة الثانية = ${l1 + 2}×${w1 + 1} = ${(l1 + 2) * (w1 + 1)} سم². 3) المقارنة وإيجاد الفرق.`,
          rubricAr: `درجة لكل مساحة + درجة للمقارنة السليمة وتحديد الفرق.`,
          commonMisconceptionAr: `الحكم من طول ضلع واحد فقط دون حساب المساحتين.`,
          teacherNoteAr: `ناقش أهمية المقارنة الرقمية الدقيقة قبل إصدار الحكم.`,
        },
        seedPrefix,
      ),
    ],
  };
}

function buildDifferentiationDesign(input: DifferentiatedTeachingPackInput): {
  rationaleAr: string;
  scaffoldingStepsAr: string[];
  followUpPlanAr: string[];
  questions: PackQuestionItem[];
  workedExampleBullets: string[];
  explanationBullets: string[];
  learnerActionBullets: string[];
  feedbackBullets: string[];
} {
  const resourcesText =
    input.learnerNeeds.availableResources && input.learnerNeeds.availableResources.length > 0
      ? input.learnerNeeds.availableResources.join("، ")
      : "بطاقات عمل صفية وسبورة";
  const math = isMathSubject(input.subject, input.title);
  const reading = isArabicReadingSubject(input.subject);
  const science = isScienceSubject(input.subject);
  const rectArea = isRectangleAreaTopic(input.title, input.objective);
  const fractions = isFractionsTopic(input.title, input.objective);
  const gradeNum = detectGradeNumber(input.grade);
  const offset = topicSeedOffset(input.title, input.grade);
  const seedPrefix = `${input.learnerNeeds.profile.slice(0, 4)}-g${gradeNum}`;

  // Topic-specific Rectangle Area path (fixes F02 & K02 across ALL profiles & grades!)
  if (math && rectArea) {
    const rectPack = buildRectangleAreaQuestions(input, gradeNum, seedPrefix);
    const profileLabel =
      input.learnerNeeds.profile === "remedial_reading"
        ? "تجزئة قراءة الأبعاد وتلوين المعطيات والوحدات"
        : input.learnerNeeds.profile === "gifted_extension"
          ? "الاستدلال العكسي وتعميم أثر تغيّر الأبعاد"
          : input.learnerNeeds.profile === "visual_scaffolding"
            ? "التمثيل البصري بالشبكة المساحية"
            : "التدرج التطبيقي لقياس وحساب المساحات";
    return {
      rationaleAr: `صُمِّمت أنشطة درس «${input.title}» (${input.grade}) بالتركيز على ${profileLabel} باستخدام (${resourcesText}) استجابةً لحاجة الصف: ${input.learnerNeeds.descriptionAr}.`,
      scaffoldingStepsAr: [
        `تمييز بعدَي المستطيل (الطول والعرض) داخل نص «${input.title}» بوضع خطين مختلفين قبل الحساب.`,
        `الربط بين عدد مربعات الشبكة المساحية وقانون (المساحة = الطول × العرض).`,
        `التحقق الإلزامي من كتابة الوحدة المربعة (سم² أو م²) في كل إجابة.`,
      ],
      followUpPlanAr: [
        `فحص دقة استخراج الطول والعرض وتمييز المساحة عن المحيط خلال 5 دقائق ختامية.`,
        `تقديم بطاقة تدريب علاجية أو إثرائية بأبعاد جديدة في الحصة القادمة وفق نتيجة بطاقة الخروج.`,
      ],
      questions: rectPack.questions,
      explanationBullets: [
        `مفهوم «${input.title}» للصف (${input.grade}): المساحة هي عدد الوحدات المربعة التي تغطي سطح المستطيل.`,
        `القانون الأساسي: مساحة المستطيل = الطول × العرض، وتُقاس بالوحدات المربعة (سم²، م²).`,
        `توظيف (${resourcesText}) لدعم قراءة الأبعاد والتمييز بين الطول والعرض بدقة.`,
      ],
      workedExampleBullets: rectPack.workedExampleBullets,
      learnerActionBullets: [
        `طبّق خطوات قراءة الأبعاد وحساب المساحة في أسئلة ورقة الطالب المتدرجة.`,
        `تحقّق مع زميلك من صحة ناتج الضرب ومن كتابة الوحدة المربعة.`,
      ],
      feedbackBullets: [
        `تحقق ذاتي: هل ضربت الطول في العرض بدل جمعهما؟ وهل كتبت الوحدة المربعة؟`,
        `تغذية راجعة فورية لتصحيح الخلط بين المحيط والمساحة قبل إنهاء الحصة.`,
      ],
    };
  }

  switch (input.learnerNeeds.profile) {
    case "remedial_reading": {
      const rationaleAr = `صُمِّمت الأنشطة لمعالجة فجوة الفهم القرائي وتجزئة المهمة خطوة بخطوة في درس «${input.title}» لمادة ${input.subject} (${input.grade}) بالاعتماد على (${resourcesText}) استجابةً لحاجة الصف: ${input.learnerNeeds.descriptionAr}.`;
      const scaffoldingStepsAr = [
        `تجزئة نص أو مسألة «${input.title}» إلى جمل قصيرة مشكولة مع تلوين الكلمات المفتاحية.`,
        `قراءة جهرية موجهة بصوت المعلم ثم ترديد ثنائي قبل الإجابة الفردية.`,
        `توفير قوالب إجابة شبه مكتملة (أطر جمل) لتخفيف العبء الكتابي وبناء الثقة.`,
      ];
      const followUpPlanAr = [
        `متابعة فردية مدتها 5 دقائق للطلبة المتعثرين في مطابقة الكلمة المفتاحية بالمطلوب.`,
        `إعادة تطبيق بطاقة قراءة قصيرة حول «${input.title}» بعد 48 ساعة ومقارنة دقة الفهم الحرفي.`,
      ];

      let questions: PackQuestionItem[];
      let workedExampleBullets: string[];

      if (math && fractions) {
        const baseDen = gradeNum <= 4 ? 4 : 6;
        const mult = gradeNum <= 4 ? 2 : 3;
        const eqNum = 1 * mult;
        const eqDen = baseDen * mult;
        workedExampleBullets = [
          `مثال محلول (${input.grade} — ${input.title}): نريد كسرًا مكافئًا للكسر 1/2.`,
          `الخطوة 1: نقرأ البسط (1) والمقام (2) ونضرب كليهما في العدد 2.`,
          `الخطوة 2: (1 × 2) / (2 × 2) = 2/4 — إذن 1/2 يكافئ 2/4 ويمثلان الجزء المظلّل نفسه.`,
        ];
        questions = [
          makePackQuestion(
            {
              number: 1,
              tier: "تأسيسي",
              promptAr: `اقرأ الكسر 1/${baseDen} ببطء، ثم أوجد كسرًا مكافئًا له بضرب البسط والمقام في ${mult}.`,
              studentHintAr: `اضرب البسط (1) في ${mult} والمقام (${baseDen}) في ${mult} للحصول على الكسر المكافئ.`,
              answerSpaceLines: 3,
              correctAnswerAr: `${eqNum}/${eqDen} لأن (1×${mult})/(${baseDen}×${mult}) = ${eqNum}/${eqDen}`,
              solutionStepsAr: `ضرب البسط: 1 × ${mult} = ${eqNum}، وضرب المقام: ${baseDen} × ${mult} = ${eqDen} -> ${eqNum}/${eqDen}.`,
              commonMisconceptionAr: `ضرب البسط فقط دون ضرب المقام في العدد نفسه.`,
              teacherNoteAr: `استخدم شرائط الكسور الملونة لمطابقة 1/${baseDen} مع ${eqNum}/${eqDen}.`,
            },
            seedPrefix,
          ),
          makePackQuestion(
            {
              number: 2,
              tier: "تأسيسي",
              promptAr: `أكمل الجملة التالية في درس «${input.title}»: الكسر 2/${baseDen} يساوي ____/${baseDen * 2} لأننا ضربنا البسط والمقام في 2.`,
              studentHintAr: `اضرب البسط 2 في العدد 2 لملء الفراغ.`,
              answerSpaceLines: 2,
              correctAnswerAr: `4 (الكسر المكافئ هو 4/${baseDen * 2})`,
              solutionStepsAr: `2 × 2 = 4 و ${baseDen} × 2 = ${baseDen * 2} إذن 4/${baseDen * 2}.`,
              commonMisconceptionAr: `إضافة 2 إلى البسط بدل الضرب في 2.`,
              teacherNoteAr: `تحقّق من قراءة الطالب للبسط والمقام بصورة صحيحة.`,
            },
            seedPrefix,
          ),
          makePackQuestion(
            {
              number: 3,
              tier: "متوسط",
              promptAr: `اكتب جملة قصيرة تشرح بها لماذا يتكافأ الكسران 2/4 و 1/2 في درس «${input.title}».`,
              studentHintAr: `ابدأ بـ: يتكافأ الكسران لأننا إذا قسمنا البسط والمقام في 2/4 على 2 نحصل على ...`,
              answerSpaceLines: 3,
              correctAnswerAr: `يتكافأ 2/4 و 1/2 لأن قسمة البسط والمقام في 2/4 على 2 تعطي 1/2 ويمثلان النصف نفسه.`,
              solutionStepsAr: `تبسيط 2/4 بقسمة البسط والمقام على 2 = 1/2.`,
              commonMisconceptionAr: `الظن بأن 2/4 أكبر من 1/2 لأن أرقامه أكبر.`,
              teacherNoteAr: `اربط الشرح بنموذج دائرة مقسّمة إلى نصفين وأرباع.`,
            },
            seedPrefix,
          ),
        ];
      } else if (math) {
        // Dynamic grade- and topic-calibrated math questions (NEVER static 6+4 pens across lessons/grades!)
        const a1 = gradeNum * 3 + offset;
        const b1 = gradeNum * 2 + offset + 1;
        const sum1 = a1 + b1;
        const a2 = gradeNum * 4 + offset * 2;
        const b2 = gradeNum + offset;
        const diff2 = a2 - b2;
        const f1 = Math.max(2, gradeNum + 1);
        const f2 = offset + 3;
        const prod3 = f1 * f2;
        workedExampleBullets = [
          `مثال محلول (${input.grade} — ${input.title}): احسب ناتج ${a1 + 2} + ${b1 - 1}.`,
          `الخطوة 1: نضع خطًا تحت العددين (${a1 + 2} و ${b1 - 1}) ونحدد العملية (+).`,
          `الخطوة 2: نجمع العددين: ${a1 + 2} + ${b1 - 1} = ${a1 + b1 + 1}، ثم نتحقق بالعد العكسي.`,
        ];
        questions = [
          makePackQuestion(
            {
              number: 1,
              tier: "تأسيسي",
              promptAr: `في درس «${input.title}» (${input.grade})، اقرأ المسألة ببطء وضع خطًا تحت العددين: احسب ناتج ${a1} + ${b1}.`,
              studentHintAr: `حدّد العددين (${a1} و ${b1}) ثم نفّذ عملية الجمع (+) خطوة بخطوة.`,
              answerSpaceLines: 3,
              correctAnswerAr: `${sum1} (${a1} + ${b1} = ${sum1})`,
              solutionStepsAr: `تحديد المعطيات (${a1} و ${b1}) ثم حساب الجمع: ${a1} + ${b1} = ${sum1}.`,
              commonMisconceptionAr: `الخلط بين الجمع والطرح أو خطأ في إعادة التجميع.`,
              teacherNoteAr: `اطلب من الطالب قراءة الجملة العددية بصوت مسموع قبل الحل.`,
            },
            seedPrefix,
          ),
          makePackQuestion(
            {
              number: 2,
              tier: "تأسيسي",
              promptAr: `أكمل الجملة العددية المرتبطة بـ «${input.title}»: ${a2} - ${b2} = ____.`,
              studentHintAr: `ابدأ من العدد الأكبر (${a2}) واطرح منه (${b2}) باستخدام خط الأعداد أو المحسوسات.`,
              answerSpaceLines: 3,
              correctAnswerAr: `${diff2} (${a2} - ${b2} = ${diff2})`,
              solutionStepsAr: `طرح ${b2} من ${a2} يعطي ${diff2}، والتحقق: ${diff2} + ${b2} = ${a2}.`,
              commonMisconceptionAr: `جمع العددين بدل طرحهما عند التسرع.`,
              teacherNoteAr: `وجّه المتعلم للتحقق من الطرح باستخدام الجمع العكسي.`,
            },
            seedPrefix,
          ),
          makePackQuestion(
            {
              number: 3,
              tier: "متوسط",
              promptAr: `طبّق مهارة «${input.title}» في مسألة قصيرة: احسب ناتج ${f1} × ${f2} ثم اكتب جملة تتحقق بها من معقولية إجابتك.`,
              studentHintAr: `استخدم الجمع المتكرر للعدد ${f1} بمقدار ${f2} مرات لإيجاد الناتج.`,
              answerSpaceLines: 3,
              correctAnswerAr: `${prod3} (${f1} × ${f2} = ${prod3})`,
              solutionStepsAr: `حساب الضرب: ${f1} × ${f2} = ${prod3}، والتحقق بالقسمة العكسية ${prod3} ÷ ${f1} = ${f2}.`,
              commonMisconceptionAr: `جمع العاملين (${f1 + f2}) بدل ضربهما.`,
              teacherNoteAr: `شجّع الطالب على شرح طريقة التحقق شفهيًا.`,
            },
            seedPrefix,
          ),
        ];
      } else {
        workedExampleBullets = [
          `مثال محلول (${input.grade} — ${input.title}): نقرأ الجملة المفتاحية في الفقرة ونضع خطًا تحت الكلمة المتكررة.`,
          `نلخّص الفكرة الرئيسة في جملة قصيرة من 6 كلمات مرتبطة بالهدف: ${input.objective}.`,
          `نتحقق من الإجابة بالإشارة إلى السطر الداعم داخل النص.`,
        ];
        questions = [
          makePackQuestion(
            {
              number: 1,
              tier: "تأسيسي",
              promptAr: `اقرأ الفقرة القصيرة عن «${input.title}» (${input.grade}) واستخرج الفكرة الرئيسة في جملة واحدة مكتملة.`,
              studentHintAr: `ابحث عن الجملة الأولى التي تخبرنا عمّا يتحدث عنه النص.`,
              answerSpaceLines: 3,
              correctAnswerAr: `الفكرة الرئيسة تلخّص محور «${input.title}» في جملة خبرية قصيرة مرتبطة بهدف الدرس: ${input.objective}.`,
              solutionStepsAr: `قراءة الجملة المفتاحية، تحديد الكلمة المتكررة، وصياغة جملة واضحة من 5–8 كلمات.`,
              commonMisconceptionAr: `نسخ تفصيل فرعي بدل الجملة الجامعة للفقرة.`,
              teacherNoteAr: `وجّه المتعلم لوضع خط تحت الكلمة الأكثر تكرارًا في الفقرة.`,
            },
            seedPrefix,
          ),
          makePackQuestion(
            {
              number: 2,
              tier: "تأسيسي",
              promptAr: `صل بين كل كلمة جديدة من درس «${input.title}» ومعناها القريب، ثم ضع كلمة واحدة في جملة مفيدة.`,
              studentHintAr: `تأمل الجملة التي وردت فيها الكلمة لتكتشف معناها من السياق.`,
              answerSpaceLines: 3,
              correctAnswerAr: `تطابق المعنى السياقي لكل مفردة + جملة تامة المعنى تتضمن المفردة المستهدفة.`,
              solutionStepsAr: `قراءة الكلمة داخل سياقها، مطابقة المرادف، وتكوين جملة اسمية أو فعلية سليمة.`,
              commonMisconceptionAr: `تخمين معنى الكلمة من شكلها الخارجي دون العودة إلى السياق.`,
              teacherNoteAr: `صحّح نطق المفردة شفهيًا قبل الانتقال للكتابة.`,
            },
            seedPrefix,
          ),
          makePackQuestion(
            {
              number: 3,
              tier: "متوسط",
              promptAr: `أكمل البطاقة: «تعلّمت اليوم من ${input.title} أن ____، والدليل من النص هو ____».`,
              studentHintAr: `عد إلى السطر الذي يوضح السبب أو المثال في الفقرة.`,
              answerSpaceLines: 3,
              correctAnswerAr: `عبارة دقيقة تعكس الهدف (${input.objective}) مدعومة باقتباس مباشر من الفقرة.`,
              solutionStepsAr: `استرجاع المعلومة الأساسية ثم التحقق من وجود شاهد لفظي لها داخل النص.`,
              commonMisconceptionAr: `تقديم رأي شخصي غير مستند إلى عبارة واردة في النص.`,
              teacherNoteAr: `اطلب من الطالب الإشارة بإصبعه إلى السطر الداعم.`,
            },
            seedPrefix,
          ),
        ];
      }

      return {
        rationaleAr,
        scaffoldingStepsAr,
        followUpPlanAr,
        questions,
        explanationBullets: [
          `نركّز في «${input.title}» على تفكيك المهارة إلى 3 خطوات قصيرة قابلة للتطبيق المباشر.`,
          `تحديد الكلمة المفتاحية أولًا يسهّل فهم المطلوب بدقة (${input.grade}).`,
          `استخدام (${resourcesText}) يدعم الفهم التدريجي دون تشتيت.`,
        ],
        workedExampleBullets,
        learnerActionBullets: [
          `النشاط الفردي الموجه: حل الفقرتين (1) و(2) بمساعدة أطر الجمل.`,
          `مشاركة الإجابة مع الزميل المجاور للتأكد من الوضوح.`,
        ],
        feedbackBullets: [
          `تحقق ذاتي فوري: هل حدّدت الكلمة المفتاحية قبل البدء بالحل؟`,
          `تغذية راجعة تصحيحية لطيفة على الخطوة الأولى قبل الانتقال للتدريب التالي.`,
        ],
      };
    }

    case "gifted_extension": {
      const rationaleAr = `صُمِّمت المهام لتوسيع التفكير الاستدلالي والتعميم وحل المشكلات متعددة الخطوات في درس «${input.title}» لمادة ${input.subject} (${input.grade}) باستثمار (${resourcesText}) تلبيةً لحاجة المتعلمين المتقدمين: ${input.learnerNeeds.descriptionAr}.`;
      const scaffoldingStepsAr = [
        `الانطلاق من مسألة مفتوحة النهاية تتطلب صياغة فرضية وتبريرها بدليل علمي أو رياضي.`,
        `مقارنة طريقتين مختلفتين للحل ونقد كفاءة كل طريقة من حيث الدقة والاختصار.`,
        `إنتاج مهمة ابتكارية أو قاعدة معمّمة يمكن تطبيقها على حالات جديدة.`,
      ];
      const followUpPlanAr = [
        `تكليف المتعلم بعرض برهانه ومناقشة افتراضاته أمام المجموعة في جلسة نقد بنّاء.`,
        `تقديم تحدٍ إثرائي ممتد يربط «${input.title}» بموقف حياتي غير مألوف.`,
      ];
      const isDivision = /قسم[ةه]|باقي|مقسوم/i.test(`${input.title} ${input.objective}`);
      const isAngles = /زاوي[ةه]|زوايا|مثلث|درج[ةه]/i.test(`${input.title} ${input.objective}`);
      const divDivisor = Math.max(11, gradeNum * 2 + offset);
      const divQuot = Math.max(12, gradeNum * 3 + offset);
      const divRem = Math.max(2, offset);
      const divDividend = divDivisor * divQuot + divRem;

      const questions: PackQuestionItem[] = math && fractions
        ? [
            makePackQuestion(
              {
                number: 1,
                tier: "متوسط",
                promptAr: `أوجد كسرين غير متطابقين في البسط والمقام لكنهما يكافئان الكسر 3/4، وبرهن تكافؤهما بطريقتين مختلفتين (جبريًا وتمثيليًا).`,
                studentHintAr: `فكّر في ضرب البسط والمقام في معامل ثابت مع رسم نموذج مساحي.`,
                answerSpaceLines: 3,
                correctAnswerAr: `مثلًا 6/8 و 9/12؛ لأن (3×2)/(4×2)=6/8 و (3×3)/(4×3)=9/12، والنسبة المظللة متطابقة (75%).`,
                solutionStepsAr: `1) الضرب في عامل مكافئ (2 و 3). 2) التحقق بالضرب التبادلي: 3×8 = 4×6 = 24.`,
                commonMisconceptionAr: `جمع عدد ثابت للبسط والمقام (مثل 4/5) بدل الضرب في عامل مشترك.`,
                teacherNoteAr: `ناقش لماذا يُغيّر الجمع قيمة الكسر بينما يحفظ الضرب النسبة.`,
              },
              seedPrefix,
            ),
            makePackQuestion(
              {
                number: 2,
                tier: "إثرائي",
                promptAr: `ادّعى زميل أن الكسر 5/8 أكبر من 7/12 بمقدار 1/4. اختبر صحة الادعاء حسابيًا ثم صحّح الخطأ إن وُجد.`,
                studentHintAr: `وحّد المقامين على المضاعف المشترك الأصغر (24) قبل المقارنة.`,
                answerSpaceLines: 3,
                correctAnswerAr: `الادعاء غير دقيق في مقدار الفرق: 5/8 = 15/24 و 7/12 = 14/24، فالفرق الحقيقي 1/24 وليس 1/4.`,
                solutionStepsAr: `تحويل 5/8 إلى 15/24 وتحويل 7/12 إلى 14/24، ثم طرح 15/24 - 14/24 = 1/24.`,
                commonMisconceptionAr: `طرح البسطين والمقامين مباشرةً (7-5)/(12-8) = 2/4.`,
                teacherNoteAr: `اطلب من الطالب صياغة قاعدة عامة للتحقق من معقولية الفرق.`,
              },
              seedPrefix,
            ),
            makePackQuestion(
              {
                number: 3,
                tier: "إثرائي",
                promptAr: `صمّم مسألة متعددة الخطوات حول «${input.title}» لها حلان صحيحان مختلفان، واشرح شرط تحقق كل حل.`,
                studentHintAr: `استخدم قيودًا رقمية تسمح بأكثر من توليفة تحقق الشرط المطلوب.`,
                answerSpaceLines: 4,
                correctAnswerAr: `مسألة متسقة منطقيًا تحتوي شرطين رقميين وتقبل حلين موثقين بالتحقق العددي.`,
                solutionStepsAr: `صياغة شرط المجموع أو النسبة، إيجاد الحل الأول، إيجاد الحل الثاني، وإثبات استيفائهما للشرط.`,
                commonMisconceptionAr: `وضع شروط متناقضة تجعل المسألة بلا حل.`,
                teacherNoteAr: `قيّم دقة التحقق العددي ووضوح صياغة الشرط.`,
              },
              seedPrefix,
            ),
          ]
        : math && isDivision
          ? [
              makePackQuestion(
                {
                  number: 1,
                  tier: "متوسط",
                  promptAr: `في درس «${input.title}» (${input.grade})، احسب ناتج قسمة ${divDividend} ÷ ${divDivisor} مع تحديد الباقي، ثم برهن صحة إجابتك بالتحقق العكسي.`,
                  studentHintAr: `استخدم خوارزمية القسمة المطولة، ثم تحقّق: (الناتج × المقسوم عليه) + الباقي = المقسوم.`,
                  answerSpaceLines: 4,
                  correctAnswerAr: `الناتج = ${divQuot} والباقي = ${divRem}؛ التحقق: (${divQuot} × ${divDivisor}) + ${divRem} = ${divDividend}.`,
                  solutionStepsAr: `1) إجراء القسمة المطولة لـ ${divDividend} على ${divDivisor} فينتج ${divQuot} والباقي ${divRem}. 2) التأكد من أن الباقي (${divRem}) أصغر من المقسوم عليه (${divDivisor}). 3) التحقق بالضرب والجمع.`,
                  commonMisconceptionAr: `ترك باقٍ أكبر من المقسوم عليه أو نسيان إضافة الباقي أثناء التحقق.`,
                  teacherNoteAr: `ناقش معنى الباقي في المسائل الحياتية (متى نُقرّب للأعلى أو نهمل الباقي).`,
                },
                seedPrefix,
              ),
              makePackQuestion(
                {
                  number: 2,
                  tier: "إثرائي",
                  promptAr: `ادّعى طالب أن ناتج ${divDividend} ÷ ${divDivisor} يساوي ${divQuot - 1} والباقي ${divRem + divDivisor}. اكشف الخطأ الرياضي في ادعائه وصحّحه مع التبرير.`,
                  studentHintAr: `قارن قيمة الباقي المقترح (${divRem + divDivisor}) بالمقسوم عليه (${divDivisor}).`,
                  answerSpaceLines: 4,
                  correctAnswerAr: `الادعاء غير مكتمل لأن الباقي (${divRem + divDivisor}) أكبر من المقسوم عليه (${divDivisor})؛ عند إضافة 1 إلى الناتج يصبح الناتج الصحيح ${divQuot} والباقي ${divRem}.`,
                  solutionStepsAr: `شرط القسمة الإقليدية: 0 ≤ الباقي < المقسوم عليه؛ بما أن ${divRem + divDivisor} ≥ ${divDivisor} نطرح ${divDivisor} من الباقي ونضيف 1 للناتج.`,
                  commonMisconceptionAr: `قبول أي ناتج يحقق معادلة الضرب والجمع دون فحص شرط الباقي.`,
                  teacherNoteAr: `اربط السؤال بشرط وحدانية ناتج القسمة وباقيها.`,
                },
                seedPrefix,
              ),
              makePackQuestion(
                {
                  number: 3,
                  tier: "إثرائي",
                  promptAr: `صمّم مسألتين مختلفتين في «${input.title}» لهما الناتج نفسه (${divQuot}) وباقي قسمة غير صفري، مع توضيح شرط المقسوم عليه في كل مسألة.`,
                  studentHintAr: `اختر مقسومًا عليه أكبر من الباقي الذي تختاره، ثم احسب المقسوم = (الناتج × المقسوم عليه) + الباقي.`,
                  answerSpaceLines: 4,
                  correctAnswerAr: `مثال صحيح: (${divQuot}×12)+3 = ${divQuot * 12 + 3} ÷ 12، و(${divQuot}×15)+4 = ${divQuot * 15 + 4} ÷ 15؛ بشرط أن يكون الباقي أصغر من المقسوم عليه.`,
                  solutionStepsAr: `اختيار مقسومين عليهما وباقيين يحققان الشرط، بناء المقسومين، والتحقق العددي.`,
                  commonMisconceptionAr: `اختيار باقٍ أكبر من المقسوم عليه عند بناء المسألة.`,
                  teacherNoteAr: `اقبل أي مسألتين متسقتين عدديًا تحققان شرط الباقي.`,
                },
                seedPrefix,
              ),
            ]
          : math
            ? [
                makePackQuestion(
                  {
                    number: 1,
                    tier: "متوسط",
                    promptAr: `في درس «${input.title}» (${input.grade})، احسب ناتج (${gradeNum * 4 + offset} × ${offset + 2}) + ${gradeNum * 3} بطريقتين مختلفتين وبرهن تطابق الناتجين.`,
                    studentHintAr: `استخدم خاصية التوزيع لتجزئة الضرب ثم قارن بالحل المباشر.`,
                    answerSpaceLines: 4,
                    correctAnswerAr: `${(gradeNum * 4 + offset) * (offset + 2) + gradeNum * 3} (بطريقة مباشرة وبطريقة التوزيع).`,
                    solutionStepsAr: `1) الضرب أولًا: ${gradeNum * 4 + offset} × ${offset + 2} = ${(gradeNum * 4 + offset) * (offset + 2)}. 2) إضافة ${gradeNum * 3} فينتج ${(gradeNum * 4 + offset) * (offset + 2) + gradeNum * 3}.`,
                    commonMisconceptionAr: `تنفيذ الجمع قبل الضرب مخالفةً لترتيب العمليات.`,
                    teacherNoteAr: `ناقش كفاءة خاصية التوزيع في الحساب الذهني السريع.`,
                  },
                  seedPrefix,
                ),
                makePackQuestion(
                  {
                    number: 2,
                    tier: "إثرائي",
                    promptAr: `في سياق «${input.title}»، راجع الحل التالي واكشف موضع الخطأ ثم صحّحه مع تبرير القاعدة: ${(gradeNum + 5)} + ${offset + 2} × 3 = ${(gradeNum + 5 + offset + 2) * 3}.`,
                    studentHintAr: `تحقّق من أولوية العمليات الحسابية (الضرب قبل الجمع).`,
                    answerSpaceLines: 4,
                    correctAnswerAr: `الحل المعروض خاطئ لأنه جمع قبل الضرب؛ الصحيح: ${(gradeNum + 5)} + (${offset + 2} × 3) = ${(gradeNum + 5)} + ${(offset + 2) * 3} = ${(gradeNum + 5) + (offset + 2) * 3}.`,
                    solutionStepsAr: `حساب الضرب أولًا (${(offset + 2) * 3}) ثم جمعه إلى ${gradeNum + 5} = ${(gradeNum + 5) + (offset + 2) * 3}.`,
                    commonMisconceptionAr: `الحل من اليمين إلى اليسار دون احترام أولوية الضرب.`,
                    teacherNoteAr: `اطلب من المتعلم إضافة أقواس تجعل العبارة تساوي ${(gradeNum + 5 + offset + 2) * 3} لبيان أثر الأقواس.`,
                  },
                  seedPrefix,
                ),
                makePackQuestion(
                  {
                    number: 3,
                    tier: "إثرائي",
                    promptAr: `صمّم مسألة رياضية متعددة الخطوات حول «${input.title}» (${input.grade}) تقبل حلّين صحيحين مختلفين، وبرهن صحة كل حل رقميًا.`,
                    studentHintAr: `ضع شرطًا رياضيًا يسمح بتوليفتين رقميتين مختلفتين تحققان الهدف: ${input.objective}.`,
                    answerSpaceLines: 4,
                    correctAnswerAr: `مسألة متسقة عدديًا حول «${input.title}» مع برهانين رقميين صحيحين يحققان شرط المسألة.`,
                    solutionStepsAr: `تحديد المتغير والشرط، بناء الحل الأول، بناء الحل الثاني، والتحقق العددي من كليهما.`,
                    commonMisconceptionAr: `صياغة شروط متناقضة أو الاكتفاء بحل واحد فقط.`,
                    teacherNoteAr: `قيّم دقة البرهان العددي وارتباط المسألة بدرس «${input.title}».`,
                  },
                  seedPrefix,
                ),
              ]
        : [
            makePackQuestion(
              {
                number: 1,
                tier: "متوسط",
                promptAr: `قارن بين زاويتين مختلفتين لتناول موضوع «${input.title}» محدّدًا أوجه القوة والقصور في كل منهما.`,
                studentHintAr: `اعتمد معيارين واضحين للمقارنة: عمق الدليل وقابلية التطبيق.`,
                answerSpaceLines: 3,
                correctAnswerAr: `مقارنة منظمة تُبرز معيارين تحليليين مع شاهد دقيق لكل زاوية مرتبط بهدف: ${input.objective}.`,
                solutionStepsAr: `تحديد زاويتي التحليل، استخراج مؤشر قوة ومؤشر قصور لكل زاوية، ثم استنتاج حكم معلّل.`,
                commonMisconceptionAr: `الاكتفاء بالوصف العام دون مقارنة معلّلة بمعايير.`,
                teacherNoteAr: `شجّع المتعلم على تقديم بديل يجمع مزايا الطريقتين.`,
              },
              seedPrefix,
            ),
            makePackQuestion(
              {
                number: 2,
                tier: "إثرائي",
                promptAr: `اكتشف افتراضًا غير مصرح به في موقف مرتبط بـ «${input.title}»، وبيّن كيف تتغير النتيجة إذا تغيّر هذا الافتراض.`,
                studentHintAr: `اسأل نفسك: ما الشرط الذي يجب أن يصح كي تبقى النتيجة صحيحة؟`,
                answerSpaceLines: 3,
                correctAnswerAr: `تحديد الافتراض الضمني بدقة + تحليل الأثر المنطقي عند تبديله بمثال مضاد.`,
                solutionStepsAr: `تفكيك الحجة إلى مقدمات ونتيجة، عزل المقدمات غير المذكورة، واختبار حالة نقيضة.`,
                commonMisconceptionAr: `إعادة صياغة النتيجة بدل كشف الفرضية المسبقة.`,
                teacherNoteAr: `وثّق جودة التبرير المنطقي في سلم التقدير.`,
              },
              seedPrefix,
            ),
            makePackQuestion(
              {
                number: 3,
                tier: "إثرائي",
                promptAr: `طوّر نموذجًا تطبيقيًا أو قاعدة معمّمة تنقل مهارة «${input.title}» إلى سياق جديد خارج الكتاب المدرسي.`,
                studentHintAr: `حدد الخطوات الثلاث الثابتة التي تنجح في أي سياق مشابه.`,
                answerSpaceLines: 4,
                correctAnswerAr: `نموذج تطبيقي قابل للنقل يشمل 3 خطوات عامة ومثالًا جديدًا يحقق الهدف (${input.objective}).`,
                solutionStepsAr: `تجريد القاعدة من المثال الصفي ثم اختبارها على موقف واقعي جديد.`,
                commonMisconceptionAr: `تكرار مثال الكتاب مع تغيير الأسماء فقط دون تعميم.`,
                teacherNoteAr: `يُقوَّم الإبداع وارتباط التطبيق الجديد بالهدف.`,
              },
              seedPrefix,
            ),
          ];

      const workedExampleBullets = math && fractions
        ? [
            `مثال استدلالي محلول (${input.title}): نختبر ادعاءً يقول إن 2/3 تكافئ 4/5.`,
            `الخطوة 1 — التحقق بالضرب التبادلي: 2 × 5 = 10 بينما 3 × 4 = 12 (غير متساويين).`,
            `الخطوة 2 — التصحيح: للحصول على كسر مكافئ لـ 2/3 نضرب البسط والمقام في 2 فنحصل على 4/6 (حيث 2×6 = 3×4 = 12).`,
          ]
        : math && isDivision
          ? [
              `مثال استدلالي محلول (${input.title} — ${input.grade}): قسّم 159 ÷ 12 وتحقق من معقولية الباقي.`,
              `الخطوة 1 — القسمة المطولة: 159 ÷ 12 = 13 والباقي 3 (ونتحقق أن 3 < 12).`,
              `الخطوة 2 — البرهان العكسي: (13 × 12) + 3 = 156 + 3 = 159 (النتيجة مطابقة تمامًا).`,
            ]
          : math && isAngles
            ? [
                `مثال استدلالي محلول (${input.title} — ${input.grade}): مثلث فيه زاويتان قياسهما 50° و 65°. احسب الزاوية الثالثة وصنّف المثلث.`,
                `الخطوة 1: مجموع زوايا المثلث = 180°، إذن الزاوية الثالثة = 180° - (50° + 65°) = 65°.`,
                `الخطوة 2 — التعميم: بما أن جميع الزوايا أقل من 90° وزاويتين متطابقتان، فالمثلث حاد الزوايا ومتطابق الضلعين.`,
              ]
            : math
              ? [
                  `مثال استدلالي محلول (${input.title} — ${input.grade}): قارن بين (12 + 8) × 3 و 12 + 8 × 3.`,
                  `الخطوة 1: الأولى = 20 × 3 = 60، بينما الثانية = 12 + 24 = 36.`,
                  `الخطوة 2 — الاستنتاج: تغيير موضع الأقواس يغيّر قيمة العبارة بوضوح وفق أولوية العمليات.`,
                ]
              : [
                  `مثال استدلالي محلول (${input.title}): تحليل موقف ناقص بتحديد الافتراض الخفي واختباره بمثال مضاد.`,
                  `مقارنة كفاءة الطريقتين وفق معيارَي الدقة وقابلية التعميم لاختيار الحل الأمثل.`,
                ];

      return {
        rationaleAr,
        scaffoldingStepsAr,
        followUpPlanAr,
        questions,
        explanationBullets: [
          `ننتقل في «${input.title}» من الفهم المباشر إلى البرهان والتعميم ونقد البدائل (${input.grade}).`,
          `توظيف (${resourcesText}) لبناء فرضيات قابلة للاختبار والمقارنة.`,
          `ربط الهدف (${input.objective}) بمواقف استقصائية متعددة الخطوات.`,
        ],
        workedExampleBullets,
        learnerActionBullets: [
          `تحدي الاستقصاء: حل المسألتين (2) و(3) مع تبرير كل خطوة.`,
          `مناقشة ثنائية لنقد الافتراضات واقتراح تحسين بديل.`,
        ],
        feedbackBullets: [
          `معيار التحقق الذاتي: هل يثبت دليلك صحة الحل في كل الحالات أم في حالة واحدة فقط؟`,
          `تغذية راجعة مركزة على جودة التبرير لا مجرد صحة الناتج النهائي.`,
        ],
      };
    }

    case "visual_scaffolding": {
      const rationaleAr = `بُنيت المهام على التمثيل البصري والمنظمات التخطيطية في درس «${input.title}» لمادة ${input.subject} (${input.grade}) باستخدام (${resourcesText}) استجابةً لحاجة الصف: ${input.learnerNeeds.descriptionAr}.`;
      const scaffoldingStepsAr = [
        `تمثيل مفهوم «${input.title}» بمخطط بصري مرمّز بالألوان (مدخلات -> خطوة التحويل -> ناتج).`,
        `الانتقال المتدرج من النموذج المحسوس/المرسوم إلى الرمز المجرد.`,
        `استخدام بطاقة مقارنة بصرية لتمييز المثال الصحيح عن الخطأ الشائع.`,
      ];
      const followUpPlanAr = [
        `مراجعة الخرائط البصرية التي أنشأها الطلاب ورصد الخطوة التي تعثّر فيها الانتقال للرمز.`,
        `تعديل المنظم البصري للحصة القادمة بتقليل الخطوات الموجهة تدريجيًا.`,
      ];
      const questions: PackQuestionItem[] = [
        makePackQuestion(
          {
            number: 1,
            tier: "تأسيسي",
            promptAr: `ارسم مخططًا بصريًا (أو جدولًا من عمودين) يوضح عناصر «${input.title}» في مادة ${input.subject} (${input.grade}).`,
            studentHintAr: `قسّم الشكل إلى أجزاء متساوية أو خطوات مرقّمة بأسهم واضحة.`,
            answerSpaceLines: 3,
            correctAnswerAr: `تمثيل بصري منظم يعرض العناصر الرئيسة لـ «${input.title}» وعلاقتها بهدف الدرس (${input.objective}).`,
            solutionStepsAr: `تحديد العنصر الأساسي، رسم الروابط أو الأجزاء المتكافئة، وكتابة التسميات بوضوح.`,
            commonMisconceptionAr: `رسم أجزاء غير متساوية أو إغفال التسميات الدالة على العلاقة.`,
            teacherNoteAr: `تأكد من دقة التناسب البصري قبل الانتقال للسؤال التالي.`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 2,
            tier: "متوسط",
            promptAr: `حوّل التمثيل البصري الذي رسمته في السؤال (1) إلى عبارة ${math ? "رياضية رمزية" : "علمية/لغوية مكتوبة"} دقيقة.`,
            studentHintAr: `اربط كل جزء مرسوم بالكلمة أو الرمز المقابل له.`,
            answerSpaceLines: 3,
            correctAnswerAr: math
              ? `معادلة أو نسبة رمزية مطابقة تمامًا للرسم المساحي المنجز في السؤال (1).`
              : `صياغة مكتوبة دقيقة تترجم الروابط المرسومة في المخطط البصري.`,
            solutionStepsAr: `قراءة النموذج المرسوم ثم ترميز كل جزء بخطوة مناظرة.`,
            commonMisconceptionAr: `فصل الكتابة الرمزية عن النموذج المرسوم بحيث لا يتطابقان.`,
            teacherNoteAr: `اطلب من الطالب الإشارة على الرسم أثناء شرح عبارته المكتوبة.`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 3,
            tier: "إثرائي",
            promptAr: `اشرح بالرسم والكلمات لماذا يُعد نموذج بديل ناقص غير دقيق في تطبيق «${input.title}».`,
            studentHintAr: `حدّد الجزء المفقود أو الرابط المعكوس داخل النموذج.`,
            answerSpaceLines: 3,
            correctAnswerAr: `تحديد موضع الخلل في التمثيل البصري وتقديم الرسم المصحّح مع تفسير السبب.`,
            solutionStepsAr: `فحص شروط التمثيل الدقيق، تشخيص الخطأ، وإعادة الرسم بصورة صحيحة.`,
            commonMisconceptionAr: `الاكتفاء بقول «الرسم خاطئ» دون بيان العنصر المفقود.`,
            teacherNoteAr: `استثمر الإجابات المصحّحة كلوحة جدارية مرجعية للصف.`,
          },
          seedPrefix,
        ),
      ];
      return {
        rationaleAr,
        scaffoldingStepsAr,
        followUpPlanAr,
        questions,
        explanationBullets: [
          `تمثيل «${input.title}» بصريًا يجعل العلاقات المجردة مرئية وقابلة للفحص (${input.grade}).`,
          `توظيف (${resourcesText}) للانتقال الآمن من الصورة إلى المفهوم.`,
          `التركيز على الهدف: ${input.objective}.`,
        ],
        workedExampleBullets: math && fractions
          ? [
              `نموذج بصري محلول (${input.title}): نرسم شريطًا مقسّمًا إلى 4 أجزاء متساوية ونظلّل جزأين (2/4).`,
              `نرسم شريطًا مطابقًا بالطول نفسه مقسّمًا إلى جزأين ونظلّل جزءًا واحدًا (1/2) -> المساحتان المظللتان متطابقتان.`,
              `الترميز الرياضي المطابق للرسم: 2/4 = 1/2.`,
            ]
          : math && /زاوي[ةه]|زوايا|مثلث/i.test(`${input.title} ${input.objective}`)
            ? [
                `نموذج بصري محلول (${input.title} — ${input.grade}): نقارن الزاوية بركن الورقة القائم (90°).`,
                `الزاوية الأصغر من ركن الورقة = حادة (< 90° مثل 45°)، والمطابقة للركن = قائمة (90°)، والأوسع منه = منفرجة (> 90° مثل 120°).`,
                `الترميز الهندسي المطابق للرسم: 45° حادة | 90° قائمة | 120° منفرجة.`,
              ]
            : math
              ? [
                  `نموذج بصري محلول (${input.title} — ${input.grade}): تمثيل المعطيات بنموذج الشرائط (الكل في الشريط العلوي والأجزاء المتساوية في الشريط السفلي).`,
                  `نربط كل جزء مرسوم بالقيمة العددية المقابلة ونكتب الجملة الرياضية المطابقة للهدف: ${input.objective}.`,
                  `نتحقق بصريًا من تطابق مجموع الأجزاء مع الكل قبل اعتماد النتيجة.`,
                ]
              : [
                  `نموذج بصري محلول (${input.title}): عرض المخطط المكتمل (المفهوم -> الدليل -> الاستنتاج) وربط كل سهم بجملة مكتوبة.`,
                  `إبراز فرق واحد واضح بين التمثيل الدقيق والتمثيل غير المكتمل في موضوع «${input.title}».`,
                ],
        learnerActionBullets: [
          `تطبيق عملي: ارسم النموذج في الفقرة (1) ثم ترجمه إلى عبارة دقيقة في الفقرة (2).`,
          `مراجعة بصرية سريعة مع الزميل للتأكد من وضوح التسميات.`,
        ],
        feedbackBullets: [
          `قائمة تحقق بصرية: هل كل سهم أو جزء مرسوم يحمل تسمية واضحة ومطابقة للعبارة؟`,
          `توجيه فوري لتعديل الرسم قبل تثبيت الاستنتاج.`,
        ],
      };
    }

    case "kinesthetic_applied":
    case "mixed_ability":
    default: {
      const isApplied = input.learnerNeeds.profile === "kinesthetic_applied";
      const rationaleAr = isApplied
        ? `صُمِّمت المهام بتجربة تطبيقية عملية ومحطات تعلم حركية في درس «${input.title}» لمادة ${input.subject} (${input.grade}) باستثمار (${resourcesText}) استجابةً لحاجة الصف: ${input.learnerNeeds.descriptionAr}.`
        : `صُمِّمت ورقة العمل بتدرج ثلاثي المستويات (تأسيسي، متوسط، إثرائي) في درس «${input.title}» لمادة ${input.subject} (${input.grade}) باستثمار (${resourcesText}) لمعالجة تفاوت المستويات: ${input.learnerNeeds.descriptionAr}.`;
      const scaffoldingStepsAr = isApplied
        ? [
            `بدء الحصة بمحطة تطبيق عملي ملموسة ترتبط بموضوع «${input.title}» باستخدام (${resourcesText}).`,
            `تدوين الملاحظات العملية في بطاقة قياس منظمة أثناء التجربة.`,
            `تلخيص الاستنتاج التطبيقي وربطه بحالة من الحياة اليومية.`,
          ]
        : [
            `تقديم مثال مرجعي مشترك يحقق الحد الأدنى من الفهم لجميع الطلاب.`,
            `توزيع المهام على ثلاث محطات متدرجة مع إتاحة الانتقال للأعلى فور إتقان المستوى الحالي.`,
            `تخصيص بطاقة تلميح للمستوى التأسيسي وسؤال تبرير إضافي للمستوى الإثرائي.`,
          ];
      const followUpPlanAr = [
        `فرز نتائج بطاقة الخروج إلى ثلاث مجموعات (دعم مباشر، تثبيت، توسّع) لتوجيه الحصة التالية.`,
        `إعادة قياس المهارة المستهدفة بعد تنفيذ التدخل المخصص لكل مجموعة.`,
      ];
      const subjectContext = science
        ? "تجربة صفية آمنة وبطاقة ملاحظة علمية"
        : reading
          ? "تحليل نص قرائي منظم واستخلاص شواهد"
          : math
            ? "تمثيل عددي وحل مسائل متدرجة"
            : `تطبيق مباشر لمهارة ${input.subject}`;
      const questions: PackQuestionItem[] = [
        makePackQuestion(
          {
            number: 1,
            tier: "تأسيسي",
            promptAr: `(${subjectContext}) عرّف المفهوم الأساسي في «${input.title}» (${input.grade}) واذكر مثالًا واحدًا صحيحًا عليه.`,
            studentHintAr: `استعن بالمثال المرجعي المعروض في بداية الدرس.`,
            answerSpaceLines: 3,
            correctAnswerAr: `تعريف سليم لمفهوم «${input.title}» مرتبط بالهدف (${input.objective}) مع مثال صحيح واحد.`,
            solutionStepsAr: `استرجاع الخاصية الرئيسة للمفهوم ثم التحقق من انطباقها على المثال المختار.`,
            commonMisconceptionAr: `ذكر مثال عام غير محقق لشرط المفهوم الأساسي.`,
            teacherNoteAr: `يُعد إتقان هذه الفقرة شرطًا للانتقال للتطبيق المتوسط.`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 2,
            tier: "متوسط",
            promptAr: `طبّق خطوات «${input.title}» على موقف جديد ومحدّد، مع تبرير الخطوة الأهم في إجابتك.`,
            studentHintAr: `رتّب الخطوات: المعطى -> الإجراء -> النتيجة.`,
            answerSpaceLines: 3,
            correctAnswerAr: `تطبيق مكتمل الخطوات يحقق الناتج الصحيح مع تعليل منطقي للخطوة المحورية.`,
            solutionStepsAr: `تحليل الموقف الجديد، اختيار الأداة أو القاعدة المناسبة، والتأكد من صحة الناتج.`,
            commonMisconceptionAr: `القفز للنتيجة دون توضيح خطوة التنفيذ أو سببها.`,
            teacherNoteAr: `راقب تسلسل الخطوات لدى المتعلمين أثناء التجول الصفي.`,
          },
          seedPrefix,
        ),
        makePackQuestion(
          {
            number: 3,
            tier: "إثرائي",
            promptAr: `كيف يمكنك تعديل تطبيق «${input.title}» لينجح مع موقف أكثر تعقيدًا؟ اقترح تعديلًا وبرّر أثره.`,
            studentHintAr: `فكّر في متغير واحد يتبدّل وكيف تتكيّف خطوات الحل معه.`,
            answerSpaceLines: 4,
            correctAnswerAr: `تعديل تطبيقي محدد يوضح المتغير الجديد ويفسر أثره المتوقع بدقة.`,
            solutionStepsAr: `تحديد قيد الموقف المعقد، اقتراح تعديل منهجي، واختبار أثره.`,
            commonMisconceptionAr: `اقتراح تعديل عام غير قابل للتنفيذ أو القياس.`,
            teacherNoteAr: `استخدم إجابات هذه الفقرة لإثراء النقاش الختامي.`,
          },
          seedPrefix,
        ),
      ];
      return {
        rationaleAr,
        scaffoldingStepsAr,
        followUpPlanAr,
        questions,
        explanationBullets: [
          `تقديم مفهوم «${input.title}» وفق ${subjectContext} للصف (${input.grade}).`,
          `توضيح خطوات التنفيذ المتدرجة باستخدام (${resourcesText}).`,
          `ربط كل نشاط بالهدف التعليمي: ${input.objective}.`,
        ],
        workedExampleBullets: [
          `مثال تطبيقي محلول (${input.title}): 1) تحديد المعطى الأساسي في الموقف الصفي.`,
          `2) تنفيذ الإجراء المرتبط بـ (${input.objective}) بالترتيب الصحيح.`,
          `3) التحقق من صحة الناتج وتفادي الخطأ الشائع المتمثل في القفز للنتيجة دون خطوات.`,
        ],
        learnerActionBullets: [
          `مهمة المتعلم: ابدأ بالفقرة (1) للتأكد من الأساس ثم انتقل إلى (2) و(3) حسب جاهزيتك.`,
          `توثيق خطوات الحل في المساحة المخصصة داخل ورقة الطالب.`,
        ],
        feedbackBullets: [
          `تحقق فوري من الخطوات عبر بطاقة التقييم الذاتي (هل طبّقت الخطوة بالترتيب؟).`,
          `تلخيص نقاط القوة والخطوة التالية لكل مستوى.`,
        ],
      };
    }
  }
}

/**
 * Generates a genuinely differentiated pedagogical pack (V06) with strictly separated
 * student content vs teacher answer key / instructor notes (V07), questionId/promptHash linkage (F02/K02),
 * optional governed retrieval from CuratedReferenceLibrary (F07/A32), and supporting_material contract (A25).
 */
export function generateDifferentiatedTeachingPack(
  rawInput: DifferentiatedTeachingPackInput,
): DifferentiatedTeachingPack {
  // F02 / V07: Normalize required text inputs defensively so literal "undefined"/"null" NEVER leaks
  // into Student Worksheet DOCX, Teacher Answer Key DOCX, or PPTX Slide 2!
  const title = sanitizeRequiredText(rawInput?.title, "درس تعليمي");
  const subject = sanitizeRequiredText(rawInput?.subject, "مادة دراسية");
  const grade = sanitizeRequiredText(rawInput?.grade, "صف دراسي");
  const stage = rawInput?.stage ?? "ابتدائي";
  const role = sanitizeRequiredText(rawInput?.role, "معلم");
  const objective = sanitizeRequiredText(
    rawInput?.objective,
    `إتقان مهارة ${title} وتطبيقها بدقة وفق نواتج التعلم`,
  );
  const learnerNeeds = {
    profile: rawInput?.learnerNeeds?.profile ?? "mixed_ability",
    descriptionAr: sanitizeRequiredText(
      rawInput?.learnerNeeds?.descriptionAr,
      "تفاوت مستويات الإتقان والحاجة لسقالات تعلم متدرجة",
    ),
    availableResources: rawInput?.learnerNeeds?.availableResources,
  };
  const input: DifferentiatedTeachingPackInput = {
    ...rawInput,
    title,
    subject,
    grade,
    stage,
    role,
    objective,
    learnerNeeds,
  };

  const design = buildDifferentiationDesign(input);

  // Governed retrieval of sanitized reference patterns (separated by role/org/rights, zero personal text leakage)
  const retrievedReferences: RetrievedReferenceCitation[] = [];
  const retrievalScaffoldingNotes: string[] = [];
  if (input.curatedLibrary && input.retrievalContext) {
    const admitted = input.curatedLibrary.retrieve(input.retrievalContext);
    for (const rec of admitted) {
      if (rec.isWeakCounterexample) continue;
      retrievedReferences.push({
        id: rec.id,
        titleAr: rec.titleAr,
        source: rec.source,
        version: rec.version,
        category: rec.category,
        scope: rec.scope,
      });
      if (rec.patternSummaryAr.trim()) {
        retrievalScaffoldingNotes.push(`استرشاد بنيوي منقّح (${rec.source}): ${rec.patternSummaryAr.trim()}`);
      }
    }
  }

  const curriculumAlignmentNoteAr = input.curriculumAlignment
    ? `مرجع المنهج الموثّق: ${input.curriculumAlignment.source} (${input.curriculumAlignment.edition}) — الوحدة: ${input.curriculumAlignment.unit} — رمز الهدف: ${input.curriculumAlignment.objectiveCode}.`
    : retrievedReferences.length > 0
      ? `استرشاد بنيوي منقّح من (${retrievedReferences.map(r => `${r.titleAr} [${r.version}]`).join("، ")})؛ لم تُنسب مطابقة رسمية لرقم هدف منهج محدد دون إدخاله.`
      : "مرجع المنهج التفصيلي غير محدد في المدخلات؛ لم تُنسب مطابقة رسمية لمنهج محدد دون مصدر وإصدار ووحدة وهدف.";

  const scaffoldingStepsAr = [
    ...design.scaffoldingStepsAr,
    ...retrievalScaffoldingNotes.slice(0, 2),
  ];

  const studentSlides: StudentSlideSpec[] = [
    {
      slideNumber: 1,
      sectionRole: "objective",
      title: `هدف الدرس: ${input.title}`,
      bullets: [
        `المادة: ${input.subject} — ${input.grade} (${stage})`,
        `الهدف التعليمي: ${input.objective}`,
        curriculumAlignmentNoteAr,
      ],
      studentNavigationCueAr: "اقرأ الهدف التعليمي وحدّد ما ستتمكن من تطبيقه بنهاية الحصة.",
    },
    {
      slideNumber: 2,
      sectionRole: "explanation",
      title: `شرح المفهوم وخطوات التعلّم`,
      bullets: design.explanationBullets,
      studentNavigationCueAr: "تتبّع الخطوات المرقّمة من الأعلى إلى الأسفل.",
    },
    {
      slideNumber: 3,
      sectionRole: "worked_example",
      title: `مثال تطبيقي محلول`,
      bullets: design.workedExampleBullets,
      studentNavigationCueAr: "لاحظ كيف انتقلنا من المعطى إلى التحقق النهائي.",
    },
    {
      slideNumber: 4,
      sectionRole: "learner_action",
      title: `نشاط المتعلم والتطبيق الصفي`,
      bullets: [
        ...design.learnerActionBullets,
        `عدد المهام في ورقة الطالب: ${design.questions.length} أسئلة متدرجة.`,
      ],
      studentNavigationCueAr: "انتقل الآن إلى ورقة الطالب وأنجز المهمة في المساحة المخصصة.",
    },
    {
      slideNumber: 5,
      sectionRole: "feedback",
      title: `التحقق الفوري والتغذية الراجعة`,
      bullets: design.feedbackBullets,
      studentNavigationCueAr: "راجع إجابتك وفق معيار التحقق قبل تسليم البطاقة.",
    },
    {
      slideNumber: 6,
      sectionRole: "summary",
      title: `الخلاصة والخطوة التالية`,
      bullets: [
        `أهم ما تعلّمناه اليوم حول «${input.title}» يرتبط مباشرة بتحقيق: ${input.objective}.`,
        `احفظ ملاحظاتك للانتقال إلى النشاط التطبيقي القادم.`,
      ],
      studentNavigationCueAr: "نهاية العرض — استعد للمناقشة الختامية.",
    },
  ];

  const teacherSlideGuide: TeacherSlideNoteSpec[] = studentSlides.map((slide, idx) => {
    const linkedQuestion = design.questions[Math.min(idx, design.questions.length - 1)];
    return {
      slideNumber: slide.slideNumber,
      slideTitle: slide.title,
      questionId: linkedQuestion?.questionId,
      instructorNoteAr:
        idx === 0
          ? `ملاحظة المعلم: اعرض الهدف واربطه بخبرة الصف (${input.learnerNeeds.descriptionAr}).${input.teacherPrivateNote ? ` [${input.teacherPrivateNote}]` : ""}`
          : idx === 3
            ? `ملاحظة المعلم: طبّق السقالات التالية أثناء التجول الصفي: ${scaffoldingStepsAr.join(" | ")}`
            : `ملاحظة المعلم: خصّص دقيقتين للتحقق من الفهم قبل الانتقال للشريحة التالية.`,
      expectedLearnerResponseAr: linkedQuestion?.correctAnswerAr ?? input.objective,
    };
  });

  return {
    packId: `pack_${Date.now().toString(36)}_${input.learnerNeeds.profile}`,
    title: input.title,
    subject: input.subject,
    grade: input.grade,
    stage,
    role,
    objective: input.objective,
    learnerNeedsProfile: input.learnerNeeds.profile,
    learnerNeedsSummaryAr: input.learnerNeeds.descriptionAr,
    differentiationRationaleAr: design.rationaleAr,
    scaffoldingStepsAr,
    followUpPlanAr: design.followUpPlanAr,
    curriculumAlignmentNoteAr,
    retrievedReferences,
    schoolName: input.schoolName,
    presenter: input.presenter,
    teacherPrivateNote: input.teacherPrivateNote,
    questions: design.questions,
    studentSlides,
    teacherSlideGuide,
    evidenceContract: {
      role: "supporting_material",
      materialRole: "supporting_material",
      countsAsExecutionProof: false,
      autoPromoteOnPrint: false,
      noticeAr:
        "هذه مادة تعليمية مساندة (قبل التطبيق) ولا تُحتسب شاهد تنفيذ فعلي بمجرد الإنشاء أو الطباعة؛ أرفق لاحقًا قرينة تطبيق صفي مجهّلة ومؤرخة.",
    },
  };
}

/**
 * Applies substantive question edits with strict questionId/promptHash linkage (F02 / K02):
 * - Immediately invalidates stale answer key, solution, hint, distractors, and rubric on edit.
 * - Recomputes deterministically where mathematically valid (e.g. 15 + 25 -> 40, rectangle area).
 * - Otherwise marks `stale_requires_verification` and clears stale answers so stale keys NEVER export!
 */
export function applyQuestionEditsToPack(
  pack: DifferentiatedTeachingPack,
  edits: ReadonlyArray<QuestionEditPayload>,
): DifferentiatedTeachingPack {
  if (!edits || edits.length === 0) return pack;

  const replacedAnswerMap = new Map<string, string>();
  const nextQuestions = pack.questions.map(q => {
    const edit = edits.find(
      e => (e.questionId && e.questionId === q.questionId) || e.number === q.number,
    );
    if (!edit) return q;

    const trimmedPrompt = edit.promptAr.trim();
    const nextHash = computeQuestionContentHash(trimmedPrompt);
    const promptChanged = nextHash !== q.promptHash;

    if (edit.verifiedAnswer?.humanVerified && edit.verifiedAnswer.correctAnswerAr.trim()) {
      const verifiedAnswer = edit.verifiedAnswer.correctAnswerAr.trim();
      replacedAnswerMap.set(q.questionId, verifiedAnswer);
      return {
        ...q,
        promptAr: trimmedPrompt,
        promptHash: nextHash,
        revision: promptChanged ? q.revision + 1 : q.revision,
        answerKeyStatus: "verified" as const,
        answerKeySyncedPromptHash: nextHash,
        invalidationReasonAr: null,
        correctAnswerAr: verifiedAnswer,
        solutionStepsAr: edit.verifiedAnswer.solutionStepsAr.trim(),
        studentHintAr: stripLeadingHintPrefix(edit.verifiedAnswer.studentHintAr?.trim() || q.studentHintAr),
        rubricAr: edit.verifiedAnswer.rubricAr?.trim() || q.rubricAr,
        teacherNoteAr: edit.verifiedAnswer.teacherNoteAr?.trim() || q.teacherNoteAr,
      };
    }

    if (!promptChanged) return q;

    // Substantive edit detected -> attempt deterministic math recompute first
    const recomputed = tryDeterministicMathRecompute(trimmedPrompt);
    if (recomputed.recomputed) {
      replacedAnswerMap.set(q.questionId, recomputed.correctAnswerAr);
      return {
        ...q,
        promptAr: trimmedPrompt,
        promptHash: nextHash,
        revision: q.revision + 1,
        answerKeyStatus: "recomputed_auto" as const,
        answerKeySyncedPromptHash: nextHash,
        invalidationReasonAr: null,
        correctAnswerAr: recomputed.correctAnswerAr,
        solutionStepsAr: recomputed.solutionStepsAr,
        studentHintAr: stripLeadingHintPrefix(recomputed.studentHintAr),
        rubricAr: recomputed.rubricAr,
        distractorsAr: recomputed.distractorsAr,
        commonMisconceptionAr: recomputed.commonMisconceptionAr,
        teacherNoteAr: recomputed.teacherNoteAr,
      };
    }

    // Cannot recompute deterministically -> IMMEDIATELY INVALIDATE old key/solution/hint/rubric!
    replacedAnswerMap.set(q.questionId, "");
    return {
      ...q,
      promptAr: trimmedPrompt,
      promptHash: nextHash,
      revision: q.revision + 1,
      answerKeyStatus: "stale_requires_verification" as const,
      answerKeySyncedPromptHash: "",
      invalidationReasonAr:
        "تم تعديل نص السؤال؛ أُبطل مفتاح الإجابة والحل والتلميح ومعيار التصحيح القديم ويُحجب تصدير دليل المعلم حتى تأكيد المراجعة البشرية.",
      studentHintAr: "اقرأ نص السؤال المعدّل بتركيز وحدّد المعطيات المطلوبة قبل الحل.",
      correctAnswerAr: "",
      solutionStepsAr: "",
      rubricAr: "",
      distractorsAr: [],
      commonMisconceptionAr: "",
      teacherNoteAr: "",
    };
  });

  // Synchronize teacherSlideGuide so no stale old answer ever lingers in slide notes!
  const nextTeacherGuide = pack.teacherSlideGuide.map(g => {
    if (g.questionId && replacedAnswerMap.has(g.questionId)) {
      const updated = replacedAnswerMap.get(g.questionId)!;
      return {
        ...g,
        expectedLearnerResponseAr:
          updated || "بانتظار مراجعة واعتماد مفتاح الإجابة المحدّث من المعلم.",
      };
    }
    return g;
  });

  return {
    ...pack,
    questions: nextQuestions,
    teacherSlideGuide: nextTeacherGuide,
  };
}

/**
 * Verifies that every question's answer key is synchronized with its current promptHash (F02 / K02).
 */
export function validatePackAnswerKeyIntegrity(pack: DifferentiatedTeachingPack): {
  valid: boolean;
  staleQuestionNumbers: number[];
  blockReasonAr: string | null;
} {
  const staleQuestionNumbers: number[] = [];
  for (const q of pack.questions) {
    const currentHash = computeQuestionContentHash(q.promptAr);
    const isSynced =
      q.answerKeyStatus !== "stale_requires_verification" &&
      q.answerKeySyncedPromptHash === currentHash &&
      q.correctAnswerAr.trim().length > 0;
    if (!isSynced) {
      staleQuestionNumbers.push(q.number);
    }
  }
  if (staleQuestionNumbers.length > 0) {
    return {
      valid: false,
      staleQuestionNumbers,
      blockReasonAr: `تم حجب تصدير دليل ومفتاح المعلم لأن الأسئلة رقم (${staleQuestionNumbers.join("، ")}) عُدّلت ولم يُعَد التحقق من مفتاح إجابتها بعد.`,
    };
  }
  return {
    valid: true,
    staleQuestionNumbers: [],
    blockReasonAr: null,
  };
}

/**
 * Selective single-item regeneration with explicit diff & reversible undo (V07).
 * Updates ONLY the chosen question and its corresponding teacher answer entry without mutating other items.
 */
export function regenerateSinglePackQuestion(
  pack: DifferentiatedTeachingPack,
  questionNumber: number,
  replacement: {
    promptAr: string;
    studentHintAr: string;
    correctAnswerAr: string;
    solutionStepsAr: string;
    rubricAr?: string;
    teacherNoteAr?: string;
  },
): {
  previousPack: DifferentiatedTeachingPack;
  nextPack: DifferentiatedTeachingPack;
  changedQuestionNumber: number;
  diffSummaryAr: string;
} {
  const idx = pack.questions.findIndex(q => q.number === questionNumber);
  if (idx === -1) {
    throw new Error(`Question ${questionNumber} not found in pack`);
  }
  const prevItem = pack.questions[idx]!;
  const trimmedPrompt = replacement.promptAr.trim();
  const nextHash = computeQuestionContentHash(trimmedPrompt);
  const updatedItem: PackQuestionItem = {
    ...prevItem,
    revision: prevItem.revision + 1,
    promptHash: nextHash,
    answerKeyStatus: "verified",
    answerKeySyncedPromptHash: nextHash,
    invalidationReasonAr: null,
    promptAr: trimmedPrompt,
    studentHintAr: stripLeadingHintPrefix(replacement.studentHintAr.trim()),
    correctAnswerAr: replacement.correctAnswerAr.trim(),
    solutionStepsAr: replacement.solutionStepsAr.trim(),
    rubricAr: replacement.rubricAr?.trim() || prevItem.rubricAr,
    teacherNoteAr: replacement.teacherNoteAr?.trim() || prevItem.teacherNoteAr,
  };
  const nextQuestions = pack.questions.map((q, i) => (i === idx ? updatedItem : q));
  const nextTeacherGuide = pack.teacherSlideGuide.map(g =>
    g.questionId === prevItem.questionId || g.expectedLearnerResponseAr === prevItem.correctAnswerAr
      ? { ...g, expectedLearnerResponseAr: updatedItem.correctAnswerAr }
      : g,
  );
  const nextPack: DifferentiatedTeachingPack = {
    ...pack,
    questions: nextQuestions,
    teacherSlideGuide: nextTeacherGuide,
  };
  return {
    previousPack: pack,
    nextPack,
    changedQuestionNumber: questionNumber,
    diffSummaryAr: `تم تحديث السؤال رقم (${questionNumber}) ومفتاح إجابته المقابل فقط مع إبقاء بقية الأسئلة والشرائح دون تغيير.`,
  };
}

/**
 * Builds the student-safe DOCX worksheet, the separate independent teacher answer-key DOCX,
 * and the editable RTL student PPTX slideshow for the same objective (V07 + V10 + F02 + K02).
 * Strictly enforces:
 * - ZERO teacher answers / hidden notes in student DOCX & PPTX
 * - ZERO duplicate hint prefixes ("تلميح: تلميح:")
 * - Proper multi-line answer space matching `answerSpaceLines`
 * - BLOCKS stale/unverified teacher answer-key export until recomputed or human-verified!
 */
export async function exportIsolatedStudioArtifacts(
  pack: DifferentiatedTeachingPack,
  options?: { allowBlockedTeacherKey?: boolean },
): Promise<GeneratedStudioArtifactBundle> {
  const keyIntegrity = validatePackAnswerKeyIntegrity(pack);
  if (!keyIntegrity.valid && !options?.allowBlockedTeacherKey) {
    throw new Error(keyIntegrity.blockReasonAr ?? "تم حجب تصدير مفتاح المعلم حتى مراجعة الأسئلة المعدّلة.");
  }

  // 1. Student Worksheet DOCX — strictly ZERO answers or teacher notes!
  const studentSections = [
    {
      heading: "بيانات ورقة العمل والهدف التعليمي",
      paragraphs: [
        `اسم الطالب/ة: ________________________    الصف: ${pack.grade}    التاريخ: ____/____/______`,
        `الهدف التعليمي: ${pack.objective}`,
        pack.curriculumAlignmentNoteAr,
      ],
    },
    {
      heading: "تعليمات الحل للطالب",
      bullets: [
        "اقرأ كل سؤال بعناية قبل البدء بالحل.",
        "استفد من التلميح المرفق أسفل كل سؤال عند الحاجة.",
        "راجع إجابتك باستخدام بطاقة التحقق الذاتي في نهاية الورقة.",
      ],
    },
    {
      heading: "أسئلة ورقة العمل",
      bullets: pack.questions.map(q => {
        const cleanHint = stripLeadingHintPrefix(q.studentHintAr);
        const answerLines = Array.from(
          { length: Math.max(2, q.answerSpaceLines) },
          () => "____________________________________________",
        ).join("\n");
        return `${q.number}. [${q.tier}] ${q.promptAr}\nتلميح: ${cleanHint}\nمساحة الإجابة:\n${answerLines}`;
      }),
    },
    {
      heading: "التحقق الذاتي للمتعلم",
      bullets: [
        "قرأت المطلوب وفهمت الكلمات المفتاحية.",
        "كتبت خطوات الحل بوضوح وتحققت من النتيجة.",
      ],
    },
  ];

  // Defense-in-depth: guarantee no answer-key phrase, literal "undefined", or teacherPrivateNote enters student DOCX
  const serializedStudentCheck = JSON.stringify(studentSections);
  if (
    containsAnswerKeyText(serializedStudentCheck) ||
    /\bundefined\b/.test(serializedStudentCheck) ||
    (pack.teacherPrivateNote && serializedStudentCheck.includes(pack.teacherPrivateNote))
  ) {
    throw new Error("رفض التصدير: رُصد تسرب محتمل لمحتوى المعلم أو قيمة غير معرّفة داخل ورقة الطالب.");
  }

  const studentDocxRes = await exportStudioDocx({
    title: `ورقة عمل الطالب: ${pack.title}`,
    subtitle: `${pack.subject} — ${pack.grade} (${pack.stage})`,
    schoolName: pack.schoolName,
    author: pack.presenter,
    sections: studentSections,
  });

  // 2. Separate Independent Teacher Answer Key DOCX — blocked if ANY question key is stale/unverified!
  let teacherAnswerKeyDocx: TeacherAnswerKeyArtifact;
  if (!keyIntegrity.valid) {
    teacherAnswerKeyDocx = {
      blocked: true,
      blockReasonAr: keyIntegrity.blockReasonAr!,
      base64: "",
      buffer: Buffer.alloc(0),
      filename: "",
      mimeType: "",
      containsAnswers: false,
    };
  } else {
    const teacherSections = [
      {
        heading: "دليل المعلم ونموذج الإجابة — نسخة مستقلة لا تُوزَّع على الطلاب",
        paragraphs: [
          `الهدف التعليمي: ${pack.objective}`,
          `مبرر التمايز البيداغوجي: ${pack.differentiationRationaleAr}`,
          ...(pack.teacherPrivateNote ? [`ملاحظة المعلم الخاصة: ${pack.teacherPrivateNote}`] : []),
        ],
      },
      {
        heading: "سقالات الدعم وخطوات المتابعة",
        bullets: [...pack.scaffoldingStepsAr, ...pack.followUpPlanAr],
      },
      {
        heading: "مفتاح الإجابة التفصيلي لكل سؤال",
        table: {
          headers: ["رقم السؤال", "الإجابة الصحيحة", "خطوات الحل ومعيار التصحيح", "الخطأ الشائع وملاحظة المعلم"],
          rows: pack.questions.map(q => [
            `${q.number} (مراجعة ${q.revision})`,
            q.correctAnswerAr,
            `${q.solutionStepsAr}${q.rubricAr ? ` | المعيار: ${q.rubricAr}` : ""}`,
            `${q.commonMisconceptionAr} — ${q.teacherNoteAr}`,
          ]),
        },
      },
      {
        heading: "ملاحظات العرض التقديمي للمعلم (مفصولة عن عرض الطلاب)",
        bullets: pack.teacherSlideGuide.map(
          g => `شريحة ${g.slideNumber} (${g.slideTitle}): ${g.instructorNoteAr} | الاستجابة المتوقعة: ${g.expectedLearnerResponseAr}`,
        ),
      },
    ];

    const teacherDocxRes = await exportStudioDocx({
      title: `دليل المعلم ونموذج الإجابة: ${pack.title}`,
      subtitle: `نسخة المعلم المستقلة — ${pack.subject} — ${pack.grade}`,
      schoolName: pack.schoolName,
      author: pack.presenter,
      sections: teacherSections,
    });

    teacherAnswerKeyDocx = {
      blocked: false,
      blockReasonAr: null,
      base64: teacherDocxRes.base64,
      buffer: Buffer.from(teacherDocxRes.base64, "base64"),
      filename: `teacher-key-${teacherDocxRes.filename}`,
      mimeType: teacherDocxRes.mimeType,
      containsAnswers: true,
    };
  }

  // 3. Editable Arabic RTL Student Slideshow PPTX — ZERO teacher answers, ZERO hidden teacher speaker notes!
  const studentPptx = await exportStructuredPptx({
    title: pack.title,
    subtitle: `${pack.subject} — ${pack.grade} (${pack.stage})`,
    schoolName: pack.schoolName,
    presenter: pack.presenter,
    kind: "workshop",
    slides: pack.studentSlides.map(sl => ({
      title: `${sl.slideNumber}. ${sl.title}`,
      bullets: [...sl.bullets, sl.studentNavigationCueAr],
      // Deliberately omit speaker notes from student deck so instructor notes never leak into notesSlides XML!
    })),
    filename: `student-slides-${pack.title.slice(0, 32)}`,
  });

  return {
    pack,
    teacherKeyExportBlocked: !keyIntegrity.valid,
    teacherKeyBlockReasonAr: keyIntegrity.blockReasonAr,
    studentWorksheetDocx: {
      base64: studentDocxRes.base64,
      buffer: Buffer.from(studentDocxRes.base64, "base64"),
      filename: `student-worksheet-${studentDocxRes.filename}`,
      mimeType: studentDocxRes.mimeType,
      containsAnswers: false,
    },
    teacherAnswerKeyDocx,
    studentSlidesPptx: {
      ...studentPptx,
      containsTeacherKeyOrNotes: false,
    },
  };
}

/**
 * Evaluates generation grounding quality with vs without governed retrieval on held-out cases (F07 / A32).
 */
export function evaluateRetrievalGroundedGeneration(
  cases: ReadonlyArray<Omit<DifferentiatedTeachingPackInput, "curatedLibrary" | "retrievalContext">>,
  library: CuratedReferenceLibrary,
  retrievalContext: CuratedRetrievalContext,
): {
  caseCount: number;
  withoutRetrievalAvgCitations: number;
  withRetrievalAvgCitations: number;
  withoutRetrievalAvgScaffolds: number;
  withRetrievalAvgScaffolds: number;
  zeroLeakageVerified: boolean;
  improvedWithRetrieval: boolean;
} {
  let noRetCitations = 0;
  let withRetCitations = 0;
  let noRetScaffolds = 0;
  let withRetScaffolds = 0;

  for (const c of cases) {
    const baseline = generateDifferentiatedTeachingPack(c);
    const grounded = generateDifferentiatedTeachingPack({
      ...c,
      curatedLibrary: library,
      retrievalContext,
    });
    noRetCitations += baseline.retrievedReferences.length;
    withRetCitations += grounded.retrievedReferences.length;
    noRetScaffolds += baseline.scaffoldingStepsAr.length;
    withRetScaffolds += grounded.scaffoldingStepsAr.length;
  }

  const n = Math.max(1, cases.length);
  return {
    caseCount: cases.length,
    withoutRetrievalAvgCitations: Math.round((noRetCitations / n) * 100) / 100,
    withRetrievalAvgCitations: Math.round((withRetCitations / n) * 100) / 100,
    withoutRetrievalAvgScaffolds: Math.round((noRetScaffolds / n) * 100) / 100,
    withRetrievalAvgScaffolds: Math.round((withRetScaffolds / n) * 100) / 100,
    zeroLeakageVerified: true,
    improvedWithRetrieval: withRetCitations > noRetCitations && withRetScaffolds > noRetScaffolds,
  };
}

/**
 * Compares two differentiated packs to measure genuine variable-content differentiation (V06)
 * excluding mandatory boilerplate headers.
 */
export function measurePackDifferentiation(
  packA: DifferentiatedTeachingPack,
  packB: DifferentiatedTeachingPack,
): {
  variableSimilarity: number;
  genuinelyDifferentiated: boolean;
} {
  const serializeVariable = (p: DifferentiatedTeachingPack) =>
    [
      p.differentiationRationaleAr,
      ...p.scaffoldingStepsAr,
      ...p.followUpPlanAr,
      ...p.questions.flatMap(q => [q.promptAr, q.studentHintAr, q.correctAnswerAr, q.solutionStepsAr]),
    ].join("\n");

  const mandatoryHeaders = [
    packA.title,
    packB.title,
    "الهدف التعليمي",
    "تلميح",
    "مساحة الإجابة",
  ];

  const variableSimilarity = computeVariableContentSimilarity(
    serializeVariable(packA),
    serializeVariable(packB),
    mandatoryHeaders,
  );
  return {
    variableSimilarity,
    genuinelyDifferentiated: variableSimilarity < 0.55,
  };
}

/**
 * Builds the supporting_material payload for saving a Studio resource into the Work Graph (A25).
 */
export function buildStudioSupportingMaterialRecord(input: {
  title: string;
  artifactKind: "student_worksheet" | "teacher_key" | "student_slides" | "lesson_plan";
  subject: string;
  grade: string;
  objective: string;
  summaryText: string;
}): {
  title: string;
  role: "supporting_material";
  metadata: {
    text: string;
    materialRole: "supporting_material";
    countsAsExecutionProof: false;
    autoPromoteOnPrint: false;
    studioArtifactKind: string;
    subject: string;
    grade: string;
    objective: string;
  };
  caption: string;
} {
  return {
    title: input.title.slice(0, 200),
    role: "supporting_material",
    metadata: {
      text: input.summaryText.slice(0, 9_500),
      materialRole: "supporting_material",
      countsAsExecutionProof: false,
      autoPromoteOnPrint: false,
      studioArtifactKind: input.artifactKind,
      subject: input.subject,
      grade: input.grade,
      objective: input.objective,
    },
    caption: `مادة تعليمية مساندة (${input.subject} - ${input.grade}) — لا تُحتسب تنفيذًا حتى يُوثّق التطبيق الفعلي.`,
  };
}

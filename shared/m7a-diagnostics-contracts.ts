import { normalizeArabicNumerals, sanitizeSpreadsheetFormulaCell } from "./report-assistant";
import type { ModuleRecordFrozenSnapshot } from "./school-modules-contracts";

export const MAX_DIAG_ROWS = 5_000;

export const NAFS_MISSING_BASELINE_LABEL = "لم تتوفر بيانات" as const;

export const EXAM_GUIDE_2025_NOTICE =
  "وفق دليل الاختبارات 2025م، الفصل الثالث: هذا المسار أداة مساعدة لبناء جدول المواصفات والتحليل التكويني؛ يُحظر التصحيح الآلي الرسمي عبر الهاتف المحمول أو البرامج المتصلة بالإنترنت غير المعتمدة." as const;

export class DiagPayloadTooLargeError extends Error {
  readonly statusCode = 413 as const;
  constructor(message = `عدد الصفوف يتجاوز الحد الأقصى المسموح (${MAX_DIAG_ROWS})`) {
    super(message);
    this.name = "DiagPayloadTooLargeError";
  }
}

export class DiagValidationError extends Error {
  readonly code: string;
  constructor(message: string, code = "VALIDATION_ERROR") {
    super(message);
    this.name = "DiagValidationError";
    this.code = code;
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

const INVISIBLE_BOM_AND_BIDI_RE = /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

function stripInvisibleCharsNfkc(raw: string): string {
  return raw.replace(INVISIBLE_BOM_AND_BIDI_RE, "").normalize("NFKC");
}

export function normalizeArabicScoreText(raw: string): string {
  return normalizeArabicNumerals(
    stripInvisibleCharsNfkc(raw)
      .replace(/\u066B/g, ".")
      .replace(/\u066C/g, "")
      .trim(),
  );
}

/**
 * Dedicated multi-column CSV parser supporting UTF-8 BOM stripping, quoted cells,
 * Arabic-Indic digits, and strict row limits (do NOT reuse 2-column parseLocalGradeCsv).
 */
export function parseMultiColumnCsv(
  csvContent: string,
  options?: { maxRows?: number },
): string[][] {
  const maxRows = options?.maxRows ?? MAX_DIAG_ROWS;
  const cleaned = csvContent.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      currentRow.push(currentCell.trim());
      currentCell = "";
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentCell.trim());
      if (currentRow.some(cell => cell.length > 0)) {
        rows.push(currentRow);
        if (rows.length > maxRows + 1) {
          throw new DiagPayloadTooLargeError(
            `عدد الصفوف في الملف يتجاوز الحد الأقصى (${maxRows})`,
          );
        }
      }
      currentRow = [];
      currentCell = "";
      continue;
    }
    currentCell += ch;
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some(cell => cell.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

const ABSENT_TOKENS = new Set([
  "absent",
  "abs",
  "غائب",
  "غ",
  "منسحب",
  "غائب قبلي",
  "غائب بعدي",
  "absent_pre",
  "absent_post",
]);

const MISSING_TOKENS = new Set(["", "-", "—", "null", "undefined", "غير مرصود"]);

export type ScoreClassification =
  | { kind: "valid"; value: number }
  | { kind: "absent" }
  | { kind: "missing" }
  | { kind: "invalid"; reason: string };

export function classifyScoreToken(raw: unknown, scaleMax: number): ScoreClassification {
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) {
    throw new DiagValidationError("يجب أن تكون الدرجة العظمى أكبر من صفر");
  }
  if (raw === null || raw === undefined) {
    return { kind: "missing" };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0 || raw > scaleMax) {
      return {
        kind: "invalid",
        reason: `الدرجة (${raw}) خارج النطاق المسموح (0 إلى ${scaleMax})`,
      };
    }
    return { kind: "valid", value: Math.round(raw * 1000) / 1000 };
  }

  const normalized = normalizeArabicScoreText(String(raw));
  const lower = normalized.toLowerCase();

  if (MISSING_TOKENS.has(lower)) {
    return { kind: "missing" };
  }
  if (ABSENT_TOKENS.has(lower)) {
    return { kind: "absent" };
  }
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) {
    return { kind: "invalid", reason: `قيمة درجة غير صالحة: "${normalized}"` };
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > scaleMax) {
    return {
      kind: "invalid",
      reason: `الدرجة (${parsed}) خارج النطاق المسموح (0 إلى ${scaleMax})`,
    };
  }
  return { kind: "valid", value: Math.round(parsed * 1000) / 1000 };
}

export type DiagPairRowStatus =
  | "paired"
  | "excluded_absent_pre"
  | "excluded_absent_post"
  | "excluded_missing_pre"
  | "excluded_missing_post"
  | "excluded_late_entry"
  | "excluded_invalid";

export type DiagPairRawRow = {
  studentCode: string;
  preScore?: unknown;
  postScore?: unknown;
  pre?: unknown;
  post?: unknown;
  note?: string;
};

export type DiagPairAnalyzedRow = {
  studentCode: string;
  preRaw: string | null;
  postRaw: string | null;
  preScore: number | null;
  postScore: number | null;
  status: DiagPairRowStatus;
  exclusionReason: string | null;
  delta: number | null;
};

export type DiagPairAnalysisResult = {
  pairedCount: number;
  excludedCount: number;
  preMean: number;
  postMean: number;
  delta: number;
  excluded: Array<{ studentCode: string; reason: string; status: DiagPairRowStatus }>;
  rows: DiagPairAnalyzedRow[];
};

function looksLikeDiagHeaderRow(cells: string[]): boolean {
  const joined = cells.map(c => normalizeArabicScoreText(c).toLowerCase()).join("|");
  return (
    joined.includes("student") ||
    joined.includes("prescore") ||
    joined.includes("postscore") ||
    joined.includes("الطالب") ||
    joined.includes("القبلي") ||
    joined.includes("البعدي")
  );
}

export function analyzeDiagnosticPair(input: {
  scaleMax?: number;
  csvContent?: string;
  rows?: DiagPairRawRow[];
  rowCount?: number;
}): DiagPairAnalysisResult {
  const scaleMax = input.scaleMax ?? 20;
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) {
    throw new DiagValidationError("يجب أن تكون الدرجة العظمى أكبر من صفر");
  }
  if (input.rowCount !== undefined && input.rowCount > MAX_DIAG_ROWS) {
    throw new DiagPayloadTooLargeError();
  }

  let rawRows: DiagPairRawRow[] = [];
  if (typeof input.csvContent === "string") {
    const matrix = parseMultiColumnCsv(input.csvContent, { maxRows: MAX_DIAG_ROWS });
    if (matrix.length === 0) {
      throw new DiagValidationError("ملف CSV فارغ ولا يحتوي على بيانات طلاب");
    }
    let startIdx = 0;
    let colStudent = 0;
    let colPre = 1;
    let colPost = 2;
    let colNote = 3;

    if (looksLikeDiagHeaderRow(matrix[0]!)) {
      startIdx = 1;
      const headers = matrix[0]!.map(h => normalizeArabicScoreText(h).toLowerCase());
      const sIdx = headers.findIndex(h =>
        ["studentcode", "student", "code", "name", "الطالب", "الاسم", "الرمز"].includes(h),
      );
      const preIdx = headers.findIndex(h =>
        ["prescore", "pre", "القبلي", "قبلي", "الدرجة القبلية"].includes(h),
      );
      const postIdx = headers.findIndex(h =>
        ["postscore", "post", "البعدي", "بعدي", "الدرجة البعدية"].includes(h),
      );
      const nIdx = headers.findIndex(h => ["note", "notes", "ملاحظة", "ملاحظات"].includes(h));
      if (sIdx >= 0) colStudent = sIdx;
      if (preIdx >= 0) colPre = preIdx;
      if (postIdx >= 0) colPost = postIdx;
      if (nIdx >= 0) colNote = nIdx;
    }

    const dataRows = matrix.slice(startIdx);
    if (dataRows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = dataRows.map((cells, idx) => ({
      studentCode: cells[colStudent] || `S-${idx + 1}`,
      preScore: cells[colPre] ?? "",
      postScore: cells[colPost] ?? "",
      note: cells[colNote] ?? undefined,
    }));
  } else if (Array.isArray(input.rows)) {
    if (input.rows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = input.rows;
  } else {
    throw new DiagValidationError("أرفق بيانات الصفوف أو ملف CSV للتحليل المقترن");
  }

  const analyzedRows: DiagPairAnalyzedRow[] = [];
  const excluded: Array<{ studentCode: string; reason: string; status: DiagPairRowStatus }> = [];
  let preSum = 0;
  let postSum = 0;
  let pairedCount = 0;

  for (let i = 0; i < rawRows.length; i += 1) {
    const row = rawRows[i]!;
    const studentCode = (row.studentCode ?? "").trim() || `S-${i + 1}`;
    const rawPre = row.preScore !== undefined ? row.preScore : row.pre;
    const rawPost = row.postScore !== undefined ? row.postScore : row.post;

    const preClass = classifyScoreToken(rawPre, scaleMax);
    const postClass = classifyScoreToken(rawPost, scaleMax);

    if (preClass.kind === "invalid") {
      throw new DiagValidationError(
        `صف ${studentCode} (القبلي): ${preClass.reason}`,
        "INVALID_SCORE",
      );
    }
    if (postClass.kind === "invalid") {
      throw new DiagValidationError(
        `صف ${studentCode} (البعدي): ${postClass.reason}`,
        "INVALID_SCORE",
      );
    }

    const preRawStr = rawPre === null || rawPre === undefined ? null : String(rawPre).trim() || null;
    const postRawStr = rawPost === null || rawPost === undefined ? null : String(rawPost).trim() || null;
    const noteText = (row.note ?? "").trim();

    if (preClass.kind === "valid" && postClass.kind === "valid") {
      pairedCount += 1;
      preSum += preClass.value;
      postSum += postClass.value;
      analyzedRows.push({
        studentCode,
        preRaw: preRawStr,
        postRaw: postRawStr,
        preScore: preClass.value,
        postScore: postClass.value,
        status: "paired",
        exclusionReason: null,
        delta: round2(postClass.value - preClass.value),
      });
      continue;
    }

    let status: DiagPairRowStatus;
    let reason: string;
    if (preClass.kind === "absent") {
      status = "excluded_absent_pre";
      reason = "غائب في القياس القبلي — مستبعد من متوسط الاقتران";
    } else if (postClass.kind === "absent") {
      status = "excluded_absent_post";
      reason = "غائب في القياس البعدي — مستبعد من متوسط الاقتران";
    } else if (preClass.kind === "missing") {
      if (noteText.includes("متأخر") || noteText.toLowerCase().includes("late")) {
        status = "excluded_late_entry";
        reason = "التحاق متأخر — لا يوجد قياس قبلي";
      } else {
        status = "excluded_missing_pre";
        reason = "قياس قبلي غير مرصود (فراغ) — مستبعد من المتوسط";
      }
    } else {
      status = "excluded_missing_post";
      reason = "قياس بعدي غير مرصود (فراغ) — مستبعد من المتوسط";
    }

    excluded.push({ studentCode, reason, status });
    analyzedRows.push({
      studentCode,
      preRaw: preRawStr,
      postRaw: postRawStr,
      preScore: preClass.kind === "valid" ? preClass.value : null,
      postScore: postClass.kind === "valid" ? postClass.value : null,
      status,
      exclusionReason: reason,
      delta: null,
    });
  }

  const preMean = pairedCount > 0 ? round2(preSum / pairedCount) : 0;
  const postMean = pairedCount > 0 ? round2(postSum / pairedCount) : 0;

  return {
    pairedCount,
    excludedCount: excluded.length,
    preMean,
    postMean,
    delta: pairedCount > 0 ? round2(postMean - preMean) : 0,
    excluded,
    rows: analyzedRows,
  };
}

export function compareDiagnosticCohorts(input: {
  preScaleMax: number;
  postScaleMax: number;
  preCount: number;
  postCount: number;
  preMean?: number;
  postMean?: number;
}): { comparable: true; delta: number } {
  if (input.preScaleMax <= 0 || input.postScaleMax <= 0) {
    throw new DiagValidationError("الدرجة العظمى يجب أن تكون أكبر من صفر", "SCALE_MISMATCH");
  }
  if (input.preScaleMax !== input.postScaleMax) {
    throw new DiagValidationError(
      `SCALE_MISMATCH: لا يمكن مقارنة قياسين بسلمين مختلفين (${input.preScaleMax} مقابل ${input.postScaleMax})`,
      "SCALE_MISMATCH",
    );
  }
  if (input.preCount <= 0 || input.postCount <= 0 || input.preCount !== input.postCount) {
    throw new DiagValidationError(
      `COHORT_MISMATCH: عدم تطابق عدد العينة المقترنة (${input.preCount} قبلي مقابل ${input.postCount} بعدي)`,
      "COHORT_MISMATCH",
    );
  }
  const delta =
    input.preMean !== undefined && input.postMean !== undefined
      ? round2(input.postMean - input.preMean)
      : 0;
  return { comparable: true, delta };
}

export type DiagPlanStudentTrack = {
  studentCode: string;
  score: number;
  percent: number;
  track: "remedial" | "enrichment" | "maintain";
  actionable: boolean;
  title: string;
};

export function computeDiagPlanTracks(input: {
  scaleMax: number;
  students: Array<{ studentCode: string; score: number }>;
}) {
  if (!Number.isFinite(input.scaleMax) || input.scaleMax <= 0) {
    throw new DiagValidationError("الدرجة العظمى يجب أن تكون أكبر من صفر");
  }
  const remedialStudents: string[] = [];
  const enrichmentActivities: Array<{ studentCode: string; actionable: true; title: string }> = [];
  const plans: DiagPlanStudentTrack[] = [];

  for (const s of input.students) {
    if (!Number.isFinite(s.score) || s.score < 0 || s.score > input.scaleMax) {
      throw new DiagValidationError(
        `الدرجة (${s.score}) للطالب ${s.studentCode} خارج النطاق (0..${input.scaleMax})`,
      );
    }
    const ratio = s.score / input.scaleMax;
    const percent = round2(ratio * 100);
    if (ratio < 0.5) {
      remedialStudents.push(s.studentCode);
      plans.push({
        studentCode: s.studentCode,
        score: s.score,
        percent,
        track: "remedial",
        actionable: true,
        title: `خطة علاجية مركزة للمتعلم (${s.studentCode}) — جلسات دعم وتدريب متدرج`,
      });
    } else if (ratio === 1) {
      const title = `نشاط إثرائي وتحدي تطبيقي متقدم للمتفوق (${s.studentCode})`;
      enrichmentActivities.push({
        studentCode: s.studentCode,
        actionable: true,
        title,
      });
      plans.push({
        studentCode: s.studentCode,
        score: s.score,
        percent,
        track: "enrichment",
        actionable: true,
        title,
      });
    } else {
      plans.push({
        studentCode: s.studentCode,
        score: s.score,
        percent,
        track: "maintain",
        actionable: false,
        title: `متابعة وتعزيز الإتقان (${s.studentCode})`,
      });
    }
  }

  return {
    trackSummary: {
      remedialCount: remedialStudents.length,
      enrichmentCount: enrichmentActivities.length,
    },
    remedialStudents,
    enrichmentActivities,
    plans,
  };
}

export function validateNafsSeriesAndBounds(input: {
  series: "official" | "simulation";
  source?: string;
  scorePercent: number;
}) {
  if (!Number.isFinite(input.scorePercent) || input.scorePercent < 0 || input.scorePercent > 100) {
    throw new DiagValidationError("نسبة الإتقان يجب أن تكون بين 0 و 100");
  }
  const src = (input.source ?? "").trim().toLowerCase();
  if (
    input.series === "official" &&
    (src.includes("simulation") ||
      src.includes("sim") ||
      src.includes("mock") ||
      src.includes("محاكاة") ||
      src.includes("تدريب"))
  ) {
    throw new DiagValidationError(
      "SERIES_CONTAMINATION: لا يمكن تسجيل درجة محاكاة تدريبية داخل سلسلة نافس الرسمية",
      "SERIES_CONTAMINATION",
    );
  }
}

export type ExamSpecSkillInput = {
  name: string;
  weightPercent: number;
  questionCount?: number;
  maxPoints?: number;
};

export type ExamSpecQuestionInput = {
  text?: string;
  points: number;
  skillName?: string;
};

export function validateAndBuildExamSpec(input: {
  title?: string;
  subject?: string;
  grade?: string;
  semester?: string;
  maxScore: number;
  totalWeightPercent?: number;
  sampleScore?: number;
  skills?: ExamSpecSkillInput[];
  questions?: ExamSpecQuestionInput[];
  answerKey?: string | string[] | Record<string, unknown>;
}) {
  if (!Number.isFinite(input.maxScore) || input.maxScore <= 0) {
    throw new DiagValidationError("الدرجة الكلية للاختبار يجب أن تكون أكبر من صفر");
  }
  if (input.totalWeightPercent !== undefined && input.totalWeightPercent !== 100) {
    throw new DiagValidationError(
      `مجموع أوزان جدول المواصفات يجب أن يساوي 100% (القيمة المدخلة: ${input.totalWeightPercent}%)`,
    );
  }
  if (input.skills && input.skills.length > 0) {
    const sumWeight = input.skills.reduce((sum, s) => sum + s.weightPercent, 0);
    if (Math.abs(sumWeight - 100) > 0.001) {
      throw new DiagValidationError(
        `مجموع أوزان المهارات في جدول المواصفات يجب أن يساوي 100% (المجموع الحالي: ${sumWeight}%)`,
      );
    }
  }
  if (input.questions && input.questions.length > 0) {
    const sumPoints = input.questions.reduce((sum, q) => sum + q.points, 0);
    if (Math.abs(sumPoints - input.maxScore) > 0.001) {
      throw new DiagValidationError(
        `مجموع درجات الأسئلة (${sumPoints}) لا يطابق الدرجة الكلية للاختبار (${input.maxScore})`,
      );
    }
  }
  if (
    input.sampleScore !== undefined &&
    (!Number.isFinite(input.sampleScore) || input.sampleScore < 0 || input.sampleScore > input.maxScore)
  ) {
    throw new DiagValidationError(
      `الدرجة المدخلة (${input.sampleScore}) تتجاوز الدرجة القصوى (${input.maxScore})`,
    );
  }

  const subject = (input.subject ?? "المادة الدراسية").trim() || "المادة الدراسية";
  const grade = (input.grade ?? "الصف الدراسي").trim() || "الصف الدراسي";
  const title = (input.title ?? `جدول مواصفات واختبار ${subject}`).trim();

  const normalizedSkills =
    input.skills && input.skills.length > 0
      ? input.skills
      : [{ name: "الفهم والاستيعاب", weightPercent: 100 }];

  const questionLines = (input.questions ?? []).map(
    (q, idx) =>
      `س${idx + 1} (${q.points} درجات): ${(q.text ?? `سؤال ${idx + 1}`).trim()}`,
  );

  // Strictly exclude any answerKey content from examPaper!
  const examPaper = [
    `العنوان: ${title}`,
    `المادة: ${subject} · الصف: ${grade} · الدرجة الكلية: ${input.maxScore}`,
    `مرجع الضبط: ${EXAM_GUIDE_2025_NOTICE}`,
    questionLines.length > 0
      ? questionLines.join("\n")
      : `نموذج اختبار تكويني (${subject} — ${grade}) من ${input.maxScore} درجة.`,
  ].join("\n");

  return {
    title,
    subject,
    grade,
    semester: (input.semester ?? "الأول").trim() || "الأول",
    maxScore: input.maxScore,
    specTable: {
      totalWeight: 100 as const,
      skills: normalizedSkills.map(s => ({
        name: s.name.trim(),
        weightPercent: s.weightPercent,
        ...(s.questionCount !== undefined ? { questionCount: s.questionCount } : {}),
        ...(s.maxPoints !== undefined ? { maxPoints: s.maxPoints } : {}),
      })),
    },
    examPaper,
    guideNotice: EXAM_GUIDE_2025_NOTICE,
  };
}

export function parseGradeScores(input: {
  scaleMax: number;
  csvContent?: string;
  rows?: Array<{ studentCode: string; score: number | string | null }>;
}) {
  const scaleMax = input.scaleMax;
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) {
    throw new DiagValidationError("الدرجة العظمى يجب أن تكون أكبر من صفر");
  }

  let rawRows: Array<{ studentCode: string; score: unknown }> = [];
  if (typeof input.csvContent === "string") {
    const matrix = parseMultiColumnCsv(input.csvContent, { maxRows: MAX_DIAG_ROWS });
    if (matrix.length === 0) {
      throw new DiagValidationError("ملف الدرجات فارغ");
    }
    const firstJoined = matrix[0]!.map(c => normalizeArabicScoreText(c).toLowerCase()).join("|");
    const hasHeader =
      firstJoined.includes("student") ||
      firstJoined.includes("score") ||
      firstJoined.includes("الطالب") ||
      firstJoined.includes("الدرجة") ||
      firstJoined.includes("الاسم");
    const dataRows = hasHeader ? matrix.slice(1) : matrix;
    if (dataRows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = dataRows.map((cells, idx) => ({
      studentCode: cells[0] || `S-${idx + 1}`,
      score: cells[1] ?? "",
    }));
  } else if (Array.isArray(input.rows)) {
    if (input.rows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = input.rows.map((r, idx) => ({
      studentCode: r.studentCode || `S-${idx + 1}`,
      score: r.score,
    }));
  } else {
    throw new DiagValidationError("أدخل درجات الطلاب أو استورد ملف CSV");
  }

  let presentCount = 0;
  let absentCount = 0;
  let excludedCount = 0;
  const validScores: number[] = [];
  const validRows: Array<{ studentCode: string; score: number }> = [];

  for (const r of rawRows) {
    const cls = classifyScoreToken(r.score, scaleMax);
    if (cls.kind === "invalid") {
      throw new DiagValidationError(
        `درجة غير صالحة للطالب (${r.studentCode}): ${cls.reason}`,
        "INVALID_SCORE",
      );
    }
    if (cls.kind === "valid") {
      presentCount += 1;
      validScores.push(cls.value);
      validRows.push({ studentCode: r.studentCode.trim() || "طالب", score: cls.value });
    } else if (cls.kind === "absent") {
      absentCount += 1;
      excludedCount += 1;
    } else {
      excludedCount += 1;
    }
  }

  const mean =
    validScores.length > 0
      ? round2(validScores.reduce((sum, v) => sum + v, 0) / validScores.length)
      : null;

  return {
    presentCount,
    absentCount,
    excludedCount,
    mean,
    validScores,
    rows: validRows,
  };
}

export type CertBatchInputRow = {
  name?: string;
  title?: string;
  date?: string;
  role?: string;
};

export type CertBatchCleanRow = {
  name: string;
  title: string;
  date: string;
  role?: string;
};

export type CertBatchPreflightResult = {
  canIssue: boolean;
  valid: boolean;
  blocked: boolean;
  totalRows: number;
  cleanCount: number;
  blankCount: number;
  blankRows: number;
  duplicateCount: number;
  duplicateRows: number;
  formulaInjectionCount: number;
  errors: Array<{ rowNumber: number; reason: string }>;
  cleanRows: CertBatchCleanRow[];
};

const FORMULA_INJECTION_REGEX = /^[\s]*[=+\-@\t\r]/;

export function preflightCertificateBatch(input: {
  rows?: CertBatchInputRow[];
  csvContent?: string;
}): CertBatchPreflightResult {
  const errors: Array<{ rowNumber: number; reason: string }> = [];
  let rawRows: CertBatchInputRow[] = [];

  if (typeof input.csvContent === "string") {
    const matrix = parseMultiColumnCsv(input.csvContent, { maxRows: MAX_DIAG_ROWS });
    if (matrix.length === 0) {
      return {
        canIssue: false,
        valid: false,
        blocked: true,
        totalRows: 0,
        cleanCount: 0,
        blankCount: 0,
        blankRows: 0,
        duplicateCount: 0,
        duplicateRows: 0,
        formulaInjectionCount: 0,
        errors: [{ rowNumber: 1, reason: "الملف فارغ ولا يحتوي على أسماء مستلمين" }],
        cleanRows: [],
      };
    }

    const firstRow = matrix[0]!.map(c => normalizeArabicScoreText(c).toLowerCase());
    const looksLikeHeader =
      firstRow.some(h =>
        ["name", "recipientname", "title", "certtitle", "date", "role", "الاسم", "اسم المستلم", "العنوان", "التاريخ", "الدور"].includes(h),
      );

    let nameIdx = 0;
    let titleIdx = 1;
    let dateIdx = 2;
    let roleIdx = 3;
    let startIdx = 0;

    if (looksLikeHeader) {
      startIdx = 1;
      const foundName = firstRow.findIndex(h =>
        ["name", "recipientname", "الاسم", "اسم المستلم"].includes(h),
      );
      if (foundName < 0) {
        return {
          canIssue: false,
          valid: false,
          blocked: true,
          totalRows: matrix.length - 1,
          cleanCount: 0,
          blankCount: 0,
          blankRows: 0,
          duplicateCount: 0,
          duplicateRows: 0,
          formulaInjectionCount: 0,
          errors: [{ rowNumber: 1, reason: "عمود الاسم (name / الاسم) مفقود في الترويسة" }],
          cleanRows: [],
        };
      }
      nameIdx = foundName;
      const foundTitle = firstRow.findIndex(h => ["title", "certtitle", "العنوان", "الشهادة"].includes(h));
      const foundDate = firstRow.findIndex(h => ["date", "issueddate", "التاريخ"].includes(h));
      const foundRole = firstRow.findIndex(h => ["role", "الصفة", "الدور"].includes(h));
      if (foundTitle >= 0) titleIdx = foundTitle;
      if (foundDate >= 0) dateIdx = foundDate;
      if (foundRole >= 0) roleIdx = foundRole;
    }

    const dataRows = matrix.slice(startIdx);
    if (dataRows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = dataRows.map(cells => ({
      name: cells[nameIdx] ?? "",
      title: cells[titleIdx] ?? "",
      date: cells[dateIdx] ?? "",
      role: cells[roleIdx] ?? "",
    }));
  } else if (Array.isArray(input.rows)) {
    if (input.rows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = input.rows;
  }

  let blankCount = 0;
  let duplicateCount = 0;
  let formulaInjectionCount = 0;
  const seenNames = new Set<string>();
  const cleanRows: CertBatchCleanRow[] = [];

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNum = i + 1;
    const row = rawRows[i]!;
    const preTrimName = stripInvisibleCharsNfkc(row.name ?? "");
    const preTrimTitle = stripInvisibleCharsNfkc(row.title ?? "");
    const preTrimDate = normalizeArabicNumerals(
      stripInvisibleCharsNfkc(row.date ?? "")
        .replace(/\u066B/g, ".")
        .replace(/\u066C/g, ""),
    );
    const preTrimRole = stripInvisibleCharsNfkc(row.role ?? "");

    const rawName = preTrimName.trim();
    const rawTitle = preTrimTitle.trim();
    const rawDate = preTrimDate.trim();
    const rawRole = preTrimRole.trim();

    if (!rawName) {
      blankCount += 1;
      errors.push({ rowNumber: rowNum, reason: "اسم المستلم فارغ" });
      continue;
    }

    const fieldsToCheck = [preTrimName, preTrimTitle, preTrimDate, preTrimRole].filter(Boolean);
    const offendingField = fieldsToCheck.find(val => FORMULA_INJECTION_REGEX.test(val));
    if (offendingField !== undefined) {
      formulaInjectionCount += 1;
      errors.push({
        rowNumber: rowNum,
        reason: `محاولة صيغة غير آمنة في بيانات المستلم (${String(sanitizeSpreadsheetFormulaCell(offendingField))})`,
      });
      continue;
    }

    const dedupeKey = normalizeArabicNumerals(rawName).replace(/\s+/g, " ").toLowerCase();
    if (seenNames.has(dedupeKey)) {
      duplicateCount += 1;
      errors.push({ rowNumber: rowNum, reason: `اسم مكرر: ${rawName}` });
      continue;
    }
    seenNames.add(dedupeKey);

    cleanRows.push({
      name: rawName,
      title: rawTitle || "شهادة شكر وتقدير",
      date: rawDate || new Date().toISOString().slice(0, 10),
      ...(rawRole ? { role: rawRole } : {}),
    });
  }

  const totalRows = rawRows.length;
  const canIssue =
    totalRows > 0 &&
    blankCount === 0 &&
    duplicateCount === 0 &&
    formulaInjectionCount === 0 &&
    errors.length === 0;

  return {
    canIssue,
    valid: canIssue,
    blocked: !canIssue,
    totalRows,
    cleanCount: cleanRows.length,
    blankCount,
    blankRows: blankCount,
    duplicateCount,
    duplicateRows: duplicateCount,
    formulaInjectionCount,
    errors,
    cleanRows,
  };
}

export function coerceDiagPairSnapshot(value: unknown): ModuleRecordFrozenSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw.kind !== "diag-pair") return null;

  const workObj =
    raw.work && typeof raw.work === "object"
      ? (raw.work as Record<string, unknown>)
      : {};
  const title =
    (typeof raw.title === "string" && raw.title.trim()) ||
    (typeof workObj.title === "string" && workObj.title.trim()) ||
    "تقرير القياس القبلي والبعدي";

  const pairedCount = typeof raw.pairedCount === "number" ? raw.pairedCount : 0;
  const excludedCount = typeof raw.excludedCount === "number" ? raw.excludedCount : 0;
  const preMean = typeof raw.preMean === "number" ? raw.preMean : 0;
  const postMean = typeof raw.postMean === "number" ? raw.postMean : 0;
  const delta = typeof raw.delta === "number" ? raw.delta : round2(postMean - preMean);

  const sections = Array.isArray(raw.sections)
    ? (raw.sections as ModuleRecordFrozenSnapshot["sections"])
    : [
        {
          title: "نتائج القياس المقترن (DIAG-PAIR)",
          paragraphs: [
            `عدد المقترنين: ${pairedCount} · المستبعدون: ${excludedCount}`,
            `المتوسط القبلي: ${preMean} · المتوسط البعدي: ${postMean} · الفرق: ${delta >= 0 ? `+${delta}` : delta}`,
          ],
        },
      ];

  return {
    schemaVersion: 1,
    kind: "module_record",
    moduleCode: "DIAG-PAIR",
    moduleTitleAr: "القياس القبلي والبعدي",
    work: {
      id: typeof workObj.id === "number" ? workObj.id : 1,
      title,
      ownerType: workObj.ownerType === "personal" ? "personal" : "organization",
      ownerUserId: typeof workObj.ownerUserId === "number" ? workObj.ownerUserId : null,
      ownerOrganizationId:
        typeof workObj.ownerOrganizationId === "number" ? workObj.ownerOrganizationId : null,
    },
    denominatorSummary: {
      label: "المقترنون بالقياس القبلي والبعدي",
      numerator: pairedCount,
      denominator: pairedCount + excludedCount,
      badge: `${pairedCount}/${Math.max(1, pairedCount + excludedCount)}`,
      percent:
        pairedCount + excludedCount > 0
          ? Math.round((pairedCount / (pairedCount + excludedCount)) * 100)
          : null,
    },
    sections,
    ...(Array.isArray(raw.tables) ? { tables: raw.tables as ModuleRecordFrozenSnapshot["tables"] } : {}),
    capturedAt:
      typeof raw.capturedAt === "string" ? raw.capturedAt : new Date().toISOString(),
  };
}

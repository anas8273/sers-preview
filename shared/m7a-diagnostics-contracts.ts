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

const EXEMPT_TOKENS = new Set([
  "exempt",
  "excused",
  "معفى",
  "معفي",
  "إعفاء",
  "اعفاء",
]);

const MISSING_TOKENS = new Set(["", "-", "—", "null", "undefined", "غير مرصود"]);

export type ScoreClassification =
  | { kind: "valid"; value: number }
  | { kind: "absent" }
  | { kind: "exempt" }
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
    return { kind: "valid", value: raw };
  }

  const normalized = normalizeArabicScoreText(String(raw));
  const lower = normalized.toLowerCase();

  if (MISSING_TOKENS.has(lower)) {
    return { kind: "missing" };
  }
  if (ABSENT_TOKENS.has(lower)) {
    return { kind: "absent" };
  }
  if (EXEMPT_TOKENS.has(lower)) {
    return { kind: "exempt" };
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
  return { kind: "valid", value: parsed };
}

export type DiagPairRowStatus =
  | "paired"
  | "excluded_absent_pre"
  | "excluded_absent_post"
  | "excluded_exempt_pre"
  | "excluded_exempt_post"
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

export type DiagPairComparisonStatus =
  | "تعذرت المقارنة"
  | "تحسّن"
  | "تراجع"
  | "ثبات";

export type DiagPairAnalysisResult = {
  pairedCount: number;
  excludedCount: number;
  preMean: number | null;
  postMean: number | null;
  delta: number | null;
  comparable: boolean;
  comparisonStatus: DiagPairComparisonStatus;
  displayDelta: string;
  hasHeaderDetected: boolean;
  excluded: Array<{ studentCode: string; reason: string; status: DiagPairRowStatus }>;
  rows: DiagPairAnalyzedRow[];
};

const NUMERIC_TOKEN_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const STUDENT_HEADER_EXACT = new Set([
  "studentcode",
  "student_code",
  "student",
  "studentid",
  "student_id",
  "studentname",
  "student_name",
  "learner",
  "learnerid",
  "code",
  "id",
  "name",
  "الطالب",
  "اسم الطالب",
  "الاسم",
  "الرمز",
  "رمز الطالب",
  "رقم الطالب",
  "المتعلم",
]);

const SCORE_HEADER_EXACT = new Set([
  "prescore",
  "pre_score",
  "pre",
  "postscore",
  "post_score",
  "post",
  "score",
  "grade",
  "mark",
  "total",
  "القبلي",
  "قبلي",
  "الدرجة القبلية",
  "الاختبار القبلي",
  "البعدي",
  "بعدي",
  "الدرجة البعدية",
  "الاختبار البعدي",
  "الدرجة",
  "الدرجه",
  "النتيجة",
  "المجموع",
]);

function normalizeStudentCodeKey(raw: string): string {
  // Preserves leading zeros (e.g. "001" !== "01") while normalizing Arabic-Indic digits & bidi/spaces.
  return normalizeArabicScoreText(raw).replace(/\s+/g, " ").toLowerCase();
}

function isNumericCell(cell: string | undefined): boolean {
  if (cell === undefined) return false;
  const normalized = normalizeArabicScoreText(cell);
  return normalized.length > 0 && NUMERIC_TOKEN_RE.test(normalized);
}

/**
 * Header detection that NEVER drops valid Arabic data rows such as "الطالب ١,0,20".
 * Any row whose score columns contain numeric values is strictly treated as data.
 */
function looksLikeDiagHeaderRow(cells: string[], scoreColIndices: number[] = [1, 2]): boolean {
  if (cells.length === 0) return false;
  for (const idx of scoreColIndices) {
    if (idx < cells.length && isNumericCell(cells[idx])) {
      return false;
    }
  }
  const normalizedCells = cells.map(c => normalizeArabicScoreText(c).toLowerCase());
  const firstCell = normalizedCells[0] ?? "";
  if (STUDENT_HEADER_EXACT.has(firstCell)) {
    return true;
  }
  return scoreColIndices.some(idx => idx < normalizedCells.length && SCORE_HEADER_EXACT.has(normalizedCells[idx]!));
}

export function analyzeDiagnosticPair(input: {
  scaleMax?: number;
  csvContent?: string;
  rows?: DiagPairRawRow[];
  rowCount?: number;
  hasHeader?: boolean;
}): DiagPairAnalysisResult {
  const scaleMax = input.scaleMax ?? 20;
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) {
    throw new DiagValidationError("يجب أن تكون الدرجة العظمى أكبر من صفر");
  }
  if (input.rowCount !== undefined && input.rowCount > MAX_DIAG_ROWS) {
    throw new DiagPayloadTooLargeError();
  }

  let rawRows: DiagPairRawRow[] = [];
  let hasHeaderDetected = false;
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

    const useHeader =
      typeof input.hasHeader === "boolean"
        ? input.hasHeader
        : looksLikeDiagHeaderRow(matrix[0]!, [1, 2]);
    hasHeaderDetected = useHeader;

    if (useHeader) {
      startIdx = 1;
      const headers = matrix[0]!.map(h => normalizeArabicScoreText(h).toLowerCase());
      const sIdx = headers.findIndex(h => STUDENT_HEADER_EXACT.has(h));
      const preIdx = headers.findIndex(h =>
        ["prescore", "pre_score", "pre", "القبلي", "قبلي", "الدرجة القبلية", "الاختبار القبلي"].includes(h),
      );
      const postIdx = headers.findIndex(h =>
        ["postscore", "post_score", "post", "البعدي", "بعدي", "الدرجة البعدية", "الاختبار البعدي"].includes(h),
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
  const seenStudentKeys = new Set<string>();
  let preSum = 0;
  let postSum = 0;
  let pairedCount = 0;

  for (let i = 0; i < rawRows.length; i += 1) {
    const row = rawRows[i]!;
    const studentCode = (row.studentCode ?? "").trim() || `S-${i + 1}`;
    const dedupeKey = normalizeStudentCodeKey(studentCode);
    if (seenStudentKeys.has(dedupeKey)) {
      throw new DiagValidationError(
        `DUPLICATE_STUDENT_CODE: رمز الطالب مكرر في بيانات القياس (${studentCode})`,
        "DUPLICATE_STUDENT_CODE",
      );
    }
    seenStudentKeys.add(dedupeKey);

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
    } else if (preClass.kind === "exempt") {
      status = "excluded_exempt_pre";
      reason = "معفى في القياس القبلي — مستبعد من متوسط الاقتران";
    } else if (postClass.kind === "exempt") {
      status = "excluded_exempt_post";
      reason = "معفى في القياس البعدي — مستبعد من متوسط الاقتران";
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

  if (pairedCount === 0) {
    return {
      pairedCount: 0,
      excludedCount: excluded.length,
      preMean: null,
      postMean: null,
      delta: null,
      comparable: false,
      comparisonStatus: "تعذرت المقارنة",
      displayDelta: "غير متاح",
      hasHeaderDetected,
      excluded,
      rows: analyzedRows,
    };
  }

  const preMeanUnrounded = preSum / pairedCount;
  const postMeanUnrounded = postSum / pairedCount;
  const preMean = round2(preMeanUnrounded);
  const postMean = round2(postMeanUnrounded);
  const delta = round2(postMeanUnrounded - preMeanUnrounded);
  const comparisonStatus: DiagPairComparisonStatus =
    delta > 0 ? "تحسّن" : delta < 0 ? "تراجع" : "ثبات";

  return {
    pairedCount,
    excludedCount: excluded.length,
    preMean,
    postMean,
    delta,
    comparable: true,
    comparisonStatus,
    displayDelta: delta > 0 ? `+${delta}` : String(delta),
    hasHeaderDetected,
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
  hasHeader?: boolean;
}) {
  const scaleMax = input.scaleMax;
  if (!Number.isFinite(scaleMax) || scaleMax <= 0) {
    throw new DiagValidationError("الدرجة العظمى يجب أن تكون أكبر من صفر");
  }

  let rawRows: Array<{ studentCode: string; score: unknown }> = [];
  let hasHeaderDetected = false;
  if (typeof input.csvContent === "string") {
    const matrix = parseMultiColumnCsv(input.csvContent, { maxRows: MAX_DIAG_ROWS });
    if (matrix.length === 0) {
      throw new DiagValidationError("ملف الدرجات فارغ");
    }
    const useHeader =
      typeof input.hasHeader === "boolean"
        ? input.hasHeader
        : looksLikeDiagHeaderRow(matrix[0]!, [1]);
    hasHeaderDetected = useHeader;
    const dataRows = useHeader ? matrix.slice(1) : matrix;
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
  let exemptCount = 0;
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
    } else if (cls.kind === "exempt") {
      exemptCount += 1;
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
    exemptCount,
    excludedCount,
    hasHeaderDetected,
    mean,
    validScores,
    rows: validRows,
  };
}

export type GradeRowAttendanceStatus = "graded" | "absent" | "exempt" | "ungraded";

export type GradeValidationInputRow = {
  id?: string;
  /** Optional 1-based physical row number in table/CSV (defaults to rowIndex + 1). */
  rowNumber?: number;
  studentCode?: string;
  name?: string;
  score: unknown;
  status?: GradeRowAttendanceStatus;
};

export type GradeValidationErrorItem = {
  rowIndex: number;
  rowNumber: number;
  studentLabel: string;
  rawValue: string;
  reason: string;
};

export type ValidatedGradeRowResult = {
  rowIndex: number;
  id?: string;
  studentLabel: string;
  status: GradeRowAttendanceStatus | "invalid";
  score: number | null;
  percentExact: number | null;
  percentDisplay: number | null;
  passed: boolean | null;
  tier: "excellent" | "veryGood" | "good" | "acceptable" | "needsSupport" | null;
  error: string | null;
};

export type ValidatedGradeSetStats = {
  total: number;
  totalRows: number;
  absentCount: number;
  exemptCount: number;
  ungradedCount: number;
  excludedCount: number;
  average: number;
  averagePercent: number;
  highest: number;
  lowest: number;
  passCount: number;
  failCount: number;
  passRate: number;
  stdDev: number;
  distribution: {
    excellent: number;
    veryGood: number;
    good: number;
    acceptable: number;
    needsSupport: number;
  };
};

export type ValidatedGradeSetResult = {
  valid: boolean;
  canExport: boolean;
  maxScore: number;
  passThresholdPercent: number;
  invalidRows: GradeValidationErrorItem[];
  rows: ValidatedGradeRowResult[];
  stats: ValidatedGradeSetStats | null;
};

/**
 * Single authoritative grade validator & statistics engine shared by CSV/XLSX parser and UI.
 * - NEVER clamps scores (`score > maxScore` or `score < 0` blocks analysis with explicit Arabic error)
 * - NEVER bumps `maxScore` silently
 * - Compares pass & tier thresholds using EXACT unrounded ratios (`score * 100 >= maxScore * threshold`)
 * - Excludes explicit `absent`, `exempt`, and blank/ungraded rows from the denominator while preserving explicit `0`.
 */
export function analyzeValidatedGradeSet(input: {
  maxScore: number;
  rows: GradeValidationInputRow[];
  passThresholdPercent?: number;
}): ValidatedGradeSetResult {
  const maxScore = input.maxScore;
  const passThresholdPercent = input.passThresholdPercent ?? 60;
  if (!Number.isFinite(maxScore) || maxScore <= 0) {
    throw new DiagValidationError("الدرجة العظمى يجب أن تكون رقمًا موجبًا أكبر من صفر", "INVALID_MAX_SCORE");
  }

  const invalidRows: GradeValidationErrorItem[] = [];
  const rows: ValidatedGradeRowResult[] = [];
  const validScores: number[] = [];
  let absentCount = 0;
  let exemptCount = 0;
  let ungradedCount = 0;
  let passCount = 0;
  let failCount = 0;
  const distribution = {
    excellent: 0,
    veryGood: 0,
    good: 0,
    acceptable: 0,
    needsSupport: 0,
  };

  for (let i = 0; i < input.rows.length; i += 1) {
    const r = input.rows[i]!;
    const rowNumber =
      typeof r.rowNumber === "number" && Number.isInteger(r.rowNumber) && r.rowNumber > 0
        ? r.rowNumber
        : i + 1;
    const studentLabel = (r.name ?? r.studentCode ?? "").trim() || `طالب ${rowNumber}`;
    const explicitStatus = r.status;

    if (explicitStatus === "absent") {
      absentCount += 1;
      rows.push({
        rowIndex: i,
        id: r.id,
        studentLabel,
        status: "absent",
        score: null,
        percentExact: null,
        percentDisplay: null,
        passed: null,
        tier: null,
        error: null,
      });
      continue;
    }

    if (explicitStatus === "exempt") {
      exemptCount += 1;
      rows.push({
        rowIndex: i,
        id: r.id,
        studentLabel,
        status: "exempt",
        score: null,
        percentExact: null,
        percentDisplay: null,
        passed: null,
        tier: null,
        error: null,
      });
      continue;
    }

    const cls = classifyScoreToken(r.score, maxScore);
    if (cls.kind === "invalid") {
      const reasonWithRow = `الصف ${rowNumber}: ${cls.reason}`;
      invalidRows.push({
        rowIndex: i,
        rowNumber,
        studentLabel,
        rawValue: String(r.score ?? ""),
        reason: reasonWithRow,
      });
      rows.push({
        rowIndex: i,
        id: r.id,
        studentLabel,
        status: "invalid",
        score: null,
        percentExact: null,
        percentDisplay: null,
        passed: null,
        tier: null,
        error: reasonWithRow,
      });
      continue;
    }

    if (cls.kind === "absent") {
      absentCount += 1;
      rows.push({
        rowIndex: i,
        id: r.id,
        studentLabel,
        status: "absent",
        score: null,
        percentExact: null,
        percentDisplay: null,
        passed: null,
        tier: null,
        error: null,
      });
      continue;
    }

    if (cls.kind === "exempt") {
      exemptCount += 1;
      rows.push({
        rowIndex: i,
        id: r.id,
        studentLabel,
        status: "exempt",
        score: null,
        percentExact: null,
        percentDisplay: null,
        passed: null,
        tier: null,
        error: null,
      });
      continue;
    }

    if (cls.kind === "missing") {
      ungradedCount += 1;
      rows.push({
        rowIndex: i,
        id: r.id,
        studentLabel,
        status: "ungraded",
        score: null,
        percentExact: null,
        percentDisplay: null,
        passed: null,
        tier: null,
        error: null,
      });
      continue;
    }

    // Valid numeric score (including explicit 0)
    const val = cls.value;
    const scaled = val * 100;
    const percentExact = scaled / maxScore;
    const passed = scaled >= maxScore * passThresholdPercent;
    let tier: ValidatedGradeRowResult["tier"];
    if (scaled >= maxScore * 90) {
      tier = "excellent";
      distribution.excellent += 1;
    } else if (scaled >= maxScore * 80) {
      tier = "veryGood";
      distribution.veryGood += 1;
    } else if (scaled >= maxScore * 70) {
      tier = "good";
      distribution.good += 1;
    } else if (scaled >= maxScore * passThresholdPercent) {
      tier = "acceptable";
      distribution.acceptable += 1;
    } else {
      tier = "needsSupport";
      distribution.needsSupport += 1;
    }

    if (passed) passCount += 1;
    else failCount += 1;
    validScores.push(val);

    rows.push({
      rowIndex: i,
      id: r.id,
      studentLabel,
      status: "graded",
      score: val,
      percentExact,
      percentDisplay: round2(percentExact),
      passed,
      tier,
      error: null,
    });
  }

  if (invalidRows.length > 0) {
    return {
      valid: false,
      canExport: false,
      maxScore,
      passThresholdPercent,
      invalidRows,
      rows,
      stats: null,
    };
  }

  const total = validScores.length;
  const excludedCount = absentCount + exemptCount + ungradedCount;
  if (total === 0) {
    return {
      valid: true,
      canExport: false,
      maxScore,
      passThresholdPercent,
      invalidRows: [],
      rows,
      stats: null,
    };
  }

  const sum = validScores.reduce((acc, v) => acc + v, 0);
  const avgExact = sum / total;
  const variance = validScores.reduce((acc, v) => acc + (v - avgExact) ** 2, 0) / total;

  return {
    valid: true,
    canExport: true,
    maxScore,
    passThresholdPercent,
    invalidRows: [],
    rows,
    stats: {
      total,
      totalRows: input.rows.length,
      absentCount,
      exemptCount,
      ungradedCount,
      excludedCount,
      average: round2(avgExact),
      averagePercent: round2((avgExact / maxScore) * 100),
      highest: Math.max(...validScores),
      lowest: Math.min(...validScores),
      passCount,
      failCount,
      passRate: round2((passCount / total) * 100),
      stdDev: round2(Math.sqrt(variance)),
      distribution,
    },
  };
}

export type AggregateGradeSummary = {
  privacyMode: "aggregate_only";
  containsStudentNames: false;
  smallGroupPrivacyGuarded: boolean;
  privacyNoticeAr: string;
  gradedCount: number;
  absentCount: number;
  exemptCount: number;
  ungradedCount: number;
  excludedCount: number;
  maxScore: number;
  average: number;
  averagePercent: number;
  passRate: number;
  passCount: number;
  failCount: number;
  highest: number | null;
  lowest: number | null;
  stdDev: number | null;
  distribution: ValidatedGradeSetStats["distribution"] | null;
};

/**
 * Produces an export-safe aggregate summary with ZERO student names/IDs
 * and small-group privacy guarding when graded cohort size < 5 (A31).
 */
export function buildAggregateGradeSummary(result: ValidatedGradeSetResult): AggregateGradeSummary | null {
  if (!result.valid || !result.stats) return null;
  const s = result.stats;
  const smallGroup = s.total < 5;
  return {
    privacyMode: "aggregate_only",
    containsStudentNames: false,
    smallGroupPrivacyGuarded: smallGroup,
    privacyNoticeAr: smallGroup
      ? "تم إخفاء توزيع التقديرات التفصيلي والقيم الطرفية لحماية خصوصية المجموعة الصغيرة (أقل من 5 طلاب)، ولا يتضمن هذا الملخص أي أسماء طلاب."
      : "ملخص إحصائي تجميعي خالٍ من أسماء وبيانات الطلاب الفردية — مناسب للمشاركة والتقارير الرسمية.",
    gradedCount: s.total,
    absentCount: s.absentCount,
    exemptCount: s.exemptCount,
    ungradedCount: s.ungradedCount,
    excludedCount: s.excludedCount,
    maxScore: result.maxScore,
    average: s.average,
    averagePercent: s.averagePercent,
    passRate: s.passRate,
    passCount: s.passCount,
    failCount: s.failCount,
    highest: smallGroup ? null : s.highest,
    lowest: smallGroup ? null : s.lowest,
    stdDev: smallGroup ? null : s.stdDev,
    distribution: smallGroup ? null : { ...s.distribution },
  };
}

// ============================================================================
// V14 / V15 Item-Level Diagnostic Mastery & Skill Diagnosis Engine
// ============================================================================

export type SkillQuestionMapping = {
  skillId: string;
  skillName?: string;
  /** 1-based item numbers (e.g. [1,2,3,4,5]) */
  questionNumbers: number[];
  /** Minimum mastery points required on this skill (e.g. 4 out of 5) */
  masteryThreshold: number;
};

export type ItemLevelLearnerInput = {
  learnerId: string;
  /** Optional bitstring ("1111111100") or binary array ([1,1,...]) for item-level mode */
  preItems?: string | number[];
  postItems?: string | number[];
  /** Optional explicit totals (used in totals-only mode, or cross-checked against item sums when provided) */
  preTotal?: number | null;
  postTotal?: number | null;
};

export type SkillMasterySummary = {
  skillId: string;
  skillName: string;
  itemCount: number;
  masteryThreshold: number;
  postMasteredCount: number;
  postMasteredPct: number;
  belowThresholdIds: string[];
};

export type TotalsOnlyMasteryResult = {
  mode: "totals_only";
  validPairs: number;
  excludedCount: number;
  excluded: Array<{ learnerId: string; reason: string }>;
  preMasteredCount: number;
  preMasteredPct: number | null;
  postMasteredCount: number;
  postMasteredPct: number | null;
  deltaPercentagePoints: number | null;
  comparisonStatus: DiagPairComparisonStatus;
  skillDiagnosisAbstained: true;
  skillAbstentionReasonAr: string;
  skillClaims: [];
};

export type ItemLevelMasteryResult = {
  mode: "item_level";
  itemCount: number;
  overallThreshold: number;
  validPairs: number;
  excludedCount: number;
  excluded: Array<{ learnerId: string; reason: string }>;
  preMasteredCount: number;
  preMasteredPct: number | null;
  postMasteredCount: number;
  postMasteredPct: number | null;
  deltaPercentagePoints: number | null;
  comparisonStatus: DiagPairComparisonStatus;
  skillDiagnosisAbstained: false;
  skills: Record<string, SkillMasterySummary>;
  skillA?: { postMasteredCount: number; belowThresholdIds: string[] };
  skillB?: { postMasteredCount: number; belowThresholdIds: string[] };
};

function parseBinaryItemVector(
  raw: string | number[] | undefined,
  expectedLength: number,
  learnerId: string,
  phase: "pre" | "post",
): number[] | null {
  if (raw === undefined) return null;
  if (typeof raw === "string") {
    const cleaned = normalizeArabicScoreText(raw).replace(/\s+/g, "");
    if (!cleaned) return null;
    if (cleaned.length !== expectedLength) {
      throw new DiagValidationError(
        `ITEM_COUNT_MISMATCH: عدد فقرات المتعلم (${learnerId}) في القياس (${phase}) هو ${cleaned.length} وليس ${expectedLength}`,
        "ITEM_COUNT_MISMATCH",
      );
    }
    const vec: number[] = [];
    for (const ch of cleaned) {
      if (ch !== "0" && ch !== "1") {
        throw new DiagValidationError(
          `INVALID_ITEM_SCORE: قيمة فقرة غير ثنائية (${ch}) للمتعلم (${learnerId})`,
          "INVALID_ITEM_SCORE",
        );
      }
      vec.push(ch === "1" ? 1 : 0);
    }
    return vec;
  }

  if (Array.isArray(raw)) {
    if (raw.length !== expectedLength) {
      throw new DiagValidationError(
        `ITEM_COUNT_MISMATCH: عدد فقرات المتعلم (${learnerId}) في القياس (${phase}) هو ${raw.length} وليس ${expectedLength}`,
        "ITEM_COUNT_MISMATCH",
      );
    }
    return raw.map(val => {
      if (val !== 0 && val !== 1) {
        throw new DiagValidationError(
          `INVALID_ITEM_SCORE: قيمة فقرة غير صالحة (${String(val)}) للمتعلم (${learnerId})`,
          "INVALID_ITEM_SCORE",
        );
      }
      return val;
    });
  }

  throw new DiagValidationError(`تنسيق إجابات الفقرات غير صالح للمتعلم (${learnerId})`, "INVALID_ITEM_SCORE");
}

/**
 * Mode A (totals-only): Computes overall pre/post mastery from totals ONLY,
 * and STRICTLY abstains from any skill-level claim (`skillDiagnosisAbstained: true`, `skillClaims: []`).
 */
export function analyzeTotalsOnlyMastery(input: {
  learners: Array<{ learnerId: string; preTotal?: unknown; postTotal?: unknown }>;
  scaleMax: number;
  overallThreshold: number;
}): TotalsOnlyMasteryResult {
  if (!Number.isFinite(input.scaleMax) || input.scaleMax <= 0) {
    throw new DiagValidationError("الدرجة العظمى يجب أن تكون أكبر من صفر");
  }
  if (!Number.isFinite(input.overallThreshold) || input.overallThreshold < 0 || input.overallThreshold > input.scaleMax) {
    throw new DiagValidationError("عتبة الإتقان الكلية خارج نطاق السلم المعتمد");
  }

  const seen = new Set<string>();
  const excluded: Array<{ learnerId: string; reason: string }> = [];
  let validPairs = 0;
  let preMasteredCount = 0;
  let postMasteredCount = 0;

  for (const row of input.learners) {
    const learnerId = row.learnerId.trim();
    if (!learnerId) {
      throw new DiagValidationError("معرّف المتعلم مطلوب لكل صف", "MISSING_LEARNER_ID");
    }
    const key = normalizeStudentCodeKey(learnerId);
    if (seen.has(key)) {
      throw new DiagValidationError(`DUPLICATE_STUDENT_CODE: رمز المتعلم مكرر (${learnerId})`, "DUPLICATE_STUDENT_CODE");
    }
    seen.add(key);

    const preCls = classifyScoreToken(row.preTotal, input.scaleMax);
    const postCls = classifyScoreToken(row.postTotal, input.scaleMax);
    if (preCls.kind === "invalid") {
      throw new DiagValidationError(`المتعلم ${learnerId} (القبلي): ${preCls.reason}`, "INVALID_SCORE");
    }
    if (postCls.kind === "invalid") {
      throw new DiagValidationError(`المتعلم ${learnerId} (البعدي): ${postCls.reason}`, "INVALID_SCORE");
    }
    if (preCls.kind !== "valid" || postCls.kind !== "valid") {
      excluded.push({ learnerId, reason: "سجل غير مقترن (غياب أو إعفاء أو نقص في أحد القياسين)" });
      continue;
    }

    validPairs += 1;
    if (preCls.value >= input.overallThreshold) preMasteredCount += 1;
    if (postCls.value >= input.overallThreshold) postMasteredCount += 1;
  }

  if (validPairs === 0) {
    return {
      mode: "totals_only",
      validPairs: 0,
      excludedCount: excluded.length,
      excluded,
      preMasteredCount: 0,
      preMasteredPct: null,
      postMasteredCount: 0,
      postMasteredPct: null,
      deltaPercentagePoints: null,
      comparisonStatus: "تعذرت المقارنة",
      skillDiagnosisAbstained: true,
      skillAbstentionReasonAr: "لا يمكن استنتاج إتقان المهارات الفرعية من الدرجات الكلية فقط؛ يلزم رفع نتائج الفقرات وخريطة ربط الأسئلة بالمهارات.",
      skillClaims: [],
    };
  }

  const prePctExact = (preMasteredCount * 100) / validPairs;
  const postPctExact = (postMasteredCount * 100) / validPairs;
  const deltaExact = postPctExact - prePctExact;
  const deltaRounded = round2(deltaExact);

  return {
    mode: "totals_only",
    validPairs,
    excludedCount: excluded.length,
    excluded,
    preMasteredCount,
    preMasteredPct: round2(prePctExact),
    postMasteredCount,
    postMasteredPct: round2(postPctExact),
    deltaPercentagePoints: deltaRounded,
    comparisonStatus: deltaRounded > 0 ? "تحسّن" : deltaRounded < 0 ? "تراجع" : "ثبات",
    skillDiagnosisAbstained: true,
    skillAbstentionReasonAr: "لا يمكن استنتاج إتقان المهارات الفرعية من الدرجات الكلية فقط؛ يلزم رفع نتائج الفقرات وخريطة ربط الأسئلة بالمهارات.",
    skillClaims: [],
  };
}

/**
 * Mode B (item-level + verified question-to-skill map):
 * - Rejects duplicated question mappings, out-of-range or missing question mappings
 * - Rejects conflicting declared totals vs item sums
 * - Rejects duplicate learner IDs and unmatched records (unless `allowPartialExclusion: true`)
 * - Computes exact unrounded percentage-point deltas before rounding to 2 decimal places.
 */
export function analyzeItemLevelSkillMastery(input: {
  learners: ItemLevelLearnerInput[];
  itemCount: number;
  overallThreshold: number;
  skillMap: SkillQuestionMapping[];
  allowPartialExclusion?: boolean;
}): ItemLevelMasteryResult {
  if (!Number.isInteger(input.itemCount) || input.itemCount <= 0) {
    throw new DiagValidationError("عدد الفقرات يجب أن يكون عددًا صحيحًا موجبًا", "INVALID_ITEM_COUNT");
  }
  if (!Number.isFinite(input.overallThreshold) || input.overallThreshold < 0 || input.overallThreshold > input.itemCount) {
    throw new DiagValidationError("عتبة الإتقان الكلية خارج نطاق عدد الفقرات", "INVALID_THRESHOLD");
  }
  if (!Array.isArray(input.skillMap) || input.skillMap.length === 0) {
    throw new DiagValidationError("خريطة ربط الفقرات بالمهارات مطلوبة للتشخيص المهاري", "MISSING_SKILL_MAP");
  }

  // Validate question-to-skill mapping completeness & non-duplication
  const mappedQuestions = new Map<number, string>();
  const seenSkillIds = new Set<string>();
  for (const sk of input.skillMap) {
    const skillId = sk.skillId.trim();
    if (!skillId) {
      throw new DiagValidationError("معرّف المهارة فارغ في خريطة المهارات", "INVALID_SKILL_MAP");
    }
    if (seenSkillIds.has(skillId)) {
      throw new DiagValidationError(`DUPLICATE_SKILL_ID: المهارة (${skillId}) مكررة في الخريطة`, "DUPLICATE_SKILL_ID");
    }
    seenSkillIds.add(skillId);
    if (!Array.isArray(sk.questionNumbers) || sk.questionNumbers.length === 0) {
      throw new DiagValidationError(`المهارة (${skillId}) لا تحتوي على أي فقرات مرتبطة`, "INVALID_SKILL_MAP");
    }
    if (!Number.isFinite(sk.masteryThreshold) || sk.masteryThreshold < 0 || sk.masteryThreshold > sk.questionNumbers.length) {
      throw new DiagValidationError(`عتبة إتقان المهارة (${skillId}) خارج نطاق عدد فقراتها`, "INVALID_THRESHOLD");
    }
    for (const qNum of sk.questionNumbers) {
      if (!Number.isInteger(qNum) || qNum < 1 || qNum > input.itemCount) {
        throw new DiagValidationError(
          `QUESTION_OUT_OF_RANGE: رقم الفقرة (${qNum}) خارج النطاق (1 إلى ${input.itemCount})`,
          "QUESTION_OUT_OF_RANGE",
        );
      }
      if (mappedQuestions.has(qNum)) {
        throw new DiagValidationError(
          `DUPLICATE_QUESTION_MAPPING: الفقرة رقم (${qNum}) مرتبطة بأكثر من مهارة (${mappedQuestions.get(qNum)} و ${skillId})`,
          "DUPLICATE_QUESTION_MAPPING",
        );
      }
      mappedQuestions.set(qNum, skillId);
    }
  }

  const missingQuestions: number[] = [];
  for (let q = 1; q <= input.itemCount; q += 1) {
    if (!mappedQuestions.has(q)) missingQuestions.push(q);
  }
  if (missingQuestions.length > 0) {
    throw new DiagValidationError(
      `MISSING_QUESTION_MAPPING: توجد فقرات غير مربوطة بأي مهارة: (${missingQuestions.join(", ")})`,
      "MISSING_QUESTION_MAPPING",
    );
  }

  const seenLearners = new Set<string>();
  const excluded: Array<{ learnerId: string; reason: string }> = [];
  let validPairs = 0;
  let preMasteredCount = 0;
  let postMasteredCount = 0;

  const skillCounters = new Map<string, { mastered: number; below: string[] }>();
  for (const sk of input.skillMap) {
    skillCounters.set(sk.skillId.trim(), { mastered: 0, below: [] });
  }

  for (const learner of input.learners) {
    const learnerId = learner.learnerId.trim();
    if (!learnerId) {
      throw new DiagValidationError("معرّف المتعلم مطلوب لكل صف", "MISSING_LEARNER_ID");
    }
    const key = normalizeStudentCodeKey(learnerId);
    if (seenLearners.has(key)) {
      throw new DiagValidationError(`DUPLICATE_STUDENT_CODE: رمز المتعلم مكرر (${learnerId})`, "DUPLICATE_STUDENT_CODE");
    }
    seenLearners.add(key);

    const preVec = parseBinaryItemVector(learner.preItems, input.itemCount, learnerId, "pre");
    const postVec = parseBinaryItemVector(learner.postItems, input.itemCount, learnerId, "post");

    if (!preVec || !postVec) {
      if (input.allowPartialExclusion) {
        excluded.push({ learnerId, reason: "سجل غير مقترن — نقص في فقرات القبلي أو البعدي" });
        continue;
      }
      throw new DiagValidationError(
        `UNMATCHED_LEARNER_RECORD: المتعلم (${learnerId}) يفتقر إلى بيانات فقرات القبلي أو البعدي`,
        "UNMATCHED_LEARNER_RECORD",
      );
    }

    const preSum = preVec.reduce((acc, v) => acc + v, 0);
    const postSum = postVec.reduce((acc, v) => acc + v, 0);

    if (learner.preTotal !== undefined && learner.preTotal !== null && learner.preTotal !== preSum) {
      throw new DiagValidationError(
        `CONFLICTING_TOTAL: مجموع فقرات القبلي (${preSum}) للمتعلم (${learnerId}) لا يطابق الدرجة الكلية المُعلنة (${learner.preTotal})`,
        "CONFLICTING_TOTAL",
      );
    }
    if (learner.postTotal !== undefined && learner.postTotal !== null && learner.postTotal !== postSum) {
      throw new DiagValidationError(
        `CONFLICTING_TOTAL: مجموع فقرات البعدي (${postSum}) للمتعلم (${learnerId}) لا يطابق الدرجة الكلية المُعلنة (${learner.postTotal})`,
        "CONFLICTING_TOTAL",
      );
    }

    validPairs += 1;
    if (preSum >= input.overallThreshold) preMasteredCount += 1;
    if (postSum >= input.overallThreshold) postMasteredCount += 1;

    for (const sk of input.skillMap) {
      const sid = sk.skillId.trim();
      const counter = skillCounters.get(sid)!;
      const skillScore = sk.questionNumbers.reduce((acc, qNum) => acc + postVec[qNum - 1]!, 0);
      if (skillScore >= sk.masteryThreshold) {
        counter.mastered += 1;
      } else {
        counter.below.push(learnerId);
      }
    }
  }

  const skills: Record<string, SkillMasterySummary> = {};
  for (const sk of input.skillMap) {
    const sid = sk.skillId.trim();
    const counter = skillCounters.get(sid)!;
    const sortedBelow = [...counter.below].sort();
    skills[sid] = {
      skillId: sid,
      skillName: sk.skillName?.trim() || sid,
      itemCount: sk.questionNumbers.length,
      masteryThreshold: sk.masteryThreshold,
      postMasteredCount: counter.mastered,
      postMasteredPct: validPairs > 0 ? round2((counter.mastered * 100) / validPairs) : 0,
      belowThresholdIds: sortedBelow,
    };
  }

  const skillAEntry = skills.skillA ?? skills.A;
  const skillBEntry = skills.skillB ?? skills.B;

  if (validPairs === 0) {
    return {
      mode: "item_level",
      itemCount: input.itemCount,
      overallThreshold: input.overallThreshold,
      validPairs: 0,
      excludedCount: excluded.length,
      excluded,
      preMasteredCount: 0,
      preMasteredPct: null,
      postMasteredCount: 0,
      postMasteredPct: null,
      deltaPercentagePoints: null,
      comparisonStatus: "تعذرت المقارنة",
      skillDiagnosisAbstained: false,
      skills,
      ...(skillAEntry ? { skillA: { postMasteredCount: skillAEntry.postMasteredCount, belowThresholdIds: skillAEntry.belowThresholdIds } } : {}),
      ...(skillBEntry ? { skillB: { postMasteredCount: skillBEntry.postMasteredCount, belowThresholdIds: skillBEntry.belowThresholdIds } } : {}),
    };
  }

  const prePctExact = (preMasteredCount * 100) / validPairs;
  const postPctExact = (postMasteredCount * 100) / validPairs;
  const deltaRounded = round2(postPctExact - prePctExact);

  return {
    mode: "item_level",
    itemCount: input.itemCount,
    overallThreshold: input.overallThreshold,
    validPairs,
    excludedCount: excluded.length,
    excluded,
    preMasteredCount,
    preMasteredPct: round2(prePctExact),
    postMasteredCount,
    postMasteredPct: round2(postPctExact),
    deltaPercentagePoints: deltaRounded,
    comparisonStatus: deltaRounded > 0 ? "تحسّن" : deltaRounded < 0 ? "تراجع" : "ثبات",
    skillDiagnosisAbstained: false,
    skills,
    ...(skillAEntry ? { skillA: { postMasteredCount: skillAEntry.postMasteredCount, belowThresholdIds: skillAEntry.belowThresholdIds } } : {}),
    ...(skillBEntry ? { skillB: { postMasteredCount: skillBEntry.postMasteredCount, belowThresholdIds: skillBEntry.belowThresholdIds } } : {}),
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

export type CertBatchDetectedColumns = {
  hasHeader: boolean;
  headers: string[];
  nameColumn: number | null;
  titleColumn: number | null;
  dateColumn: number | null;
  roleColumn: number | null;
};

export type CertBatchPreflightResult = {
  canIssue: boolean;
  valid: boolean;
  blocked: boolean;
  totalRows: number;
  cleanCount: number;
  blankCount: number;
  blankRows: number;
  missingTitleCount: number;
  duplicateCount: number;
  duplicateRows: number;
  formulaInjectionCount: number;
  detectedColumns: CertBatchDetectedColumns;
  errors: Array<{ rowNumber: number; reason: string }>;
  cleanRows: CertBatchCleanRow[];
};

const FORMULA_INJECTION_REGEX = /^[\s]*[=+\-@\t\r]/;
const BARE_DATE_ONLY_REGEX = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/;

const CERT_NAME_HEADERS = new Set(["name", "recipientname", "recipient", "الاسم", "اسم المستلم", "المستلم"]);
const CERT_TITLE_HEADERS = new Set(["title", "certtitle", "certificatetitle", "certificate_title", "العنوان", "عنوان الشهادة", "الشهادة"]);
const CERT_DATE_HEADERS = new Set(["date", "issueddate", "issue_date", "التاريخ", "تاريخ الإصدار"]);
const CERT_ROLE_HEADERS = new Set(["role", "الصفة", "الدور", "المسمى"]);

export function preflightCertificateBatch(input: {
  rows?: CertBatchInputRow[];
  csvContent?: string;
}): CertBatchPreflightResult {
  const errors: Array<{ rowNumber: number; reason: string }> = [];
  let rawRows: CertBatchInputRow[] = [];
  let detectedColumns: CertBatchDetectedColumns = {
    hasHeader: false,
    headers: [],
    nameColumn: 0,
    titleColumn: 1,
    dateColumn: 2,
    roleColumn: 3,
  };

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
        missingTitleCount: 0,
        duplicateCount: 0,
        duplicateRows: 0,
        formulaInjectionCount: 0,
        detectedColumns: {
          hasHeader: false,
          headers: [],
          nameColumn: null,
          titleColumn: null,
          dateColumn: null,
          roleColumn: null,
        },
        errors: [{ rowNumber: 1, reason: "الملف فارغ ولا يحتوي على أسماء مستلمين" }],
        cleanRows: [],
      };
    }

    const firstRow = matrix[0]!.map(c => normalizeArabicScoreText(c).toLowerCase());
    const looksLikeHeader = firstRow.some(
      h =>
        CERT_NAME_HEADERS.has(h) ||
        CERT_TITLE_HEADERS.has(h) ||
        CERT_DATE_HEADERS.has(h) ||
        CERT_ROLE_HEADERS.has(h),
    );

    let nameIdx = 0;
    let titleIdx = 1;
    let dateIdx = 2;
    let roleIdx = 3;
    let startIdx = 0;

    if (looksLikeHeader) {
      startIdx = 1;
      // CRITICAL (C01/A47): Never leave positional defaults when header exists — unmapped columns stay -1!
      nameIdx = firstRow.findIndex(h => CERT_NAME_HEADERS.has(h));
      titleIdx = firstRow.findIndex(h => CERT_TITLE_HEADERS.has(h));
      dateIdx = firstRow.findIndex(h => CERT_DATE_HEADERS.has(h));
      roleIdx = firstRow.findIndex(h => CERT_ROLE_HEADERS.has(h));

      detectedColumns = {
        hasHeader: true,
        headers: matrix[0]!,
        nameColumn: nameIdx >= 0 ? nameIdx : null,
        titleColumn: titleIdx >= 0 ? titleIdx : null,
        dateColumn: dateIdx >= 0 ? dateIdx : null,
        roleColumn: roleIdx >= 0 ? roleIdx : null,
      };

      const headerErrors: Array<{ rowNumber: number; reason: string }> = [];
      if (nameIdx < 0) {
        headerErrors.push({ rowNumber: 1, reason: "عمود الاسم (name / الاسم) مفقود في الترويسة" });
      }
      if (titleIdx < 0) {
        headerErrors.push({
          rowNumber: 1,
          reason: "عمود عنوان الشهادة (title / العنوان) مفقود في الترويسة — لا يمكن اعتماد التاريخ أو عمود آخر كعنوان للشهادة",
        });
      }
      if (headerErrors.length > 0) {
        return {
          canIssue: false,
          valid: false,
          blocked: true,
          totalRows: Math.max(0, matrix.length - 1),
          cleanCount: 0,
          blankCount: 0,
          blankRows: 0,
          missingTitleCount: titleIdx < 0 ? Math.max(0, matrix.length - 1) : 0,
          duplicateCount: 0,
          duplicateRows: 0,
          formulaInjectionCount: 0,
          detectedColumns,
          errors: headerErrors,
          cleanRows: [],
        };
      }
    } else {
      detectedColumns = {
        hasHeader: false,
        headers: [],
        nameColumn: 0,
        titleColumn: 1,
        dateColumn: 2,
        roleColumn: 3,
      };
    }

    const dataRows = matrix.slice(startIdx);
    if (dataRows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = dataRows.map(cells => ({
      name: nameIdx >= 0 ? (cells[nameIdx] ?? "") : "",
      title: titleIdx >= 0 ? (cells[titleIdx] ?? "") : "",
      date: dateIdx >= 0 ? (cells[dateIdx] ?? "") : "",
      role: roleIdx >= 0 ? (cells[roleIdx] ?? "") : "",
    }));
  } else if (Array.isArray(input.rows)) {
    if (input.rows.length > MAX_DIAG_ROWS) {
      throw new DiagPayloadTooLargeError();
    }
    rawRows = input.rows;
  }

  let blankCount = 0;
  let missingTitleCount = 0;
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

    if (!rawTitle) {
      missingTitleCount += 1;
      errors.push({ rowNumber: rowNum, reason: "عنوان الشهادة فارغ — يلزم تحديد عنوان الشهادة قبل الإصدار" });
      continue;
    }

    const normalizedTitleForDateCheck = normalizeArabicNumerals(rawTitle);
    if (BARE_DATE_ONLY_REGEX.test(normalizedTitleForDateCheck)) {
      missingTitleCount += 1;
      errors.push({
        rowNumber: rowNum,
        reason: `قيمة عنوان الشهادة (${rawTitle}) تبدو كتاريخ وليست عنوان شهادة صالحًا — تحقق من ترتيب الأعمدة`,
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
      title: rawTitle,
      date: rawDate || new Date().toISOString().slice(0, 10),
      ...(rawRole ? { role: rawRole } : {}),
    });
  }

  const totalRows = rawRows.length;
  const canIssue =
    totalRows > 0 &&
    blankCount === 0 &&
    missingTitleCount === 0 &&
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
    missingTitleCount,
    duplicateCount,
    duplicateRows: duplicateCount,
    formulaInjectionCount,
    detectedColumns,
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
  const preMean = typeof raw.preMean === "number" ? raw.preMean : null;
  const postMean = typeof raw.postMean === "number" ? raw.postMean : null;
  const delta =
    typeof raw.delta === "number"
      ? raw.delta
      : preMean !== null && postMean !== null && pairedCount > 0
        ? round2(postMean - preMean)
        : null;

  const summaryLine =
    pairedCount === 0 || preMean === null || postMean === null || delta === null
      ? "تعذرت المقارنة (لا توجد حالات مقترنة) · المتوسط القبلي: غير متاح · المتوسط البعدي: غير متاح · الفرق: غير متاح"
      : `المتوسط القبلي: ${preMean} · المتوسط البعدي: ${postMean} · الفرق: ${delta >= 0 ? `+${delta}` : delta}`;

  const sections = Array.isArray(raw.sections)
    ? (raw.sections as ModuleRecordFrozenSnapshot["sections"])
    : [
        {
          title: "نتائج القياس المقترن (DIAG-PAIR)",
          paragraphs: [
            `عدد المقترنين: ${pairedCount} · المستبعدون: ${excludedCount}`,
            summaryLine,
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

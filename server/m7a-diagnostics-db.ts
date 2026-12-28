import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { isAssignmentWritableNow } from "./assignment-db";
import {
  assets,
  memberships,
  organizations,
  outputs,
  reviews,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import {
  certBatches,
  certItems,
  diagnosticPairEntries,
  diagnosticPairs,
  examSpecs,
  schoolModuleRecords,
  workAssignments,
} from "../drizzle/school-modules";
import {
  aggregateExamPoints,
  SAUDI_NAT_RATE_LABEL_AR,
  SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE,
} from "../shared/exam-logic";
import {
  analyzeDiagnosticPair,
  compareDiagnosticCohorts,
  computeDiagPlanTracks,
  DiagPayloadTooLargeError,
  DiagValidationError,
  EXAM_GUIDE_2025_NOTICE,
  MAX_DIAG_ROWS,
  NAFS_MISSING_BASELINE_LABEL,
  parseGradeScores,
  preflightCertificateBatch,
  validateAndBuildExamSpec,
  validateNafsSeriesAndBounds,
  type CertBatchInputRow,
  type DiagPairAnalysisResult,
  type DiagPairRawRow,
  type DiagPlanStudentTrack,
  type ExamSpecQuestionInput,
  type ExamSpecSkillInput,
} from "../shared/m7a-diagnostics-contracts";
import { getRolePack } from "../shared/role-pack-registry";
import {
  parseRiyadhEndOfDay,
  toRiyadhIsoDate,
} from "../shared/saudi-calendar-2026";
import {
  SCHOOL_MODULE_METADATA,
  type ModuleRecordFrozenSnapshot,
  type RoleDiscoveryItem,
} from "../shared/school-modules-contracts";
import { ResourceLimitError } from "./bounded-work";
import { getDb } from "./db";
import { registerRoleDiscoveryProvider } from "./role-discovery-service";
import {
  assertOrgAssignmentExistsInTx,
  freezeModuleRecordVersionInTx,
  requireActiveOrgMemberInTx,
  sanitizeReportIdentity,
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
  type DbTransaction,
} from "./school-modules-db";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { exportStructuredXlsx } from "./xlsx-exporter";

function rethrowDiagError(error: unknown): never {
  if (error instanceof DiagPayloadTooLargeError) {
    throw new ResourceLimitError(error.message, 413);
  }
  if (error instanceof DiagValidationError) {
    throw new SchoolModuleValidationError(error.message);
  }
  throw error;
}

/**
 * Safely parses an optional dueDate string in explicit Asia/Riyadh (UTC+3) timezone.
 * Prevents Invalid Date MySQL crashes and UTC midnight drift.
 */
export function parseOptionalRiyadhDueDate(rawDueDate?: string | null): Date | null {
  if (rawDueDate === undefined || rawDueDate === null) return null;
  const trimmed = rawDueDate.trim();
  if (!trimmed) return null;
  const parsed = parseRiyadhEndOfDay(trimmed);
  if (!parsed) {
    throw new SchoolModuleValidationError(
      `INVALID_DUE_DATE: تاريخ الاستحقاق غير صالح ("${trimmed}")؛ استخدم الصيغة YYYY-MM-DD`,
    );
  }
  return parsed;
}

/**
 * Resolves the canonical public origin for QR verification links (X007).
 * Rejects synthetic `.local` hostnames and falls back to the canonical SERS origin.
 */
export function resolvePublicOutputOrigin(): string {
  const candidates = [process.env.APP_PUBLIC_ORIGIN, process.env.PUBLIC_APP_URL];
  for (const raw of candidates) {
    if (!raw || !raw.trim()) continue;
    try {
      const parsed = new URL(raw.trim());
      const host = parsed.hostname.toLowerCase();
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        host !== "sers.local" &&
        !host.endsWith(".local")
      ) {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed env values and fall back safely
    }
  }
  return "https://sers.edu.sa";
}

async function hasAcademicRoleInTx(
  tx: DbTransaction,
  userId: number,
  organizationId: number,
): Promise<boolean> {
  const rows = await tx
    .select({
      rolePackId: workAssignments.rolePackId,
      status: workAssignments.status,
      startsAt: workAssignments.startsAt,
      endsAt: workAssignments.endsAt,
    })
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, userId),
        eq(workAssignments.status, "active"),
      ),
    );
  const now = new Date();
  return rows.some(
    r =>
      isAssignmentWritableNow({ status: "active", startsAt: r.startsAt, endsAt: r.endsAt }, now) &&
      (r.rolePackId === "deputy-academic" ||
        r.rolePackId === "principal" ||
        r.rolePackId === "reviewer-supervisor" ||
        r.rolePackId === "reviewer-internal"),
  );
}

// ===========================================================================
// 1. DIAG-PAIR — Pre/Post Paired Measurement & Program40 Scoring (LOG-20)
// ===========================================================================

export const DEFAULT_REMEDIAL_THRESHOLD_PERCENT = 60 as const;
export const DEFAULT_ENRICHMENT_THRESHOLD_PERCENT = 90 as const;

export type DiagnosticScoringMode = "standard" | "program40";

export type SpecialExclusionKind =
  | "absent_feminine"
  | "absent_masculine"
  | "withdrawn_feminine"
  | "withdrawn_masculine"
  | "exempt_feminine"
  | "exempt_masculine";

export type DiagnosticExclusionBreakdown = {
  absentCount: number;
  withdrawnCount: number;
  exemptCount: number;
  missingCount: number;
};

export type RemedialFlaggedStudent = {
  studentCode: string;
  preScore: number;
  postScore: number;
  prePercent: number;
  postPercent: number;
  scaleMax: number;
  thresholdPercent: number;
  reasonAr: string;
};

export type D007EvidenceCaptureSuggestion = {
  sourceModuleCode: string;
  sourceRecordId: number;
  requiresEducatorConfirmation: true;
  autoMutatesOfficialStandards: false;
  suggestedCriterionKeys: string[];
  suggestedEtecIndicators: string[];
  summaryAr: string;
};

const INVISIBLE_TOKEN_RE = /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const ARABIC_DIGITS_STR = "٠١٢٣٤٥٦٧٨٩";

function cleanDiagRawString(raw: string): string {
  return raw
    .replace(INVISIBLE_TOKEN_RE, "")
    .normalize("NFKC")
    .replace(/[٠-٩]/g, ch => String(ARABIC_DIGITS_STR.indexOf(ch)))
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, "")
    .trim();
}

const FEMININE_ABSENT_TOKENS = new Set([
  "غائبة",
  "غائبه",
  "غائبة قبلي",
  "غائبة بعدي",
  "غائبه قبلي",
  "غائبه بعدي",
]);

const MASCULINE_ABSENT_TOKENS = new Set([
  "absent",
  "abs",
  "غائب",
  "غ",
  "غائب قبلي",
  "غائب بعدي",
  "absent_pre",
  "absent_post",
]);

const FEMININE_WITHDRAWN_TOKENS = new Set([
  "منسحبة",
  "منسحبه",
  "منقطعة",
  "منقطعه",
]);

const MASCULINE_WITHDRAWN_TOKENS = new Set([
  "منسحب",
  "منقطع",
  "withdrawn",
]);

const FEMININE_EXEMPT_TOKENS = new Set([
  "معفاة",
  "معفاه",
  "معفية",
  "معفيه",
  "معفاة طبيا",
  "معفاة طبياً",
  "معفاه طبيا",
  "معفية طبيا",
]);

const MASCULINE_EXEMPT_TOKENS = new Set([
  "exempt",
  "excused",
  "معفى",
  "معفي",
  "إعفاء",
  "اعفاء",
  "معفى طبيا",
  "معفى طبياً",
  "معفي طبيا",
  "excluded_medical_exemption",
]);

/**
 * Normalizes Arabic feminine/masculine status tokens (`غائبة`, `منسحبة`, `معفاة`)
 * and Arabic decimal commas (`٥،٥`) into contract-safe tokens while recording the
 * exact original category so denominator averages and mastery math remain uncorrupted.
 */
export function normalizeDiagnosticScoreToken(raw: unknown): {
  contractToken: unknown;
  originalRaw: string | null;
  category: SpecialExclusionKind | null;
} {
  if (raw === null || raw === undefined || typeof raw === "number") {
    return {
      contractToken: raw,
      originalRaw: raw === null || raw === undefined ? null : String(raw),
      category: null,
    };
  }
  const originalRaw = String(raw).trim();
  const cleaned = cleanDiagRawString(originalRaw);
  const lower = cleaned.toLowerCase();

  if (FEMININE_ABSENT_TOKENS.has(lower)) {
    return { contractToken: "غائب", originalRaw, category: "absent_feminine" };
  }
  if (MASCULINE_ABSENT_TOKENS.has(lower)) {
    return { contractToken: "غائب", originalRaw, category: "absent_masculine" };
  }
  if (FEMININE_WITHDRAWN_TOKENS.has(lower)) {
    return { contractToken: "منسحب", originalRaw, category: "withdrawn_feminine" };
  }
  if (MASCULINE_WITHDRAWN_TOKENS.has(lower)) {
    return { contractToken: "منسحب", originalRaw, category: "withdrawn_masculine" };
  }
  if (FEMININE_EXEMPT_TOKENS.has(lower)) {
    return { contractToken: "معفى", originalRaw, category: "exempt_feminine" };
  }
  if (MASCULINE_EXEMPT_TOKENS.has(lower)) {
    return { contractToken: "معفى", originalRaw, category: "exempt_masculine" };
  }

  // Handle Arabic comma decimal inside standalone cell (e.g. "٥،٥" -> "5.5")
  const arabicCommaDecimal = /^([+-]?\d+)،(\d+)$/.exec(cleaned);
  if (arabicCommaDecimal) {
    return {
      contractToken: `${arabicCommaDecimal[1]}.${arabicCommaDecimal[2]}`,
      originalRaw,
      category: null,
    };
  }

  return { contractToken: raw, originalRaw: originalRaw || null, category: null };
}

function buildSpecificExclusionReason(
  category: SpecialExclusionKind | null,
  phase: "pre" | "post",
  fallbackReason: string,
): string {
  const phaseAr = phase === "pre" ? "القبلي" : "البعدي";
  switch (category) {
    case "absent_feminine":
      return `غائبة في القياس ${phaseAr} — مستبعدة من متوسط الاقتران`;
    case "withdrawn_feminine":
      return `منسحبة في القياس ${phaseAr} — مستبعدة من متوسط الاقتران`;
    case "withdrawn_masculine":
      return `منسحب في القياس ${phaseAr} — مستبعد من متوسط الاقتران`;
    case "exempt_feminine":
      return `معفاة في القياس ${phaseAr} — مستبعدة من متوسط الاقتران`;
    case "exempt_masculine":
      return `معفى في القياس ${phaseAr} — مستبعد من متوسط الاقتران`;
    default:
      return fallbackReason;
  }
}

function parseFlexibleCsvMatrix(csvContent: string): { matrix: string[][]; delimiter: "," | ";" } {
  const cleaned = csvContent.replace(/^\uFEFF/, "");
  const firstLine = cleaned.split(/\r?\n/).find(l => l.trim().length > 0) ?? "";
  let inQuotes = false;
  let commaCount = 0;
  let semiCount = 0;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i]!;
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch === ",") commaCount += 1;
    else if (!inQuotes && ch === ";") semiCount += 1;
  }
  const delimiter: "," | ";" = semiCount > 0 && commaCount === 0 ? ";" : ",";

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  inQuotes = false;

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
    if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = "";
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") i += 1;
      currentRow.push(currentCell.trim());
      if (currentRow.some(cell => cell.length > 0)) {
        rows.push(currentRow);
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
  return { matrix: rows, delimiter };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export type Program40AttainmentResult = {
  scaleMax: number;
  pairedCount: number;
  preMean: number;
  postMean: number;
  delta: number;
  comparisonStatus: "تحسّن" | "تراجع" | "ثبات";
  attainmentPercent: number;
  goalAttained: boolean;
  regressedFromBaseline: boolean;
  attainmentStatusAr: string;
};

/**
 * Computes goal attainment for `program40` / paired aggregate targets cleanly:
 * - Fixes the zero-gap denominator bug (`baseline === target` with `post < target`, e.g. `18/18 -> 12`):
 *   NEVER awards `100%` on a regression! Returns negative shortfall percentage (`-33.3%`),
 *   `goalAttained: false`, `regressedFromBaseline: true`, and `comparisonStatus: "تراجع"`.
 * - Rejects `target < baseline` on positive-direction KPIs (`TARGET_BELOW_BASELINE`).
 */
export function computeProgram40Attainment(input: {
  baseline: { passed: number; total: number };
  target: { passed: number; total: number };
  postMeasure: { passed: number; total: number };
  lowerIsBetter?: boolean;
}): Program40AttainmentResult {
  const { baseline, target, postMeasure, lowerIsBetter = false } = input;
  if (
    !Number.isFinite(baseline.total) ||
    !Number.isFinite(target.total) ||
    !Number.isFinite(postMeasure.total) ||
    !Number.isFinite(baseline.passed) ||
    !Number.isFinite(target.passed) ||
    !Number.isFinite(postMeasure.passed) ||
    baseline.total <= 0 ||
    target.total <= 0 ||
    postMeasure.total <= 0 ||
    baseline.passed < 0 ||
    target.passed < 0 ||
    postMeasure.passed < 0 ||
    baseline.passed > baseline.total ||
    target.passed > target.total ||
    postMeasure.passed > postMeasure.total
  ) {
    throw new SchoolModuleValidationError(
      "SCALE_MISMATCH: قيم القياس القبلي والمستهدف والبعدي غير متسقة مع المقام",
    );
  }
  if (baseline.total !== target.total || baseline.total !== postMeasure.total) {
    throw new SchoolModuleValidationError(
      `COHORT_MISMATCH: عدم تطابق عدد العينة (${baseline.total} قبلي / ${target.total} مستهدف / ${postMeasure.total} بعدي)`,
    );
  }

  if (!lowerIsBetter && target.passed < baseline.passed) {
    throw new SchoolModuleValidationError(
      `TARGET_BELOW_BASELINE: المستهدف (${target.passed}) لا يمكن أن يكون أقل من خط الأساس (${baseline.passed})`,
    );
  }
  if (lowerIsBetter && target.passed > baseline.passed) {
    throw new SchoolModuleValidationError(
      `TARGET_ABOVE_BASELINE: المستهدف (${target.passed}) لا يمكن أن يتجاوز خط الأساس (${baseline.passed}) في مؤشر تنازلي`,
    );
  }

  const rawDelta = postMeasure.passed - baseline.passed;
  const effectiveDelta = lowerIsBetter ? -rawDelta : rawDelta;
  const comparisonStatus: "تحسّن" | "تراجع" | "ثبات" =
    effectiveDelta > 0 ? "تحسّن" : effectiveDelta < 0 ? "تراجع" : "ثبات";

  const denom = lowerIsBetter
    ? baseline.passed - target.passed
    : target.passed - baseline.passed;

  let attainmentPercent: number;
  let goalAttained: boolean;
  let regressedFromBaseline = effectiveDelta < 0;
  let attainmentStatusAr: string;

  if (denom === 0) {
    if (effectiveDelta >= 0) {
      attainmentPercent = 100;
      goalAttained = true;
      attainmentStatusAr = effectiveDelta > 0 ? "تجاوز المستهدف" : "ثبات عند المستهدف";
    } else {
      // Zero-gap regression (e.g. baseline=18, target=18, post=12 -> delta=-6 -> -33.3%, NEVER 100%!)
      const refBase = Math.max(1, target.passed);
      attainmentPercent = Math.round((effectiveDelta / refBase) * 1000) / 10;
      goalAttained = false;
      regressedFromBaseline = true;
      attainmentStatusAr = "تراجع عن خط الأساس";
    }
  } else {
    attainmentPercent = Math.round((effectiveDelta / denom) * 1000) / 10;
    goalAttained = lowerIsBetter
      ? postMeasure.passed <= target.passed
      : postMeasure.passed >= target.passed;
    attainmentStatusAr = goalAttained
      ? "تحقق المستهدف"
      : regressedFromBaseline
        ? "تراجع عن خط الأساس"
        : "تقدّم جزئي نحو المستهدف";
  }

  return {
    scaleMax: postMeasure.total,
    pairedCount: postMeasure.total,
    preMean: baseline.passed,
    postMean: postMeasure.passed,
    delta: Math.round(rawDelta * 100) / 100,
    comparisonStatus,
    attainmentPercent,
    goalAttained,
    regressedFromBaseline,
    attainmentStatusAr,
  };
}

export type EnhancedDiagPairAnalysisResult = DiagPairAnalysisResult & {
  scaleMax: number;
  scoringMode: DiagnosticScoringMode;
  remedialThresholdPercent: number;
  preMasteryPercent: number | null;
  postMasteryPercent: number | null;
  excludedBreakdown: DiagnosticExclusionBreakdown;
  remedialFlaggedStudents: RemedialFlaggedStudent[];
  remedialRecommended: boolean;
};

/**
 * Enhanced DIAG-PAIR analyzer supporting:
 * - Girls' schools & Arabic status tokens (`غائبة`, `منسحبة`, `معفاة`) cleanly excluded from denominator averages
 * - Semicolon-delimited Saudi Excel CSVs and Arabic decimal commas (`٥،٥`)
 * - `program40` scoring mode (default scaleMax = 40)
 * - Automatic `< 60%` remedial student flagging (strictly over paired students, never absent/withdrawn/exempt)
 */
export function analyzeDiagnosticPairEnhanced(input: {
  scaleMax?: number;
  scoringMode?: DiagnosticScoringMode;
  remedialThresholdPercent?: number;
  csvContent?: string;
  rows?: DiagPairRawRow[];
  rowCount?: number;
}): EnhancedDiagPairAnalysisResult {
  const scoringMode: DiagnosticScoringMode = input.scoringMode ?? "standard";
  const scaleMax = input.scaleMax ?? (scoringMode === "program40" ? 40 : 20);
  const remedialThresholdPercent =
    input.remedialThresholdPercent ?? DEFAULT_REMEDIAL_THRESHOLD_PERCENT;

  const tokenMetaByStudent = new Map<
    string,
    {
      preOriginal: string | null;
      postOriginal: string | null;
      preCategory: SpecialExclusionKind | null;
      postCategory: SpecialExclusionKind | null;
    }
  >();

  let contractRows: DiagPairRawRow[] | undefined = input.rows;
  let contractCsv: string | undefined = input.csvContent;

  if (Array.isArray(input.rows)) {
    contractRows = input.rows.map((row, idx) => {
      const studentCode = (row.studentCode ?? "").trim() || `S-${idx + 1}`;
      const rawPre = row.preScore !== undefined ? row.preScore : row.pre;
      const rawPost = row.postScore !== undefined ? row.postScore : row.post;
      const preNorm = normalizeDiagnosticScoreToken(rawPre);
      const postNorm = normalizeDiagnosticScoreToken(rawPost);
      tokenMetaByStudent.set(studentCode, {
        preOriginal: preNorm.originalRaw,
        postOriginal: postNorm.originalRaw,
        preCategory: preNorm.category,
        postCategory: postNorm.category,
      });
      return {
        studentCode,
        preScore: preNorm.contractToken,
        postScore: postNorm.contractToken,
        note: row.note,
      };
    });
  } else if (typeof input.csvContent === "string") {
    const { matrix } = parseFlexibleCsvMatrix(input.csvContent);
    if (matrix.length > 0) {
      const normalizedLines = matrix.map((cells, rowIdx) => {
        if (cells.length < 3) return cells.map(escapeCsvCell).join(",");
        const studentCode = (cells[0] ?? "").trim() || `S-${rowIdx + 1}`;
        const preNorm = normalizeDiagnosticScoreToken(cells[1]);
        const postNorm = normalizeDiagnosticScoreToken(cells[2]);
        if (preNorm.category || postNorm.category || preNorm.originalRaw !== String(preNorm.contractToken ?? "")) {
          tokenMetaByStudent.set(studentCode, {
            preOriginal: preNorm.originalRaw,
            postOriginal: postNorm.originalRaw,
            preCategory: preNorm.category,
            postCategory: postNorm.category,
          });
        }
        const nextCells = [...cells];
        nextCells[1] = preNorm.contractToken === null || preNorm.contractToken === undefined ? "" : String(preNorm.contractToken);
        nextCells[2] = postNorm.contractToken === null || postNorm.contractToken === undefined ? "" : String(postNorm.contractToken);
        return nextCells.map(escapeCsvCell).join(",");
      });
      contractCsv = normalizedLines.join("\n");
    }
  }

  let base: DiagPairAnalysisResult;
  try {
    base = analyzeDiagnosticPair({
      scaleMax,
      csvContent: contractCsv,
      rows: contractRows,
      rowCount: input.rowCount,
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  const excludedBreakdown: DiagnosticExclusionBreakdown = {
    absentCount: 0,
    withdrawnCount: 0,
    exemptCount: 0,
    missingCount: 0,
  };

  const enhancedRows = base.rows.map(row => {
    const meta = tokenMetaByStudent.get(row.studentCode);
    let exclusionReason = row.exclusionReason;
    if (row.status !== "paired") {
      const isPrePhase =
        row.status === "excluded_absent_pre" ||
        row.status === "excluded_exempt_pre" ||
        row.status === "excluded_missing_pre" ||
        row.status === "excluded_late_entry";
      const phaseCat = isPrePhase ? meta?.preCategory ?? null : meta?.postCategory ?? null;

      if (phaseCat === "withdrawn_feminine" || phaseCat === "withdrawn_masculine") {
        excludedBreakdown.withdrawnCount += 1;
      } else if (
        phaseCat === "exempt_feminine" ||
        phaseCat === "exempt_masculine" ||
        row.status === "excluded_exempt_pre" ||
        row.status === "excluded_exempt_post"
      ) {
        excludedBreakdown.exemptCount += 1;
      } else if (
        phaseCat === "absent_feminine" ||
        phaseCat === "absent_masculine" ||
        row.status === "excluded_absent_pre" ||
        row.status === "excluded_absent_post"
      ) {
        excludedBreakdown.absentCount += 1;
      } else {
        excludedBreakdown.missingCount += 1;
      }

      if (phaseCat) {
        exclusionReason = buildSpecificExclusionReason(
          phaseCat,
          isPrePhase ? "pre" : "post",
          row.exclusionReason ?? "مستبعد من متوسط الاقتران",
        );
      }
    }

    return {
      ...row,
      preRaw: meta?.preOriginal ?? row.preRaw,
      postRaw: meta?.postOriginal ?? row.postRaw,
      exclusionReason,
    };
  });

  const enhancedExcluded = enhancedRows
    .filter(r => r.status !== "paired")
    .map(r => ({
      studentCode: r.studentCode,
      reason: r.exclusionReason ?? "مستبعد من متوسط الاقتران",
      status: r.status,
    }));

  // Compute mastery % and automatic < 60% remedial flagging STRICTLY on paired denominator!
  const pairedRows = enhancedRows.filter(
    r => r.status === "paired" && r.preScore !== null && r.postScore !== null,
  );
  let preMasteredCount = 0;
  let postMasteredCount = 0;
  const remedialFlaggedStudents: RemedialFlaggedStudent[] = [];

  for (const row of pairedRows) {
    const prePercent = Math.round((row.preScore! / scaleMax) * 10000) / 100;
    const postPercent = Math.round((row.postScore! / scaleMax) * 10000) / 100;
    if (prePercent >= remedialThresholdPercent) preMasteredCount += 1;
    if (postPercent >= remedialThresholdPercent) postMasteredCount += 1;
    if (postPercent < remedialThresholdPercent) {
      remedialFlaggedStudents.push({
        studentCode: row.studentCode,
        preScore: row.preScore!,
        postScore: row.postScore!,
        prePercent,
        postPercent,
        scaleMax,
        thresholdPercent: remedialThresholdPercent,
        reasonAr: `نسبة الإتقان البعدي (${postPercent}%) أقل من حد الإتقان (${remedialThresholdPercent}%) — مُرشَّح لخطة علاجية`,
      });
    }
  }

  const preMasteryPercent =
    pairedRows.length > 0
      ? Math.round((preMasteredCount / pairedRows.length) * 1000) / 10
      : null;
  const postMasteryPercent =
    pairedRows.length > 0
      ? Math.round((postMasteredCount / pairedRows.length) * 1000) / 10
      : null;

  return {
    ...base,
    scaleMax,
    scoringMode,
    remedialThresholdPercent,
    preMasteryPercent,
    postMasteryPercent,
    excludedBreakdown,
    excluded: enhancedExcluded,
    rows: enhancedRows,
    remedialFlaggedStudents,
    remedialRecommended: remedialFlaggedStudents.length > 0,
  };
}

export async function analyzeDiagnosticPairForUser(
  userId: number,
  input: {
    organizationId?: number;
    indicatorKey?: string;
    scaleMax?: number;
    scoringMode?: DiagnosticScoringMode;
    remedialThresholdPercent?: number;
    csvContent?: string;
    rows?: DiagPairRawRow[];
    rowCount?: number;
  },
) {
  if (input.organizationId !== undefined) {
    const db = await getDb();
    if (!db) throw new Error("Database not available");
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, input.organizationId!);
    });
  }
  return analyzeDiagnosticPairEnhanced(input);
}

export async function recordDiagnosticPairForUser(
  userId: number,
  input: {
    organizationId?: number;
    assignmentId?: number;
    indicatorKey?: string;
    title?: string;
    subject?: string;
    grade?: string;
    scaleMax?: number;
    scoringMode?: DiagnosticScoringMode;
    remedialThresholdPercent?: number;
    lowerIsBetter?: boolean;
    csvContent?: string;
    rows?: DiagPairRawRow[];
    rowCount?: number;
    baseline?: { passed: number; total: number };
    target?: { passed: number; total: number };
    postMeasure?: { passed: number; total: number };
  },
) {
  if (input.rowCount !== undefined && input.rowCount > MAX_DIAG_ROWS) {
    throw new ResourceLimitError(
      `عدد الصفوف (${input.rowCount}) يتجاوز الحد الأقصى (${MAX_DIAG_ROWS})`,
      413,
    );
  }

  const scoringMode: DiagnosticScoringMode = input.scoringMode ?? "standard";
  const remedialThresholdPercent =
    input.remedialThresholdPercent ?? DEFAULT_REMEDIAL_THRESHOLD_PERCENT;

  let pairedCount = 0;
  let excludedCount = 0;
  let preMean: number | null = null;
  let postMean: number | null = null;
  let delta: number | null = null;
  let comparisonStatus: "تعذرت المقارنة" | "تحسّن" | "تراجع" | "ثبات" = "تعذرت المقارنة";
  let attainmentPercent: number | null = null;
  let goalAttained: boolean | null = null;
  let attainmentStatusAr: string | null = null;
  let preMasteryPercent: number | null = null;
  let postMasteryPercent: number | null = null;
  let excludedBreakdown: DiagnosticExclusionBreakdown = {
    absentCount: 0,
    withdrawnCount: 0,
    exemptCount: 0,
    missingCount: 0,
  };
  let remedialFlaggedStudents: RemedialFlaggedStudent[] = [];
  let excluded: Array<{ studentCode: string; reason: string }> = [];
  let analyzedRows: ReturnType<typeof analyzeDiagnosticPair>["rows"] = [];
  let scaleMax = input.scaleMax ?? (scoringMode === "program40" ? 40 : 20);

  if (input.baseline && input.target && input.postMeasure) {
    const attainment = computeProgram40Attainment({
      baseline: input.baseline,
      target: input.target,
      postMeasure: input.postMeasure,
      lowerIsBetter: input.lowerIsBetter,
    });
    scaleMax = attainment.scaleMax;
    pairedCount = attainment.pairedCount;
    preMean = attainment.preMean;
    postMean = attainment.postMean;
    delta = attainment.delta;
    comparisonStatus = attainment.comparisonStatus;
    attainmentPercent = attainment.attainmentPercent;
    goalAttained = attainment.goalAttained;
    attainmentStatusAr = attainment.attainmentStatusAr;
    preMasteryPercent = Math.round((input.baseline.passed / input.baseline.total) * 1000) / 10;
    postMasteryPercent =
      Math.round((input.postMeasure.passed / input.postMeasure.total) * 1000) / 10;
  } else {
    const analyzed = analyzeDiagnosticPairEnhanced({
      scaleMax,
      scoringMode,
      remedialThresholdPercent,
      csvContent: input.csvContent,
      rows: input.rows,
      rowCount: input.rowCount,
    });
    scaleMax = analyzed.scaleMax;
    pairedCount = analyzed.pairedCount;
    excludedCount = analyzed.excludedCount;
    preMean = analyzed.preMean;
    postMean = analyzed.postMean;
    delta = analyzed.delta;
    comparisonStatus = analyzed.comparisonStatus;
    preMasteryPercent = analyzed.preMasteryPercent;
    postMasteryPercent = analyzed.postMasteryPercent;
    excludedBreakdown = analyzed.excludedBreakdown;
    remedialFlaggedStudents = analyzed.remedialFlaggedStudents;
    excluded = analyzed.excluded.map(e => ({
      studentCode: e.studentCode,
      reason: e.reason,
    }));
    analyzedRows = analyzed.rows;
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    let reportIdentity: ModuleRecordFrozenSnapshot["reportIdentity"];
    if (input.organizationId !== undefined) {
      const { org } = await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
      if (input.assignmentId != null) {
        await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, userId);
      }
      reportIdentity = sanitizeReportIdentity(
        (org.settings as Record<string, unknown> | null)?.reportIdentity,
        org.name,
      ).reportIdentity;
    } else if (input.assignmentId != null) {
      throw new SchoolModuleValidationError("لا يمكن ربط تكليف مدرسي بسجل شخصي");
    }

    const title =
      input.title?.trim() ||
      `قياس قبلي وبعدي${input.subject ? ` — ${input.subject}` : ""}`;

    const summaryJson = {
      scoringMode,
      remedialThresholdPercent,
      pairedCount,
      excludedCount,
      excludedBreakdown,
      preMean,
      postMean,
      preMasteryPercent,
      postMasteryPercent,
      delta,
      comparable: pairedCount > 0 && preMean !== null && postMean !== null && delta !== null,
      comparisonStatus,
      attainmentPercent,
      goalAttained,
      attainmentStatusAr,
      remedialFlaggedStudents,
      remedialRecommended: remedialFlaggedStudents.length > 0,
      excluded,
    };

    const [inserted] = await tx.insert(diagnosticPairs).values({
      organizationId: input.organizationId ?? null,
      creatorUserId: userId,
      assignmentId: input.assignmentId ?? null,
      title: title.slice(0, 255),
      subject: input.subject?.trim() || null,
      grade: input.grade?.trim() || null,
      indicatorKey: input.indicatorKey?.trim() || null,
      scaleMax,
      preScaleMax: scaleMax,
      postScaleMax: scaleMax,
      pairedCount,
      excludedCount,
      summaryJson,
    });
    const pairId = Number(inserted.insertId);

    if (analyzedRows.length > 0) {
      const seenCodes = new Set<string>();
      const entryValues = analyzedRows.map((row, idx) => {
        let code = row.studentCode.slice(0, 120);
        if (seenCodes.has(code)) {
          code = `${code}-${idx + 1}`.slice(0, 128);
        }
        seenCodes.add(code);
        const dbEntryStatus =
          row.status === "excluded_exempt_pre"
            ? "excluded_absent_pre"
            : row.status === "excluded_exempt_post"
              ? "excluded_absent_post"
              : row.status;
        return {
          diagnosticPairId: pairId,
          organizationId: input.organizationId ?? null,
          studentCode: code,
          preRaw: row.preRaw ? row.preRaw.slice(0, 64) : null,
          postRaw: row.postRaw ? row.postRaw.slice(0, 64) : null,
          preScoreMilli: row.preScore !== null ? Math.round(row.preScore * 1000) : null,
          postScoreMilli: row.postScore !== null ? Math.round(row.postScore * 1000) : null,
          status: dbEntryStatus,
          exclusionReason: row.exclusionReason ? row.exclusionReason.slice(0, 255) : null,
        };
      });
      for (let i = 0; i < entryValues.length; i += 500) {
        await tx.insert(diagnosticPairEntries).values(entryValues.slice(i, i + 500));
      }
    }

    let workItemId: number | null = null;
    if (input.organizationId !== undefined) {
      const [workInserted] = await tx.insert(workItems).values({
        creatorUserId: userId,
        ownerType: "organization",
        ownerOrganizationId: input.organizationId,
        type: "report",
        title: title.slice(0, 255),
        status: "draft",
        currentVersionNumber: 1,
        assignmentId: input.assignmentId ?? null,
        metadata: {
          module: "DIAG-PAIR",
          diagnosticPairId: pairId,
        },
      });
      workItemId = Number(workInserted.insertId);
      await tx
        .update(diagnosticPairs)
        .set({ workItemId })
        .where(eq(diagnosticPairs.id, pairId));

      const snapshot: ModuleRecordFrozenSnapshot = {
        schemaVersion: 1,
        kind: "module_record",
        moduleCode: "DIAG-PAIR",
        moduleTitleAr: SCHOOL_MODULE_METADATA["DIAG-PAIR"]!.titleAr,
        work: {
          id: workItemId,
          title,
          ownerType: "organization",
          ownerOrganizationId: input.organizationId,
        },
        ...(reportIdentity ? { reportIdentity } : {}),
        denominatorSummary: {
          label: "المقترنون بالقياس القبلي والبعدي",
          numerator: pairedCount,
          denominator: pairedCount + excludedCount,
          badge: `${pairedCount}/${pairedCount + excludedCount}`,
          percent:
            pairedCount + excludedCount > 0
              ? Math.round((pairedCount / (pairedCount + excludedCount)) * 100)
              : null,
        },
        sections: [
          {
            title: "ملخص نتائج القياس المقترن",
            paragraphs: [
              pairedCount === 0 || preMean === null || postMean === null || delta === null
                ? "تعذرت المقارنة (لا توجد حالات مقترنة) · المتوسط القبلي: غير متاح · المتوسط البعدي: غير متاح · الفرق: غير متاح"
                : `المتوسط القبلي للمقترنين: ${preMean} · المتوسط البعدي للمقترنين: ${postMean} · الفرق: ${delta >= 0 ? `+${delta}` : delta}`,
              `عدد المقترنين: ${pairedCount} · المستبعدون من المتوسط: ${excludedCount}`,
              ...(remedialFlaggedStudents.length > 0
                ? [
                    `المرشحون للخطة العلاجية (أقل من ${remedialThresholdPercent}%): ${remedialFlaggedStudents.length}`,
                  ]
                : []),
            ],
          },
          ...(excluded.length
            ? [
                {
                  title: "ملحق المستبعدين وأسباب الاستبعاد",
                  items: excluded.map(e => `${e.studentCode}: ${e.reason}`),
                },
              ]
            : []),
        ],
        ...(analyzedRows.length
          ? {
              tables: [
                {
                  title: "تفاصيل القياس القبلي والبعدي",
                  headers: ["الطالب", "القبلي", "البعدي", "الفرق", "الحالة"],
                  rows: analyzedRows.slice(0, 200).map(r => [
                    r.studentCode,
                    r.preScore !== null ? String(r.preScore) : "مستبعد",
                    r.postScore !== null ? String(r.postScore) : "مستبعد",
                    r.delta !== null ? String(r.delta) : "—",
                    r.exclusionReason ?? "مقترن",
                  ]),
                },
              ],
            }
          : {}),
        capturedAt: new Date().toISOString(),
      };

      await tx.insert(workVersions).values({
        workItemId,
        versionNumber: 1,
        createdByUserId: userId,
        reason: "توثيق نتيجة القياس القبلي والبعدي",
        snapshot: snapshot as unknown as Record<string, unknown>,
      });
    }

    const d007EvidenceCaptureSuggestion: D007EvidenceCaptureSuggestion = {
      sourceModuleCode: "DIAG-PAIR",
      sourceRecordId: pairId,
      requiresEducatorConfirmation: true,
      autoMutatesOfficialStandards: false,
      suggestedCriterionKeys: ["SA-TEACHER-PERF-10", "SA-TEACHER-PERF-05"],
      suggestedEtecIndicators: ["3-1-1-1", "3-1-1-2"],
      summaryAr: `توثيق قياس قبلي/بعدي (${pairedCount} مقترناً، الحالة: ${comparisonStatus})`,
    };

    return {
      id: pairId,
      scoringMode,
      scaleMax,
      pairedCount,
      excludedCount,
      excludedBreakdown,
      preMean,
      postMean,
      preMasteryPercent,
      postMasteryPercent,
      delta,
      comparable: pairedCount > 0 && preMean !== null && postMean !== null && delta !== null,
      comparisonStatus,
      attainmentPercent,
      goalAttained,
      attainmentStatusAr,
      remedialFlaggedStudents,
      remedialRecommended: remedialFlaggedStudents.length > 0,
      remedialThresholdPercent,
      excluded,
      workItemId,
      d007EvidenceCaptureSuggestion,
    };
  });
}

export function compareDiagnosticCohortsForUser(input: {
  preScaleMax: number;
  postScaleMax: number;
  preCount: number;
  postCount: number;
  preMean?: number;
  postMean?: number;
}) {
  try {
    return compareDiagnosticCohorts(input);
  } catch (error) {
    rethrowDiagError(error);
  }
}

// ===========================================================================
// 2. DIAG-PLAN — Remedial & Enrichment Plans Full CRUD (Isolated from SPED-IEP)
// ===========================================================================

export type DiagPlanStatus =
  | "eligible_identified"
  | "planned"
  | "sessions_logged"
  | "closed_improved"
  | "closed_unchanged"
  | "closed_declined"
  | "needs_followup";

export type DiagPlanExecutedSession = {
  title: string;
  date?: string;
  notes?: string;
  evidenceAssetId?: number;
  loggedByUserId?: number;
  loggedAt?: string;
};

const CLOSED_DIAG_PLAN_STATUSES = new Set<string>([
  "closed_improved",
  "closed_unchanged",
  "closed_declined",
]);

/**
 * Classifies students into remedial (< 60% by default, closing the 50–59.9% dead zone),
 * enrichment (>= 90% / 100%), and maintain tracks while preserving contract validation.
 */
export function computeDiagPlanTracksV2(input: {
  scaleMax: number;
  students: Array<{ studentCode: string; score: number }>;
  remedialThresholdPercent?: number;
  enrichmentThresholdPercent?: number;
}) {
  // Run base validation first so invalid scaleMax/scores throw identically
  computeDiagPlanTracks({
    scaleMax: input.scaleMax,
    students: input.students,
  });

  const remedialThresholdPercent =
    input.remedialThresholdPercent ?? DEFAULT_REMEDIAL_THRESHOLD_PERCENT;
  const enrichmentThresholdPercent =
    input.enrichmentThresholdPercent ?? DEFAULT_ENRICHMENT_THRESHOLD_PERCENT;

  const remedialStudents: string[] = [];
  const enrichmentActivities: Array<{ studentCode: string; actionable: true; title: string }> = [];
  const plans: DiagPlanStudentTrack[] = [];

  for (const s of input.students) {
    const ratio = s.score / input.scaleMax;
    const percent = Math.round(ratio * 10000) / 100;
    if (percent < remedialThresholdPercent) {
      remedialStudents.push(s.studentCode);
      plans.push({
        studentCode: s.studentCode,
        score: s.score,
        percent,
        track: "remedial",
        actionable: true,
        title: `خطة علاجية مركزة للمتعلم (${s.studentCode}) — جلسات دعم وتدريب متدرج`,
      });
    } else if (percent >= enrichmentThresholdPercent) {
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
    remedialThresholdPercent,
    enrichmentThresholdPercent,
    remedialStudents,
    enrichmentActivities,
    plans,
  };
}

function projectDiagPlanRecord(row: typeof schoolModuleRecords.$inferSelect) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  const executedSessions = Array.isArray(payload.executedSessions)
    ? (payload.executedSessions as DiagPlanExecutedSession[])
    : [];
  return {
    id: row.id,
    organizationId: row.organizationId!,
    creatorUserId: row.creatorUserId,
    diagPairId: typeof payload.diagPairId === "number" ? payload.diagPairId : null,
    title: row.title,
    subject: typeof payload.subject === "string" ? payload.subject : null,
    grade: typeof payload.grade === "string" ? payload.grade : null,
    scaleMax: Number(payload.scaleMax ?? 20),
    remedialThresholdPercent: Number(
      payload.remedialThresholdPercent ?? DEFAULT_REMEDIAL_THRESHOLD_PERCENT,
    ),
    students: Array.isArray(payload.students)
      ? (payload.students as Array<{ studentCode: string; score: number }>)
      : [],
    remedialStudents: Array.isArray(payload.remedialStudents)
      ? (payload.remedialStudents as string[])
      : [],
    enrichmentActivities: Array.isArray(payload.enrichmentActivities)
      ? (payload.enrichmentActivities as Array<{ studentCode: string; actionable: true; title: string }>)
      : [],
    plans: Array.isArray(payload.plans) ? (payload.plans as DiagPlanStudentTrack[]) : [],
    trackSummary: (payload.trackSummary as { remedialCount: number; enrichmentCount: number }) ?? {
      remedialCount: 0,
      enrichmentCount: 0,
    },
    plannedSessions: Number(payload.plannedSessions ?? 0),
    executedSessions,
    executedSessionCount: executedSessions.length,
    postMeasureRecorded: Boolean(payload.postMeasureRecorded),
    verifiedPostMeasure:
      (payload.verifiedPostMeasure as {
        diagPairId: number;
        pairedCount: number;
        preMean: number;
        postMean: number;
        delta: number;
      } | null) ?? null,
    status: row.status as DiagPlanStatus,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function assertDiagnosticPairScopeForPlan(
  pair: { organizationId: number | null; creatorUserId: number },
  organizationId: number,
  actorUserId: number,
): void {
  if (pair.organizationId !== null) {
    if (pair.organizationId !== organizationId) {
      throw new SchoolModuleAccessError("سجل القياس يتبع مدرسة أخرى");
    }
    return;
  }
  if (pair.creatorUserId !== actorUserId) {
    throw new SchoolModuleAccessError("سجل القياس الشخصي يتبع مستخدمًا آخر");
  }
}

export async function createDiagnosticPlanForUser(
  userId: number,
  input: {
    organizationId: number;
    title?: string;
    subject?: string;
    grade?: string;
    diagPairId?: number;
    scaleMax: number;
    students: Array<{ studentCode: string; score: number }>;
    remedialThresholdPercent?: number;
    enrichmentThresholdPercent?: number;
    plannedSessions?: number;
    executedSessions?: DiagPlanExecutedSession[];
    postMeasureRecorded?: boolean;
    closePlan?: boolean;
    requireExecutedSessions?: boolean;
    status?: DiagPlanStatus;
  },
) {
  let tracks: ReturnType<typeof computeDiagPlanTracksV2>;
  try {
    tracks = computeDiagPlanTracksV2({
      scaleMax: input.scaleMax,
      students: input.students,
      remedialThresholdPercent: input.remedialThresholdPercent,
      enrichmentThresholdPercent: input.enrichmentThresholdPercent,
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  const requestedClosureStatus =
    input.status === "closed_improved" ||
    input.status === "closed_unchanged" ||
    input.status === "closed_declined" ||
    input.status === "needs_followup";
  const wantsClosure = input.closePlan === true || requestedClosureStatus;

  if (wantsClosure && input.postMeasureRecorded === false) {
    throw new SchoolModuleValidationError(
      "POST_MEASURE_REQUIRED: لا يمكن إغلاق الخطة العلاجية قبل تسجيل القياس البعدي الموثق",
    );
  }
  if (wantsClosure && input.diagPairId === undefined) {
    throw new SchoolModuleValidationError(
      "POST_MEASURE_RECORD_REQUIRED: لا يكفي الإقرار النصي لإغلاق الخطة؛ يلزم ربط سجل قياس قبلي وبعدي موثق (diagPairId)",
    );
  }

  const executedSessions = input.executedSessions ?? [];
  if (wantsClosure && input.requireExecutedSessions === true && executedSessions.length === 0) {
    throw new SchoolModuleValidationError(
      "SESSIONS_REQUIRED: لا يمكن إغلاق الخطة العلاجية قبل توثيق جلسة علاجية منفّذة واحدة على الأقل",
    );
  }
  const plannedSessions = input.plannedSessions ?? (tracks.remedialStudents.length > 0 ? 2 : 1);

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
    let verifiedPostMeasure: {
      diagPairId: number;
      pairedCount: number;
      preMean: number;
      postMean: number;
      delta: number;
    } | null = null;

    if (input.diagPairId !== undefined) {
      const [pair] = await tx
        .select()
        .from(diagnosticPairs)
        .where(eq(diagnosticPairs.id, input.diagPairId))
        .limit(1);
      if (!pair) throw new SchoolModuleNotFoundError("سجل القياس القبلي والبعدي غير موجود");
      assertDiagnosticPairScopeForPlan(pair, input.organizationId, userId);

      if (wantsClosure) {
        if (pair.pairedCount <= 0) {
          throw new SchoolModuleValidationError(
            "POST_MEASURE_UNCOMPARABLE: سجل القياس المرتبط لا يحتوي على حالات مقترنة صالحة لإغلاق الخطة",
          );
        }
        const preMax = pair.preScaleMax ?? pair.scaleMax;
        const postMax = pair.postScaleMax ?? pair.scaleMax;
        if (preMax !== postMax || pair.scaleMax !== input.scaleMax) {
          throw new SchoolModuleValidationError(
            `SCALE_MISMATCH: سلم الدرجات في القياس المرتبط (${pair.scaleMax}) لا يطابق سلم الخطة (${input.scaleMax})`,
          );
        }
        const summary = (pair.summaryJson ?? {}) as Record<string, unknown>;
        const pairPreMean = typeof summary.preMean === "number" ? summary.preMean : null;
        const pairPostMean = typeof summary.postMean === "number" ? summary.postMean : null;
        const pairDelta = typeof summary.delta === "number" ? summary.delta : null;

        if (pairPreMean === null || pairPostMean === null || pairDelta === null) {
          throw new SchoolModuleValidationError(
            "POST_MEASURE_INCOMPLETE: سجل القياس المرتبط لا يحتوي على متوسطات قبلية وبعدية قابلة للمقارنة",
          );
        }
        if (input.status === "closed_improved" && pairDelta <= 0) {
          throw new SchoolModuleValidationError(
            `OUTCOME_INCONSISTENT: لا يمكن إغلاق الخطة بحالة (تحسّن) لأن فرق القياس البعدي الفعلي هو (${pairDelta})`,
          );
        }
        verifiedPostMeasure = {
          diagPairId: pair.id,
          pairedCount: pair.pairedCount,
          preMean: pairPreMean,
          postMean: pairPostMean,
          delta: pairDelta,
        };
      }
    }

    let status: DiagPlanStatus;
    if (wantsClosure && verifiedPostMeasure) {
      if (verifiedPostMeasure.delta > 0) {
        status = "closed_improved";
      } else if (verifiedPostMeasure.delta === 0) {
        status = input.status === "needs_followup" ? "needs_followup" : "closed_unchanged";
      } else {
        status = input.status === "needs_followup" ? "needs_followup" : "closed_declined";
      }
    } else if (executedSessions.length > 0) {
      status = "sessions_logged";
    } else if (plannedSessions > 0) {
      status = "planned";
    } else {
      status = "eligible_identified";
    }

    const title = input.title?.trim() || "خطة علاجية وإثرائية تشخيصية";
    const payloadJson = {
      diagPairId: input.diagPairId ?? null,
      subject: input.subject?.trim() || null,
      grade: input.grade?.trim() || null,
      scaleMax: input.scaleMax,
      students: input.students,
      ...tracks,
      plannedSessions,
      executedSessions,
      postMeasureRecorded: Boolean(verifiedPostMeasure),
      verifiedPostMeasure,
      isolatedFromSpedIep: true,
    };

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "DIAG-PLAN",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: userId,
      linkedSourceCode: input.diagPairId ? "DIAG-PAIR" : null,
      linkedSourceRef: input.diagPairId ? String(input.diagPairId) : null,
      title: title.slice(0, 255),
      status,
      revision: 1,
      payloadJson,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      diagPairId: input.diagPairId ?? null,
      title,
      ...tracks,
      plannedSessions,
      executedSessions: executedSessions.length,
      verifiedPostMeasure,
      status,
    };
  });
}

export async function getDiagnosticPlanForUser(actorUserId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [row] = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.id, id),
        eq(schoolModuleRecords.moduleCode, "DIAG-PLAN"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .limit(1);

  if (!row || !row.organizationId) {
    throw new SchoolModuleNotFoundError("الخطة العلاجية غير موجودة");
  }

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, row.organizationId!);
  });

  return projectDiagPlanRecord(row);
}

export async function listDiagnosticPlansForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    status?: DiagPlanStatus;
    diagPairId?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);
  });

  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, input.organizationId),
        eq(schoolModuleRecords.moduleCode, "DIAG-PLAN"),
        isNull(schoolModuleRecords.deletedAt),
        input.status ? eq(schoolModuleRecords.status, input.status) : undefined,
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  const projected = rows.map(projectDiagPlanRecord).filter(item => {
    if (input.diagPairId !== undefined && item.diagPairId !== input.diagPairId) {
      return false;
    }
    return true;
  });

  return { items: projected };
}

export async function updateDiagnosticPlanForUser(
  actorUserId: number,
  input: {
    id: number;
    expectedRevision?: number;
    title?: string;
    subject?: string;
    grade?: string;
    plannedSessions?: number;
    students?: Array<{ studentCode: string; score: number }>;
    remedialThresholdPercent?: number;
    enrichmentThresholdPercent?: number;
    addSession?: {
      title: string;
      date?: string;
      notes?: string;
      evidenceAssetId?: number;
    };
    diagPairId?: number;
    closePlan?: boolean;
    targetStatus?: DiagPlanStatus;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.id),
          eq(schoolModuleRecords.moduleCode, "DIAG-PLAN"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");

    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("الخطة العلاجية غير موجودة");
    }

    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, current.organizationId);
    const isAcademic = await hasAcademicRoleInTx(tx, actorUserId, current.organizationId);
    if (
      current.creatorUserId !== actorUserId &&
      member.role !== "owner" &&
      member.role !== "admin" &&
      !isAcademic
    ) {
      throw new SchoolModuleAccessError(
        "تحديث الخطة العلاجية محصور بمُعد الخطة أو الوكيل التعليمي أو قيادة المدرسة",
      );
    }

    if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) {
      throw new SchoolModuleConflictError();
    }

    if (
      CLOSED_DIAG_PLAN_STATUSES.has(current.status) &&
      input.targetStatus !== "needs_followup"
    ) {
      throw new SchoolModuleConflictError(
        "تم إغلاق الخطة العلاجية وتوثيق نتيجتها مسبقًا ولا يمكن تعديلها",
      );
    }

    const prevPayload = { ...(current.payloadJson ?? {}) } as Record<string, unknown>;
    const scaleMax = Number(prevPayload.scaleMax ?? 20);
    let nextTitle = input.title?.trim() ? input.title.trim().slice(0, 255) : current.title;
    let nextSubject =
      input.subject !== undefined
        ? input.subject.trim() || null
        : typeof prevPayload.subject === "string"
          ? prevPayload.subject
          : null;
    let nextGrade =
      input.grade !== undefined
        ? input.grade.trim() || null
        : typeof prevPayload.grade === "string"
          ? prevPayload.grade
          : null;

    let nextStudents = Array.isArray(prevPayload.students)
      ? (prevPayload.students as Array<{ studentCode: string; score: number }>)
      : [];
    let tracksPatch: Record<string, unknown> = {};

    if (input.students !== undefined) {
      try {
        const computed = computeDiagPlanTracksV2({
          scaleMax,
          students: input.students,
          remedialThresholdPercent:
            input.remedialThresholdPercent ??
            Number(prevPayload.remedialThresholdPercent ?? DEFAULT_REMEDIAL_THRESHOLD_PERCENT),
          enrichmentThresholdPercent:
            input.enrichmentThresholdPercent ??
            Number(prevPayload.enrichmentThresholdPercent ?? DEFAULT_ENRICHMENT_THRESHOLD_PERCENT),
        });
        nextStudents = input.students;
        tracksPatch = { ...computed };
      } catch (error) {
        rethrowDiagError(error);
      }
    }

    const prevSessions: DiagPlanExecutedSession[] = Array.isArray(prevPayload.executedSessions)
      ? [...(prevPayload.executedSessions as DiagPlanExecutedSession[])]
      : [];

    if (input.addSession) {
      const sessionTitle = input.addSession.title.trim();
      if (!sessionTitle) {
        throw new SchoolModuleValidationError("أدخل عنوان الجلسة العلاجية المنفّذة");
      }
      if (input.addSession.evidenceAssetId != null) {
        const [asset] = await tx
          .select()
          .from(assets)
          .where(and(eq(assets.id, input.addSession.evidenceAssetId), isNull(assets.deletedAt)))
          .limit(1);
        if (!asset) {
          throw new SchoolModuleValidationError("شاهد الجلسة العلاجية المحدد غير موجود");
        }
        if (
          asset.ownerType === "organization" &&
          asset.ownerOrganizationId !== current.organizationId
        ) {
          throw new SchoolModuleAccessError("شاهد الجلسة العلاجية يتبع مدرسة أخرى");
        }
        if (asset.ownerType === "personal" && asset.ownerUserId !== actorUserId) {
          throw new SchoolModuleAccessError("لا تملك صلاحية إرفاق هذا الشاهد الشخصي");
        }
      }

      prevSessions.push({
        title: sessionTitle.slice(0, 255),
        date: input.addSession.date?.trim() || toRiyadhIsoDate(),
        notes: input.addSession.notes?.trim() || undefined,
        evidenceAssetId: input.addSession.evidenceAssetId,
        loggedByUserId: actorUserId,
        loggedAt: new Date().toISOString(),
      });
    }

    const plannedSessions =
      input.plannedSessions !== undefined
        ? Math.max(0, Math.trunc(input.plannedSessions))
        : Number(prevPayload.plannedSessions ?? 2);

    const effectiveDiagPairId =
      input.diagPairId !== undefined
        ? input.diagPairId
        : typeof prevPayload.diagPairId === "number"
          ? prevPayload.diagPairId
          : null;

    const wantsClosure =
      input.closePlan === true ||
      (input.targetStatus !== undefined && CLOSED_DIAG_PLAN_STATUSES.has(input.targetStatus));

    let verifiedPostMeasure =
      (prevPayload.verifiedPostMeasure as {
        diagPairId: number;
        pairedCount: number;
        preMean: number;
        postMean: number;
        delta: number;
      } | null) ?? null;

    let nextStatus: DiagPlanStatus = current.status as DiagPlanStatus;

    if (!wantsClosure && input.diagPairId !== undefined) {
      const [linkedPair] = await tx
        .select()
        .from(diagnosticPairs)
        .where(eq(diagnosticPairs.id, input.diagPairId))
        .limit(1);
      if (!linkedPair) throw new SchoolModuleNotFoundError("سجل القياس القبلي والبعدي غير موجود");
      assertDiagnosticPairScopeForPlan(linkedPair, current.organizationId, actorUserId);
    }

    if (wantsClosure) {
      // Strict LOG-20 guard: closing a persisted DIAG-PLAN requires >= 1 logged session!
      if (prevSessions.length < 1) {
        throw new SchoolModuleValidationError(
          "SESSIONS_REQUIRED: لا يمكن إغلاق الخطة العلاجية قبل توثيق جلسة علاجية منفّذة واحدة على الأقل",
        );
      }
      if (effectiveDiagPairId === null) {
        throw new SchoolModuleValidationError(
          "POST_MEASURE_RECORD_REQUIRED: يلزم ربط سجل قياس قبلي وبعدي موثق (diagPairId) لإغلاق الخطة",
        );
      }

      const [pair] = await tx
        .select()
        .from(diagnosticPairs)
        .where(eq(diagnosticPairs.id, effectiveDiagPairId))
        .limit(1);
      if (!pair) throw new SchoolModuleNotFoundError("سجل القياس القبلي والبعدي غير موجود");
      assertDiagnosticPairScopeForPlan(pair, current.organizationId, actorUserId);
      if (pair.pairedCount <= 0) {
        throw new SchoolModuleValidationError(
          "POST_MEASURE_UNCOMPARABLE: سجل القياس المرتبط لا يحتوي على حالات مقترنة صالحة لإغلاق الخطة",
        );
      }
      const preMax = pair.preScaleMax ?? pair.scaleMax;
      const postMax = pair.postScaleMax ?? pair.scaleMax;
      if (preMax !== postMax || pair.scaleMax !== scaleMax) {
        throw new SchoolModuleValidationError(
          `SCALE_MISMATCH: سلم الدرجات في القياس المرتبط (${pair.scaleMax}) لا يطابق سلم الخطة (${scaleMax})`,
        );
      }

      // Verify student cohort overlap when entry rows exist on the linked diagnostic pair
      const pairEntries = await tx
        .select({ studentCode: diagnosticPairEntries.studentCode })
        .from(diagnosticPairEntries)
        .where(eq(diagnosticPairEntries.diagnosticPairId, pair.id));
      const planStudentCodes = new Set(nextStudents.map(s => s.studentCode.trim().toLowerCase()));
      if (pairEntries.length > 0 && planStudentCodes.size > 0) {
        const hasOverlap = pairEntries.some(e =>
          planStudentCodes.has(e.studentCode.trim().toLowerCase()),
        );
        if (!hasOverlap) {
          throw new SchoolModuleValidationError(
            "COHORT_STUDENT_MISMATCH: سجل القياس البعدي المرتبط لا يتقاطع مع طلاب هذه الخطة العلاجية",
          );
        }
      }

      const summary = (pair.summaryJson ?? {}) as Record<string, unknown>;
      const pairPreMean = typeof summary.preMean === "number" ? summary.preMean : null;
      const pairPostMean = typeof summary.postMean === "number" ? summary.postMean : null;
      const pairDelta = typeof summary.delta === "number" ? summary.delta : null;
      if (pairPreMean === null || pairPostMean === null || pairDelta === null) {
        throw new SchoolModuleValidationError(
          "POST_MEASURE_INCOMPLETE: سجل القياس المرتبط لا يحتوي على متوسطات قبلية وبعدية قابلة للمقارنة",
        );
      }
      if (input.targetStatus === "closed_improved" && pairDelta <= 0) {
        throw new SchoolModuleValidationError(
          `OUTCOME_INCONSISTENT: لا يمكن إغلاق الخطة بحالة (تحسّن) لأن فرق القياس البعدي الفعلي هو (${pairDelta})`,
        );
      }

      verifiedPostMeasure = {
        diagPairId: pair.id,
        pairedCount: pair.pairedCount,
        preMean: pairPreMean,
        postMean: pairPostMean,
        delta: pairDelta,
      };
      if (pairDelta > 0) {
        nextStatus = "closed_improved";
      } else if (pairDelta === 0) {
        nextStatus = input.targetStatus === "needs_followup" ? "needs_followup" : "closed_unchanged";
      } else {
        nextStatus = input.targetStatus === "needs_followup" ? "needs_followup" : "closed_declined";
      }
    } else if (input.targetStatus === "needs_followup") {
      nextStatus = "needs_followup";
    } else if (prevSessions.length > 0) {
      nextStatus = "sessions_logged";
    } else if (plannedSessions > 0) {
      nextStatus = "planned";
    } else {
      nextStatus = "eligible_identified";
    }

    const nextPayload: Record<string, unknown> = {
      ...prevPayload,
      ...tracksPatch,
      diagPairId: effectiveDiagPairId,
      subject: nextSubject,
      grade: nextGrade,
      students: nextStudents,
      plannedSessions,
      executedSessions: prevSessions,
      postMeasureRecorded: Boolean(verifiedPostMeasure),
      verifiedPostMeasure,
      isolatedFromSpedIep: true,
    };

    const res = await tx
      .update(schoolModuleRecords)
      .set({
        title: nextTitle,
        status: nextStatus,
        linkedSourceCode: effectiveDiagPairId ? "DIAG-PAIR" : null,
        linkedSourceRef: effectiveDiagPairId ? String(effectiveDiagPairId) : null,
        payloadJson: nextPayload,
        revision: current.revision + 1,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );

    const affected = Number(
      ((Array.isArray(res) ? res[0] : res) as { affectedRows?: number } | undefined)
        ?.affectedRows ?? 0,
    );
    if (affected !== 1) {
      throw new SchoolModuleConflictError();
    }

    const d007EvidenceCaptureSuggestion: D007EvidenceCaptureSuggestion | null =
      wantsClosure && verifiedPostMeasure
        ? {
            sourceModuleCode: "DIAG-PLAN",
            sourceRecordId: current.id,
            requiresEducatorConfirmation: true,
            autoMutatesOfficialStandards: false,
            suggestedCriterionKeys: ["SA-TEACHER-PERF-05", "SA-TEACHER-PERF-10"],
            suggestedEtecIndicators: ["3-1-1-1", "3-1-1-2"],
            summaryAr: `إغلاق خطة علاجية (${prevSessions.length} جلسة منفّذة، فرق القياس: ${verifiedPostMeasure.delta >= 0 ? `+${verifiedPostMeasure.delta}` : verifiedPostMeasure.delta})`,
          }
        : null;

    return {
      ...projectDiagPlanRecord({
        ...current,
        title: nextTitle,
        status: nextStatus,
        revision: current.revision + 1,
        payloadJson: nextPayload,
      }),
      d007EvidenceCaptureSuggestion,
    };
  });
}

export async function logDiagnosticPlanSessionForUser(
  actorUserId: number,
  input: {
    planId: number;
    expectedRevision?: number;
    title: string;
    date?: string;
    notes?: string;
    evidenceAssetId?: number;
  },
) {
  return updateDiagnosticPlanForUser(actorUserId, {
    id: input.planId,
    expectedRevision: input.expectedRevision,
    addSession: {
      title: input.title,
      date: input.date,
      notes: input.notes,
      evidenceAssetId: input.evidenceAssetId,
    },
  });
}

export async function closeDiagnosticPlanForUser(
  actorUserId: number,
  input: {
    planId: number;
    diagPairId: number;
    expectedRevision?: number;
    targetStatus?: DiagPlanStatus;
  },
) {
  return updateDiagnosticPlanForUser(actorUserId, {
    id: input.planId,
    expectedRevision: input.expectedRevision,
    diagPairId: input.diagPairId,
    closePlan: true,
    targetStatus: input.targetStatus,
  });
}

export async function deleteDiagnosticPlanForUser(
  actorUserId: number,
  input: {
    id: number;
    reason?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.id),
          eq(schoolModuleRecords.moduleCode, "DIAG-PLAN"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");

    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("الخطة العلاجية غير موجودة");
    }

    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, current.organizationId);
    if (
      current.creatorUserId !== actorUserId &&
      member.role !== "owner" &&
      member.role !== "admin"
    ) {
      throw new SchoolModuleAccessError(
        "حذف الخطة العلاجية محصور بمُعد الخطة أو قيادة المدرسة",
      );
    }

    if (CLOSED_DIAG_PLAN_STATUSES.has(current.status)) {
      throw new SchoolModuleConflictError(
        "PLAN_CLOSED_PROTECTED: لا يمكن حذف خطة علاجية مغلقة وموثّقة؛ تبقى محفوظة للأرشفة والتدقيق",
      );
    }

    const deletedAt = new Date();
    const prevPayload = { ...(current.payloadJson ?? {}) } as Record<string, unknown>;
    const res = await tx
      .update(schoolModuleRecords)
      .set({
        deletedAt,
        revision: current.revision + 1,
        payloadJson: {
          ...prevPayload,
          deletedByUserId: actorUserId,
          deletedReason: input.reason?.trim() || null,
          deletedOnRiyadhDate: toRiyadhIsoDate(deletedAt),
        },
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );

    const affected = Number(
      ((Array.isArray(res) ? res[0] : res) as { affectedRows?: number } | undefined)
        ?.affectedRows ?? 0,
    );
    if (affected !== 1) {
      throw new SchoolModuleConflictError();
    }

    return {
      id: current.id,
      deleted: true as const,
      deletedAt,
    };
  });
}

export async function generateDiagnosticPlanFromScoresForUser(
  userId: number,
  input: {
    organizationId: number;
    diagPairId?: number;
    maxScore: number;
    scores: Array<{ studentCode: string; score: number }>;
    title?: string;
    subject?: string;
    grade?: string;
    remedialThresholdPercent?: number;
  },
) {
  const created = await createDiagnosticPlanForUser(userId, {
    organizationId: input.organizationId,
    diagPairId: input.diagPairId,
    scaleMax: input.maxScore,
    students: input.scores,
    title: input.title,
    subject: input.subject,
    grade: input.grade,
    remedialThresholdPercent: input.remedialThresholdPercent,
  });
  return {
    id: created.id,
    diagPairId: created.diagPairId,
    remedialStudents: created.remedialStudents,
    enrichmentActivities: created.enrichmentActivities,
    plans: created.plans,
    trackSummary: created.trackSummary,
  };
}

// ===========================================================================
// 3. NAFS-PLAN — Official vs Simulation Separation
// ===========================================================================

export async function recordNafsPlanForUser(
  userId: number,
  input: {
    organizationId: number;
    series?: "official" | "simulation";
    source?: string;
    scorePercent?: number;
    officialScore?: number;
    simulationScore?: number;
    grade?: string;
    subject?: string;
    errorPatterns?: string[];
    interventionNote?: string;
  },
) {
  if (input.series !== undefined && input.scorePercent !== undefined) {
    try {
      validateNafsSeriesAndBounds({
        series: input.series,
        source: input.source,
        scorePercent: input.scorePercent,
      });
    } catch (error) {
      rethrowDiagError(error);
    }
  } else {
    if (
      input.officialScore !== undefined &&
      (!Number.isFinite(input.officialScore) || input.officialScore < 0 || input.officialScore > 100)
    ) {
      throw new SchoolModuleValidationError("درجة نافس الرسمية يجب أن تكون بين 0 و 100");
    }
    if (
      input.simulationScore !== undefined &&
      (!Number.isFinite(input.simulationScore) || input.simulationScore < 0 || input.simulationScore > 100)
    ) {
      throw new SchoolModuleValidationError("درجة المحاكاة يجب أن تكون بين 0 و 100");
    }
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const gradeNorm = input.grade?.trim() || "";
  const subjectNorm = input.subject?.trim() || "";

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);

    const existingRows = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, input.organizationId),
          eq(schoolModuleRecords.moduleCode, "NAFS-PLAN"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .for("update");

    const matching = existingRows.find(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return (p.grade ?? "") === gradeNorm && (p.subject ?? "") === subjectNorm;
    });

    const prevPayload = (matching?.payloadJson ?? {}) as Record<string, unknown>;
    let officialPercent: number | null =
      typeof prevPayload.officialPercent === "number" ? prevPayload.officialPercent : null;
    let simulationPercent: number | null =
      typeof prevPayload.simulationPercent === "number" ? prevPayload.simulationPercent : null;

    if (input.series === "official" && input.scorePercent !== undefined) {
      officialPercent = input.scorePercent;
    } else if (input.series === "simulation" && input.scorePercent !== undefined) {
      simulationPercent = input.scorePercent;
    }
    if (input.officialScore !== undefined) {
      officialPercent = input.officialScore;
    }
    if (input.simulationScore !== undefined) {
      simulationPercent = input.simulationScore;
    }

    const statusLabel =
      officialPercent === null ? NAFS_MISSING_BASELINE_LABEL : `${officialPercent}%`;

    const nextPayload = {
      grade: gradeNorm,
      subject: subjectNorm,
      officialPercent,
      simulationPercent,
      officialScore: officialPercent,
      simulationScore: simulationPercent,
      errorPatterns: input.errorPatterns ?? (prevPayload.errorPatterns as string[] | undefined) ?? [],
      interventionNote: input.interventionNote ?? (prevPayload.interventionNote as string | undefined) ?? "",
      independentFromActivityPlan: true,
    };

    const title = `بطاقة نافس${subjectNorm ? ` — ${subjectNorm}` : ""}${gradeNorm ? ` (${gradeNorm})` : ""}`;
    let recordId: number;
    if (matching) {
      await tx
        .update(schoolModuleRecords)
        .set({
          title: title.slice(0, 255),
          status: officialPercent !== null ? "baseline_logged" : "intervention_active",
          revision: matching.revision + 1,
          payloadJson: nextPayload,
        })
        .where(eq(schoolModuleRecords.id, matching.id));
      recordId = matching.id;
    } else {
      const [inserted] = await tx.insert(schoolModuleRecords).values({
        moduleCode: "NAFS-PLAN",
        ownerType: "organization",
        ownerUserId: null,
        organizationId: input.organizationId,
        creatorUserId: userId,
        title: title.slice(0, 255),
        status: officialPercent !== null ? "baseline_logged" : "intervention_active",
        revision: 1,
        payloadJson: nextPayload,
      });
      recordId = Number(inserted.insertId);
    }

    return {
      id: recordId,
      organizationId: input.organizationId,
      grade: gradeNorm || null,
      subject: subjectNorm || null,
      officialScore: officialPercent,
      simulationScore: simulationPercent,
      officialPercent,
      simulationPercent,
      statusLabel,
      independentFromActivityPlan: true as const,
    };
  });
}

export async function getNafsPlanForUser(
  userId: number,
  input: {
    organizationId: number;
    grade?: string;
    subject?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
  });

  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, input.organizationId),
        eq(schoolModuleRecords.moduleCode, "NAFS-PLAN"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  const gradeFilter = input.grade?.trim();
  const subjectFilter = input.subject?.trim();
  const filtered = rows.filter(r => {
    const p = r.payloadJson as Record<string, unknown>;
    if (gradeFilter && (p.grade ?? "") !== gradeFilter) return false;
    if (subjectFilter && (p.subject ?? "") !== subjectFilter) return false;
    return true;
  });

  const latestPayload = (filtered[0]?.payloadJson ?? {}) as Record<string, unknown>;
  const officialPercent =
    typeof latestPayload.officialPercent === "number" ? latestPayload.officialPercent : null;
  const simulationPercent =
    typeof latestPayload.simulationPercent === "number" ? latestPayload.simulationPercent : null;

  return {
    officialPercent,
    simulationPercent,
    officialScore: officialPercent,
    simulationScore: simulationPercent,
    statusLabel:
      officialPercent === null ? NAFS_MISSING_BASELINE_LABEL : `${officialPercent}%`,
    records: filtered.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      const off = typeof p.officialPercent === "number" ? p.officialPercent : null;
      const sim = typeof p.simulationPercent === "number" ? p.simulationPercent : null;
      return {
        id: r.id,
        title: r.title,
        grade: typeof p.grade === "string" && p.grade ? p.grade : null,
        subject: typeof p.subject === "string" && p.subject ? p.subject : null,
        officialPercent: off,
        simulationPercent: sim,
        statusLabel: off === null ? NAFS_MISSING_BASELINE_LABEL : `${off}%`,
      };
    }),
  };
}

// ===========================================================================
// 4. EXAM-SPEC & GRADE-ANALYZE
// ===========================================================================

export async function createExamSpecForUser(
  userId: number,
  input: {
    organizationId: number;
    assignmentId?: number;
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
  },
) {
  let built: ReturnType<typeof validateAndBuildExamSpec>;
  try {
    built = validateAndBuildExamSpec(input);
  } catch (error) {
    rethrowDiagError(error);
  }

  const questionPointsSummary = input.questions?.length
    ? aggregateExamPoints(
        input.questions.map((q, idx) => ({
          id: `spec-q-${idx + 1}`,
          type: "multiple-choice" as const,
          text: q.text ?? "",
          points: q.points,
        })),
      )
    : null;

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
    if (input.assignmentId != null) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, userId);
    }

    const [inserted] = await tx.insert(examSpecs).values({
      organizationId: input.organizationId,
      creatorUserId: userId,
      assignmentId: input.assignmentId ?? null,
      title: built.title.slice(0, 255),
      subject: built.subject.slice(0, 128),
      grade: built.grade.slice(0, 128),
      semester: built.semester.slice(0, 64),
      maxScore: built.maxScore,
      totalWeight: 100,
      policyVersion: "دليل الاختبارات 2025",
      specTableJson: {
        ...(built.specTable as unknown as Record<string, unknown>),
        natPolicy: {
          label: SAUDI_NAT_RATE_LABEL_AR,
          minRatePerMinute: SAUDI_SCHOOL_NAT_MIN_RATE_PER_MINUTE,
        },
        ...(questionPointsSummary ? { pointsAggregation: questionPointsSummary } : {}),
      },
      examPaperText: built.examPaper,
      answerKeyJson: input.answerKey ?? null,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      title: built.title,
      subject: built.subject,
      grade: built.grade,
      maxScore: built.maxScore,
      examPaper: built.examPaper,
      specTable: built.specTable,
      guideNotice: built.guideNotice,
    };
  });
}

export async function getExamSpecForUser(userId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [row] = await db.select().from(examSpecs).where(eq(examSpecs.id, id)).limit(1);
  if (!row) throw new SchoolModuleNotFoundError("جدول المواصفات غير موجود");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, row.organizationId);
  });

  return {
    id: row.id,
    organizationId: row.organizationId,
    title: row.title,
    subject: row.subject,
    grade: row.grade,
    maxScore: row.maxScore,
    examPaper: row.examPaperText,
    specTable: row.specTableJson,
    guideNotice: EXAM_GUIDE_2025_NOTICE,
  };
}

export async function getExamSpecAnswerKeyForUser(userId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [row] = await db.select().from(examSpecs).where(eq(examSpecs.id, id)).limit(1);
  if (!row) throw new SchoolModuleNotFoundError("جدول المواصفات غير موجود");

  await db.transaction(async tx => {
    const { member } = await requireActiveOrgMemberInTx(tx, userId, row.organizationId);
    if (row.creatorUserId === userId || member.role === "owner") {
      return;
    }
    const isAcademic = await hasAcademicRoleInTx(tx, userId, row.organizationId);
    if (isAcademic) {
      return;
    }
    if (member.role === "admin") {
      // Also verify admin does not only hold a non-academic role assignment
      const allActiveAssigns = await tx
        .select({
          rolePackId: workAssignments.rolePackId,
          status: workAssignments.status,
          startsAt: workAssignments.startsAt,
          endsAt: workAssignments.endsAt,
        })
        .from(workAssignments)
        .where(
          and(
            eq(workAssignments.organizationId, row.organizationId),
            eq(workAssignments.assigneeUserId, userId),
            eq(workAssignments.status, "active"),
          ),
        );
      const now = new Date();
      const assigns = allActiveAssigns.filter(a =>
        isAssignmentWritableNow({ status: "active", startsAt: a.startsAt, endsAt: a.endsAt }, now),
      );
      if (
        assigns.length > 0 &&
        !assigns.some(
          a =>
            a.rolePackId === "deputy-academic" ||
            a.rolePackId === "principal" ||
            a.rolePackId === "teacher-general",
        )
      ) {
        throw new SchoolModuleAccessError("مفتاح التصحيح محصور بالمُعد والوكيل التعليمي وقائد المدرسة");
      }
      return;
    }
    throw new SchoolModuleAccessError("مفتاح التصحيح محصور بالمُعد والوكيل التعليمي وقائد المدرسة");
  });

  return {
    id: row.id,
    answerKey: row.answerKeyJson,
  };
}

function normalizeGradeImportRows(
  rows?: Array<{ studentCode: string; score: number | string | null }>,
): Array<{ studentCode: string; score: number | string | null }> | undefined {
  if (!rows) return undefined;
  return rows.map(r => {
    const norm = normalizeDiagnosticScoreToken(r.score);
    const val = norm.contractToken;
    return {
      studentCode: r.studentCode,
      score:
        val === null || val === undefined
          ? null
          : typeof val === "number" || typeof val === "string"
            ? val
            : String(val),
    };
  });
}

function normalizeGradeImportCsv(csvContent?: string): string | undefined {
  if (typeof csvContent !== "string") return undefined;
  const { matrix } = parseFlexibleCsvMatrix(csvContent);
  if (matrix.length === 0) return csvContent;
  return matrix
    .map(cells => {
      if (cells.length < 2) return cells.map(escapeCsvCell).join(",");
      const next = [...cells];
      const norm = normalizeDiagnosticScoreToken(cells[1]);
      next[1] =
        norm.contractToken === null || norm.contractToken === undefined
          ? ""
          : String(norm.contractToken);
      return next.map(escapeCsvCell).join(",");
    })
    .join("\n");
}

export async function importGradeScoresForUser(
  userId: number,
  input: {
    organizationId?: number;
    examId?: number;
    scaleMax?: number;
    csvContent?: string;
    rows?: Array<{ studentCode: string; score: number | string | null }>;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  let effectiveOrgId = input.organizationId;
  let effectiveScaleMax = input.scaleMax ?? 20;

  if (input.examId !== undefined) {
    const [exam] = await db.select().from(examSpecs).where(eq(examSpecs.id, input.examId)).limit(1);
    if (!exam) throw new SchoolModuleNotFoundError("الاختبار المحدد غير موجود");
    if (effectiveOrgId !== undefined && effectiveOrgId !== exam.organizationId) {
      throw new SchoolModuleAccessError("الاختبار لا يتبع المدرسة المحددة");
    }
    effectiveOrgId = exam.organizationId;
    effectiveScaleMax = input.scaleMax ?? exam.maxScore;
  }

  if (effectiveOrgId !== undefined) {
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, effectiveOrgId!);
    });
  }

  let parsed: ReturnType<typeof parseGradeScores>;
  try {
    parsed = parseGradeScores({
      scaleMax: effectiveScaleMax,
      csvContent: normalizeGradeImportCsv(input.csvContent),
      rows: normalizeGradeImportRows(input.rows),
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  const [inserted] = await db.insert(schoolModuleRecords).values({
    moduleCode: "GRADE-ANALYZE",
    ownerType: effectiveOrgId ? "organization" : "personal",
    ownerUserId: effectiveOrgId ? null : userId,
    organizationId: effectiveOrgId ?? null,
    creatorUserId: userId,
    linkedSourceCode: input.examId ? "EXAM-SPEC" : null,
    linkedSourceRef: input.examId ? String(input.examId) : null,
    title: input.examId ? `تحليل نتائج اختبار #${input.examId}` : "تحليل الدرجات المستوردة",
    status: "verified_analysis",
    revision: 1,
    payloadJson: {
      examId: input.examId ?? null,
      scaleMax: effectiveScaleMax,
      ...parsed,
    },
  });

  return {
    analysisId: Number(inserted.insertId),
    ...parsed,
  };
}

export async function saveGradeAnalysisForUser(
  userId: number,
  input: {
    organizationId: number;
    examId?: number;
    title?: string;
    subject?: string;
    grade?: string;
    maxScore: number;
    rows: Array<{ studentCode: string; score: number | string | null }>;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
    if (input.examId !== undefined) {
      const [exam] = await tx
        .select()
        .from(examSpecs)
        .where(eq(examSpecs.id, input.examId))
        .limit(1);
      if (!exam || exam.organizationId !== input.organizationId) {
        throw new SchoolModuleAccessError("الاختبار المحدد غير موجود في هذه المدرسة");
      }
    }
  });

  let parsed: ReturnType<typeof parseGradeScores>;
  try {
    parsed = parseGradeScores({
      scaleMax: input.maxScore,
      rows: normalizeGradeImportRows(input.rows),
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  const title = input.title?.trim() || "تحليل نتائج الطلاب";
  const [inserted] = await db.insert(schoolModuleRecords).values({
    moduleCode: "GRADE-ANALYZE",
    ownerType: "organization",
    ownerUserId: null,
    organizationId: input.organizationId,
    creatorUserId: userId,
    linkedSourceCode: input.examId ? "EXAM-SPEC" : null,
    linkedSourceRef: input.examId ? String(input.examId) : null,
    title: title.slice(0, 255),
    status: "verified_analysis",
    revision: 1,
    payloadJson: {
      examId: input.examId ?? null,
      subject: input.subject ?? null,
      grade: input.grade ?? null,
      scaleMax: input.maxScore,
      ...parsed,
    },
  });

  return {
    id: Number(inserted.insertId),
    ...parsed,
  };
}

export async function loadGradeAnalysisRowsForExport(
  userId: number,
  input: {
    organizationId?: number;
    examId?: number;
    analysisId?: number;
  },
): Promise<{ title: string; rows: Array<Record<string, unknown>> }> {
  const db = await getDb();
  if (!db) return { title: "تحليل الدرجات", rows: [] };

  if (input.organizationId !== undefined) {
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, input.organizationId!);
    });
  }

  if (input.analysisId !== undefined) {
    const [rec] = await db
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.analysisId),
          eq(schoolModuleRecords.moduleCode, "GRADE-ANALYZE"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1);
    if (!rec) throw new SchoolModuleNotFoundError("سجل تحليل الدرجات غير موجود");
    if (rec.ownerType === "personal") {
      if (rec.ownerUserId !== userId) throw new SchoolModuleAccessError();
    } else if (rec.organizationId) {
      await db.transaction(async tx => {
        await requireActiveOrgMemberInTx(tx, userId, rec.organizationId!);
      });
    }
    const payload = rec.payloadJson as { rows?: Array<Record<string, unknown>> };
    return { title: rec.title, rows: payload.rows ?? [] };
  }

  if (input.examId !== undefined) {
    const [exam] = await db
      .select()
      .from(examSpecs)
      .where(eq(examSpecs.id, input.examId))
      .limit(1);
    if (!exam) throw new SchoolModuleNotFoundError("الاختبار المحدد غير موجود");
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, exam.organizationId);
    });

    const [latest] = await db
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, exam.organizationId),
          eq(schoolModuleRecords.moduleCode, "GRADE-ANALYZE"),
          eq(schoolModuleRecords.linkedSourceRef, String(exam.id)),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .limit(1);

    const payload = (latest?.payloadJson ?? {}) as { rows?: Array<Record<string, unknown>> };
    return {
      title: latest?.title ?? `تحليل نتائج ${exam.title}`,
      rows: payload.rows ?? [],
    };
  }

  return { title: "تحليل الدرجات", rows: [] };
}

export async function exportGradeAnalysisForUser(
  userId: number,
  input: {
    examId?: number;
    analysisId?: number;
    organizationId?: number;
    title?: string;
    rows?: Array<Record<string, unknown>>;
  },
) {
  let rows = input.rows;
  let title = input.title?.trim() || "تحليل الدرجات";

  if (!rows || rows.length === 0) {
    const loaded = await loadGradeAnalysisRowsForExport(userId, input);
    rows = loaded.rows;
    if (!input.title) title = loaded.title;
  } else if (input.organizationId !== undefined) {
    const db = await getDb();
    if (!db) throw new Error("Database not available");
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, input.organizationId!);
    });
  }

  const exported = await exportStructuredXlsx({
    title,
    kind: "grade-analysis",
    columns: [
      { header: "رمز الطالب", key: "studentCode", width: 24 },
      { header: "الدرجة", key: "score", width: 16 },
    ],
    rows: rows.map(r => ({
      studentCode: r.studentCode ?? r.name ?? r.student ?? "",
      score: r.score !== undefined && r.score !== null ? r.score : (r.grade ?? null),
    })),
  });

  return {
    base64: exported.base64,
    sha256: exported.sha256,
    filename: exported.filename,
    mimeType: exported.mimeType,
    sheetNames: exported.sheetNames,
    rowCount: exported.rowCount,
  };
}

// ===========================================================================
// 5. CERT-BATCH — Batch Certificates & Single-QR Revocation
// ===========================================================================

export async function preflightCertBatchForUser(
  userId: number,
  input: {
    organizationId: number;
    rows?: CertBatchInputRow[];
    csvContent?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
  });

  try {
    return preflightCertificateBatch({
      rows: input.rows,
      csvContent: input.csvContent,
    });
  } catch (error) {
    rethrowDiagError(error);
  }
}

export async function generateCertBatchForUser(
  userId: number,
  input: {
    organizationId: number;
    workItemId?: number;
    assignmentId?: number;
    title?: string;
    rows?: CertBatchInputRow[];
    csvContent?: string;
  },
) {
  let preflight: ReturnType<typeof preflightCertificateBatch>;
  try {
    preflight = preflightCertificateBatch({
      rows: input.rows,
      csvContent: input.csvContent,
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  if (!preflight.canIssue) {
    const firstReason = preflight.errors[0]?.reason ?? "فشل فحص ما قبل الإصدار للشهادات";
    throw new SchoolModuleValidationError(
      `PREFLIGHT_BLOCKED: ${firstReason}`,
    );
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const batchResult = await db.transaction(async tx => {
    const { org } = await requireActiveOrgMemberInTx(tx, userId, input.organizationId, [
      "owner",
      "admin",
      "member",
    ]);
    if (input.assignmentId != null) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, userId);
    }
    if (input.workItemId != null) {
      const [linkedWork] = await tx
        .select({ id: workItems.id })
        .from(workItems)
        .where(
          and(
            eq(workItems.id, input.workItemId),
            eq(workItems.ownerType, "organization"),
            eq(workItems.ownerOrganizationId, input.organizationId),
            isNull(workItems.deletedAt),
          ),
        )
        .limit(1);
      if (!linkedWork) {
        throw new SchoolModuleValidationError("العمل المحدد غير موجود في هذه المدرسة");
      }
    }

    const { schoolName, reportIdentity } = sanitizeReportIdentity(
      (org.settings as Record<string, unknown> | null)?.reportIdentity,
      org.name,
    );

    const batchTitle = input.title?.trim() || "دفعة شهادات الشكر والتقدير";
    const [batchInserted] = await tx.insert(certBatches).values({
      organizationId: input.organizationId,
      creatorUserId: userId,
      assignmentId: input.assignmentId ?? null,
      workItemId: input.workItemId ?? null,
      title: batchTitle.slice(0, 255),
      totalRows: preflight.totalRows,
      cleanCount: preflight.cleanCount,
      blankCount: preflight.blankCount,
      duplicateCount: preflight.duplicateCount,
      status: "issued",
      preflightJson: preflight as unknown as Record<string, unknown>,
    });
    const batchId = Number(batchInserted.insertId);

    const pendingDocs: Array<{
      recipientName: string;
      outputId: number;
      outputToken: string;
      qrUrl: string;
      snapshot: ModuleRecordFrozenSnapshot;
    }> = [];

    for (let idx = 0; idx < preflight.cleanRows.length; idx += 1) {
      const row = preflight.cleanRows[idx]!;
      const certWorkTitle = `${row.title} — ${row.name}`.slice(0, 255);

      const [workInserted] = await tx.insert(workItems).values({
        creatorUserId: userId,
        ownerType: "organization",
        ownerUserId: null,
        ownerOrganizationId: input.organizationId,
        type: "report",
        title: certWorkTitle,
        status: "approved",
        currentVersionNumber: 1,
        assignmentId: input.assignmentId ?? null,
        metadata: {
          module: "CERT-BATCH",
          batchId,
          rowIndex: idx,
        },
      });
      const workItemId = Number(workInserted.insertId);

      const outputToken = nanoid(32);
      const qrUrl = `${resolvePublicOutputOrigin()}/output/${outputToken}`;

      const snapshot: ModuleRecordFrozenSnapshot = {
        schemaVersion: 1,
        kind: "module_record",
        moduleCode: "CERT-BATCH",
        moduleTitleAr: "شهادة شكر وتقدير",
        work: {
          id: workItemId,
          title: certWorkTitle,
          ownerType: "organization",
          ownerOrganizationId: input.organizationId,
        },
        ...(reportIdentity ? { reportIdentity } : {}),
        sections: [
          {
            title: row.title,
            paragraphs: [
              `تُمنح هذه الشهادة إلى: ${row.name}${row.role ? ` (${row.role})` : ""}`,
              `الجهة المصدرة: ${schoolName} · تاريخ الإصدار: ${row.date}`,
            ],
          },
        ],
        notices: ["وثيقة تقدير صادرة من المدرسة (لا تُثبت حضورًا تدريبيًا بمفردها دون سجل حضور)."],
        capturedAt: new Date().toISOString(),
        shareReference: {
          url: qrUrl,
          label: "رمز التحقق من الشهادة",
        },
      };

      const [verInserted] = await tx.insert(workVersions).values({
        workItemId,
        versionNumber: 1,
        createdByUserId: userId,
        reason: "إصدار شهادة ضمن دفعة جماعية",
        snapshot: snapshot as unknown as Record<string, unknown>,
      });
      const workVersionId = Number(verInserted.insertId);

      // Required by publicOutput.resolve: an approved review for this exact workVersionId
      await tx.insert(reviews).values({
        workVersionId,
        requestedByUserId: userId,
        reviewerUserId: userId,
        status: "approved",
        decidedAt: new Date(),
        decisionNote: "اعتماد إصدار الشهادة ضمن الدفعة",
      });

      const [outInserted] = await tx.insert(outputs).values({
        workVersionId,
        createdByUserId: userId,
        type: "qr",
        visibility: "public",
        token: outputToken,
      });
      const outputId = Number(outInserted.insertId);

      await tx.insert(certItems).values({
        batchId,
        organizationId: input.organizationId,
        rowIndex: idx,
        recipientName: row.name.slice(0, 255),
        certTitle: row.title.slice(0, 255),
        issuedDate: row.date.slice(0, 64),
        workVersionId,
        outputId,
        outputToken,
        qrUrl,
      });

      pendingDocs.push({
        recipientName: row.name,
        outputId,
        outputToken,
        qrUrl,
        snapshot,
      });
    }

    return { batchId, pendingDocs };
  });

  const certificates = await Promise.all(
    batchResult.pendingDocs.map(async doc => {
      const docxBuf = await renderReportWorkVersionDocx(doc.snapshot, 1);
      return {
        recipientName: doc.recipientName,
        outputId: doc.outputId,
        outputToken: doc.outputToken,
        qrUrl: doc.qrUrl,
        docxBase64: docxBuf.toString("base64"),
      };
    }),
  );

  return {
    batchId: batchResult.batchId,
    certificates,
  };
}

// ===========================================================================
// 6. DEV-IND — Individual Employee PD Plan (Two-Party Agreement, Isolated from SPED-IEP)
// ===========================================================================

export async function createDevIndForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    userId: number;
    standardKey: string;
    title: string;
    dueDate?: string;
    successCriteria?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);
    await requireActiveOrgMemberInTx(tx, input.userId, input.organizationId);

    if (actorUserId !== input.userId && member.role !== "owner" && member.role !== "admin") {
      throw new SchoolModuleAccessError(
        "لا تملك صلاحية إنشاء خطة تطوير فردية لموظف آخر",
      );
    }

    const payload = {
      userId: input.userId,
      standardKey: input.standardKey.trim(),
      title: input.title.trim(),
      dueDate: input.dueDate?.trim() || null,
      successCriteria: input.successCriteria?.trim() || null,
      recordType: "employee_dev_ind" as const,
      employeeApproved: false,
      principalApproved: false,
      proofAssetId: null as number | null,
    };

    const parsedDueDate = parseOptionalRiyadhDueDate(input.dueDate);
    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "DEV-IND",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assigneeUserId: input.userId,
      title: input.title.trim().slice(0, 255),
      status: "proposed",
      dueDate: parsedDueDate,
      revision: 1,
      payloadJson: payload,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      userId: input.userId,
      standardKey: payload.standardKey,
      title: payload.title,
      status: "proposed" as const,
      recordType: "employee_dev_ind" as const,
      employeeApproved: false,
      principalApproved: false,
    };
  });
}

export async function approveDevIndForUser(actorUserId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, id),
          eq(schoolModuleRecords.moduleCode, "DEV-IND"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("خطة التطوير الفردية غير موجودة");
    }

    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, current.organizationId);
    if (current.status === "evaluated") {
      throw new SchoolModuleConflictError(
        "تم تقييم وإغلاق خطة التطوير الفردية ولا يمكن إعادة فتحها أو تعديل اعتمادها",
      );
    }

    const payload = { ...(current.payloadJson as Record<string, unknown>) };
    const targetUserId = Number(payload.userId ?? current.assigneeUserId ?? 0);

    let employeeApproved = Boolean(payload.employeeApproved);
    let principalApproved = Boolean(payload.principalApproved);

    if (member.role === "owner" || member.role === "admin") {
      if (actorUserId === targetUserId) {
        employeeApproved = true;
      }
      principalApproved = true;
    } else if (actorUserId === targetUserId) {
      employeeApproved = true;
    } else {
      throw new SchoolModuleAccessError(
        "الموافقة على خطة التطوير الفردية محصورة بالموظف المعني ومدير المدرسة",
      );
    }

    const nextStatus = principalApproved ? "agreed_active" : "proposed";
    payload.employeeApproved = employeeApproved;
    payload.principalApproved = principalApproved;

    const updated = await tx
      .update(schoolModuleRecords)
      .set({
        status: nextStatus,
        revision: current.revision + 1,
        payloadJson: payload,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );
    const affected = Number(
      ((Array.isArray(updated) ? updated[0] : updated) as { affectedRows?: number } | undefined)
        ?.affectedRows ?? 0,
    );
    if (affected !== 1) {
      throw new SchoolModuleConflictError();
    }

    return {
      id: current.id,
      status: nextStatus,
      employeeApproved,
      principalApproved,
    };
  });
}

export async function transitionDevIndForUser(
  actorUserId: number,
  input: {
    id: number;
    nextStatus: "agreed_active" | "evaluated";
    proofAssetId?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.id),
          eq(schoolModuleRecords.moduleCode, "DEV-IND"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("خطة التطوير الفردية غير موجودة");
    }

    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, current.organizationId);
    const payload = { ...(current.payloadJson as Record<string, unknown>) };
    const targetUserId = Number(payload.userId ?? current.assigneeUserId ?? 0);

    if (
      actorUserId !== targetUserId &&
      member.role !== "owner" &&
      member.role !== "admin"
    ) {
      throw new SchoolModuleAccessError("لا تملك صلاحية تحديث حالة خطة التطوير الفردية");
    }

    if (current.status === "evaluated") {
      throw new SchoolModuleConflictError(
        "تم تقييم وإغلاق خطة التطوير الفردية ولا يمكن إعادة فتحها أو تغيير حالتها",
      );
    }

    if (input.nextStatus === "agreed_active") {
      if (member.role !== "owner" && member.role !== "admin") {
        throw new SchoolModuleAccessError(
          "اعتماد خطة التطوير الفردية يتطلب موافقة مدير المدرسة عبر مسار الاعتماد",
        );
      }
      throw new SchoolModuleConflictError(
        "يتم اعتماد خطة التطوير الفردية عبر مسار الاعتماد الثنائي (devInd.approve) فقط",
      );
    }

    let proofAssetId: number | null =
      typeof payload.proofAssetId === "number" ? payload.proofAssetId : null;

    if (input.nextStatus === "evaluated") {
      if (current.status !== "agreed_active" || !Boolean(payload.principalApproved)) {
        throw new SchoolModuleConflictError(
          "يجب أن تكون الخطة معتمدة من مدير المدرسة (agreed_active) قبل إغلاقها بالتقييم",
        );
      }
      if (!input.proofAssetId) {
        throw new SchoolModuleValidationError(
          "يتطلب تقييم خطة التطوير الفردية إرفاق شاهد أثر فعلي (proofAssetId)",
        );
      }
      const [asset] = await tx
        .select()
        .from(assets)
        .where(and(eq(assets.id, input.proofAssetId), isNull(assets.deletedAt)))
        .limit(1);
      if (!asset) {
        throw new SchoolModuleValidationError("شاهد الأثر المحدد غير موجود");
      }
      if (
        asset.ownerType === "organization" &&
        asset.ownerOrganizationId !== current.organizationId
      ) {
        throw new SchoolModuleAccessError("شاهد الأثر يتبع مدرسة أخرى");
      }
      if (
        asset.ownerType === "personal" &&
        asset.ownerUserId !== targetUserId &&
        asset.ownerUserId !== actorUserId
      ) {
        throw new SchoolModuleAccessError("لا تملك صلاحية ربط هذا الشاهد الشخصي");
      }
      proofAssetId = asset.id;
      payload.proofAssetId = proofAssetId;
    }

    const updated = await tx
      .update(schoolModuleRecords)
      .set({
        status: input.nextStatus,
        revision: current.revision + 1,
        payloadJson: payload,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );
    const affected = Number(
      ((Array.isArray(updated) ? updated[0] : updated) as { affectedRows?: number } | undefined)
        ?.affectedRows ?? 0,
    );
    if (affected !== 1) {
      throw new SchoolModuleConflictError();
    }

    return {
      id: current.id,
      status: input.nextStatus,
      proofAssetId,
    };
  });
}

export async function listDevIndForUser(actorUserId: number, organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, organizationId);
  });

  // Strictly query moduleCode === "DEV-IND" (zero leakage from SPED-IEP)
  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, organizationId),
        eq(schoolModuleRecords.moduleCode, "DEV-IND"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  return {
    items: rows.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return {
        id: r.id,
        userId: Number(p.userId ?? r.assigneeUserId ?? 0),
        standardKey: String(p.standardKey ?? ""),
        title: r.title,
        status: r.status,
        recordType: "employee_dev_ind" as const,
        dueDate: typeof p.dueDate === "string" ? p.dueDate : null,
        proofAssetId: typeof p.proofAssetId === "number" ? p.proofAssetId : null,
      };
    }),
  };
}

// ===========================================================================
// 7. SUP-VISIT — Supervisory Visit (Isolated from Official Performance)
// ===========================================================================

export async function createSupVisitForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    teacherUserId: number;
    classRoom?: string;
    toolVersion?: string;
    toolScore: number;
    toolMax: number;
    recommendation: string;
    dueDate?: string;
  },
) {
  if (!Number.isFinite(input.toolMax) || input.toolMax <= 0) {
    throw new SchoolModuleValidationError("يجب أن تكون الدرجة العظمى لأداة الزيارة أكبر من صفر");
  }
  if (!Number.isFinite(input.toolScore) || input.toolScore < 0 || input.toolScore > input.toolMax) {
    throw new SchoolModuleValidationError("درجة الزيارة خارج نطاق الأداة");
  }
  const normalizedRecommendation = input.recommendation.trim();
  if (!normalizedRecommendation) {
    throw new SchoolModuleValidationError("أدخل توصية تطويرية واضحة للزيارة الإشرافية");
  }
  const parsedDueDate = parseOptionalRiyadhDueDate(input.dueDate);

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);
    const hasAcademicAssign = await hasAcademicRoleInTx(tx, actorUserId, input.organizationId);
    if (
      member.role !== "owner" &&
      member.role !== "admin" &&
      member.role !== "reviewer" &&
      !hasAcademicAssign
    ) {
      throw new SchoolModuleAccessError("توثيق الزيارة الإشرافية مقتصر على المشرف والمراجع والقيادة");
    }

    await requireActiveOrgMemberInTx(tx, input.teacherUserId, input.organizationId);

    const visitScore = `${input.toolScore}/${input.toolMax}`;
    const followUpAction = {
      dueDate: input.dueDate?.trim() || null,
      recommendation: normalizedRecommendation,
      ownerUserId: input.teacherUserId,
    };

    const payloadJson = {
      teacherUserId: input.teacherUserId,
      classRoom: input.classRoom?.trim() || null,
      toolVersion: input.toolVersion?.trim() || "v2",
      toolScore: input.toolScore,
      toolMax: input.toolMax,
      visitScore,
      doesNotAffectOfficialPerformance: true,
      followUpAction,
    };

    // Stored strictly in school_module_records; NEVER directly mutates assetStandardLinks or TCH-EVID!
    // Emits a non-mutating D007 evidence capture suggestion receipt requiring explicit educator confirmation.
    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "SUP-VISIT",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assigneeUserId: input.teacherUserId,
      title: `زيارة إشرافية${input.classRoom ? ` — ${input.classRoom}` : ""}`.slice(0, 255),
      status: "action_assigned_to_school",
      dueDate: parsedDueDate,
      revision: 1,
      payloadJson,
    });

    const recordId = Number(inserted.insertId);
    const d007EvidenceCaptureSuggestion: D007EvidenceCaptureSuggestion = {
      sourceModuleCode: "SUP-VISIT",
      sourceRecordId: recordId,
      requiresEducatorConfirmation: true,
      autoMutatesOfficialStandards: false,
      suggestedCriterionKeys: ["SA-TEACHER-PERF-02"],
      suggestedEtecIndicators: ["2-1-2-1"],
      summaryAr: `توثيق استرشادي لزيارة إشرافية (${visitScore}) — لا يؤثر تلقائياً على التقييم الرسمي للأداء الوظيفي`,
    };

    return {
      id: recordId,
      organizationId: input.organizationId,
      teacherUserId: input.teacherUserId,
      classRoom: payloadJson.classRoom,
      toolVersion: payloadJson.toolVersion,
      visitScore,
      doesNotAffectOfficialPerformance: true as const,
      followUpAction,
      d007EvidenceCaptureSuggestion,
    };
  });
}

export async function listSupVisitsForSchoolForUser(actorUserId: number, organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, organizationId);
  });

  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, organizationId),
        eq(schoolModuleRecords.moduleCode, "SUP-VISIT"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  return {
    items: rows.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return {
        id: r.id,
        organizationId: r.organizationId!,
        teacherUserId: Number(p.teacherUserId ?? r.assigneeUserId ?? 0),
        classRoom: typeof p.classRoom === "string" ? p.classRoom : null,
        toolVersion: typeof p.toolVersion === "string" ? p.toolVersion : "v2",
        visitScore: typeof p.visitScore === "string" ? p.visitScore : "0/0",
        doesNotAffectOfficialPerformance: true as const,
        followUpAction: p.followUpAction as {
          dueDate: string | null;
          recommendation: string;
          ownerUserId: number;
        },
      };
    }),
  };
}

// ===========================================================================
// 8. Role Discovery Provider for `#13` Modules
// ===========================================================================

let providerRegistered = false;

export function registerDiagnosticsRoleDiscoveryProvider(): void {
  if (providerRegistered) return;
  providerRegistered = true;

  registerRoleDiscoveryProvider(async ctx => {
    const db = await getDb();
    if (!db) return [];

    const allowedModuleCodes = new Set<string>();
    for (const a of ctx.assignments) {
      for (const code of getRolePack(a.rolePackId)?.moduleCodes ?? []) {
        allowedModuleCodes.add(code);
      }
    }
    if (ctx.membershipRole === "owner") {
      for (const c of [
        "DIAG-PAIR",
        "DIAG-PLAN",
        "NAFS-PLAN",
        "EXAM-SPEC",
        "GRADE-ANALYZE",
        "CERT-BATCH",
        "DEV-IND",
        "SUP-VISIT",
      ]) {
        allowedModuleCodes.add(c);
      }
    } else if (ctx.membershipRole === "reviewer") {
      allowedModuleCodes.add("SUP-VISIT");
    } else if (ctx.membershipRole === "member") {
      for (const c of [
        "DIAG-PAIR",
        "DIAG-PLAN",
        "EXAM-SPEC",
        "GRADE-ANALYZE",
        "DEV-IND",
      ]) {
        allowedModuleCodes.add(c);
      }
    }

    const defaultRolePack =
      ctx.assignments[0]?.rolePackId ??
      (ctx.membershipRole === "owner"
        ? "principal"
        : ctx.membershipRole === "reviewer"
          ? "reviewer-supervisor"
          : ctx.membershipRole === "admin"
            ? "deputy-student"
            : "teacher-general");

    const matchingAssignment = (moduleCode: string) =>
      ctx.assignments.find(a =>
        (getRolePack(a.rolePackId)?.moduleCodes ?? []).includes(moduleCode),
      ) ?? null;

    const items: RoleDiscoveryItem[] = [];

    const [pairs, specs, batches] = await Promise.all([
      allowedModuleCodes.has("DIAG-PAIR")
        ? db
            .select()
            .from(diagnosticPairs)
            .where(eq(diagnosticPairs.organizationId, ctx.organizationId))
            .orderBy(desc(diagnosticPairs.id))
            .limit(10)
        : Promise.resolve([]),
      allowedModuleCodes.has("EXAM-SPEC")
        ? db
            .select()
            .from(examSpecs)
            .where(eq(examSpecs.organizationId, ctx.organizationId))
            .orderBy(desc(examSpecs.id))
            .limit(10)
        : Promise.resolve([]),
      allowedModuleCodes.has("CERT-BATCH")
        ? db
            .select()
            .from(certBatches)
            .where(eq(certBatches.organizationId, ctx.organizationId))
            .orderBy(desc(certBatches.id))
            .limit(10)
        : Promise.resolve([]),
    ]);

    for (const pair of pairs) {
      const meta = SCHOOL_MODULE_METADATA["DIAG-PAIR"]!;
      const assign = matchingAssignment("DIAG-PAIR");
      const total = pair.pairedCount + pair.excludedCount;
      items.push({
        id: `diag-pair:${pair.id}`,
        sourceKind: "module_record",
        assignment: assign,
        rolePackId: assign?.rolePackId ?? defaultRolePack,
        workType: meta.workType,
        moduleCode: "DIAG-PAIR",
        title: pair.title,
        titleAr: pair.title,
        route: meta.routePath,
        routePath: meta.routePath,
        dueDate: null,
        status: pair.pairedCount > 0 ? "paired_complete" : "pre_recorded",
        denominatorBadge: `${pair.pairedCount}/${Math.max(1, total)}`,
        priorityRank: 2,
      });
    }

    for (const spec of specs) {
      const meta = SCHOOL_MODULE_METADATA["EXAM-SPEC"]!;
      const assign = matchingAssignment("EXAM-SPEC");
      items.push({
        id: `exam-spec:${spec.id}`,
        sourceKind: "module_record",
        assignment: assign,
        rolePackId: assign?.rolePackId ?? defaultRolePack,
        workType: meta.workType,
        moduleCode: "EXAM-SPEC",
        title: spec.title,
        titleAr: spec.title,
        route: meta.routePath,
        routePath: meta.routePath,
        dueDate: null,
        status: "ready_for_use",
        denominatorBadge: `${spec.totalWeight}/100`,
        priorityRank: 2,
      });
    }

    for (const batch of batches) {
      const meta = SCHOOL_MODULE_METADATA["CERT-BATCH"]!;
      const assign = matchingAssignment("CERT-BATCH");
      items.push({
        id: `cert-batch:${batch.id}`,
        sourceKind: "module_record",
        assignment: assign,
        rolePackId: assign?.rolePackId ?? defaultRolePack,
        workType: meta.workType,
        moduleCode: "CERT-BATCH",
        title: batch.title,
        titleAr: batch.title,
        route: meta.routePath,
        routePath: meta.routePath,
        dueDate: null,
        status: batch.status,
        denominatorBadge: `${batch.cleanCount}/${Math.max(1, batch.totalRows)}`,
        priorityRank: 2,
      });
    }

    return items;
  });
}

registerDiagnosticsRoleDiscoveryProvider();

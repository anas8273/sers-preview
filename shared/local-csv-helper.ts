export const LOCAL_GRADE_CSV_MAX_BYTES = 1_000_000;
export const LOCAL_GRADE_CSV_MAX_ROWS = 1_000;
export const LOCAL_GRADE_CSV_MAX_COLUMNS = 2;
export const LOCAL_GRADE_CSV_MAX_CELL_CHARS = 256;
export const LOCAL_GRADE_CSV_MAX_NAME_CHARS = 200;
export const LOCAL_GRADE_CSV_MAX_SCORE = 1_000;

export type LocalGradeCsvRow = { name: string; score: number };
export type LocalGradeCsvEntry = {
  rowNumber: number;
  name: string;
  score: number | null;
  status: "graded" | "absent" | "exempt";
};
export type LocalGradeCsvInvalidRow = {
  rowNumber: number;
  columnNumber?: number;
  name: string;
  rawScore: string;
  score: number | null;
  reason: string;
};
export type LocalGradeCsvDuplicateRow = {
  rowNumber: number;
  firstRowNumber: number;
  name: string;
  rawScore: string;
};
export type LocalGradeCsvResult = {
  rows: LocalGradeCsvRow[];
  entries: LocalGradeCsvEntry[];
  invalidRows: LocalGradeCsvInvalidRow[];
  duplicateRows: LocalGradeCsvDuplicateRow[];
  warnings: string[];
  hasHeaderDetected?: boolean;
};

export interface ParseLocalGradeCsvOptions {
  /** Optional dynamic scale maximum (e.g. 20 so 12/20 is valid and 25/20 is rejected with exact row/col). */
  maxScore?: number;
  /** Optional explicit override for Row-1 header detection (defaults to safe auto-detection). */
  hasHeader?: boolean;
}

const ABSENT_TOKEN_RE = /^(?:غائب|غائبة|غ|غياب|absent|ab)$/i;
const EXEMPT_TOKEN_RE = /^(?:معفى|معفاة|معفي|exempt|ex)$/i;
const CSV_STUDENT_HEADER_RE = /^(?:الاسم|اسم\s*الطالب(?:ة)?|الطالب(?:ة)?|رمز\s*الطالب(?:ة)?|الرمز|رقم\s*الطالب|student(?:\s*(?:name|code|id))?|name|code|id)$/i;
const CSV_SCORE_HEADER_RE = /^(?:الدرجة|الدرجه|درجة|درجه|النتيجة|النتيجه|المجموع|الاختبار|score|grade|mark|total|result)$/i;

function isLikelyCsvHeaderRow(cells: string[], delimiter: string): boolean {
  if (cells.length !== LOCAL_GRADE_CSV_MAX_COLUMNS) return false;
  const col1 = normalizeDigits(cells[0] ?? "").trim();
  const col2Raw = normalizeDigits(cells[1] ?? "").trim();
  const col2 = delimiter !== "," ? col2Raw.replace(/(\d)[,،](\d)/g, "$1.$2") : col2Raw;
  if (!col1 || !col2) return false;
  // Never treat a row with a numeric score, absent, or exempt token as a header (protects "الطالب ١, 0" / "أحمد, 12").
  if (/^-?(?:\d+)(?:\.\d+)?$/.test(col2) || ABSENT_TOKEN_RE.test(col2) || EXEMPT_TOKEN_RE.test(col2)) {
    return false;
  }
  return CSV_STUDENT_HEADER_RE.test(col1) || CSV_SCORE_HEADER_RE.test(col2);
}

function normalizeDigits(value: string) {
  return value
    .replace(/[٠-٩۰-۹]/g, digit => {
      const code = digit.charCodeAt(0);
      return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
    })
    .replace(/\u066B/g, ".");
}

function detectDelimiter(input: string): string {
  const firstLine = input.split(/\r?\n/, 1)[0] ?? "";
  let inQuotes = false;
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0, "،": 0 };
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && ch in counts) {
      counts[ch]! += 1;
    }
  }
  if (counts["\t"]! > 0) return "\t";
  if (counts[";"]! > 0) return ";";
  if (counts["،"]! > 0 && counts[","]! === 0) return "،";
  return ",";
}

function parseCsvRows(input: string): { rows: string[][]; delimiter: string } {
  const delimiter = detectDelimiter(input);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let justClosedQuote = false;

  const pushCell = () => {
    row.push(cell);
    cell = "";
    justClosedQuote = false;
  };
  const pushRow = () => {
    if (row.length !== 1 || row[0].trim() !== "") rows.push(row);
    row = [];
  };

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
          justClosedQuote = true;
        }
      } else {
        cell += character;
      }
      continue;
    }
    if (justClosedQuote) {
      if (character === " " || (delimiter !== "\t" && character === "\t")) continue;
      if (character === delimiter) {
        pushCell();
        continue;
      }
      if (character === "\r" || character === "\n") {
        pushCell();
        if (character === "\r" && input[index + 1] === "\n") index += 1;
        pushRow();
        continue;
      }
      throw new Error(`CSV: quoted cell has unexpected text near character ${index + 1}`);
    }
    if (character === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (character === delimiter) {
      pushCell();
    } else if (character === "\r" || character === "\n") {
      pushCell();
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      pushRow();
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error("CSV: an opening quote is not closed");
  if (cell.length > 0 || row.length > 0 || justClosedQuote) {
    pushCell();
    pushRow();
  }
  return { rows, delimiter };
}

export function parseLocalGradeCsv(input: string, options?: ParseLocalGradeCsvOptions): LocalGradeCsvResult {
  if (typeof input !== "string") throw new Error("CSV: file text is unavailable");
  const effectiveMaxScore =
    typeof options?.maxScore === "number" &&
    Number.isFinite(options.maxScore) &&
    options.maxScore > 0
      ? Math.min(options.maxScore, LOCAL_GRADE_CSV_MAX_SCORE)
      : LOCAL_GRADE_CSV_MAX_SCORE;
  const { rows, delimiter } = parseCsvRows(input.replace(/^\uFEFF/, ""));
  const hasHeaderDetected =
    rows.length > 1 &&
    (options?.hasHeader === true ||
      (options?.hasHeader !== false && isLikelyCsvHeaderRow(rows[0]!, delimiter)));
  const dataRowCount = hasHeaderDetected ? rows.length - 1 : rows.length;
  if (dataRowCount > LOCAL_GRADE_CSV_MAX_ROWS) {
    throw new Error(`CSV يحتوي على أكثر من ${LOCAL_GRADE_CSV_MAX_ROWS} صف؛ اختر ملفًا أصغر.`);
  }

  const accepted: LocalGradeCsvRow[] = [];
  const entries: LocalGradeCsvEntry[] = [];
  const invalidRows: LocalGradeCsvInvalidRow[] = [];
  const duplicateRows: LocalGradeCsvDuplicateRow[] = [];
  const warnings: string[] = [];
  const seenNames = new Map<string, number>();

  rows.forEach((cells, index) => {
    if (hasHeaderDetected && index === 0) return;
    const rowNumber = index + 1;
    if (cells.length !== LOCAL_GRADE_CSV_MAX_COLUMNS) {
      warnings.push(`الصف ${rowNumber}: يجب أن يحتوي على عمودين (اسم الطالب، الدرجة) ولم يُستورد.`);
      return;
    }
    if (cells.some(value => value.length > LOCAL_GRADE_CSV_MAX_CELL_CHARS)) {
      warnings.push(`الصف ${rowNumber}: يتجاوز طول خلية ${LOCAL_GRADE_CSV_MAX_CELL_CHARS} حرفًا ولم يُستورد.`);
      return;
    }
    const name = cells[0].trim();
    const rawScoreRaw = normalizeDigits(cells[1].trim());
    const rawScore = delimiter !== "," ? rawScoreRaw.replace(/(\d)[,،](\d)/g, "$1.$2") : rawScoreRaw;
    if (!name) {
      warnings.push(`الصف ${rowNumber}: اسم الطالب فارغ ولم يُستورد.`);
      return;
    }
    if (name.length > LOCAL_GRADE_CSV_MAX_NAME_CHARS) {
      warnings.push(`الصف ${rowNumber}: اسم الطالب يتجاوز ${LOCAL_GRADE_CSV_MAX_NAME_CHARS} حرفًا ولم يُستورد.`);
      return;
    }
    if (!rawScore) {
      warnings.push(`الصف ${rowNumber}: الدرجة فارغة وليست صفرًا؛ لم يُستورد.`);
      return;
    }

    const normNameKey = normalizeDigits(name).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
    const existingRowNumber = seenNames.get(normNameKey);
    if (existingRowNumber !== undefined) {
      duplicateRows.push({ rowNumber, firstRowNumber: existingRowNumber, name, rawScore });
      warnings.push(
        `الصف ${rowNumber}: تكرار اسم الطالب «${name}» (ورد سابقًا في الصف ${existingRowNumber}) — لم يُحتسب مرتين.`,
      );
      return;
    }
    seenNames.set(normNameKey, rowNumber);

    if (ABSENT_TOKEN_RE.test(rawScore)) {
      entries.push({ rowNumber, name, score: null, status: "absent" });
      return;
    }
    if (EXEMPT_TOKEN_RE.test(rawScore)) {
      entries.push({ rowNumber, name, score: null, status: "exempt" });
      return;
    }
    const numericSigned = /^-?(?:\d+)(?:\.\d+)?$/.test(rawScore) ? Number(rawScore) : null;
    if (numericSigned === null || !Number.isFinite(numericSigned) || numericSigned < 0 || numericSigned > effectiveMaxScore) {
      const reason =
        numericSigned !== null && numericSigned < 0
          ? `الصف ${rowNumber}، العمود 2: الدرجة السالبة (${numericSigned}) خارج النطاق المسموح (0 إلى ${effectiveMaxScore})`
          : numericSigned !== null && numericSigned > effectiveMaxScore
            ? `الصف ${rowNumber}، العمود 2: الدرجة (${numericSigned}) تتجاوز الدرجة العظمى (${effectiveMaxScore})`
            : `الصف ${rowNumber}، العمود 2: الدرجة (${rawScore}) يجب أن تكون رقمًا من 0 إلى ${effectiveMaxScore}`;
      invalidRows.push({
        rowNumber,
        columnNumber: 2,
        name,
        rawScore,
        score: numericSigned,
        reason,
      });
      warnings.push(reason);
      return;
    }
    accepted.push({ name, score: numericSigned });
    entries.push({ rowNumber, name, score: numericSigned, status: "graded" });
  });
  return { rows: accepted, entries, invalidRows, duplicateRows, warnings, hasHeaderDetected };
}

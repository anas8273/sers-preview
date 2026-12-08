import JSZip from "jszip";

export interface ParsedGradeRecord {
  studentLabel: string;
  score: number;
  percent: number;
  tier: "متفوق" | "متقدم" | "متوسط" | "يحتاج دعم";
}

export interface GradeAnalysisSummary {
  count: number;
  excludedCount: number;
  maxScore: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  passRate: number;
  detectedStudentColumn: string;
  detectedScoreColumn: string;
  masteryTiers: Array<{
    key: "excellent" | "advanced" | "average" | "support";
    label: string;
    count: number;
    percent: number;
  }>;
  distributionBuckets: Array<{
    range: string;
    count: number;
  }>;
  records: ParsedGradeRecord[];
}

const ARABIC_DIGITS_MAP: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٫": ".",
};

export function normalizeArabicDigits(raw: string): string {
  return raw.replace(/[٠-٩۰-۹٫]/g, ch => ARABIC_DIGITS_MAP[ch] ?? ch);
}

export function parseGradeNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const text = normalizeArabicDigits(String(raw ?? "").trim());
  if (!text) return null;
  if (/^(?:غائب|غ|absent|ab|na|n\/a|-|—|--|غير\s*مختبر)$/i.test(text)) return null;
  const cleaned = text.replace(/[%٪]/g, "").replace(/,/g, ".").trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseSharedStringsXml(xml: string): string[] {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const siNodes = Array.from(doc.getElementsByTagName("si"));
    return siNodes.map(si => {
      const tNodes = Array.from(si.getElementsByTagName("t"));
      return tNodes.map(t => t.textContent ?? "").join("");
    });
  }
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1];
    const tParts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      tParts.push(decodeXmlEntities(tm[1]));
    }
    strings.push(tParts.join(""));
  }
  return strings;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const rowNodes = Array.from(doc.getElementsByTagName("row"));
    const rows: string[][] = [];
    for (const rowNode of rowNodes) {
      const rowCells: string[] = [];
      const cNodes = Array.from(rowNode.getElementsByTagName("c"));
      for (const c of cNodes) {
        const ref = c.getAttribute("r") ?? "";
        const colIdx = ref ? colRefToIndex(ref) : rowCells.length;
        const type = c.getAttribute("t") ?? "";
        let value = "";
        if (type === "s") {
          const v = c.getElementsByTagName("v")[0]?.textContent?.trim() ?? "";
          const idx = Number(v);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
        } else if (type === "inlineStr") {
          const tNodes = Array.from(c.getElementsByTagName("t"));
          value = tNodes.map(t => t.textContent ?? "").join("");
        } else {
          value = c.getElementsByTagName("v")[0]?.textContent ?? "";
        }
        while (rowCells.length < colIdx) rowCells.push("");
        rowCells[colIdx] = value.trim();
      }
      if (rowCells.some(cell => cell !== "")) rows.push(rowCells);
    }
    return rows;
  }

  // Pure JS fallback for Node/Vitest environments without DOMParser
  const rows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml)) !== null) {
    const rowCells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[1])) !== null) {
      const attrs = cm[1];
      const inner = cm[2];
      if (inner === undefined) continue;
      const refMatch = /\br="([^"]+)"/i.exec(attrs);
      const typeMatch = /\bt="([^"]+)"/i.exec(attrs);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : rowCells.length;
      const type = typeMatch?.[1] ?? "";
      let value = "";
      if (type === "s") {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(inner);
        const idx = Number(vm?.[1]?.trim() ?? "");
        value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
      } else if (type === "inlineStr") {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        const parts: string[] = [];
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(inner)) !== null) parts.push(decodeXmlEntities(tm[1]));
        value = parts.join("");
      } else {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(inner);
        value = decodeXmlEntities(vm?.[1] ?? "");
      }
      while (rowCells.length < colIdx) rowCells.push("");
      rowCells[colIdx] = value.trim();
    }
    if (rowCells.some(cell => cell !== "")) rows.push(rowCells);
  }
  return rows;
}

/**
 * 100% browser-local .xlsx reader using installed JSZip + DOMParser.
 * Zero bytes are sent to any server.
 */
export async function parseXlsxRowsLocally(data: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const zip = await JSZip.loadAsync(data);
  const sharedStringsFile = zip.file("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsFile
    ? parseSharedStringsXml(await sharedStringsFile.async("string"))
    : [];

  const sheetFile =
    zip.file("xl/worksheets/sheet1.xml") ??
    zip.file(/^xl\/worksheets\/sheet\d+\.xml$/i)[0];
  if (!sheetFile) {
    throw new Error("لم يتم العثور على ورقة عمل صالحة داخل ملف Excel");
  }
  const sheetXml = await sheetFile.async("string");
  return parseWorksheetXml(sheetXml, sharedStrings);
}

/**
 * Parses CSV/TSV text (supporting comma, semicolon, Arabic comma, and tab).
 */
export function parseDelimitedRowsLocally(rawText: string): string[][] {
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];
  const lines = cleaned.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return [];

  const firstLine = lines[0];
  const delimiter = firstLine.includes("\t")
    ? "\t"
    : firstLine.includes(";")
      ? ";"
      : firstLine.includes(",")
        ? ","
        : firstLine.includes("،")
          ? "،"
          : ",";

  return lines.map(line => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

const STUDENT_HEADER_RE = /(?:اسم|طالب|طالبة|الرمز|رمز|student|name|code|id)/i;
const SCORE_HEADER_RE = /(?:درجة|الدرجة|المجموع|مجموع|النتيجة|الاختبار|score|grade|mark|total|result)/i;

export function analyzeGradeRows(rows: string[][], explicitMaxScore?: number): GradeAnalysisSummary {
  if (rows.length === 0) {
    throw new Error("الملف فارغ — أضف صفوف درجات للتحليل");
  }

  // Scan up to the first 6 rows to locate a real column header row
  // (handles Saudi Noor exports that place a school/report title banner on row 1-2).
  const scanLimit = Math.min(rows.length, 6);
  let headerRowIdx = -1;
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r];
    if (row.some(cell => SCORE_HEADER_RE.test(cell)) || (row.length >= 2 && row.some(cell => STUDENT_HEADER_RE.test(cell)))) {
      headerRowIdx = r;
      break;
    }
  }

  let hasHeader = headerRowIdx >= 0 && headerRowIdx < rows.length - 1;
  if (headerRowIdx < 0) {
    const firstRow = rows[0];
    const firstRowNumericCount = firstRow.filter(cell => parseGradeNumber(cell) !== null).length;
    hasHeader = rows.length > 1 && firstRowNumericCount < Math.ceil(firstRow.length / 2);
    headerRowIdx = hasHeader ? 0 : -1;
  }

  const colCount = Math.max(...rows.map(r => r.length), 1);
  const headers = hasHeader
    ? Array.from({ length: colCount }, (_, i) => rows[headerRowIdx][i]?.trim() || `عمود ${i + 1}`)
    : Array.from({ length: colCount }, (_, i) => `عمود ${i + 1}`);
  const dataRows = hasHeader ? rows.slice(headerRowIdx + 1) : rows;

  // Auto-detect score column
  let scoreColIdx = headers.findIndex(h => SCORE_HEADER_RE.test(h));
  if (scoreColIdx < 0) {
    let bestCol = colCount > 1 ? 1 : 0;
    let bestHits = -1;
    for (let c = 0; c < colCount; c++) {
      let hits = 0;
      for (const r of dataRows) {
        if (parseGradeNumber(r[c]) !== null) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestCol = c;
      }
    }
    scoreColIdx = bestCol;
  }

  // Auto-detect student column
  let studentColIdx = headers.findIndex((h, idx) => idx !== scoreColIdx && STUDENT_HEADER_RE.test(h));
  if (studentColIdx < 0) {
    studentColIdx = scoreColIdx === 0 && colCount > 1 ? 1 : 0;
  }

  const rawEntries: Array<{ label: string; score: number }> = [];
  let excludedCount = 0;
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const score = parseGradeNumber(row[scoreColIdx]);
    if (score === null || score < 0) {
      excludedCount++;
      continue;
    }
    const label =
      studentColIdx !== scoreColIdx && row[studentColIdx]?.trim()
        ? row[studentColIdx].trim()
        : `طالب ${i + 1}`;
    rawEntries.push({ label, score });
  }

  if (rawEntries.length === 0) {
    throw new Error("لم يتم العثور على درجات رقمية صالحة في الملف");
  }

  const scores = rawEntries.map(e => e.score);
  const observedMax = Math.max(...scores);
  const inferredMax =
    explicitMaxScore && explicitMaxScore > 0
      ? explicitMaxScore
      : observedMax <= 10
        ? 10
        : observedMax <= 20
          ? 20
          : observedMax <= 30
            ? 30
            : observedMax <= 40
              ? 40
              : observedMax <= 50
                ? 50
                : 100;
  const maxScore = Math.max(inferredMax, observedMax);

  const sorted = [...scores].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100
      : sorted[mid];
  const mean = Math.round((scores.reduce((acc, v) => acc + v, 0) / scores.length) * 100) / 100;
  const min = sorted[0];
  const max = sorted[sorted.length - 1];

  const records: ParsedGradeRecord[] = rawEntries.map(entry => {
    const percent = Math.round((entry.score / maxScore) * 1000) / 10;
    const tier: ParsedGradeRecord["tier"] =
      percent >= 90 ? "متفوق" : percent >= 80 ? "متقدم" : percent >= 60 ? "متوسط" : "يحتاج دعم";
    return { studentLabel: entry.label, score: entry.score, percent, tier };
  });

  const passedCount = records.filter(r => r.percent >= 60).length;
  const passRate = Math.round((passedCount / records.length) * 1000) / 10;

  const tierCounts = {
    excellent: records.filter(r => r.tier === "متفوق").length,
    advanced: records.filter(r => r.tier === "متقدم").length,
    average: records.filter(r => r.tier === "متوسط").length,
    support: records.filter(r => r.tier === "يحتاج دعم").length,
  };

  const pct = (c: number) => Math.round((c / records.length) * 1000) / 10;

  const distributionBuckets = [
    { range: "أقل من 50%", count: records.filter(r => r.percent < 50).length },
    { range: "50% – 59%", count: records.filter(r => r.percent >= 50 && r.percent < 60).length },
    { range: "60% – 79%", count: records.filter(r => r.percent >= 60 && r.percent < 80).length },
    { range: "80% – 89%", count: records.filter(r => r.percent >= 80 && r.percent < 90).length },
    { range: "90% – 100%", count: records.filter(r => r.percent >= 90).length },
  ];

  return {
    count: records.length,
    excludedCount,
    maxScore,
    mean,
    median,
    min,
    max,
    passRate,
    detectedStudentColumn: headers[studentColIdx] ?? "الرمز",
    detectedScoreColumn: headers[scoreColIdx] ?? "الدرجة",
    masteryTiers: [
      { key: "excellent", label: "متفوق (90% فأعلى)", count: tierCounts.excellent, percent: pct(tierCounts.excellent) },
      { key: "advanced", label: "متقدم (80% – 89%)", count: tierCounts.advanced, percent: pct(tierCounts.advanced) },
      { key: "average", label: "متوسط (60% – 79%)", count: tierCounts.average, percent: pct(tierCounts.average) },
      { key: "support", label: "يحتاج دعم (< 60%)", count: tierCounts.support, percent: pct(tierCounts.support) },
    ],
    distributionBuckets,
    records,
  };
}

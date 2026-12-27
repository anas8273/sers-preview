import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { requireActive, ResourceLimitError } from "./bounded-work";
import { RENDER_LIMITS, withDocumentRenderBudget } from "./render-limits";
import { sanitizeSpreadsheetFormulaCell } from "../shared/report-assistant";

export const MAX_XLSX_ROWS = 5_000;
export const MAX_XLSX_BYTES = 5 * 1024 * 1024;
export const XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export class XlsxExportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XlsxExportValidationError";
  }
}

export type XlsxColumnDef = {
  header: string;
  key: string;
  width?: number;
};

export type XlsxSheetInput = {
  name: string;
  columns: XlsxColumnDef[];
  rows: Array<Record<string, unknown>>;
};

export type StructuredXlsxInput = {
  title: string;
  kind?: "grade-analysis" | "grade_analysis" | "diag-pair" | "inventory-ledger" | "report-metrics" | "generic";
  sheets?: XlsxSheetInput[];
  columns?: XlsxColumnDef[];
  rows?: Array<Record<string, unknown>>;
  filename?: string;
};

export type StructuredXlsxResult = {
  buffer: Buffer;
  base64: string;
  sha256: string;
  filename: string;
  mimeType: typeof XLSX_MIME_TYPE;
  sheetNames: string[];
  rowCount: number;
};

function safeSheetName(name: string, index: number): string {
  const cleaned = name
    .replace(/[\\/?*\[\]:]/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 31);
  return cleaned || `ورقة ${index + 1}`;
}

function safeXlsxFilename(raw?: string): string {
  const base = (raw ?? "sers-export")
    .normalize("NFKC")
    .replace(/[\\/]+/g, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9\u0600-\u06FF\u0750-\u077F._ -]+/g, "")
    .trim()
    .slice(0, 100) || "sers-export";
  return base.toLowerCase().endsWith(".xlsx") ? base : `${base}.xlsx`;
}

function inferColumns(rows: Array<Record<string, unknown>>): XlsxColumnDef[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  if (keys.length === 0) {
    return [{ header: "البند", key: "item", width: 28 }, { header: "القيمة", key: "value", width: 22 }];
  }
  return keys.map(key => ({ header: key, key, width: 22 }));
}

export async function exportStructuredXlsx(input: StructuredXlsxInput): Promise<StructuredXlsxResult> {
  const rawSheets: XlsxSheetInput[] = input.sheets && input.sheets.length > 0
    ? input.sheets
    : [{
        name: input.title || "البيانات",
        columns: input.columns && input.columns.length > 0 ? input.columns : inferColumns(input.rows ?? []),
        rows: input.rows ?? [],
      }];

  const totalRows = rawSheets.reduce((sum, s) => sum + s.rows.length, 0);
  if (totalRows > MAX_XLSX_ROWS) {
    throw new ResourceLimitError(`عدد الصفوف (${totalRows}) يتجاوز الحد المسموح (${MAX_XLSX_ROWS})`, 413);
  }

  return withDocumentRenderBudget(async signal => {
    requireActive(signal);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "SERS";
    workbook.created = new Date("2026-01-01T00:00:00Z");
    workbook.modified = new Date("2026-01-01T00:00:00Z");

    const sheetNames: string[] = [];
    const usedNames = new Set<string>();

    for (let i = 0; i < rawSheets.length; i += 1) {
      requireActive(signal);
      const sheetInput = rawSheets[i]!;
      let sheetName = safeSheetName(sheetInput.name, i);
      let suffix = 2;
      while (usedNames.has(sheetName)) {
        sheetName = safeSheetName(`${sheetName.slice(0, 27)}-${suffix}`, i);
        suffix += 1;
      }
      usedNames.add(sheetName);
      sheetNames.push(sheetName);

      const worksheet = workbook.addWorksheet(sheetName, {
        views: [{ rightToLeft: true }],
      });

      const columns = sheetInput.columns.length > 0 ? sheetInput.columns : inferColumns(sheetInput.rows);
      worksheet.columns = columns.map(col => ({
        header: String(sanitizeSpreadsheetFormulaCell(col.header) ?? col.key),
        key: col.key,
        width: col.width ?? 22,
      }));

      const headerRow = worksheet.getRow(1);
      headerRow.font = { bold: true };
      headerRow.alignment = { horizontal: "right", vertical: "middle" };

      const EXPLICIT_SCORE_KEYS = new Set([
        "score",
        "grade",
        "preScore",
        "postScore",
        "total",
        "الدرجة",
      ]);
      const ABSENT_OR_EXEMPT_RE = /^(?:غائب|غائبة|غ|غياب|absent|ab|معفى|معفاة|معفي|exempt|ex|-|—)$/i;
      const parseLocalizedScore = (raw: unknown): number | null => {
        if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
        if (typeof raw !== "string") return null;
        const trimmed = raw.trim();
        if (!trimmed || ABSENT_OR_EXEMPT_RE.test(trimmed)) return null;
        const normalized = trimmed
          .replace(/[٠-٩۰-۹]/g, d => {
            const c = d.charCodeAt(0);
            return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
          })
          .replace(/[٫,]/g, ".");
        if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
        const num = Number(normalized);
        return Number.isFinite(num) ? num : null;
      };
      const excelColLetter = (zeroIdx: number): string => {
        let n = zeroIdx + 1;
        let out = "";
        while (n > 0) {
          const rem = (n - 1) % 26;
          out = String.fromCharCode(65 + rem) + out;
          n = Math.floor((n - 1) / 26);
        }
        return out;
      };

      const isGradeKind =
        input.kind === "grade-analysis" ||
        input.kind === "grade_analysis" ||
        input.kind === "diag-pair";

      for (let rowIdx = 0; rowIdx < sheetInput.rows.length; rowIdx += 1) {
        const row = sheetInput.rows[rowIdx]!;
        const excelRowNum = rowIdx + 2; // Row 1 is the header row
        const rowMax = parseLocalizedScore(row.maxScore ?? row.scaleMax ?? row["الدرجة القصوى"]);
        const sanitizedRow: Record<string, string | number | boolean | null> = {};
        for (let colIdx = 0; colIdx < columns.length; colIdx += 1) {
          const col = columns[colIdx]!;
          const rawVal = row[col.key];
          if (isGradeKind && EXPLICIT_SCORE_KEYS.has(col.key)) {
            const parsedNum = parseLocalizedScore(rawVal);
            if (parsedNum !== null) {
              const cellCoord = `${excelColLetter(colIdx)}${excelRowNum}`;
              if (parsedNum < 0) {
                throw new XlsxExportValidationError(
                  `الدرجة السالبة (${parsedNum}) غير مسموحة في الصف ${excelRowNum} (الخلية ${cellCoord})`,
                );
              }
              if (rowMax !== null && rowMax > 0 && parsedNum > rowMax) {
                throw new XlsxExportValidationError(
                  `الدرجة (${parsedNum}) تتجاوز الدرجة القصوى (${rowMax}) في الصف ${excelRowNum} (الخلية ${cellCoord})`,
                );
              }
            }
          }
          sanitizedRow[col.key] = sanitizeSpreadsheetFormulaCell(rawVal);
        }
        const added = worksheet.addRow(sanitizedRow);
        added.alignment = { horizontal: "right", vertical: "middle" };
      }

      // Deterministic numeric summary row ONLY for per-learner score tables (grade-analysis / diag-pair).
      // Never average aggregate/summary key-value sheets (e.g. metric/value/notes counts) or non-score columns!
      if (isGradeKind && sheetInput.rows.length > 0) {
        const firstKey = columns[0]?.key ?? "";
        const isAggregateSummarySheet =
          columns.some(c => ["metric", "indicator", "المؤشر"].includes(c.key)) ||
          sheetInput.rows.some(r => {
            const firstCell = String(r[firstKey] ?? "");
            return firstCell.includes("المتوسط الحسابي") || firstCell.includes("عدد الطلاب المرصودين");
          });

        if (!isAggregateSummarySheet) {
          const scoreCols = columns.filter(c => EXPLICIT_SCORE_KEYS.has(c.key));
          if (scoreCols.length > 0) {
            const summaryRow: Record<string, string | number | boolean | null> = {};
            let hasAnyAverage = false;
            for (const scoreCol of scoreCols) {
              const vals = sheetInput.rows
                .map(r => parseLocalizedScore(r[scoreCol.key]))
                .filter((v): v is number => v !== null);
              if (vals.length > 0) {
                summaryRow[scoreCol.key] = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100;
                hasAnyAverage = true;
              }
            }
            if (hasAnyAverage && firstKey) {
              summaryRow[firstKey] = "المتوسط الحسابي";
              const addedSummary = worksheet.addRow(summaryRow);
              addedSummary.font = { bold: true };
            }
          }
        }
      }
    }

    const rawOut = await workbook.xlsx.writeBuffer();
    const buffer = Buffer.isBuffer(rawOut) ? rawOut : Buffer.from(rawOut as ArrayBuffer);
    if (buffer.byteLength > MAX_XLSX_BYTES) {
      throw new ResourceLimitError("حجم ملف Excel يتجاوز الحد المسموح (5 ميغابايت)", 413);
    }

    // Structural & formula-error validation via JSZip
    const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    if (!zip.file("[Content_Types].xml") || !zip.file("xl/workbook.xml") || !zip.file("xl/worksheets/sheet1.xml")) {
      throw new XlsxExportValidationError("بنية ملف XLSX الناتج غير مكتملة");
    }
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    if (!sheetXml.includes('rightToLeft="1"')) {
      throw new XlsxExportValidationError("ورقة XLSX تفتقر إلى اتجاه RTL");
    }
    const sharedStringsXml = zip.file("xl/sharedStrings.xml") ? await zip.file("xl/sharedStrings.xml")!.async("string") : "";
    if (/#REF!|#DIV\/0!|#VALUE!/.test(sheetXml) || /#REF!|#DIV\/0!|#VALUE!/.test(sharedStringsXml)) {
      throw new XlsxExportValidationError("تضمنت ورقة XLSX أخطاء صيغ غير مسموحة");
    }

    return {
      buffer,
      base64: buffer.toString("base64"),
      sha256: createHash("sha256").update(buffer).digest("hex"),
      filename: safeXlsxFilename(input.filename ?? input.title),
      mimeType: XLSX_MIME_TYPE,
      sheetNames,
      rowCount: totalRows,
    };
  }, RENDER_LIMITS.pdfTimeoutMs);
}

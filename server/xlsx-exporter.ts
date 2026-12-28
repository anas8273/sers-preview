import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import {
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  getVisualThemeById,
  type VisualThemeId,
} from "../shared/visual-themes-registry";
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

export type XlsxOrientation = "landscape" | "portrait";

export type XlsxColumnDef = {
  header: string;
  key: string;
  width?: number;
};

export type XlsxSheetInput = {
  name: string;
  columns: XlsxColumnDef[];
  rows: Array<Record<string, unknown>>;
  orientation?: XlsxOrientation;
};

export type StructuredXlsxInput = {
  title: string;
  kind?: "grade-analysis" | "grade_analysis" | "diag-pair" | "inventory-ledger" | "report-metrics" | "generic";
  sheets?: XlsxSheetInput[];
  columns?: XlsxColumnDef[];
  rows?: Array<Record<string, unknown>>;
  filename?: string;
  orientation?: XlsxOrientation;
  numeralMode?: NumeralMode;
  themeId?: VisualThemeId | string;
};

export type StructuredXlsxResult = {
  buffer: Buffer;
  base64: string;
  sha256: string;
  filename: string;
  mimeType: typeof XLSX_MIME_TYPE;
  sheetNames: string[];
  rowCount: number;
  columnWidths: Record<string, number[]>;
  orientation: XlsxOrientation;
  numeralMode: NumeralMode;
};

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_DIACRITIC_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/;

/**
 * Estimates the visual character width of a single line of Arabic/Latin/numeric
 * text for Excel & LibreOffice Calc columns (Arabic glyphs render wider than Latin).
 */
export function measureArabicVisualLength(raw: unknown): number {
  if (raw === null || raw === undefined) return 0;
  const text = String(raw);
  if (!text) return 0;
  let maxLine = 0;
  for (const line of text.split(/\r?\n/)) {
    let width = 0;
    for (const ch of Array.from(line)) {
      if (ARABIC_DIACRITIC_RE.test(ch)) {
        width += 0.15;
      } else if (ARABIC_CHAR_RE.test(ch)) {
        width += 1.28;
      } else if (/[0-9٠-٩۰-۹]/.test(ch)) {
        width += 1.1;
      } else if (/[A-Z@%#MW]/.test(ch)) {
        width += 1.15;
      } else {
        width += 0.95;
      }
    }
    if (width > maxLine) maxLine = width;
  }
  return maxLine;
}

/**
 * Smart Arabic column width auto-fit calculator preventing `###` overflow and
 * clipped bold Arabic headers in Microsoft Excel & LibreOffice Calc.
 */
export function computeArabicColumnWidth(
  header: string,
  cellValues: ReadonlyArray<unknown>,
  options?: {
    minWidth?: number;
    maxWidth?: number;
    explicitWidth?: number;
  },
): number {
  const minWidth = options?.minWidth ?? 14;
  const maxWidth = options?.maxWidth ?? 54;
  const headerWeight = measureArabicVisualLength(header) * 1.15 + 5;
  let maxCellWeight = 0;
  for (const val of cellValues) {
    const measured = measureArabicVisualLength(val) + 4;
    if (measured > maxCellWeight) maxCellWeight = measured;
  }
  const computed = Math.ceil(Math.max(headerWeight, maxCellWeight, options?.explicitWidth ?? 0));
  return Math.max(minWidth, Math.min(maxWidth, computed));
}

function stripHexArgb(hex: string, fallback = "006D5E"): string {
  const cleaned = hex.trim().replace(/^#/, "");
  return `FF${/^[0-9A-Fa-f]{6}$/.test(cleaned) ? cleaned.toUpperCase() : fallback}`;
}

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
    return [{ header: "البند", key: "item" }, { header: "القيمة", key: "value" }];
  }
  return keys.map(key => ({ header: key, key }));
}

function formatXlsxCellValue(
  raw: string | number | boolean | null,
  numeralMode: NumeralMode,
): string | number | boolean | null {
  if (typeof raw === "string" && numeralMode === "arabic_indic") {
    return formatNumeralString(raw, "arabic_indic", { smartPreserve: true });
  }
  return raw;
}

export async function exportStructuredXlsx(input: StructuredXlsxInput): Promise<StructuredXlsxResult> {
  const orientation: XlsxOrientation = input.orientation === "portrait" ? "portrait" : "landscape";
  const numeralMode: NumeralMode = normalizeNumeralMode(input.numeralMode);
  const theme = getVisualThemeById(input.themeId);
  const headerFillArgb = stripHexArgb(theme.palette.primary, "006D5E");
  const zebraFillArgb = stripHexArgb(theme.palette.surfaceMuted, "F0FAF8");
  const borderArgb = stripHexArgb(theme.palette.border, "CBD5E1");
  const primaryDarkArgb = stripHexArgb(theme.palette.primaryDark, "004D42");

  const rawSheets: XlsxSheetInput[] = input.sheets && input.sheets.length > 0
    ? input.sheets
    : [{
        name: input.title || "البيانات",
        columns: input.columns && input.columns.length > 0 ? input.columns : inferColumns(input.rows ?? []),
        rows: input.rows ?? [],
        orientation,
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
    const columnWidths: Record<string, number[]> = {};
    const usedNames = new Set<string>();

    const thinCellBorder: Partial<ExcelJS.Borders> = {
      top: { style: "thin", color: { argb: borderArgb } },
      bottom: { style: "thin", color: { argb: borderArgb } },
      left: { style: "thin", color: { argb: borderArgb } },
      right: { style: "thin", color: { argb: borderArgb } },
    };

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

    for (let i = 0; i < rawSheets.length; i += 1) {
      requireActive(signal);
      const sheetInput = rawSheets[i]!;
      const sheetOrientation: XlsxOrientation = sheetInput.orientation ?? orientation;
      let sheetName = safeSheetName(sheetInput.name, i);
      let suffix = 2;
      while (usedNames.has(sheetName)) {
        sheetName = safeSheetName(`${sheetName.slice(0, 27)}-${suffix}`, i);
        suffix += 1;
      }
      usedNames.add(sheetName);
      sheetNames.push(sheetName);

      const worksheet = workbook.addWorksheet(sheetName, {
        views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }],
        pageSetup: {
          paperSize: 9, // A4
          orientation: sheetOrientation,
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
          horizontalCentered: true,
          margins: {
            left: 0.4,
            right: 0.4,
            top: 0.5,
            bottom: 0.5,
            header: 0.25,
            footer: 0.25,
          },
        },
      });

      const columns = sheetInput.columns.length > 0 ? sheetInput.columns : inferColumns(sheetInput.rows);

      // Sanitize & validate all rows first so auto-fit measures exact exported content
      const preparedRows: Array<Record<string, string | number | boolean | null>> = [];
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
          sanitizedRow[col.key] = formatXlsxCellValue(
            sanitizeSpreadsheetFormulaCell(rawVal),
            numeralMode,
          );
        }
        preparedRows.push(sanitizedRow);
      }

      // Compute smart Arabic auto-fit widths for every column (never clip Arabic headers or emit ###)
      const computedWidths: number[] = [];
      worksheet.columns = columns.map(col => {
        const safeHeader = String(
          formatXlsxCellValue(sanitizeSpreadsheetFormulaCell(col.header), numeralMode) ?? col.key,
        );
        const colValues = preparedRows.map(r => r[col.key]);
        const width = computeArabicColumnWidth(safeHeader, colValues, {
          explicitWidth: col.width,
        });
        computedWidths.push(width);
        return {
          header: safeHeader,
          key: col.key,
          width,
        };
      });
      columnWidths[sheetName] = computedWidths;

      const headerRow = worksheet.getRow(1);
      headerRow.height = 28;
      headerRow.eachCell({ includeEmpty: true }, cell => {
        cell.font = { name: "Cairo", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: headerFillArgb } };
        cell.alignment = {
          horizontal: "right",
          vertical: "middle",
          wrapText: true,
          readingOrder: "rtl",
        };
        cell.border = thinCellBorder;
      });

      for (let rowIdx = 0; rowIdx < preparedRows.length; rowIdx += 1) {
        const sanitizedRow = preparedRows[rowIdx]!;
        const added = worksheet.addRow(sanitizedRow);
        let maxWrappedLines = 1;
        added.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          const colW = computedWidths[colNumber - 1] ?? 18;
          const cellText = cell.value === null || cell.value === undefined ? "" : String(cell.value);
          const explicitLines = cellText.split(/\r?\n/);
          const estLines = explicitLines.reduce(
            (sum, ln) => sum + Math.max(1, Math.ceil(measureArabicVisualLength(ln) / Math.max(8, colW - 3))),
            0,
          );
          if (estLines > maxWrappedLines) maxWrappedLines = estLines;

          cell.font = { name: "Cairo", size: 10.5, color: { argb: "FF0F172A" } };
          cell.alignment = {
            horizontal: "right",
            vertical: "middle",
            wrapText: true,
            readingOrder: "rtl",
          };
          cell.border = thinCellBorder;
          if (rowIdx % 2 === 1) {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: zebraFillArgb } };
          }
          if (typeof cell.value === "number" && numeralMode === "arabic_indic") {
            cell.numFmt = Number.isInteger(cell.value)
              ? "[$-2000000]#,##0"
              : "[$-2000000]#,##0.##";
          }
        });
        added.height = Math.min(96, Math.max(22, maxWrappedLines * 17 + 6));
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
              addedSummary.height = 25;
              addedSummary.eachCell({ includeEmpty: true }, cell => {
                cell.font = { name: "Cairo", size: 11, bold: true, color: { argb: primaryDarkArgb } };
                cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: zebraFillArgb } };
                cell.alignment = {
                  horizontal: "right",
                  vertical: "middle",
                  wrapText: true,
                  readingOrder: "rtl",
                };
                cell.border = {
                  ...thinCellBorder,
                  top: { style: "medium", color: { argb: headerFillArgb } },
                };
                if (typeof cell.value === "number" && numeralMode === "arabic_indic") {
                  cell.numFmt = Number.isInteger(cell.value)
                    ? "[$-2000000]#,##0"
                    : "[$-2000000]#,##0.##";
                }
              });
              // Re-check first column width so "المتوسط الحسابي" never clips
              const firstCol = worksheet.getColumn(1);
              const avgWidth = computeArabicColumnWidth(String(columns[0]?.header ?? ""), [
                "المتوسط الحسابي",
                ...preparedRows.map(r => r[firstKey]),
              ], { explicitWidth: firstCol.width });
              firstCol.width = avgWidth;
              computedWidths[0] = avgWidth;
            }
          }
        }
      }

      if (columns.length > 0 && preparedRows.length > 0) {
        worksheet.autoFilter = {
          from: { row: 1, column: 1 },
          to: { row: 1, column: columns.length },
        };
      }
    }

    const rawOut = await workbook.xlsx.writeBuffer();
    const buffer = Buffer.isBuffer(rawOut) ? rawOut : Buffer.from(rawOut as ArrayBuffer);
    if (buffer.byteLength > MAX_XLSX_BYTES) {
      throw new ResourceLimitError("حجم ملف Excel يتجاوز الحد المسموح (5 ميغابايت)", 413);
    }

    // Structural, multi-sheet RTL & formula-error validation via JSZip across EVERY worksheet
    const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
    const worksheetFiles = Object.keys(zip.files)
      .filter(name => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name) && !zip.files[name]?.dir)
      .sort();
    if (!zip.file("[Content_Types].xml") || !zip.file("xl/workbook.xml") || worksheetFiles.length === 0) {
      throw new XlsxExportValidationError("بنية ملف XLSX الناتج غير مكتملة");
    }
    const sharedStringsXml = zip.file("xl/sharedStrings.xml")
      ? await zip.file("xl/sharedStrings.xml")!.async("string")
      : "";
    if (/#REF!|#DIV\/0!|#VALUE!/.test(sharedStringsXml)) {
      throw new XlsxExportValidationError("تضمنت ورقة XLSX أخطاء صيغ غير مسموحة");
    }
    for (const sheetPath of worksheetFiles) {
      const sheetXml = await zip.file(sheetPath)!.async("string");
      if (!sheetXml.includes('rightToLeft="1"')) {
        throw new XlsxExportValidationError(`ورقة XLSX (${sheetPath}) تفتقر إلى اتجاه RTL`);
      }
      if (/#REF!|#DIV\/0!|#VALUE!/.test(sheetXml)) {
        throw new XlsxExportValidationError(`تضمنت ورقة XLSX (${sheetPath}) أخطاء صيغ غير مسموحة`);
      }
    }

    return {
      buffer,
      base64: buffer.toString("base64"),
      sha256: createHash("sha256").update(buffer).digest("hex"),
      filename: safeXlsxFilename(input.filename ?? input.title),
      mimeType: XLSX_MIME_TYPE,
      sheetNames,
      rowCount: totalRows,
      columnWidths,
      orientation,
      numeralMode,
    };
  }, RENDER_LIMITS.pdfTimeoutMs);
}

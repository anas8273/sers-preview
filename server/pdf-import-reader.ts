import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { requireActive, ResourceLimitError } from "./bounded-work";
import { RENDER_LIMITS, withDocumentRenderBudget } from "./render-limits";
import {
  normalizeArabicNumerals,
  type ExtractedMetricProposal,
  type PdfProvenanceConflict,
  type PdfProvenanceResult,
  type ProvenanceLocation,
} from "../shared/report-assistant";

export const MAX_PDF_IMPORT_BYTES = 16 * 1024 * 1024;
export const MAX_PDF_IMPORT_BASE64_CHARS = Math.ceil((MAX_PDF_IMPORT_BYTES * 4) / 3) + 64;

export class PdfImportValidationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 422 = 400,
  ) {
    super(message);
    this.name = "PdfImportValidationError";
  }
}

type RawTextRun = {
  page: number;
  x: number;
  y: number;
  str: string;
};

function sanitizePdfSnippet(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

function classifyRatioMetric(normalizedText: string): { key: string; label: string } {
  if (/(?:حضر|حضور|مشارك|مستفيد|طالب|طالبة|متدرب)/.test(normalizedText)) {
    return { key: "attendance_ratio", label: "نسبة الحضور / المشاركة" };
  }
  if (/(?:إنجاز|مكتمل|أنجز|نسبة\s+التنفيذ|تحقق)/.test(normalizedText)) {
    return { key: "completion_ratio", label: "نسبة الإنجاز" };
  }
  if (/(?:نجاح|اجتياز|متقن|إتقان|درجة)/.test(normalizedText)) {
    return { key: "achievement_ratio", label: "نسبة التحصيل / الاجتياز" };
  }
  return { key: "numeric_ratio", label: "مؤشر عددي مستخرج" };
}

function isLikelyDateSlash(normalizedLine: string, matchIndex: number, matchText: string): boolean {
  const after = normalizedLine.slice(matchIndex + matchText.length);
  const before = normalizedLine.slice(0, matchIndex);
  if (/^\s*\/\s*\d{2,4}/.test(after)) return true;
  if (/\d{2,4}\s*\/\s*$/.test(before)) return true;
  const parts = matchText.split("/").map(p => Number(p.trim()));
  if (parts.some(n => n > 1900)) return true;
  return false;
}

function extractMetricsAndDatesFromRuns(
  lines: Array<{ page: number; x: number; y: number; rawSnippet: string }>,
): {
  metrics: ExtractedMetricProposal[];
  detectedDates: PdfProvenanceResult["detectedDates"];
  conflicts: PdfProvenanceConflict[];
} {
  const metricsByOccurrence: ExtractedMetricProposal[] = [];
  const detectedDates: PdfProvenanceResult["detectedDates"] = [];
  const seenDateKeys = new Set<string>();

  for (const line of lines) {
    const rawSnippet = sanitizePdfSnippet(line.rawSnippet);
    if (!rawSnippet) continue;
    const normalized = normalizeArabicNumerals(rawSnippet);
    const baseLocation: ProvenanceLocation = {
      page: line.page,
      x: line.x,
      y: line.y,
      rawSnippet,
      confidence: 0.94,
    };

    // 1. ISO dates YYYY-MM-DD or YYYY/MM/DD
    for (const match of Array.from(normalized.matchAll(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/g))) {
      const year = match[1]!;
      const month = match[2]!.padStart(2, "0");
      const day = match[3]!.padStart(2, "0");
      const isoDate = `${year}-${month}-${day}`;
      const dedupe = `${line.page}:${isoDate}`;
      if (!seenDateKeys.has(dedupe)) {
        seenDateKeys.add(dedupe);
        detectedDates.push({
          isoDate,
          rawText: match[0],
          provenance: { ...baseLocation, extractedValue: isoDate },
        });
      }
    }

    // 2. Arabic "X من أصل Y" or "X من Y"
    const consumedSpans: Array<[number, number]> = [];
    for (const match of Array.from(normalized.matchAll(/(\d+)\s+من\s+(?:أصل\s+)?(\d+)/g))) {
      const numerator = Number(match[1]);
      const denominator = Number(match[2]);
      if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) continue;
      if (numerator < 0 || denominator > 100_000) continue;
      const start = match.index ?? 0;
      consumedSpans.push([start, start + match[0].length]);
      const percent = Math.round((numerator / denominator) * 1000) / 10;
      const { key, label } = classifyRatioMetric(normalized);
      const formattedValue = `${numerator}/${denominator} (${percent}%)`;
      metricsByOccurrence.push({
        key,
        label,
        numerator,
        denominator,
        percent,
        formattedValue,
        provenance: { ...baseLocation, extractedValue: formattedValue },
      });
    }

    // 3. Slash ratios "X/Y" (skipping dates and already-consumed spans)
    for (const match of Array.from(normalized.matchAll(/(\d+)\s*\/\s*(\d+)/g))) {
      const start = match.index ?? 0;
      if (consumedSpans.some(([s, e]) => start >= s && start < e)) continue;
      if (isLikelyDateSlash(normalized, start, match[0])) continue;
      const numerator = Number(match[1]);
      const denominator = Number(match[2]);
      if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) continue;
      if (numerator < 0 || denominator > 100_000) continue;
      const percent = Math.round((numerator / denominator) * 1000) / 10;
      const { key, label } = classifyRatioMetric(normalized);
      const formattedValue = `${numerator}/${denominator} (${percent}%)`;
      metricsByOccurrence.push({
        key,
        label,
        numerator,
        denominator,
        percent,
        formattedValue,
        provenance: { ...baseLocation, extractedValue: formattedValue },
      });
    }
  }

  // Group by semantic key and detect cross-page or multi-occurrence value conflicts
  const grouped = new Map<string, ExtractedMetricProposal[]>();
  for (const m of metricsByOccurrence) {
    const list = grouped.get(m.key) ?? [];
    list.push(m);
    grouped.set(m.key, list);
  }

  const metrics: ExtractedMetricProposal[] = [];
  const conflicts: PdfProvenanceConflict[] = [];

  for (const [key, group] of Array.from(grouped.entries())) {
    const distinctValues = new Set(group.map(item => `${item.numerator ?? ""}/${item.denominator ?? ""}:${item.formattedValue}`));
    if (distinctValues.size > 1) {
      const primary = group[0]!;
      const conflictLocations = group.slice(1).map(item => item.provenance);
      metrics.push({
        ...primary,
        conflicts: conflictLocations,
      });
      conflicts.push({
        key,
        label: primary.label,
        values: group.map(item => ({
          formattedValue: item.formattedValue,
          provenance: item.provenance,
        })),
      });
    } else {
      metrics.push(group[0]!);
    }
  }

  return { metrics, detectedDates, conflicts };
}

function reconstructLinesFromRuns(runs: RawTextRun[]): Array<{ page: number; x: number; y: number; rawSnippet: string }> {
  const byPage = new Map<number, RawTextRun[]>();
  for (const run of runs) {
    const list = byPage.get(run.page) ?? [];
    list.push(run);
    byPage.set(run.page, list);
  }

  const lines: Array<{ page: number; x: number; y: number; rawSnippet: string }> = [];
  for (const [page, pageRuns] of Array.from(byPage.entries()).sort((a, b) => a[0] - b[0])) {
    // Group runs within Y tolerance of 3.5 units into logical lines
    const buckets: Array<{ y: number; runs: RawTextRun[] }> = [];
    for (const run of pageRuns) {
      const bucket = buckets.find(b => Math.abs(b.y - run.y) <= 3.5);
      if (bucket) {
        bucket.runs.push(run);
      } else {
        buckets.push({ y: run.y, runs: [run] });
      }
    }
    // Top-to-bottom in PDF coordinates (descending Y)
    buckets.sort((a, b) => b.y - a.y);
    for (const bucket of buckets) {
      const combined = sanitizePdfSnippet(bucket.runs.map(r => r.str).join(" "));
      if (!combined) continue;
      const anchor = bucket.runs[0]!;
      lines.push({
        page,
        x: anchor.x,
        y: anchor.y,
        rawSnippet: combined,
      });
    }
  }
  return lines;
}

export async function extractDigitalPdfProvenance(input: {
  buffer?: Buffer;
  fileSizeBytes?: number;
  snippet?: string;
  fileName?: string;
}): Promise<PdfProvenanceResult> {
  if (input.fileSizeBytes !== undefined && (!Number.isFinite(input.fileSizeBytes) || input.fileSizeBytes > MAX_PDF_IMPORT_BYTES)) {
    throw new ResourceLimitError("حجم ملف PDF يتجاوز الحد المسموح (16 ميغابايت)", 413);
  }

  if (input.buffer) {
    if (input.buffer.byteLength === 0) {
      throw new PdfImportValidationError("ملف PDF فارغ أو تالف", 400);
    }
    if (input.buffer.byteLength > MAX_PDF_IMPORT_BYTES) {
      throw new ResourceLimitError("حجم ملف PDF يتجاوز الحد المسموح (16 ميغابايت)", 413);
    }
    const headerSlice = input.buffer.subarray(0, Math.min(1024, input.buffer.byteLength)).toString("latin1");
    if (!headerSlice.includes("%PDF-")) {
      throw new PdfImportValidationError("الملف المرفق ليس مستند PDF صالحًا", 400);
    }

    return withDocumentRenderBudget(async signal => {
      requireActive(signal);
      let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | undefined;
      let pdfDoc: Awaited<ReturnType<typeof pdfjsLib.getDocument>["promise"]> | undefined;
      try {
        loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(input.buffer!),
          disableWorker: true,
          isEvalSupported: false,
          verbosity: 0,
        } as unknown as Parameters<typeof pdfjsLib.getDocument>[0]);
        pdfDoc = await loadingTask.promise;
      } catch (error) {
        const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
        const message = error instanceof Error ? error.message : "";
        if (name === "PasswordException" || /password|encrypted/i.test(message)) {
          throw new PdfImportValidationError("ملف PDF محمي بكلمة مرور أو مشفر؛ ارفع نسخة غير مشفرة أو أدخل البيانات يدويًا", 422);
        }
        throw new PdfImportValidationError("تعذرت قراءة ملف PDF؛ قد يكون تالفًا أو مبتورًا", 422);
      }

      try {
        requireActive(signal);
        const pageCount = pdfDoc.numPages;
        if (!Number.isInteger(pageCount) || pageCount <= 0) {
          throw new PdfImportValidationError("مستند PDF لا يحتوي على صفحات صالحة", 422);
        }
        if (pageCount > RENDER_LIMITS.pdfPages) {
          throw new PdfImportValidationError(`عدد صفحات PDF (${pageCount}) يتجاوز الحد الأقصى المسموح (${RENDER_LIMITS.pdfPages})`, 422);
        }

        const rawRuns: RawTextRun[] = [];
        for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
          requireActive(signal);
          const page = await pdfDoc.getPage(pageNumber);
          const textContent = await page.getTextContent();
          for (const item of textContent.items) {
            if (!item || typeof item !== "object" || !("str" in item)) continue;
            const textItem = item as { str?: unknown; transform?: unknown };
            const text = typeof textItem.str === "string" ? sanitizePdfSnippet(textItem.str) : "";
            if (!text) continue;
            const transform = Array.isArray(textItem.transform) ? textItem.transform : [];
            const rawX = Number(transform[4] ?? 0);
            const rawY = Number(transform[5] ?? 0);
            const x = Number.isFinite(rawX) ? Math.round(Math.max(0, rawX) * 100) / 100 : 0;
            const y = Number.isFinite(rawY) ? Math.round(Math.max(0, rawY) * 100) / 100 : 0;
            rawRuns.push({ page: pageNumber, x, y, str: text });
          }
        }

        if (rawRuns.length === 0) {
          // Honest scanned / image-only PDF handling: zero fabricated provenance tokens.
          return {
            textRuns: 0,
            requiresOcrFallback: true,
            ocrRequired: true,
            manualFallback: true,
            pageCount,
            provenanceTokens: [],
            snippets: [],
            metrics: [],
            detectedDates: [],
            conflicts: [],
          };
        }

        const lines = reconstructLinesFromRuns(rawRuns);
        const snippets: ProvenanceLocation[] = lines.map(line => ({
          page: line.page,
          x: line.x,
          y: line.y,
          rawSnippet: line.rawSnippet,
          confidence: 0.94,
        }));
        const { metrics, detectedDates, conflicts } = extractMetricsAndDatesFromRuns(lines);
        const provenanceTokens: ProvenanceLocation[] = rawRuns.map(run => ({
          page: run.page,
          x: run.x,
          y: run.y,
          rawSnippet: run.str,
          extractedValue: run.str,
          confidence: 0.95,
        }));

        return {
          textRuns: rawRuns.length,
          requiresOcrFallback: false,
          ocrRequired: false,
          manualFallback: false,
          pageCount,
          provenanceTokens,
          snippets,
          metrics,
          detectedDates,
          conflicts,
        };
      } finally {
        await pdfDoc.destroy().catch(() => undefined);
      }
    }, RENDER_LIMITS.pdfTimeoutMs);
  }

  // Deterministic text-snippet fallback when caller provides extracted snippet directly without PDF binary
  const rawLines = (input.snippet ?? "")
    .split(/\r?\n+/)
    .map(l => sanitizePdfSnippet(l))
    .filter(Boolean);

  if (rawLines.length === 0) {
    return {
      textRuns: 0,
      requiresOcrFallback: true,
      ocrRequired: true,
      manualFallback: true,
      pageCount: 0,
      provenanceTokens: [],
      snippets: [],
      metrics: [],
      detectedDates: [],
      conflicts: [],
    };
  }

  const lines = rawLines.map((rawSnippet, idx) => ({
    page: 1,
    x: 0,
    y: Math.max(0, 720 - idx * 24),
    rawSnippet,
  }));
  const snippets: ProvenanceLocation[] = lines.map(line => ({
    page: line.page,
    x: line.x,
    y: line.y,
    rawSnippet: line.rawSnippet,
    confidence: 0.9,
  }));
  const { metrics, detectedDates, conflicts } = extractMetricsAndDatesFromRuns(lines);

  return {
    textRuns: lines.length,
    requiresOcrFallback: false,
    ocrRequired: false,
    manualFallback: false,
    pageCount: 1,
    provenanceTokens: snippets,
    snippets,
    metrics,
    detectedDates,
    conflicts,
  };
}

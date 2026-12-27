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

export type PdfDateCategory =
  | "execution"
  | "scheduled"
  | "print"
  | "issue"
  | "creation"
  | "approval"
  | "unknown";

export type ClassifiedDetectedDate = PdfProvenanceResult["detectedDates"][number] & {
  dateKind: PdfDateCategory;
  calendar: "gregorian" | "hijri";
  labelAr: string;
  isEventDateCandidate: boolean;
};

export type QuarantinedExtractionItem = {
  kind: "invalid_date" | "impossible_ratio";
  key?: string;
  label?: string;
  rawValue: string;
  reasonAr: string;
  provenance: ProvenanceLocation;
};

export type ExtendedPdfProvenanceResult = PdfProvenanceResult & {
  detectedDates: ClassifiedDetectedDate[];
  quarantinedItems: QuarantinedExtractionItem[];
};

type RawTextRun = {
  page: number;
  x: number;
  y: number;
  str: string;
};

function sanitizePdfSnippet(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;

function stripArabicDiacritics(text: string): string {
  return text.replace(ARABIC_DIACRITICS_RE, "");
}

export function validateCalendarDate(
  year: number,
  month: number,
  day: number,
  calendar: "gregorian" | "hijri" = "gregorian",
): { valid: boolean; reasonAr?: string } {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return { valid: false, reasonAr: "تاريخ غير رقمي صالح" };
  }
  if (month < 1 || month > 12) {
    return { valid: false, reasonAr: `شهر غير صالح (${month}) في التاريخ` };
  }
  if (day < 1) {
    return { valid: false, reasonAr: `يوم غير صالح (${day}) في التاريخ` };
  }
  if (calendar === "hijri") {
    if (year < 1300 || year > 1600) {
      return { valid: false, reasonAr: `سنة هجرية خارج النطاق المسموح (${year})` };
    }
    if (day > 30) {
      return { valid: false, reasonAr: `اليوم (${day}) مستحيل في التقويم الهجري؛ أقصى أيام الشهر الهجري ٣٠ يومًا` };
    }
    return { valid: true };
  }
  if (year < 1900 || year > 2100) {
    return { valid: false, reasonAr: `سنة ميلادية خارج النطاق المسموح (${year})` };
  }
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  if (day > daysInMonth) {
    return {
      valid: false,
      reasonAr: `تاريخ ميلادي مستحيل (${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}): الشهر ${month} في سنة ${year} يحتوي على ${daysInMonth} يومًا فقط`,
    };
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return { valid: false, reasonAr: "تاريخ ميلادي غير صالح تقويميًا" };
  }
  return { valid: true };
}

export function isValidIsoCalendarDate(isoDate: string): boolean {
  const normalized = normalizeArabicNumerals(isoDate.trim());
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(normalized);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendar: "gregorian" | "hijri" = year >= 1300 && year <= 1600 ? "hijri" : "gregorian";
  return validateCalendarDate(year, month, day, calendar).valid;
}

const DATE_CATEGORY_LABELS: Record<PdfDateCategory, string> = {
  execution: "تاريخ التنفيذ",
  scheduled: "التاريخ المقترح / المجدول",
  print: "تاريخ الطباعة",
  issue: "تاريخ الإصدار",
  creation: "تاريخ الإنشاء",
  approval: "تاريخ الاعتماد",
  unknown: "تاريخ مستخرج",
};

function classifyDateContext(
  contextBefore: string,
  fullLine: string,
): { dateKind: PdfDateCategory; labelAr: string; isEventDateCandidate: boolean } {
  const local = stripArabicDiacritics(contextBefore);
  const whole = stripArabicDiacritics(fullLine);

  const matchCategory = (text: string): PdfDateCategory | null => {
    if (
      /(?:تاريخ\s+(?:ال)?طباعة|طبع\s+(?:بتاريخ|في)|تاريخ\s+(?:ال)?تصدير|printed\s+(?:on|at|date)|print(?:ing)?\s+date|exported\s+(?:on|at|date))/i.test(
        text,
      )
    ) {
      return "print";
    }
    if (
      /(?:تاريخ\s+(?:ال)?[إا]صدار|تاريخ\s+(?:ال)?نشر|تاريخ\s+(?:ال)?تحرير|issued?\s+(?:on|date)|date\s+of\s+issue)/i.test(
        text,
      )
    ) {
      return "issue";
    }
    if (
      /(?:تاريخ\s+(?:ال)?[إا]نشاء|تاريخ\s+(?:ال)?[إا]عداد|[أا]عد\s+بتاريخ|created?\s+(?:on|at|date)|creation\s+date)/i.test(
        text,
      )
    ) {
      return "creation";
    }
    if (
      /(?:تاريخ\s+(?:ال)?اعتماد|تاريخ\s+(?:ال)?توقيع|تاريخ\s+(?:ال)?موافقة|approved?\s+(?:on|date)|approval\s+date|signed\s+(?:on|date))/i.test(
        text,
      )
    ) {
      return "approval";
    }
    if (
      /(?:(?:ال)?تاريخ\s+(?:ال)?مقترح|تاريخ\s+(?:ال)?تنفيذ\s+(?:ال)?مقترح|تاريخ\s+(?:ال)?جدولة|(?:ال)?موعد\s+(?:ال)?مقترح|scheduled\s+(?:for|date)|planned\s+date)/i.test(
        text,
      )
    ) {
      return "scheduled";
    }
    if (
      /(?:تاريخ\s+(?:ال)?(?:تنفيذ|ورشة|برنامج|مبادرة|اجتماع|جلسة|زيارة|تطبيق|فعالية|نشاط|درس|انعقاد|حدث)|نفذ(?:ت)?\s+بتاريخ|[أا]قيم(?:ت)?\s+بتاريخ|execution\s+date|event\s+date|workshop\s+date|held\s+on|conducted\s+on)/i.test(
        text,
      )
    ) {
      return "execution";
    }
    return null;
  };

  const detected = matchCategory(local) ?? (local.trim().length < 4 ? matchCategory(whole) : null) ?? "unknown";
  return {
    dateKind: detected,
    labelAr: DATE_CATEGORY_LABELS[detected],
    isEventDateCandidate: detected === "execution" || detected === "scheduled" || detected === "unknown",
  };
}

function extractClauseWindow(normalizedText: string, matchStart: number, matchEnd: number): { before: string; clause: string } {
  const beforeRaw = normalizedText.slice(0, matchStart);
  const afterRaw = normalizedText.slice(matchEnd);
  const sepRe = /[،,;؛|\n]/;
  let clauseStart = 0;
  for (let i = beforeRaw.length - 1; i >= 0; i -= 1) {
    if (sepRe.test(beforeRaw[i]!)) {
      clauseStart = i + 1;
      break;
    }
  }
  const afterSepIdx = afterRaw.search(sepRe);
  const clauseEnd = afterSepIdx === -1 ? normalizedText.length : matchEnd + afterSepIdx;
  return {
    before: normalizedText.slice(clauseStart, matchStart),
    clause: normalizedText.slice(clauseStart, clauseEnd),
  };
}

function classifyRatioMetric(
  normalizedText: string,
  matchStart = 0,
  matchEnd = normalizedText.length,
): { key: string; label: string } {
  const { before, clause } = extractClauseWindow(normalizedText, matchStart, matchEnd);
  const localBefore = stripArabicDiacritics(before);
  const localClause = stripArabicDiacritics(clause);
  const whole = stripArabicDiacritics(normalizedText);

  const isExplicitAttendance = (text: string) =>
    /(?:حضر|حضور|الحاضر(?:ون|ين|ات)?|مشارك(?:ون|ين|ات)?|مستفيد(?:ون|ين|ات)?|متدرب(?:ون|ين|ات)?|\battendance\b|\battendees?\b|\bparticipants?\b|\bpresent\b)/i.test(
      text,
    );
  const isCompletion = (text: string) =>
    /(?:نسبة\s+(?:ال)?[إا]نجاز|(?:ال)?[إا]نجاز|مكتمل(?:ة|ون|ين)?|[أا]نجز(?:ت|وا)?|نسبة\s+(?:ال)?تنفيذ|تحقق\s+(?:ال)?معيار|\bcompletion\b|\bprogress\s+ratio\b)/i.test(
      text,
    );
  const isAchievement = (text: string) =>
    /(?:نسبة\s+(?:ال)?(?:نجاح|اجتياز|[إا]تقان|تحصيل)|نجاح|اجتياز|متقن(?:ون|ين|ات)?|[إا]تقان|تحصيل|درج(?:ة|ات)|\bmastery\b|\bpass\s+rate\b|\bachievement\b)/i.test(
      text,
    );
  const hasStudentWord = (text: string) => /(?:طالب(?:ة|ات|ان)?|طلاب|\bstudents?\b)/i.test(text);

  // Check explicit semantic prefix right before the ratio first (prevents "نسبة إنجاز الطالبات 8 من 10" from becoming attendance)
  if (isCompletion(localBefore) && !isExplicitAttendance(localBefore)) {
    return { key: "completion_ratio", label: "نسبة الإنجاز" };
  }
  if (isAchievement(localBefore) && !isExplicitAttendance(localBefore)) {
    return { key: "achievement_ratio", label: "نسبة التحصيل / الاجتياز" };
  }
  if (isExplicitAttendance(localBefore)) {
    return { key: "attendance_ratio", label: "نسبة الحضور / المشاركة" };
  }

  // Next check the enclosing clause
  if (isCompletion(localClause) && !isExplicitAttendance(localClause)) {
    return { key: "completion_ratio", label: "نسبة الإنجاز" };
  }
  if (isAchievement(localClause) && !isExplicitAttendance(localClause)) {
    return { key: "achievement_ratio", label: "نسبة التحصيل / الاجتياز" };
  }
  if (isExplicitAttendance(localClause)) {
    return { key: "attendance_ratio", label: "نسبة الحضور / المشاركة" };
  }
  if (hasStudentWord(localClause)) {
    return { key: "attendance_ratio", label: "نسبة الحضور / المشاركة" };
  }

  // Fallback to full line when clause itself was bare numbers
  if (isCompletion(whole) && !isExplicitAttendance(whole)) {
    return { key: "completion_ratio", label: "نسبة الإنجاز" };
  }
  if (isAchievement(whole) && !isExplicitAttendance(whole)) {
    return { key: "achievement_ratio", label: "نسبة التحصيل / الاجتياز" };
  }
  if (isExplicitAttendance(whole) || hasStudentWord(whole)) {
    return { key: "attendance_ratio", label: "نسبة الحضور / المشاركة" };
  }

  return { key: "numeric_ratio", label: "مؤشر عددي مستخرج" };
}

function isLikelyDateSlash(normalizedLine: string, matchIndex: number, matchText: string): boolean {
  const after = normalizedLine.slice(matchIndex + matchText.length);
  const before = normalizedLine.slice(0, matchIndex);
  if (/^\s*\/\s*\d{2,4}/.test(after)) return true;
  if (/\d{2,4}\s*\/\s*$/.test(before)) return true;
  const parts = matchText.split("/").map(p => Number(p.trim()));
  if (parts.some(n => n > 1300)) return true;
  return false;
}

export function extractMetricsAndDatesFromRuns(
  lines: Array<{ page: number; x: number; y: number; rawSnippet: string }>,
): {
  metrics: ExtractedMetricProposal[];
  detectedDates: ClassifiedDetectedDate[];
  conflicts: PdfProvenanceConflict[];
  quarantinedItems: QuarantinedExtractionItem[];
} {
  const metricsByOccurrence: ExtractedMetricProposal[] = [];
  const detectedDates: ClassifiedDetectedDate[] = [];
  const quarantinedItems: QuarantinedExtractionItem[] = [];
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

    const consumedSpans: Array<[number, number]> = [];

    // 1. Gregorian & Hijri dates: YYYY-MM-DD or YYYY/MM/DD (including out-of-range month/day so impossible dates are explicitly rejected & quarantined!)
    let prevDateEnd = 0;
    for (const match of Array.from(normalized.matchAll(/(?<!\d)((?:19|20|13|14|15)\d{2})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/g))) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      consumedSpans.push([start, end]);
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const calendar: "gregorian" | "hijri" = year >= 1300 && year <= 1600 ? "hijri" : "gregorian";
      const validation = validateCalendarDate(year, month, day, calendar);
      const contextBefore = normalized.slice(prevDateEnd, start);
      prevDateEnd = end;
      const { dateKind, labelAr, isEventDateCandidate } = classifyDateContext(contextBefore, normalized);

      if (!validation.valid) {
        quarantinedItems.push({
          kind: "invalid_date",
          key: `${dateKind}_date`,
          label: labelAr,
          rawValue: match[0],
          reasonAr: validation.reasonAr ?? "تاريخ غير صالح تقويميًا",
          provenance: { ...baseLocation, extractedValue: match[0] },
        });
        continue;
      }

      const isoDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const dedupe = `${line.page}:${dateKind}:${isoDate}`;
      if (!seenDateKeys.has(dedupe)) {
        seenDateKeys.add(dedupe);
        detectedDates.push({
          isoDate,
          rawText: match[0],
          dateKind,
          calendar,
          labelAr,
          isEventDateCandidate,
          provenance: { ...baseLocation, extractedValue: isoDate },
        });
      }
    }

    // 1b. Day-first dates: DD/MM/YYYY or DD-MM-YYYY (when not already consumed)
    for (const match of Array.from(normalized.matchAll(/(?<!\d)(\d{1,2})[-/](\d{1,2})[-/]((?:19|20|13|14|15)\d{2})(?!\d)/g))) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (consumedSpans.some(([s, e]) => start < e && end > s)) continue;
      consumedSpans.push([start, end]);
      const day = Number(match[1]);
      const month = Number(match[2]);
      const year = Number(match[3]);
      const calendar: "gregorian" | "hijri" = year >= 1300 && year <= 1600 ? "hijri" : "gregorian";
      const validation = validateCalendarDate(year, month, day, calendar);
      const contextBefore = normalized.slice(Math.max(0, start - 60), start);
      const { dateKind, labelAr, isEventDateCandidate } = classifyDateContext(contextBefore, normalized);

      if (!validation.valid) {
        quarantinedItems.push({
          kind: "invalid_date",
          key: `${dateKind}_date`,
          label: labelAr,
          rawValue: match[0],
          reasonAr: validation.reasonAr ?? "تاريخ غير صالح تقويميًا",
          provenance: { ...baseLocation, extractedValue: match[0] },
        });
        continue;
      }

      const isoDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const dedupe = `${line.page}:${dateKind}:${isoDate}`;
      if (!seenDateKeys.has(dedupe)) {
        seenDateKeys.add(dedupe);
        detectedDates.push({
          isoDate,
          rawText: match[0],
          dateKind,
          calendar,
          labelAr,
          isEventDateCandidate,
          provenance: { ...baseLocation, extractedValue: isoDate },
        });
      }
    }

    // 2. Arabic "X من أصل Y" or "X من Y"
    for (const match of Array.from(normalized.matchAll(/(\d+)\s+من\s+(?:أصل\s+)?(\d+)/g))) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      consumedSpans.push([start, end]);
      const numerator = Number(match[1]);
      const denominator = Number(match[2]);
      if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) continue;
      if (numerator < 0 || denominator > 100_000) continue;
      const { key, label } = classifyRatioMetric(normalized, start, end);
      if (denominator <= 0 || numerator > denominator) {
        quarantinedItems.push({
          kind: "impossible_ratio",
          key,
          label,
          rawValue: match[0],
          reasonAr:
            denominator <= 0
              ? `نسبة غير صالحة (${numerator} من ${denominator}): المقام يجب أن يكون أكبر من صفر.`
              : `نسبة مستحيلة (${numerator} من ${denominator}): البسط أكبر من المقام ولن تُعتمد تلقائيًا.`,
          provenance: { ...baseLocation, extractedValue: `${numerator}/${denominator}` },
        });
        continue;
      }
      const percent = Math.round((numerator / denominator) * 1000) / 10;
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
      const end = start + match[0].length;
      if (consumedSpans.some(([s, e]) => start < e && end > s)) continue;
      if (isLikelyDateSlash(normalized, start, match[0])) continue;
      const numerator = Number(match[1]);
      const denominator = Number(match[2]);
      if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) continue;
      if (numerator < 0 || denominator > 100_000) continue;
      const { key, label } = classifyRatioMetric(normalized, start, end);
      if (denominator <= 0 || numerator > denominator) {
        quarantinedItems.push({
          kind: "impossible_ratio",
          key,
          label,
          rawValue: match[0],
          reasonAr:
            denominator <= 0
              ? `نسبة غير صالحة (${numerator}/${denominator}): المقام يجب أن يكون أكبر من صفر.`
              : `نسبة مستحيلة (${numerator}/${denominator}): البسط أكبر من المقام ولن تُعتمد تلقائيًا.`,
          provenance: { ...baseLocation, extractedValue: `${numerator}/${denominator}` },
        });
        continue;
      }
      const percent = Math.round((numerator / denominator) * 1000) / 10;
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

  return { metrics, detectedDates, conflicts, quarantinedItems };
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
}): Promise<ExtendedPdfProvenanceResult> {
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
            quarantinedItems: [],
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
        const { metrics, detectedDates, conflicts, quarantinedItems } = extractMetricsAndDatesFromRuns(lines);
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
          quarantinedItems,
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
      quarantinedItems: [],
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
  const { metrics, detectedDates, conflicts, quarantinedItems } = extractMetricsAndDatesFromRuns(lines);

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
    quarantinedItems,
  };
}

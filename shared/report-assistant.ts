import type { WorkAssetRole } from "./evidence-readiness";
import type { ReportFieldValue } from "./report-projection";
import type { OfficialStandardPackId } from "./saudi-standards-packs";

export type ReportAssistantIntent =
  | "write_from_inputs"
  | "fill_school_form"
  | "transfer_data"
  | "inspire_template";

export const UNMEASURED_IMPACT_LABEL = "لم يُقَس" as const;

export type ProvenanceLocation = {
  page: number;
  x: number;
  y: number;
  rawSnippet: string;
  confidence: number;
  extractedValue?: string;
};

export type ExtractedMetricProposal = {
  key: string;
  label: string;
  numerator?: number;
  denominator?: number;
  percent?: number;
  formattedValue: string;
  unit?: string;
  provenance: ProvenanceLocation;
  conflicts?: ProvenanceLocation[];
};

export type PdfProvenanceConflict = {
  key: string;
  label: string;
  values: Array<{
    formattedValue: string;
    provenance: ProvenanceLocation;
  }>;
};

export type PdfProvenanceResult = {
  textRuns: number;
  requiresOcrFallback: boolean;
  ocrRequired: boolean;
  manualFallback: boolean;
  pageCount: number;
  provenanceTokens: ProvenanceLocation[];
  snippets: ProvenanceLocation[];
  metrics: ExtractedMetricProposal[];
  detectedDates: Array<{
    isoDate: string;
    rawText: string;
    provenance: ProvenanceLocation;
  }>;
  conflicts: PdfProvenanceConflict[];
};

export type PiiStripCategory =
  | "school_name"
  | "student_name"
  | "phone"
  | "email"
  | "national_id"
  | "signature";

export type PiiStripSummary = {
  strippedCount: number;
  categories: PiiStripCategory[];
  noticeAr: string;
};

export type AssistantDraftProposal = {
  intent: ReportAssistantIntent;
  documentKind: "execution_report" | "workshop_plan";
  documentTypeCategory?:
    | "plan"
    | "activity_card"
    | "execution_report"
    | "meeting_minutes"
    | "impact_report"
    | "custom";
  documentCreationDate?: string;
  templateId: string;
  templateLabel: string;
  rationaleAr: string;
  missingQuestions: Array<{
    key: string;
    labelAr: string;
    required: boolean;
  }>;
  fields: Record<string, ReportFieldValue>;
  impactStatus: "unmeasured" | "measured";
  provenanceItems: ExtractedMetricProposal[];
  piiStripSummary: PiiStripSummary;
  manualFallback: boolean;
  aiMode: "live" | "mock" | "manual";
  needsClarification?: boolean;
  clarificationQuestionAr?: string;
  clarificationOptions?: Array<{
    id: string;
    labelAr: string;
    documentKind: "execution_report" | "workshop_plan";
  }>;
  profileAttributions?: Array<{
    field: string;
    value: string;
    sourceAr: string;
  }>;
  requiresConfirmation?: boolean;
  idempotencyKey?: string;
  warningAr?: string;
};

export type SmartEvidencePath =
  | "supporting_material"
  | "suggest"
  | "attach_upload"
  | "attach_url"
  | "reuse_existing";

export type SmartEvidenceSuggestion = {
  standardVersionId: number;
  standardKey: string;
  packId: OfficialStandardPackId;
  role: WorkAssetRole;
  rationaleAr: string;
  missingParts: string[];
  canProveExecution: boolean;
  manualFallback: boolean;
};

const ARABIC_INDIC_DIGIT_BASE = 0x0660;
const EXTENDED_ARABIC_INDIC_DIGIT_BASE = 0x06f0;

export function normalizeArabicNumerals(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - ARABIC_INDIC_DIGIT_BASE))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - EXTENDED_ARABIC_INDIC_DIGIT_BASE));
}

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`
 * even after leading whitespace) by prefixing an apostrophe (`'`).
 */
export function sanitizeSpreadsheetFormulaCell(value: unknown): string | number | boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === "boolean") {
    return value;
  }
  const text = String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

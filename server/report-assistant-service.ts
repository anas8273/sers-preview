import { createHash } from "node:crypto";
import JSZip from "jszip";
import { validateDocxStructure, type DocxStructureValidation } from "../scripts/output-acceptance-helpers";
import { assertNoForbiddenMinistryClaim, hasForbiddenMinistryClaim, normalizeReportIdentity } from "../shared/report-appearance";
import {
  normalizeArabicNumerals,
  UNMEASURED_IMPACT_LABEL,
  type AssistantDraftProposal,
  type ExtractedMetricProposal,
  type PdfProvenanceResult,
  type PiiStripCategory,
  type PiiStripSummary,
  type ProvenanceLocation,
  type ReportAssistantIntent,
} from "../shared/report-assistant";
import {
  ALL_REPORT_TEMPLATE_DEFINITIONS,
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
  type ReportFieldValue,
} from "../shared/report-projection";
import { AI_DRAFT_RULES } from "./ai-contracts";
import { redactAiSensitiveText, sanitizeAiTextInput } from "./ai-data-policy";
import { aiAvailability } from "./ai-policy";
import { invokeLLM } from "./_core/llm";
import { createWorkItemForUser, linkAssetToWorkForUser } from "./domain-db";
import {
  extractDigitalPdfProvenance,
  isValidIsoCalendarDate,
  MAX_PDF_IMPORT_BYTES,
  PdfImportValidationError,
  type ClassifiedDetectedDate,
  type ExtendedPdfProvenanceResult,
  type QuarantinedExtractionItem,
} from "./pdf-import-reader";
import { sanitizeStudentPiiText } from "./share-grant-db";
import {
  getReportDraftForUser,
  ReportDraftAccessError,
  ReportDraftConflictError,
  ReportDraftValidationError,
  saveReportDraftForUser,
  switchReportTemplateForUser,
} from "./work-report-draft-db";

export class ReportAssistantValidationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 422 = 400,
  ) {
    super(message);
    this.name = "ReportAssistantValidationError";
  }
}

const IDEMPOTENCY_CACHE_MAX = 500;
const idempotencyResults = new Map<string, { createdAt: number; payload: unknown }>();

function readIdempotency<T>(userId: number, scope: string, key?: string): T | undefined {
  if (!key) return undefined;
  const cacheKey = `${userId}:${scope}:${key}`;
  const entry = idempotencyResults.get(cacheKey);
  if (!entry) return undefined;
  if (Date.now() - entry.createdAt > 15 * 60_000) {
    idempotencyResults.delete(cacheKey);
    return undefined;
  }
  return entry.payload as T;
}

function storeIdempotency(userId: number, scope: string, key: string | undefined, payload: unknown) {
  if (!key) return;
  const cacheKey = `${userId}:${scope}:${key}`;
  if (idempotencyResults.size >= IDEMPOTENCY_CACHE_MAX) {
    const oldestKey = idempotencyResults.keys().next().value;
    if (oldestKey) idempotencyResults.delete(oldestKey);
  }
  idempotencyResults.set(cacheKey, { createdAt: Date.now(), payload });
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const MINISTRY_CLAIM_SKIP_KEYS = new Set([
  "pdfBase64",
  "docxBase64",
  "schoolLogoPng",
  "idempotencyKey",
  "templateId",
  "workItemId",
  "expectedRevision",
  "confirmedItemIds",
  "evidenceAssetIds",
]);

const MINISTRY_CLAIM_FIELD_LABELS: Record<string, string> = {
  promptText: "مدخلات التقرير",
  executionDate: "تاريخ التنفيذ",
  audience: "الفئة المستهدفة",
  impactNote: "قياس الأثر",
  pdfTextSnippet: "النص المقتبس",
  snippet: "النص المقتبس",
  referenceReportText: "النص المرجعي",
  referenceText: "النص المرجعي",
  targetTopic: "عنوان العمل الجديد",
  overrides: "القيم المعدّلة",
  fields: "حقول النموذج",
  fieldsOverride: "تعديلات الحقول",
  title: "عنوان التقرير",
};

export function assertNoForbiddenMinistryClaimDeep(
  value: unknown,
  label = "المدخلات",
  seen = new WeakSet<object>(),
): void {
  if (typeof value === "string") {
    assertNoForbiddenMinistryClaim(value, label);
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return;
    seen.add(value);
    for (const item of value) {
      assertNoForbiddenMinistryClaimDeep(item, label, seen);
    }
    return;
  }
  if (value && typeof value === "object") {
    if (seen.has(value)) return;
    seen.add(value);
    for (const [key, entryVal] of Object.entries(value as Record<string, unknown>)) {
      if (MINISTRY_CLAIM_SKIP_KEYS.has(key)) continue;
      const fieldLabel = MINISTRY_CLAIM_FIELD_LABELS[key] ?? label;
      assertNoForbiddenMinistryClaim(key, fieldLabel);
      assertNoForbiddenMinistryClaimDeep(entryVal, fieldLabel, seen);
    }
  }
}

function sanitizeProvenanceLocation(loc: ProvenanceLocation): ProvenanceLocation {
  return {
    ...loc,
    rawSnippet: stripReportAssistantPii(loc.rawSnippet).sanitized,
    ...(loc.extractedValue !== undefined
      ? { extractedValue: stripReportAssistantPii(loc.extractedValue).sanitized }
      : {}),
  };
}

export function stripProvenancePii<T extends PdfProvenanceResult>(provenance: T): T {
  const maybeQuarantined = (provenance as unknown as { quarantinedItems?: QuarantinedExtractionItem[] }).quarantinedItems;
  return {
    ...provenance,
    snippets: provenance.snippets.map(sanitizeProvenanceLocation),
    provenanceTokens: provenance.provenanceTokens.map(sanitizeProvenanceLocation),
    metrics: provenance.metrics.map(metric => ({
      ...metric,
      provenance: sanitizeProvenanceLocation(metric.provenance),
      ...(metric.conflicts
        ? { conflicts: metric.conflicts.map(sanitizeProvenanceLocation) }
        : {}),
    })),
    detectedDates: provenance.detectedDates.map(item => ({
      ...item,
      rawText: stripReportAssistantPii(item.rawText).sanitized,
      provenance: sanitizeProvenanceLocation(item.provenance),
    })),
    conflicts: provenance.conflicts.map(conflict => ({
      ...conflict,
      values: conflict.values.map(val => ({
        ...val,
        provenance: sanitizeProvenanceLocation(val.provenance),
      })),
    })),
    ...(maybeQuarantined
      ? {
          quarantinedItems: maybeQuarantined.map(item => ({
            ...item,
            rawValue: stripReportAssistantPii(item.rawValue).sanitized,
            provenance: sanitizeProvenanceLocation(item.provenance),
          })),
        }
      : {}),
  };
}

export function stripReportAssistantPii(raw: string): {
  sanitized: string;
  summary: PiiStripSummary;
} {
  if (!raw || !raw.trim()) {
    return {
      sanitized: "",
      summary: {
        strippedCount: 0,
        categories: [],
        noticeAr: "لا توجد بيانات شخصية أو مدرسية سابقة في النص المدخل.",
      },
    };
  }

  let text = raw
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "")
    .trim();
  const categories = new Set<PiiStripCategory>();
  let strippedCount = 0;

  // 1. Signatures / prior preparer / prior principal blocks (run before schoolPatterns so "مدير المدرسة:" stays signature)
  const signaturePatterns = [
    /(?:(?:(?:ال)?توقيع(?:\s*(?:المدير(?:ة)?|القائد(?:ة)?|المعلم(?:ة)?|المعد(?:ة)?|الوكيل(?:ة)?|المشرف(?:ة)?|رائد(?:ة)?\s+النشاط|الموجه(?:ة)?))?|قائد(?:ة)?\s+المدرسة|مدير(?:ة)?\s+المدرسة|وكيل(?:ة)?\s+المدرسة|إعداد\s+المعلم(?:ة)?|معد\s+التقرير)\s*[:：\u2010-\u2015\-]\s*[^\n،,;؛]+|(?:ال)?توقيع\s+(?:المدير(?:ة)?|القائد(?:ة)?|المعلم(?:ة)?|المعد(?:ة)?|الوكيل(?:ة)?|المشرف(?:ة)?|رائد(?:ة)?\s+النشاط|الموجه(?:ة)?)\s+(?!سابق\s+محجوب)[\u0621-\u064A\u064B-\u065F\u0670\u0640]{2,}(?:\s+[\u0621-\u064A\u064B-\u065F\u0670\u0640]{2,}){0,3}|(?:ال)?توقيع\s+(?!سابق\s+محجوب|ال|لل|بال|كال|ولي(?=\s|$)|في(?=\s|$)|من(?=\s|$)|على(?=\s|$)|إلى(?=\s|$)|عند(?=\s|$))[\u0621-\u064A\u064B-\u065F\u0670\u0640]{2,}(?:\s+[\u0621-\u064A\u064B-\u065F\u0670\u0640]{2,}){0,3})/gi,
  ];
  for (const pattern of signaturePatterns) {
    text = text.replace(pattern, () => {
      strippedCount += 1;
      categories.add("signature");
      return "[توقيع سابق محجوب]";
    });
  }

  // 2. Prior school names (e.g. "مدرسة الرواد السابقة", "المدرسة المتميزة الأهلية", "بمدرسة الرواد الأهلية", "المدرسة: المتميزة الأهلية", "اسم المدرسة: ...")
  const schoolPatterns = [
    /(?:(?:اسم\s+)?(?:ال)?(?:مدرسة|ابتدائية|متوسطة|ثانوية|مجمع)\s*[:：\u2010-\u2015\-]\s*[^\n،,;؛]+|(?<![\u0621-\u064A])(?:[وبفكل](?:ال)?|لل|ال)?(?:مدرسة|ابتدائية|متوسطة|ثانوية|مجمع)\s+(?!سابقة\s+محجوب|في(?=\s|$)|من(?=\s|$)|على(?=\s|$)|إلى(?=\s|$)|عن(?=\s|$)|مع(?=\s|$)|التي(?=\s|$)|الذي(?=\s|$))[\u0621-\u064A\u064B-\u065F\u0670\u06400-9٠-٩]{2,}(?:\s+[\u0621-\u064A\u064B-\u065F\u0670\u06400-9٠-٩]{2,}){0,4})/gi,
  ];
  for (const pattern of schoolPatterns) {
    text = text.replace(pattern, () => {
      strippedCount += 1;
      categories.add("school_name");
      return "[اسم مدرسة سابقة محجوب]";
    });
  }

  // 3. Student names (both with and without "الطالب/الطالبة" prefix when identifiable)
  const studentAfterSanitize = sanitizeStudentPiiText(text);
  if (studentAfterSanitize.hadPii) {
    if (studentAfterSanitize.sanitized.includes("[بيانات طالب محجوبة]")) {
      categories.add("student_name");
      strippedCount += 1;
    }
    if (studentAfterSanitize.sanitized.includes("[هوية محجوبة]")) {
      categories.add("national_id");
      strippedCount += 1;
    }
    if (studentAfterSanitize.sanitized.includes("[جوال محجوب]")) {
      categories.add("phone");
      strippedCount += 1;
    }
    if (studentAfterSanitize.sanitized.includes("[بريد محجوب]")) {
      categories.add("email");
      strippedCount += 1;
    }
    text = studentAfterSanitize.sanitized;
  }

  // 4. Redact any remaining phones/emails/IDs via redactAiSensitiveText (preserving Arabic-Indic digits when nothing new redacted)
  const countAiPlaceholder = (s: string) => s.split("[بيانات حساسة محجوبة]").length - 1;
  const beforeAiCount = countAiPlaceholder(text);
  const aiRedacted = redactAiSensitiveText(text) ?? text;
  const afterAiCount = countAiPlaceholder(aiRedacted);
  if (afterAiCount > beforeAiCount) {
    categories.add("student_name");
    strippedCount += afterAiCount - beforeAiCount;
    text = aiRedacted;
  }

  const categoryList = Array.from(categories);
  const noticeAr =
    strippedCount > 0
      ? `تم تجريد ${strippedCount} عنصرًا من البيانات الحساسة أو السابقة قبل المعالجة (${categoryList.join("، ")}).`
      : "لم يُرصد نص يحمل بيانات طلاب أو مدرسة سابقة؛ يُحفظ التصميم البنيوي فقط.";

  return {
    sanitized: text,
    summary: {
      strippedCount,
      categories: categoryList,
      noticeAr,
    },
  };
}

export const CLARIFY_TEMPLATE_ID = "clarify" as const;
export const CLARIFY_QUESTION_AR = "ما المطلوب؟ خطة، أم بطاقة نشاط، أم تقرير عن التنفيذ؟" as const;

export type TemplateRoutingSelection = {
  documentKind: "execution_report" | "workshop_plan";
  timeIntent: "prospective" | "retrospective" | "ambiguous";
  templateId: string;
  templateLabel: string;
  rationaleAr: string;
  needsClarification?: boolean;
  clarificationQuestionAr?: string;
  clarificationOptions?: Array<{
    id: string;
    labelAr: string;
    documentKind: "execution_report" | "workshop_plan";
  }>;
};

export function selectTemplateAndKind(
  promptText: string,
  explicitTemplateId?: string,
): TemplateRoutingSelection {
  // 0. Always respect an explicit user template selection without silent override.
  if (explicitTemplateId && ALL_REPORT_TEMPLATE_DEFINITIONS[explicitTemplateId]) {
    const def = ALL_REPORT_TEMPLATE_DEFINITIONS[explicitTemplateId]!;
    const isPlan = def.id === "workshop-plan" || def.id === "action-plan";
    return {
      documentKind: isPlan ? "workshop_plan" : "execution_report",
      timeIntent: isPlan ? "prospective" : "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: `تم اعتماد قالب «${def.label}» بناءً على اختيارك المباشر.`,
      needsClarification: false,
    };
  }

  const normalized = normalizeArabicNumerals(promptText).trim();
  const compact = normalized.replace(/[\u064B-\u065F\u0670\u0640]/g, "");

  // 1. Separate time-intent detection with Arabic-safe word boundaries so "سيتم تنفيذ" NEVER matches "تم تنفيذ".
  const hasExplicitReportPrefix = /(?:^|[^\u0621-\u064A])(?:تقرير|محضر|ملخص)(?=$|[^\u0621-\u064A])/.test(compact);
  const hasStrongProspectiveSignal =
    /(?:^|[^\u0621-\u064A])(?:نخطط|نعتزم|سننفذ|سيتم\s+تنفيذ|ستتم|سوف\s+(?:يتم|ننفذ|تنفذ)|ستقام|سيقام|خطة\s+مقترحة|خطة\s+(?:ل|لـ)?(?:ورشة|عمل|نشاط|تدريب|برنامج)|مقترح(?:ة)?(?:\s+(?:ورشة|برنامج|نشاط|خطة))?|الأسبوع\s+القادم|الشهر\s+القادم|الفصل\s+القادم|قبل\s+التنفيذ)(?=$|[^\u0621-\u064A])/.test(
      compact,
    );
  const hasStandalonePlanWord =
    !hasExplicitReportPrefix &&
    /(?:^|[^\u0621-\u064A])خطة(?=$|[^\u0621-\u064A])/.test(compact);
  const hasExecutionSignal =
    /(?:^|[^\u0621-\u064A])(?:نفذنا|نفذت|أقيمت|أقيم|اقيمت|اقيم|تم\s+تنفيذ|تم\s+تطبيق|تم\s+تفعيل|تم\s+عقد|تمت\s+إقامة|حضر\s+\d+|بحضور\s+\d+|تم\s+إنجاز)(?=$|[^\u0621-\u064A])/.test(
      compact,
    );

  const isPlanIntent = (hasStrongProspectiveSignal || hasStandalonePlanWord) && !hasExecutionSignal;

  if (isPlanIntent) {
    const isWorkshopSpecific = /(?:ورشة|ورش\s+عمل|تدريب(?:ية|ي)?)/i.test(compact);
    const def = isWorkshopSpecific
      ? ALL_REPORT_TEMPLATE_DEFINITIONS["workshop-plan"]!
      : ALL_REPORT_TEMPLATE_DEFINITIONS["action-plan"]!;
    return {
      documentKind: "workshop_plan",
      timeIntent: "prospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: isWorkshopSpecific
        ? "تم اختيار «خطة ورشة» لأن المدخل يصف تخطيطًا مستقبليًا لورشة ولم يُسجّل تنفيذ فعلي بعد."
        : "تم اختيار «خطة عمل / برنامج» لأن المدخل يصف تخطيطًا مستقبليًا يشمل الاحتياج والإجراء والمسؤول والموعد ومؤشر المتابعة دون افتراض تنفيذ فعلي.",
      needsClarification: false,
    };
  }

  // 2. Route specialized document structures first (most specific to least specific; no greedy keyword hijacks).
  if (/(?:تقرير\s+(?:قياس\s+)?[أا]ثر|قياس\s+[أا]ثر\s+(?:برنامج|تدخل|مبادرة|خطة))/i.test(compact)) {
    const def = ALL_REPORT_TEMPLATE_DEFINITIONS["impact-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير قياس أثر» لإبراز أساس المقارنة القبلي/البعدي وحدودها وأداة القياس دون تحويل الهدف إلى نتيجة.",
      needsClarification: false,
    };
  }

  if (/(?:بطاقة\s+(?:تنفيذ\s+)?(?:نشاط|فعالية|برنامج))/i.test(compact)) {
    const def = ALL_REPORT_TEMPLATE_DEFINITIONS["activity-card"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «بطاقة نشاط موجزة» لتمييزها بنيويًا عن التقرير السردي المطوّل.",
      needsClarification: false,
    };
  }
  if (/(?:مجتمع(?:ات)?\s+(?:ال)?تعلم\s+(?:ال)?مهني(?:ة)?|\bPLC\b)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["plc-minutes"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «محضر مجتمع تعلم مهني PLC» للحفاظ على بنية المهارة المستهدفة وبيانات الطلاب والتدخلات المتفق عليها.",
      needsClarification: false,
    };
  }

  if (/(?:بحث\s+الدرس|الدرس\s+البحثي|lesson\s+study)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["lesson-study"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير بحث الدرس» لاحتوائه على تصميم الدرس ونتائج الملاحظة الصفية وتعديلات الدورة القادمة.",
      needsClarification: false,
    };
  }

  if (/(?:بحث\s+[إا]جرائي|action\s+research)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["action-research"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «ملخص بحث إجرائي» لتمثيل المشكلة التربوية وأسئلة البحث والتدخل وأدوات القياس.",
      needsClarification: false,
    };
  }

  if (/(?:[إا]ستراتيجي(?:ة|ات))/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["strategy-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير تطبيق استراتيجية تدريس» لملاءمته لتوثيق اسم الاستراتيجية والدرس وتفاعل الطلاب ومؤشرات الأثر.",
      needsClarification: false,
    };
  }

  if (/(?:تقرير\s+تعليمي|تقرير\s+تربوي|تقرير\s+[إا]نجاز\s+(?:[أا]سبوعي|فصلي|شهري))/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["educational-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير تعليمي شامل» لملاءمته لتفصيل المجال التعليمي والمنجزات والتحديات.",
      needsClarification: false,
    };
  }

  if (/(?:زيار(?:ة|ات)|ملاحظة\s+صفية|تقويم\s+درس)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["visit-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير زيارة» لاحتوائه على حقول الصف والملاحظات والإيجابيات.",
      needsClarification: false,
    };
  }

  if (/(?:اجتماع|محضر|لجنة|مجلس\s+مدرس)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["meeting-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «محضر/تقرير اجتماع» لملاءمته لبنود الحضور والقرارات.",
      needsClarification: false,
    };
  }

  if (/(?:ورشة|ورش\s+عمل|تدريب(?:ية|ي)?|درس\s+تطبيقي|حصة\s+تطبيقية)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["workshop-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير ورشة» لأن الوصف يشير إلى تنفيذ ورشة تدريبية أو تعليمية.",
      needsClarification: false,
    };
  }

  if (/(?:مبادرة|مبادرات)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["initiative-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير مبادرة» لتمثيل الأنشطة والمخرجات.",
      needsClarification: false,
    };
  }

  if (/(?:برنامج|تقرير\s+(?:تنفيذ\s+)?(?:نشاط|فعالية)|تفعيل\s+يوم)/i.test(compact)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["program-report"]!;
    return {
      documentKind: "execution_report",
      timeIntent: "retrospective",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير برنامج» لملاءمته لتفصيل الأهداف وخطوات التنفيذ.",
      needsClarification: false,
    };
  }

  // 3. Explicit general report or execution statement routes to "custom".
  if (
    compact.length < 4 ||
    hasExplicitReportPrefix ||
    hasExecutionSignal ||
    /(?:توثيق|خطاب|شكر|تقدير|تغطية)/i.test(compact)
  ) {
    const def = REPORT_TEMPLATE_DEFINITIONS["custom"]!;
    return {
      documentKind: "execution_report",
      timeIntent: hasExecutionSignal ? "retrospective" : "ambiguous",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير عام» لمرونته عندما تكون المدخلات عامة أو مختصرة.",
      needsClarification: false,
    };
  }

  // 4. Bare topic title without document kind or tense (e.g., "أسبوع القراءة") -> single concise clarification.
  return {
    documentKind: "execution_report",
    timeIntent: "ambiguous",
    templateId: CLARIFY_TEMPLATE_ID,
    templateLabel: "تحديد نوع المستند المطلوب",
    rationaleAr: `${CLARIFY_QUESTION_AR} لم يُفترض تنفيذ فعلي أو تاريخ أو حضور قبل اختيارك.`,
    needsClarification: true,
    clarificationQuestionAr: CLARIFY_QUESTION_AR,
    clarificationOptions: [
      { id: "workshop-plan", labelAr: "خطة (قبل التنفيذ)", documentKind: "workshop_plan" },
      { id: "program-report", labelAr: "بطاقة نشاط / برنامج", documentKind: "execution_report" },
      { id: "custom", labelAr: "تقرير عن التنفيذ", documentKind: "execution_report" },
    ],
  };
}

export type DeterministicDetectedDateInput = PdfProvenanceResult["detectedDates"][number] &
  Partial<Pick<ClassifiedDetectedDate, "dateKind" | "calendar" | "labelAr" | "isEventDateCandidate">>;

export type DeterministicProvenanceInput = Pick<PdfProvenanceResult, "metrics" | "conflicts"> & {
  detectedDates: DeterministicDetectedDateInput[];
  quarantinedItems?: QuarantinedExtractionItem[];
};

function normalizeAndValidateDateInput(rawDate?: string): { isoDate: string; invalidRaw?: string } {
  const trimmed = rawDate?.trim();
  if (!trimmed) return { isoDate: "" };
  const normalized = normalizeArabicNumerals(trimmed);
  const match = /^((?:19|20|13|14|15)\d{2})[-/](\d{1,2})[-/](\d{1,2})$/.exec(normalized);
  if (!match) {
    return { isoDate: "", invalidRaw: trimmed };
  }
  const isoCandidate = `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}`;
  if (!isValidIsoCalendarDate(isoCandidate)) {
    return { isoDate: "", invalidRaw: trimmed };
  }
  return { isoDate: isoCandidate };
}

function selectEventDateFromProvenance(
  detectedDates: DeterministicProvenanceInput["detectedDates"] | undefined,
  documentKind: "execution_report" | "workshop_plan",
): string {
  if (!detectedDates || detectedDates.length === 0) return "";
  const validCandidates = detectedDates.filter(d => {
    if (!isValidIsoCalendarDate(d.isoDate)) return false;
    const kind = d.dateKind ?? "unknown";
    if (kind === "print" || kind === "issue" || kind === "creation" || kind === "approval") {
      return false;
    }
    if (d.isEventDateCandidate === false) return false;
    return true;
  });

  if (validCandidates.length === 0) return "";
  if (documentKind === "workshop_plan") {
    return (
      validCandidates.find(d => d.dateKind === "scheduled")?.isoDate ??
      validCandidates.find(d => d.dateKind === "execution")?.isoDate ??
      validCandidates.find(d => !d.dateKind || d.dateKind === "unknown")?.isoDate ??
      ""
    );
  }
  return (
    validCandidates.find(d => d.dateKind === "execution")?.isoDate ??
    validCandidates.find(d => !d.dateKind || d.dateKind === "unknown")?.isoDate ??
    ""
  );
}

function parseMetricOverrideValue(
  rawOverride: string,
  fallbackDenominator?: number,
): {
  valid: boolean;
  numerator?: number;
  denominator?: number;
  percent?: number;
  formattedValue: string;
  isRatio: boolean;
} {
  const trimmed = rawOverride.trim();
  const normalized = normalizeArabicNumerals(trimmed);
  const ratioMatch = /(\d+)\s*(?:\/|من\s+(?:أصل\s+)?)\s*(\d+)/.exec(normalized);
  if (ratioMatch) {
    const numerator = Number(ratioMatch[1]);
    const denominator = Number(ratioMatch[2]);
    if (
      !Number.isSafeInteger(numerator) ||
      !Number.isSafeInteger(denominator) ||
      numerator < 0 ||
      denominator <= 0 ||
      numerator > denominator
    ) {
      return { valid: false, formattedValue: trimmed, isRatio: true };
    }
    const percent = Math.round((numerator / denominator) * 1000) / 10;
    return {
      valid: true,
      numerator,
      denominator,
      percent,
      formattedValue: `${numerator}/${denominator} (${percent}%)`,
      isRatio: true,
    };
  }

  if (/^\d+$/.test(normalized)) {
    const numerator = Number(normalized);
    if (!Number.isSafeInteger(numerator) || numerator < 0) {
      return { valid: false, formattedValue: trimmed, isRatio: false };
    }
    if (fallbackDenominator !== undefined) {
      if (fallbackDenominator <= 0 || numerator > fallbackDenominator) {
        return { valid: false, formattedValue: trimmed, isRatio: true };
      }
      const percent = Math.round((numerator / fallbackDenominator) * 1000) / 10;
      return {
        valid: true,
        numerator,
        denominator: fallbackDenominator,
        percent,
        formattedValue: `${numerator}/${fallbackDenominator} (${percent}%)`,
        isRatio: true,
      };
    }
    return {
      valid: true,
      numerator,
      formattedValue: String(numerator),
      isRatio: false,
    };
  }

  return { valid: true, formattedValue: trimmed, isRatio: false };
}

export function buildDeterministicFields(input: {
  promptText: string;
  documentKind: "execution_report" | "workshop_plan";
  templateId: string;
  executionDate?: string;
  audience?: string;
  impactNote?: string;
  provenance?: DeterministicProvenanceInput;
  confirmedMetricIds?: string[];
  overrides?: Record<string, string>;
}): {
  fields: Record<string, ReportFieldValue>;
  impactStatus: "unmeasured" | "measured";
  missingQuestions: AssistantDraftProposal["missingQuestions"];
} {
  const cleanPrompt = input.promptText.trim();
  const isAmbiguousOrEmpty = cleanPrompt.length < 4;
  const isClarificationMode = input.templateId === CLARIFY_TEMPLATE_ID;

  const explicitDateCheck = normalizeAndValidateDateInput(input.executionDate);
  const resolvedDate =
    explicitDateCheck.isoDate ||
    (isClarificationMode ? "" : selectEventDateFromProvenance(input.provenance?.detectedDates, input.documentKind));

  const metricsToUse: ExtractedMetricProposal[] = (input.provenance?.metrics ?? []).filter(m =>
    !input.confirmedMetricIds || input.confirmedMetricIds.length === 0 || input.confirmedMetricIds.includes(m.key),
  );

  const conflictKeySet = new Set((input.provenance?.conflicts ?? []).map(c => c.key));

  // R01: NEVER fall back from attendance_ratio to metricsToUse[0] (completion ratios must never populate attendance).
  const attendanceMetric = metricsToUse.find(m => m.key === "attendance_ratio");
  const hasAttendanceConflict = Boolean(
    attendanceMetric?.conflicts?.length || conflictKeySet.has("attendance_ratio"),
  );
  const rawAttendanceOverride = input.overrides?.attendance_ratio?.trim();

  let resolvedParticipantsCount: number | undefined;
  let invalidAttendanceOverride = false;
  if (!isClarificationMode) {
    if (rawAttendanceOverride) {
      const parsed = parseMetricOverrideValue(rawAttendanceOverride, attendanceMetric?.denominator);
      if (parsed.valid && parsed.numerator !== undefined && Number.isSafeInteger(parsed.numerator)) {
        resolvedParticipantsCount = parsed.numerator;
      } else {
        invalidAttendanceOverride = true;
      }
    } else if (!hasAttendanceConflict && attendanceMetric) {
      const num = attendanceMetric.numerator;
      const den = attendanceMetric.denominator;
      const isValidRatio =
        num !== undefined &&
        Number.isSafeInteger(num) &&
        num >= 0 &&
        (den === undefined || (Number.isSafeInteger(den) && den > 0 && num <= den));
      if (isValidRatio) {
        resolvedParticipantsCount = num;
      }
    }
  }

  const metricSummaryParts: string[] = [];
  const unresolvedMetricKeys = new Set<string>();
  for (const m of metricsToUse) {
    const isConflicted = Boolean(m.conflicts?.length || conflictKeySet.has(m.key));
    const overrideVal = input.overrides?.[m.key]?.trim();
    if (overrideVal) {
      const parsed = parseMetricOverrideValue(overrideVal, m.denominator);
      if (parsed.valid) {
        metricSummaryParts.push(`${m.label}: ${parsed.formattedValue}`);
      } else {
        unresolvedMetricKeys.add(m.key);
      }
      continue;
    }
    if (isConflicted) {
      unresolvedMetricKeys.add(m.key);
      continue;
    }
    if (
      m.numerator !== undefined &&
      m.denominator !== undefined &&
      (m.denominator <= 0 || m.numerator < 0 || m.numerator > m.denominator)
    ) {
      continue;
    }
    metricSummaryParts.push(`${m.label}: ${m.formattedValue} (مرجع: صفحة ${m.provenance.page})`);
  }

  // If user supplied an explicit attendance_ratio override without an extracted attendance metric, still reflect it cleanly.
  if (rawAttendanceOverride && !attendanceMetric && !invalidAttendanceOverride) {
    const parsed = parseMetricOverrideValue(rawAttendanceOverride);
    if (parsed.valid) {
      metricSummaryParts.push(`نسبة الحضور / المشاركة: ${parsed.formattedValue}`);
    }
  }

  const cleanAudience = input.audience?.trim()
    ? stripReportAssistantPii(assertNoForbiddenMinistryClaim(input.audience.trim(), "الفئة المستهدفة")).sanitized
    : undefined;
  const cleanImpactRaw = input.impactNote?.trim()
    ? stripReportAssistantPii(assertNoForbiddenMinistryClaim(input.impactNote.trim(), "قياس الأثر")).sanitized
    : undefined;

  const hasMeasuredImpact = Boolean(
    cleanImpactRaw &&
      cleanImpactRaw.length > 0 &&
      cleanImpactRaw !== UNMEASURED_IMPACT_LABEL,
  );
  const impactValue = hasMeasuredImpact ? cleanImpactRaw! : UNMEASURED_IMPACT_LABEL;

  const missingQuestions: AssistantDraftProposal["missingQuestions"] = [];
  if (isClarificationMode) {
    missingQuestions.push({
      key: "documentKind",
      labelAr: CLARIFY_QUESTION_AR,
      required: true,
    });
  }
  if (isAmbiguousOrEmpty) {
    missingQuestions.push({
      key: "summary",
      labelAr: "أدخل وصفًا موجزًا للنشاط أو الهدف لتعبئة المسودة دون افتراضات",
      required: true,
    });
  }
  if (explicitDateCheck.invalidRaw) {
    missingQuestions.push({
      key: "executionDate",
      labelAr: `التاريخ المدخل (${explicitDateCheck.invalidRaw}) غير صالح تقويميًا؛ يرجى إدخال تاريخ صحيح`,
      required: true,
    });
  } else if (!resolvedDate && input.documentKind === "execution_report" && !isClarificationMode) {
    missingQuestions.push({
      key: "executionDate",
      labelAr: "تاريخ التنفيذ الفعلي غير مذكور في المدخلات؛ يرجى تحديده",
      required: true,
    });
  }
  if (invalidAttendanceOverride) {
    missingQuestions.push({
      key: "attendance_ratio",
      labelAr: "قيمة الحضور المعدّلة غير منطقية (البسط أكبر من المقام)؛ يرجى إدخال نسبة صحيحة",
      required: true,
    });
  } else if (unresolvedMetricKeys.has("attendance_ratio")) {
    missingQuestions.push({
      key: "attendance_ratio",
      labelAr: "يوجد تعارض في بيانات الحضور المستخرجة؛ اختر القيمة المعتمدة صراحةً قبل الاعتماد",
      required: true,
    });
  }
  if (input.provenance?.quarantinedItems && input.provenance.quarantinedItems.length > 0) {
    for (const item of input.provenance.quarantinedItems) {
      missingQuestions.push({
        key: item.key ?? item.kind,
        labelAr: item.reasonAr,
        required: true,
      });
    }
  }
  if (!hasMeasuredImpact && !isClarificationMode) {
    missingQuestions.push({
      key: "impact",
      labelAr: "هل أُجري قياس أثر بعدي؟ يبقى الحقل «لم يُقَس» حتى يُسجَّل قياس فعلي",
      required: false,
    });
  }

  const fields: Record<string, ReportFieldValue> = {};
  if (!isAmbiguousOrEmpty) {
    const shortTitle = cleanPrompt.slice(0, 80);
    fields.summary = isClarificationMode
      ? `مسودة مبدئية بعنوان «${cleanPrompt}» — حدّد نوع المستند (خطة، بطاقة نشاط، أو تقرير تنفيذ) قبل إثبات أي تنفيذ.`
      : input.documentKind === "workshop_plan"
        ? `خطة مقترحة (قبل التنفيذ): ${cleanPrompt}\n— تُنظّم هذه المسودة محاور الإعداد المقترحة دون افتراض تنفيذ فعلي أو تاريخ أو حضور قبل الإقرار.`
        : cleanPrompt.length <= 80
          ? `مسودة تقرير تنفيذ: ${cleanPrompt} — راجع المحاور وأكمل التفاصيل الموثقة (تاريخ التنفيذ، الحضور الفعلي، والمخرجات) دون افتراض قيم مجهولة.`
          : cleanPrompt;
    fields.objectives = isClarificationMode
      ? `تحديد الهدف الرئيس لـ «${shortTitle}» بعد اختيار نوع المستند المناسب (خطة، بطاقة نشاط، أو تقرير تنفيذ).`
      : input.documentKind === "workshop_plan"
        ? `1. تحديد الهدف الرئيس لـ «${shortTitle}».\n2. تهيئة الأنشطة والمواد التدريبية المناسبة للفئة المستهدفة قبل التنفيذ.`
        : `1. توثيق أهداف «${shortTitle}» كما نُفّذت فعليًا.\n2. ربط المخرجات بالشواهد المعتمدة دون افتراض أرقام غير موثقة.`;
    if (cleanAudience) {
      fields.audience = cleanAudience;
    }
    if (isClarificationMode) {
      // Do not imply actual execution, dates, or counts in clarification mode.
      fields.results = "بانتظار تحديد نوع المستند (خطة أو بطاقة نشاط أو تقرير تنفيذ)؛ لم تُفترض نتائج أو أعداد حضور.";
    } else if (input.documentKind === "workshop_plan") {
      fields.implementation =
        "خطة عمل مقترحة قيد الإعداد ولم يُثبت تنفيذها بعد:\n- تحديد الموعد المستهدف ومكان التنفيذ.\n- تجهيز المحتوى التدريبي وأدوات التحقق.";
      fields.results = "لم تُسجّل نتائج تنفيذ بعد (مرحلة التخطيط).";
      fields.recommendations = "مراجعة الخطة واعتماد الموعد والفئة المستهدفة قبل البدء بالتنفيذ.";
    } else {
      fields.implementation =
        "خطوات التنفيذ الفعلية (قابلة للتحرير والاستكمال):\n- التهيئة والتعريف بمحاور التنفيذ.\n- تطبيق الأنشطة العملية وتوثيق الشواهد الفعلية.";
      fields.results =
        metricSummaryParts.length > 0
          ? metricSummaryParts.join("\n")
          : "المخرجات والنتائج المرصودة (قابلة للتحرير): أضف المخرجات الفعلية المدعومة بالشواهد؛ لم تُحتسب أعداد حضور أو نتائج غير مذكورة.";
      fields.recommendations = "توصيات ما بعد التنفيذ: توثيق أداة قياس الأثر البعدي وتحديد خطوات المتابعة.";
    }
  }
  fields.impact = impactValue;

  if (!isClarificationMode) {
    if (input.templateId === "action-plan") {
      if (!isAmbiguousOrEmpty) {
        fields.need = `تحديد الاحتياج التعليمي المرتبط بـ «${cleanPrompt.slice(0, 120)}» استنادًا إلى بيانات التشخيص.`;
        fields.actionPlan = "خطوات التنفيذ المقترحة قبل البدء (تُستكمل قبل التنفيذ دون افتراض إنجاز فعلي).";
        fields.followUpIndicator = "مؤشر متابعة قابل للقياس يُحدد قبل التنفيذ.";
      }
      if (resolvedDate) {
        fields.scheduledDate = resolvedDate;
      }
    } else if (input.templateId === "activity-card") {
      if (!isAmbiguousOrEmpty) {
        fields.activityName = cleanPrompt.slice(0, 120);
        fields.briefSummary = `بطاقة نشاط موجزة لـ «${cleanPrompt.slice(0, 120)}» — أضف تاريخ التنفيذ الفعلي والمنفذ وعدد المستفيدين الموثّق.`;
      }
      if (resolvedDate) {
        fields.executionDate = resolvedDate;
      }
    } else if (input.templateId === "impact-report") {
      if (!isAmbiguousOrEmpty) {
        fields.programTitle = cleanPrompt.slice(0, 120);
        fields.comparisonBaseline = "أدخل نتائج القياس القبلي والبعدي المتكافئ (لا يُحوَّل الهدف إلى نتيجة مقاسة).";
        fields.comparisonLimits = "وضّح حجم العينة والمستبعدين (كالغائبين) وحدود التعميم.";
        fields.measuredOutcome = impactValue;
      }
      if (resolvedDate) {
        fields.executionDate = resolvedDate;
      }
    } else if (input.templateId === "workshop-report" || input.templateId === "workshop-plan") {
      if (!isAmbiguousOrEmpty) {
        fields.workshopTitle = cleanPrompt.slice(0, 120);
        if (input.templateId === "workshop-plan") {
          fields.need = `تحديد الاحتياج التدريبي لـ «${cleanPrompt.slice(0, 120)}».`;
          fields.actionPlan = "إعداد محاور الورشة وموادها وأداة التحقق قبل موعد التنفيذ.";
          fields.followUpIndicator = "مؤشر متابعة التطبيق بعد تنفيذ الورشة.";
        }
      }
      if (resolvedDate) {
        fields.workshopDate = resolvedDate;
        if (input.templateId === "workshop-plan") fields.scheduledDate = resolvedDate;
      }
      if (resolvedParticipantsCount !== undefined && Number.isSafeInteger(resolvedParticipantsCount)) {
        fields.participantsCount = resolvedParticipantsCount;
      }
    } else if (input.templateId === "program-report" && resolvedDate) {
      fields.executionDate = resolvedDate;
    } else if (input.templateId === "strategy-report") {
      if (!isAmbiguousOrEmpty) fields.strategyName = cleanPrompt.slice(0, 120);
      if (resolvedDate) fields.executionDate = resolvedDate;
    } else if (input.templateId === "initiative-report" && resolvedDate) {
      fields.initiativeDate = resolvedDate;
    } else if (input.templateId === "meeting-report") {
      if (resolvedDate) fields.meetingDate = resolvedDate;
      if (!isAmbiguousOrEmpty) {
        fields.decisions = "القرارات المعتمدة في الاجتماع (تُوثّق كما أُقرت فعليًا).";
        fields.decisionOwners = ["تحديد المسؤول عن كل قرار وموعد المتابعة"];
      }
    } else if (input.templateId === "visit-report" && resolvedDate) {
      fields.visitDate = resolvedDate;
    } else if (input.templateId === "plc-minutes") {
      if (!isAmbiguousOrEmpty) fields.plcTitle = cleanPrompt.slice(0, 120);
      if (resolvedDate) fields.sessionDate = resolvedDate;
    } else if (input.templateId === "lesson-study") {
      if (!isAmbiguousOrEmpty) fields.studyTopic = cleanPrompt.slice(0, 120);
      if (resolvedDate) fields.studyDate = resolvedDate;
    } else if (input.templateId === "action-research") {
      if (!isAmbiguousOrEmpty) fields.researchTitle = cleanPrompt.slice(0, 120);
    } else if (input.templateId === "educational-report" && resolvedDate) {
      fields.reportDate = resolvedDate;
    }
  }

  // Filter strictly to defined fields in template
  const templateDef = ALL_REPORT_TEMPLATE_DEFINITIONS[input.templateId] ?? REPORT_TEMPLATE_DEFINITIONS.custom;
  const allowedKeys = new Set(templateDef.fields.map(f => f.key));
  const filteredFields: Record<string, ReportFieldValue> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (allowedKeys.has(k)) {
      filteredFields[k] = v;
    }
  }

  return {
    fields: filteredFields,
    impactStatus: hasMeasuredImpact ? "measured" : "unmeasured",
    missingQuestions,
  };
}

/**
 * NEW-09 / K03 / P4.1: Post-LLM anti-hallucination grounding guard for title-only input.
 * Rejects live LLM narrative refinements that fabricate dates, counts, percentages,
 * or measured-impact claims absent from the user's source prompt.
 */
export function validateTitleOnlyLlmGrounding(
  promptText: string,
  candidateSummary: string,
): { grounded: boolean; reason?: string } {
  const prompt = String(promptText ?? "");
  const candidate = String(candidateSummary ?? "");

  const promptHasDate =
    /(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|(?:14[345]\d|20[23]\d)\s*(?:هـ|م)?)/.test(prompt);
  const candidateHasDate =
    /(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|(?:14[345]\d|20[23]\d)\s*(?:هـ|م)?)/.test(candidate);
  if (!promptHasDate && candidateHasDate) {
    return { grounded: false, reason: "fabricated_date" };
  }

  const promptHasNumbers = /[0-9٠-٩۰-۹]+/.test(prompt);
  const candidateHasCountOrPct =
    /(?:[0-9٠-٩۰-۹]+\s*(?:%|٪|طالب|طالبة|معلم|معلمة|مشارك|مشاركة|متدرب|متدربة|مستفيد|مستفيدة|ساعة|ساعات|يوم|أيام))/.test(candidate);
  if (!promptHasNumbers && candidateHasCountOrPct) {
    return { grounded: false, reason: "fabricated_count_or_percentage" };
  }

  const promptHasMeasuredImpact =
    /(?:قياس\s*الأثر|استبانة|اختبار\s*بعدي|ارتفعت?\s*بنسبة|تحسّن\s*بنسبة|نتيجة\s*القياس)/.test(prompt);
  const candidateClaimsMeasuredImpact =
    /(?:ارتفع(?:ت)?\s*(?:نسبة|مستوى)|تحسّن(?:ت)?\s*بنسبة|أثبت(?:ت)?\s*نتائج\s*القياس|حقق(?:ت)?\s*نسبة\s*رضا)/.test(candidate);
  if (!promptHasMeasuredImpact && candidateClaimsMeasuredImpact) {
    return { grounded: false, reason: "fabricated_measured_impact" };
  }

  return { grounded: true };
}

async function maybeRefineNarrativeWithLlm(params: {
  intent: ReportAssistantIntent;
  promptText: string;
  templateLabel: string;
  documentKind: "execution_report" | "workshop_plan";
  manualFallback?: boolean;
  simulateError?: "429" | "503";
}): Promise<{ aiMode: "live" | "manual"; manualFallback: boolean; summaryEnhancement?: string; warningAr?: string }> {
  if (params.simulateError === "429") {
    return {
      aiMode: "manual",
      manualFallback: true,
      warningAr: "تم استنفاد حصة المساعد الذكي (429) — تم التبديل تلقائيًا إلى المسار اليدوي المنظم مع الاحتفاظ بجميع مدخلاتك.",
    };
  }
  if (params.simulateError === "503") {
    return {
      aiMode: "manual",
      manualFallback: true,
      warningAr: "خدمة المساعد الذكي غير متاحة مؤقتًا (503) — تم التبديل تلقائيًا إلى المسار اليدوي المنظم دون فقدان أي بيانات.",
    };
  }
  if (params.manualFallback || !aiAvailability(true).available) {
    return {
      aiMode: "manual",
      manualFallback: true,
      warningAr: "المساعد التلقائي غير مفعّل حاليًا — يمكنك المتابعة عبر المسار اليدوي المنظم بنفس القواعد والحفظ.",
    };
  }

  try {
    const safeInput = sanitizeAiTextInput({
      intent: params.intent,
      templateLabel: params.templateLabel,
      documentKind: params.documentKind,
      prompt: params.promptText,
    });
    const response = await invokeLLM({
      messages: [
        { role: "system", content: AI_DRAFT_RULES },
        {
          role: "user",
          content: JSON.stringify({
            instruction: "صغ ملخصًا عربيًا موجزًا من المدخلات المقدمة فقط دون اختلاق أي تاريخ أو عدد أو نتيجة أو قياس أثر.",
            data: safeInput,
          }),
        },
      ],
      maxTokens: 400,
    });
    const content = response.choices?.[0]?.message?.content;
    if (typeof content === "string" && content.trim().length > 0) {
      const stripped = stripReportAssistantPii(content.trim()).sanitized;
      const grounding = validateTitleOnlyLlmGrounding(params.promptText, stripped);
      if (stripped && !hasForbiddenMinistryClaim(stripped) && grounding.grounded) {
        return { aiMode: "live", manualFallback: false, summaryEnhancement: stripped };
      }
      if (!grounding.grounded) {
        return {
          aiMode: "manual",
          manualFallback: true,
          warningAr: "تم رفض صياغة مزود الذكاء الاصطناعي لاحتوائها على بيانات غير مذكورة في المدخلات، وأُبقيت المسودة المنظمة يدويًا.",
        };
      }
    }
    return {
      aiMode: "manual",
      manualFallback: true,
      warningAr: "تعذر اعتماد صياغة المزود؛ تم إبقاء المسودة المنظمة يدويًا.",
    };
  } catch {
    return {
      aiMode: "manual",
      manualFallback: true,
      warningAr: "تعذر الاتصال بمزود الصياغة؛ تم التبديل التلقائي إلى المسار اليدوي المنظم.",
    };
  }
}

function parseAssistantReportIdentity(raw: Record<string, unknown>) {
  try {
    return normalizeReportIdentity(raw);
  } catch (error) {
    throw new ReportAssistantValidationError(
      error instanceof Error ? error.message : "بيانات الهوية المدرسية غير صالحة",
      400,
    );
  }
}

export async function prepareAssistantDraft(
  userId: number,
  input: {
    intent?: ReportAssistantIntent;
    promptText: string;
    templateId?: string;
    executionDate?: string;
    audience?: string;
    impactNote?: string;
    pdfBase64?: string;
    pdfTextSnippet?: string;
    referenceReportText?: string;
    manualFallback?: boolean;
    simulateError?: "429" | "503";
    idempotencyKey?: string;
    reportIdentity?: Record<string, unknown>;
    confirmedMetricIds?: string[];
    overrides?: Record<string, string>;
  },
): Promise<AssistantDraftProposal> {
  const cached = readIdempotency<AssistantDraftProposal>(userId, "prepareDraft", input.idempotencyKey);
  if (cached) return cached;

  assertNoForbiddenMinistryClaimDeep(input, "مدخلات التقرير");
  if (input.reportIdentity) {
    parseAssistantReportIdentity(input.reportIdentity);
  }

  const promptPii = stripReportAssistantPii(input.promptText);
  const executionDatePii = input.executionDate?.trim()
    ? stripReportAssistantPii(input.executionDate.trim())
    : undefined;
  const audiencePii = input.audience ? stripReportAssistantPii(input.audience) : undefined;
  const impactPii = input.impactNote ? stripReportAssistantPii(input.impactNote) : undefined;
  const referencePii = input.referenceReportText
    ? stripReportAssistantPii(input.referenceReportText)
    : undefined;

  const piiSources = [promptPii, executionDatePii, audiencePii, impactPii, referencePii].filter(
    (s): s is { sanitized: string; summary: PiiStripSummary } => Boolean(s),
  );
  const mergedCategories = Array.from(new Set(piiSources.flatMap(s => s.summary.categories)));
  const totalStripped = piiSources.reduce((acc, s) => acc + s.summary.strippedCount, 0);
  const piiSummary: PiiStripSummary = {
    strippedCount: totalStripped,
    categories: mergedCategories,
    noticeAr:
      totalStripped > 0
        ? `تم تجريد ${totalStripped} عنصرًا من البيانات الحساسة أو السابقة قبل المعالجة (${mergedCategories.join("، ")}).`
        : (referencePii ?? promptPii).summary.noticeAr,
  };

  let provenance: ExtendedPdfProvenanceResult | undefined;
  if (input.pdfBase64) {
    const buffer = Buffer.from(input.pdfBase64, "base64");
    provenance = await extractDigitalPdfProvenance({ buffer, fileSizeBytes: buffer.byteLength });
  } else if (input.pdfTextSnippet) {
    provenance = await extractDigitalPdfProvenance({ snippet: input.pdfTextSnippet });
  }
  if (provenance) {
    assertNoForbiddenMinistryClaimDeep(provenance.snippets, "محتوى المستند");
    assertNoForbiddenMinistryClaim(provenance.snippets.map(s => s.rawSnippet).join("\n"), "محتوى المستند");
    provenance = stripProvenancePii(provenance);
  }

  const sanitizedOverrides = input.overrides
    ? Object.fromEntries(
        Object.entries(input.overrides).map(([k, v]) => [k, stripReportAssistantPii(v).sanitized]),
      )
    : undefined;

  const promptClean = promptPii.sanitized;
  const selection = selectTemplateAndKind(promptClean, input.templateId);
  const { fields, impactStatus, missingQuestions } = buildDeterministicFields({
    promptText: promptClean,
    documentKind: selection.documentKind,
    templateId: selection.templateId,
    executionDate: executionDatePii?.sanitized,
    audience: audiencePii?.sanitized,
    impactNote: impactPii?.sanitized,
    provenance,
    confirmedMetricIds: input.confirmedMetricIds,
    overrides: sanitizedOverrides,
  });
  assertNoForbiddenMinistryClaimDeep(fields, "محتوى المستند");

  const aiOutcome = await maybeRefineNarrativeWithLlm({
    intent: input.intent ?? "write_from_inputs",
    promptText: promptClean,
    templateLabel: selection.templateLabel,
    documentKind: selection.documentKind,
    manualFallback: input.manualFallback || selection.needsClarification,
    simulateError: input.simulateError,
  });

  if (
    !selection.needsClarification &&
    aiOutcome.summaryEnhancement &&
    typeof fields.summary === "string" &&
    fields.summary.length > 0
  ) {
    fields.summary = aiOutcome.summaryEnhancement;
  }

  const warningParts = [aiOutcome.warningAr];
  if (provenance?.requiresOcrFallback) {
    warningParts.push("الملف المرفق مصوّر (Scanned PDF) ولا يحتوي على طبقة نصية رقمية؛ يلزم الإدخال اليدوي أو OCR ولا تُخمَّن الأرقام.");
  }
  if (provenance && provenance.conflicts.length > 0) {
    warningParts.push("تم رصد تعارض رقمي بين مواضع في المستند؛ يرجى مراجعته وتحديد القيمة المعتمدة.");
  }
  if (provenance && provenance.quarantinedItems.length > 0) {
    warningParts.push(provenance.quarantinedItems.map(item => item.reasonAr).join(" "));
  }

  const profileAttributions: AssistantDraftProposal["profileAttributions"] = [];
  if (input.reportIdentity && typeof input.reportIdentity === "object") {
    const idObj = input.reportIdentity as Record<string, unknown>;
    if (typeof idObj.schoolName === "string" && idObj.schoolName.trim()) {
      profileAttributions.push({
        field: "schoolName",
        value: idObj.schoolName.trim(),
        sourceAr: "ملف المدرسة الموثّق في حساب المستخدم",
      });
    }
    if (typeof idObj.reportPreparer === "string" && idObj.reportPreparer.trim()) {
      profileAttributions.push({
        field: "reportPreparer",
        value: idObj.reportPreparer.trim(),
        sourceAr: "الملف المهني الموثّق للمستخدم",
      });
    }
    if (typeof idObj.schoolPrincipal === "string" && idObj.schoolPrincipal.trim()) {
      profileAttributions.push({
        field: "schoolPrincipal",
        value: idObj.schoolPrincipal.trim(),
        sourceAr: "بيانات إدارة المدرسة الموثّقة",
      });
    }
  }

  const documentTypeCategory: AssistantDraftProposal["documentTypeCategory"] =
    selection.templateId === "action-plan" || selection.templateId === "workshop-plan"
      ? "plan"
      : selection.templateId === "activity-card"
        ? "activity_card"
        : selection.templateId === "impact-report"
          ? "impact_report"
          : selection.templateId === "meeting-report" || selection.templateId === "plc-minutes"
            ? "meeting_minutes"
            : selection.templateId === "custom"
              ? "custom"
              : "execution_report";
  const documentCreationDate = new Date().toISOString().slice(0, 10);

  const result: AssistantDraftProposal = {
    intent: input.intent ?? "write_from_inputs",
    documentKind: selection.documentKind,
    documentTypeCategory,
    documentCreationDate,
    templateId: selection.templateId,
    templateLabel: selection.templateLabel,
    rationaleAr: selection.rationaleAr,
    missingQuestions,
    fields,
    impactStatus,
    provenanceItems: provenance?.metrics ?? [],
    piiStripSummary: piiSummary,
    manualFallback: aiOutcome.manualFallback,
    aiMode: aiOutcome.aiMode,
    needsClarification: Boolean(selection.needsClarification),
    ...(selection.clarificationQuestionAr ? { clarificationQuestionAr: selection.clarificationQuestionAr } : {}),
    ...(selection.clarificationOptions ? { clarificationOptions: selection.clarificationOptions } : {}),
    ...(profileAttributions.length > 0 ? { profileAttributions } : {}),
    requiresConfirmation: true,
    idempotencyKey: input.idempotencyKey,
    ...(warningParts.filter(Boolean).length > 0 ? { warningAr: warningParts.filter(Boolean).join(" ") } : {}),
  };

  storeIdempotency(userId, "prepareDraft", input.idempotencyKey, result);
  return result;
}

export async function fillSchoolFormFromDocx(input: {
  docxBase64: string;
  fields: Record<string, string>;
  manualFallback?: boolean;
}): Promise<{
  filledDocxBase64: string;
  sha256: string;
  extractedFields: string[];
  mappedFields: Array<{ placeholder: string; value: string }>;
  flaggedCells: string[];
  templatePreserved: boolean;
  validation: DocxStructureValidation;
  manualFallback: boolean;
}> {
  if (!input.docxBase64 || typeof input.docxBase64 !== "string") {
    throw new ReportAssistantValidationError("أرفق نموذج المدرسة بصيغة DOCX", 400);
  }
  assertNoForbiddenMinistryClaimDeep(input.fields, "حقول النموذج");

  const rawBuffer = Buffer.from(input.docxBase64, "base64");
  if (rawBuffer.byteLength === 0 || rawBuffer.byteLength > MAX_PDF_IMPORT_BYTES) {
    throw new ReportAssistantValidationError("حجم ملف النموذج غير صالح", 400);
  }

  let initialValidation: DocxStructureValidation;
  try {
    initialValidation = await validateDocxStructure(rawBuffer);
  } catch {
    throw new ReportAssistantValidationError("ملف DOCX المرفق تالف أو غير صالح", 400);
  }
  if (!initialValidation.valid) {
    throw new ReportAssistantValidationError(`نموذج DOCX غير سليم هيكليًا: ${initialValidation.errors.join("; ")}`, 422);
  }

  const zip = await JSZip.loadAsync(rawBuffer, { checkCRC32: true });
  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new ReportAssistantValidationError("ملف DOCX لا يحتوي على word/document.xml", 422);
  }
  let docXml = await docFile.async("string");
  const plain = stripXmlTags(docXml);
  const extractedFields = Array.from(
    new Set(
      [
        ...(plain.match(/\{\{[^}]+\}\}/g) ?? []),
        ...(plain.match(/\[[^\]]{2,40}\]/g) ?? []),
      ],
    ),
  );

  // Flag ambiguous/merged cells or formula hints for explicit user review
  const flaggedCells: string[] = [];
  if (/<w:gridSpan\b|<w:vMerge\b/.test(docXml)) {
    flaggedCells.push("يحتوي النموذج على خلايا مدمجة؛ يُرجى مراجعة محاذاة الجدول بعد التعبئة.");
  }
  if (/(?:SUM|AVERAGE|=|\{\{.*?\}\})/i.test(plain) && extractedFields.length === 0) {
    flaggedCells.push("رُصدت صيغ أو علامات خاصة داخل خلايا الجدول وتوقفت التعبئة الآلية عندها.");
  }

  const mappedFields: Array<{ placeholder: string; value: string }> = [];
  const schoolNameFieldKeys = new Set(["schoolName", "school", "اسم المدرسة", "اسم_المدرسة"]);
  for (const [key, rawValue] of Object.entries(input.fields)) {
    const cleanVal = schoolNameFieldKeys.has(key.trim())
      ? sanitizeStudentPiiText(
          String(rawValue ?? "")
            .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
            .replace(/[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "")
            .trim(),
        ).sanitized
      : stripReportAssistantPii(rawValue).sanitized;
    const escaped = xmlEscape(cleanVal);
    const tokenCandidates = [`{{${key}}}`, `[${key}]`];
    let replaced = false;
    for (const token of tokenCandidates) {
      if (docXml.includes(token)) {
        docXml = docXml.split(token).join(escaped);
        mappedFields.push({ placeholder: token, value: cleanVal });
        replaced = true;
      }
    }
    if (!replaced && cleanVal) {
      // Append safe RTL paragraph cleanly inside <w:body> before final body-level <w:sectPr or </w:body>
      const cleanKey = stripReportAssistantPii(key).sanitized || key;
      const paragraphXml = `<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t xml:space="preserve">${xmlEscape(cleanKey)}: ${escaped}</w:t></w:r></w:p>`;
      const bodyCloseIdx = docXml.lastIndexOf("</w:body>");
      if (bodyCloseIdx !== -1) {
        const beforeBodyClose = docXml.slice(0, bodyCloseIdx);
        const lastSectIdx = beforeBodyClose.lastIndexOf("<w:sectPr");
        let insertIdx = bodyCloseIdx;
        if (lastSectIdx !== -1) {
          const nextChar = beforeBodyClose[lastSectIdx + "<w:sectPr".length];
          const isValidSectTag = nextChar === ">" || nextChar === "/" || nextChar === " " || nextChar === "\t" || nextChar === "\n" || nextChar === "\r";
          const trailingAfterSect = beforeBodyClose.slice(lastSectIdx);
          if (
            isValidSectTag &&
            !trailingAfterSect.includes("</w:pPr>") &&
            !trailingAfterSect.includes("</w:p>") &&
            !trailingAfterSect.includes("</w:tbl>")
          ) {
            insertIdx = lastSectIdx;
          }
        }
        docXml = `${docXml.slice(0, insertIdx)}${paragraphXml}${docXml.slice(insertIdx)}`;
      }
      mappedFields.push({ placeholder: cleanKey, value: cleanVal });
    }
  }

  zip.file("word/document.xml", docXml);
  const outBuffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  const finalValidation = await validateDocxStructure(outBuffer);
  if (!finalValidation.valid) {
    throw new ReportAssistantValidationError(`فشل التحقق البنيوي بعد التعبئة: ${finalValidation.errors.join("; ")}`, 422);
  }

  return {
    filledDocxBase64: outBuffer.toString("base64"),
    sha256: createHash("sha256").update(outBuffer).digest("hex"),
    extractedFields,
    mappedFields,
    flaggedCells,
    templatePreserved: true,
    validation: finalValidation,
    manualFallback: Boolean(input.manualFallback || !aiAvailability(true).available),
  };
}

export async function transferDataWithConfirmation(
  userId: number,
  input: {
    pdfBase64?: string;
    snippet?: string;
    workItemId?: number;
    confirmedItemIds?: string[];
    overrides?: Record<string, string>;
    confirmApply?: boolean;
    expectedRevision?: number;
    idempotencyKey?: string;
  },
): Promise<{
  requiresConfirmation: boolean;
  applied: boolean;
  provenance: PdfProvenanceResult;
  proposedFields: Record<string, ReportFieldValue>;
  savedRevision?: number;
  warningAr?: string;
}> {
  const cached = readIdempotency<Awaited<ReturnType<typeof transferDataWithConfirmation>>>(
    userId,
    "transferData",
    input.idempotencyKey,
  );
  if (cached) return cached;

  assertNoForbiddenMinistryClaimDeep(input, "بيانات النقل");

  let provenance = input.pdfBase64
    ? await extractDigitalPdfProvenance({
        buffer: Buffer.from(input.pdfBase64, "base64"),
        fileSizeBytes: Buffer.from(input.pdfBase64, "base64").byteLength,
      })
    : await extractDigitalPdfProvenance({ snippet: input.snippet });

  assertNoForbiddenMinistryClaimDeep(provenance.snippets, "محتوى المستند");
  assertNoForbiddenMinistryClaim(provenance.snippets.map(s => s.rawSnippet).join("\n"), "محتوى المستند");
  provenance = stripProvenancePii(provenance);

  // Phase 1: Require explicit item confirmation before any DB mutation
  if (!input.confirmedItemIds || input.confirmedItemIds.length === 0 || !input.confirmApply) {
    const quarantinedWarning =
      provenance.quarantinedItems.length > 0
        ? ` ${provenance.quarantinedItems.map(item => item.reasonAr).join(" ")}`
        : "";
    const result = {
      requiresConfirmation: true,
      applied: false,
      provenance,
      proposedFields: {},
      warningAr:
        (provenance.requiresOcrFallback
          ? "المستند المرفق مصوّر بدون طبقة نصية؛ أدخل القيم يدويًا للتأكيد."
          : provenance.conflicts.length > 0
            ? "تم رصد قيم متعارضة بين الصفحات؛ اختر القيمة المعتمدة وأكّد النقل قبل الحفظ."
            : "راجع القيم المستخرجة ومصادرها ثم أكّد النقل قبل التعديل على مسودة العمل.") + quarantinedWarning,
    };
    return result;
  }

  const sanitizedOverrides = input.overrides
    ? Object.fromEntries(
        Object.entries(input.overrides).map(([k, v]) => [k, stripReportAssistantPii(v).sanitized]),
      )
    : undefined;

  const joinedPromptText = provenance.snippets.map(s => s.rawSnippet).join("\n").slice(0, 1200) || "بيانات منقولة من مستند موثق";
  assertNoForbiddenMinistryClaim(joinedPromptText, "محتوى المستند");

  const { fields } = buildDeterministicFields({
    promptText: joinedPromptText,
    documentKind: "execution_report",
    templateId: "workshop-report",
    provenance,
    confirmedMetricIds: input.confirmedItemIds,
    overrides: sanitizedOverrides,
  });
  assertNoForbiddenMinistryClaimDeep(fields, "محتوى المستند");

  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "string") {
      fields[k] = stripReportAssistantPii(v).sanitized;
    } else if (Array.isArray(v)) {
      fields[k] = v.map(item => stripReportAssistantPii(item).sanitized);
    }
  }

  let savedRevision: number | undefined;
  if (input.workItemId) {
    const currentRecord = await getReportDraftForUser(userId, input.workItemId);
    if (!currentRecord) {
      throw new ReportDraftAccessError();
    }
    const existing = currentRecord.draft;
    const expectedRevision = input.expectedRevision ?? existing.revision;
    const mergedFields: Record<string, ReportFieldValue> = { ...existing.fields };
    const allowedKeys = new Set(existing.fieldDefinitions.map(f => f.key));
    for (const [k, v] of Object.entries(fields)) {
      if (allowedKeys.has(k)) {
        mergedFields[k] = v;
      }
    }
    const saved = await saveReportDraftForUser(userId, {
      workItemId: input.workItemId,
      expectedRevision,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: existing.templateId,
      templateVersionId: existing.templateVersionId,
      themeId: existing.themeId,
      fontFamily: existing.fontFamily,
      fieldDefinitions: existing.fieldDefinitions,
      fields: mergedFields,
      evidenceAssetIds: existing.evidenceAssetIds,
      reportIdentity: existing.reportIdentity,
    });
    savedRevision = saved.revision;
  }

  const result = {
    requiresConfirmation: false,
    applied: true,
    provenance,
    proposedFields: fields,
    ...(savedRevision !== undefined ? { savedRevision } : {}),
  };
  storeIdempotency(userId, "transferData", input.idempotencyKey, result);
  return result;
}

export async function inspireTemplateFromReference(
  userId: number,
  input: {
    referenceText: string;
    targetTopic?: string;
    manualFallback?: boolean;
    simulateError?: "429" | "503";
  },
): Promise<{
  proposal: AssistantDraftProposal;
  structuralOutline: {
    sectionCount: number;
    hasMetricsTable: boolean;
    recommendedTemplates: Array<{ templateId: string; label: string; differenceAr: string }>;
  };
}> {
  assertNoForbiddenMinistryClaimDeep(input, "بيانات الاستلهام");
  const { sanitized, summary } = stripReportAssistantPii(input.referenceText);
  const topic = (input.targetTopic ?? "").trim();

  const selection = selectTemplateAndKind(topic || sanitized);
  const lines = sanitized.split(/\r?\n+/).map(l => l.trim()).filter(Boolean);
  const hasMetricsTable = /\|/.test(sanitized) || /\d+\s*\/\s*\d+/.test(sanitized);

  const recommendedTemplates = [
    {
      templateId: "workshop-report",
      label: REPORT_TEMPLATE_DEFINITIONS["workshop-report"]!.label,
      differenceAr: "يركز على عنوان الورشة وتاريخها وعدد المشاركين والأدوات.",
    },
    {
      templateId: "program-report",
      label: REPORT_TEMPLATE_DEFINITIONS["program-report"]!.label,
      differenceAr: "يفصّل المجال والمنفذين والخطوات التفصيلية للبرنامج.",
    },
  ];

  const proposal = await prepareAssistantDraft(userId, {
    intent: "inspire_template",
    promptText: topic || "مسودة منظمة مستلهمة بنيويًا دون بيانات المدرسة أو الطلاب السابقين",
    templateId: selection.templateId,
    referenceReportText: input.referenceText,
    manualFallback: input.manualFallback,
    simulateError: input.simulateError,
  });

  // Guarantee zero raw reference PII leaks into any proposal field
  proposal.piiStripSummary = summary;
  proposal.fields = Object.fromEntries(
    Object.entries(proposal.fields).map(([k, v]) => [
      k,
      typeof v === "string"
        ? stripReportAssistantPii(v).sanitized
        : Array.isArray(v)
          ? v.map(item => stripReportAssistantPii(item).sanitized)
          : v,
    ]),
  );

  return {
    proposal,
    structuralOutline: {
      sectionCount: Math.max(1, Math.min(8, lines.length)),
      hasMetricsTable,
      recommendedTemplates,
    },
  };
}

export async function applyManualOrConfirmedDraft(
  userId: number,
  input: {
    promptText: string;
    templateId?: string;
    executionDate?: string;
    audience?: string;
    impactNote?: string;
    fieldsOverride?: Record<string, ReportFieldValue>;
    evidenceAssetIds?: number[];
    reportIdentity?: Record<string, unknown>;
    workItemId?: number;
    expectedRevision?: number;
    createWork?: {
      title: string;
      ownerType?: "personal" | "organization";
      organizationId?: number;
      assignmentId?: number;
    };
    confirmApply?: boolean;
    idempotencyKey?: string;
  },
): Promise<{
  proposal: AssistantDraftProposal;
  applied: boolean;
  workItemId?: number;
  savedRevision?: number;
}> {
  const cached = readIdempotency<{
    proposal: AssistantDraftProposal;
    applied: boolean;
    workItemId?: number;
    savedRevision?: number;
  }>(userId, "manualDraft", input.idempotencyKey);
  if (cached) return cached;

  if (input.fieldsOverride) {
    assertNoForbiddenMinistryClaimDeep(input.fieldsOverride, "تعديلات الحقول");
  }
  if (input.createWork?.title) {
    assertNoForbiddenMinistryClaim(input.createWork.title, "عنوان التقرير");
  }

  const proposal = await prepareAssistantDraft(userId, {
    intent: "write_from_inputs",
    promptText: input.promptText,
    templateId: input.templateId,
    executionDate: input.executionDate,
    audience: input.audience,
    impactNote: input.impactNote,
    manualFallback: true,
    reportIdentity: input.reportIdentity,
  });

  if (input.fieldsOverride) {
    const sanitizedOverrides: Record<string, ReportFieldValue> = {};
    for (const [k, v] of Object.entries(input.fieldsOverride)) {
      if (typeof v === "string") {
        sanitizedOverrides[k] = stripReportAssistantPii(v).sanitized;
      } else if (Array.isArray(v)) {
        sanitizedOverrides[k] = v.map(item => stripReportAssistantPii(item).sanitized);
      } else {
        sanitizedOverrides[k] = v;
      }
    }
    proposal.fields = { ...proposal.fields, ...sanitizedOverrides };
  }

  if (!input.confirmApply) {
    const previewRes = { proposal, applied: false };
    return previewRes;
  }

  let targetWorkId = input.workItemId;
  if (!targetWorkId && input.createWork) {
    assertNoForbiddenMinistryClaim(input.createWork.title, "عنوان التقرير");
    const cleanWorkTitle = sanitizeStudentPiiText(input.createWork.title).sanitized || "تقرير عمل";
    const created = await createWorkItemForUser(userId, {
      title: cleanWorkTitle,
      type: "report",
      ownerType: input.createWork.ownerType ?? "personal",
      organizationId: input.createWork.organizationId,
      assignmentId: input.createWork.assignmentId,
    });
    if (!created) {
      throw new ReportDraftAccessError("تعذر إنشاء التقرير الجديد في هذه المساحة");
    }
    targetWorkId = created.id;
  }

  if (!targetWorkId) {
    throw new ReportAssistantValidationError("حدّد عملًا قائمًا أو بيانات إنشاء عمل جديد لتطبيق المسودة", 400);
  }

  // Link any provided evidence assets first (respecting ShareGrant & active assignment)
  const assetIds = Array.from(new Set(input.evidenceAssetIds ?? [])).filter(id => Number.isInteger(id) && id > 0);
  for (const assetId of assetIds) {
    const linked = await linkAssetToWorkForUser(userId, {
      workItemId: targetWorkId,
      assetId,
      role: "execution_proof",
    });
    if (!linked) {
      throw new ReportDraftAccessError("تعذر ربط أحد الشواهد بالعمل؛ تحقق من الصلاحية أو إذن المشاركة");
    }
  }

  let currentRecord = await getReportDraftForUser(userId, targetWorkId);
  if (!currentRecord) {
    throw new ReportDraftAccessError();
  }
  let workingDraft = currentRecord.draft;
  let expectedRev = input.expectedRevision ?? workingDraft.revision;

  const targetTemplateId = ALL_REPORT_TEMPLATE_DEFINITIONS[proposal.templateId] ? proposal.templateId : workingDraft.templateId;
  if (workingDraft.schemaVersion === 2 && targetTemplateId !== workingDraft.templateId) {
    if (workingDraft.revision === 0) {
      const baseDef = ALL_REPORT_TEMPLATE_DEFINITIONS[workingDraft.templateId] ?? REPORT_TEMPLATE_DEFINITIONS.custom;
      const initialized = await saveReportDraftForUser(userId, {
        workItemId: targetWorkId,
        expectedRevision: expectedRev,
        schemaVersion: REPORT_SCHEMA_VERSION,
        templateId: workingDraft.templateId,
        templateVersionId: `${baseDef.id}@${baseDef.version}`,
        themeId: workingDraft.themeId,
        fontFamily: workingDraft.fontFamily,
        fieldDefinitions: [...baseDef.fields],
        fields: workingDraft.fields,
        evidenceAssetIds: workingDraft.evidenceAssetIds,
      });
      expectedRev = initialized.revision;
    }
    const switched = await switchReportTemplateForUser(userId, {
      workItemId: targetWorkId,
      expectedRevision: expectedRev,
      targetTemplateId,
      unmappedStrategy: "append_to_summary",
    });
    expectedRev = switched.revision;
    currentRecord = await getReportDraftForUser(userId, targetWorkId);
    if (!currentRecord) throw new ReportDraftAccessError();
    workingDraft = currentRecord.draft;
  }

  const templateDef = ALL_REPORT_TEMPLATE_DEFINITIONS[targetTemplateId] ?? REPORT_TEMPLATE_DEFINITIONS.custom;
  const allowedKeys = new Set(templateDef.fields.map(f => f.key));
  const mergedFields: Record<string, ReportFieldValue> = { ...workingDraft.fields };
  for (const [k, v] of Object.entries(proposal.fields)) {
    if (allowedKeys.has(k)) mergedFields[k] = v;
  }

  const normalizedIdentity = input.reportIdentity
    ? parseAssistantReportIdentity(input.reportIdentity)
    : workingDraft.reportIdentity;

  const saved = await saveReportDraftForUser(userId, {
    workItemId: targetWorkId,
    expectedRevision: expectedRev,
    schemaVersion: REPORT_SCHEMA_VERSION,
    templateId: targetTemplateId,
    templateVersionId: `${templateDef.id}@${templateDef.version}`,
    themeId: workingDraft.themeId,
    fontFamily: workingDraft.fontFamily,
    fieldDefinitions: [...templateDef.fields],
    fields: mergedFields,
    evidenceAssetIds: assetIds.length > 0 ? assetIds : workingDraft.evidenceAssetIds,
    reportIdentity: normalizedIdentity,
  });

  const finalRes = {
    proposal,
    applied: true,
    workItemId: targetWorkId,
    savedRevision: saved.revision,
  };
  storeIdempotency(userId, "manualDraft", input.idempotencyKey, finalRes);
  return finalRes;
}

export function mapReportAssistantError(error: unknown): { code: "BAD_REQUEST" | "FORBIDDEN" | "CONFLICT" | "PAYLOAD_TOO_LARGE" | "TIMEOUT" | "SERVICE_UNAVAILABLE" | "UNPROCESSABLE_CONTENT"; message: string } | null {
  if (error instanceof PdfImportValidationError || error instanceof ReportAssistantValidationError) {
    return {
      code: error.statusCode === 422 ? "UNPROCESSABLE_CONTENT" : "BAD_REQUEST",
      message: error.message,
    };
  }
  if (error instanceof ReportDraftAccessError) {
    return { code: "FORBIDDEN", message: error.message };
  }
  if (error instanceof ReportDraftConflictError) {
    return { code: "CONFLICT", message: error.message };
  }
  if (error instanceof ReportDraftValidationError) {
    return { code: "BAD_REQUEST", message: error.message };
  }
  return null;
}

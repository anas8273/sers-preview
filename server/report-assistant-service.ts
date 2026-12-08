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
  MAX_PDF_IMPORT_BYTES,
  PdfImportValidationError,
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

export function stripProvenancePii(provenance: PdfProvenanceResult): PdfProvenanceResult {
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

function selectTemplateAndKind(promptText: string, explicitTemplateId?: string): {
  documentKind: "execution_report" | "workshop_plan";
  templateId: string;
  templateLabel: string;
  rationaleAr: string;
} {
  const normalized = normalizeArabicNumerals(promptText).trim();
  const isPlanIntent =
    /(?:نخطط|نعتزم|خطة\s+(?:لـ|ل)?ورشة|خطة\s+مقترحة|الأسبوع\s+القادم|الشهر\s+القادم|سيتم\s+تنفيذ|قبل\s+التنفيذ)/.test(
      normalized,
    ) && !/(?:نفّذنا|نفذنا|أقيمت|تم\s+تنفيذ|حضر\s+\d+)/.test(normalized);

  if (isPlanIntent || explicitTemplateId === "workshop-plan") {
    const def = REPORT_TEMPLATE_DEFINITIONS["workshop-plan"]!;
    return {
      documentKind: "workshop_plan",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «خطة ورشة» لأن المدخل يصف تخطيطًا مستقبليًا ولم يُسجّل تنفيذ فعلي بعد.",
    };
  }

  if (explicitTemplateId && REPORT_TEMPLATE_DEFINITIONS[explicitTemplateId]) {
    const def = REPORT_TEMPLATE_DEFINITIONS[explicitTemplateId]!;
    return {
      documentKind: "execution_report",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: `تم اعتماد قالب «${def.label}» بناءً على اختيارك المباشر.`,
    };
  }

  if (/ورشة|تدريب|تطبيقية|قراءة/.test(normalized)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["workshop-report"]!;
    return {
      documentKind: "execution_report",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير تنفيذ ورشة» لأن الوصف يشير إلى تنفيذ ورشة تدريبية أو تعليمية.",
    };
  }
  if (/اجتماع|محضر|لجنة/.test(normalized)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["meeting-report"]!;
    return {
      documentKind: "execution_report",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «محضر/تقرير اجتماع» لملاءمته لبنود الحضور والقرارات.",
    };
  }
  if (/زيارة|صفية|ميدانية|إشرافية/.test(normalized)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["visit-report"]!;
    return {
      documentKind: "execution_report",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير زيارة» لاحتوائه على حقول الصف والملاحظات والإيجابيات.",
    };
  }
  if (/مبادرة/.test(normalized)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["initiative-report"]!;
    return {
      documentKind: "execution_report",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير مبادرة» لتمثيل الأنشطة والمخرجات.",
    };
  }
  if (/برنامج/.test(normalized)) {
    const def = REPORT_TEMPLATE_DEFINITIONS["program-report"]!;
    return {
      documentKind: "execution_report",
      templateId: def.id,
      templateLabel: def.label,
      rationaleAr: "تم اختيار «تقرير برنامج» لملاءمته لتفصيل الأهداف وخطوات التنفيذ.",
    };
  }

  const def = REPORT_TEMPLATE_DEFINITIONS["custom"]!;
  return {
    documentKind: "execution_report",
    templateId: def.id,
    templateLabel: def.label,
    rationaleAr: "تم اختيار «تقرير عام» لمرونته عندما تكون المدخلات عامة أو مختصرة.",
  };
}

function buildDeterministicFields(input: {
  promptText: string;
  documentKind: "execution_report" | "workshop_plan";
  templateId: string;
  executionDate?: string;
  audience?: string;
  impactNote?: string;
  provenance?: PdfProvenanceResult;
  confirmedMetricIds?: string[];
  overrides?: Record<string, string>;
}): {
  fields: Record<string, ReportFieldValue>;
  impactStatus: "unmeasured" | "measured";
  missingQuestions: AssistantDraftProposal["missingQuestions"];
} {
  const cleanPrompt = input.promptText.trim();
  const isAmbiguousOrEmpty = cleanPrompt.length < 4;
  const resolvedDate =
    input.executionDate?.trim() ||
    input.provenance?.detectedDates[0]?.isoDate ||
    "";

  const metricsToUse: ExtractedMetricProposal[] = (input.provenance?.metrics ?? []).filter(m =>
    !input.confirmedMetricIds || input.confirmedMetricIds.length === 0 || input.confirmedMetricIds.includes(m.key),
  );

  const attendanceMetric = metricsToUse.find(m => m.key === "attendance_ratio") ?? metricsToUse[0];
  const metricSummaryParts = metricsToUse.map(m => {
    const overrideVal = input.overrides?.[m.key];
    return overrideVal ? `${m.label}: ${overrideVal}` : `${m.label}: ${m.formattedValue} (مرجع: صفحة ${m.provenance.page})`;
  });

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
  if (isAmbiguousOrEmpty) {
    missingQuestions.push({
      key: "summary",
      labelAr: "أدخل وصفًا موجزًا للنشاط أو الهدف لتعبئة المسودة دون افتراضات",
      required: true,
    });
  }
  if (!resolvedDate && input.documentKind === "execution_report") {
    missingQuestions.push({
      key: "executionDate",
      labelAr: "تاريخ التنفيذ الفعلي غير مذكور في المدخلات؛ يرجى تحديده",
      required: true,
    });
  }
  if (!hasMeasuredImpact) {
    missingQuestions.push({
      key: "impact",
      labelAr: "هل أُجري قياس أثر بعدي؟ يبقى الحقل «لم يُقَس» حتى يُسجَّل قياس فعلي",
      required: false,
    });
  }

  const fields: Record<string, ReportFieldValue> = {};
  if (!isAmbiguousOrEmpty) {
    fields.summary =
      input.documentKind === "workshop_plan"
        ? `خطة مقترحة (قبل التنفيذ): ${cleanPrompt}`
        : cleanPrompt;
    if (cleanAudience) {
      fields.audience = cleanAudience;
    }
    if (input.documentKind === "workshop_plan") {
      fields.implementation = "خطة عمل مقترحة قيد الإعداد ولم يُثبت تنفيذها بعد.";
      fields.results = "لم تُسجّل نتائج تنفيذ بعد (مرحلة التخطيط).";
    } else if (metricSummaryParts.length > 0) {
      fields.results = metricSummaryParts.join("\n");
    }
  }
  fields.impact = impactValue;

  if (input.templateId === "workshop-report" || input.templateId === "workshop-plan") {
    if (!isAmbiguousOrEmpty) {
      fields.workshopTitle = cleanPrompt.slice(0, 120);
    }
    if (resolvedDate) {
      fields.workshopDate = resolvedDate;
    }
    if (attendanceMetric?.numerator !== undefined && Number.isSafeInteger(attendanceMetric.numerator)) {
      fields.participantsCount = attendanceMetric.numerator;
    }
  } else if (input.templateId === "program-report" && resolvedDate) {
    fields.executionDate = resolvedDate;
  } else if (input.templateId === "initiative-report" && resolvedDate) {
    fields.initiativeDate = resolvedDate;
  } else if (input.templateId === "meeting-report" && resolvedDate) {
    fields.meetingDate = resolvedDate;
  } else if (input.templateId === "visit-report" && resolvedDate) {
    fields.visitDate = resolvedDate;
  }

  // Filter strictly to defined fields in template
  const templateDef = REPORT_TEMPLATE_DEFINITIONS[input.templateId] ?? REPORT_TEMPLATE_DEFINITIONS.custom;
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
      if (stripped && !hasForbiddenMinistryClaim(stripped)) {
        return { aiMode: "live", manualFallback: false, summaryEnhancement: stripped };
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

  let provenance: PdfProvenanceResult | undefined;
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
  });
  assertNoForbiddenMinistryClaimDeep(fields, "محتوى المستند");

  const aiOutcome = await maybeRefineNarrativeWithLlm({
    intent: input.intent ?? "write_from_inputs",
    promptText: promptClean,
    templateLabel: selection.templateLabel,
    documentKind: selection.documentKind,
    manualFallback: input.manualFallback,
    simulateError: input.simulateError,
  });

  if (aiOutcome.summaryEnhancement && typeof fields.summary === "string" && fields.summary.length > 0) {
    fields.summary = aiOutcome.summaryEnhancement;
  }

  const warningParts = [aiOutcome.warningAr];
  if (provenance?.requiresOcrFallback) {
    warningParts.push("الملف المرفق مصوّر (Scanned PDF) ولا يحتوي على طبقة نصية رقمية؛ يلزم الإدخال اليدوي أو OCR ولا تُخمَّن الأرقام.");
  }
  if (provenance && provenance.conflicts.length > 0) {
    warningParts.push("تم رصد تعارض رقمي بين مواضع في المستند؛ يرجى مراجعته وتحديد القيمة المعتمدة.");
  }

  const result: AssistantDraftProposal = {
    intent: input.intent ?? "write_from_inputs",
    documentKind: selection.documentKind,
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
    const result = {
      requiresConfirmation: true,
      applied: false,
      provenance,
      proposedFields: {},
      warningAr: provenance.requiresOcrFallback
        ? "المستند المرفق مصوّر بدون طبقة نصية؛ أدخل القيم يدويًا للتأكيد."
        : provenance.conflicts.length > 0
          ? "تم رصد قيم متعارضة بين الصفحات؛ اختر القيمة المعتمدة وأكّد النقل قبل الحفظ."
          : "راجع القيم المستخرجة ومصادرها ثم أكّد النقل قبل التعديل على مسودة العمل.",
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

  const targetTemplateId = REPORT_TEMPLATE_DEFINITIONS[proposal.templateId] ? proposal.templateId : workingDraft.templateId;
  if (workingDraft.schemaVersion === 2 && targetTemplateId !== workingDraft.templateId) {
    if (workingDraft.revision === 0) {
      const baseDef = REPORT_TEMPLATE_DEFINITIONS[workingDraft.templateId] ?? REPORT_TEMPLATE_DEFINITIONS.custom;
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

  const templateDef = REPORT_TEMPLATE_DEFINITIONS[targetTemplateId] ?? REPORT_TEMPLATE_DEFINITIONS.custom;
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

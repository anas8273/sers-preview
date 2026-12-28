import type { AssetScanStatus, AssetVerificationStatus } from "./evidence-readiness";
import {
  assertNoObsoleteMinistryName,
  evaluateFormThemeCompatibility,
  evaluateFormPhotoSlots,
  getCanonicalOfficialFormTemplateId,
  getOfficialA4Theme,
  getOfficialFormByCode,
  getOfficialFormProfile,
  getOfficialFormTemplateVersionId,
  isOfficialA4ThemeId,
  type OfficialA4ThemeId,
  type OfficialDocumentIntent,
  type OfficialFormDefinition,
  type OfficialFormLayout,
  type OfficialFormRole,
  type OfficialFormSigner,
  type OfficialFormSourceCategory,
} from "./official-forms-catalog";
import {
  isReportIdentityFieldKey,
  normalizeReportIdentity,
  REPORT_IDENTITY_KEYS,
  REPORT_IDENTITY_VERSION,
  reportInstitution,
  type ReportIdentity,
  type ReportInstitutionIdentity,
} from "./report-appearance";

export const REPORT_SCHEMA_VERSION = 2 as const;
export const REPORT_SCHEMA_COMPATIBILITY_KEY = "work-report-v2" as const;

export type ReportFieldType = "text" | "textarea" | "number" | "date" | "select" | "list";
export type ReportFieldValue = string | number | string[];

export type ReportFieldDefinition = {
  key: string;
  label: string;
  type: ReportFieldType;
  placeholder?: string;
  options?: readonly string[];
  maxLength?: number;
  rows?: number;
};

export type ReportTemplateDefinition = {
  id: string;
  label: string;
  version: number;
  fields: readonly ReportFieldDefinition[];
};

const baseFields: readonly ReportFieldDefinition[] = [
  { key: "summary", label: "ملخص التقرير", type: "textarea", placeholder: "اكتب ملخصًا موجزًا للعمل أو البرنامج المنفذ...", maxLength: 20_000, rows: 4 },
  { key: "objectives", label: "الأهداف", type: "textarea", placeholder: "ما الأهداف التي سعى العمل إلى تحقيقها؟", maxLength: 20_000, rows: 4 },
  { key: "audience", label: "الفئة المستهدفة", type: "textarea", placeholder: "مثال: منسوبات المدرسة، طالبات الصف الثالث...", maxLength: 20_000, rows: 2 },
  { key: "implementation", label: "آلية التنفيذ", type: "textarea", placeholder: "صف خطوات التنفيذ الفعلية بترتيب واضح...", maxLength: 20_000, rows: 6 },
  { key: "results", label: "النتائج والمخرجات", type: "textarea", placeholder: "ما النتائج الفعلية التي تحققت؟", maxLength: 20_000, rows: 4 },
  { key: "impact", label: "قياس الأثر", type: "textarea", placeholder: "أدخل أداة القياس والنتيجة، أو وضّح أن القياس لم يُجمع بعد...", maxLength: 20_000, rows: 4 },
  { key: "recommendations", label: "التوصيات والخطوات التالية", type: "textarea", placeholder: "أضف توصيات قابلة للتنفيذ...", maxLength: 20_000, rows: 4 },
];

const programFields: readonly ReportFieldDefinition[] = [
  { key: "subject", label: "الموضوع", type: "text", maxLength: 500 },
  { key: "executionDate", label: "تاريخ التنفيذ", type: "date", maxLength: 32 },
  { key: "field", label: "المجال", type: "text", maxLength: 500 },
  { key: "executor", label: "المنفذ/ون", type: "text", maxLength: 1000 },
  { key: "participants", label: "المشارك/ون", type: "text", maxLength: 1000 },
  { key: "beneficiaries", label: "المستفيدون", type: "text", maxLength: 1000 },
  { key: "location", label: "مكان التنفيذ", type: "text", maxLength: 500 },
  { key: "duration", label: "مدة التنفيذ", type: "text", maxLength: 255 },
  { key: "goals", label: "الأهداف التفصيلية", type: "list", maxLength: 2000 },
  { key: "steps", label: "خطوات التنفيذ", type: "list", maxLength: 2000 },
];

const initiativeFields: readonly ReportFieldDefinition[] = [
  { key: "initiativeName", label: "اسم المبادرة", type: "text", maxLength: 500 },
  { key: "initiativeDate", label: "تاريخ المبادرة", type: "date", maxLength: 32 },
  { key: "sponsor", label: "الجهة الراعية", type: "text", maxLength: 500 },
  { key: "activities", label: "الأنشطة", type: "list", maxLength: 2000 },
  { key: "outcomes", label: "المخرجات", type: "textarea", maxLength: 20_000, rows: 5 },
];

const workshopFields: readonly ReportFieldDefinition[] = [
  { key: "workshopTitle", label: "عنوان الورشة", type: "text", maxLength: 500 },
  { key: "workshopDate", label: "تاريخ الورشة", type: "date", maxLength: 32 },
  { key: "trainer", label: "المدرب/ة", type: "text", maxLength: 500 },
  { key: "participantsCount", label: "عدد المشاركين", type: "number", maxLength: 20 },
  { key: "materials", label: "المواد والأدوات", type: "list", maxLength: 2000 },
];

const planFields: readonly ReportFieldDefinition[] = [
  { key: "need", label: "الاحتياج والمبرر", type: "textarea", maxLength: 20_000, rows: 3 },
  { key: "actionPlan", label: "الإجراء التنفيذي المقترح", type: "textarea", maxLength: 20_000, rows: 4 },
  { key: "responsible", label: "المسؤول عن التنفيذ", type: "text", maxLength: 500 },
  { key: "scheduledDate", label: "الموعد المستهدف", type: "date", maxLength: 32 },
  { key: "followUpIndicator", label: "مؤشر المتابعة والتحقق", type: "text", maxLength: 1000 },
];

const activityCardFields: readonly ReportFieldDefinition[] = [
  { key: "activityName", label: "اسم النشاط", type: "text", maxLength: 500 },
  { key: "executionDate", label: "تاريخ تنفيذ النشاط", type: "date", maxLength: 32 },
  { key: "targetGroup", label: "الفئة المستهدفة", type: "text", maxLength: 500 },
  { key: "location", label: "مكان التنفيذ", type: "text", maxLength: 500 },
  { key: "duration", label: "المدة الزمنية", type: "text", maxLength: 255 },
  { key: "executor", label: "المنفذ", type: "text", maxLength: 500 },
  { key: "briefSummary", label: "وصف موجز للتنفيذ", type: "textarea", maxLength: 10_000, rows: 3 },
];

const impactReportFields: readonly ReportFieldDefinition[] = [
  { key: "programTitle", label: "البرنامج / التدخل المُقاس أثره", type: "text", maxLength: 500 },
  { key: "executionDate", label: "تاريخ التنفيذ / القياس البعدي", type: "date", maxLength: 32 },
  { key: "comparisonBaseline", label: "أساس المقارنة (القياس القبلي والبعدي)", type: "textarea", maxLength: 20_000, rows: 4 },
  { key: "comparisonLimits", label: "حدود المقارنة وحجم العينة والاستبعادات", type: "textarea", maxLength: 20_000, rows: 3 },
  { key: "measurementTool", label: "أداة القياس المعتمدة", type: "text", maxLength: 1000 },
  { key: "measuredOutcome", label: "النتيجة المقاسة فعليًا", type: "textarea", maxLength: 20_000, rows: 4 },
];

const meetingFields: readonly ReportFieldDefinition[] = [
  { key: "meetingDate", label: "تاريخ الاجتماع", type: "date", maxLength: 32 },
  { key: "attendees", label: "الحاضرون", type: "text", maxLength: 2000 },
  { key: "agenda", label: "جدول الأعمال", type: "list", maxLength: 2000 },
  { key: "decisions", label: "القرارات", type: "textarea", maxLength: 20_000, rows: 5 },
  { key: "decisionOwners", label: "المسؤول عن كل قرار وموعد المتابعة", type: "list", maxLength: 2000 },
  { key: "actionItems", label: "بنود المتابعة", type: "list", maxLength: 2000 },
];

const visitFields: readonly ReportFieldDefinition[] = [
  { key: "visitType", label: "نوع الزيارة", type: "select", options: ["صفية", "ميدانية", "إشرافية", "تبادلية", "أخرى"], maxLength: 255 },
  { key: "visitDate", label: "تاريخ الزيارة", type: "date", maxLength: 32 },
  { key: "visitedEntity", label: "الجهة المُزارة", type: "text", maxLength: 500 },
  { key: "visitor", label: "الزائر", type: "text", maxLength: 500 },
  { key: "subject", label: "المادة / الدرس", type: "text", maxLength: 500 },
  { key: "grade", label: "الصف", type: "text", maxLength: 255 },
  { key: "positives", label: "الإيجابيات", type: "textarea", maxLength: 20_000, rows: 4 },
  { key: "improvements", label: "نقاط التحسين", type: "textarea", maxLength: 20_000, rows: 4 },
  { key: "generalNotes", label: "ملاحظات عامة", type: "textarea", maxLength: 20_000, rows: 4 },
];

const plcMinutesFields: readonly ReportFieldDefinition[] = [
  { key: "plcTitle", label: "اسم مجتمع التعلم المهني (PLC)", type: "text", maxLength: 500 },
  { key: "sessionDate", label: "تاريخ الجلسة", type: "date", maxLength: 32 },
  { key: "facilitator", label: "قائد / ميسّر المجتمع", type: "text", maxLength: 500 },
  { key: "members", label: "الأعضاء المشاركون", type: "list", maxLength: 2000 },
  { key: "focusSkill", label: "المهارة أو ناتج التعلم المستهدف", type: "text", maxLength: 1000 },
  { key: "dataEvidence", label: "بيانات الطلاب ومؤشرات نافس المحللة", type: "textarea", maxLength: 20_000, rows: 4 },
  { key: "agreedInterventions", label: "التدخلات التدريسية المتفق عليها", type: "list", maxLength: 2000 },
  { key: "nextSessionGoal", label: "هدف الجلسة القادمة وموعد المتابعة", type: "textarea", maxLength: 20_000, rows: 3 },
];

const lessonStudyFields: readonly ReportFieldDefinition[] = [
  { key: "studyTopic", label: "موضوع بحث الدرس", type: "text", maxLength: 500 },
  { key: "subject", label: "المادة الدراسية", type: "text", maxLength: 500 },
  { key: "grade", label: "الصف الدراسي", type: "text", maxLength: 255 },
  { key: "studyDate", label: "تاريخ تنفيذ الدرس البحثي", type: "date", maxLength: 32 },
  { key: "teamMembers", label: "فريق بحث الدرس", type: "list", maxLength: 2000 },
  { key: "researchGoal", label: "الهدف البحثي طويل المدى", type: "textarea", maxLength: 20_000, rows: 4 },
  { key: "lessonDesignNotes", label: "تصميم الدرس والفرضيات التدريسية", type: "textarea", maxLength: 20_000, rows: 5 },
  { key: "observationFindings", label: "نتائج الملاحظة الصفية وتعلّم الطلاب", type: "textarea", maxLength: 20_000, rows: 5 },
  { key: "revisions", label: "التعديلات المقترحة للدورة القادمة", type: "list", maxLength: 2000 },
];

const actionResearchFields: readonly ReportFieldDefinition[] = [
  { key: "researchTitle", label: "عنوان البحث الإجرائي", type: "text", maxLength: 500 },
  { key: "researcher", label: "الباحث / المعلم", type: "text", maxLength: 500 },
  { key: "academicTerm", label: "الفصل الدراسي", type: "text", maxLength: 255 },
  { key: "problemStatement", label: "تحديد المشكلة التربوية وأدلتها", type: "textarea", maxLength: 20_000, rows: 5 },
  { key: "researchQuestions", label: "أسئلة البحث الإجرائي", type: "list", maxLength: 2000 },
  { key: "interventionPlan", label: "خطة الإجراء والتدخل التربوي", type: "textarea", maxLength: 20_000, rows: 5 },
  { key: "measurementTools", label: "أدوات جمع البيانات (قبلي/بعدي)", type: "list", maxLength: 2000 },
  { key: "findings", label: "النتائج وتفسير الأثر", type: "textarea", maxLength: 20_000, rows: 5 },
];

const educationalReportFields: readonly ReportFieldDefinition[] = [
  { key: "reportDomain", label: "المجال التعليمي / التربوي", type: "text", maxLength: 500 },
  { key: "reportDate", label: "تاريخ التقرير", type: "date", maxLength: 32 },
  { key: "grade", label: "الصف / المرحلة", type: "text", maxLength: 255 },
  { key: "subject", label: "المادة الدراسية", type: "text", maxLength: 500 },
  { key: "keyAchievements", label: "أبرز المنجزات التعليمية", type: "list", maxLength: 2000 },
  { key: "challenges", label: "التحديات وفرص التحسين", type: "textarea", maxLength: 20_000, rows: 4 },
];

const strategyReportFields: readonly ReportFieldDefinition[] = [
  { key: "strategyName", label: "اسم استراتيجية التدريس", type: "text", maxLength: 500 },
  { key: "executionDate", label: "تاريخ التطبيق", type: "date", maxLength: 32 },
  { key: "subject", label: "المادة الدراسية", type: "text", maxLength: 500 },
  { key: "lessonTitle", label: "عنوان الدرس", type: "text", maxLength: 500 },
  { key: "grade", label: "الصف / الشعبة", type: "text", maxLength: 255 },
  { key: "studentInteraction", label: "مستوى تفاعل الطلاب ومؤشرات الأثر", type: "textarea", maxLength: 20_000, rows: 4 },
];

function mergeFields(extra: readonly ReportFieldDefinition[]) {
  const seen = new Set<string>();
  return [...baseFields, ...extra].filter(field => !seen.has(field.key) && (seen.add(field.key), true));
}

export const REPORT_TEMPLATE_DEFINITIONS: Readonly<Record<string, ReportTemplateDefinition>> = {
  custom: { id: "custom", label: "تقرير عام", version: 1, fields: baseFields },
  "program-report": { id: "program-report", label: "تقرير برنامج", version: 1, fields: mergeFields(programFields) },
  "initiative-report": { id: "initiative-report", label: "تقرير مبادرة", version: 1, fields: mergeFields(initiativeFields) },
  "workshop-report": { id: "workshop-report", label: "تقرير ورشة", version: 1, fields: mergeFields(workshopFields) },
  "workshop-plan": { id: "workshop-plan", label: "خطة ورشة", version: 1, fields: mergeFields([...workshopFields, ...planFields]) },
  "meeting-report": { id: "meeting-report", label: "محضر/تقرير اجتماع", version: 1, fields: mergeFields(meetingFields) },
  "visit-report": { id: "visit-report", label: "تقرير زيارة", version: 1, fields: mergeFields(visitFields) },
  "plc-minutes": { id: "plc-minutes", label: "محضر مجتمع تعلم مهني PLC", version: 1, fields: mergeFields(plcMinutesFields) },
  "lesson-study": { id: "lesson-study", label: "تقرير بحث الدرس", version: 1, fields: mergeFields(lessonStudyFields) },
  "action-research": { id: "action-research", label: "ملخص بحث إجرائي", version: 1, fields: mergeFields(actionResearchFields) },
  "educational-report": { id: "educational-report", label: "تقرير تعليمي شامل", version: 1, fields: mergeFields(educationalReportFields) },
  "strategy-report": { id: "strategy-report", label: "تقرير تطبيق استراتيجية تدريس", version: 1, fields: mergeFields(strategyReportFields) },
};

/**
 * R74-R01 specialized document-type schemas kept distinct from the 12 core
 * Gate-1 routing templates (`REPORT_TEMPLATE_DEFINITIONS`) so every document
 * category (Plan, Activity Card, Execution Report, Meeting Minutes, Impact
 * Report, Custom) carries its own structured fields without perturbing the
 * 12-template T01–T12 Gate-1 probe contract.
 */
export const EXTENDED_DOCUMENT_TYPE_DEFINITIONS: Readonly<Record<string, ReportTemplateDefinition>> = {
  "action-plan": { id: "action-plan", label: "خطة عمل / برنامج", version: 1, fields: mergeFields(planFields) },
  "activity-card": { id: "activity-card", label: "بطاقة نشاط موجزة", version: 1, fields: mergeFields(activityCardFields) },
  "impact-report": { id: "impact-report", label: "تقرير قياس أثر", version: 1, fields: mergeFields(impactReportFields) },
};

export const ALL_REPORT_TEMPLATE_DEFINITIONS: Readonly<Record<string, ReportTemplateDefinition>> = {
  ...REPORT_TEMPLATE_DEFINITIONS,
  ...EXTENDED_DOCUMENT_TYPE_DEFINITIONS,
};

export const REPORT_TEMPLATE_OPTIONS = Object.values(ALL_REPORT_TEMPLATE_DEFINITIONS).map(({ id, label }) => ({ id, label }));
export const REPORT_THEME_OPTIONS = [
  { id: "classic", label: "رسمي كلاسيكي" },
  { id: "formal", label: "مؤسسي هادئ" },
  { id: "minimal", label: "بسيط حديث" },
] as const;
export const REPORT_FONT_OPTIONS = ["Cairo", "Tajawal", "Noto Kufi Arabic", "Arial"] as const;

export type OfficialFormDateSet = {
  creationDate?: string;
  scheduledDate?: string;
  executionDate?: string;
  printDate?: string;
  approvalDate?: string;
  issueDate?: string;
  hijriDateLabel?: string;
  calendarPrecision?: "day" | "month" | "term" | "unspecified";
};

export type OfficialFormStructuredSigner = {
  order: number;
  roleTitle: string;
  name: string;
  title?: string;
};

export type OfficialFormStructuredPhoto = {
  slotIndex: number;
  id: string;
  assetId?: number;
  /** Durable asset-backed storage mode (`asset_ref`) vs read-only legacy inline data (`legacy_inline`). */
  storageMode?: "asset_ref" | "legacy_inline";
  /** Authenticated same-origin asset download path (e.g. `/api/evidence/assets/42/download`). */
  assetUrl?: string;
  /** Exact SHA-256 hex digest of the stored original image bytes. */
  sha256?: string;
  /** Exact byte size of the stored original image bytes. */
  bytes?: number;
  mimeType?: string;
  width?: number;
  height?: number;
  /** Optional small bounded preview thumbnail (<= 24,000 chars), strictly separate from the durable original. */
  previewDataUrl?: string;
  dataUrlOrRef: string;
  caption: string;
  alt?: string;
  displayMode?: "contain" | "manual-crop";
};

export type OfficialFormThemeSnapshot = {
  id: OfficialA4ThemeId;
  label: string;
  primary: string;
  primaryDark: string;
  softBg: string;
  border: string;
  accentText: string;
  revision: string;
};

export type OfficialFormTableSnapshot = {
  id: string;
  heading: string;
  headers: string[];
  rows: string[][];
};

export type OfficialFormStructuredSnapshot = {
  formCode: string;
  formSlug: string;
  formTitle: string;
  formVersion: string;
  cloudTemplateId: string;
  cloudFamilyTemplateId: string;
  documentIntent: OfficialDocumentIntent;
  sourceCategory: OfficialFormSourceCategory;
  layout: OfficialFormLayout;
  themeId: OfficialA4ThemeId;
  themeSnapshot: OfficialFormThemeSnapshot;
  schoolIdentitySnapshot: {
    educationDepartment: string;
    schoolName: string;
    academicTerm: string;
    showMinistryLogo: boolean;
    schoolLogoPng?: string;
  };
  dates: OfficialFormDateSet;
  customTitle: string;
  metaValues: Record<string, string>;
  contentValues: Record<string, string>;
  tables: OfficialFormTableSnapshot[];
  signers: OfficialFormStructuredSigner[];
  photos: OfficialFormStructuredPhoto[];
  qrTarget: {
    url: string;
    label: string;
    accessPolicy: "private_owner" | "school_internal" | "authorized_link" | "none";
  };
  links: Array<{ label: string; url: string }>;
  provenance: {
    source: "manual" | "ai_assisted_reviewed" | "restored_version";
    demoMode: false;
    roleUsed?: OfficialFormRole;
  };
  explicitBlankKeys: string[];
  isolatedSyntheticHarness?: boolean;
};

export type ReportDraftContent = {
  schemaVersion?: number;
  templateId: string;
  templateVersionId?: string;
  themeId: string;
  fontFamily: string;
  fields: Record<string, ReportFieldValue>;
  evidenceAssetIds: number[];
  reportIdentity?: ReportIdentity;
  officialForm?: OfficialFormStructuredSnapshot;
};

export type NormalizedReportDraft = Omit<ReportDraftContent, "schemaVersion" | "templateVersionId"> & {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  templateVersionId: string;
  fieldDefinitions: readonly ReportFieldDefinition[];
  migratedFromSchemaVersion?: number;
  officialForm?: OfficialFormStructuredSnapshot;
};

export class ReportDocumentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportDocumentValidationError";
  }
}

function assertText(value: string, field: ReportFieldDefinition) {
  const max = field.maxLength ?? 20_000;
  if (value.length > max) throw new ReportDocumentValidationError(`Field ${field.key} exceeds its maximum length`);
  return value;
}

const MAX_REPORT_NUMERIC_ABS = 1_000_000_000;

function normalizeReportNumericValue(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (Math.abs(value) > MAX_REPORT_NUMERIC_ABS) return null;
  const normalized = Math.round(value * 10_000) / 10_000;
  return Object.is(normalized, -0) ? 0 : normalized;
}

function normalizeFieldValue(value: unknown, field: ReportFieldDefinition): ReportFieldValue | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (field.type === "list") {
    if (!Array.isArray(value) || value.length > 100 || !value.every(item => typeof item === "string")) throw new ReportDocumentValidationError(`Field ${field.key} must be a list`);
    const items = value.map(item => assertText(item, field).trim()).filter(Boolean);
    return items.length ? items : undefined;
  }
  if (field.type === "number") {
    const normalized = normalizeReportNumericValue(value);
    if (normalized === null) throw new ReportDocumentValidationError(`Field ${field.key} must be a finite number`);
    return normalized;
  }
  if (typeof value !== "string") throw new ReportDocumentValidationError(`Field ${field.key} must be text`);
  const normalized = assertText(value, field);
  if (field.type === "select" && field.options && !field.options.includes(normalized)) throw new ReportDocumentValidationError(`Field ${field.key} has an unsupported option`);
  return normalized;
}

function frozenFieldDefinitions(value: unknown): readonly ReportFieldDefinition[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new ReportDocumentValidationError("Schema v2 requires non-empty frozen field definitions");
  }
  const result: ReportFieldDefinition[] = [];
  const keys = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") throw new ReportDocumentValidationError("Schema v2 contains an invalid frozen field definition");
    const field = item as Record<string, unknown>;
    if (typeof field.key !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(field.key)
      || isReportIdentityFieldKey(field.key)
      || keys.has(field.key) || typeof field.label !== "string" || !field.label.trim() || field.label.length > 255
      || !["text", "textarea", "number", "date", "select", "list"].includes(String(field.type))) {
      throw new ReportDocumentValidationError("Schema v2 contains an invalid frozen field definition");
    }
    if (field.placeholder !== undefined && (typeof field.placeholder !== "string" || field.placeholder.length > 1000)) {
      throw new ReportDocumentValidationError(`Frozen field ${field.key} has an invalid placeholder`);
    }
    if (field.options !== undefined && (!Array.isArray(field.options) || field.options.length > 100 || !field.options.every(option => typeof option === "string" && option.length <= 255))) {
      throw new ReportDocumentValidationError(`Frozen field ${field.key} has invalid options`);
    }
    if (field.maxLength !== undefined && (!Number.isSafeInteger(field.maxLength) || Number(field.maxLength) <= 0 || Number(field.maxLength) > 20_000)) {
      throw new ReportDocumentValidationError(`Frozen field ${field.key} has an invalid maximum length`);
    }
    if (field.rows !== undefined && (!Number.isSafeInteger(field.rows) || Number(field.rows) <= 0 || Number(field.rows) > 20)) {
      throw new ReportDocumentValidationError(`Frozen field ${field.key} has invalid rows`);
    }
    keys.add(field.key);
    result.push({
      key: field.key,
      label: field.label,
      type: field.type as ReportFieldType,
      ...(typeof field.placeholder === "string" ? { placeholder: field.placeholder.slice(0, 1000) } : {}),
      ...(Array.isArray(field.options) ? { options: field.options.slice(0, 100) as string[] } : {}),
      ...(field.maxLength !== undefined ? { maxLength: Number(field.maxLength) } : {}),
      ...(field.rows !== undefined ? { rows: Number(field.rows) } : {}),
    });
  }
  return result;
}

function frozenTemplate(templateId: string, fields: readonly ReportFieldDefinition[]): ReportTemplateDefinition {
  const compatibilityHint = ALL_REPORT_TEMPLATE_DEFINITIONS[templateId];
  return {
    id: templateId,
    // A historical template may no longer exist in the live registry. Its
    // persisted label/fields remain authoritative; the id is only a safe
    // fallback label for older snapshots that did not persist one separately.
    label: compatibilityHint?.label ?? templateId,
    version: compatibilityHint?.version ?? 0,
    fields,
  };
}

export function getReportTemplate(templateId: string): ReportTemplateDefinition {
  const template = ALL_REPORT_TEMPLATE_DEFINITIONS[templateId];
  if (!template) throw new ReportDocumentValidationError(`Unknown report template: ${templateId}`);
  return template;
}

export function normalizeReportDraft(value: unknown, options: { allowLegacy?: boolean } = {}): NormalizedReportDraft {
  if (!value || typeof value !== "object") throw new ReportDocumentValidationError("Report draft is missing");
  const input = value as Record<string, unknown>;
  const sourceSchemaVersion = typeof input.schemaVersion === "number" ? input.schemaVersion : 1;
  if (sourceSchemaVersion !== REPORT_SCHEMA_VERSION && !(options.allowLegacy !== false && sourceSchemaVersion === 1)) {
    throw new ReportDocumentValidationError(`Unsupported report schema version: ${sourceSchemaVersion}`);
  }
  const templateId = typeof input.templateId === "string" ? input.templateId : "custom";
  const template = sourceSchemaVersion === 1 ? getReportTemplate(templateId) : undefined;
  const templateVersionId = sourceSchemaVersion === REPORT_SCHEMA_VERSION
    ? typeof input.templateVersionId === "string" && input.templateVersionId.trim().length > 0 && input.templateVersionId.length <= 128
      ? input.templateVersionId
      : undefined
    : `${template!.id}@${template!.version}`;
  if (!templateVersionId) throw new ReportDocumentValidationError("Schema v2 requires its original template version");
  const themeId = typeof input.themeId === "string" ? input.themeId : "classic";
  if (!REPORT_THEME_OPTIONS.some(option => option.id === themeId) && !isOfficialA4ThemeId(themeId)) {
    throw new ReportDocumentValidationError(`Unknown report theme: ${themeId}`);
  }
  const fontFamily = typeof input.fontFamily === "string" ? input.fontFamily : "Cairo";
  if (!REPORT_FONT_OPTIONS.includes(fontFamily as typeof REPORT_FONT_OPTIONS[number])) throw new ReportDocumentValidationError(`Unknown report font: ${fontFamily}`);
  const rawFields = input.fields && typeof input.fields === "object" && !Array.isArray(input.fields)
    ? { ...(input.fields as Record<string, unknown>) }
    : {};
  const cleanFields: Record<string, unknown> = { ...rawFields };
  const presentIdentityKeys = Object.keys(cleanFields).filter(
    key => isReportIdentityFieldKey(key) && cleanFields[key] !== undefined,
  );
  let reportIdentity: ReportIdentity | undefined;
  if (input.reportIdentity !== undefined) {
    if (presentIdentityKeys.length > 0) {
      throw new ReportDocumentValidationError("Report identity cannot be supplied in both reportIdentity and fields");
    }
    try {
      reportIdentity = normalizeReportIdentity(input.reportIdentity);
    } catch (error) {
      throw new ReportDocumentValidationError(error instanceof Error ? error.message : "Invalid report identity");
    }
  } else if (presentIdentityKeys.length > 0) {
    if (cleanFields.reportIdentityVersion !== REPORT_IDENTITY_VERSION) {
      throw new ReportDocumentValidationError(
        cleanFields.reportIdentityVersion !== undefined
          ? `Unsupported report identity version: ${String(cleanFields.reportIdentityVersion)}`
          : `Identity fields require reportIdentityVersion "${REPORT_IDENTITY_VERSION}"`,
      );
    }
    try {
      reportIdentity = normalizeReportIdentity(cleanFields);
    } catch (error) {
      throw new ReportDocumentValidationError(error instanceof Error ? error.message : "Invalid report identity");
    }
    for (const key of REPORT_IDENTITY_KEYS) {
      delete cleanFields[key];
    }
  }
  // Runtime definitions are a deliberate migration path for schema v1 only.
  // A v2 snapshot is historical data and must carry its own complete contract.
  const definitionsList = sourceSchemaVersion === REPORT_SCHEMA_VERSION
    ? frozenFieldDefinitions(input.fieldDefinitions)
    : template!.fields;
  const definitions = new Map(definitionsList.map(field => [field.key, field]));
  const fields: Record<string, ReportFieldValue> = {};
  for (const [key, raw] of Object.entries(cleanFields)) {
    const field = definitions.get(key);
    if (!field) throw new ReportDocumentValidationError(`Unknown report field: ${key}`);
    const normalized = normalizeFieldValue(raw, field);
    if (normalized !== undefined) fields[key] = normalized;
  }
  const evidenceAssetIds = Array.isArray(input.evidenceAssetIds)
    ? input.evidenceAssetIds.filter((id): id is number => Number.isSafeInteger(id) && id > 0).filter((id, index, list) => list.indexOf(id) === index)
    : [];
  const hydratedOfficialForm =
    input.officialForm && typeof input.officialForm === "object"
      ? (input.officialForm as OfficialFormStructuredSnapshot)
      : rehydrateOfficialFormFromFields(fields, reportIdentity);

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    templateId,
    templateVersionId,
    themeId,
    fontFamily,
    fields,
    evidenceAssetIds,
    ...(reportIdentity ? { reportIdentity } : {}),
    ...(hydratedOfficialForm ? { officialForm: hydratedOfficialForm } : {}),
    fieldDefinitions: definitionsList,
    ...(sourceSchemaVersion === 1 ? { migratedFromSchemaVersion: 1 } : {}),
  };
}

export type ReportProjectionAsset = {
  id: number;
  title?: string;
  kind?: string;
  role?: string;
  caption?: string | null;
  observedAt?: string | null;
  scanStatus?: AssetScanStatus | null;
  verificationStatus?: AssetVerificationStatus | null;
  verifiedByUserId?: number | null;
  verifiedByName?: string | null;
  verifiedAt?: string | null;
  verificationNote?: string | null;
  viaShareGrantId?: number | null;
  piiStripped?: boolean | null;
  frozen?: {
    referenceVersion: string;
    digest: string;
    bytes: number;
    contentType: "image/png" | "image/jpeg";
    sourceAssetId: number;
    sourceUploadIntentId: string;
    preview?: { mimeType: "image/png"; dataBase64: string; width: number; height: number };
  };
  preview?: { mimeType?: string; dataBase64?: string; width?: number; height?: number };
};

export type ReportDocumentModel = {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  template: ReportTemplateDefinition;
  fields: Array<{ key: string; label: string; type: ReportFieldType; value: ReportFieldValue }>;
  evidence: ReportProjectionAsset[];
  reportIdentity?: ReportIdentity;
  identity: ReportInstitutionIdentity;
  officialForm?: OfficialFormStructuredSnapshot;
};

function assertFrozenEvidence(asset: ReportProjectionAsset) {
  if (asset.preview !== undefined && !asset.frozen) {
    throw new ReportDocumentValidationError(`Selected evidence ${asset.id} has an unfrozen preview`);
  }
  if (!asset.frozen) return;
  const frozen = asset.frozen;
  if (!Number.isSafeInteger(frozen.sourceAssetId) || frozen.sourceAssetId !== asset.id
    || typeof frozen.sourceUploadIntentId !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(frozen.sourceUploadIntentId)
    || typeof frozen.referenceVersion !== "string" || !frozen.referenceVersion.trim() || frozen.referenceVersion.length > 1024
    || !/^[a-f0-9]{64}$/i.test(frozen.digest) || !Number.isSafeInteger(frozen.bytes) || frozen.bytes <= 0
    || (frozen.contentType !== "image/png" && frozen.contentType !== "image/jpeg")) {
    throw new ReportDocumentValidationError(`Selected evidence ${asset.id} has invalid frozen identity`);
  }
  if (!frozen.preview) throw new ReportDocumentValidationError(`Selected evidence ${asset.id} has no frozen preview`);
  const preview = frozen.preview;
  if (preview.mimeType !== "image/png" || typeof preview.dataBase64 !== "string"
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(preview.dataBase64) || preview.dataBase64.length > 1_400_000
    || !Number.isSafeInteger(preview.width) || !Number.isSafeInteger(preview.height)
    || preview.width < 1 || preview.height < 1 || preview.width > 1600 || preview.height > 1600
    || preview.width * preview.height > 1_000_000) {
    throw new ReportDocumentValidationError(`Selected evidence ${asset.id} has invalid frozen preview`);
  }
}

export function projectReportDocument(input: { reportDraft: unknown; assets?: ReportProjectionAsset[] }): ReportDocumentModel {
  const draft = normalizeReportDraft(input.reportDraft);
  const fields = draft.fieldDefinitions
    .map(definition => ({ key: definition.key, label: definition.label, type: definition.type, value: draft.fields[definition.key] }))
    .filter((field): field is ReportDocumentModel["fields"][number] => field.value !== undefined && field.value !== "" && (!Array.isArray(field.value) || field.value.length > 0));
  const assetById = new Map((input.assets ?? []).map(asset => [asset.id, asset]));
  const template = draft.migratedFromSchemaVersion === 1
    ? getReportTemplate(draft.templateId)
    : frozenTemplate(draft.templateId, draft.fieldDefinitions);
  const evidence = draft.evidenceAssetIds
    .map(id => assetById.get(id))
    .filter((asset): asset is ReportProjectionAsset => asset !== undefined);
  for (const asset of evidence) assertFrozenEvidence(asset);
  const identity = reportInstitution(draft.reportIdentity);
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    template: { ...template, fields: draft.fieldDefinitions },
    fields,
    evidence,
    ...(draft.reportIdentity ? { reportIdentity: draft.reportIdentity } : {}),
    ...(draft.officialForm ? { officialForm: draft.officialForm } : {}),
    identity,
  };
}

export function formatReportFieldValue(value: ReportFieldValue): string {
  return Array.isArray(value) ? value.join("\n") : String(value);
}

export function isShortGeneralReport(model: ReportDocumentModel): boolean {
  return model.template.id === "custom" && model.fields.length <= 3 && model.evidence.length <= 1
    && model.fields.reduce((length, field) => length + formatReportFieldValue(field.value).length, 0) <= 600;
}

export function reportFieldValueToEditorString(value: ReportFieldValue | undefined): string {
  return value === undefined ? "" : Array.isArray(value) ? value.join("\n") : String(value);
}

export type TemplateSwitchCompatibility = "exact" | "coerced_to_text" | "alias" | "unmapped";

export type TemplateSwitchMapping = {
  sourceKey: string;
  sourceLabel: string;
  targetKey: string | null;
  targetLabel: string | null;
  compatibility: TemplateSwitchCompatibility;
};

export type TemplateSwitchPreview = {
  fromTemplateId: string;
  toTemplateId: string;
  toTemplateLabel: string;
  toTemplateVersionId: string;
  mappings: TemplateSwitchMapping[];
  unmappedFields: Array<{ key: string; label: string; text: string }>;
  newEmptyFields: Array<{ key: string; label: string }>;
  appendToSummaryFits: boolean;
};

const TEMPLATE_SWITCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
  goals: ["objectives"],
  objectives: ["goals"],
  steps: ["implementation"],
  implementation: ["steps"],
  outcomes: ["results"],
  results: ["outcomes"],
  generalNotes: ["summary"],
  decisions: ["summary"],
};

function isNonEmptyFieldValue(value: ReportFieldValue | undefined): value is ReportFieldValue {
  if (value === undefined || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function coerceValueForTarget(
  value: ReportFieldValue,
  sourceField: ReportFieldDefinition,
  targetField: ReportFieldDefinition,
): { ok: true; value: ReportFieldValue; coerced: boolean } | { ok: false } {
  const maxLength = targetField.maxLength ?? 20_000;
  if (sourceField.type === targetField.type) {
    if (targetField.type === "select") {
      const text = String(value);
      if (targetField.options && !targetField.options.includes(text)) return { ok: false };
      if (text.length > maxLength) return { ok: false };
      return { ok: true, value: text, coerced: false };
    }
    if (targetField.type === "list") {
      if (!Array.isArray(value)) return { ok: false };
      const items = value.map(item => item.trim()).filter(Boolean);
      if (!items.length || items.length > 100 || items.some(item => item.length > maxLength)) return { ok: false };
      return { ok: true, value: items, coerced: false };
    }
    if (targetField.type === "number") {
      const normalized = normalizeReportNumericValue(value);
      if (normalized === null) return { ok: false };
      return { ok: true, value: normalized, coerced: normalized !== value };
    }
    const text = String(value);
    if (text.length > maxLength) return { ok: false };
    return { ok: true, value: text, coerced: false };
  }

  if (targetField.type === "text" || targetField.type === "textarea") {
    const text = formatReportFieldValue(value);
    if (text.length > maxLength) return { ok: false };
    return { ok: true, value: text, coerced: true };
  }

  if (targetField.type === "list" && (sourceField.type === "text" || sourceField.type === "textarea")) {
    const items = String(value).split(/\r?\n/).map(item => item.trim()).filter(Boolean);
    if (!items.length || items.length > 100 || items.some(item => item.length > maxLength)) return { ok: false };
    return { ok: true, value: items, coerced: true };
  }

  return { ok: false };
}

function buildUnmappedAppendix(unmappedFields: Array<{ key: string; label: string; text: string }>): string {
  const body = unmappedFields.map(field => `${field.label}: ${field.text}`).join("\n");
  return `\n\n— حقول من القالب السابق —\n${body}`;
}

function computeTemplateSwitch(draft: NormalizedReportDraft, targetTemplateId: string) {
  const targetTemplate = getReportTemplate(targetTemplateId);
  const targetVersionId = `${targetTemplate.id}@${targetTemplate.version}`;
  const targetByKey = new Map(targetTemplate.fields.map(field => [field.key, field]));
  const nextFields: Record<string, ReportFieldValue> = {};
  const mappingsByKey = new Map<string, TemplateSwitchMapping>();
  const remainingSources: Array<{ def: ReportFieldDefinition; value: ReportFieldValue }> = [];

  // Pass 1: exact or coerced same-key mappings
  for (const sourceDef of draft.fieldDefinitions) {
    const value = draft.fields[sourceDef.key];
    if (!isNonEmptyFieldValue(value)) continue;
    const targetDef = targetByKey.get(sourceDef.key);
    if (targetDef) {
      const converted = coerceValueForTarget(value, sourceDef, targetDef);
      if (converted.ok) {
        nextFields[targetDef.key] = converted.value;
        mappingsByKey.set(sourceDef.key, {
          sourceKey: sourceDef.key,
          sourceLabel: sourceDef.label,
          targetKey: targetDef.key,
          targetLabel: targetDef.label,
          compatibility: converted.coerced ? "coerced_to_text" : "exact",
        });
        continue;
      }
    }
    remainingSources.push({ def: sourceDef, value });
  }

  // Pass 2: alias mappings (only when target key exists and is currently empty)
  const unmappedFields: Array<{ key: string; label: string; text: string }> = [];
  for (const { def: sourceDef, value } of remainingSources) {
    const aliasCandidates = TEMPLATE_SWITCH_ALIASES[sourceDef.key] ?? [];
    let mapped = false;
    for (const candidateKey of aliasCandidates) {
      const targetDef = targetByKey.get(candidateKey);
      if (!targetDef || nextFields[targetDef.key] !== undefined) continue;
      const converted = coerceValueForTarget(value, sourceDef, targetDef);
      if (converted.ok) {
        nextFields[targetDef.key] = converted.value;
        mappingsByKey.set(sourceDef.key, {
          sourceKey: sourceDef.key,
          sourceLabel: sourceDef.label,
          targetKey: targetDef.key,
          targetLabel: targetDef.label,
          compatibility: "alias",
        });
        mapped = true;
        break;
      }
    }
    if (!mapped) {
      mappingsByKey.set(sourceDef.key, {
        sourceKey: sourceDef.key,
        sourceLabel: sourceDef.label,
        targetKey: null,
        targetLabel: null,
        compatibility: "unmapped",
      });
      unmappedFields.push({
        key: sourceDef.key,
        label: sourceDef.label,
        text: formatReportFieldValue(value),
      });
    }
  }

  // Preserve source definition order for mappings
  const mappings: TemplateSwitchMapping[] = [];
  for (const sourceDef of draft.fieldDefinitions) {
    const entry = mappingsByKey.get(sourceDef.key);
    if (entry) mappings.push(entry);
  }

  const newEmptyFields = targetTemplate.fields
    .filter(field => nextFields[field.key] === undefined)
    .map(field => ({ key: field.key, label: field.label }));

  const summaryDef = targetByKey.get("summary");
  let appendToSummaryFits = true;
  let appendedSummaryValue: string | undefined;
  if (unmappedFields.length > 0) {
    if (!summaryDef || (summaryDef.type !== "textarea" && summaryDef.type !== "text")) {
      appendToSummaryFits = false;
    } else {
      const existingSummary = typeof nextFields.summary === "string" ? nextFields.summary : "";
      const appendix = buildUnmappedAppendix(unmappedFields);
      const combined = existingSummary ? `${existingSummary}${appendix}` : appendix.trimStart();
      const maxLength = summaryDef.maxLength ?? 20_000;
      if (combined.length > maxLength) {
        appendToSummaryFits = false;
      } else {
        appendedSummaryValue = combined;
      }
    }
  }

  const preview: TemplateSwitchPreview = {
    fromTemplateId: draft.templateId,
    toTemplateId: targetTemplate.id,
    toTemplateLabel: targetTemplate.label,
    toTemplateVersionId: targetVersionId,
    mappings,
    unmappedFields,
    newEmptyFields,
    appendToSummaryFits,
  };

  return { targetTemplate, targetVersionId, nextFields, preview, appendedSummaryValue };
}

export function previewTemplateSwitch(draft: NormalizedReportDraft, targetTemplateId: string): TemplateSwitchPreview {
  return computeTemplateSwitch(draft, targetTemplateId).preview;
}

export function applyTemplateSwitch(
  draft: NormalizedReportDraft,
  targetTemplateId: string,
  strategy: "append_to_summary" | "discard",
): NormalizedReportDraft {
  const { targetTemplate, targetVersionId, nextFields, preview, appendedSummaryValue } = computeTemplateSwitch(draft, targetTemplateId);
  const fields: Record<string, ReportFieldValue> = { ...nextFields };
  if (strategy === "append_to_summary" && preview.unmappedFields.length > 0) {
    if (!preview.appendToSummaryFits || appendedSummaryValue === undefined) {
      throw new ReportDocumentValidationError("تعذر إلحاق الحقول غير المطابقة بملخص التقرير لأن القالب الهدف لا يدعم ذلك أو يتجاوز الحد المسموح");
    }
    fields.summary = appendedSummaryValue;
  }
  return normalizeReportDraft({
    schemaVersion: REPORT_SCHEMA_VERSION,
    templateId: targetTemplate.id,
    templateVersionId: targetVersionId,
    themeId: draft.themeId,
    fontFamily: draft.fontFamily,
    fields,
    evidenceAssetIds: [...draft.evidenceAssetIds],
    ...(draft.reportIdentity ? { reportIdentity: draft.reportIdentity } : {}),
    fieldDefinitions: targetTemplate.fields,
  }, { allowLegacy: false });
}

// ══════════════════════════════════════════════════════════════════════════════
// Structured Official Forms Projection (A10 / A11 / A12 / A22 / A23 / A50 / A56)
// ══════════════════════════════════════════════════════════════════════════════

const OFFICIAL_PHOTO_CHUNK_SIZE = 1_800;
const OFFICIAL_PHOTO_MAX_CHUNKS = 95;
export const OFFICIAL_LEGACY_INLINE_MAX_CHARS = OFFICIAL_PHOTO_CHUNK_SIZE * OFFICIAL_PHOTO_MAX_CHUNKS;
export const OFFICIAL_PREVIEW_THUMB_MAX_CHARS = 24_000;

const AUTHORIZED_ASSET_URL_RE = /^\/api\/evidence\/assets\/([1-9][0-9]*)\/download$/;

export function buildAuthorizedEvidenceAssetUrl(assetId: number): string {
  if (!Number.isSafeInteger(assetId) || assetId <= 0) {
    throw new ReportDocumentValidationError("معرّف أصل الشاهد المصوّر غير صالح.");
  }
  return `/api/evidence/assets/${assetId}/download`;
}

export function extractAuthorizedAssetIdFromRef(ref: string): number | undefined {
  const match = AUTHORIZED_ASSET_URL_RE.exec(String(ref ?? "").trim());
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export type OfficialFormPartialPhotoRestoreSummary = {
  originalPhotoCount: number;
  restoredPhotoCount: number;
  missingAssetIds: number[];
  missingSlots: number[];
  isPartial: boolean;
  partialRestoreNoticeAr: string | null;
};

/**
 * A58: Explicit declared partial-restore count for asset-backed official-form photos.
 */
export function evaluateOfficialFormPartialPhotoRestore(
  photos: ReadonlyArray<Pick<OfficialFormStructuredPhoto, "slotIndex" | "assetId" | "storageMode" | "dataUrlOrRef">>,
  availableAssetIds: ReadonlySet<number>,
): OfficialFormPartialPhotoRestoreSummary {
  const assetBacked = photos.filter(p => typeof p.assetId === "number" && p.assetId > 0);
  if (assetBacked.length === 0) {
    return {
      originalPhotoCount: photos.length,
      restoredPhotoCount: photos.length,
      missingAssetIds: [],
      missingSlots: [],
      isPartial: false,
      partialRestoreNoticeAr: null,
    };
  }
  const missingAssetIds: number[] = [];
  const missingSlots: number[] = [];
  let restoredCount = 0;
  for (const photo of photos) {
    if (typeof photo.assetId === "number" && photo.assetId > 0) {
      if (availableAssetIds.has(photo.assetId)) {
        restoredCount += 1;
      } else {
        missingAssetIds.push(photo.assetId);
        missingSlots.push(photo.slotIndex);
      }
    } else if (photo.dataUrlOrRef.trim()) {
      restoredCount += 1;
    }
  }
  const total = photos.length;
  const isPartial = missingAssetIds.length > 0;
  let partialRestoreNoticeAr: string | null = null;
  if (isPartial) {
    if (total === 2 && restoredCount === 1) {
      partialRestoreNoticeAr =
        "استُعيدت صورة من صورتين؛ توجد صورة مفصولة عن العمل أو غير متاحة حاليًا.";
    } else if (total === 2 && restoredCount === 0) {
      partialRestoreNoticeAr =
        "لم تُستعَد أي صورة من صورتين؛ الصورتان مفصولتان عن العمل أو غير متاحتين حاليًا.";
    } else if (restoredCount === 0) {
      partialRestoreNoticeAr = `لم تُستعَد أي صورة من ${total} صور؛ الصور المرفقة غير متاحة حاليًا.`;
    } else {
      partialRestoreNoticeAr = `استُعيدت ${restoredCount} من أصل ${total} صور؛ توجد ${missingAssetIds.length} صورة غير متاحة حاليًا.`;
    }
  }
  return {
    originalPhotoCount: total,
    restoredPhotoCount: restoredCount,
    missingAssetIds,
    missingSlots,
    isPartial,
    partialRestoreNoticeAr,
  };
}

/**
 * P2.1: Never silently truncate inline image payloads. If an inline data URL exceeds
 * the legacy chunk ceiling, throw an explicit validation error so the caller stores
 * the original bytes in persistent authorized asset storage instead.
 */
function chunkStringStrict(value: string, size = OFFICIAL_PHOTO_CHUNK_SIZE): string[] {
  if (!value) return [];
  if (value.length > OFFICIAL_LEGACY_INLINE_MAX_CHARS) {
    throw new ReportDocumentValidationError(
      "حجم الصورة المضمّنة يتجاوز حد الحفظ النصي المباشر ولا يُسمح باقتطاعها صمتًا؛ يرجى حفظ الصورة عبر تخزين الشواهد الدائم (assetId) للحفاظ على الأصل كاملًا.",
    );
  }
  const chunks: string[] = [];
  for (let i = 0; i < value.length; i += size) {
    chunks.push(value.slice(i, i + size));
  }
  return chunks;
}

export function buildOfficialFormThemeSnapshot(themeId: OfficialA4ThemeId): OfficialFormThemeSnapshot {
  const theme = getOfficialA4Theme(themeId);
  return {
    id: theme.id,
    label: theme.label,
    primary: theme.primary,
    primaryDark: theme.primaryDark,
    softBg: theme.softBg,
    border: theme.border,
    accentText: theme.accentText,
    revision: `official-a4-theme:${theme.id}@1`,
  };
}

export type BuildOfficialFormSnapshotInput = {
  form: OfficialFormDefinition;
  themeId: OfficialA4ThemeId;
  layout?: OfficialFormLayout;
  educationDepartment: string;
  schoolName: string;
  hijriDate: string;
  academicTerm: string;
  showMinistryLogo?: boolean;
  schoolLogoPng?: string;
  customTitle?: string;
  metaValues: Record<string, string>;
  contentValues: Record<string, string>;
  tables?: OfficialFormTableSnapshot[];
  signers: ReadonlyArray<OfficialFormSigner & { title?: string }>;
  photos: ReadonlyArray<{
    id: string;
    dataUrl: string;
    caption: string;
    alt?: string;
    assetId?: number;
    assetUrl?: string;
    sha256?: string;
    bytes?: number;
    mimeType?: string;
    width?: number;
    height?: number;
    previewDataUrl?: string;
    storageMode?: "asset_ref" | "legacy_inline";
    slotIndex?: number;
    displayMode?: "contain" | "manual-crop";
  }>;
  qrUrl: string;
  qrLabel: string;
  qrAccessPolicy?: "private_owner" | "school_internal" | "authorized_link" | "none";
  links?: ReadonlyArray<{ label: string; url: string }>;
  dates?: Partial<OfficialFormDateSet>;
  source?: "manual" | "ai_assisted_reviewed" | "restored_version";
  roleUsed?: OfficialFormRole;
  demoMode?: boolean;
  explicitBlankKeys?: ReadonlyArray<string>;
  isolatedSyntheticHarness?: boolean;
};

export function buildOfficialFormStructuredSnapshot(
  input: BuildOfficialFormSnapshotInput,
): OfficialFormStructuredSnapshot {
  if (input.demoMode) {
    throw new ReportDocumentValidationError(
      "لا يمكن حفظ أو تصدير وثيقة رسمية أثناء تفعيل وضع المعاينة التجريبي؛ استبدل البيانات الافتراضية ببياناتك الفعلية أولًا.",
    );
  }

  const compat = evaluateFormThemeCompatibility(input.form, input.themeId, {
    isolatedSyntheticMode: input.isolatedSyntheticHarness,
  });
  if (!compat.allowed) {
    throw new ReportDocumentValidationError(
      compat.reasonAr ?? "الثيم المختار غير متوافق مع ضوابط هذا النموذج الرسمي.",
    );
  }

  const photoEval = evaluateFormPhotoSlots(input.form, input.photos.length);
  if (photoEval.overflowCount > 0) {
    throw new ReportDocumentValidationError(
      photoEval.noticeAr ?? "عدد الصور المرفقة يتجاوز سعة النموذج دون إسقاط صامت.",
    );
  }

  const cleanTitle = (input.customTitle?.trim() || input.form.title).slice(0, 255);
  const cleanDept = input.educationDepartment.trim();
  const cleanSchool = input.schoolName.trim();
  const cleanHijri = input.hijriDate.trim();
  const cleanTerm = input.academicTerm.trim();

  // V03: reject obsolete pre-2015 ministry title
  try {
    assertNoObsoleteMinistryName(cleanTitle, "عنوان الوثيقة");
    assertNoObsoleteMinistryName(cleanDept, "إدارة التعليم");
    assertNoObsoleteMinistryName(cleanSchool, "اسم المدرسة");
  } catch (err) {
    throw new ReportDocumentValidationError(err instanceof Error ? err.message : "تسمية رسمية قديمة غير معتمدة");
  }

  const profile = getOfficialFormProfile(input.form);
  const canonicalTemplateId = getCanonicalOfficialFormTemplateId(input.form);
  const cloudFamilyTemplateId =
    input.form.cloudTemplateId && input.form.cloudTemplateId !== "custom"
      ? input.form.cloudTemplateId
      : canonicalTemplateId;

  const metaValues: Record<string, string> = {};
  for (const field of input.form.metaFields) {
    const val = (input.metaValues[field.key] ?? "").trim();
    if (val) metaValues[field.key] = val;
  }

  const contentValues: Record<string, string> = {};
  for (const field of input.form.contentFields) {
    const val = (input.contentValues[field.key] ?? "").trim();
    if (val) contentValues[field.key] = val;
  }

  const signers: OfficialFormStructuredSigner[] = input.signers.map((signer, idx) => ({
    order: idx + 1,
    roleTitle: signer.roleTitle.trim() || `التوقيع ${idx + 1}`,
    name: signer.name.trim(),
    ...(signer.title?.trim() ? { title: signer.title.trim() } : {}),
  }));

  const photos: OfficialFormStructuredPhoto[] = input.photos.map((photo, idx) => {
    const rawRef = photo.dataUrl.trim();
    const inferredAssetId =
      typeof photo.assetId === "number" && Number.isSafeInteger(photo.assetId) && photo.assetId > 0
        ? photo.assetId
        : extractAuthorizedAssetIdFromRef(photo.assetUrl ?? rawRef);
    const assetUrl = inferredAssetId !== undefined
      ? buildAuthorizedEvidenceAssetUrl(inferredAssetId)
      : undefined;
    const previewDataUrl =
      photo.previewDataUrl && photo.previewDataUrl.trim().length <= OFFICIAL_PREVIEW_THUMB_MAX_CHARS
        ? photo.previewDataUrl.trim()
        : undefined;
    const storageMode: "asset_ref" | "legacy_inline" =
      inferredAssetId !== undefined ? "asset_ref" : (photo.storageMode ?? "legacy_inline");
    return {
      slotIndex: photo.slotIndex ?? idx + 1,
      id: photo.id.trim() || `photo-${idx + 1}`,
      ...(inferredAssetId !== undefined ? { assetId: inferredAssetId } : {}),
      storageMode,
      ...(assetUrl ? { assetUrl } : {}),
      ...(photo.sha256 ? { sha256: photo.sha256.trim() } : {}),
      ...(typeof photo.bytes === "number" && Number.isFinite(photo.bytes) && photo.bytes > 0 ? { bytes: Math.floor(photo.bytes) } : {}),
      ...(photo.mimeType ? { mimeType: photo.mimeType.trim() } : {}),
      ...(typeof photo.width === "number" && photo.width > 0 ? { width: Math.floor(photo.width) } : {}),
      ...(typeof photo.height === "number" && photo.height > 0 ? { height: Math.floor(photo.height) } : {}),
      ...(previewDataUrl ? { previewDataUrl } : {}),
      dataUrlOrRef: rawRef || assetUrl || previewDataUrl || "",
      caption: photo.caption.trim() || `شاهد رقم ${idx + 1}`,
      alt: (photo.alt ?? photo.caption).trim() || `شاهد مصور رقم ${idx + 1}`,
      displayMode: photo.displayMode ?? "contain",
    };
  });

  const explicitBlankKeys = new Set<string>(input.explicitBlankKeys ?? []);
  if (!cleanSchool) explicitBlankKeys.add("schoolName");
  if (!cleanDept) explicitBlankKeys.add("educationDepartment");
  if (!cleanHijri) explicitBlankKeys.add("hijriDate");
  if (!cleanTerm) explicitBlankKeys.add("academicTerm");
  if (signers.length > 0 && !signers[signers.length - 1]?.name) {
    explicitBlankKeys.add("schoolPrincipal");
  }

  const qrUrl = input.qrUrl.trim();
  const qrLabel = input.qrLabel.trim() || "شاهد رقمي / رابط المرفقات";

  const executionMetaDate =
    input.dates?.executionDate?.trim() ||
    metaValues.executionDate ||
    metaValues.drillDate ||
    metaValues.visitDate ||
    metaValues.sessionDate ||
    metaValues.date ||
    undefined;

  const dates: OfficialFormDateSet = {
    ...(input.dates?.creationDate ? { creationDate: input.dates.creationDate } : {}),
    ...(input.dates?.scheduledDate ? { scheduledDate: input.dates.scheduledDate } : {}),
    ...(executionMetaDate ? { executionDate: executionMetaDate } : {}),
    ...(input.dates?.printDate ? { printDate: input.dates.printDate } : {}),
    ...(input.dates?.approvalDate ? { approvalDate: input.dates.approvalDate } : {}),
    ...(input.dates?.issueDate ? { issueDate: input.dates.issueDate } : {}),
    ...(cleanHijri ? { hijriDateLabel: cleanHijri } : {}),
    calendarPrecision: input.dates?.calendarPrecision ?? (cleanHijri ? "day" : "unspecified"),
  };

  return {
    formCode: input.form.code,
    formSlug: input.form.slug,
    formTitle: input.form.title,
    formVersion: profile.version,
    cloudTemplateId: canonicalTemplateId,
    cloudFamilyTemplateId,
    documentIntent: profile.documentIntent,
    sourceCategory: profile.sourceCategory,
    layout: input.layout ?? input.form.defaultLayout,
    themeId: input.themeId,
    themeSnapshot: buildOfficialFormThemeSnapshot(input.themeId),
    schoolIdentitySnapshot: {
      educationDepartment: cleanDept,
      schoolName: cleanSchool,
      academicTerm: cleanTerm,
      showMinistryLogo: Boolean(input.showMinistryLogo),
      ...(input.schoolLogoPng ? { schoolLogoPng: input.schoolLogoPng } : {}),
    },
    dates,
    customTitle: cleanTitle,
    metaValues,
    contentValues,
    tables: (input.tables ?? []).map(tbl => ({
      id: tbl.id,
      heading: tbl.heading,
      headers: [...tbl.headers],
      rows: tbl.rows.map(r => [...r]),
    })),
    signers,
    photos,
    qrTarget: {
      url: qrUrl,
      label: qrLabel,
      accessPolicy: qrUrl ? (input.qrAccessPolicy ?? "authorized_link") : "none",
    },
    links: (input.links ?? []).map(link => ({
      label: link.label.trim(),
      url: link.url.trim(),
    })),
    provenance: {
      source: input.source ?? "manual",
      demoMode: false,
      ...(input.roleUsed ? { roleUsed: input.roleUsed } : {}),
    },
    explicitBlankKeys: Array.from(explicitBlankKeys),
    ...(input.isolatedSyntheticHarness ? { isolatedSyntheticHarness: true } : {}),
  };
}

export type OfficialFormCloudSavePayload = {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  templateId: string;
  templateVersionId: string;
  themeId: OfficialA4ThemeId;
  fontFamily: "Cairo";
  fieldDefinitions: ReportFieldDefinition[];
  fields: Record<string, ReportFieldValue>;
  reportIdentity?: ReportIdentity;
  evidenceAssetIds: number[];
  officialForm: OfficialFormStructuredSnapshot;
};

/**
 * Builds a lossless Schema v2 Work Graph payload for any of the 33 official forms (A10).
 * - Preserves exact `templateId` = `official-form:<CODE>` (NEVER silently resets to `"custom"`).
 * - Preserves exact `themeId` and frozen `themeSnapshot`.
 * - Preserves ALL ordered signers (including the 2nd/middle signatory in all 66 three-signer pairs).
 * - Preserves ALL uploaded photos (slotIndex, caption, alt, assetId, and chunked inline bytes/ref).
 * - Stays 100% compatible with `reportDraft.save` Zod limits.
 */
export function buildOfficialFormCloudDraftPayload(
  input: BuildOfficialFormSnapshotInput,
  options: { evidenceAssetIds?: number[] } = {},
): OfficialFormCloudSavePayload {
  const snapshot = buildOfficialFormStructuredSnapshot(input);

  const fieldDefinitions: ReportFieldDefinition[] = [
    {
      key: "officialFormMetaJson",
      label: "بيانات عقد النموذج الرسمي المهيكلة",
      type: "textarea",
      maxLength: 20_000,
    },
    {
      key: "officialSignersJson",
      label: "بيانات التوقيعات المرتبة",
      type: "list",
      maxLength: 2_000,
    },
    {
      key: "officialSignersDisplay",
      label: "التوقيعات والاعتماد",
      type: "list",
      maxLength: 2_000,
    },
    {
      key: "officialPhotoManifest",
      label: "بيانات الشواهد المصوّرة",
      type: "list",
      maxLength: 2_000,
    },
  ];

  const fields: Record<string, ReportFieldValue> = {};

  const metaEnvelope = {
    formCode: snapshot.formCode,
    formSlug: snapshot.formSlug,
    formTitle: snapshot.formTitle,
    formVersion: snapshot.formVersion,
    cloudTemplateId: snapshot.cloudTemplateId,
    cloudFamilyTemplateId: snapshot.cloudFamilyTemplateId,
    documentIntent: snapshot.documentIntent,
    sourceCategory: snapshot.sourceCategory,
    layout: snapshot.layout,
    themeId: snapshot.themeId,
    themeSnapshot: snapshot.themeSnapshot,
    schoolIdentitySnapshot: snapshot.schoolIdentitySnapshot,
    dates: snapshot.dates,
    customTitle: snapshot.customTitle,
    qrTarget: snapshot.qrTarget,
    links: snapshot.links,
    provenance: snapshot.provenance,
    explicitBlankKeys: snapshot.explicitBlankKeys,
    ...(snapshot.isolatedSyntheticHarness ? { isolatedSyntheticHarness: true } : {}),
  };
  fields.officialFormMetaJson = JSON.stringify(metaEnvelope);

  if (snapshot.signers.length > 0) {
    fields.officialSignersJson = snapshot.signers.map(signer => JSON.stringify(signer));
    fields.officialSignersDisplay = snapshot.signers.map(
      signer => `${signer.roleTitle}: ${signer.name || "—"}`,
    );
  }

  for (const metaField of input.form.metaFields) {
    const key = `meta_${metaField.key}`;
    fieldDefinitions.push({
      key,
      label: metaField.label,
      type: "text",
      maxLength: 2_000,
    });
    const val = snapshot.metaValues[metaField.key];
    if (val) fields[key] = val;
  }

  for (const contentField of input.form.contentFields) {
    const key = `content_${contentField.key}`;
    fieldDefinitions.push({
      key,
      label: contentField.label,
      type: "textarea",
      maxLength: 20_000,
      rows: contentField.rows ?? 3,
    });
    const val = snapshot.contentValues[contentField.key];
    if (val) fields[key] = val;
  }

  if (snapshot.tables.length > 0) {
    fieldDefinitions.push({
      key: "officialTablesJson",
      label: "الجداول المرفقة",
      type: "textarea",
      maxLength: 20_000,
    });
    fields.officialTablesJson = JSON.stringify(snapshot.tables);
  }

  if (snapshot.qrTarget.url) {
    fieldDefinitions.push({
      key: "qrReference",
      label: snapshot.qrTarget.label,
      type: "text",
      maxLength: 2_000,
    });
    fields.qrReference = snapshot.qrTarget.url;
  }

  if (snapshot.photos.length > 0) {
    const manifest: string[] = [];
    for (const photo of snapshot.photos) {
      const isAssetBacked = typeof photo.assetId === "number" && Number.isSafeInteger(photo.assetId) && photo.assetId > 0;
      if (isAssetBacked) {
        const assetUrl = photo.assetUrl || buildAuthorizedEvidenceAssetUrl(photo.assetId!);
        const previewKey =
          photo.previewDataUrl && photo.previewDataUrl.length <= OFFICIAL_PREVIEW_THUMB_MAX_CHARS
            ? `photoPreview_${photo.slotIndex}`
            : undefined;
        manifest.push(
          JSON.stringify({
            slotIndex: photo.slotIndex,
            id: photo.id,
            assetId: photo.assetId,
            storageMode: "asset_ref",
            assetUrl,
            ...(photo.sha256 ? { sha256: photo.sha256 } : {}),
            ...(photo.bytes !== undefined ? { bytes: photo.bytes } : {}),
            ...(photo.mimeType ? { mimeType: photo.mimeType } : {}),
            ...(photo.width !== undefined ? { width: photo.width } : {}),
            ...(photo.height !== undefined ? { height: photo.height } : {}),
            caption: photo.caption,
            alt: photo.alt ?? photo.caption,
            displayMode: photo.displayMode ?? "contain",
            ...(previewKey ? { previewKey } : {}),
          }),
        );
        if (previewKey && photo.previewDataUrl) {
          const previewChunks = chunkStringStrict(photo.previewDataUrl);
          fieldDefinitions.push({
            key: previewKey,
            label: `معاينة خفيفة للشاهد ${photo.slotIndex}`,
            type: "list",
            maxLength: 2_000,
          });
          fields[previewKey] = previewChunks;
        }
        continue;
      }

      // Legacy / small inline path: strictly validate without silent truncation (P2.1).
      const chunkKey = `photoData_${photo.slotIndex}`;
      const chunks = chunkStringStrict(photo.dataUrlOrRef);
      manifest.push(
        JSON.stringify({
          slotIndex: photo.slotIndex,
          id: photo.id,
          storageMode: "legacy_inline",
          ...(photo.sha256 ? { sha256: photo.sha256 } : {}),
          ...(photo.bytes !== undefined ? { bytes: photo.bytes } : {}),
          ...(photo.mimeType ? { mimeType: photo.mimeType } : {}),
          ...(photo.width !== undefined ? { width: photo.width } : {}),
          ...(photo.height !== undefined ? { height: photo.height } : {}),
          caption: photo.caption,
          alt: photo.alt ?? photo.caption,
          displayMode: photo.displayMode ?? "contain",
          chunkKey: chunks.length > 0 ? chunkKey : undefined,
        }),
      );
      if (chunks.length > 0) {
        fieldDefinitions.push({
          key: chunkKey,
          label: `بيانات شاهد مصوّر ${photo.slotIndex}`,
          type: "list",
          maxLength: 2_000,
        });
        fields[chunkKey] = chunks;
      }
    }
    fields.officialPhotoManifest = manifest;
  }

  const preparer = snapshot.signers[0]?.name?.trim();
  const principal =
    snapshot.signers.length > 1
      ? snapshot.signers[snapshot.signers.length - 1]?.name?.trim()
      : undefined;

  const hasIdentity = Boolean(
    snapshot.schoolIdentitySnapshot.schoolName ||
      preparer ||
      (principal && principal !== preparer) ||
      snapshot.schoolIdentitySnapshot.showMinistryLogo ||
      snapshot.schoolIdentitySnapshot.schoolLogoPng,
  );

  const reportIdentity: ReportIdentity | undefined = hasIdentity
    ? {
        version: REPORT_IDENTITY_VERSION,
        ...(snapshot.schoolIdentitySnapshot.schoolName
          ? { schoolName: snapshot.schoolIdentitySnapshot.schoolName }
          : {}),
        ...(preparer ? { reportPreparer: preparer } : {}),
        ...(principal && principal !== preparer ? { schoolPrincipal: principal } : {}),
        ...(snapshot.schoolIdentitySnapshot.showMinistryLogo ? { ministryLogo: true } : {}),
        ...(snapshot.schoolIdentitySnapshot.schoolLogoPng
          ? { schoolLogoPng: snapshot.schoolIdentitySnapshot.schoolLogoPng }
          : {}),
      }
    : undefined;

  const evidenceAssetIds = Array.from(
    new Set([
      ...(options.evidenceAssetIds ?? []),
      ...snapshot.photos
        .map(p => p.assetId)
        .filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0),
    ]),
  );

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    templateId: snapshot.cloudTemplateId,
    templateVersionId: getOfficialFormTemplateVersionId({
      code: snapshot.formCode,
      version: snapshot.formVersion,
    }),
    themeId: snapshot.themeId,
    fontFamily: "Cairo",
    fieldDefinitions,
    fields,
    ...(reportIdentity ? { reportIdentity } : {}),
    evidenceAssetIds,
    officialForm: snapshot,
  };
}

function safeJsonParse<T>(raw: unknown): T | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function rehydrateOfficialFormFromFields(
  fields: Record<string, ReportFieldValue>,
  reportIdentity?: ReportIdentity,
): OfficialFormStructuredSnapshot | undefined {
  const envelope = safeJsonParse<Record<string, unknown>>(fields.officialFormMetaJson);
  if (!envelope || typeof envelope.formCode !== "string") return undefined;

  const formDef = getOfficialFormByCode(envelope.formCode);
  const metaValues: Record<string, string> = {};
  const contentValues: Record<string, string> = {};

  for (const [key, value] of Object.entries(fields)) {
    if (key.startsWith("meta_") && typeof value === "string") {
      metaValues[key.slice(5)] = value;
    } else if (key.startsWith("content_") && typeof value === "string") {
      contentValues[key.slice(8)] = value;
    }
  }

  const rawSignerEntries = Array.isArray(fields.officialSignersJson)
    ? fields.officialSignersJson
    : [];
  const signers: OfficialFormStructuredSigner[] = rawSignerEntries
    .map(entry => safeJsonParse<OfficialFormStructuredSigner>(entry))
    .filter((item): item is OfficialFormStructuredSigner => Boolean(item && typeof item.roleTitle === "string"))
    .sort((a, b) => a.order - b.order);

  const rawManifest = Array.isArray(fields.officialPhotoManifest)
    ? fields.officialPhotoManifest
    : [];
  const photos: OfficialFormStructuredPhoto[] = rawManifest
    .map(entry =>
      safeJsonParse<{
        slotIndex: number;
        id: string;
        assetId?: number;
        storageMode?: "asset_ref" | "legacy_inline";
        assetUrl?: string;
        sha256?: string;
        bytes?: number;
        mimeType?: string;
        width?: number;
        height?: number;
        caption: string;
        alt?: string;
        displayMode?: "contain" | "manual-crop";
        chunkKey?: string;
        previewKey?: string;
      }>(entry),
    )
    .filter((item): item is NonNullable<typeof item> => Boolean(item && typeof item.id === "string"))
    .map(item => {
      const chunkValue = item.chunkKey ? fields[item.chunkKey] : undefined;
      const legacyInlineData = Array.isArray(chunkValue)
        ? chunkValue.join("")
        : typeof chunkValue === "string"
          ? chunkValue
          : "";
      const previewValue = item.previewKey ? fields[item.previewKey] : undefined;
      const previewDataUrl = Array.isArray(previewValue)
        ? previewValue.join("")
        : typeof previewValue === "string"
          ? previewValue
          : undefined;
      const hasAssetRef =
        typeof item.assetId === "number" && Number.isSafeInteger(item.assetId) && item.assetId > 0;
      const resolvedAssetUrl = hasAssetRef
        ? (item.assetUrl && AUTHORIZED_ASSET_URL_RE.test(item.assetUrl)
            ? item.assetUrl
            : buildAuthorizedEvidenceAssetUrl(item.assetId!))
        : undefined;
      const storageMode: "asset_ref" | "legacy_inline" = hasAssetRef
        ? "asset_ref"
        : (item.storageMode ?? "legacy_inline");
      return {
        slotIndex: item.slotIndex,
        id: item.id,
        ...(hasAssetRef ? { assetId: item.assetId } : {}),
        storageMode,
        ...(resolvedAssetUrl ? { assetUrl: resolvedAssetUrl } : {}),
        ...(item.sha256 ? { sha256: item.sha256 } : {}),
        ...(typeof item.bytes === "number" ? { bytes: item.bytes } : {}),
        ...(item.mimeType ? { mimeType: item.mimeType } : {}),
        ...(typeof item.width === "number" ? { width: item.width } : {}),
        ...(typeof item.height === "number" ? { height: item.height } : {}),
        ...(previewDataUrl ? { previewDataUrl } : {}),
        dataUrlOrRef: resolvedAssetUrl || legacyInlineData || previewDataUrl || "",
        caption: item.caption,
        alt: item.alt ?? item.caption,
        displayMode: item.displayMode ?? "contain",
      };
    })
    .sort((a, b) => a.slotIndex - b.slotIndex);

  const tables = safeJsonParse<OfficialFormTableSnapshot[]>(fields.officialTablesJson) ?? [];
  const themeId: OfficialA4ThemeId =
    typeof envelope.themeId === "string" && isOfficialA4ThemeId(envelope.themeId)
      ? envelope.themeId
      : "moe-teal";
  const themeSnapshot =
    (envelope.themeSnapshot as OfficialFormThemeSnapshot | undefined) ??
    buildOfficialFormThemeSnapshot(themeId);

  const schoolIdentitySnapshot = (envelope.schoolIdentitySnapshot as
    | OfficialFormStructuredSnapshot["schoolIdentitySnapshot"]
    | undefined) ?? {
    educationDepartment: "",
    schoolName: reportIdentity?.schoolName ?? "",
    academicTerm: "",
    showMinistryLogo: Boolean(reportIdentity?.ministryLogo),
  };

  return {
    formCode: envelope.formCode,
    formSlug:
      typeof envelope.formSlug === "string"
        ? envelope.formSlug
        : (formDef?.slug ?? envelope.formCode.toLowerCase()),
    formTitle:
      typeof envelope.formTitle === "string"
        ? envelope.formTitle
        : (formDef?.title ?? envelope.formCode),
    formVersion: typeof envelope.formVersion === "string" ? envelope.formVersion : "1.0.0",
    cloudTemplateId:
      typeof envelope.cloudTemplateId === "string"
        ? envelope.cloudTemplateId
        : `official-form:${envelope.formCode}`,
    cloudFamilyTemplateId:
      typeof envelope.cloudFamilyTemplateId === "string"
        ? envelope.cloudFamilyTemplateId
        : `official-form:${envelope.formCode}`,
    documentIntent:
      (envelope.documentIntent as OfficialDocumentIntent | undefined) ?? "activity_narrative_report",
    sourceCategory:
      (envelope.sourceCategory as OfficialFormSourceCategory | undefined) ?? "school_convention",
    layout: (envelope.layout as OfficialFormLayout | undefined) ?? formDef?.defaultLayout ?? "compact-1page",
    themeId,
    themeSnapshot,
    schoolIdentitySnapshot,
    dates: (envelope.dates as OfficialFormDateSet | undefined) ?? {},
    customTitle:
      typeof envelope.customTitle === "string"
        ? envelope.customTitle
        : (formDef?.title ?? envelope.formCode),
    metaValues,
    contentValues,
    tables,
    signers,
    photos,
    qrTarget: (envelope.qrTarget as OfficialFormStructuredSnapshot["qrTarget"] | undefined) ?? {
      url: typeof fields.qrReference === "string" ? fields.qrReference : "",
      label: "شاهد رقمي / رابط المرفقات",
      accessPolicy: typeof fields.qrReference === "string" && fields.qrReference ? "authorized_link" : "none",
    },
    links: Array.isArray(envelope.links)
      ? (envelope.links as Array<{ label: string; url: string }>)
      : [],
    provenance: (envelope.provenance as OfficialFormStructuredSnapshot["provenance"] | undefined) ?? {
      source: "restored_version",
      demoMode: false,
    },
    explicitBlankKeys: Array.isArray(envelope.explicitBlankKeys)
      ? (envelope.explicitBlankKeys as string[])
      : [],
    ...(envelope.isolatedSyntheticHarness === true ? { isolatedSyntheticHarness: true } : {}),
  };
}

export function restoreOfficialFormFromDraft(
  draft: Pick<NormalizedReportDraft, "fields" | "reportIdentity" | "officialForm">,
): OfficialFormStructuredSnapshot | undefined {
  if (draft.officialForm) return draft.officialForm;
  return rehydrateOfficialFormFromFields(draft.fields, draft.reportIdentity);
}

export type UnifiedOfficialFormDocxSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: {
    headers: string[];
    rows: string[][];
  };
};

export type UnifiedOfficialFormDocxPayload = {
  formCode: string;
  formSlug: string;
  themeId: OfficialA4ThemeId;
  themePrimaryHex: string;
  themeSoftBgHex: string;
  title: string;
  subtitle: string;
  schoolName?: string;
  author?: string;
  sections: UnifiedOfficialFormDocxSection[];
  signers: OfficialFormStructuredSigner[];
  photos: OfficialFormStructuredPhoto[];
  qrTarget: OfficialFormStructuredSnapshot["qrTarget"];
  studioDocxInput: {
    title: string;
    subtitle?: string;
    schoolName?: string;
    author?: string;
    formCode: string;
    layout?: OfficialFormLayout;
    grayscalePrint?: boolean;
    themePrimaryHex: string;
    themePrimaryDarkHex?: string;
    themeSoftBgHex: string;
    themeBorderHex?: string;
    themeAccentTextHex?: string;
    officialHeader?: {
      educationDepartment?: string;
      schoolName?: string;
      hijriDate?: string;
      academicTerm?: string;
      formCode?: string;
      showMinistryLogo?: boolean;
    };
    metaPairs?: Array<{ label: string; value: string }>;
    signers?: Array<{ order?: number; roleTitle: string; name: string }>;
    qrReference?: { label: string; url: string; description?: string };
    links?: Array<{ label: string; url: string; description?: string }>;
    photos?: Array<{
      slotIndex: number;
      caption: string;
      alt?: string;
      roleLabel?: string;
      dataUrl: string;
      displayMode?: "contain" | "manual-crop";
    }>;
    sections: UnifiedOfficialFormDocxSection[];
  };
};

/**
 * Deterministic native editable Word (.docx) payload builder from the EXACT SAME
 * structured snapshot used for Print/PDF and cloud save (A11 / R74-R02 / R74-R03).
 * Uses compact 4-column paired metadata, official 3-zone RTL header, side-by-side
 * atomic photo grid, active OOXML ExternalHyperlinks, and 1-row horizontal signers
 * for exact visual & pagination parity with Direct A4 PDF.
 */
export function buildUnifiedDocxPayloadFromOfficialForm(
  snapshot: OfficialFormStructuredSnapshot,
  form?: OfficialFormDefinition,
  options?: { grayscalePrint?: boolean },
): UnifiedOfficialFormDocxPayload {
  const resolvedForm = form ?? getOfficialFormByCode(snapshot.formCode);
  const compat = evaluateFormThemeCompatibility(snapshot.formCode, snapshot.themeId, {
    isolatedSyntheticMode: snapshot.isolatedSyntheticHarness,
  });
  if (!compat.allowed) {
    throw new ReportDocumentValidationError(
      compat.reasonAr ?? "الثيم المختار غير متوافق مع ضوابط هذا النموذج الرسمي.",
    );
  }

  const metaPairs: Array<{ label: string; value: string }> = resolvedForm
    ? resolvedForm.metaFields
        .filter(field =>
          snapshot.layout === "cover"
            ? field.key !== "coverTitle" && field.key !== "coverSubtitle"
            : true,
        )
        .map(field => ({
          label: field.label,
          value: snapshot.metaValues[field.key]?.trim() || "—",
        }))
    : Object.entries(snapshot.metaValues).map(([k, v]) => ({ label: k, value: v || "—" }));

  const headerParts = [
    snapshot.schoolIdentitySnapshot.educationDepartment,
    snapshot.schoolIdentitySnapshot.academicTerm,
    snapshot.dates.hijriDateLabel,
    `رمز النموذج: ${snapshot.formCode}`,
    `الثيم: ${snapshot.themeSnapshot.label}`,
  ].filter(Boolean);

  const sections: UnifiedOfficialFormDocxSection[] = [];

  if (resolvedForm) {
    for (const field of resolvedForm.contentFields) {
      const value = snapshot.contentValues[field.key]?.trim() || "—";
      sections.push({
        heading: field.label,
        paragraphs: value.split(/\r?\n/),
      });
    }
  } else {
    for (const [key, value] of Object.entries(snapshot.contentValues)) {
      sections.push({
        heading: key,
        paragraphs: (value.trim() || "—").split(/\r?\n/),
      });
    }
  }

  for (const extraTable of snapshot.tables) {
    if (extraTable.headers.length > 0) {
      sections.push({
        heading: extraTable.heading,
        table: {
          headers: extraTable.headers,
          rows: extraTable.rows,
        },
      });
    }
  }

  if (sections.length === 0) {
    sections.push({
      heading: "بيانات الوثيقة",
      paragraphs: [snapshot.customTitle || snapshot.formTitle],
    });
  }

  const subtitle =
    snapshot.layout === "cover"
      ? (snapshot.metaValues.coverSubtitle?.trim() || "نموذج رسمي موحّد — نظام السجلات التعليمية الذكي")
      : headerParts.join(" — ");
  const schoolName = snapshot.schoolIdentitySnapshot.schoolName || undefined;
  const author = snapshot.signers[0]?.name || undefined;
  const themePrimaryHex = snapshot.themeSnapshot.primary.replace(/^#/, "").toUpperCase();
  const themePrimaryDarkHex = snapshot.themeSnapshot.primaryDark.replace(/^#/, "").toUpperCase();
  const themeSoftBgHex = snapshot.themeSnapshot.softBg.replace(/^#/, "").toUpperCase();
  const themeBorderHex = snapshot.themeSnapshot.border.replace(/^#/, "").toUpperCase();
  const themeAccentTextHex = snapshot.themeSnapshot.accentText.replace(/^#/, "").toUpperCase();
  const isPrimarySecondaryForm = snapshot.formCode === "MOE-RPT-02";
  const docxPhotos = snapshot.photos.map((photo, idx) => ({
    slotIndex: photo.slotIndex,
    caption: photo.caption,
    ...(photo.alt ? { alt: photo.alt } : {}),
    ...(isPrimarySecondaryForm
      ? { roleLabel: idx === 0 ? "الصورة الرئيسية" : "صورة مساندة اختيارية" }
      : {}),
    dataUrl: photo.dataUrlOrRef,
    ...(photo.displayMode ? { displayMode: photo.displayMode } : {}),
  }));

  const qrReference = snapshot.qrTarget.url?.trim()
    ? {
        label: snapshot.qrTarget.label || "رابط الشواهد المرفقة",
        url: snapshot.qrTarget.url.trim(),
        description: "رابط تحقق إلكتروني نشط للشواهد المرفقة",
      }
    : undefined;

  const extraLinks = (snapshot.links ?? [])
    .filter(link => link.url?.trim())
    .map(link => ({
      label: link.label?.trim() || "رابط مرجعي",
      url: link.url.trim(),
    }));

  const title =
    snapshot.layout === "cover"
      ? (snapshot.metaValues.coverTitle?.trim() || snapshot.customTitle || snapshot.formTitle)
      : (snapshot.customTitle || snapshot.formTitle);

  return {
    formCode: snapshot.formCode,
    formSlug: snapshot.formSlug,
    themeId: snapshot.themeId,
    themePrimaryHex,
    themeSoftBgHex,
    title,
    subtitle,
    ...(schoolName ? { schoolName } : {}),
    ...(author ? { author } : {}),
    sections,
    signers: snapshot.signers,
    photos: snapshot.photos,
    qrTarget: snapshot.qrTarget,
    studioDocxInput: {
      title,
      ...(subtitle ? { subtitle } : {}),
      ...(schoolName ? { schoolName } : {}),
      ...(author ? { author } : {}),
      formCode: snapshot.formCode,
      layout: snapshot.layout,
      ...(options?.grayscalePrint ? { grayscalePrint: true } : {}),
      themePrimaryHex,
      themePrimaryDarkHex,
      themeSoftBgHex,
      themeBorderHex,
      themeAccentTextHex,
      officialHeader: {
        ...(snapshot.schoolIdentitySnapshot.educationDepartment
          ? { educationDepartment: snapshot.schoolIdentitySnapshot.educationDepartment }
          : {}),
        ...(schoolName ? { schoolName } : {}),
        ...(snapshot.dates.hijriDateLabel ? { hijriDate: snapshot.dates.hijriDateLabel } : {}),
        ...(snapshot.schoolIdentitySnapshot.academicTerm
          ? { academicTerm: snapshot.schoolIdentitySnapshot.academicTerm }
          : {}),
        formCode: snapshot.formCode,
        showMinistryLogo: snapshot.schoolIdentitySnapshot.showMinistryLogo,
      },
      ...(metaPairs.length > 0 ? { metaPairs } : {}),
      ...(snapshot.signers.length > 0
        ? {
            signers: snapshot.signers.map(signer => ({
              order: signer.order,
              roleTitle: signer.roleTitle,
              name: signer.name || "........................",
            })),
          }
        : {}),
      ...(qrReference ? { qrReference } : {}),
      ...(extraLinks.length > 0 ? { links: extraLinks } : {}),
      ...(docxPhotos.length > 0 ? { photos: docxPhotos } : {}),
      sections,
    },
  };
}

export interface StudioDraftEditFingerprintInput {
  themeId: string;
  grayscalePrint: boolean;
  educationDepartment: string;
  schoolName: string;
  hijriDate: string;
  academicTerm: string;
  showMinistryLogo: boolean;
  customTitle: string;
  metaValues: Readonly<Record<string, string>>;
  contentValues: Readonly<Record<string, string>>;
  photos: ReadonlyArray<{ id: string; caption?: string; displayMode?: string }>;
  qrUrl: string;
  qrLabel: string;
  signers: ReadonlyArray<{ roleTitle: string; name: string }>;
}

export interface StudioEditSequenceState {
  editSeq: number;
  isInitialRun: boolean;
  programmaticBaselines: string[];
  lastObservedFingerprint: string | null;
}

export function createStudioEditSequenceState(): StudioEditSequenceState {
  return {
    editSeq: 0,
    isInitialRun: true,
    programmaticBaselines: [],
    lastObservedFingerprint: null,
  };
}

export function computeStudioDraftEditFingerprint(state: StudioDraftEditFingerprintInput): string {
  return JSON.stringify({
    themeId: state.themeId,
    grayscalePrint: state.grayscalePrint,
    educationDepartment: state.educationDepartment,
    schoolName: state.schoolName,
    hijriDate: state.hijriDate,
    academicTerm: state.academicTerm,
    showMinistryLogo: state.showMinistryLogo,
    customTitle: state.customTitle,
    metaValues: state.metaValues,
    contentValues: state.contentValues,
    photos: state.photos.map(p => ({
      id: p.id,
      caption: p.caption ?? "",
      displayMode: p.displayMode ?? "contain",
    })),
    qrUrl: state.qrUrl,
    qrLabel: state.qrLabel,
    signers: state.signers.map(s => ({ roleTitle: s.roleTitle, name: s.name })),
  });
}

/**
 * R74-NEW-07 + R74-R08: Records a programmatic form reset or cloud-draft hydration
 * snapshot so renders matching that baseline (including same-commit cached query
 * hydrations) never bump `editSeq` and never drop `?workId=` cloud draft rehydration.
 */
export function markStudioProgrammaticBaseline(
  tracker: StudioEditSequenceState,
  state: StudioDraftEditFingerprintInput,
  options?: { resetEditSeq?: boolean; resetInitialRun?: boolean },
): string {
  const fp = computeStudioDraftEditFingerprint(state);
  if (options?.resetEditSeq) {
    tracker.editSeq = 0;
    tracker.programmaticBaselines = [fp];
  } else if (!tracker.programmaticBaselines.includes(fp)) {
    tracker.programmaticBaselines.push(fp);
  }
  if (options?.resetInitialRun) tracker.isInitialRun = true;
  tracker.lastObservedFingerprint = fp;
  return fp;
}

/**
 * R74-NEW-07 + R74-R08: Observes a rendered studio form snapshot.
 * Initial mount and exact programmatic reset/hydration baselines never increment `editSeq`.
 * Genuine user edits or theme switches clear programmatic baselines and increment `editSeq`
 * monotonically so slow stale cloud fetches/saves never overwrite newer user changes.
 */
export function observeStudioDraftRender(
  tracker: StudioEditSequenceState,
  state: StudioDraftEditFingerprintInput,
): { bumped: boolean; editSeq: number } {
  const fp = computeStudioDraftEditFingerprint(state);
  if (tracker.isInitialRun) {
    tracker.isInitialRun = false;
    if (tracker.programmaticBaselines.length === 0) {
      tracker.lastObservedFingerprint = fp;
    }
    return { bumped: false, editSeq: tracker.editSeq };
  }
  if (tracker.programmaticBaselines.includes(fp)) {
    tracker.lastObservedFingerprint = fp;
    return { bumped: false, editSeq: tracker.editSeq };
  }
  if (tracker.lastObservedFingerprint === fp) {
    return { bumped: false, editSeq: tracker.editSeq };
  }
  tracker.programmaticBaselines = [];
  tracker.lastObservedFingerprint = fp;
  tracker.editSeq += 1;
  return { bumped: true, editSeq: tracker.editSeq };
}

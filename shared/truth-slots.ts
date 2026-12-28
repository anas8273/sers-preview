/**
 * SERS v8.0-S3 — Anti-Fabrication Truth Slots (`[[SLOT:...]]` 409 Guard),
 * Confidential Document Red Watermark Policy (`M-12`: «سري»),
 * and PDPL-Compliant 4-Clause Guardian Photography & Publishing Consent.
 */

export type TruthSlotKind =
  | "truth_slot"
  | "mustache_placeholder"
  | "arabic_prompt_placeholder"
  | "blank_fill_line"
  | "tbd_marker";

export type CanonicalTruthSlotType =
  | "DATE_HIJRI"
  | "COUNT_BENEFICIARIES"
  | "METRIC_PRE_POST"
  | "LOCATION"
  | "PROOF_ASSET"
  | "SCHOOL_NAME"
  | "PRINCIPAL_NAME"
  | "TEXT";

export interface UnresolvedTruthSlot {
  /** Dot/bracket path inside the scanned payload (e.g. `fields.hijriDate`, `sections[0].body`, or `root`). */
  path: string;
  /** Exact unresolved placeholder token captured. */
  token: string;
  /** Categorized placeholder kind. */
  kind: TruthSlotKind;
  /** Whether this unresolved token blocks execution-proof freezing / official export. */
  required: boolean;
  /** Parsed slot type when token uses canonical `[[SLOT:TYPE|LABEL|REQUIRED]]` syntax. */
  slotType?: string;
  /** Parsed Arabic label when token uses canonical `[[SLOT:TYPE|LABEL|REQUIRED]]` syntax. */
  labelAr?: string;
}

export interface TruthSlotScanResult {
  valid: boolean;
  unresolvedSlots: UnresolvedTruthSlot[];
  requiredCount: number;
  optionalCount: number;
}

export interface TruthSlotScanOptions {
  /** If true, even `[[SLOT:...|...|optional]]` tokens cause `valid: false`. Default: `false`. */
  blockOptional?: boolean;
  /** Root path label for top-level string payloads. Default: `"root"`. */
  rootPath?: string;
}

/**
 * Formats a canonical structured Truth Slot token (`[[SLOT:TYPE|LABEL|required|optional]]`).
 */
export function createTruthSlotToken(
  slotType: CanonicalTruthSlotType | string,
  labelAr: string,
  required = true,
): string {
  const safeType = slotType.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_") || "TEXT";
  const safeLabel = labelAr.trim().replace(/[|\]]+/g, " ");
  return `[[SLOT:${safeType}|${safeLabel}|${required ? "required" : "optional"}]]`;
}

const DOUBLE_BRACKET_SLOT_RE = /\[\[([^\]]+)\]\]/g;
const STRUCTURED_SLOT_INNER_RE = /^SLOT:([^|]+)(?:\|([^|]*))?(?:\|([^|]*))?$/i;
const MUSTACHE_PLACEHOLDER_RE = /\{\{([^{}]+)\}\}/g;
const ARABIC_PROMPT_PLACEHOLDER_RE =
  /\[(?:أدخل|ادخل|اكتب|ضع|حدد|أضف|اضف)\s+[^\]]+\]/g;
const BLANK_FILL_LINE_RE =
  /(?:^|[\s:：،؛(\[>])(_{3,})(?=$|[\s.,،؛)\]<!؟?])/g;
const TBD_MARKER_RE = /\b(TBD|TODO_SLOT|FIXME_SLOT)\b/g;

function stripHtmlNonTextForVisibleScan(input: string): string {
  if (!input.includes("<")) return input;
  return input
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

function scanStringForTruthSlots(
  value: string,
  path: string,
  out: UnresolvedTruthSlot[],
): void {
  if (!value || !value.trim()) return;

  // 1. Canonical [[SLOT:...]] and generic [[...]] placeholders (scanned in full text & HTML)
  DOUBLE_BRACKET_SLOT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DOUBLE_BRACKET_SLOT_RE.exec(value)) !== null) {
    const token = m[0];
    const inner = m[1].trim();
    const structured = STRUCTURED_SLOT_INNER_RE.exec(inner);
    if (structured) {
      const slotType = structured[1]?.trim() || undefined;
      const labelAr = structured[2]?.trim() || undefined;
      const reqFlag = (structured[3] ?? "required").trim().toLowerCase();
      const required = reqFlag !== "optional";
      out.push({
        path,
        token,
        kind: "truth_slot",
        required,
        slotType,
        labelAr,
      });
    } else {
      out.push({
        path,
        token,
        kind: "truth_slot",
        required: true,
        labelAr: inner || undefined,
      });
    }
  }

  // 2. Mustache placeholders {{...}}
  MUSTACHE_PLACEHOLDER_RE.lastIndex = 0;
  while ((m = MUSTACHE_PLACEHOLDER_RE.exec(value)) !== null) {
    out.push({
      path,
      token: m[0],
      kind: "mustache_placeholder",
      required: true,
      labelAr: m[1].trim() || undefined,
    });
  }

  // 3. Arabic prompt placeholders [أدخل ...] / [اكتب ...] / [حدد ...]
  ARABIC_PROMPT_PLACEHOLDER_RE.lastIndex = 0;
  while ((m = ARABIC_PROMPT_PLACEHOLDER_RE.exec(value)) !== null) {
    out.push({
      path,
      token: m[0],
      kind: "arabic_prompt_placeholder",
      required: true,
    });
  }

  // Visible text scan (strips <style>, <script>, and HTML tags to prevent CSS/attr false positives)
  const visibleText = stripHtmlNonTextForVisibleScan(value);

  // 4. Blank fill lines (___+)
  BLANK_FILL_LINE_RE.lastIndex = 0;
  while ((m = BLANK_FILL_LINE_RE.exec(visibleText)) !== null) {
    out.push({
      path,
      token: m[1],
      kind: "blank_fill_line",
      required: true,
    });
  }

  // 5. Explicit TBD / TODO_SLOT / FIXME_SLOT markers
  TBD_MARKER_RE.lastIndex = 0;
  while ((m = TBD_MARKER_RE.exec(visibleText)) !== null) {
    out.push({
      path,
      token: m[1],
      kind: "tbd_marker",
      required: true,
    });
  }
}

function walkPayload(
  value: unknown,
  path: string,
  out: UnresolvedTruthSlot[],
  seen: WeakSet<object>,
): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    scanStringForTruthSlots(value, path, out);
    return;
  }
  if (typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walkPayload(value[i], `${path}[${i}]`, out, seen);
    }
    return;
  }

  if (value instanceof Date || value instanceof RegExp) return;

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const childPath = path === "root" ? key : `${path}.${key}`;
    walkPayload(entry, childPath, out, seen);
  }
}

/**
 * Deeply scans strings, nested objects, arrays, and HTML for unresolved placeholder tokens:
 * `[[...]]`, `{{...}}`, `[أدخل ...]`, `___+` blank fill lines, and `TBD`/`TODO_SLOT`.
 */
export function scanUnresolvedTruthSlots(
  payload: unknown,
  options: TruthSlotScanOptions = {},
): TruthSlotScanResult {
  const unresolvedSlots: UnresolvedTruthSlot[] = [];
  const rootPath = options.rootPath ?? "root";
  walkPayload(payload, rootPath, unresolvedSlots, new WeakSet<object>());

  let requiredCount = 0;
  let optionalCount = 0;
  for (const slot of unresolvedSlots) {
    if (slot.required) requiredCount += 1;
    else optionalCount += 1;
  }

  const valid = options.blockOptional
    ? unresolvedSlots.length === 0
    : requiredCount === 0;

  return {
    valid,
    unresolvedSlots,
    requiredCount,
    optionalCount,
  };
}

/**
 * Structured HTTP 409 / tRPC CONFLICT error raised when official export or execution-proof
 * freezing encounters unresolved Truth Slots (`[[SLOT:...]]`, `{{...}}`, `[أدخل ...]`, `___+`, `TBD`).
 */
export class TruthSlotConflictError extends Error {
  readonly httpStatus = 409 as const;
  readonly trpcCode = "CONFLICT" as const;
  readonly code = "UNRESOLVED_TRUTH_SLOTS" as const;
  readonly unresolvedSlots: readonly UnresolvedTruthSlot[];

  constructor(unresolvedSlots: readonly UnresolvedTruthSlot[], customMessage?: string) {
    const preview = unresolvedSlots
      .slice(0, 3)
      .map(s => s.token)
      .join(" ، ");
    const suffix = unresolvedSlots.length > 3 ? ` (+${unresolvedSlots.length - 3})` : "";
    const message =
      customMessage ??
      `تعذّر الاعتماد أو التصدير النهائي لوجود ${unresolvedSlots.length} خانة غير مكتملة يجب تعبئتها أولًا: ${preview}${suffix}`;
    super(message);
    this.name = "TruthSlotConflictError";
    this.unresolvedSlots = unresolvedSlots;
  }
}

/**
 * Asserts that `payload` contains zero blocking unresolved truth slots; throws `TruthSlotConflictError` (HTTP 409 / tRPC CONFLICT) otherwise.
 */
export function assertNoUnresolvedTruthSlots(
  payload: unknown,
  options: TruthSlotScanOptions = {},
): TruthSlotScanResult {
  const result = scanUnresolvedTruthSlots(payload, options);
  if (!result.valid) {
    const blocking = options.blockOptional
      ? result.unresolvedSlots
      : result.unresolvedSlots.filter(slot => slot.required);
    throw new TruthSlotConflictError(blocking);
  }
  return result;
}

// ─── Confidential Document Red Diagonal Watermark Policy (M-12: «سري») ───────

export const CONFIDENTIAL_DOCUMENT_DOMAINS = [
  "BEH-CASE",
  "SCH-HEALTH",
  "SPED-IEP",
  "COUNSELING_CASE",
] as const;

export type ConfidentialDocumentDomain =
  (typeof CONFIDENTIAL_DOCUMENT_DOMAINS)[number];

export interface ConfidentialDocumentMeta {
  domain?: string | null;
  moduleCode?: string | null;
  documentCode?: string | null;
  confidentialDefault?: boolean;
  isConfidential?: boolean;
  privacyLevel?: string | null;
}

export interface ConfidentialWatermarkPolicy {
  readonly watermarkText: "سري";
  readonly colorHex: "#B91C1C";
  readonly opacity: 0.14;
  readonly angleDeg: -35;
  readonly required: boolean;
  readonly matchedDomain: ConfidentialDocumentDomain | null;
  readonly reasonAr: string | null;
}

const CONFIDENTIAL_DOMAIN_LOOKUP: Readonly<Record<string, ConfidentialDocumentDomain>> = {
  "BEH-CASE": "BEH-CASE",
  BEH_CASE: "BEH-CASE",
  BEHAVIOR_CASE: "BEH-CASE",
  "SCH-HEALTH": "SCH-HEALTH",
  SCH_HEALTH: "SCH-HEALTH",
  HEALTH_CASE: "SCH-HEALTH",
  "SPED-IEP": "SPED-IEP",
  SPED_IEP: "SPED-IEP",
  COUNSELING_CASE: "COUNSELING_CASE",
  "COUNSELING-CASE": "COUNSELING_CASE",
  GUIDANCE_CASE: "COUNSELING_CASE",
};

const CONFIDENTIAL_PRIVACY_LEVELS = new Set([
  "confidential",
  "restricted_pdpl",
  "strict_pdpl",
  "secret",
  "private_specialist",
]);

function matchConfidentialDomain(
  ...candidates: Array<string | null | undefined>
): ConfidentialDocumentDomain | null {
  for (const raw of candidates) {
    if (!raw) continue;
    const normalized = raw.trim().toUpperCase();
    if (!normalized) continue;
    const direct = CONFIDENTIAL_DOMAIN_LOOKUP[normalized];
    if (direct) return direct;
  }
  return null;
}

/**
 * Resolves the `M-12` confidential diagonal red watermark policy («سري», `#B91C1C`, opacity `0.14`)
 * for counseling, health, behavior, and special-education (IEP) documents or explicitly flagged documents.
 */
export function resolveConfidentialWatermarkPolicy(
  meta?: ConfidentialDocumentMeta | null,
): ConfidentialWatermarkPolicy {
  const matchedDomain = matchConfidentialDomain(
    meta?.domain,
    meta?.moduleCode,
    meta?.documentCode,
  );
  const privacyNormalized = meta?.privacyLevel?.trim().toLowerCase() ?? "";
  const flaggedConfidential =
    meta?.confidentialDefault === true ||
    meta?.isConfidential === true ||
    CONFIDENTIAL_PRIVACY_LEVELS.has(privacyNormalized);

  const required = Boolean(matchedDomain || flaggedConfidential);

  let reasonAr: string | null = null;
  if (matchedDomain) {
    reasonAr = `وثيقة مصنفة ضمن نطاق الخصوصية المشددة (${matchedDomain}) وتخضع للعلامة المائية الإلزامية «سري».`;
  } else if (flaggedConfidential) {
    reasonAr = "وثيقة مصنفة سرية وفق ضوابط حماية البيانات الشخصية المدرسية.";
  }

  return {
    watermarkText: "سري",
    colorHex: "#B91C1C",
    opacity: 0.14,
    angleDeg: -35,
    required,
    matchedDomain,
    reasonAr,
  };
}

// ─── 4-Clause Saudi PDPL-Compliant Guardian Photography Consent ──────────────

export interface PhotoConsentClauseDefinition {
  readonly id: string;
  readonly order: 1 | 2 | 3 | 4;
  readonly titleAr: string;
  readonly textAr: string;
  readonly requiresNationalId: false;
}

export const PHOTO_CONSENT_4_CLAUSES_STRUCTURED: readonly PhotoConsentClauseDefinition[] =
  Object.freeze([
    {
      id: "photo-consent-internal-documentation",
      order: 1,
      titleAr: "التوثيق التربوي الداخلي للأنشطة",
      textAr:
        "أوافق على تصوير ابني/ابنتي أثناء مشاركته في الأنشطة الصفية واللاصفية والفعاليات المدرسية لأغراض التوثيق التربوي وملفات الشواهد المعتمدة داخل المدرسة فقط.",
      requiresNationalId: false,
    },
    {
      id: "photo-consent-official-school-channels",
      order: 2,
      titleAr: "النشر عبر القنوات المدرسية الرسمية",
      textAr:
        "أوافق على نشر صور ومقاطع مشاركات ابني/ابنتي التربوية المميزة عبر القنوات الرسمية المعتمدة للمدرسة وإدارة التعليم دون إظهار أي بيانات شخصية حساسة.",
      requiresNationalId: false,
    },
    {
      id: "photo-consent-pdpl-minimization",
      order: 3,
      titleAr: "حماية الخصوصية وعدم طلب رقم الهوية الوطنية",
      textAr:
        "تلتزم المدرسة بضوابط نظام حماية البيانات الشخصية واقتصار استخدام الصور على الغرض التربوي المحدد، دون طلب أو تسجيل رقم الهوية الوطنية أو الإقامة ودون مشاركتها مع أي جهة خارجية غير مخوّلة.",
      requiresNationalId: false,
    },
    {
      id: "photo-consent-revocation-right",
      order: 4,
      titleAr: "حق سحب الموافقة أو تعديل نطاقها في أي وقت",
      textAr:
        "أحتفظ بكامل حقي بصفتي ولي الأمر في سحب هذه الموافقة أو تقييد نطاقها إلى التوثيق الداخلي فقط في أي وقت بإشعار إدارة المدرسة، مع التزام المدرسة بالتنفيذ الفوري دون أي أثر على حقوق الطالب التعليمية.",
      requiresNationalId: false,
    },
  ]);

/**
 * Exact 4 PDPL-compliant guardian photography & publishing consent clauses in official Saudi Arabic
 * (zero National ID / Iqama collection; explicit revocation right).
 */
export const PHOTO_CONSENT_4_CLAUSES_AR: readonly [string, string, string, string] =
  Object.freeze([
    PHOTO_CONSENT_4_CLAUSES_STRUCTURED[0].textAr,
    PHOTO_CONSENT_4_CLAUSES_STRUCTURED[1].textAr,
    PHOTO_CONSENT_4_CLAUSES_STRUCTURED[2].textAr,
    PHOTO_CONSENT_4_CLAUSES_STRUCTURED[3].textAr,
  ]);

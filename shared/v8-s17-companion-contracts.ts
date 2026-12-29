/**
 * SERS v8.3-S17 — Browser Companion Bridge Shared Contracts (ZERO `any`).
 *
 * Policy & Scope Governance (Companion Bridge — No Scraping / No Credentials):
 * - Zero portal credentials: SERS Companion NEVER requests, stores, or transmits
 *   Noor / Madrasati / Hadori / Faris passwords, OTPs, Nafath codes, or session cookies.
 * - Strictly user-triggered: All capture, KPI sync, Hadori+Faris join, and assisted
 *   pre-fill actions run ONLY upon explicit educator click inside the Side Panel.
 * - Local-first PDPL redaction: Student PII (10-digit National/Iqama IDs, Saudi mobiles,
 *   emails, IBANs, student names) is redacted locally on-device (OffscreenCanvas / regex)
 *   before any byte is transmitted to SERS.
 * - Declarative signed selector pack only: Zero remote executable code (`executableCodeAllowed: false`).
 * - Assisted Pre-Fill hard safety invariant: `neverAutoClickSave: true` — SERS Companion
 *   never clicks Save / Submit / Approve buttons on any ministry portal.
 */

export const COMPANION_PORTALS = [
  "noor",
  "madrasati",
  "hadori",
  "faris",
] as const;
export type CompanionPortal = (typeof COMPANION_PORTALS)[number];

export const COMPANION_SCOPES = [
  "evidence_capture",
  "kpi_sync",
  "hadori_waiting",
  "assisted_prefill",
] as const;
export type CompanionScope = (typeof COMPANION_SCOPES)[number];

export const COMPANION_BROWSER_FAMILIES = [
  "chrome",
  "edge",
  "orion_ios",
  "safari",
] as const;
export type CompanionBrowserFamily =
  (typeof COMPANION_BROWSER_FAMILIES)[number];

export const COMPANION_PRIVACY_MODES = [
  "aggregates_only",
  "tokenized_local",
] as const;
export type CompanionPrivacyMode = (typeof COMPANION_PRIVACY_MODES)[number];

export const COMPANION_ACTION_KINDS = [
  "evidence_capture",
  "kpi_sync",
  "hadori_attendance",
  "assisted_prefill_audit",
  "canary_telemetry",
] as const;
export type CompanionActionKind = (typeof COMPANION_ACTION_KINDS)[number];

export const COMPANION_SYNC_STATUSES = [
  "accepted",
  "deduplicated",
  "rejected_pii",
  "circuit_breaker_tripped",
] as const;
export type CompanionSyncStatus = (typeof COMPANION_SYNC_STATUSES)[number];

export const COMPANION_MAX_TOKEN_TTL_DAYS = 90 as const;
export const COMPANION_TOKEN_PREFIX = "sers_cmp_" as const;
export const COMPANION_MAX_EVIDENCE_IMAGE_BYTES = 4 * 1024 * 1024;

export const COMPANION_ALLOWED_HOST_PERMISSIONS = [
  "https://schools.madrasati.sa/*",
  "https://noor.moe.gov.sa/*",
  "https://hather-ui.moe.gov.sa/*",
  "https://sshr.moe.gov.sa/*",
  "https://*.sers.sa/*",
] as const;
export type CompanionAllowedHostPermission =
  (typeof COMPANION_ALLOWED_HOST_PERMISSIONS)[number];

export const FORBIDDEN_CREDENTIAL_KEYS = [
  "password",
  "passwd",
  "otp",
  "cookie",
  "cookies",
  "sessioncookie",
  "authorization",
  "nafathcode",
  "access_token",
  "refresh_token",
] as const;
export type ForbiddenCredentialKey = (typeof FORBIDDEN_CREDENTIAL_KEYS)[number];

export const COMPANION_FORBIDDEN_SUBMIT_LABELS_AR = [
  "حفظ",
  "اعتماد",
  "إرسال",
  "ترحيل",
  "تأكيد نهائي",
] as const;

export const COMPANION_PORTAL_LABELS_AR: Readonly<
  Record<CompanionPortal, string>
> = {
  noor: "نظام نور",
  madrasati: "منصة مدرستي",
  hadori: "نظام حضوري",
  faris: "نظام فارس",
};

export const COMPANION_SCOPE_LABELS_AR: Readonly<
  Record<CompanionScope, { titleAr: string; descriptionAr: string }>
> = {
  evidence_capture: {
    titleAr: "التقاط الشواهد المطموسة",
    descriptionAr:
      "التقاط لقطات الشواهد بعد طمس بيانات الطلاب محلياً بـ OffscreenCanvas وربطها بمكتبة الشواهد للمراجعة.",
  },
  kpi_sync: {
    titleAr: "مزامنة المؤشرات الإجمالية",
    descriptionAr:
      "نقل نسب الإنجاز والحضور والمؤشرات التجميعية فقط دون أي أسماء أو أرقام هوية.",
  },
  hadori_waiting: {
    titleAr: "جسر حضوري والانتظار",
    descriptionAr:
      "مقارنة الغياب والتأخر مع استئذانات فارس محلياً وإرسال ملخص مرمّز لتوزيع حصص الانتظار في SCH-TIMING.",
  },
  assisted_prefill: {
    titleAr: "التعبئة المساعدة الآمنة",
    descriptionAr:
      "مساعدة المعلم في تعبئة الحقول بالمطابقة على رقم الهوية مع حفظ الخلايا الفارغة وعدم النقر على «حفظ» أبداً.",
  },
};

export const COMPANION_BROWSER_LABELS_AR: Readonly<
  Record<CompanionBrowserFamily, string>
> = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  orion_ios: "Orion iOS (آيفون / آيباد)",
  safari: "Safari",
};

export const COMPANION_PRIVACY_MODE_LABELS_AR: Readonly<
  Record<CompanionPrivacyMode, { titleAr: string; descriptionAr: string }>
> = {
  aggregates_only: {
    titleAr: "المؤشرات الإجمالية فقط (AGGREGATES_ONLY)",
    descriptionAr:
      "لا تغادر الجهاز سوى الأرقام الإجمالية والصور المطموسة محلياً بدون أي معرّفات فردية.",
  },
  tokenized_local: {
    titleAr: "ترميز محلي آمن (TOKENIZED_LOCAL)",
    descriptionAr:
      "استبدال الهويات محلياً برموز مؤقتة مثل STF-001 قبل الإرسال لربط جداول الانتظار فقط.",
  },
};

export const COMPANION_ACTION_KIND_LABELS_AR: Readonly<
  Record<CompanionActionKind, string>
> = {
  evidence_capture: "التقاط شاهد مطموس",
  kpi_sync: "مزامنة مؤشرات إجمالية",
  hadori_attendance: "جسر حضوري وفارس",
  assisted_prefill_audit: "توثيق تعبئة مساعدة",
  canary_telemetry: "تنبيه قاطع الدائرة (Canary)",
};

export const COMPANION_SYNC_STATUS_LABELS_AR: Readonly<
  Record<CompanionSyncStatus, string>
> = {
  accepted: "مقبول",
  deduplicated: "مكرر (تم تجنّب التكرار)",
  rejected_pii: "مرفوض (رصد بيانات شخصية PII)",
  circuit_breaker_tripped: "قاطع الدائرة مُفعّل",
};

export interface CompanionPolicySummary {
  readonly zeroPortalCredentials: true;
  readonly userTriggeredOnly: true;
  readonly zeroBackgroundScraping: true;
  readonly localPiiRedactionRequired: true;
  readonly executableCodeAllowed: false;
  readonly neverAutoClickSave: true;
  readonly maxTokenTtlDays: typeof COMPANION_MAX_TOKEN_TTL_DAYS;
  readonly allowedHostPermissions: readonly CompanionAllowedHostPermission[];
  readonly track1OfficialExportFallbackAr: string;
}

export const COMPANION_POLICY_SUMMARY: CompanionPolicySummary = {
  zeroPortalCredentials: true,
  userTriggeredOnly: true,
  zeroBackgroundScraping: true,
  localPiiRedactionRequired: true,
  executableCodeAllowed: false,
  neverAutoClickSave: true,
  maxTokenTtlDays: COMPANION_MAX_TOKEN_TTL_DAYS,
  allowedHostPermissions: COMPANION_ALLOWED_HOST_PERMISSIONS,
  track1OfficialExportFallbackAr:
    "عند تغيّر تخطيط أي بوابة وزارية يتوقف الجسر تلقائياً عبر قاطع الدائرة، ويمكنك الاستيراد الفوري عبر المسار الرسمي (ملفات Excel / CSV / PDF المصدرة من نور أو مدرستي أو حضوري).",
};

// ─── Declarative Signed Selector Pack (JSON-Only, Zero Executable Code) ─────

export interface CompanionSelectorAnchorTier {
  readonly tier1SemanticAria: readonly string[];
  readonly tier2ArabicLabelText: readonly string[];
  readonly tier3StructuralCss: readonly string[];
}

export interface CompanionPortalSelectorRule {
  readonly portal: CompanionPortal;
  readonly hostPattern: CompanionAllowedHostPermission;
  readonly minCanaryAnchors: number;
  readonly neverAutoClickSave: true;
  readonly sessionExpiryMarkers: readonly string[];
  readonly forbiddenSubmitLabelsAr: readonly string[];
  readonly anchors: CompanionSelectorAnchorTier;
  readonly piiLabelAnchorsAr: readonly string[];
}

export interface CompanionSelectorPackManifest {
  readonly version: string;
  readonly canaryThreshold: number;
  readonly executableCodeAllowed: false;
  readonly neverAutoClickSave: true;
  readonly updatedAtIso: string;
  readonly portals: Readonly<
    Record<CompanionPortal, CompanionPortalSelectorRule>
  >;
}

export const DEFAULT_SIGNED_SELECTOR_PACK: CompanionSelectorPackManifest = {
  version: "2026.12.1",
  canaryThreshold: 1.0,
  executableCodeAllowed: false,
  neverAutoClickSave: true,
  updatedAtIso: "2026-12-29T00:00:00Z",
  portals: {
    noor: {
      portal: "noor",
      hostPattern: "https://noor.moe.gov.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: [
        "/Login.aspx",
        "iam.gov.sa",
        "login.microsoftonline.com",
      ],
      forbiddenSubmitLabelsAr: COMPANION_FORBIDDEN_SUBMIT_LABELS_AR,
      anchors: {
        tier1SemanticAria: [
          "[role='table']",
          "[aria-label*='الدرجات']",
          "[aria-label*='نور']",
        ],
        tier2ArabicLabelText: [
          "رقم الهوية",
          "السجل المدني",
          "اسم الطالب",
          "الدرجة",
          "المادة",
        ],
        tier3StructuralCss: [
          "table.GridView",
          "table[id*='gv']",
          "input[id*='txtMark']",
        ],
      },
      piiLabelAnchorsAr: [
        "رقم الهوية",
        "السجل المدني",
        "اسم الطالب",
        "رقم الجوال",
        "ولي الأمر",
      ],
    },
    madrasati: {
      portal: "madrasati",
      hostPattern: "https://schools.madrasati.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: [
        "login.microsoftonline.com",
        "/Account/Login",
        "iam.gov.sa",
      ],
      forbiddenSubmitLabelsAr: COMPANION_FORBIDDEN_SUBMIT_LABELS_AR,
      anchors: {
        tier1SemanticAria: [
          "[role='main']",
          "[aria-label*='التقارير']",
          "[aria-label*='الإحصائيات']",
        ],
        tier2ArabicLabelText: [
          "التقرير الإحصائي",
          "نسبة الإنجاز",
          "الدروس الافتراضية",
          "الواجبات",
          "رقم الهوية",
        ],
        tier3StructuralCss: [
          ".dashboard-kpi-card",
          "table.madrasati-report",
          "[data-report-summary]",
        ],
      },
      piiLabelAnchorsAr: [
        "رقم الهوية",
        "السجل المدني",
        "اسم الطالب",
        "البريد الإلكتروني",
      ],
    },
    hadori: {
      portal: "hadori",
      hostPattern: "https://hather-ui.moe.gov.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: [
        "iam.gov.sa",
        "login.microsoftonline.com",
        "/login",
      ],
      forbiddenSubmitLabelsAr: COMPANION_FORBIDDEN_SUBMIT_LABELS_AR,
      anchors: {
        tier1SemanticAria: [
          "[role='table']",
          "[aria-label*='الحضور']",
          "[aria-label*='حضوري']",
        ],
        tier2ArabicLabelText: [
          "رقم الهوية",
          "السجل المدني",
          "الحضور والانصراف",
          "التأخر",
          "الغياب",
        ],
        tier3StructuralCss: [
          "table[data-hadori-attendance]",
          ".attendance-grid",
          ".hadori-summary-bar",
        ],
      },
      piiLabelAnchorsAr: [
        "رقم الهوية",
        "السجل المدني",
        "اسم الموظف",
        "رقم الجوال",
      ],
    },
    faris: {
      portal: "faris",
      hostPattern: "https://sshr.moe.gov.sa/*",
      minCanaryAnchors: 3,
      neverAutoClickSave: true,
      sessionExpiryMarkers: [
        "iam.gov.sa",
        "/OA_HTML/AppsLocalLogin.jsp",
        "login.microsoftonline.com",
      ],
      forbiddenSubmitLabelsAr: COMPANION_FORBIDDEN_SUBMIT_LABELS_AR,
      anchors: {
        tier1SemanticAria: [
          "[role='table']",
          "[aria-label*='الاستئذان']",
          "[aria-label*='الإجازات']",
        ],
        tier2ArabicLabelText: [
          "السجل المدني",
          "رقم الهوية",
          "الاستئذانات",
          "الإجازات المعتمدة",
          "حالة الطلب",
        ],
        tier3StructuralCss: [
          "table.x1h",
          "table[id*='LeaveTbl']",
          ".faris-permissions-table",
        ],
      },
      piiLabelAnchorsAr: [
        "السجل المدني",
        "رقم الهوية",
        "اسم الموظف",
        "الآيبان",
      ],
    },
  },
};

// ─── Forbidden Credential Field Scanner ─────────────────────────────────────

const FORBIDDEN_CREDENTIAL_KEY_SET: ReadonlySet<string> = new Set(
  FORBIDDEN_CREDENTIAL_KEYS.map(key => key.toLowerCase()),
);

function normalizeKeyForCredentialCheck(rawKey: string): string {
  return rawKey.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function normalizeCompactKeyForCredentialCheck(rawKey: string): string {
  return rawKey.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

const FORBIDDEN_CREDENTIAL_COMPACT_SET: ReadonlySet<string> = new Set(
  FORBIDDEN_CREDENTIAL_KEYS.map(key =>
    key.toLowerCase().replace(/[\s_-]+/g, ""),
  ),
);

/**
 * Recursively inspects any JSON-like payload and returns offending forbidden
 * credential key names (NEVER values). Depth-capped and cycle-safe.
 */
export function findForbiddenCredentialKeys(
  obj: unknown,
  maxDepth = 12,
): string[] {
  const found = new Set<string>();
  const visited = new WeakSet<object>();

  function walk(node: unknown, depth: number): void {
    if (depth > maxDepth || node === null || typeof node !== "object") {
      return;
    }
    if (visited.has(node)) {
      return;
    }
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }

    for (const [key, value] of Object.entries(node)) {
      const normalized = normalizeKeyForCredentialCheck(key);
      const compact = normalizeCompactKeyForCredentialCheck(key);
      if (
        FORBIDDEN_CREDENTIAL_KEY_SET.has(normalized) ||
        FORBIDDEN_CREDENTIAL_COMPACT_SET.has(compact)
      ) {
        found.add(key);
      }
      walk(value, depth + 1);
    }
  }

  walk(obj, 0);
  return Array.from(found);
}

export function containsForbiddenCredentialFields(obj: unknown): boolean {
  return findForbiddenCredentialKeys(obj).length > 0;
}

// ─── Saudi PII Payload Firewall Scanner ─────────────────────────────────────

const FORBIDDEN_PII_KEY_NAMES: ReadonlySet<string> = new Set([
  "studentname",
  "student_name",
  "studentfullname",
  "student_full_name",
  "nationalid",
  "national_id",
  "iqamaid",
  "iqama_id",
  "civilid",
  "civil_id",
  "guardianphone",
  "guardian_phone",
  "mobile",
  "phonenumber",
  "phone_number",
  "iban",
  "اسم الطالب",
  "اسم_الطالب",
  "رقم الهوية",
  "رقم_الهوية",
  "السجل المدني",
  "السجل_المدني",
  "رقم الجوال",
  "اسم ولي الأمر",
]);

const SKIP_PII_VALUE_SCAN_KEYS: ReadonlySet<string> = new Set([
  "idempotencyKey",
  "idempotency_key",
  "imageDataUrl",
  "signatureHex",
]);

function shouldSkipTopLevelPiiValueScan(
  depth: number,
  currentKey: string | undefined,
  value: string,
): boolean {
  if (depth !== 1 || !currentKey || !SKIP_PII_VALUE_SCAN_KEYS.has(currentKey)) {
    return false;
  }
  if (currentKey === "imageDataUrl") {
    return value.startsWith("data:image/");
  }
  if (currentKey === "signatureHex") {
    return /^[a-f0-9]{64}$/i.test(value.trim());
  }
  // idempotencyKey / idempotency_key at top-level only (no spaces or emails)
  return !/\s/.test(value) && !value.includes("@");
}

const SAUDI_ID_REGEX =
  /(?<![0-9\u0660-\u0669])[0-9\u0660-\u0669]{10}(?![0-9\u0660-\u0669])/g;
const SAUDI_ID_SEPARATED_REGEX =
  /(?<![0-9\u0660-\u0669])[12\u0661\u0662](?:[-\s]?[0-9\u0660-\u0669]){9}(?![0-9\u0660-\u0669:])/g;
const SAUDI_MOBILE_REGEX =
  /(?:(?:\+|00)?(?:966|\u0669\u0666\u0666)[-\s]?|(?<![0-9\u0660-\u0669])[0\u0660][-\s]?)[5\u0665](?:[-\s]?[0-9\u0660-\u0669]){8}(?![0-9\u0660-\u0669])/g;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SAUDI_IBAN_REGEX = /\bSA[0-9]{2}(?:[\s-]?[0-9A-Z]{4}){5}\b/gi;

export interface CompanionPiiScanResult {
  readonly detected: boolean;
  readonly count: number;
  readonly reasons: readonly string[];
}

/**
 * Scans an object or string payload for unredacted Saudi PII (10-digit National/Iqama IDs
 * in Western or Arabic-Indic numerals, Saudi mobile numbers, email addresses, Saudi IBANs,
 * or student-name / identity field keys).
 */
export function scanPayloadForUnredactedSaudiPii(
  payload: unknown,
  maxDepth = 12,
): CompanionPiiScanResult {
  const reasons = new Set<string>();
  let count = 0;
  const visited = new WeakSet<object>();

  function scanString(text: string): void {
    const idMatches = text.match(SAUDI_ID_REGEX);
    if (idMatches && idMatches.length > 0) {
      reasons.add("saudi_national_or_iqama_id");
      count += idMatches.length;
    }
    const sepIdMatches = text.match(SAUDI_ID_SEPARATED_REGEX);
    if (sepIdMatches && sepIdMatches.length > 0) {
      reasons.add("saudi_national_or_iqama_id_separated");
      count += sepIdMatches.length;
    }
    const mobileMatches = text.match(SAUDI_MOBILE_REGEX);
    if (mobileMatches && mobileMatches.length > 0) {
      reasons.add("saudi_mobile_number");
      count += mobileMatches.length;
    }
    const emailMatches = text.match(EMAIL_REGEX);
    if (emailMatches && emailMatches.length > 0) {
      reasons.add("email_address");
      count += emailMatches.length;
    }
    const ibanMatches = text.match(SAUDI_IBAN_REGEX);
    if (ibanMatches && ibanMatches.length > 0) {
      reasons.add("saudi_iban");
      count += ibanMatches.length;
    }
  }

  function walk(node: unknown, depth: number, currentKey?: string): void {
    if (depth > maxDepth || node === null || node === undefined) {
      return;
    }
    if (typeof node === "string") {
      if (shouldSkipTopLevelPiiValueScan(depth, currentKey, node)) {
        return;
      }
      scanString(node);
      return;
    }
    if (typeof node === "number") {
      if (
        depth === 1 &&
        currentKey &&
        (currentKey === "idempotencyKey" || currentKey === "idempotency_key")
      ) {
        return;
      }
      if (Number.isInteger(node) && node >= 1_000_000_000 && node <= 9_999_999_999) {
        reasons.add("saudi_national_or_iqama_id");
        count += 1;
      }
      return;
    }
    if (typeof node !== "object") {
      return;
    }
    if (visited.has(node)) {
      return;
    }
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1, currentKey);
      }
      return;
    }

    for (const [key, value] of Object.entries(node)) {
      const loweredKey = key.trim().toLowerCase();
      if (
        FORBIDDEN_PII_KEY_NAMES.has(loweredKey) ||
        FORBIDDEN_PII_KEY_NAMES.has(key.trim())
      ) {
        reasons.add(`forbidden_pii_key:${key.trim()}`);
        count += 1;
      }
      walk(value, depth + 1, key);
    }
  }

  walk(payload, 0);
  return {
    detected: count > 0,
    count,
    reasons: Array.from(reasons),
  };
}

// ─── DTOs ───────────────────────────────────────────────────────────────────

export interface CompanionDeviceTokenDto {
  readonly id: number;
  readonly userId: number;
  readonly organizationId: number | null;
  readonly deviceLabelAr: string;
  readonly browserFamily: CompanionBrowserFamily;
  readonly tokenPrefix: string;
  readonly scopes: readonly CompanionScope[];
  readonly privacyMode: CompanionPrivacyMode;
  readonly lastUsedAt: string | null;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface CompanionIssuedTokenDto {
  readonly token: CompanionDeviceTokenDto;
  readonly plainToken: string;
  readonly warningAr: string;
}

export type CompanionPayloadSummary = Readonly<
  Record<string, string | number | boolean | null | readonly string[]>
>;

export interface CompanionSyncLogDto {
  readonly id: number;
  readonly tokenId: number | null;
  readonly userId: number;
  readonly organizationId: number | null;
  readonly portal: CompanionPortal;
  readonly actionKind: CompanionActionKind;
  readonly schoolMinistryCode: string | null;
  readonly itemCount: number;
  readonly piiRedactedCount: number;
  readonly evidenceAssetId: number | null;
  readonly idempotencyKey: string;
  readonly status: CompanionSyncStatus;
  readonly summaryAr: string;
  readonly payloadSummary: CompanionPayloadSummary;
  readonly createdAt: string;
}

export interface CompanionSelectorPackDto {
  readonly id: number;
  readonly version: string;
  readonly manifest: CompanionSelectorPackManifest;
  readonly signatureHex: string;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface CompanionOverviewStatsDto {
  readonly activeTokensCount: number;
  readonly revokedTokensCount: number;
  readonly totalSyncCount: number;
  readonly evidenceCapturedCount: number;
  readonly piiRejectedCount: number;
  readonly circuitBreakerTripsCount: number;
  readonly totalRedactedPiiItems: number;
}

export interface CompanionOverviewDto {
  readonly policy: CompanionPolicySummary;
  readonly selectorPack: CompanionSelectorPackDto;
  readonly stats: CompanionOverviewStatsDto;
  readonly tokens: readonly CompanionDeviceTokenDto[];
  readonly recentLogs: readonly CompanionSyncLogDto[];
}

// ─── HTTP Endpoint Payloads (`/api/companion/*`) ────────────────────────────

export interface CompanionStatusResponseDto {
  readonly ok: true;
  readonly token: CompanionDeviceTokenDto;
  readonly selectorPackVersion: string;
  readonly serverTimeIso: string;
  readonly policy: CompanionPolicySummary;
}

export interface CompanionEvidenceCaptureRequestDto {
  readonly portal: CompanionPortal;
  readonly idempotencyKey: string;
  readonly titleAr: string;
  readonly imageDataUrl: string;
  readonly piiRedactedConfirmed: true;
  readonly piiRedactedCount?: number;
  readonly schoolMinistryCode?: string | null;
  readonly standardKeys?: readonly string[];
  readonly notesAr?: string;
}

export interface CompanionEvidenceCaptureResponseDto {
  readonly ok: true;
  readonly assetId: number;
  readonly logId: number;
  readonly deduplicated: boolean;
  readonly verificationStatus: "pending_review";
  readonly linkedStandardKeys: readonly string[];
}

export interface CompanionKpiSyncRequestDto {
  readonly portal: CompanionPortal;
  readonly idempotencyKey: string;
  readonly schoolMinistryCode?: string | null;
  readonly periodLabelAr?: string;
  readonly metrics: Readonly<Record<string, number | string | boolean>>;
  readonly itemCount?: number;
  readonly piiRedactedCount?: number;
  readonly summaryAr?: string;
}

export interface CompanionMaskedStaffAbsenceDto {
  readonly staffRef: string;
  readonly status: "absent" | "late" | "excused_permission";
  readonly lateMinutes?: number;
  readonly permissionRef?: string | null;
}

export interface CompanionHadoriSyncRequestDto {
  readonly portal?: "hadori" | "faris";
  readonly idempotencyKey: string;
  readonly schoolMinistryCode?: string | null;
  readonly dateIso?: string;
  readonly absentCount: number;
  readonly lateCount: number;
  readonly approvedPermissionsCount: number;
  readonly waitingSlotsSuggested: number;
  readonly maskedStaffRefs?: readonly CompanionMaskedStaffAbsenceDto[];
  readonly piiRedactedCount?: number;
  readonly summaryAr?: string;
}

export interface CompanionPrefillAuditRequestDto {
  readonly portal: CompanionPortal;
  readonly idempotencyKey: string;
  readonly schoolMinistryCode?: string | null;
  readonly neverAutoClickSave: true;
  readonly humanConfirmed: true;
  readonly matchedCount: number;
  readonly unmatchedCount: number;
  readonly blankCellsSkipped: number;
  readonly maxScoreMismatchCount?: number;
  readonly summaryAr?: string;
}

export interface CompanionCanaryAlertRequestDto {
  readonly portal: CompanionPortal;
  readonly idempotencyKey: string;
  readonly selectorPackVersion: string;
  readonly canaryScore: number;
  readonly failedAnchors: readonly string[];
  readonly schoolMinistryCode?: string | null;
  readonly pagePath?: string;
  readonly summaryAr?: string;
}

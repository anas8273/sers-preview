/**
 * Canonical shared evidence validation & coverage engine (R7.2 — P1.1, F01, K01, A05, A06, A59).
 * Enforced identically across client UI, server mutations, export pipeline, and admin dashboards
 * so direct API calls or legacy sync can NEVER bypass semantic evidence lifecycle rules.
 */

import { OFFICIAL_MOE_ED2_MODELS_LIST } from "./teacher-performance-model";

export type CanonicalEvidenceState =
  | "idea"
  | "draft"
  | "supporting_material"
  | "self_declaration"
  | "pending_verification"
  | "verified_execution"
  | "ready_to_submit"
  | "submitted"
  | "returned"
  | "accepted"
  | "withdrawn";

export const CANONICAL_EVIDENCE_STATE_META: Readonly<
  Record<
    CanonicalEvidenceState,
    {
      labelAr: string;
      tone: "neutral" | "info" | "warn" | "danger" | "success";
      countsAsExecutionReadiness: boolean;
    }
  >
> = {
  idea: {
    labelAr: "فكرة / خطة مستقبلية",
    tone: "neutral",
    countsAsExecutionReadiness: false,
  },
  draft: {
    labelAr: "مسودة غير مكتملة",
    tone: "warn",
    countsAsExecutionReadiness: false,
  },
  supporting_material: {
    labelAr: "مادة مساندة (قبل التطبيق)",
    tone: "info",
    countsAsExecutionReadiness: false,
  },
  self_declaration: {
    labelAr: "تصريح ذاتي بلا مصدر مستقل",
    tone: "warn",
    countsAsExecutionReadiness: false,
  },
  pending_verification: {
    labelAr: "بانتظار التحقق البشري",
    tone: "warn",
    countsAsExecutionReadiness: false,
  },
  verified_execution: {
    labelAr: "تنفيذ موثّق",
    tone: "success",
    countsAsExecutionReadiness: true,
  },
  ready_to_submit: {
    labelAr: "جاهز للعرض والتقديم",
    tone: "success",
    countsAsExecutionReadiness: true,
  },
  submitted: {
    labelAr: "مُقدّم للمراجعة",
    tone: "info",
    countsAsExecutionReadiness: true,
  },
  returned: {
    labelAr: "أُعيد للتعديل",
    tone: "danger",
    countsAsExecutionReadiness: false,
  },
  accepted: {
    labelAr: "معتمد داخليًا",
    tone: "success",
    countsAsExecutionReadiness: true,
  },
  withdrawn: {
    labelAr: "مسحوب / ملغى",
    tone: "danger",
    countsAsExecutionReadiness: false,
  },
};

export type PortfolioEvidenceMultiLink = {
  criterionId: string;
  subEvidenceId?: string;
  rationale: string;
  role?: "execution_proof" | "supporting_material" | "impact_measurement";
  confirmedByUser: boolean;
};

export type PortfolioEvidence = {
  id?: string;
  type?: string;
  text?: string;
  formData?: Record<string, string>;
  link?: string;
  fileData?: string | null;
  fileName?: string | null;
  uploadedUrl?: string;
  storageKey?: string | null;
  contentSha256?: string | null;
  sourceWorkId?: number | null;
  artifactOrigin?:
    | "owned_upload"
    | "platform_work"
    | "redacted_derivative"
    | "external_link"
    | "self_note";
  hasRedactedDerivative?: boolean;
  originalPreserved?: boolean;
  criterionTitle?: string | null;
  materialRole?: "execution_proof" | "supporting_material" | "impact_measurement";
  countsAsExecutionProof?: boolean;
  applied?: boolean;
  status?: string;
  lifecycleStatus?: string;
  selfDescriptionOnly?: boolean;
  executionDate?: string | null;
  plannedDate?: string | null;
  internalApprovalDecision?: "approved" | "returned" | "pending";
  verificationStatus?: "pending_review" | "verified" | "rejected_relevance" | string;
  serverAssetId?: number;
  assetVersion?: number | null;
  approvedVersion?: number | null;
  reviewerNote?: string | null;
  reviewerName?: string | null;
  verifiedAt?: string | null;
  multiCriterionLinks?: PortfolioEvidenceMultiLink[];
};

/**
 * A06: Metadata-only fields (title, date, field name, header labels) NEVER alone
 * constitute substantive execution evidence or trigger "جاهز للعرض".
 */
export const METADATA_ONLY_FORM_KEYS: ReadonlySet<string> = new Set([
  "title",
  "report_title",
  "worksheet_title",
  "date",
  "executiondate",
  "execution_date",
  "fieldname",
  "field_name",
  "label",
  "criteriontitle",
  "criterion_title",
  "schoolname",
  "school_name",
  "teachername",
  "teacher_name",
  "subject",
  "grade",
  "header",
  "name",
]);

const DATE_ONLY_PATTERN =
  /^\s*(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|[٠-٩]{4}[-/][٠-٩]{1,2}[-/][٠-٩]{1,2}|[٠-٩]{1,2}[-/][٠-٩]{1,2}[-/][٠-٩]{2,4})\s*$/;

const WITHDRAWN_OR_BLOCKED_STATUSES = new Set([
  "withdrawn",
  "revoked",
  "blocked",
  "rejected",
  "rejected_relevance",
  "returned",
  "deleted",
  "cancelled",
  "canceled",
]);

const NON_EXECUTION_STATUSES = new Set([
  "idea",
  "draft",
  "supporting",
  "supporting_material",
  "blank_worksheet",
  "unapplied",
  "template_only",
  "self_declaration",
  "pending_verification",
  "withdrawn",
  "revoked",
  "blocked",
  "rejected",
  "rejected_relevance",
  "returned",
  "deleted",
]);

/**
 * RFC 2606 / RFC 6761 reserved invalid/test/example TLDs & hostnames
 * that cannot represent reachable, verifiable evidence artifacts.
 */
const RESERVED_INVALID_TLDS = [
  ".invalid",
  ".test",
  ".example",
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".arpa",
];

const RESERVED_UNREACHABLE_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
]);

function isPrivateOrLoopbackIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (clean === "::1" || clean === "::" || clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (!ipv4) return false;
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export type EvidenceUrlValidationResult =
  | { valid: true; normalizedUrl: string }
  | { valid: false; reasonCode: string; reasonAr: string };

/**
 * F01: Strict, general URL syntax & reachability validator shared across client and server.
 * Rejects malformed URLs, credentials-in-URL, single-label hosts, loopback/private IPs,
 * and RFC 2606/6761 unreachable technical TLDs (such as *.invalid, *.test, *.localhost, *.local).
 * NOTE (P1.1): Does NOT solve evidence validity via a domain blocklist or blanket URL blocking;
 * valid external URLs may be saved as references/drafts while semantic lifecycle validation
 * prevents unverified external links from counting as verified execution readiness.
 */
export function validateEvidenceUrl(rawUrl: unknown): EvidenceUrlValidationResult {
  if (typeof rawUrl !== "string") {
    return { valid: false, reasonCode: "missing_url", reasonAr: "الرابط فارغ أو غير نصي." };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\s]/.test(trimmed)) {
    return { valid: false, reasonCode: "malformed_url", reasonAr: "صيغة الرابط غير صالحة أو تحتوي على مسافات." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reasonCode: "malformed_url", reasonAr: "الرابط غير صالح؛ يجب أن يبدأ بـ https:// أو http://." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, reasonCode: "unsupported_protocol", reasonAr: "يُسمح فقط بروابط https:// أو http://." };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reasonCode: "credentials_in_url", reasonAr: "لا يُسمح بتضمين بيانات دخول داخل الرابط." };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".")) {
    return { valid: false, reasonCode: "invalid_host", reasonAr: "اسم النطاق في الرابط غير مكتمل أو محلي غير قابل للوصول." };
  }
  if (RESERVED_UNREACHABLE_HOSTS.has(host)) {
    return { valid: false, reasonCode: "reserved_unreachable_host", reasonAr: "الرابط يشير إلى مضيف محلي غير قابل للوصول ولا يصلح كدليل تنفيذ." };
  }
  if (RESERVED_INVALID_TLDS.some(tld => host.endsWith(tld))) {
    return { valid: false, reasonCode: "reserved_invalid_tld", reasonAr: "الرابط ينتهي بنطاق غير صالح أو غير قابل للوصول (مثل .invalid أو .local) ولا يُحتسب دليل تنفيذ." };
  }
  if (isPrivateOrLoopbackIp(host)) {
    return { valid: false, reasonCode: "private_or_loopback_ip", reasonAr: "لا يُقبل عنوان IP محلي أو داخلي كرابط شاهد دائم." };
  }
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  if (tld.length < 2 || !/^[a-z0-9-]+$/i.test(tld) || labels.some(l => !l || l.startsWith("-") || l.endsWith("-"))) {
    return { valid: false, reasonCode: "invalid_hostname_syntax", reasonAr: "بنية اسم النطاق في الرابط غير صالحة." };
  }

  return { valid: true, normalizedUrl: parsed.href };
}

export function getValidatedEvidenceRemoteUrl(evidence: {
  type?: string;
  link?: string;
  uploadedUrl?: string;
}): string | null {
  const candidates =
    evidence.type === "link"
      ? [evidence.link, evidence.uploadedUrl]
      : [evidence.uploadedUrl, evidence.link];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const res = validateEvidenceUrl(candidate);
    if (res.valid) return res.normalizedUrl;
  }
  return null;
}

export function isDateOnlyString(value: string): boolean {
  return DATE_ONLY_PATTERN.test(value.trim());
}

export const EVIDENCE_RIYADH_TIMEZONE = "Asia/Riyadh" as const;
const EVIDENCE_RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

export function normalizeArabicIndicDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Returns today's YYYY-MM-DD in Asia/Riyadh (permanent UTC+3, no DST).
 */
export function getRiyadhTodayIso(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + EVIDENCE_RIYADH_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export type StrictCalendarDateParseResult =
  | { valid: true; year: number; month: number; day: number; iso: string }
  | {
      valid: false;
      reasonCode: "empty_date" | "invalid_date_format" | "impossible_calendar_date";
      reasonAr: string;
    };

/**
 * R74-E09: Strict Gregorian ISO calendar date parser (YYYY-MM-DD).
 * Rejects empty strings, non-date text ("not-a-date"), SQL tails, impossible dates
 * ("2026-02-31", "2026-02-29" on non-leap years), and silent JS Date rollovers.
 */
export function parseStrictIsoCalendarDate(
  dateStr: string | null | undefined,
): StrictCalendarDateParseResult {
  if (typeof dateStr !== "string" || !dateStr.trim()) {
    return {
      valid: false,
      reasonCode: "empty_date",
      reasonAr: "يلزم إدخال تاريخ صالح بصيغة YYYY-MM-DD.",
    };
  }
  const trimmed = dateStr.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!m) {
    return {
      valid: false,
      reasonCode: "invalid_date_format",
      reasonAr: "صيغة التاريخ غير صالحة؛ يجب استخدام الصيغة القياسية YYYY-MM-DD.",
    };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) {
    return {
      valid: false,
      reasonCode: "impossible_calendar_date",
      reasonAr: "التاريخ المدخل غير موجود في التقويم الميلادي.",
    };
  }
  const daysInMonth = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const maxDay = daysInMonth[month - 1]!;
  if (day > maxDay) {
    return {
      valid: false,
      reasonCode: "impossible_calendar_date",
      reasonAr: `التاريخ (${trimmed}) غير صالح تقويميًا؛ شهر ${month} في عام ${year} لا يحتوي على يوم ${day}.`,
    };
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(probe.getTime()) ||
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return {
      valid: false,
      reasonCode: "impossible_calendar_date",
      reasonAr: `التاريخ (${trimmed}) غير صالح في التقويم.`,
    };
  }
  return { valid: true, year, month, day, iso: trimmed };
}

export function isValidIsoCalendarDate(dateStr: string | null | undefined): boolean {
  return parseStrictIsoCalendarDate(dateStr).valid;
}

export function isFutureIsoDateString(dateStr: string | null | undefined, now: Date = new Date()): boolean {
  const parsed = parseStrictIsoCalendarDate(dateStr);
  if (!parsed.valid) return false;
  return parsed.iso > getRiyadhTodayIso(now);
}

export interface HijriDateConversion {
  year: number;
  month: number;
  day: number;
  hijriIso: string;
  hijriAr: string;
}

export function formatGregorianToHijriRiyadh(isoDate: string): HijriDateConversion | null {
  const parsed = parseStrictIsoCalendarDate(isoDate);
  if (!parsed.valid) return null;
  try {
    // 12:00 UTC = 15:00 Asia/Riyadh — safely mid-day in Riyadh with zero midnight boundary drift
    const probe = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));
    const numFmt = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", {
      timeZone: EVIDENCE_RIYADH_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = numFmt.formatToParts(probe);
    const y = Number(parts.find(p => p.type === "year")?.value);
    const m = Number(parts.find(p => p.type === "month")?.value);
    const d = Number(parts.find(p => p.type === "day")?.value);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    const arFmt = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", {
      timeZone: EVIDENCE_RIYADH_TIMEZONE,
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    return {
      year: y,
      month: m,
      day: d,
      hijriIso: `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      hijriAr: arFmt.format(probe),
    };
  } catch {
    return null;
  }
}

export type HijriToGregorianResult =
  | { valid: true; gregorianIso: string; hijriIso: string; hijriAr: string }
  | { valid: false; reasonCode: "invalid_hijri_format" | "impossible_hijri_date"; reasonAr: string };

/**
 * R74-E09: Converts an Umm al-Qura Hijri date (e.g. "1448-04-04" or "١٤٤٨/٠٤/٠٤هـ")
 * to an exact validated Gregorian YYYY-MM-DD in Asia/Riyadh, rejecting impossible Hijri dates.
 */
export function convertHijriToGregorianIso(hijriDateStr: string): HijriToGregorianResult {
  if (typeof hijriDateStr !== "string" || !hijriDateStr.trim()) {
    return {
      valid: false,
      reasonCode: "invalid_hijri_format",
      reasonAr: "التاريخ الهجري فارغ أو غير صالح.",
    };
  }
  const normalized = normalizeArabicIndicDigits(hijriDateStr)
    .replace(/هـ|ه/g, "")
    .trim();
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(normalized);
  if (!match) {
    return {
      valid: false,
      reasonCode: "invalid_hijri_format",
      reasonAr: "صيغة التاريخ الهجري غير صالحة؛ استخدم YYYY-MM-DD مثل 1448-04-04.",
    };
  }
  const hy = Number(match[1]);
  const hm = Number(match[2]);
  const hd = Number(match[3]);
  if (hy < 1350 || hy > 1550 || hm < 1 || hm > 12 || hd < 1 || hd > 30) {
    return {
      valid: false,
      reasonCode: "impossible_hijri_date",
      reasonAr: "التاريخ الهجري المدخل غير موجود في تقويم أم القرى.",
    };
  }

  // Approximate Gregorian anchor from Hijri astronomical epoch then verify exact Intl Umm al-Qura match
  const approxDays = Math.floor((hy - 1) * 354.36667 + (hm - 1) * 29.53059 + hd);
  const hijriEpochUtcMs = Date.UTC(622, 6, 16, 12, 0, 0);
  const anchorMs = hijriEpochUtcMs + approxDays * 86_400_000;

  for (let delta = -40; delta <= 40; delta += 1) {
    const candidate = new Date(anchorMs + delta * 86_400_000);
    const iso = `${candidate.getUTCFullYear()}-${String(candidate.getUTCMonth() + 1).padStart(2, "0")}-${String(candidate.getUTCDate()).padStart(2, "0")}`;
    const hijri = formatGregorianToHijriRiyadh(iso);
    if (hijri && hijri.year === hy && hijri.month === hm && hijri.day === hd) {
      return {
        valid: true,
        gregorianIso: iso,
        hijriIso: hijri.hijriIso,
        hijriAr: hijri.hijriAr,
      };
    }
  }

  return {
    valid: false,
    reasonCode: "impossible_hijri_date",
    reasonAr: `التاريخ الهجري (${hy}-${String(hm).padStart(2, "0")}-${String(hd).padStart(2, "0")}) غير صالح في تقويم أم القرى.`,
  };
}

export type EvidenceDateValidationResult =
  | {
      valid: true;
      normalizedIso: string;
      riyadhToday: string;
      isToday: boolean;
      isFuture: boolean;
      hijri: HijriDateConversion | null;
    }
  | {
      valid: false;
      reasonCode: "empty_date" | "invalid_date_format" | "impossible_calendar_date" | "future_execution_date";
      reasonAr: string;
      normalizedIso: string | null;
      riyadhToday: string;
      isToday: false;
      isFuture: boolean;
    };

/**
 * R74-E09: Canonical date validator shared by client, server, and exports.
 * - `mode: "execution"` (default): accepts today (in Asia/Riyadh) and past valid calendar dates;
 *   rejects empty, malformed, impossible (e.g., 2026-02-31, 2026-02-29), and future dates.
 * - `mode: "planning"`: allows future valid calendar dates; still rejects impossible/malformed dates.
 */
export function validateEvidenceDate(
  dateStr: string | null | undefined,
  options: { mode?: "execution" | "planning"; now?: Date } = {},
): EvidenceDateValidationResult {
  const mode = options.mode ?? "execution";
  const riyadhToday = getRiyadhTodayIso(options.now);
  const parsed = parseStrictIsoCalendarDate(dateStr);
  if (!parsed.valid) {
    return {
      valid: false,
      reasonCode: parsed.reasonCode,
      reasonAr: parsed.reasonAr,
      normalizedIso: null,
      riyadhToday,
      isToday: false,
      isFuture: false,
    };
  }
  const isFuture = parsed.iso > riyadhToday;
  const isToday = parsed.iso === riyadhToday;
  if (mode === "execution" && isFuture) {
    return {
      valid: false,
      reasonCode: "future_execution_date",
      reasonAr:
        "تاريخ التنفيذ الفعلي لا يمكن أن يكون في المستقبل (بتوقيت الرياض)؛ يُسمح بالتواريخ المستقبلية في التخطيط فقط.",
      normalizedIso: parsed.iso,
      riyadhToday,
      isToday: false,
      isFuture: true,
    };
  }
  return {
    valid: true,
    normalizedIso: parsed.iso,
    riyadhToday,
    isToday,
    isFuture,
    hijri: formatGregorianToHijriRiyadh(parsed.iso),
  };
}

/**
 * General Arabic & English future-intent / unexecuted-plan detector (F01 / A06 / A60).
 * A proposed plan or future intention MUST stay idea/supporting_material, NEVER execution proof.
 */
const FUTURE_INTENT_PATTERNS: readonly RegExp[] = [
  /(?:^|\s)(?:و)?س(?:أ|ا|ن|ي|ت)(?:تم|نفذ|قوم|طبق|أعد|اعد|قدم|عمل|بدأ|ابدا|ننفذ|نقوم|نطبق|يعقد|تعقد|نعقد|أعقد|اعقد|يقام|تقام|نقيم|أقيم|اقيم)/,
  /(?:^|\s)(?:و)?س(?:يتم|تتم|نبدأ|أبدأ|ابدا|يبدأ|تبدأ)\s+/,
  /(?:^|\s)سوف\s+(?:أ|ا|ن|ي|ت)/,
  /خطة\s+مقترحة/,
  /(?:مقترح|مسود[ةه]|تصور|مشروع)\s+(?:أولي|اولي|أولية|اولية|مبدئي|مبدئية|للمستقبل|مستقبلي|مستقبلية)/,
  /مقترح(?:ة)?\s+(?:للتنفيذ|للتطبيق|للإعداد|للاعداد|للفصل|للأسبوع|للاسبوع|للعام)/,
  /(?:للتنفيذ|للتطبيق|سأنفذها|سأنفذه|سننفذها|سننفذه)\s+لاحق[اًا]/,
  /(?:^|\s)لاحق[اًا](?:\s|$|[.!،؟])/,
  /(?:قيد|جاري|جار[ٍي]?|يجري)\s+(?:التخطيط|الإعداد|الاعداد|التجهيز|التحضير|التنسيق|الدراسة|العمل\s+على\s+(?:إعداد|اعداد|تجهيز|تخطيط))/,
  /(?:نستعد|أستعد|استعد|نجهز|أجهز|اجهز|نحضر|أحضر|احضر|يتم\s+(?:الإعداد|الاعداد|التجهيز|التحضير|التخطيط))\s+(?:ل|لتنفيذ|لتطبيق)/,
  /(?:الأسبوع|الاسبوع|الشهر|الفصل|الفصل\s+الدراسي|الترم|العام|العام\s+الدراسي)\s+(?:القادم|المقبل|الجاي)/,
  /(?:مجدول(?:ة)?|مخطط(?:ة)?|مقرر(?:ة)?)\s+(?:للتنفيذ|للتطبيق|للفصل|للأسبوع|للاسبوع|للشهر|للعام|في\s+(?:الأسبوع|الاسبوع|الفصل|الشهر|العام)|الأسبوع|الاسبوع|الفصل|الشهر|العام|لاحق|مستقبل|القادم|المقبل)/,
  /(?:الورشة|النشاط|البرنامج|الدرس|التنفيذ|التطبيق|المبادرة|الحصة|الاجتماع|اللقاء|الزيارة)\s+(?:مجدول|مجدولة)/,
  /(?:في\s+انتظار|بانتظار)\s+(?:التنفيذ|التطبيق|البدء)/,
  /لم\s+(?:يبدأ|يبدا|تبدأ|تبدا|ينفذ|يطبق|تنفذ|تطبق|يتم\s+(?:التنفيذ|التطبيق))/,
  /قبل\s+(?:التنفيذ|التطبيق|البدء)/,
  /خطة\s+مستقبلية/,
  /(?:^|\s)(?:مستقبل[اًا]|في\s+المستقبل)(?:\s|$|[.!،؟])/,
  /(?:^|\s)(?:أنوي|انوي|ننوي|أعتزم|اعتزم|نعتزم)\s+/,
  /\b(?:will\s+(?:be\s+)?(?:implement|execute|apply|conduct|run|hold|deliver|launch|start|present)|going\s+to\s+(?:implement|execute|apply|conduct|run|hold)|plan(?:ned|ning)?\s+(?:to|for)\s+(?:implement|execute|apply|next|upcoming)|proposed\s+(?:plan|activity|workshop|lesson|initiative|program)|preliminary\s+(?:proposal|plan|draft|outline)|initial\s+(?:proposal|draft)|prepar(?:ing|ation)\s+(?:for|to)|getting\s+ready\s+(?:for|to)|scheduled\s+(?:for|to)|upcoming\s+(?:week|month|semester|term|workshop|activity|lesson|session|event|program)|next\s+(?:week|month|semester|term|year)|not\s+yet\s+(?:applied|executed|implemented|conducted|started|delivered)|to\s+be\s+(?:executed|implemented|applied|conducted|held|scheduled|delivered)|pending\s+(?:execution|implementation|application)|under\s+(?:preparation|planning))\b/i,
];

export function isFutureIntentOrPlanText(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const normalized = value
    .normalize("NFKC")
    .replace(ARABIC_TATWEEL_RE, "")
    .replace(ARABIC_DIACRITICS_RE, "")
    .trim()
    .replace(/\s+/g, " ");
  if (!normalized) return false;
  return FUTURE_INTENT_PATTERNS.some(pattern => pattern.test(normalized));
}

/**
 * F01 / A06: Substantive text check.
 * Rejects empty strings, date-only strings, punctuation/symbol-only strings (e.g. '?', '؟', '...'),
 * and ultra-short non-substantive placeholders (< 5 letter characters).
 */
export function isOwnedRelativeStoragePath(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^\/(?:api\/(?:storage|uploads|assets|files)\/|uploads\/|storage\/)[^\s]+$/i.test(trimmed);
}

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_TATWEEL_RE = /\u0640/g;

export function normalizeArabicForTitleMatch(value: string): string {
  return value
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(ARABIC_TATWEEL_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\u0621-\u064AA-Za-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const OFFICIAL_CRITERION_TITLE_SET: ReadonlySet<string> = new Set(
  OFFICIAL_MOE_ED2_MODELS_LIST.flatMap(model =>
    model.criteria.map(c => normalizeArabicForTitleMatch(c.titleAr)),
  ).filter(Boolean),
);

const TITLE_ECHO_BOILERPLATE_PREFIXES = [
  "شاهد علي",
  "شاهد على",
  "شاهد معيار",
  "دليل معيار",
  "توثيق معيار",
  "تطبيق معيار",
  "تنفيذ معيار",
  "شاهد",
  "دليل",
  "معيار",
  "توثيق",
  "تطبيق",
  "تنفيذ",
  "عنصر",
  "ملف",
  "مؤشر",
  "بند",
  "عنوان",
];

function stripTitleEchoPrefix(normalized: string): string {
  let current = normalized;
  let changed = true;
  while (changed) {
    changed = false;
    for (const prefix of TITLE_ECHO_BOILERPLATE_PREFIXES) {
      const normPrefix = normalizeArabicForTitleMatch(prefix);
      if (current === normPrefix) return "";
      if (current.startsWith(`${normPrefix} `)) {
        current = current.slice(normPrefix.length + 1).trim();
        changed = true;
        break;
      }
    }
  }
  return current;
}

/**
 * P1.1 / A06: Detects when evidence text merely echoes the criterion title, sub-evidence title,
 * or any official MoE Ed.2 criterion heading (with or without boilerplate words like "شاهد"/"توثيق").
 */
export function isCriterionTitleEchoText(
  value: unknown,
  criterionTitle?: string | null,
  subEvidenceTitle?: string | null,
): boolean {
  if (typeof value !== "string") return false;
  const normalized = normalizeArabicForTitleMatch(value);
  if (!normalized) return false;
  const stripped = stripTitleEchoPrefix(normalized);
  if (!stripped) return true;

  const candidates = new Set<string>(OFFICIAL_CRITERION_TITLE_SET);
  if (criterionTitle) {
    const normCriterion = normalizeArabicForTitleMatch(criterionTitle);
    if (normCriterion) candidates.add(normCriterion);
  }
  if (subEvidenceTitle) {
    const normSub = normalizeArabicForTitleMatch(subEvidenceTitle);
    if (normSub) candidates.add(normSub);
  }

  return candidates.has(normalized) || candidates.has(stripped);
}

/**
 * Deterministic 64-bit dual FNV-1a content hash (16 lowercase hex chars) over the FULL payload string.
 * Works identically in browser and Node without crypto async overhead, distinguishing even 1-byte
 * differences between two files that share the exact same filename and byte length (R74-E02/E03).
 */
export function computeStableContentHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 16777619);
    h2 ^= (c + ((i & 0xff) << 1)) & 0xffff;
    h2 = Math.imul(h2, 2246822519);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

/**
 * P1.1 / R74-E02 / R74-E03: Returns a stable, content-anchored fingerprint for an evidence artifact
 * so repeating the exact same file/asset/URL across multiple criteria without distinct confirmed
 * justification is detected — even if server IDs are assigned or changed after sync!
 * Two genuinely different files sharing the same filename yield DISTINCT hashes.
 */
export function getEvidenceArtifactFingerprint(evidence: PortfolioEvidence | null): string | null {
  if (!evidence) return null;
  if (typeof evidence.contentSha256 === "string" && evidence.contentSha256.trim()) {
    return `sha256:${evidence.contentSha256.trim().toLowerCase()}`;
  }
  const rawFileData = typeof evidence.fileData === "string" ? evidence.fileData.trim() : "";
  if (/^data:[^,]+,[\s\S]+/.test(rawFileData)) {
    return `data:${rawFileData.length}:${computeStableContentHash(rawFileData)}`;
  }
  if (typeof evidence.serverAssetId === "number" && evidence.serverAssetId > 0) {
    return `asset:${evidence.serverAssetId}`;
  }
  if (typeof evidence.storageKey === "string" && evidence.storageKey.trim()) {
    return `storage:${evidence.storageKey.trim().toLowerCase()}`;
  }
  const remoteUrl = getValidatedEvidenceRemoteUrl(evidence);
  if (remoteUrl) {
    return `url:${remoteUrl.toLowerCase()}`;
  }
  const relPath =
    (isOwnedRelativeStoragePath(evidence.uploadedUrl) && evidence.uploadedUrl!.trim()) ||
    (isOwnedRelativeStoragePath(evidence.link) && evidence.link!.trim()) ||
    (isOwnedRelativeStoragePath(evidence.fileData) && evidence.fileData!.trim());
  if (relPath) {
    return `path:${relPath.toLowerCase()}`;
  }
  if (typeof evidence.sourceWorkId === "number" && evidence.sourceWorkId > 0) {
    return `work:${evidence.sourceWorkId}`;
  }
  return null;
}

const ZERO_WIDTH_RE = /[\u200B-\u200F\u2060\uFEFF]/g;
const REAL_LETTER_CHAR_RE = /[\u0621-\u063A\u0641-\u064A\u0671-\u06D3A-Za-z]/g;
const REAL_WORD_TOKEN_RE = /[\u0621-\u063A\u0641-\u064A\u0671-\u06D3A-Za-z]+/g;
const COMMON_ATTACHMENT_EXT_RE =
  /\.(?:jpe?g|png|gif|webp|heic|heif|bmp|svg|tiff?|pdf|docx?|xlsx?|pptx?|mp4|mov|avi|mkv|webm|zip|rar|7z|txt|csv)$/i;
const GENERIC_CAMERA_OR_EXPORT_FILENAME_RE =
  /^(?:img|dsc|pxl|photo|image|pic|picture|scan|doc|document|file|screenshot|screen[\s_-]?shot|whatsapp[\s_-]+image|capture|attachment|لقطة[\s_-]+شاشة|صورة|ملف|مستند|مرفق)[\s_\-.()0-9a-zA-Z\u0660-\u0669]*(?:\.[a-z0-9]{2,5})$/i;

function normalizeFilenameStem(value: string): string {
  return value
    .normalize("NFKC")
    .replace(ARABIC_TATWEEL_RE, "")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(ZERO_WIDTH_RE, "")
    .trim()
    .replace(COMMON_ATTACHMENT_EXT_RE, "")
    .replace(/[_\-.\s()]+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * R7.3 / P1.1 / A06 / F01: Detects when text merely repeats an attachment's filename
 * (e.g. `IMG_100.jpg`, `IMG_100`, `Screenshot 2026-10-01.png`, or exact match with `fileName`)
 * rather than providing real practice/execution context.
 * General semantic metadata rule — NEVER inspects image colors or dimensions.
 */
export function isFilenameOnlyText(value: unknown, fileName?: string | null): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  const normTextExact = trimmed.normalize("NFKC").toLowerCase();
  if (typeof fileName === "string" && fileName.trim()) {
    const normFileExact = fileName.trim().normalize("NFKC").toLowerCase();
    if (normTextExact === normFileExact) return true;
    const textStem = normalizeFilenameStem(trimmed);
    const fileStem = normalizeFilenameStem(fileName);
    if (textStem && fileStem && textStem === fileStem) return true;
  }

  // Standalone single-token filename with an attachment extension (no surrounding narrative)
  if (!/\s/.test(trimmed) && COMMON_ATTACHMENT_EXT_RE.test(trimmed)) {
    return true;
  }

  // Multi-token default camera/screenshot/messenger filename ending with attachment extension
  if (GENERIC_CAMERA_OR_EXPORT_FILENAME_RE.test(trimmed)) {
    return true;
  }

  return false;
}

export function isSubstantiveExecutionText(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isDateOnlyString(trimmed)) return false;
  // Strip Arabic Tatweel/Kashida (\u0640), diacritics, and zero-width characters before measuring
  const cleaned = trimmed
    .normalize("NFKC")
    .replace(ARABIC_TATWEEL_RE, "")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(ZERO_WIDTH_RE, "");
  // Extract actual Arabic or Latin letters (explicitly excluding \u0640 Tatweel)
  const lettersOnly = cleaned.match(REAL_LETTER_CHAR_RE)?.join("") ?? "";
  if (lettersOnly.length < 6) return false;
  // Require at least 2 distinct meaningful words (rejecting a single bare word or repeated stub)
  const meaningfulWords = (cleaned.match(REAL_WORD_TOKEN_RE) ?? [])
    .map(w => w.toLowerCase())
    .filter(w => w.length >= 2);
  if (meaningfulWords.length < 2) return false;
  const uniqueWords = new Set(meaningfulWords);
  if (uniqueWords.size < 2) return false;
  if (!meaningfulWords.some(w => w.length >= 3)) return false;
  return true;
}

export function isWithdrawnOrBlockedEvidence(evidence: PortfolioEvidence | null): boolean {
  if (!evidence) return false;
  const statusNorm = typeof evidence.status === "string" ? evidence.status.trim().toLowerCase() : "";
  const lifecycleNorm =
    typeof evidence.lifecycleStatus === "string" ? evidence.lifecycleStatus.trim().toLowerCase() : "";
  const verificationNorm =
    typeof evidence.verificationStatus === "string" ? evidence.verificationStatus.trim().toLowerCase() : "";
  return (
    WITHDRAWN_OR_BLOCKED_STATUSES.has(statusNorm) ||
    WITHDRAWN_OR_BLOCKED_STATUSES.has(lifecycleNorm) ||
    verificationNorm === "rejected_relevance" ||
    evidence.internalApprovalDecision === "returned"
  );
}

export function isSupportingOrUnappliedEvidence(evidence: PortfolioEvidence | null): boolean {
  if (!evidence) return false;
  if (evidence.materialRole === "supporting_material") return true;
  if (evidence.countsAsExecutionProof === false) return true;
  if (evidence.applied === false) return true;
  if (evidence.selfDescriptionOnly === true) return true;
  if (isWithdrawnOrBlockedEvidence(evidence)) return true;
  if (typeof evidence.status === "string" && NON_EXECUTION_STATUSES.has(evidence.status.trim().toLowerCase())) {
    return true;
  }
  if (typeof evidence.text === "string" && isFutureIntentOrPlanText(evidence.text)) {
    return true;
  }
  return false;
}

export interface EvidenceExecutionValidationResult {
  eligibleForExecutionReadiness: boolean;
  canonicalState: CanonicalEvidenceState;
  reasons: string[];
  reasonsAr: string[];
  hasValidRemoteUrl: boolean;
  hasSubstantiveText: boolean;
  isFutureIntent: boolean;
  isWithdrawn: boolean;
  isDeviceOnly: boolean;
}

/**
 * F01 / K01 / A06 / A59 / P1.1: Single canonical semantic validation engine shared by client,
 * server, export, and admin dashboard.
 *
 * Semantic lifecycle rules (NO domain blocklists, NO blanket URL blocking):
 * - External unverified links save cleanly as `pending_verification` / `draft` with clear reason
 *   and yield `eligibleForExecutionReadiness: false`.
 * - Bare note-only self-authored text saves as `self_declaration` and yields `false`.
 * - Criterion-title echo text, drafts, future-intent plans, future dates, supporting-only materials,
 *   `pending_review`, `withdrawn`/`returned`/`blocked`, and device-only `idb://` all yield `false`.
 * - A real owned application artifact in scope (uploaded durable file/image, SERS storageKey,
 *   platform work snapshot, or post-use owned redacted derivative) with substantive non-title-echo
 *   execution context — OR a human-verified / internally-approved record passing all integrity checks —
 *   yields `eligibleForExecutionReadiness: true`.
 */
export function validateEvidenceForExecution(
  evidence: PortfolioEvidence | null,
  options: {
    now?: Date;
    criterionTitle?: string | null;
    subEvidenceTitle?: string | null;
  } = {},
): EvidenceExecutionValidationResult {
  const reasons: string[] = [];
  const reasonsAr: string[] = [];

  if (!evidence) {
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "draft",
      reasons: ["missing_evidence"],
      reasonsAr: ["لا يوجد سجل شاهد."],
      hasValidRemoteUrl: false,
      hasSubstantiveText: false,
      isFutureIntent: false,
      isWithdrawn: false,
      isDeviceOnly: false,
    };
  }

  const statusNorm = typeof evidence.status === "string" ? evidence.status.trim().toLowerCase() : "";
  const lifecycleNorm =
    typeof evidence.lifecycleStatus === "string" ? evidence.lifecycleStatus.trim().toLowerCase() : "";
  const verificationNorm =
    typeof evidence.verificationStatus === "string"
      ? evidence.verificationStatus.trim().toLowerCase()
      : "";
  const isReturned =
    statusNorm === "returned" ||
    lifecycleNorm === "returned" ||
    evidence.internalApprovalDecision === "returned";
  const isWithdrawn =
    statusNorm === "withdrawn" ||
    statusNorm === "revoked" ||
    lifecycleNorm === "revoked" ||
    lifecycleNorm === "withdrawn" ||
    statusNorm === "deleted" ||
    statusNorm === "cancelled" ||
    statusNorm === "canceled";
  const isBlocked =
    statusNorm === "blocked" ||
    lifecycleNorm === "blocked" ||
    statusNorm === "rejected" ||
    statusNorm === "rejected_relevance" ||
    verificationNorm === "rejected_relevance";

  const rawText = typeof evidence.text === "string" ? evidence.text.trim() : "";
  const substantiveFormValues = Object.entries(evidence.formData ?? {})
    .filter(([key]) => !METADATA_ONLY_FORM_KEYS.has(key.trim().toLowerCase()))
    .map(([, val]) => (typeof val === "string" ? val.trim() : ""))
    .filter(Boolean);
  const allCombinedText = [rawText, ...substantiveFormValues].filter(Boolean).join(" ");

  const criterionTitle = options.criterionTitle ?? evidence.criterionTitle ?? null;
  const subEvidenceTitle = options.subEvidenceTitle ?? null;
  const isTitleEcho =
    Boolean(allCombinedText) &&
    isCriterionTitleEchoText(allCombinedText, criterionTitle, subEvidenceTitle);
  const isFilenameOnly =
    Boolean(allCombinedText) &&
    isFilenameOnlyText(allCombinedText, evidence.fileName);

  const isFutureIntent = isFutureIntentOrPlanText(allCombinedText);
  const hasRawSubstantiveText =
    isSubstantiveExecutionText(rawText) ||
    substantiveFormValues.some(val => isSubstantiveExecutionText(val));
  const hasSubstantiveText = hasRawSubstantiveText && !isTitleEcho && !isFilenameOnly;

  const rawFileData = typeof evidence.fileData === "string" ? evidence.fileData.trim() : "";
  const isIdbPointer = /^idb:\/\//i.test(rawFileData) || /^blob:/i.test(rawFileData);
  const hasDurableDataUrl = /^data:[^,]+,[\s\S]+/.test(rawFileData);
  const hasStorageKey = typeof evidence.storageKey === "string" && evidence.storageKey.trim().length > 0;
  const hasSourceWork = typeof evidence.sourceWorkId === "number" && evidence.sourceWorkId > 0;

  const rawLinkCandidate =
    evidence.type === "link"
      ? (evidence.link || evidence.uploadedUrl || "")
      : (evidence.uploadedUrl || evidence.link || "");
  const hasOwnedRelativePath =
    isOwnedRelativeStoragePath(rawLinkCandidate) || isOwnedRelativeStoragePath(rawFileData);
  const linkValidation =
    rawLinkCandidate.trim() && !isOwnedRelativeStoragePath(rawLinkCandidate)
      ? validateEvidenceUrl(rawLinkCandidate)
      : null;
  const hasValidRemoteUrl = Boolean(linkValidation?.valid) || hasOwnedRelativePath;
  const isDeviceOnly = isIdbPointer && !hasValidRemoteUrl && !hasStorageKey;

  if (isWithdrawn) {
    reasons.push("withdrawn");
    reasonsAr.push("الشاهد مسحوب أو ملغى ولا يُحتسب في جاهزية التنفيذ أو الاعتماد.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "withdrawn",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent,
      isWithdrawn: true,
      isDeviceOnly,
    };
  }

  if (isReturned || isBlocked) {
    reasons.push(isReturned ? "returned" : "blocked");
    reasonsAr.push(
      isReturned
        ? "الشاهد أُعيد للتعديل ولا يُحتسب جاهزًا حتى يُستكمل."
        : "الشاهد محجوب أو مرفوض ولا يُحتسب في جاهزية التنفيذ.",
    );
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "returned",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  if (isFutureIntent) {
    reasons.push("future_intent_plan");
    reasonsAr.push("النص يعبّر عن خطة مقترحة أو نية تنفيذ مستقبلية وليس تنفيذًا فعليًا مكتملًا.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "idea",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent: true,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  if (evidence.selfDescriptionOnly === true || statusNorm === "self_declaration") {
    reasons.push("self_declaration_only");
    reasonsAr.push("تصريح ذاتي بدون مرفق تطبيقي أو مصدر مستقل — لا يُحتسب تنفيذًا موثّقًا.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "self_declaration",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent: false,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  if (
    evidence.materialRole === "supporting_material" ||
    evidence.countsAsExecutionProof === false ||
    evidence.applied === false ||
    statusNorm === "supporting" ||
    statusNorm === "supporting_material" ||
    statusNorm === "blank_worksheet" ||
    statusNorm === "unapplied" ||
    statusNorm === "template_only"
  ) {
    reasons.push("supporting_material_only");
    reasonsAr.push("مادة مساندة أو ورقة عمل غير مطبّقة؛ لا ترفع جاهزية التنفيذ.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: statusNorm === "idea" ? "idea" : "supporting_material",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent: false,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  if (statusNorm === "idea") {
    reasons.push("idea_only");
    reasonsAr.push("فكرة أولية قبل التنفيذ.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "idea",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent: false,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  if (statusNorm === "draft" || lifecycleNorm === "draft") {
    reasons.push("draft_only");
    reasonsAr.push("مسودة قيد الإعداد ولا تُحتسب تنفيذًا موثّقًا بعد.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "draft",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent: false,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  if (
    verificationNorm === "pending_review" ||
    statusNorm === "pending_review" ||
    statusNorm === "pending_verification" ||
    lifecycleNorm === "pending_review"
  ) {
    reasons.push("pending_human_verification");
    reasonsAr.push("الشاهد بانتظار المراجعة والتحقق البشري ولا يُحتسب تنفيذًا موثّقًا بعد.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "pending_verification",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText,
      isFutureIntent: false,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  if (typeof evidence.executionDate === "string" && evidence.executionDate.trim().length > 0) {
    const dateCheck = validateEvidenceDate(evidence.executionDate, {
      mode: "execution",
      now: options.now,
    });
    if (!dateCheck.valid) {
      reasons.push(dateCheck.reasonCode);
      reasonsAr.push(dateCheck.reasonAr);
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "draft",
        reasons,
        reasonsAr,
        hasValidRemoteUrl,
        hasSubstantiveText,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly,
      };
    }
  }

  if (isTitleEcho) {
    reasons.push("title_echo_only");
    reasonsAr.push("النص يكرر عنوان المعيار فقط دون وصف تنفيذ فعلي — يُحفظ كمسودة ولا يُحتسب تنفيذًا موثّقًا.");
    return {
      eligibleForExecutionReadiness: false,
      canonicalState: "draft",
      reasons,
      reasonsAr,
      hasValidRemoteUrl,
      hasSubstantiveText: false,
      isFutureIntent: false,
      isWithdrawn: false,
      isDeviceOnly,
    };
  }

  const type = evidence.type ?? "text";

  const isHumanVerifiedOrApproved =
    verificationNorm === "verified" ||
    evidence.internalApprovalDecision === "approved" ||
    lifecycleNorm === "accepted_internally" ||
    statusNorm === "accepted";

  const isOwnedUploadedFileOrImage =
    (type === "file" || type === "image") &&
    !isDeviceOnly &&
    evidence.artifactOrigin !== "external_link" &&
    (hasDurableDataUrl || hasStorageKey || hasOwnedRelativePath || hasValidRemoteUrl);

  const isOwnedRedactedDerivative =
    evidence.hasRedactedDerivative === true &&
    evidence.originalPreserved === true &&
    !isDeviceOnly &&
    (hasDurableDataUrl ||
      hasStorageKey ||
      hasOwnedRelativePath ||
      evidence.artifactOrigin === "redacted_derivative" ||
      evidence.artifactOrigin === "owned_upload");

  const isOwnedApplicationArtifact =
    hasStorageKey ||
    hasSourceWork ||
    evidence.artifactOrigin === "owned_upload" ||
    evidence.artifactOrigin === "platform_work" ||
    evidence.artifactOrigin === "redacted_derivative" ||
    isOwnedUploadedFileOrImage ||
    isOwnedRedactedDerivative;

  if (type === "link") {
    if (!hasValidRemoteUrl) {
      reasons.push(linkValidation && !linkValidation.valid ? linkValidation.reasonCode : "invalid_link");
      reasonsAr.push(
        linkValidation && !linkValidation.valid
          ? linkValidation.reasonAr
          : "رابط الشاهد غير صالح أو غير قابل للوصول.",
      );
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "draft",
        reasons,
        reasonsAr,
        hasValidRemoteUrl: false,
        hasSubstantiveText,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly,
      };
    }
    if (!hasSubstantiveText) {
      reasons.push("missing_execution_context");
      reasonsAr.push("الرابط يفتقر إلى وصف وسياق التنفيذ الفعلي — يُحفظ كمسودة ولا يُحتسب تنفيذًا موثّقًا.");
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "draft",
        reasons,
        reasonsAr,
        hasValidRemoteUrl: true,
        hasSubstantiveText: false,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly,
      };
    }
    if (!isHumanVerifiedOrApproved && !isOwnedApplicationArtifact) {
      reasons.push("unverified_external_link");
      reasonsAr.push(
        "رابط خارجي غير موثّق — يُحفظ كمرجع بانتظار التحقق البشري أو إرفاق ملف تطبيقي مملوك داخل النطاق؛ لا يُحتسب وحده تنفيذًا موثّقًا.",
      );
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "pending_verification",
        reasons,
        reasonsAr,
        hasValidRemoteUrl: true,
        hasSubstantiveText,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly,
      };
    }
  } else if (type === "text") {
    if (linkValidation && !linkValidation.valid) {
      reasons.push(linkValidation.reasonCode);
      reasonsAr.push(linkValidation.reasonAr);
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "draft",
        reasons,
        reasonsAr,
        hasValidRemoteUrl: false,
        hasSubstantiveText,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly,
      };
    }
    if (!hasSubstantiveText) {
      reasons.push("non_substantive_text");
      reasonsAr.push("النص غير كافٍ (عنوان أو تاريخ أو رمز استفهام فقط) ولا يكفي لإثبات التنفيذ.");
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "draft",
        reasons,
        reasonsAr,
        hasValidRemoteUrl,
        hasSubstantiveText: false,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly,
      };
    }
    if (!isHumanVerifiedOrApproved && !isOwnedApplicationArtifact) {
      reasons.push("self_declaration_only");
      reasonsAr.push(
        "ملاحظة نصية أو تصريح ذاتي بلا شاهد تطبيقي مرفوع أو مصدر مستقل — يُحفظ كمسودة ولا يُحتسب تنفيذًا موثّقًا.",
      );
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "self_declaration",
        reasons,
        reasonsAr,
        hasValidRemoteUrl,
        hasSubstantiveText,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly,
      };
    }
  } else {
    // image / file / video
    if (isDeviceOnly) {
      reasons.push("device_only_attachment");
      reasonsAr.push("المرفق محفوظ على هذا الجهاز فقط ويتطلب رفعًا دائمًا قبل احتسابه.");
      return {
        eligibleForExecutionReadiness: false,
        canonicalState: "draft",
        reasons,
        reasonsAr,
        hasValidRemoteUrl: false,
        hasSubstantiveText,
        isFutureIntent: false,
        isWithdrawn: false,
        isDeviceOnly: true,
      };
    }
    if (!hasValidRemoteUrl && !hasDurableDataUrl && !hasStorageKey && !hasSourceWork) {
      const fileUrlCheck = rawFileData ? validateEvidenceUrl(rawFileData) : null;
      if (!fileUrlCheck?.valid) {
        const failedLink = linkValidation && !linkValidation.valid ? linkValidation : null;
        reasons.push(failedLink?.reasonCode ?? "missing_portable_attachment");
        reasonsAr.push(failedLink?.reasonAr ?? "لا يوجد مرفق دائم أو رابط صالح لهذا الشاهد.");
        return {
          eligibleForExecutionReadiness: false,
          canonicalState: "draft",
          reasons,
          reasonsAr,
          hasValidRemoteUrl: false,
          hasSubstantiveText,
          isFutureIntent: false,
          isWithdrawn: false,
          isDeviceOnly,
        };
      }
    }

    // R7.3 / P1.1 / A06 / A59 / F01: Mere existence of an attached image/file/dataUrl or its
    // filename NEVER suffices as execution proof. Without human/reviewer verification, an
    // attachment MUST include substantive practice context AND either a durable server artifact
    // or explicit post-use execution confirmation with a valid non-future execution date.
    if (!isHumanVerifiedOrApproved) {
      if (!hasSubstantiveText) {
        reasons.push(isFilenameOnly ? "filename_only_context" : "missing_execution_context");
        reasonsAr.push(
          isFilenameOnly
            ? "وجود المرفق أو اسم الملف وحده لا يكفي؛ أضف وصف سياق الممارسة وتاريخ وتأكيد التنفيذ الفعلي — يُحفظ كمسودة."
            : "المرفق يفتقر إلى وصف وسياق التطبيق الفعلي — يُحفظ كمسودة ولا يُحتسب تنفيذًا موثّقًا.",
        );
        return {
          eligibleForExecutionReadiness: false,
          canonicalState: "draft",
          reasons,
          reasonsAr,
          hasValidRemoteUrl,
          hasSubstantiveText: false,
          isFutureIntent: false,
          isWithdrawn: false,
          isDeviceOnly,
        };
      }

      const hasDurableServerArtifact =
        hasStorageKey ||
        hasSourceWork ||
        hasOwnedRelativePath ||
        (typeof evidence.serverAssetId === "number" && evidence.serverAssetId > 0) ||
        isOwnedRedactedDerivative ||
        evidence.artifactOrigin === "owned_upload" ||
        evidence.artifactOrigin === "platform_work" ||
        evidence.artifactOrigin === "redacted_derivative";
      const hasValidExecutionDate = Boolean(
        evidence.executionDate &&
          validateEvidenceDate(evidence.executionDate, { mode: "execution", now: options.now }).valid,
      );
      const hasExplicitExecutionConfirmation =
        evidence.applied === true ||
        evidence.countsAsExecutionProof === true ||
        evidence.materialRole === "execution_proof";

      if (!hasDurableServerArtifact && (!hasValidExecutionDate || !hasExplicitExecutionConfirmation)) {
        reasons.push("unconfirmed_local_attachment");
        reasonsAr.push(
          "المرفق المحلي بانتظار تأكيد التطبيق الفعلي وتاريخ التنفيذ أو الرفع الموثّق إلى الخادم — يُحفظ كمسودة ولا يُحتسب تنفيذًا موثّقًا.",
        );
        return {
          eligibleForExecutionReadiness: false,
          canonicalState: "draft",
          reasons,
          reasonsAr,
          hasValidRemoteUrl,
          hasSubstantiveText,
          isFutureIntent: false,
          isWithdrawn: false,
          isDeviceOnly,
        };
      }
    }
  }

  // Determine exact positive canonical state
  let canonicalState: CanonicalEvidenceState = "verified_execution";
  if (
    evidence.internalApprovalDecision === "approved" ||
    lifecycleNorm === "accepted_internally" ||
    statusNorm === "accepted"
  ) {
    canonicalState = "accepted";
  } else if (statusNorm === "submitted" || lifecycleNorm === "waiting_review") {
    canonicalState = "submitted";
  } else if (statusNorm === "ready_to_submit") {
    canonicalState = "ready_to_submit";
  }

  return {
    eligibleForExecutionReadiness: CANONICAL_EVIDENCE_STATE_META[canonicalState].countsAsExecutionReadiness,
    canonicalState,
    reasons,
    reasonsAr,
    hasValidRemoteUrl,
    hasSubstantiveText,
    isFutureIntent: false,
    isWithdrawn: false,
    isDeviceOnly: false,
  };
}

/**
 * A06 & A59 & F01 & P1.1: Returns true ONLY when the item passes the canonical semantic validation engine.
 * Kept single-parameter so `arr.filter(hasPortfolioEvidence)` remains strictly type-safe.
 */
export function hasPortfolioEvidence(evidence: PortfolioEvidence | null): boolean {
  return validateEvidenceForExecution(evidence).eligibleForExecutionReadiness;
}

export function hasPortfolioEvidenceForCriterion(
  evidence: PortfolioEvidence | null,
  options: { now?: Date; criterionTitle?: string | null; subEvidenceTitle?: string | null } = {},
): boolean {
  return validateEvidenceForExecution(evidence, options).eligibleForExecutionReadiness;
}

export interface PortfolioEligibilityItemResult {
  criterionId: string;
  evidenceIndex: number;
  evidenceId: string;
  eligibleForExecution: boolean;
  eligibleForInternalApproval: boolean;
  isDuplicateExcluded: boolean;
  canonicalState: CanonicalEvidenceState;
  artifactFingerprint: string | null;
  primaryCriterionId: string | null;
  exclusionReasonCode: string | null;
  exclusionReasonAr: string | null;
  validation: EvidenceExecutionValidationResult;
}

export interface PortfolioEligibilityCriterionSummary {
  criterionId: string;
  title: string;
  totalItems: number;
  eligibleExecutionCount: number;
  supportingOnlyCount: number;
  duplicateExcludedCount: number;
  approvedCount: number;
  hasValidExecution: boolean;
  hasValidApproval: boolean;
  status: "complete" | "partial" | "missing";
  exclusionReasonsAr: string[];
  items: PortfolioEligibilityItemResult[];
}

export interface PortfolioEligibilityResult {
  denominator: number;
  linkedCriteriaCount: number;
  executionReadyCriteriaCount: number;
  supportingOnlyCriteriaCount: number;
  internallyApprovedCriteriaCount: number;
  totalEligibleEvidences: number;
  duplicateExcludedItemsCount: number;
  byCriterionId: Record<string, PortfolioEligibilityCriterionSummary>;
}

function compareNaturalCriterionIds(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}

function normalizePracticeNarrative(value: string | null | undefined): string {
  if (!value) return "";
  return normalizeArabicForTitleMatch(value);
}

/**
 * R74-E01 / R74-E02 / R74-E04 / R74-E07: Single unified explainable eligibility engine shared by
 * `gapAnalysis`, `computeSeparateCoverageMetrics`, `buildSelectiveExportSnapshot`, and `criterionEvidenceCoverage`.
 *
 * Invariants guaranteed:
 * 1. Evaluated across the ENTIRE portfolio in deterministic canonical criterion order BEFORE any
 *    selective subsetting or UI reordering — selection/reordering NEVER flips eligibility (`0 -> 1`).
 * 2. Repeating the exact same artifact across multiple criteria without an explicit, independent,
 *    substantive rationale for the secondary criterion counts ONLY on its canonical primary criterion.
 * 3. Legitimate multi-criterion reuse WITH independent confirmed rationale counts on every justified criterion.
 * 4. Two genuinely different files sharing the same filename yield distinct full-content fingerprints and both count.
 * 5. Internal approval requires BOTH valid intact execution eligibility AND matching version (lost source,
 *    withdrawn/returned items, edited un-reapproved versions, or excluded duplicates yield `approved = false`).
 */
export function evaluatePortfolioEvidenceEligibility(
  allCriteria: ReadonlyArray<{ id: string; title?: string }>,
  criteriaData: Readonly<Record<string, { evidences?: readonly PortfolioEvidence[] } | undefined>>,
  options: { now?: Date } = {},
): PortfolioEligibilityResult {
  // Deterministic canonical order ensures UI reorder or selective subset NEVER shifts primary ownership!
  const canonicalCriteria = [...allCriteria].sort((a, b) =>
    compareNaturalCriterionIds(a.id, b.id),
  );

  const primaryOwnerByFingerprint = new Map<
    string,
    { criterionId: string; primaryNarrative: string }
  >();

  const byCriterionId: Record<string, PortfolioEligibilityCriterionSummary> = {};
  let linkedCriteriaCount = 0;
  let executionReadyCriteriaCount = 0;
  let supportingOnlyCriteriaCount = 0;
  let internallyApprovedCriteriaCount = 0;
  let totalEligibleEvidences = 0;
  let duplicateExcludedItemsCount = 0;

  for (const criterion of canonicalCriteria) {
    const evs = criteriaData[criterion.id]?.evidences ?? [];
    if (evs.length > 0) linkedCriteriaCount += 1;

    const itemResults: PortfolioEligibilityItemResult[] = [];
    const exclusionReasonsSet = new Set<string>();
    let eligibleExecutionCount = 0;
    let supportingOnlyCount = 0;
    let duplicateExcludedCount = 0;
    let approvedCount = 0;
    let hasSupportingOrDeclaration = false;

    for (let idx = 0; idx < evs.length; idx += 1) {
      const ev = evs[idx]!;
      const validation = validateEvidenceForExecution(ev, {
        now: options.now,
        criterionTitle: criterion.title ?? null,
      });
      const fp = getEvidenceArtifactFingerprint(ev);
      const evNarrative = normalizePracticeNarrative(
        [ev.text, ev.formData?.evidence_desc].filter(Boolean).join(" "),
      );

      let eligibleForExecution = validation.eligibleForExecutionReadiness;
      let isDuplicateExcluded = false;
      let primaryCriterionId: string | null = null;
      let exclusionReasonCode: string | null = validation.reasons[0] ?? null;
      let exclusionReasonAr: string | null = validation.reasonsAr[0] ?? null;

      if (eligibleForExecution && fp) {
        const existingPrimary = primaryOwnerByFingerprint.get(fp);
        if (existingPrimary && existingPrimary.criterionId !== criterion.id) {
          primaryCriterionId = existingPrimary.criterionId;
          const matchingMultiLink = ev.multiCriterionLinks?.find(
            link =>
              link.criterionId === criterion.id &&
              link.confirmedByUser &&
              isSubstantiveExecutionText(link.rationale) &&
              !isCriterionTitleEchoText(link.rationale, criterion.title ?? null) &&
              normalizePracticeNarrative(link.rationale) !== existingPrimary.primaryNarrative,
          );
          if (!matchingMultiLink) {
            eligibleForExecution = false;
            isDuplicateExcluded = true;
            exclusionReasonCode = "duplicate_artifact_without_independent_rationale";
            exclusionReasonAr =
              "مكرر دون تعليل مستقل للبند — نُسب هذا الأصل مسبقًا إلى بند آخر دون ممارسة أو مسوّغ مستقل لهذا البند.";
          }
        } else if (!existingPrimary) {
          primaryOwnerByFingerprint.set(fp, {
            criterionId: criterion.id,
            primaryNarrative: evNarrative,
          });
          primaryCriterionId = criterion.id;
        } else {
          primaryCriterionId = criterion.id;
        }
      }

      // R74-E07 & R74-E08: Approval requires intact eligible execution proof (lost source/withdrawn/duplicate -> false)
      // AND version parity when version tracking is present (editing an approved version drops prior approval).
      const hasApprovalFlag =
        ev.internalApprovalDecision === "approved" ||
        ev.lifecycleStatus === "accepted_internally" ||
        ev.verificationStatus === "verified";
      const versionMatches =
        ev.assetVersion == null ||
        ev.approvedVersion == null ||
        ev.assetVersion === ev.approvedVersion;
      const eligibleForInternalApproval =
        eligibleForExecution &&
        !isWithdrawnOrBlockedEvidence(ev) &&
        hasApprovalFlag &&
        versionMatches;

      if (eligibleForExecution) {
        eligibleExecutionCount += 1;
        totalEligibleEvidences += 1;
      } else if (isDuplicateExcluded) {
        duplicateExcludedCount += 1;
        duplicateExcludedItemsCount += 1;
        if (exclusionReasonAr) exclusionReasonsSet.add(exclusionReasonAr);
      } else {
        if (
          validation.canonicalState === "supporting_material" ||
          validation.canonicalState === "idea" ||
          validation.canonicalState === "self_declaration"
        ) {
          supportingOnlyCount += 1;
          hasSupportingOrDeclaration = true;
        }
        if (exclusionReasonAr) exclusionReasonsSet.add(exclusionReasonAr);
      }

      if (eligibleForInternalApproval) {
        approvedCount += 1;
      }

      itemResults.push({
        criterionId: criterion.id,
        evidenceIndex: idx,
        evidenceId: ev.id ?? `${criterion.id}:${idx}`,
        eligibleForExecution,
        eligibleForInternalApproval,
        isDuplicateExcluded,
        canonicalState: isDuplicateExcluded ? "draft" : validation.canonicalState,
        artifactFingerprint: fp,
        primaryCriterionId,
        exclusionReasonCode,
        exclusionReasonAr,
        validation,
      });
    }

    const hasValidExecution = eligibleExecutionCount > 0;
    const hasValidApproval = approvedCount > 0;
    if (hasValidExecution) {
      executionReadyCriteriaCount += 1;
    } else if (hasSupportingOrDeclaration) {
      supportingOnlyCriteriaCount += 1;
    }
    if (hasValidApproval) {
      internallyApprovedCriteriaCount += 1;
    }

    const status = hasValidExecution
      ? ("complete" as const)
      : evs.length > 0
        ? ("partial" as const)
        : ("missing" as const);

    byCriterionId[criterion.id] = {
      criterionId: criterion.id,
      title: criterion.title ?? criterion.id,
      totalItems: evs.length,
      eligibleExecutionCount,
      supportingOnlyCount,
      duplicateExcludedCount,
      approvedCount,
      hasValidExecution,
      hasValidApproval,
      status,
      exclusionReasonsAr: Array.from(exclusionReasonsSet),
      items: itemResults,
    };
  }

  return {
    denominator: allCriteria.length,
    linkedCriteriaCount,
    executionReadyCriteriaCount,
    supportingOnlyCriteriaCount,
    internallyApprovedCriteriaCount,
    totalEligibleEvidences,
    duplicateExcludedItemsCount,
    byCriterionId,
  };
}

export function criterionEvidenceCoverage(
  records: readonly PortfolioEvidence[] = [],
  options: {
    now?: Date;
    criterionTitle?: string | null;
    subEvidenceTitle?: string | null;
    criterionId?: string | null;
    allCriteria?: ReadonlyArray<{ id: string; title?: string }>;
    criteriaData?: Readonly<Record<string, { evidences?: readonly PortfolioEvidence[] } | undefined>>;
  } = {},
): {
  count: number;
  status: "complete" | "partial" | "missing";
  duplicateExcludedCount?: number;
  exclusionReasonsAr?: string[];
} {
  if (options.allCriteria && options.criteriaData && options.criterionId) {
    const unified = evaluatePortfolioEvidenceEligibility(
      options.allCriteria,
      options.criteriaData,
      { now: options.now },
    );
    const summary = unified.byCriterionId[options.criterionId];
    if (summary) {
      return {
        count: summary.eligibleExecutionCount,
        status: summary.status,
        duplicateExcludedCount: summary.duplicateExcludedCount,
        exclusionReasonsAr: summary.exclusionReasonsAr,
      };
    }
  }
  const count = records.filter(r => hasPortfolioEvidenceForCriterion(r, options)).length;
  const status = count > 0 ? "complete" : records.length > 0 ? "partial" : "missing";
  return { count, status };
}

export type CriterionDisplayReadiness = {
  readyForDisplay: boolean;
  status: "ready" | "supporting_only" | "incomplete" | "missing";
  executionProofCount: number;
  supportingCount: number;
  draftOrMetadataOnlyCount: number;
  withdrawnCount: number;
  reasonAr: string;
};

/**
 * A06 / A59 / F01: Explicit readiness evaluator for UI badges — prevents displaying «جاهز للعرض»
 * when a criterion only contains titles, dates, field names, blank worksheets, `idb://` pointers,
 * invalid URLs, single '?' text, future-intent plans, withdrawn items, or supporting material.
 */
export function evaluateCriterionDisplayReadiness(
  records: readonly PortfolioEvidence[] = [],
  options: { now?: Date; criterionTitle?: string | null; subEvidenceTitle?: string | null } = {},
): CriterionDisplayReadiness {
  let executionProofCount = 0;
  let supportingCount = 0;
  let draftOrMetadataOnlyCount = 0;
  let withdrawnCount = 0;

  for (const record of records) {
    const validation = validateEvidenceForExecution(record, options);
    if (validation.eligibleForExecutionReadiness) {
      executionProofCount += 1;
    } else if (validation.isWithdrawn) {
      withdrawnCount += 1;
    } else if (
      validation.canonicalState === "supporting_material" ||
      validation.canonicalState === "idea" ||
      validation.canonicalState === "self_declaration"
    ) {
      supportingCount += 1;
    } else {
      draftOrMetadataOnlyCount += 1;
    }
  }

  if (executionProofCount > 0) {
    return {
      readyForDisplay: true,
      status: "ready",
      executionProofCount,
      supportingCount,
      draftOrMetadataOnlyCount,
      withdrawnCount,
      reasonAr: `يتضمن ${executionProofCount} شاهد تنفيذ صالح للعرض.`,
    };
  }

  if (supportingCount > 0) {
    return {
      readyForDisplay: false,
      status: "supporting_only",
      executionProofCount: 0,
      supportingCount,
      draftOrMetadataOnlyCount,
      withdrawnCount,
      reasonAr: "يحتوي على مواد مساندة أو خطط مقترحة أو تصريح ذاتي فقط؛ لا يُعد جاهزًا للعرض كدليل تنفيذ.",
    };
  }

  if (draftOrMetadataOnlyCount > 0) {
    return {
      readyForDisplay: false,
      status: "incomplete",
      executionProofCount: 0,
      supportingCount: 0,
      draftOrMetadataOnlyCount,
      withdrawnCount,
      reasonAr: "المدخل الحالي غير مكتمل أو يحتوي على رابط/نص غير صالح أو مرفق محلي مؤقت؛ أضف وصف تنفيذ فعلي ومصدرًا صالحًا.",
    };
  }

  if (withdrawnCount > 0) {
    return {
      readyForDisplay: false,
      status: "missing",
      executionProofCount: 0,
      supportingCount: 0,
      draftOrMetadataOnlyCount: 0,
      withdrawnCount,
      reasonAr: "الشواهد المرتبطة بهذا المعيار مسحوبة ولا تُحتسب ضمن جاهزية التنفيذ.",
    };
  }

  return {
    readyForDisplay: false,
    status: "missing",
    executionProofCount: 0,
    supportingCount: 0,
    draftOrMetadataOnlyCount: 0,
    withdrawnCount: 0,
    reasonAr: "لا توجد شواهد مضافة لهذا المعيار بعد.",
  };
}

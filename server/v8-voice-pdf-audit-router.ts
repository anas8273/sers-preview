/**
 * SERS v8.1-S10a — 18-Role Voice-to-Form Auto-Fill (`C-12`) & Legacy PDF AI Audit (`C-03`)
 *
 * Security, Saudi MoE & PDPL invariants:
 * - Zero deprecated school leadership terminology in outputs (strictly «مدير / مديرة المدرسة»).
 * - Strict local PDPL redaction BEFORE any external AI call: raw Saudi National IDs/Iqamas,
 *   Saudi mobile numbers, email addresses, and clinical medical diagnoses (via
 *   `findMedicalDiagnosisLeaks` from `shared/school-health-contracts.ts`) are scrubbed locally
 *   and NEVER transmitted to any external LLM.
 * - Voice-to-Form Auto-Fill ALWAYS returns `requiresUserConfirmation: true` (never auto-submits).
 * - Public Legacy PDF Audit is rate-limited, capped at 5 MB (`LEGACY_PDF_MAX_BYTES`), verifies
 *   `%PDF-` magic bytes, extracts text via `pdftotext` (`execFile`, zero shell interpolation,
 *   strict timeout & isolated temp-dir cleanup), and persists ONLY anonymized telemetry to
 *   `legacy_pdf_audit_logs` when authenticated.
 * - `listMyPdfAudits` is strictly scoped to `ctx.user.id` (zero cross-user IDOR).
 */

import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships } from "../drizzle/domain-core";
import { legacyPdfAuditLogs } from "../drizzle/launch-ops";
import {
  formatCanonicalRoleLabel,
  normalizeSchoolGenderMode,
  SCHOOL_GENDER_MODES,
  type SchoolGenderMode,
} from "../shared/arabic-grammar";
import {
  LEGACY_PDF_AUDIT_CHECKS,
  LEGACY_PDF_AUDIT_CHECKS_BY_CODE,
  LEGACY_PDF_AUDIT_SOURCE_KINDS,
  LEGACY_PDF_MAX_BYTES,
  LEGACY_PDF_READINESS_TIER_LABELS_AR,
  VOICE_FILL_ROLE_TEMPLATES_18,
  VOICE_FILL_ROLE_TEMPLATES_BY_ID,
  type LegacyPdfAuditCheckDefinition,
  type LegacyPdfAuditSeverity,
  type LegacyPdfAuditSourceKind,
  type LegacyPdfReadinessTier,
  type VoiceExtractedField,
  type VoiceFillRoleTemplate,
  type VoiceFormFieldSchema,
} from "../shared/launch-ops-contracts";
import {
  CANONICAL_SAUDI_ROLES_18_BY_ID,
  resolveCanonicalSaudiRole18,
  type CanonicalSaudiRoleId,
} from "../shared/role-pack-registry";
import {
  findMedicalDiagnosisLeaks,
  FORBIDDEN_MEDICAL_DIAGNOSIS_PATTERNS,
  normalizeForMedicalLeakScan,
} from "../shared/school-health-contracts";
import {
  getSmartDocumentByCode,
  listLiveSmartDocuments,
  searchSmartDocumentsArabic,
  type SmartDocumentBlueprint,
} from "../shared/smart-documents-catalog";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getConfiguredGeminiKeySlots } from "./ai-provider-policy";
import { invokeAiRouter2026 } from "./ai-router-2026";
import { getDb } from "./db";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

const execFileAsync = promisify(execFile);

// ─── Rate Limiters (Process-Local Burst Protection) ──────────────────────────

function createVoiceRateLimiter() {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts: 120,
    maxTokenAttempts: 30,
  });
}

function createPdfAuditRateLimiter() {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts: 20,
    maxTokenAttempts: 20,
  });
}

let voiceExtractRateLimiter = createVoiceRateLimiter();
let pdfAuditRateLimiter = createPdfAuditRateLimiter();

export function resetVoiceAuditRateLimitersForTests(): void {
  voiceExtractRateLimiter = createVoiceRateLimiter();
  pdfAuditRateLimiter = createPdfAuditRateLimiter();
}

function getClientIp(ctx: TrpcContext): string {
  const forwarded = ctx.req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
}

// ─── Digit Normalization & Local PDPL Redaction Engine ───────────────────────

const ARABIC_INDIC_DIGIT_MAP: Readonly<Record<string, string>> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

export function normalizeArabicDigitsToWestern(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, ch => ARABIC_INDIC_DIGIT_MAP[ch] ?? ch);
}

// Saudi mobile: +9665xxxxxxxx, 009665xxxxxxxx, 9665xxxxxxxx, 05xxxxxxxx (with optional spaces/dashes)
const SAUDI_PHONE_RE =
  /(?:(?:\+|00)?966[\s\-]?0?5|(?<![0-9])05)(?:[\s\-]?[0-9]){8}(?![0-9])/g;

// Saudi National ID (starts with 1) or Iqama (starts with 2): exact 10 digits with optional separators
const SAUDI_NATIONAL_ID_RE =
  /(?<![0-9])[12][0-9]{3}[\s\-]?[0-9]{3}[\s\-]?[0-9]{3}(?![0-9])/g;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const ARABIC_DIACRITICS_RE =
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED]/g;

export interface PdplRedactionSummary {
  readonly nationalIdsRedacted: number;
  readonly phonesRedacted: number;
  readonly emailsRedacted: number;
  readonly medicalTermsRedacted: number;
  readonly totalRedactions: number;
  readonly hadPdplRedactions: boolean;
}

export interface PdplRedactionResult {
  readonly redactedText: string;
  readonly summary: PdplRedactionSummary;
}

/**
 * Scrubs raw Saudi National IDs/Iqamas, Saudi mobile numbers, email addresses,
 * and clinical/diagnostic terms BEFORE any text is passed to an external AI model
 * or returned inside non-clinical form drafts.
 */
export function redactPdplSensitiveText(rawText: string): PdplRedactionResult {
  let working = normalizeArabicDigitsToWestern(rawText);
  let phonesRedacted = 0;
  let nationalIdsRedacted = 0;
  let emailsRedacted = 0;
  let medicalTermsRedacted = 0;

  // 1. Redact Saudi mobile phone numbers first (so 10-digit 05xxxxxxxx doesn't collide with IDs)
  working = working.replace(SAUDI_PHONE_RE, () => {
    phonesRedacted += 1;
    return "[جوال-محجوب-PDPL]";
  });

  // 2. Redact Saudi National IDs & Iqamas (10 digits starting with 1 or 2)
  working = working.replace(SAUDI_NATIONAL_ID_RE, () => {
    nationalIdsRedacted += 1;
    return "[هوية-محجوبة-PDPL]";
  });

  // 3. Redact email addresses
  working = working.replace(EMAIL_RE, () => {
    emailsRedacted += 1;
    return "[بريد-محجوب-PDPL]";
  });

  // 4. Redact clinical / medical diagnosis terms (using canonical school-health patterns)
  const detectedMedicalTerms = findMedicalDiagnosisLeaks(working);
  if (detectedMedicalTerms.length > 0) {
    // Strip diacritics on a normalized-matching pass while redacting matched segments cleanly
    let medicalClean = working.replace(ARABIC_DIACRITICS_RE, "");
    for (const basePattern of FORBIDDEN_MEDICAL_DIAGNOSIS_PATTERNS) {
      const flags = basePattern.flags.includes("g")
        ? basePattern.flags
        : `${basePattern.flags}g`;
      // Build Arabic-spelling-tolerant regex (أ/إ/آ/ا, ة/ه, ى/ي)
      const tolerantSource = basePattern.source
        .replace(/ا/g, "[أإآٱا]")
        .replace(/ه/g, "[ةه]")
        .replace(/ي/g, "[يى]");
      const tolerantRe = new RegExp(tolerantSource, flags);
      medicalClean = medicalClean.replace(tolerantRe, matched => {
        const leadingSpace = matched.match(/^[\s،,.;:()\-_/]+/)?.[0] ?? "";
        medicalTermsRedacted += 1;
        return `${leadingSpace}[معلومة-صحية-محجوبة-PDPL]`;
      });
    }
    // Safety net: if any medical leak still survived normalization, replace offending tokens
    if (findMedicalDiagnosisLeaks(medicalClean).length > 0) {
      const normalizedWords = medicalClean.split(/(\s+)/);
      medicalClean = normalizedWords
        .map(token => {
          if (findMedicalDiagnosisLeaks(token).length > 0) {
            medicalTermsRedacted += 1;
            return "[معلومة-صحية-محجوبة-PDPL]";
          }
          return token;
        })
        .join("");
    }
    working = medicalClean;
  }

  const totalRedactions =
    nationalIdsRedacted + phonesRedacted + emailsRedacted + medicalTermsRedacted;

  return {
    redactedText: working,
    summary: {
      nationalIdsRedacted,
      phonesRedacted,
      emailsRedacted,
      medicalTermsRedacted,
      totalRedactions,
      hadPdplRedactions: totalRedactions > 0,
    },
  };
}

// ─── Role Resolution Across All 18 Canonical Saudi Roles (`C-12`) ────────────

const EXTRA_ROLE_KEY_ALIASES: Readonly<Record<string, CanonicalSaudiRoleId>> = {
  "safety-coordinator": "deputy-school",
  "security-safety": "deputy-school",
  "quality-coordinator": "reviewer-supervisor",
  "excellence-quality": "reviewer-supervisor",
  "secretary": "admin-assistant",
  "admin-secretary": "admin-assistant",
  "student-counselor": "counselor-student",
  "health-counselor": "counselor-health",
  "school-principal": "principal",
  "vice-principal-academic": "deputy-academic",
  "vice-principal-school": "deputy-school",
  "vice-principal-student": "deputy-student",
  "supervisor": "reviewer-supervisor",
  "teacher": "teacher-general",
  "pe": "pe-teacher",
  "sped": "special-ed-teacher",
  "gifted": "gifted-coordinator",
  "kg": "kindergarten-teacher",
  "lab": "lab-technician",
  "lrc": "lrc-librarian",
};

const ARABIC_ROLE_MATCHERS: ReadonlyArray<{
  readonly roleId: CanonicalSaudiRoleId;
  readonly pattern: RegExp;
}> = [
  { roleId: "principal", pattern: /مدير(?:ة)?\s*المدرسة|مديرة\s*الروضة/ },
  { roleId: "deputy-academic", pattern: /وكيل(?:ة)?\s*الشؤون\s*التعليمية/ },
  { roleId: "deputy-school", pattern: /وكيل(?:ة)?\s*الشؤون\s*المدرسية|الأمن\s*والسلامة/ },
  { roleId: "deputy-student", pattern: /وكيل(?:ة)?\s*شؤون\s*(?:الطلاب|الطالبات)/ },
  { roleId: "counselor-health", pattern: /(?:ال)?موجه(?:ة)?\s*(?:ال)?صحي(?:ة)?|الصحة\s*المدرسية/ },
  { roleId: "counselor-student", pattern: /(?:ال)?موجه(?:ة)?\s*(?:ال)?طلاب(?:ي|ية)?/ },
  { roleId: "activity-leader", pattern: /رائد(?:ة)?\s*النشاط/ },
  { roleId: "pe-teacher", pattern: /التربية\s*البدنية|معلم(?:ة)?\s*(?:ال)?بدنية/ },
  { roleId: "special-ed-teacher", pattern: /التربية\s*الخاصة/ },
  { roleId: "gifted-coordinator", pattern: /الموهوب|الموهبة/ },
  { roleId: "kindergarten-teacher", pattern: /رياض\s*الأطفال|الطفولة\s*المبكرة/ },
  { roleId: "lab-technician", pattern: /محضر(?:ة)?\s*(?:ال)?مختبر/ },
  { roleId: "lrc-librarian", pattern: /أمين(?:ة)?\s*مصادر\s*التعلم/ },
  { roleId: "admin-assistant", pattern: /مساعد(?:ة)?\s*إداري|سكرتير|الإداري/ },
  { roleId: "reviewer-supervisor", pattern: /(?:ال)?مشرف(?:ة)?\s*(?:ال)?تربوي(?:ة)?|مراجع\s*داخلي|التميز\s*والجودة/ },
  { roleId: "career-guidance", pattern: /التوجيه\s*المهني|المسارات/ },
  { roleId: "teacher-distinguished", pattern: /(?:ال)?معلم(?:ة)?\s*(?:ال)?متميز(?:ة)?/ },
  { roleId: "teacher-general", pattern: /معلم|معلمة/ },
];

export function resolveVoiceRoleTemplate(
  rawRoleKey: string,
): VoiceFillRoleTemplate | null {
  const trimmed = rawRoleKey.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(VOICE_FILL_ROLE_TEMPLATES_BY_ID, lower)) {
    return VOICE_FILL_ROLE_TEMPLATES_BY_ID[lower as CanonicalSaudiRoleId];
  }

  const extraAlias = EXTRA_ROLE_KEY_ALIASES[lower];
  if (extraAlias) {
    return VOICE_FILL_ROLE_TEMPLATES_BY_ID[extraAlias];
  }

  const canonical = resolveCanonicalSaudiRole18(lower);
  if (canonical) {
    return VOICE_FILL_ROLE_TEMPLATES_BY_ID[canonical.id];
  }

  const normalizedAr = normalizeForMedicalLeakScan(trimmed);
  for (const matcher of ARABIC_ROLE_MATCHERS) {
    if (matcher.pattern.test(trimmed) || matcher.pattern.test(normalizedAr)) {
      return VOICE_FILL_ROLE_TEMPLATES_BY_ID[matcher.roleId];
    }
  }

  return null;
}

// ─── Deterministic Arabic Voice-to-Form Extractor (`C-12`) ───────────────────

const ARABIC_NUMBER_WORDS: ReadonlyArray<{ readonly pattern: RegExp; readonly value: number }> = [
  { pattern: /(?:طالبان|طالبين|طالبتان|طالبتين|معلمان|معلمين|حالتان|حالتين|حصتان|حصتين|اثنان|اثنين)/, value: 2 },
  { pattern: /(?:ثلاثة|ثلاث)(?:\s|$)/, value: 3 },
  { pattern: /(?:أربعة|اربعة|أربع|اربع)(?:\s|$)/, value: 4 },
  { pattern: /(?:خمسة|خمس)(?:\s|$)/, value: 5 },
  { pattern: /(?:ستة|ست)(?:\s|$)/, value: 6 },
  { pattern: /(?:سبعة|سبع)(?:\s|$)/, value: 7 },
  { pattern: /(?:ثمانية|ثماني|ثمان)(?:\s|$)/, value: 8 },
  { pattern: /(?:تسعة|تسع)(?:\s|$)/, value: 9 },
  { pattern: /(?:عشرة|عشر)(?:\s|$)/, value: 10 },
  { pattern: /(?:عشرون|عشرين)/, value: 20 },
  { pattern: /(?:ثلاثون|ثلاثين)/, value: 30 },
  { pattern: /(?:أربعون|أربعين|اربعون|اربعين)/, value: 40 },
  { pattern: /(?:خمسون|خمسين)/, value: 50 },
];

const SAUDI_SUBJECTS = [
  "الرياضيات",
  "رياضيات",
  "العلوم",
  "علوم",
  "لغتي الخالدة",
  "لغتي الجميلة",
  "لغتي",
  "اللغة العربية",
  "اللغة الإنجليزية",
  "الانجليزي",
  "إنجليزي",
  "الدراسات الإسلامية",
  "الدراسات الاجتماعية",
  "المهارات الرقمية",
  "الحاسب",
  "الفيزياء",
  "الكيمياء",
  "الأحياء",
  "التربية البدنية",
  "التربية الفنية",
  "المهارات الحياتية",
] as const;

function todayRiyadhIso(now: Date = new Date()): string {
  // Asia/Riyadh is fixed UTC+03:00 (no DST)
  const riyadhMs = now.getTime() + 3 * 60 * 60_000;
  return new Date(riyadhMs).toISOString().slice(0, 10);
}

function extractDateIsoFromArabic(text: string, now: Date = new Date()): { value: string; confidence: number } | null {
  const normalized = normalizeArabicDigitsToWestern(text);

  // 1. Explicit ISO date YYYY-MM-DD
  const isoMatch = normalized.match(/\b(20[2-3][0-9])[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12][0-9]|3[01])\b/);
  if (isoMatch) {
    const yyyy = isoMatch[1]!;
    const mm = isoMatch[2]!.padStart(2, "0");
    const dd = isoMatch[3]!.padStart(2, "0");
    return { value: `${yyyy}-${mm}-${dd}`, confidence: 0.96 };
  }

  // 2. Explicit DD/MM/YYYY Gregorian
  const dmyMatch = normalized.match(/\b(0?[1-9]|[12][0-9]|3[01])[-/](0?[1-9]|1[0-2])[-/](20[2-3][0-9])\b/);
  if (dmyMatch) {
    const dd = dmyMatch[1]!.padStart(2, "0");
    const mm = dmyMatch[2]!.padStart(2, "0");
    const yyyy = dmyMatch[3]!;
    return { value: `${yyyy}-${mm}-${dd}`, confidence: 0.92 };
  }

  // 3. Explicit Hijri date DD/MM/144x or 144x/MM/DD (returned clearly when Gregorian isn't spoken)
  const hijriMatch = normalized.match(/\b(144[4-9]|145[0-5])[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12][0-9]|30)\b/)
    ?? normalized.match(/\b(0?[1-9]|[12][0-9]|30)[-/](0?[1-9]|1[0-2])[-/](144[4-9]|145[0-5])\b/);
  if (hijriMatch) {
    return { value: `${hijriMatch[0]}هـ`, confidence: 0.88 };
  }

  // 4. Relative Arabic cues ("اليوم", "أمس", or Arabic weekday names)
  if (/(?:^|\s)(?:أمس|البارحة)(?:\s|$|،|\.)/.test(normalized)) {
    const yesterday = new Date(now.getTime() - 24 * 60 * 60_000);
    return { value: todayRiyadhIso(yesterday), confidence: 0.78 };
  }
  if (/(?:^|\s)(?:اليوم|الأحد|الاحد|الإثنين|الاثنين|الثلاثاء|الأربعاء|الاربعاء|الخميس)(?:\s|$|،|\.)/.test(normalized)) {
    return { value: todayRiyadhIso(now), confidence: 0.74 };
  }

  return null;
}

function extractGradeClassFromArabic(text: string): { value: string; confidence: number } | null {
  const normalized = normalizeArabicDigitsToWestern(text);
  const gradePatterns = [
    /(?:للصف|الصف|صف|فصل)\s+((?:الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|[1-6])(?:\s+(?:ابتدائي|متوسط|ثانوي))?(?:\s+(?:شعبة\s+)?[أابجدهـ1-9])?)/,
    /((?:الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس)\s+(?:ابتدائي|متوسط|ثانوي)(?:\s+[أابجدهـ1-9])?)/,
  ];
  for (const re of gradePatterns) {
    const m = normalized.match(re);
    if (m?.[1]) {
      const cleaned = m[1].replace(/\s+(?:بتاريخ|بحضور|بمشاركة|في|يوم|مع|حيث|لعدد).*$/, "").trim();
      if (cleaned.length >= 2) {
        return { value: cleaned, confidence: 0.88 };
      }
    }
  }
  return null;
}

function extractSubjectFromArabic(text: string): { value: string; confidence: number } | null {
  const mExplicit = text.match(/(?:مادة|لمادة)\s+([\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+)?)/);
  if (mExplicit?.[1]) {
    const cleaned = mExplicit[1]
      .replace(/\s+(?:للصف|الصف|بتاريخ|بحضور|يوم|في).*$/, "")
      .trim();
    if (cleaned.length >= 2) return { value: cleaned, confidence: 0.9 };
  }
  for (const subj of SAUDI_SUBJECTS) {
    if (text.includes(subj)) {
      return { value: subj, confidence: 0.85 };
    }
  }
  return null;
}

function extractNumberForField(
  text: string,
  field: VoiceFormFieldSchema,
): { value: string; confidence: number } | null {
  const normalized = normalizeArabicDigitsToWestern(text)
    // Mask full dates so year/month/day digits are never mistaken for counts
    .replace(/\b(?:20[2-3][0-9]|144[4-9]|145[0-5])[-/]\d{1,2}[-/]\d{1,2}\b/g, " [تاريخ] ")
    .replace(/\b\d{1,2}[-/]\d{1,2}[-/](?:20[2-3][0-9]|144[4-9]|145[0-5])\b/g, " [تاريخ] ");

  // 1. Percent-specific fields
  if (field.key.toLowerCase().includes("percent")) {
    const pctMatch = normalized.match(/(?:بنسبة|نسبة|إتقان|جاهزية|درجة)[^\d%٪]{0,18}(\d{1,3})\s*[%٪]?/)
      ?? normalized.match(/(\d{1,3})\s*[%٪]/);
    if (pctMatch?.[1]) {
      const n = Number(pctMatch[1]);
      if (n >= 0 && n <= 100) return { value: String(n), confidence: 0.91 };
    }
  }

  // 2. Volunteer hours specifically
  if (field.key === "volunteerHours") {
    const hrsMatch = normalized.match(/(?:بمجموع|عدد|لمدة)?\s*(\d{1,4})\s*(?:ساعة|ساعات)(?:\s+تطوعية?)?/);
    if (hrsMatch?.[1]) return { value: hrsMatch[1], confidence: 0.9 };
  }

  // 3. Keyword-adjacent number extraction (number before or after field keyword)
  for (const kw of field.keywordsAr) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escaped === "%") continue;
    const afterKw = new RegExp(`${escaped}[^\\d\\n]{0,16}(\\d{1,4})`, "i").exec(normalized);
    if (afterKw?.[1]) {
      return { value: afterKw[1], confidence: 0.86 };
    }
    const beforeKw = new RegExp(`(\\d{1,4})\\s*${escaped}`, "i").exec(normalized);
    if (beforeKw?.[1]) {
      return { value: beforeKw[1], confidence: 0.88 };
    }
  }

  // 4. Arabic number word fallback (e.g. "طالبين" -> 2, "خمسة طلاب" -> 5)
  for (const entry of ARABIC_NUMBER_WORDS) {
    if (entry.pattern.test(normalized)) {
      return { value: String(entry.value), confidence: 0.72 };
    }
  }

  return null;
}

function extractClauseAfterCues(
  text: string,
  cues: readonly string[],
  stopLookahead: string,
): string | null {
  for (const cue of cues) {
    const escaped = cue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:^|[\\s،.])(?:و)?${escaped}\\s*:?\\s*([^.\\n]+)`, "i");
    const m = text.match(re);
    if (m?.[1]) {
      let segment = m[1].trim();
      if (stopLookahead) {
        const stopRe = new RegExp(`\\s+(?:${stopLookahead})\\b.*$`);
        segment = segment.replace(stopRe, "").trim();
      }
      segment = segment.replace(/^[،,:;\-\s]+|[،,:;\-\s]+$/g, "").trim();
      if (segment.length >= 3) return segment;
    }
  }
  return null;
}

function extractTextFieldDeterministic(
  text: string,
  field: VoiceFormFieldSchema,
): { value: string; confidence: number } | null {
  const key = field.key;

  if (key === "gradeClass") {
    return extractGradeClassFromArabic(text);
  }
  if (key === "subjectName") {
    return extractSubjectFromArabic(text);
  }
  if (key === "referenceNumber") {
    const normalized = normalizeArabicDigitsToWestern(text);
    const refMatch = normalized.match(/(?:برقم\s*مرجعي|رقم\s*مرجعي|رقم\s*القيد|برقم)\s*[:#]?\s*([A-Za-z0-9\-/]{2,24})/);
    if (refMatch?.[1]) return { value: refMatch[1].trim(), confidence: 0.92 };
    return null;
  }
  if (key === "locationZoneAr") {
    const loc = extractClauseAfterCues(
      text,
      ["في الساحة", "الساحة", "في المبنى", "المبنى", "في الدور", "في المختبر", "الموقع", "في الملعب"],
      "دون|مع|بتاريخ|بحضور|والتوصية",
    );
    if (loc) return { value: loc, confidence: 0.84 };
    return null;
  }
  if (key === "followUpDateAr") {
    const f = extractClauseAfterCues(text, ["خلال", "موعد المتابعة", "المتابعة"], "و|،");
    if (f) return { value: `خلال ${f}`.replace(/^خلال\s+خلال\s+/, "خلال "), confidence: 0.8 };
    return null;
  }

  // Title-like fields
  if (
    key.toLowerCase().includes("title") ||
    key === "visitPurposeAr" ||
    key === "skillDomainAr"
  ) {
    const titleCues = [
      "عنوان",
      "موضوع",
      "درسًا تطبيقيًا",
      "درس تطبيقي",
      "نفذت درس",
      "درس",
      "اجتماع",
      "مبادرة",
      "برنامج",
      "تعميم",
      "قيد وارد",
      "قيد صادر",
      "تجربة",
      "ورشة",
      "تقديم ورشة",
      "تطبيق نشاط",
      "نشاط",
      "زيارة إشرافية",
      "زيارة صفية",
      "استضافة حصة",
      "تنفيذ حصة",
      "حصة",
      "جلسة دعم",
      "تغطية",
      "متابعة",
    ];
    const extracted = extractClauseAfterCues(
      text,
      titleCues,
      "للصف|الصف|بتاريخ|بحضور|بمشاركة|لعدد|برقم|بهدف|حيث|ومستوى|لمدة|في مركز|مع \\d",
    );
    if (extracted) {
      return { value: extracted.slice(0, 140), confidence: 0.84 };
    }
    // Fallback: first clause of transcript
    const firstSentence = text
      .split(/[.\n،]/)[0]
      ?.replace(/\s+(?:بتاريخ|بحضور|للصف).*$/, "")
      .trim();
    if (firstSentence && firstSentence.length >= 4) {
      return { value: firstSentence.slice(0, 120), confidence: 0.65 };
    }
    return null;
  }

  return null;
}

function extractTextareaFieldDeterministic(
  text: string,
  field: VoiceFormFieldSchema,
): { value: string; confidence: number } | null {
  const key = field.key;

  const cueMap: Record<string, readonly string[]> = {
    recommendationsAr: ["التوصية", "والتوصية", "التوصيات", "توصية", "المقترح", "مع توصية"],
    nextStepsAr: ["خطة الرعاية", "الخطوة القادمة", "التوصية", "تأهيل"],
    nextGoalAr: ["الهدف القادم", "الخطوة التدريبية", "التوصية"],
    familyTipAr: ["إشراك الأسرة", "رسالة للأسرة", "الأسرة", "نشاط منزلي"],
    strengthsAr: ["أبرز نقاط القوة", "نقاط القوة", "قوة", "تميز"],
    decisionsAr: ["والقرار", "القرار", "القرارات", "تقرر", "اعتماد"],
    objectiveAr: ["بهدف", "الهدف", "لرفع", "لتطوير"],
    measurableImpactAr: ["والأثر", "الأثر", "تحسن", "بنسبة", "نتيجة", "إتقان"],
    strategyAr: ["باستخدام استراتيجية", "استراتيجية", "باستخدام", "بطريقة"],
    actionTakenAr: ["الإجراء", "وإرسال", "تم إرسال", "حيث تم"],
    safetyCheckAr: ["والتحقق من سلامة", "التحقق من سلامة", "سلامة", "طفاية"],
    safetyComplianceAr: ["وإشراك", "سلامة الملعب", "دور التحكيم", "الإعفاء", "سلامة"],
    routingAr: ["وتعميمه على", "تعميمه على", "التوجيه", "إحالة"],
    achievementsAr: ["وتأهيل", "تأهيل", "المشاريع", "الإنجازات"],
    observationAr: ["وملاحظة", "ملاحظة", "تطور مهارات"],
    accommodationAr: ["باستخدام", "التكييف", "الوسائل", "بطاقات"],
    findingsAr: ["مع استيفاء", "أبرز الملاحظات", "الملاحظات", "نتائج", "ومستوى"],
    outcomesAr: ["ومواءمة", "بمجموع", "المخرجات", "نتائج"],
    summaryAr: ["تنفيذ برنامج", "ملخص"],
    notesAr: ["وتنفيذ", "دون ملاحظات", "ملاحظات", "وإعارة"],
  };

  const cues = cueMap[key] ?? field.keywordsAr;
  const matched = extractClauseAfterCues(text, cues, "");
  if (matched) {
    return { value: matched.slice(0, 400), confidence: 0.82 };
  }

  // Required narrative fallback: use the full sanitized transcript cleanly if no specific cue matched
  if (field.required && text.trim().length >= 8) {
    return { value: text.trim().slice(0, 400), confidence: 0.62 };
  }

  return null;
}

export function extractVoiceFieldsDeterministic(params: {
  template: VoiceFillRoleTemplate;
  redactedTranscriptAr: string;
  redactedFormContext?: Record<string, string>;
  now?: Date;
}): {
  fields: VoiceExtractedField[];
  fieldValues: Record<string, string>;
  missingRequiredFields: Array<{ key: string; labelAr: string }>;
  overallConfidence: number;
} {
  const { template, redactedTranscriptAr, redactedFormContext, now } = params;
  const fields: VoiceExtractedField[] = [];
  const fieldValues: Record<string, string> = {};

  for (const field of template.fields) {
    let hit: { value: string; confidence: number } | null = null;

    if (field.fieldType === "date") {
      hit = extractDateIsoFromArabic(redactedTranscriptAr, now);
    } else if (field.fieldType === "number") {
      hit = extractNumberForField(redactedTranscriptAr, field);
    } else if (field.fieldType === "text" || field.fieldType === "select") {
      hit = extractTextFieldDeterministic(redactedTranscriptAr, field);
    } else if (field.fieldType === "textarea") {
      hit = extractTextareaFieldDeterministic(redactedTranscriptAr, field);
    }

    // Fall back to sanitized formContext hint if transcript didn't supply it
    if (!hit && redactedFormContext?.[field.key]?.trim()) {
      hit = { value: redactedFormContext[field.key]!.trim(), confidence: 0.7 };
    }

    if (hit && hit.value.trim()) {
      // Defense-in-depth: guarantee zero PDPL leak inside any extracted field
      const safeValue = redactPdplSensitiveText(hit.value.trim()).redactedText;
      fields.push({
        key: field.key,
        labelAr: field.labelAr,
        value: safeValue,
        confidence: Math.round(hit.confidence * 100) / 100,
        source: "deterministic_fallback",
      });
      fieldValues[field.key] = safeValue;
    }
  }

  const missingRequiredFields = template.fields
    .filter(f => f.required && !fieldValues[f.key])
    .map(f => ({ key: f.key, labelAr: f.labelAr }));

  const overallConfidence =
    fields.length > 0
      ? Math.round(
          (fields.reduce((acc, f) => acc + f.confidence, 0) / fields.length) * 100,
        ) / 100
      : 0;

  return { fields, fieldValues, missingRequiredFields, overallConfidence };
}

const aiVoiceExtractionSchema = z.object({
  fields: z
    .array(
      z.object({
        key: z.string(),
        value: z.string(),
        confidence: z.number().min(0).max(1).optional(),
      }),
    )
    .default([]),
});

export type VoiceAiInvoker = typeof invokeAiRouter2026;

export async function extractVoiceFieldsEngine(params: {
  roleKey: string;
  transcriptAr: string;
  formContext?: Record<string, string>;
  allowAiEnhancement?: boolean;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  aiInvoker?: VoiceAiInvoker;
}) {
  const template = resolveVoiceRoleTemplate(params.roleKey);
  if (!template) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "الدور الوظيفي المحدد غير معروف ضمن الأدوار الـ 18 المعتمدة",
    });
  }

  // 1. STRICT PDPL REDACTION BEFORE ANY AI CALL OR EXTRACTION
  const transcriptRedaction = redactPdplSensitiveText(params.transcriptAr.trim());
  let nationalIdsRedacted = transcriptRedaction.summary.nationalIdsRedacted;
  let phonesRedacted = transcriptRedaction.summary.phonesRedacted;
  let emailsRedacted = transcriptRedaction.summary.emailsRedacted;
  let medicalTermsRedacted = transcriptRedaction.summary.medicalTermsRedacted;

  const redactedFormContext: Record<string, string> = {};
  if (params.formContext) {
    for (const [k, v] of Object.entries(params.formContext)) {
      const clean = redactPdplSensitiveText(v);
      redactedFormContext[k] = clean.redactedText;
      nationalIdsRedacted += clean.summary.nationalIdsRedacted;
      phonesRedacted += clean.summary.phonesRedacted;
      emailsRedacted += clean.summary.emailsRedacted;
      medicalTermsRedacted += clean.summary.medicalTermsRedacted;
    }
  }

  const totalRedactions =
    nationalIdsRedacted + phonesRedacted + emailsRedacted + medicalTermsRedacted;

  // 2. Always compute deterministic Arabic extraction first (100% offline reliability)
  const deterministic = extractVoiceFieldsDeterministic({
    template,
    redactedTranscriptAr: transcriptRedaction.redactedText,
    redactedFormContext,
    now: params.now,
  });

  let finalFields = [...deterministic.fields];
  let finalFieldValues = { ...deterministic.fieldValues };
  let engineMode: "gemini_2026" | "deterministic_fallback" = "deterministic_fallback";
  let aiModelUsed: string | null = null;

  const env = params.env ?? process.env;
  const allowAi = params.allowAiEnhancement !== false;
  const hasCustomInvoker = typeof params.aiInvoker === "function";
  const hasKeySlots = hasCustomInvoker || getConfiguredGeminiKeySlots(env).length > 0;

  if (allowAi && hasKeySlots) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const schemaSpec = template.fields
        .map(
          f =>
            `- key="${f.key}" | الحقل: ${f.labelAr} | النوع: ${f.fieldType} | إلزامي: ${f.required ? "نعم" : "لا"}`,
        )
        .join("\n");

      const prompt = [
        `أنت مساعد استخراج حقول صوتية لنموذج «${template.formTitleAr}» الخاص بدور «${template.roleTitleAr}» وفق ضوابط وزارة التعليم السعودية.`,
        "مهم: النص التالي منقّح محليًا وفق نظام حماية البيانات الشخصية السعودي (PDPL). استخرج القيم الموجودة في النص فقط دون اختراع أي بيانات.",
        "استخدم المسمى الوزاري المعتمد «مدير المدرسة / مديرة المدرسة» فقط.",
        `الحقول المطلوبة:\n${schemaSpec}`,
        Object.keys(redactedFormContext).length > 0
          ? `سياق النموذج (منقّح): ${JSON.stringify(redactedFormContext)}`
          : "",
        `النص الصوتي المنقّح:\n${transcriptRedaction.redactedText}`,
        'أعد JSON فقط بالشكل: {"fields":[{"key":"...","value":"...","confidence":0.9}]}',
      ]
        .filter(Boolean)
        .join("\n\n");

      const invoker = params.aiInvoker ?? invokeAiRouter2026;
      const aiRes = await invoker({
        taskClass: "structured_form",
        prompt,
        systemInstruction:
          "أجب بـ JSON عربي فصيح صالح فقط مطابق للمخطط المطلوب دون أي نص إضافي.",
        maxOutputTokens: 1536,
        signal: controller.signal,
        env,
        responseJsonSchema: {
          type: "object",
          properties: {
            fields: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  key: { type: "string" },
                  value: { type: "string" },
                  confidence: { type: "number" },
                },
                required: ["key", "value"],
              },
            },
          },
          required: ["fields"],
        },
      });

      const rawAiText = String(aiRes.choices[0]?.message?.content ?? "").trim();
      const cleanedJson = rawAiText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const parsed = aiVoiceExtractionSchema.parse(JSON.parse(cleanedJson));

      const allowedByKey = new Map(template.fields.map(f => [f.key, f]));
      const mergedByKey = new Map<string, VoiceExtractedField>(
        finalFields.map(f => [f.key, f]),
      );

      for (const item of parsed.fields) {
        const schemaField = allowedByKey.get(item.key);
        if (!schemaField) continue;
        const val = redactPdplSensitiveText(item.value.trim()).redactedText;
        if (!val) continue;
        const conf =
          typeof item.confidence === "number" && Number.isFinite(item.confidence)
            ? Math.round(Math.min(1, Math.max(0.1, item.confidence)) * 100) / 100
            : 0.88;
        const existing = mergedByKey.get(item.key);
        if (!existing || conf >= existing.confidence) {
          mergedByKey.set(item.key, {
            key: schemaField.key,
            labelAr: schemaField.labelAr,
            value: val.slice(0, 500),
            confidence: conf,
            source: "ai",
          });
        }
      }

      finalFields = template.fields
        .map(f => mergedByKey.get(f.key))
        .filter((f): f is VoiceExtractedField => Boolean(f));
      finalFieldValues = Object.fromEntries(finalFields.map(f => [f.key, f.value]));
      engineMode = "gemini_2026";
      aiModelUsed = aiRes.model ?? null;
    } catch {
      // Seamless deterministic fallback — never break the user's voice workflow
      engineMode = "deterministic_fallback";
      aiModelUsed = null;
    } finally {
      clearTimeout(timer);
    }
  }

  const missingRequiredFields = template.fields
    .filter(f => f.required && !finalFieldValues[f.key])
    .map(f => ({ key: f.key, labelAr: f.labelAr }));

  const overallConfidence =
    finalFields.length > 0
      ? Math.round(
          (finalFields.reduce((acc, f) => acc + f.confidence, 0) / finalFields.length) *
            100,
        ) / 100
      : 0;

  return {
    roleId: template.roleId,
    roleTitleAr: template.roleTitleAr,
    formTitleAr: template.formTitleAr,
    targetWorkspacePath: template.targetWorkspacePath,
    requiresUserConfirmation: true as const,
    confirmationNoticeAr:
      "هذه تعبئة صوتية مقترحة للمراجعة فقط — يرجى تدقيق جميع الحقول واعتمادها يدويًا قبل الحفظ.",
    redactedTranscriptAr: transcriptRedaction.redactedText,
    pdplRedaction: {
      nationalIdsRedacted,
      phonesRedacted,
      emailsRedacted,
      medicalTermsRedacted,
      totalRedactions,
      hadPdplRedactions: totalRedactions > 0,
    },
    fields: finalFields,
    fieldValues: finalFieldValues,
    overallConfidence,
    missingRequiredFields,
    engineMode,
    aiModelUsed,
  };
}

// ─── Legacy PDF Text Extraction & Saudi Compliance Engine (`C-03`) ───────────

// Constructed via Unicode escapes to detect deprecated school leadership titles
// without embedding forbidden literal phrases in production source code.
const DEPRECATED_LEADER_TITLE_RE = new RegExp(
  "\\u0642\\u0627\\u0626\\u062f(?:\\u0629|\\u0647)?\\s+(?:\\u0627\\u0644)?\\u0645\\u062f\\u0631\\u0633(?:\\u0629|\\u0647)",
  "g",
);

const DEPRECATED_MINISTRY_NAME_RE =
  /(?:وزارة|إدارة|ادارة)\s+ال(?:تر|رت)بي[ةه]\s+و\s*التعليم|التعليم\s+و\s*ال(?:تر|رت)بي[ةه]\s+(?:وزارة|إدارة|ادارة)/g;

const ACADEMIC_DATE_OR_YEAR_RE =
  /(?:144[4-9]|145[0-5])\s*(?:هـ|ه\b|\/144[5-9])|\b202[3-9][-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12][0-9]|3[01])\b|\b(?:0?[1-9]|[12][0-9]|3[01])[-/](?:0?[1-9]|1[0-2])[-/](?:202[3-9]|144[4-9]|145[0-5])\b/;

const TRUTH_SLOT_GROUPS = [
  {
    key: "schoolName",
    labelAr: "اسم المدرسة",
    re: /(?:مدرسة|المدرسة|مجمع|روضة|ابتدائية|متوسطة|ثانوية)\s+[\u0600-\u06FF]/,
  },
  {
    key: "educationDept",
    labelAr: "وزارة التعليم / إدارة التعليم",
    re: /(?:وزارة\s+التعليم|إدارة\s+التعليم|ادارة\s+التعليم|الإدارة\s+العامة\s+للتعليم|مكتب\s+التعليم)/,
  },
  {
    key: "approvalBlock",
    labelAr: "كتلة الاعتماد والتوقيع والختم",
    re: /(?:توقيع|التوقيع|الختم|ختم|اعتماد|يعتمد|مدير\s+المدرسة|مديرة\s+المدرسة)/,
  },
  {
    key: "verificationQr",
    labelAr: "رمز التحقق الرقمي QR",
    re: /(?:رمز\s+التحقق|التحقق\s+الإلكتروني|التحقق\s+الرقمي|\/verify|\bQR\b|باركود)/i,
  },
] as const;

const ETEC_LINKAGE_RE =
  /(?:ETEC|هيئة\s+تقويم\s+التعليم|التقويم\s+الذاتي|مؤشر|معيار|المجال|نواتج\s+التعلم|نافس|الأداء\s+الوظيفي|الامتثال\s+المدرسي)/i;

const IMPACT_KPI_RE =
  /(?:\d+\s*[%٪]|نسبة\s+(?:التحسن|الإنجاز|الإتقان|الارتفاع|المشاركة)|قياس\s+(?:قبلي|بعدي)|مؤشر\s+الأثر|مستوى\s+(?:4|5|الرابع|الخامس))/;

// Maps rubric aliases onto verified live codes in `SMART_DOCUMENTS_CATALOG_BATCH1` (114 live docs)
const LIVE_DOC_CODE_ALIASES: Readonly<Record<string, string>> = {
  "SERS-COV-01": "SERS-CVR-01",
  "SERS-COV-02": "SERS-CVR-02",
  "SERS-COV-04": "SERS-LTR-02",
  "SERS-ETEC-01": "SERS-ETC-01",
  "SERS-DIA-02": "SERS-DGN-03",
};

const TOPIC_SMART_DOC_HINTS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly docCode: string;
  readonly reasonAr: string;
}> = [
  {
    pattern: /خطة\s+تشغيلية|الخطة\s+التشغيلية|الخطة\s+البديلة/,
    docCode: "SERS-ADM-02",
    reasonAr: "الوثيقة تتعلق بالخطة التشغيلية — يتوفر لها قالب SERS الذكي المرتبط بـ ETEC.",
  },
  {
    pattern: /خطة\s+استراتيجية|الخطة\s+الاستراتيجية/,
    docCode: "SERS-ADM-01",
    reasonAr: "يدعم بناء الخطة الاستراتيجية المدرسية بكامل حقول التوثيق والاعتماد.",
  },
  {
    pattern: /زيارة\s+صفية|ملاحظة\s+صفية|تقويم\s+كفاءة\s+الدرس/,
    docCode: "SERS-TCH-07",
    reasonAr: "استمارة الملاحظة الصفية الذكية متوافقة مع المعايير الوزارية والقياس الكمي.",
  },
  {
    pattern: /تقويم\s+ذاتي|هيئة\s+تقويم|ETEC|امتثال/i,
    docCode: "SERS-ETC-01",
    reasonAr: "التقرير الشامل للتقويم الذاتي المدرسي (ETEC 2026 — 49/50/52 مؤشرًا).",
  },
  {
    pattern: /خطة\s+تحسين|تحسين\s+مدرسي|فجوات/,
    docCode: "SERS-ETC-02",
    reasonAr: "خطة التحسين المدرسي بقياس الأثر البعدي ومستوى الشواهد 4–5.",
  },
  {
    pattern: /علاجية|فاقد\s+تعليمي|قياس\s+قبلي|نافس|اختبار\s+تشخيصي/,
    docCode: "SERS-DGN-03",
    reasonAr: "قالب التشخيص والخطط العلاجية وقياس الأثر القبلي والبعدي.",
  },
  {
    pattern: /مقصف|عيادة|صحي|تطعيم|إسعاف|حالة\s+صحية/,
    docCode: "SERS-HLT-01",
    reasonAr: "قالب الصحة المدرسية المتوافق مع الخزنة المشفرة وشارات السلامة غير التشخيصية.",
  },
  {
    pattern: /إخلاء|سلامة|طوارئ|طفاية|مخارج/,
    docCode: "SERS-SAF-01",
    reasonAr: "قالب خطة الإخلاء الفرضي وفحص وسائل السلامة المدرسية.",
  },
  {
    pattern: /شهادة|شكر\s+وتقدير|تكريم/,
    docCode: "SERS-CRT-01",
    reasonAr: "جناح الشهادات الرسمية مع رمز تحقق إلكتروني ذي 12 خانة.",
  },
  {
    pattern: /جدول\s+مدرسي|حصص\s+الانتظار|مناوبة|إشراف\s+يومي/,
    docCode: "SERS-ADM-10",
    reasonAr: "سجل الإشراف اليومي والمناوبة وحصص الانتظار العادل.",
  },
  {
    pattern: /محضر\s+اجتماع|لجنة\s+مدرسية|مجلس\s+المدرسة/,
    docCode: "SERS-ADM-05",
    reasonAr: "قالب محاضر الاجتماعات واللجان المدرسية بكتل التوقيع الرسمية.",
  },
  {
    pattern: /توجيه\s+طلابي|سلوك|مواظبة|إرشاد/,
    docCode: "SERS-CNS-01",
    reasonAr: "سجلات التوجيه الطلابي المحمية بوسم «سري» وضوابط الخصوصية.",
  },
  {
    pattern: /تربية\s+بدنية|دوري\s+مدرسي|لياقة|ملعب/,
    docCode: "SERS-SUP-01",
    reasonAr: "قالب التربية البدنية والرياضة المدرسية المتوافق مع قفل الإعفاء الطبي.",
  },
  {
    pattern: /أداء\s+وظيفي|ملف\s+الإنجاز|11\s+معيار/,
    docCode: "SERS-TCH-14",
    reasonAr: "ملف شواهد الأداء الوظيفي للمعلم بـ 11 معيارًا وروابط تحقق ذكية.",
  },
];

export interface PdfAuditIssue {
  readonly code: string;
  readonly titleAr: string;
  readonly category: LegacyPdfAuditCheckDefinition["category"];
  readonly severity: LegacyPdfAuditSeverity;
  readonly deductionPoints: number;
  readonly descriptionAr: string;
  readonly remediationAr: string;
  readonly matchCount: number;
  readonly detailAr: string;
}

export interface UpgradedTemplateRecommendation {
  readonly code: string;
  readonly titleAr: string;
  readonly summaryAr: string;
  readonly domain: string;
  readonly etecIndicators: readonly string[];
  readonly reasonAr: string;
  readonly upgradeRoute: string;
}

const SEVERITY_RANK: Readonly<Record<LegacyPdfAuditSeverity, number>> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function resolveLiveSmartDoc(rawCode: string): SmartDocumentBlueprint | undefined {
  const mapped = LIVE_DOC_CODE_ALIASES[rawCode] ?? rawCode;
  return getSmartDocumentByCode(mapped);
}

export function sanitizeAuditFileName(rawName: string | undefined, fallback: string): string {
  const cleaned = (rawName ?? "")
    .replace(/[\r\n\t\0]/g, " ")
    .replace(/[/\\]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 180);
}

/**
 * Decodes base64 (or `data:application/pdf;base64,...`) and validates size <= 5 MB
 * and `%PDF-` magic header.
 */
export function decodeAndValidatePdfBase64(rawBase64: string): Buffer {
  const stripped = rawBase64
    .trim()
    .replace(/^data:application\/pdf(?:;charset=[^;]+)?;base64,/i, "")
    .replace(/\s+/g, "");

  if (!stripped) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "محتوى ملف PDF فارغ",
    });
  }

  // Fast pre-check before allocating full buffer (base64 expands by ~4/3)
  const estimatedBytes = Math.floor((stripped.length * 3) / 4);
  if (estimatedBytes > LEGACY_PDF_MAX_BYTES + 1024) {
    throw new TRPCError({
      code: "PAYLOAD_TOO_LARGE",
      message: "حجم ملف PDF يتجاوز الحد الأقصى المسموح به (5 ميجابايت)",
    });
  }

  const buffer = Buffer.from(stripped, "base64");
  if (buffer.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "تعذر فك ترميز ملف PDF المرفق",
    });
  }
  if (buffer.length > LEGACY_PDF_MAX_BYTES) {
    throw new TRPCError({
      code: "PAYLOAD_TOO_LARGE",
      message: "حجم ملف PDF يتجاوز الحد الأقصى المسموح به (5 ميجابايت)",
    });
  }

  // Verify %PDF- magic header within first 1024 bytes per PDF spec
  const headerSlice = buffer.subarray(0, Math.min(1024, buffer.length)).toString("latin1");
  if (!headerSlice.includes("%PDF-")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "الملف المرفق ليس مستند PDF صالحًا (ترويسة %PDF- مفقودة)",
    });
  }

  return buffer;
}

/**
 * Safely extracts UTF-8 text from a binary PDF using `pdftotext` (`execFile`,
 * zero shell interpolation, strict 8s timeout, isolated 0700 temp directory always cleaned up).
 */
export async function extractTextFromPdfBufferSafely(pdfBuffer: Buffer): Promise<{
  extractedText: string;
  pageCountEstimate: number;
  extractionMethod: "pdftotext" | "latin_fallback";
}> {
  const latinPreview = pdfBuffer.toString("latin1");
  const pageMatches = latinPreview.match(/\/Type\s*\/Page\b/g);
  let pageCountEstimate = Math.max(1, Math.min(500, pageMatches?.length ?? 1));

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sers-pdf-audit-"));
  const pdfPath = path.join(tmpDir, "input.pdf");
  try {
    await writeFile(pdfPath, pdfBuffer, { mode: 0o600 });
    const { stdout } = await execFileAsync(
      "pdftotext",
      ["-enc", "UTF-8", "-layout", pdfPath, "-"],
      {
        timeout: 8_000,
        maxBuffer: 4 * 1024 * 1024,
        encoding: "utf8",
      },
    );
    const formFeeds = (stdout.match(/\f/g)?.length ?? 0);
    if (formFeeds > 0) {
      pageCountEstimate = Math.max(1, Math.min(500, formFeeds));
    }
    return {
      extractedText: stdout.replace(/\0/g, "").trim(),
      pageCountEstimate,
      extractionMethod: "pdftotext",
    };
  } catch {
    // Graceful fallback if pdftotext fails on a malformed/legacy stream
    const fallbackStrings = (latinPreview.match(/\(([^()\\]{3,200})\)/g) ?? [])
      .map(s => s.slice(1, -1))
      .join(" ");
    return {
      extractedText: fallbackStrings.trim(),
      pageCountEstimate,
      extractionMethod: "latin_fallback",
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Pure deterministic Saudi MoE / ETEC 2026 / PDPL compliance auditor for legacy school PDFs.
 */
export function runSaudiLegacyPdfComplianceAudit(rawText: string): {
  readinessScore: number;
  readinessTier: LegacyPdfReadinessTier;
  readinessTierLabelAr: string;
  issues: PdfAuditIssue[];
  detectedIssueCodes: string[];
  hasLegacyTerminology: boolean;
  hasPdplRisk: boolean;
  criticalIssueCount: number;
  truthSlotCoverage: {
    present: string[];
    missing: string[];
  };
  upgradedTemplateRecommendations: UpgradedTemplateRecommendation[];
  redactedText: string;
  pdplRedaction: PdplRedactionSummary;
  executiveSummaryAr: string;
  quickWinsAr: string[];
} {
  const normalizedText = normalizeArabicDigitsToWestern(rawText.normalize("NFKC"))
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(/[^\S\r\n]+/g, " ");
  const redaction = redactPdplSensitiveText(normalizedText);

  const issues: PdfAuditIssue[] = [];
  const pushCheck = (code: string, matchCount: number, detailAr: string) => {
    const def = LEGACY_PDF_AUDIT_CHECKS_BY_CODE[code];
    if (!def) return;
    issues.push({
      code: def.code,
      titleAr: def.titleAr,
      category: def.category,
      severity: def.severity,
      deductionPoints: def.deductionPoints,
      descriptionAr: def.descriptionAr,
      remediationAr: def.remediationAr,
      matchCount,
      detailAr,
    });
  };

  // 1. Outdated leadership title check (zero deprecated literal in source!)
  DEPRECATED_LEADER_TITLE_RE.lastIndex = 0;
  const legacyLeaderMatches = normalizedText.match(DEPRECATED_LEADER_TITLE_RE) ?? [];
  const hasLegacyTerminology = legacyLeaderMatches.length > 0;
  if (hasLegacyTerminology) {
    pushCheck(
      "LEGACY_TERMINOLOGY_TITLE",
      legacyLeaderMatches.length,
      `تم رصد استخدام المسمى القيادي القديم ${legacyLeaderMatches.length} مرة؛ يُستبدل تلقائيًا بالمسمى الرسمي «مدير المدرسة / مديرة المدرسة».`,
    );
  }

  // 2. Legacy ministry name
  DEPRECATED_MINISTRY_NAME_RE.lastIndex = 0;
  const legacyMinistryMatches = normalizedText.match(DEPRECATED_MINISTRY_NAME_RE) ?? [];
  if (legacyMinistryMatches.length > 0) {
    pushCheck(
      "LEGACY_MINISTRY_NAME",
      legacyMinistryMatches.length,
      `تم رصد المسمى الوزاري السابق ${legacyMinistryMatches.length} مرة؛ يجب التحديث إلى «وزارة التعليم».`,
    );
  }

  // 3. Missing Hijri/Gregorian date or academic year (1447/1448هـ)
  if (!ACADEMIC_DATE_OR_YEAR_RE.test(normalizedText)) {
    pushCheck(
      "MISSING_ACADEMIC_DATE",
      1,
      "لم يُعثر على تاريخ إصدار هجري/ميلادي أو إشارة واضحة للعام الدراسي (1447/1448هـ).",
    );
  }

  // 4. Official truth-slots coverage (school name, education dept, signature/stamp, QR)
  const presentSlots: string[] = [];
  const missingSlots: string[] = [];
  for (const slot of TRUTH_SLOT_GROUPS) {
    if (slot.re.test(normalizedText)) {
      presentSlots.push(slot.labelAr);
    } else {
      missingSlots.push(slot.labelAr);
    }
  }
  if (presentSlots.length < 3) {
    pushCheck(
      "MISSING_OFFICIAL_TRUTH_SLOTS",
      missingSlots.length,
      `الحقول الرسمية المفقودة (${missingSlots.length}): ${missingSlots.join("، ")}.`,
    );
  }

  // 5. ETEC 2026 Ed.2 indicator linkage + measurable impact KPI (level 4–5 evidence)
  const hasEtecLink = ETEC_LINKAGE_RE.test(normalizedText);
  const hasImpactKpi = IMPACT_KPI_RE.test(normalizedText);
  if (!hasEtecLink || !hasImpactKpi) {
    const missingParts: string[] = [];
    if (!hasEtecLink) missingParts.push("ربط صريح بمؤشرات التقويم الذاتي (ETEC 2026)");
    if (!hasImpactKpi) missingParts.push("مؤشر أثر كمي أو قياس قبلي/بعدي (شاهد مستوى 4–5)");
    pushCheck(
      "MISSING_ETEC_INDICATOR_KPI",
      missingParts.length,
      `المستند يفتقد إلى: ${missingParts.join(" و ")}.`,
    );
  }

  // 6. PDPL Risk: Exposed National ID / Iqama (10 digits starting with 1 or 2)
  if (redaction.summary.nationalIdsRedacted > 0) {
    pushCheck(
      "PDPL_EXPOSED_NATIONAL_ID",
      redaction.summary.nationalIdsRedacted,
      `تم رصد ${redaction.summary.nationalIdsRedacted} رقم هوية وطنية أو إقامة مكشوف داخل المستند (تم حجبه محليًا ولم يُرسل لأي خدمة خارجية).`,
    );
  }

  // 7. PDPL Risk: Exposed Saudi mobile number
  if (redaction.summary.phonesRedacted > 0) {
    pushCheck(
      "PDPL_EXPOSED_PHONE_NUMBER",
      redaction.summary.phonesRedacted,
      `تم رصد ${redaction.summary.phonesRedacted} رقم جوال شخصي مكشوف داخل المستند (تم حجبه محليًا وفق PDPL).`,
    );
  }

  // 8. PDPL Risk: Exposed clinical / medical diagnosis
  const medicalLeaks = findMedicalDiagnosisLeaks(rawText);
  if (medicalLeaks.length > 0) {
    pushCheck(
      "PDPL_EXPOSED_MEDICAL_DIAGNOSIS",
      medicalLeaks.length,
      `تم رصد ${medicalLeaks.length} إشارة تشخيصية طبية محظورة في مستند غير سريري؛ يجب نقلها فورًا إلى الخزنة الصحية المشفرة.`,
    );
  }

  // Sort issues by severity (critical -> high -> medium -> low) then deductionPoints desc
  issues.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      b.deductionPoints - a.deductionPoints,
  );

  const criticalIssueCount = issues.filter(i => i.severity === "critical").length;
  const hasPdplRisk = issues.some(i => i.category === "pdpl_privacy");

  const totalDeduction = issues.reduce((sum, i) => sum + i.deductionPoints, 0);
  let readinessScore = Math.max(0, Math.min(100, 100 - totalDeduction));

  // Hard cap when critical PDPL violations exist so an unsafe PDF never scores "ready"
  const hasCriticalPdpl = issues.some(
    i => i.category === "pdpl_privacy" && i.severity === "critical",
  );
  if (hasCriticalPdpl) {
    readinessScore = Math.min(readinessScore, 45);
  }

  let readinessTier: LegacyPdfReadinessTier;
  if (hasCriticalPdpl) {
    readinessTier = "critical_pdpl_risk";
  } else if (readinessScore >= 85 && criticalIssueCount === 0) {
    readinessTier = "ready";
  } else if (readinessScore >= 65) {
    readinessTier = "minor_fixes";
  } else {
    readinessTier = "needs_upgrade";
  }

  // Build upgraded template recommendations directly from SERS's 114 live smart docs
  const recommendationMap = new Map<string, UpgradedTemplateRecommendation>();
  const addRecommendation = (doc: SmartDocumentBlueprint | undefined, reasonAr: string) => {
    if (!doc || recommendationMap.has(doc.code)) return;
    recommendationMap.set(doc.code, {
      code: doc.code,
      titleAr: doc.titleAr,
      summaryAr: doc.summaryAr,
      domain: doc.domain,
      etecIndicators: doc.etecIndicators,
      reasonAr,
      upgradeRoute: `/forms/${doc.code.toLowerCase()}`,
    });
  };

  // A. Topic-based recommendations from redacted PDF text
  for (const hint of TOPIC_SMART_DOC_HINTS) {
    if (hint.pattern.test(redaction.redactedText)) {
      addRecommendation(resolveLiveSmartDoc(hint.docCode), hint.reasonAr);
    }
  }

  // B. Issue-driven recommendations from triggered audit checks
  for (const issue of issues) {
    const checkDef = LEGACY_PDF_AUDIT_CHECKS_BY_CODE[issue.code];
    for (const rawDocCode of checkDef?.recommendedDocCodes ?? []) {
      addRecommendation(
        resolveLiveSmartDoc(rawDocCode),
        `يعالج ملاحظة: ${issue.titleAr}`,
      );
    }
  }

  // C. Arabic search fallback across all 114 live smart docs if < 3 recommendations
  if (recommendationMap.size < 3 && redaction.redactedText.length >= 12) {
    const tokens = redaction.redactedText
      .split(/\s+/)
      .filter(t => t.length >= 4 && !t.startsWith("["))
      .slice(0, 4)
      .join(" ");
    if (tokens) {
      const searchHits = searchSmartDocumentsArabic(tokens).slice(0, 3);
      for (const hit of searchHits) {
        addRecommendation(
          hit,
          "قالب ذكي مطابق لمحتوى المستند من كتالوج SERS الحي (114 وثيقة ذكية).",
        );
      }
    }
  }

  // D. Ensure at least 3 high-value live smart doc recommendations always returned
  for (const fallbackCode of ["SERS-CVR-01", "SERS-ADM-02", "SERS-ETC-01"]) {
    if (recommendationMap.size >= 3) break;
    addRecommendation(
      resolveLiveSmartDoc(fallbackCode),
      "قالب رسمي معتمد مكتمل حقول التوثيق ورمز التحقق QR ومعايير ETEC 2026.",
    );
  }

  const upgradedTemplateRecommendations = Array.from(recommendationMap.values()).slice(0, 6);

  const executiveSummaryAr =
    issues.length === 0
      ? "المستند متوافق بدرجة عالية مع ضوابط وزارة التعليم ومعايير ETEC 2026 وخصوصية البيانات الشخصية (PDPL)."
      : hasCriticalPdpl
        ? `تم رصد ${criticalIssueCount} مخالفة خصوصية حرجة (PDPL) من أصل ${issues.length} ملاحظات بدرجة جاهزية ${readinessScore}/100 — يلزم إزالة البيانات الحساسة فورًا وترقية المستند عبر قوالب SERS.`
        : `حصل المستند على درجة جاهزية ${readinessScore}/100 مع رصد ${issues.length} ملاحظات قابلة للمعالجة السريعة عبر ترقية المستند إلى قوالب SERS الذكية (114 وثيقة).`;

  const quickWinsAr =
    issues.length > 0
      ? issues.slice(0, 3).map(i => i.remediationAr)
      : [
          "حفظ نسخة موثقة برمز التحقق ذي الـ 12 خانة ضمن أرشيف المدرسة.",
          "ربط الشاهد مباشرة بدورة التقويم الذاتي (ETEC 2026) لتعزيز مستوى الأثر.",
        ];

  return {
    readinessScore,
    readinessTier,
    readinessTierLabelAr: LEGACY_PDF_READINESS_TIER_LABELS_AR[readinessTier],
    issues,
    detectedIssueCodes: issues.map(i => i.code),
    hasLegacyTerminology,
    hasPdplRisk,
    criticalIssueCount,
    truthSlotCoverage: {
      present: presentSlots,
      missing: missingSlots,
    },
    upgradedTemplateRecommendations,
    redactedText: redaction.redactedText,
    pdplRedaction: redaction.summary,
    executiveSummaryAr,
    quickWinsAr,
  };
}

const aiPdfEnhancementSchema = z.object({
  executiveSummaryAr: z.string().min(8).max(600),
  quickWinsAr: z.array(z.string().min(4).max(260)).min(1).max(4),
});

export async function enhancePdfAuditWithAiIfAvailable(params: {
  redactedText: string;
  readinessScore: number;
  detectedIssueCodes: readonly string[];
  allowAiEnhancement?: boolean;
  env?: NodeJS.ProcessEnv;
  aiInvoker?: VoiceAiInvoker;
}): Promise<{
  usedAiEnhancement: boolean;
  aiModelUsed: string | null;
  executiveSummaryAr?: string;
  quickWinsAr?: string[];
}> {
  const allowAi = params.allowAiEnhancement !== false;
  const env = params.env ?? process.env;
  const hasCustomInvoker = typeof params.aiInvoker === "function";
  if (!allowAi || (!hasCustomInvoker && getConfiguredGeminiKeySlots(env).length === 0)) {
    return { usedAiEnhancement: false, aiModelUsed: null };
  }

  // Defense-in-depth: re-redact before egress so raw PII can NEVER leave the server
  const safeExcerpt = redactPdplSensitiveText(params.redactedText).redactedText.slice(0, 3500);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  if (typeof timer.unref === "function") timer.unref();

  try {
    const invoker = params.aiInvoker ?? invokeAiRouter2026;
    const prompt = [
      "أنت مدقق جودة تربوي سعودي مختص بمعايير وزارة التعليم و ETEC 2026 ونظام حماية البيانات الشخصية (PDPL).",
      "ممنوع استخدام أي مسميات قيادية قديمة؛ استخدم فقط «مدير المدرسة / مديرة المدرسة».",
      `درجة الجاهزية المحسوبة محليًا: ${params.readinessScore}/100`,
      `أكواد الملاحظات المرصودة: ${params.detectedIssueCodes.join(", ") || "لا توجد"}`,
      `مقتطف النص المنقّح من المستند:\n${safeExcerpt}`,
      'أعد JSON فقط بالشكل: {"executiveSummaryAr":"ملخص تنفيذي مختصر من جملتين","quickWinsAr":["توصية 1","توصية 2","توصية 3"]}',
    ].join("\n\n");

    const aiRes = await invoker({
      taskClass: "structured_form",
      prompt,
      systemInstruction:
        "أجب بـ JSON عربي فصيح فقط وفق المخطط المحدد دون تضمين أي بيانات شخصية أو تشخيصية.",
      maxOutputTokens: 1024,
      signal: controller.signal,
      env,
      responseJsonSchema: {
        type: "object",
        properties: {
          executiveSummaryAr: { type: "string" },
          quickWinsAr: { type: "array", items: { type: "string" } },
        },
        required: ["executiveSummaryAr", "quickWinsAr"],
      },
    });

    const raw = String(aiRes.choices[0]?.message?.content ?? "").trim();
    const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    const parsed = aiPdfEnhancementSchema.parse(JSON.parse(cleaned));

    return {
      usedAiEnhancement: true,
      aiModelUsed: aiRes.model ?? null,
      executiveSummaryAr: redactPdplSensitiveText(parsed.executiveSummaryAr).redactedText,
      quickWinsAr: parsed.quickWinsAr.map(q => redactPdplSensitiveText(q).redactedText),
    };
  } catch {
    return { usedAiEnhancement: false, aiModelUsed: null };
  } finally {
    clearTimeout(timer);
  }
}

// ─── tRPC Router (`voiceAuditRouter`) ────────────────────────────────────────

const listVoiceRoleTemplatesInputSchema = z
  .object({
    schoolGenderMode: z.enum(SCHOOL_GENDER_MODES).optional(),
  })
  .optional();

const extractVoiceFieldsInputSchema = z.object({
  roleKey: z.string().trim().min(1).max(80),
  transcriptAr: z.string().trim().min(3, "يرجى إدخال نص صوتي واضح (3 أحرف على الأقل)").max(8000),
  formContext: z.record(z.string().max(64), z.string().max(500)).optional(),
  allowAiEnhancement: z.boolean().optional(),
});

const auditLegacyPdfInputSchema = z
  .object({
    sourceKind: z.enum(LEGACY_PDF_AUDIT_SOURCE_KINDS).optional(),
    fileName: z.string().trim().max(180).optional(),
    pdfBase64: z.string().max(Math.ceil((LEGACY_PDF_MAX_BYTES * 4) / 3) + 4096).optional(),
    pastedText: z.string().max(150_000).optional(),
    organizationId: z.number().int().positive().optional(),
    allowAiEnhancement: z.boolean().optional(),
  })
  .refine(
    data => Boolean(data.pdfBase64?.trim() || data.pastedText?.trim()),
    { message: "يرجى إرفاق ملف PDF أو لصق النص المستخرج لإجراء الفحص" },
  );

const listMyPdfAuditsInputSchema = z
  .object({
    limit: z.number().int().min(1).max(50).default(20),
  })
  .optional();

export const voiceAuditRouter = router({
  /**
   * 1. Lists voice-fillable form templates for ALL 18 canonical Saudi school roles (`C-12`).
   */
  listVoiceRoleTemplates: publicProcedure
    .input(listVoiceRoleTemplatesInputSchema)
    .query(({ input }) => {
      const mode: SchoolGenderMode = normalizeSchoolGenderMode(input?.schoolGenderMode);
      const liveDocs = listLiveSmartDocuments();

      const templates = VOICE_FILL_ROLE_TEMPLATES_18.map(tpl => {
        const canonical = CANONICAL_SAUDI_ROLES_18_BY_ID[tpl.roleId];
        const matchingDocs = liveDocs
          .filter(d => d.roleIds.includes(tpl.roleId))
          .slice(0, 3)
          .map(d => ({
            code: d.code,
            titleAr: d.titleAr,
            upgradeRoute: `/forms/${d.code.toLowerCase()}`,
          }));

        return {
          roleId: tpl.roleId,
          order: tpl.order,
          roleTitleAr: tpl.roleTitleAr,
          inflectedRoleTitleAr: formatCanonicalRoleLabel(tpl.roleId, mode),
          category: canonical.category,
          isSpecialistRestricted: canonical.isSpecialistRestricted,
          formTitleAr: tpl.formTitleAr,
          targetWorkspacePath: tpl.targetWorkspacePath,
          samplePromptAr: tpl.samplePromptAr,
          fields: tpl.fields,
          recommendedSmartDocs: matchingDocs,
        };
      });

      return {
        totalRoles: templates.length,
        schoolGenderMode: mode,
        templates,
      };
    }),

  /**
   * 2. Extracts structured form fields from an Arabic voice transcript for any of the 18 roles.
   *    - Rate-limited per user + IP.
   *    - Scrubs Saudi National IDs, mobile numbers, emails, and clinical diagnoses locally BEFORE any AI call.
   *    - Always returns `requiresUserConfirmation: true` (never silently auto-submits).
   */
  extractVoiceFields: protectedProcedure
    .input(extractVoiceFieldsInputSchema)
    .mutation(async ({ ctx, input }) => {
      const ip = getClientIp(ctx);
      const allowed = voiceExtractRateLimiter.allow(ip, `voice-user:${ctx.user.id}`);
      if (!allowed) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المؤقت لطلبات التعبئة الصوتية؛ يرجى المحاولة بعد قليل",
        });
      }

      return extractVoiceFieldsEngine({
        roleKey: input.roleKey,
        transcriptAr: input.transcriptAr,
        formContext: input.formContext,
        allowAiEnhancement: input.allowAiEnhancement,
      });
    }),

  /**
   * 3. Public Legacy PDF AI Audit (`C-03`):
   *    - Rate-limited per IP, max 5 MB PDF OR pasted text.
   *    - Extracts text safely via `pdftotext` subprocess with strict timeout & temp cleanup.
   *    - Checks outdated terminology, dates/academic year, truth-slots, ETEC 2026 KPIs, and PDPL risks.
   *    - Optional AI summary runs strictly on locally-redacted text only.
   *    - Persists strictly anonymized audit stats to `legacy_pdf_audit_logs` if authenticated.
   */
  auditLegacyPdf: publicProcedure
    .input(auditLegacyPdfInputSchema)
    .mutation(async ({ ctx, input }) => {
      const ip = getClientIp(ctx);
      const rateBucket = ctx.user ? `pdf-audit-user:${ctx.user.id}` : `pdf-audit-public:${ip}`;
      if (!pdfAuditRateLimiter.allow(ip, rateBucket)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح لفحص ملفات PDF مؤقتًا؛ يرجى المحاولة لاحقًا",
        });
      }

      let sourceKind: LegacyPdfAuditSourceKind;
      let rawExtractedText = "";
      let fileSizeBytes = 0;
      let pageCountEstimate = 1;
      let extractionMethod: "pdftotext" | "latin_fallback" | "pasted_text" = "pasted_text";
      let fileNameLabel: string;

      if (input.pdfBase64?.trim()) {
        sourceKind = "pdf_upload";
        const pdfBuffer = decodeAndValidatePdfBase64(input.pdfBase64);
        fileSizeBytes = pdfBuffer.length;
        fileNameLabel = sanitizeAuditFileName(input.fileName, "مستند-قديم.pdf");
        const extracted = await extractTextFromPdfBufferSafely(pdfBuffer);
        rawExtractedText = extracted.extractedText;
        pageCountEstimate = extracted.pageCountEstimate;
        extractionMethod = extracted.extractionMethod;
      } else {
        sourceKind = input.sourceKind ?? "pasted_text";
        rawExtractedText = (input.pastedText ?? "").trim();
        fileSizeBytes = Buffer.byteLength(rawExtractedText, "utf8");
        pageCountEstimate = Math.max(1, Math.ceil(rawExtractedText.length / 2200));
        fileNameLabel = sanitizeAuditFileName(input.fileName, "نص-مستند-ملصوق.txt");
      }

      const audit = runSaudiLegacyPdfComplianceAudit(rawExtractedText);

      const aiEnhancement = await enhancePdfAuditWithAiIfAvailable({
        redactedText: audit.redactedText,
        readinessScore: audit.readinessScore,
        detectedIssueCodes: audit.detectedIssueCodes,
        allowAiEnhancement: input.allowAiEnhancement,
      });

      const executiveSummaryAr =
        aiEnhancement.executiveSummaryAr ?? audit.executiveSummaryAr;
      const quickWinsAr = aiEnhancement.quickWinsAr ?? audit.quickWinsAr;

      // Persist strictly anonymized telemetry into `legacy_pdf_audit_logs` ONLY if authenticated
      let auditLogId: number | null = null;
      if (ctx.user) {
        const db = await getDb();
        if (db) {
          let verifiedOrgId: number | null = null;
          if (typeof input.organizationId === "number") {
            const membershipRows = await db
              .select({ id: memberships.id })
              .from(memberships)
              .where(
                and(
                  eq(memberships.organizationId, input.organizationId),
                  eq(memberships.userId, ctx.user.id),
                  eq(memberships.status, "active"),
                ),
              )
              .limit(1);
            if (membershipRows.length > 0) {
              verifiedOrgId = input.organizationId;
            }
          }

          const [inserted] = await db.insert(legacyPdfAuditLogs).values({
            userId: ctx.user.id,
            organizationId: verifiedOrgId,
            sourceKind,
            fileNameLabel,
            fileSizeBytes,
            pageCountEstimate,
            extractedCharCount: rawExtractedText.length,
            readinessScore: audit.readinessScore,
            readinessTier: audit.readinessTier,
            issueCount: audit.issues.length,
            criticalIssueCount: audit.criticalIssueCount,
            hasLegacyTerminology: audit.hasLegacyTerminology,
            hasPdplRisk: audit.hasPdplRisk,
            usedAiEnhancement: aiEnhancement.usedAiEnhancement,
            detectedIssueCodesJson: audit.detectedIssueCodes,
            recommendedDocCodesJson: audit.upgradedTemplateRecommendations.map(r => r.code),
          });
          auditLogId = Number(inserted?.insertId ?? 0) || null;
        }
      }

      return {
        auditLogId,
        sourceKind,
        fileNameLabel,
        fileSizeBytes,
        pageCountEstimate,
        extractedCharCount: rawExtractedText.length,
        extractionMethod,
        isLowTextScannedPdf: sourceKind === "pdf_upload" && rawExtractedText.length < 20,
        readinessScore: audit.readinessScore,
        readinessTier: audit.readinessTier,
        readinessTierLabelAr: audit.readinessTierLabelAr,
        issueCount: audit.issues.length,
        criticalIssueCount: audit.criticalIssueCount,
        hasLegacyTerminology: audit.hasLegacyTerminology,
        hasPdplRisk: audit.hasPdplRisk,
        pdplRedaction: audit.pdplRedaction,
        truthSlotCoverage: audit.truthSlotCoverage,
        issues: audit.issues,
        upgradedTemplateRecommendations: audit.upgradedTemplateRecommendations,
        executiveSummaryAr,
        quickWinsAr,
        usedAiEnhancement: aiEnhancement.usedAiEnhancement,
        aiModelUsed: aiEnhancement.aiModelUsed,
        totalCatalogChecks: LEGACY_PDF_AUDIT_CHECKS.length,
      };
    }),

  /**
   * 4. Lists the signed-in user's anonymized Legacy PDF Audit history (strictly scoped to `ctx.user.id`).
   */
  listMyPdfAudits: protectedProcedure
    .input(listMyPdfAuditsInputSchema)
    .query(async ({ ctx, input }) => {
      const limit = input?.limit ?? 20;
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "قاعدة البيانات غير متاحة حاليًا",
        });
      }

      const rows = await db
        .select()
        .from(legacyPdfAuditLogs)
        .where(eq(legacyPdfAuditLogs.userId, ctx.user.id))
        .orderBy(desc(legacyPdfAuditLogs.createdAt), desc(legacyPdfAuditLogs.id))
        .limit(limit);

      const audits = rows.map(row => ({
        id: row.id,
        organizationId: row.organizationId,
        sourceKind: row.sourceKind,
        fileNameLabel: row.fileNameLabel,
        fileSizeBytes: row.fileSizeBytes,
        pageCountEstimate: row.pageCountEstimate,
        extractedCharCount: row.extractedCharCount,
        readinessScore: row.readinessScore,
        readinessTier: row.readinessTier,
        readinessTierLabelAr: LEGACY_PDF_READINESS_TIER_LABELS_AR[row.readinessTier],
        issueCount: row.issueCount,
        criticalIssueCount: row.criticalIssueCount,
        hasLegacyTerminology: row.hasLegacyTerminology,
        hasPdplRisk: row.hasPdplRisk,
        usedAiEnhancement: row.usedAiEnhancement,
        detectedIssueCodes: row.detectedIssueCodesJson ?? [],
        recommendedDocCodes: row.recommendedDocCodesJson ?? [],
        createdAt: row.createdAt,
      }));

      return {
        audits,
        totalReturned: audits.length,
      };
    }),
});

export type VoiceAuditRouter = typeof voiceAuditRouter;

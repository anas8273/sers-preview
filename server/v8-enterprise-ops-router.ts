/**
 * SERS v8.1-S10b (`GOVERNANCE-OPS-API`) — Enterprise Governance & 30-Minute School Setup Wizard.
 *
 * Covers:
 * 1. `S-04` AI Opt-Out (`getGovernancePolicies`, `updateGovernancePolicies`, `isOrgOrUserAiOptedOut`):
 *    Per-organization & per-user `aiProcessingOptOut` flag that disables external LLM egress
 *    and forces 100% local deterministic mode across SERS workflows (including Drive RAG).
 * 2. `S-05` School Vacation Mode (`evaluateSchoolVacationWindow`, `getGovernancePolicies`, `updateGovernancePolicies`):
 *    Saudi holiday window pause for non-critical reminders & SLA escalation counters while
 *    preserving emergency & read-only access intact (`Asia/Riyadh` UTC+3 date math).
 * 3. `S-03` Crypto-Shredding (`executeOrgCryptoShred`, `listCryptoShredEvents`):
 *    Strictly restricted to school owner/principal (`FORBIDDEN` otherwise), requires exact Arabic
 *    confirmation phrase (`إتلاف مفاتيح المدرسة نهائياً`) + reason, atomically destroys the org's
 *    vault key version (`vaultKeyVersion = 0`) and overwrites `student_identity_vault` ciphertexts,
 *    IVs, and GCM authTags with irreversible cryptographic tombstones (`keyVersion = 0`), clears
 *    per-org HMAC student fingerprints, and records immutable `org_crypto_shred_events` + `audit_logs`
 *    receipts with a SHA-256 destruction certificate hash.
 * 4. `S-06` Full Tenant Data Portability Export (`exportTenantPortabilityBundle`):
 *    Strictly restricted to school owner/principal (`FORBIDDEN` otherwise), rate-limited, supports
 *    `json` and UTF-8 BOM Excel-safe `csv`, exports non-clinical operational datasets ONLY, strictly
 *    excludes `student_identity_vault`, clinical health records, and auth credentials, deep-redacts
 *    secrets/PII/diagnoses, computes SHA-256 checksum, and logs immutable `audit_logs`.
 * 5. 30-Minute School Setup Wizard (`getSetupWizardState`, `completeSetupWizardStep`, `bootstrapSchoolQuickStart`):
 *    6-step guided Saudi school onboarding (~30 min total) with live completion %, remaining minutes,
 *    and real-time auto-detected readiness signals persisted in `org_setup_wizard_progress`.
 *
 * Locked invariants:
 * - MySQL 8.4 only; strict active org membership (`memberships.status = "active"`).
 * - Zero deprecated school titles (strictly «مدير المدرسة» / «مديرة المدرسة»).
 */

import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import {
  billingInvoices,
  orgCryptoShredEvents,
  orgGovernancePolicies,
  orgSetupWizardProgress,
  type OrgCryptoShredEvent,
  type OrgGovernancePolicy,
  type OrgSetupWizardProgress,
} from "../drizzle/launch-commerce";
import {
  classroomVisitObservations,
  parentDisclosurePackets,
  visitSimulationRuns,
} from "../drizzle/launch-ops";
import {
  timingBellProfiles,
  timingDutyRosters,
  timingSafeDrills,
  timingTimetables,
} from "../drizzle/sch-timing";
import { auditLogs } from "../drizzle/schema";
import {
  healthQrCampaigns,
  schoolStudentAliases,
  studentIdentityVault,
} from "../drizzle/school-health";
import { workAssignments } from "../drizzle/school-modules";
import {
  AI_OPT_OUT_SCOPE_LABELS_AR,
  AI_OPT_OUT_SCOPES,
  CRYPTO_SHRED_CONFIRM_PHRASE,
  EXPORT_FORMATS,
  SETUP_WIZARD_STEP_IDS_6,
  SETUP_WIZARD_STEPS_6,
  SETUP_WIZARD_STEPS_BY_ID,
  SETUP_WIZARD_TOTAL_MINUTES,
  VACATION_MODE_LABELS_AR,
  type AiOptOutScope,
  type ExportFormat,
  type SetupWizardStepDefinition,
  type SetupWizardStepId,
  type VacationMode,
} from "../shared/launch-commerce-contracts";
import {
  diffIsoDays,
  getOfficialHolidaysForRegion,
  parseRiyadhStartOfDay,
  resolveSaudiCalendarRegion,
  toRiyadhIsoDate,
  type SaudiCalendarRegion,
} from "../shared/saudi-calendar-2026";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, router } from "./_core/trpc";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

// ─── Constants & Structured Error Codes ──────────────────────────────────────

export const ENTERPRISE_OPS_OWNER_REQUIRED_CODE = "ENTERPRISE_OPS_OWNER_REQUIRED" as const;
export const ENTERPRISE_OPS_SHRED_PHRASE_MISMATCH_CODE = "CRYPTO_SHRED_PHRASE_MISMATCH" as const;
export const ENTERPRISE_OPS_EXPORT_MAX_PER_HOUR = 5 as const;
export const ENTERPRISE_OPS_EXPORT_ROW_CAP = 1000 as const;
export const TENANT_PORTABILITY_SCHEMA_VERSION = "sers-tenant-portability/1" as const;

export const ENTERPRISE_OPS_AUDIT_ACTIONS = {
  governancePolicyUpdated: "enterprise_ops.governance_policy_updated",
  cryptoShredExecuted: "enterprise_ops.crypto_shred_executed",
  cryptoShredRejected: "enterprise_ops.crypto_shred_rejected",
  tenantPortabilityExport: "enterprise_ops.tenant_portability_export",
  setupWizardStepUpdated: "enterprise_ops.setup_wizard_step_updated",
  setupWizardQuickStart: "enterprise_ops.setup_wizard_quickstart",
} as const;

export const TENANT_EXPORT_EXCLUDED_DATASETS = [
  "student_identity_vault",
  "health_case_records",
  "health_clinic_visits",
  "health_phc_referrals",
  "auth_local_credentials",
  "auth_sessions",
  "password_reset_tokens",
] as const;

const SCHOOL_STAGES_EXTENDED = [
  "kg",
  "primary",
  "intermediate",
  "secondary",
  "complex",
] as const;

const SCHOOL_GENDER_MODES_EXTENDED = ["boys", "girls", "early_childhood"] as const;

const CALENDAR_REGION_VALUES = [
  "general_kingdom",
  "western_makkah_madinah_jeddah_taif",
] as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const SENSITIVE_EXPORT_KEY_RE =
  /(password|secret|token|hash|salt|apikey|api_key|encrypted|authtag|auth_tag|\biv\b|cipher|vault|diagnosis|clinical|medical|signaturedataurl|dataurl|privatekey|private_key)/i;

const SAUDI_NATIONAL_ID_REDACT_RE =
  /(?<![0-9\u0660-\u0669\u06F0-\u06F9])[12\u0661\u0662\u06F1\u06F2][0-9\u0660-\u0669\u06F0-\u06F9]{3}[\s\-]?[0-9\u0660-\u0669\u06F0-\u06F9]{3}[\s\-]?[0-9\u0660-\u0669\u06F0-\u06F9]{3}(?![0-9\u0660-\u0669\u06F0-\u06F9])/g;

const SAUDI_MOBILE_REDACT_RE =
  /(?<![0-9])(?:\+?966|00966|0)?[\s\-]?5[0-9]{1}[\s\-]?[0-9]{3}[\s\-]?[0-9]{4}(?![0-9])/g;

const SAUDI_IBAN_REDACT_RE = /\bSA[0-9]{2}(?:[\s\-]?[0-9A-Z]{4}){5}\b/gi;

// ─── Rate Limiter (Tenant Portability Export) ────────────────────────────────

function createTenantExportLimiter(maxIpAttempts = 12, maxOrgAttempts = 5) {
  return createPublicOutputRateLimiter({
    windowMs: 60_000,
    maxIpAttempts,
    maxTokenAttempts: maxOrgAttempts,
  });
}

let tenantExportBurstLimiter = createTenantExportLimiter();
let tenantExportOrgBurstLimiter = createTenantExportLimiter();

/** Test-only helper to reset or configure the tenant portability burst rate limiters. */
export function resetEnterpriseOpsRateLimitersForTests(options?: {
  maxIpAttempts?: number;
  maxOrgAttempts?: number;
}) {
  const maxIp = options?.maxIpAttempts ?? 12;
  const maxOrg = options?.maxOrgAttempts ?? 5;
  tenantExportBurstLimiter = createTenantExportLimiter(maxIp, maxOrg);
  tenantExportOrgBurstLimiter = createTenantExportLimiter(maxOrg, maxOrg);
}

// ─── Database Types & Utilities ──────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
export type EnterpriseOpsDbLike = DbInstance | DbTransaction;

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "خدمة الحوكمة التشغيلية تتطلب قاعدة البيانات، وهي غير متاحة حالياً.",
    });
  }
  return db;
}

function getClientIp(ctx: TrpcContext): string {
  const forwarded = ctx.req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
}

function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function orgScopeKey(organizationId: number): string {
  return `org:${organizationId}`;
}

function userScopeKey(userId: number): string {
  return `user:${userId}`;
}

function nowUtcSecond(): Date {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}

function assertValidOptionalIsoDate(
  raw: string | null | undefined,
  fieldLabelAr: string,
): string | null {
  if (raw === undefined || raw === null || raw.trim() === "") return null;
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed) || !parseRiyadhStartOfDay(trimmed)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${fieldLabelAr} غير صالح؛ يجب أن يكون بصيغة YYYY-MM-DD.`,
    });
  }
  return trimmed;
}

// ─── Strict Active Membership & Owner/Principal Authorization ────────────────

export interface ActiveOrgContext {
  readonly organizationId: number;
  readonly organizationName: string;
  readonly organizationSettings: Record<string, unknown> | null;
  readonly membershipRole: "owner" | "admin" | "reviewer" | "member";
  readonly hasActivePrincipalAssignment: boolean;
  readonly isOwnerOrPrincipal: boolean;
  readonly isOrgLeadership: boolean;
}

async function requireActiveOrgMembership(
  db: EnterpriseOpsDbLike,
  userId: number,
  organizationId: number,
  now: Date = new Date(),
): Promise<ActiveOrgContext> {
  const [org] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      status: organizations.status,
      settings: organizations.settings,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org || org.status !== "active") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "المدرسة غير موجودة أو غير نشطة.",
    });
  }

  const [membership] = await db
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك عضوية نشطة في هذه المدرسة للوصول إلى إعدادات الحوكمة.",
    });
  }

  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, userId),
      ),
    );

  const hasActivePrincipalAssignment = assignments.some(
    row => row.rolePackId === "principal" && isAssignmentWritableNow(row, now),
  );

  const isOwnerOrPrincipal = membership.role === "owner" || hasActivePrincipalAssignment;
  const isOrgLeadership = isOwnerOrPrincipal || membership.role === "admin";

  return {
    organizationId: org.id,
    organizationName: org.name,
    organizationSettings: org.settings ?? null,
    membershipRole: membership.role,
    hasActivePrincipalAssignment,
    isOwnerOrPrincipal,
    isOrgLeadership,
  };
}

/**
 * Strictly restricts destructive/high-privilege operations (`S-03` Crypto-Shredding,
 * `S-06` Full Tenant Data Portability Export) to active school Owner or assigned Principal.
 */
async function requireSchoolOwnerOrPrincipal(
  db: EnterpriseOpsDbLike,
  userId: number,
  organizationId: number,
  actionLabelAr: string,
): Promise<ActiveOrgContext> {
  const ctx = await requireActiveOrgMembership(db, userId, organizationId);
  if (!ctx.isOwnerOrPrincipal) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `${ENTERPRISE_OPS_OWNER_REQUIRED_CODE}: يُسمح بـ«${actionLabelAr}» حصراً لمالك المدرسة أو مدير المدرسة / مديرة المدرسة المكلّف رسمياً.`,
    });
  }
  return ctx;
}

async function requireOrgLeadership(
  db: EnterpriseOpsDbLike,
  userId: number,
  organizationId: number,
  actionLabelAr: string,
): Promise<ActiveOrgContext> {
  const ctx = await requireActiveOrgMembership(db, userId, organizationId);
  if (!ctx.isOrgLeadership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `يتطلب «${actionLabelAr}» صلاحية إدارة المدرسة (مالك أو مدير المدرسة / مديرة المدرسة أو مشرف المدرسة).`,
    });
  }
  return ctx;
}

// ─── S-04: AI Opt-Out Exported Helpers (shared with `@s10b-rag-redaction-api`) ─

export interface AiOptOutResolution {
  readonly optedOut: boolean;
  readonly orgOptedOut: boolean;
  readonly userOptedOut: boolean;
  readonly effectiveScope: AiOptOutScope | "none";
  readonly reasonAr: string | null;
}

/**
 * Resolves the effective AI Processing Opt-Out state across both the user's personal policy
 * and the active organization's policy. If EITHER is opted out, external LLM egress is blocked.
 */
export async function resolveOrgAndUserAiOptOutStatus(
  db: EnterpriseOpsDbLike,
  input: {
    userId?: number | null;
    organizationId?: number | null;
  },
): Promise<AiOptOutResolution> {
  const keys: string[] = [];
  const orgKey =
    typeof input.organizationId === "number" &&
    Number.isInteger(input.organizationId) &&
    input.organizationId > 0
      ? orgScopeKey(input.organizationId)
      : null;
  const usrKey =
    typeof input.userId === "number" &&
    Number.isInteger(input.userId) &&
    input.userId > 0
      ? userScopeKey(input.userId)
      : null;

  if (orgKey) keys.push(orgKey);
  if (usrKey) keys.push(usrKey);

  if (keys.length === 0) {
    return {
      optedOut: false,
      orgOptedOut: false,
      userOptedOut: false,
      effectiveScope: "none",
      reasonAr: null,
    };
  }

  const rows = await db
    .select({
      scopeKey: orgGovernancePolicies.scopeKey,
      aiProcessingOptOut: orgGovernancePolicies.aiProcessingOptOut,
      aiOptOutReasonAr: orgGovernancePolicies.aiOptOutReasonAr,
    })
    .from(orgGovernancePolicies)
    .where(inArray(orgGovernancePolicies.scopeKey, keys));

  const orgRow = orgKey ? rows.find(r => r.scopeKey === orgKey) : undefined;
  const userRow = usrKey ? rows.find(r => r.scopeKey === usrKey) : undefined;

  const orgOptedOut = Boolean(orgRow?.aiProcessingOptOut);
  const userOptedOut = Boolean(userRow?.aiProcessingOptOut);
  const optedOut = orgOptedOut || userOptedOut;

  return {
    optedOut,
    orgOptedOut,
    userOptedOut,
    effectiveScope: orgOptedOut ? "organization" : userOptedOut ? "user" : "none",
    reasonAr: orgOptedOut
      ? (orgRow?.aiOptOutReasonAr ?? null)
      : userOptedOut
        ? (userRow?.aiOptOutReasonAr ?? null)
        : null,
  };
}

/**
 * Boolean helper consumed by `@s10b-rag-redaction-api` (`v8-rag-router.ts`) and AI pipelines.
 * Returns `true` when EITHER the organization OR the user has `aiProcessingOptOut = true`,
 * forcing 100% local deterministic mode with zero external LLM calls.
 */
export async function isOrgOrUserAiOptedOut(
  db: EnterpriseOpsDbLike,
  input: {
    userId?: number | null;
    organizationId?: number | null;
  },
): Promise<boolean> {
  const status = await resolveOrgAndUserAiOptOutStatus(db, input);
  return status.optedOut;
}

// ─── S-05: School Vacation Mode Pure Window Evaluator ────────────────────────

export interface VacationWindowEvaluation {
  readonly mode: VacationMode;
  readonly modeLabelAr: string;
  readonly vacationModeEnabled: boolean;
  readonly isActiveNow: boolean;
  readonly isScheduledUpcoming: boolean;
  readonly hasEnded: boolean;
  readonly todayRiyadhIso: string;
  readonly vacationStartDateIso: string | null;
  readonly vacationEndDateIso: string | null;
  readonly vacationLabelAr: string | null;
  readonly daysUntilStart: number | null;
  readonly daysRemaining: number | null;
  readonly remindersPaused: boolean;
  readonly slaEscalationsPaused: boolean;
  readonly emergencyAndReadOnlyAvailable: true;
  readonly bannerMessageAr: string;
}

/**
 * Pure deterministic evaluator for `S-05` Saudi School Vacation Mode using `Asia/Riyadh` (UTC+3).
 * Pauses non-critical reminders & SLA escalation counters during the configured holiday window
 * while keeping emergency & read-only access permanently available.
 */
export function evaluateSchoolVacationWindow(
  policy: {
    vacationModeEnabled?: boolean | null;
    vacationStartDateIso?: string | null;
    vacationEndDateIso?: string | null;
    vacationLabelAr?: string | null;
    pauseNonCriticalReminders?: boolean | null;
    pauseSlaEscalations?: boolean | null;
  } | null | undefined,
  now: Date | string = new Date(),
): VacationWindowEvaluation {
  const todayRiyadhIso = toRiyadhIsoDate(now);
  const enabled = Boolean(policy?.vacationModeEnabled);
  const startIso =
    policy?.vacationStartDateIso && ISO_DATE_RE.test(policy.vacationStartDateIso.trim())
      ? policy.vacationStartDateIso.trim()
      : null;
  const endIso =
    policy?.vacationEndDateIso && ISO_DATE_RE.test(policy.vacationEndDateIso.trim())
      ? policy.vacationEndDateIso.trim()
      : null;
  const labelAr = policy?.vacationLabelAr?.trim() || null;
  const pauseReminders = policy?.pauseNonCriticalReminders ?? true;
  const pauseSla = policy?.pauseSlaEscalations ?? true;

  if (!enabled) {
    return {
      mode: "off",
      modeLabelAr: VACATION_MODE_LABELS_AR.off,
      vacationModeEnabled: false,
      isActiveNow: false,
      isScheduledUpcoming: false,
      hasEnded: false,
      todayRiyadhIso,
      vacationStartDateIso: startIso,
      vacationEndDateIso: endIso,
      vacationLabelAr: labelAr,
      daysUntilStart: null,
      daysRemaining: null,
      remindersPaused: false,
      slaEscalationsPaused: false,
      emergencyAndReadOnlyAvailable: true,
      bannerMessageAr: "العمل الدراسي المعتاد نشط؛ جميع التذكيرات ومؤشرات SLA تعمل بشكل طبيعي.",
    };
  }

  // Case 1: Scheduled in the future (today < start)
  if (startIso && todayRiyadhIso < startIso) {
    const daysUntilStart = diffIsoDays(todayRiyadhIso, startIso);
    return {
      mode: "scheduled",
      modeLabelAr: VACATION_MODE_LABELS_AR.scheduled,
      vacationModeEnabled: true,
      isActiveNow: false,
      isScheduledUpcoming: true,
      hasEnded: false,
      todayRiyadhIso,
      vacationStartDateIso: startIso,
      vacationEndDateIso: endIso,
      vacationLabelAr: labelAr,
      daysUntilStart,
      daysRemaining: endIso ? diffIsoDays(startIso, endIso) + 1 : null,
      remindersPaused: false,
      slaEscalationsPaused: false,
      emergencyAndReadOnlyAvailable: true,
      bannerMessageAr: `وضع الإجازة المدرسية «${labelAr ?? "إجازة مجدولة"}» مجدول ليبدأ بعد ${daysUntilStart} يوم (${startIso}).`,
    };
  }

  // Case 2: Window has already ended (today > end)
  if (endIso && todayRiyadhIso > endIso) {
    return {
      mode: "off",
      modeLabelAr: VACATION_MODE_LABELS_AR.off,
      vacationModeEnabled: true,
      isActiveNow: false,
      isScheduledUpcoming: false,
      hasEnded: true,
      todayRiyadhIso,
      vacationStartDateIso: startIso,
      vacationEndDateIso: endIso,
      vacationLabelAr: labelAr,
      daysUntilStart: null,
      daysRemaining: 0,
      remindersPaused: false,
      slaEscalationsPaused: false,
      emergencyAndReadOnlyAvailable: true,
      bannerMessageAr: `انتهت نافذة الإجازة «${labelAr ?? "الإجازة المدرسية"}» بتاريخ ${endIso}؛ استؤنفت التذكيرات وعدادات SLA تلقائياً.`,
    };
  }

  // Case 3: Active right now (within [start, end], or open-ended active toggle)
  const daysRemaining = endIso ? Math.max(1, diffIsoDays(todayRiyadhIso, endIso) + 1) : null;
  const labelDisplay = labelAr ?? "الإجازة المدرسية";
  return {
    mode: "active",
    modeLabelAr: VACATION_MODE_LABELS_AR.active,
    vacationModeEnabled: true,
    isActiveNow: true,
    isScheduledUpcoming: false,
    hasEnded: false,
    todayRiyadhIso,
    vacationStartDateIso: startIso,
    vacationEndDateIso: endIso,
    vacationLabelAr: labelAr,
    daysUntilStart: 0,
    daysRemaining,
    remindersPaused: pauseReminders,
    slaEscalationsPaused: pauseSla,
    emergencyAndReadOnlyAvailable: true,
    bannerMessageAr: endIso
      ? `وضع الإجازة المدرسية «${labelDisplay}» نشط الآن (متبقي ${daysRemaining} يوم حتى ${endIso}) — التذكيرات غير الحرجة وعدادات SLA متوقفة مؤقتاً، مع بقاء الطوارئ والقراءة متاحة دائماً.`
      : `وضع الإجازة المدرسية «${labelDisplay}» نشط الآن — التذكيرات غير الحرجة وعدادات SLA متوقفة مؤقتاً، مع بقاء الطوارئ والقراءة متاحة دائماً.`,
  };
}

// ─── S-03: Crypto-Shredding Pure Helpers ─────────────────────────────────────

/**
 * Exact confirmation phrase check for `S-03` Crypto-Shredding.
 * Trims outer whitespace only and enforces strict match with `CRYPTO_SHRED_CONFIRM_PHRASE`.
 */
export function isExactCryptoShredConfirmPhrase(raw: string): boolean {
  return raw.trim() === CRYPTO_SHRED_CONFIRM_PHRASE;
}

export function buildCryptoShredReceiptCode(): string {
  return `SHRED-${randomBytes(6).toString("hex").toUpperCase()}`;
}

export function computeDestructionCertificateHash(input: {
  organizationId: number;
  executedByUserId: number;
  previousKeyVersion: number;
  shreddedRowsCount: number;
  affectedAliasIdsCount: number;
  receiptCode: string;
  executedAtIso: string;
  nonceHex: string;
}): string {
  return sha256Hex(
    JSON.stringify({
      schema: "sers-pdpl-crypto-shred-cert/1",
      organizationId: input.organizationId,
      executedByUserId: input.executedByUserId,
      previousKeyVersion: input.previousKeyVersion,
      shreddedRowsCount: input.shreddedRowsCount,
      affectedAliasIdsCount: input.affectedAliasIdsCount,
      receiptCode: input.receiptCode,
      executedAtIso: input.executedAtIso,
      nonceHex: input.nonceHex,
    }),
  );
}

// ─── S-06: Deep-Redacted Tenant Portability Export Helpers ───────────────────

function redactStringForTenantExport(raw: string): string {
  let out = raw
    .replace(SAUDI_IBAN_REDACT_RE, "[REDACTED_IBAN]")
    .replace(SAUDI_NATIONAL_ID_REDACT_RE, "[REDACTED_ID]")
    .replace(SAUDI_MOBILE_REDACT_RE, "[REDACTED_PHONE]");
  if (containsMedicalDiagnosisLeak(out)) {
    out = "[REDACTED_CLINICAL_TEXT]";
  }
  return out;
}

/**
 * Recursively strips all secret/credential/vault/clinical keys and redacts stray
 * National IDs, Saudi mobiles, IBANs, or medical diagnosis terms in tenant portability exports.
 */
export function deepRedactTenantExportValue(value: unknown, depth = 0): unknown {
  if (depth > 10) return "[truncated-depth]";
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return redactStringForTenantExport(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.map(item => deepRedactTenantExportValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_EXPORT_KEY_RE.test(key)) continue;
      clean[key] = deepRedactTenantExportValue(nested, depth + 1);
    }
    return clean;
  }
  return null;
}

/** Neutralizes spreadsheet formula injection and applies RFC 4180 CSV quoting. */
export function escapeExcelSafeCsvCell(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ""
      : typeof value === "string"
        ? value
        : typeof value === "number" || typeof value === "boolean"
          ? String(value)
          : JSON.stringify(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(formulaSafe)) {
    return `"${formulaSafe.replaceAll('"', '""')}"`;
  }
  return formulaSafe;
}

export interface TenantExportSection {
  readonly key: string;
  readonly titleAr: string;
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly rows: Record<string, unknown>[];
}

export interface TenantPortabilityBundleDocument {
  readonly schema: typeof TENANT_PORTABILITY_SCHEMA_VERSION;
  readonly generatedAt: string;
  readonly organizationId: number;
  readonly organizationName: string;
  readonly legalBasisAr: string;
  readonly excludedDatasets: readonly string[];
  readonly totalRows: number;
  readonly sections: readonly TenantExportSection[];
}

function makeTenantSection(
  key: string,
  titleAr: string,
  rawRows: Record<string, unknown>[],
): TenantExportSection {
  const truncated = rawRows.length > ENTERPRISE_OPS_EXPORT_ROW_CAP;
  const kept = truncated ? rawRows.slice(0, ENTERPRISE_OPS_EXPORT_ROW_CAP) : rawRows;
  const rows = kept.map(
    row => deepRedactTenantExportValue(row) as Record<string, unknown>,
  );
  return {
    key,
    titleAr,
    rowCount: rows.length,
    truncated,
    rows,
  };
}

/**
 * Serializes a tenant portability bundle into either JSON or UTF-8 BOM (`\uFEFF`)
 * Excel-safe CSV with SHA-256 integrity checksum.
 */
export function serializeTenantPortabilityBundle(
  bundle: TenantPortabilityBundleDocument,
  format: ExportFormat,
): {
  readonly filename: string;
  readonly mimeType: string;
  readonly format: ExportFormat;
  readonly base64: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly hasUtf8Bom: boolean;
} {
  const stamp = bundle.generatedAt.slice(0, 10);

  if (format === "json") {
    const jsonText = JSON.stringify(bundle, null, 2);
    const buf = Buffer.from(jsonText, "utf8");
    return {
      filename: `sers-tenant-portability-org-${bundle.organizationId}-${stamp}.json`,
      mimeType: "application/json; charset=utf-8",
      format,
      base64: buf.toString("base64"),
      bytes: buf.byteLength,
      sha256: sha256Hex(buf),
      hasUtf8Bom: false,
    };
  }

  const lines: string[] = [
    [
      "section_key",
      "section_title_ar",
      "record_id",
      "label_ar",
      "status",
      "created_at",
      "details_json",
    ]
      .map(escapeExcelSafeCsvCell)
      .join(","),
  ];

  for (const section of bundle.sections) {
    for (const row of section.rows) {
      const recordId = row.id ?? row.invoiceNumber ?? row.verifyCode12 ?? "";
      const labelAr =
        row.title ??
        row.titleAr ??
        row.name ??
        row.nameAr ??
        row.planNameAr ??
        row.lessonTitleAr ??
        row.scopeKey ??
        section.titleAr;
      const status =
        row.status ??
        row.clearanceStatus ??
        row.trackKey ??
        row.drillType ??
        row.dutyKind ??
        "active";
      const createdAt = row.createdAt ?? row.issuedAt ?? row.visitDateIso ?? bundle.generatedAt;
      lines.push(
        [
          section.key,
          section.titleAr,
          recordId,
          labelAr,
          status,
          createdAt,
          JSON.stringify(row),
        ]
          .map(escapeExcelSafeCsvCell)
          .join(","),
      );
    }
  }

  // Mandatory UTF-8 BOM (\uFEFF -> bytes EF BB BF) for flawless Arabic rendering in Excel
  const csvWithBom = `\uFEFF${lines.join("\r\n")}\r\n`;
  const buf = Buffer.from(csvWithBom, "utf8");
  return {
    filename: `sers-tenant-portability-org-${bundle.organizationId}-${stamp}.csv`,
    mimeType: "text/csv; charset=utf-8",
    format,
    base64: buf.toString("base64"),
    bytes: buf.byteLength,
    sha256: sha256Hex(buf),
    hasUtf8Bom: true,
  };
}

async function collectTenantPortabilityBundle(
  db: DbInstance,
  orgCtx: ActiveOrgContext,
  now: Date,
): Promise<TenantPortabilityBundleDocument> {
  const cap = ENTERPRISE_OPS_EXPORT_ROW_CAP + 1;
  const orgId = orgCtx.organizationId;

  const [
    orgRows,
    workRows,
    timetableRows,
    dutyRows,
    drillRows,
    packetRows,
    visitRows,
    simRows,
    invoiceRows,
    policyRows,
    wizardRows,
  ] = await Promise.all([
    db
      .select({
        id: organizations.id,
        name: organizations.name,
        status: organizations.status,
        defaultVisualThemeId: organizations.defaultVisualThemeId,
        defaultNumeralMode: organizations.defaultNumeralMode,
        settings: organizations.settings,
        createdAt: organizations.createdAt,
        updatedAt: organizations.updatedAt,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1),
    db
      .select({
        id: workItems.id,
        type: workItems.type,
        title: workItems.title,
        status: workItems.status,
        currentVersionNumber: workItems.currentVersionNumber,
        academicContext: workItems.academicContext,
        createdAt: workItems.createdAt,
        updatedAt: workItems.updatedAt,
      })
      .from(workItems)
      .where(
        and(
          eq(workItems.ownerType, "organization"),
          eq(workItems.ownerOrganizationId, orgId),
          isNull(workItems.deletedAt),
        ),
      )
      .orderBy(desc(workItems.updatedAt))
      .limit(cap),
    db
      .select({
        id: timingTimetables.id,
        titleAr: timingTimetables.titleAr,
        sourceKind: timingTimetables.sourceKind,
        stageKey: timingTimetables.stageKey,
        daysPerWeek: timingTimetables.daysPerWeek,
        periodsPerDay: timingTimetables.periodsPerDay,
        slotCount: timingTimetables.slotCount,
        teacherCount: timingTimetables.teacherCount,
        classCount: timingTimetables.classCount,
        fairnessScore: timingTimetables.fairnessScore,
        fairnessGradeTier: timingTimetables.fairnessGradeTier,
        isActive: timingTimetables.isActive,
        createdAt: timingTimetables.createdAt,
      })
      .from(timingTimetables)
      .where(eq(timingTimetables.organizationId, orgId))
      .orderBy(desc(timingTimetables.createdAt))
      .limit(cap),
    db
      .select({
        id: timingDutyRosters.id,
        dayOfWeek: timingDutyRosters.dayOfWeek,
        dutyKind: timingDutyRosters.dutyKind,
        staffName: timingDutyRosters.staffName,
        zoneLabelAr: timingDutyRosters.zoneLabelAr,
        stageKey: timingDutyRosters.stageKey,
        notesAr: timingDutyRosters.notesAr,
        isActive: timingDutyRosters.isActive,
        createdAt: timingDutyRosters.createdAt,
      })
      .from(timingDutyRosters)
      .where(eq(timingDutyRosters.organizationId, orgId))
      .orderBy(desc(timingDutyRosters.createdAt))
      .limit(cap),
    db
      .select({
        id: timingSafeDrills.id,
        drillType: timingSafeDrills.drillType,
        status: timingSafeDrills.status,
        assemblyPointAr: timingSafeDrills.assemblyPointAr,
        startedAt: timingSafeDrills.startedAt,
        completedAt: timingSafeDrills.completedAt,
        durationSeconds: timingSafeDrills.durationSeconds,
        evacuatedCount: timingSafeDrills.evacuatedCount,
        notesAr: timingSafeDrills.notesAr,
        createdAt: timingSafeDrills.createdAt,
      })
      .from(timingSafeDrills)
      .where(eq(timingSafeDrills.organizationId, orgId))
      .orderBy(desc(timingSafeDrills.createdAt))
      .limit(cap),
    db
      .select({
        id: parentDisclosurePackets.id,
        studentAliasLabel: parentDisclosurePackets.studentAliasLabel,
        gradeSectionLabel: parentDisclosurePackets.gradeSectionLabel,
        toolKind: parentDisclosurePackets.toolKind,
        titleAr: parentDisclosurePackets.titleAr,
        approvedParentSummaryAr: parentDisclosurePackets.approvedParentSummaryAr,
        actionDateIso: parentDisclosurePackets.actionDateIso,
        verifyCode12: parentDisclosurePackets.verifyCode12,
        status: parentDisclosurePackets.status,
        signedAt: parentDisclosurePackets.signedAt,
        createdAt: parentDisclosurePackets.createdAt,
      })
      .from(parentDisclosurePackets)
      .where(eq(parentDisclosurePackets.organizationId, orgId))
      .orderBy(desc(parentDisclosurePackets.createdAt))
      .limit(cap),
    db
      .select({
        id: classroomVisitObservations.id,
        teacherNameAr: classroomVisitObservations.teacherNameAr,
        observerNameAr: classroomVisitObservations.observerNameAr,
        subjectAr: classroomVisitObservations.subjectAr,
        gradeLabelAr: classroomVisitObservations.gradeLabelAr,
        lessonTitleAr: classroomVisitObservations.lessonTitleAr,
        visitDateIso: classroomVisitObservations.visitDateIso,
        visitType: classroomVisitObservations.visitType,
        weightedScore100: classroomVisitObservations.weightedScore100,
        performanceTierAr: classroomVisitObservations.performanceTierAr,
        status: classroomVisitObservations.status,
        verifyCode12: classroomVisitObservations.verifyCode12,
        createdAt: classroomVisitObservations.createdAt,
      })
      .from(classroomVisitObservations)
      .where(eq(classroomVisitObservations.organizationId, orgId))
      .orderBy(desc(classroomVisitObservations.createdAt))
      .limit(cap),
    db
      .select({
        id: visitSimulationRuns.id,
        trackKey: visitSimulationRuns.trackKey,
        overallScore100: visitSimulationRuns.overallScore100,
        etecLevel: visitSimulationRuns.etecLevel,
        etecLevelLabelAr: visitSimulationRuns.etecLevelLabelAr,
        compliance8Score: visitSimulationRuns.compliance8Score,
        aiEngineMode: visitSimulationRuns.aiEngineMode,
        createdAt: visitSimulationRuns.createdAt,
      })
      .from(visitSimulationRuns)
      .where(eq(visitSimulationRuns.organizationId, orgId))
      .orderBy(desc(visitSimulationRuns.createdAt))
      .limit(cap),
    db
      .select({
        id: billingInvoices.id,
        invoiceNumber: billingInvoices.invoiceNumber,
        invoiceUuid: billingInvoices.invoiceUuid,
        icv: billingInvoices.icv,
        zatcaMode: billingInvoices.zatcaMode,
        invoiceKind: billingInvoices.invoiceKind,
        planId: billingInvoices.planId,
        planNameAr: billingInvoices.planNameAr,
        provider: billingInvoices.provider,
        currency: billingInvoices.currency,
        netHalalas: billingInvoices.netHalalas,
        vatHalalas: billingInvoices.vatHalalas,
        totalHalalas: billingInvoices.totalHalalas,
        clearanceStatus: billingInvoices.clearanceStatus,
        issuedAt: billingInvoices.issuedAt,
      })
      .from(billingInvoices)
      .where(eq(billingInvoices.organizationId, orgId))
      .orderBy(desc(billingInvoices.issuedAt))
      .limit(cap),
    db
      .select({
        id: orgGovernancePolicies.id,
        scopeType: orgGovernancePolicies.scopeType,
        scopeKey: orgGovernancePolicies.scopeKey,
        aiProcessingOptOut: orgGovernancePolicies.aiProcessingOptOut,
        vacationModeEnabled: orgGovernancePolicies.vacationModeEnabled,
        vacationStartDateIso: orgGovernancePolicies.vacationStartDateIso,
        vacationEndDateIso: orgGovernancePolicies.vacationEndDateIso,
        vacationLabelAr: orgGovernancePolicies.vacationLabelAr,
        updatedAt: orgGovernancePolicies.updatedAt,
      })
      .from(orgGovernancePolicies)
      .where(eq(orgGovernancePolicies.scopeKey, orgScopeKey(orgId)))
      .limit(1),
    db
      .select({
        id: orgSetupWizardProgress.id,
        schoolStage: orgSetupWizardProgress.schoolStage,
        complexModeEnabled: orgSetupWizardProgress.complexModeEnabled,
        schoolGenderMode: orgSetupWizardProgress.schoolGenderMode,
        calendarRegion: orgSetupWizardProgress.calendarRegion,
        cityId: orgSetupWizardProgress.cityId,
        completionPercent: orgSetupWizardProgress.completionPercent,
        estimatedMinutesRemaining: orgSetupWizardProgress.estimatedMinutesRemaining,
        completedStepsJson: orgSetupWizardProgress.completedStepsJson,
        updatedAt: orgSetupWizardProgress.updatedAt,
      })
      .from(orgSetupWizardProgress)
      .where(eq(orgSetupWizardProgress.organizationId, orgId))
      .limit(1),
  ]);

  const sections: TenantExportSection[] = [
    makeTenantSection("organization_profile", "ملف المدرسة الأساسي", orgRows as Record<string, unknown>[]),
    makeTenantSection("work_items", "الأعمال والتقارير المدرسية", workRows as Record<string, unknown>[]),
    makeTenantSection("timetables", "الجداول المدرسية", timetableRows as Record<string, unknown>[]),
    makeTenantSection("duties", "المناوبات والإشراف اليومي", dutyRows as Record<string, unknown>[]),
    makeTenantSection("drills", "تجارب الإخلاء والسلامة", drillRows as Record<string, unknown>[]),
    makeTenantSection("paperless_packets", "حزم مدرسة بلا ورق (موافقات الأسر)", packetRows as Record<string, unknown>[]),
    makeTenantSection("classroom_visits", "الزيارات الصفية (25 معياراً)", visitRows as Record<string, unknown>[]),
    makeTenantSection("readiness_simulations", "محاكاة جاهزية يوم الزيارة ETEC", simRows as Record<string, unknown>[]),
    makeTenantSection("billing_invoices", "الفواتير الضريبية ZATCA", invoiceRows as Record<string, unknown>[]),
    makeTenantSection("governance_policies", "سياسات الحوكمة ووضع الإجازة", policyRows as Record<string, unknown>[]),
    makeTenantSection("setup_wizard_progress", "تقدم معالج إعداد المدرسة", wizardRows as Record<string, unknown>[]),
  ];

  const totalRows = sections.reduce((sum, s) => sum + s.rowCount, 0);

  return {
    schema: TENANT_PORTABILITY_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    organizationId: orgId,
    organizationName: orgCtx.organizationName,
    legalBasisAr:
      "نسخة قابلية نقل بيانات المدرسة وفق نظام حماية البيانات الشخصية السعودي (PDPL). " +
      "تشتمل على البيانات التشغيلية غير السريرية للمدرسة فقط، وتستبعد تلقائياً خزنة هوية الطلاب المشفرة والملفات الطبية السريرية وبيانات اعتماد الدخول.",
    excludedDatasets: [...TENANT_EXPORT_EXCLUDED_DATASETS],
    totalRows,
    sections,
  };
}

async function assertTenantExportHourlyQuota(
  db: DbInstance,
  organizationId: number,
  now: Date,
): Promise<void> {
  const [row] = await db
    .select({ n: count() })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, ENTERPRISE_OPS_AUDIT_ACTIONS.tenantPortabilityExport),
        eq(auditLogs.resourceType, "organization"),
        eq(auditLogs.resourceId, String(organizationId)),
        gte(auditLogs.createdAt, new Date(now.getTime() - 60 * 60_000)),
      ),
    );
  if (Number(row?.n ?? 0) >= ENTERPRISE_OPS_EXPORT_MAX_PER_HOUR) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `تم بلوغ الحد الأقصى لتصدير بيانات المدرسة (${ENTERPRISE_OPS_EXPORT_MAX_PER_HOUR} مرات في الساعة). حاول لاحقاً.`,
    });
  }
}

// ─── 30-Minute School Setup Wizard Pure Helpers ──────────────────────────────

const VALID_STEP_ID_SET = new Set<string>(SETUP_WIZARD_STEP_IDS_6);

export interface SetupWizardComputedMetrics {
  readonly completedStepIds: readonly SetupWizardStepId[];
  readonly completedCount: number;
  readonly totalSteps: number;
  readonly completionPercent: number;
  readonly completedMinutes: number;
  readonly estimatedMinutesRemaining: number;
  readonly totalEstimatedMinutes: typeof SETUP_WIZARD_TOTAL_MINUTES;
  readonly isCompleted: boolean;
  readonly nextRecommendedStepId: SetupWizardStepId | null;
}

/**
 * Pure deterministic calculator for the 30-Minute School Setup Wizard (6 steps).
 */
export function computeSetupWizardMetrics(
  rawCompletedStepIds: readonly string[],
): SetupWizardComputedMetrics {
  const seen = new Set<SetupWizardStepId>();
  for (const rawId of rawCompletedStepIds) {
    if (VALID_STEP_ID_SET.has(rawId)) {
      seen.add(rawId as SetupWizardStepId);
    }
  }

  const orderedCompleted = SETUP_WIZARD_STEP_IDS_6.filter(id => seen.has(id));
  const completedCount = orderedCompleted.length;
  const totalSteps = SETUP_WIZARD_STEP_IDS_6.length;
  const completionPercent = Math.round((completedCount / totalSteps) * 100);
  const completedMinutes = orderedCompleted.reduce(
    (sum, id) => sum + SETUP_WIZARD_STEPS_BY_ID[id].estimatedMinutes,
    0,
  );
  const estimatedMinutesRemaining = Math.max(
    0,
    SETUP_WIZARD_TOTAL_MINUTES - completedMinutes,
  );
  const nextRecommendedStepId =
    SETUP_WIZARD_STEP_IDS_6.find(id => !seen.has(id)) ?? null;

  return {
    completedStepIds: orderedCompleted,
    completedCount,
    totalSteps,
    completionPercent,
    completedMinutes,
    estimatedMinutesRemaining,
    totalEstimatedMinutes: SETUP_WIZARD_TOTAL_MINUTES,
    isCompleted: completedCount === totalSteps,
    nextRecommendedStepId,
  };
}

async function buildEnrichedSetupWizardState(
  db: DbInstance,
  orgCtx: ActiveOrgContext,
  progressRow: OrgSetupWizardProgress | null,
) {
  const orgId = orgCtx.organizationId;

  const [
    [activeMembersRow],
    [bellProfilesRow],
    [timetablesRow],
    [healthCampaignsRow],
    [govPolicyRow],
    [visitSimRow],
  ] = await Promise.all([
    db
      .select({ n: count() })
      .from(memberships)
      .where(and(eq(memberships.organizationId, orgId), eq(memberships.status, "active"))),
    db
      .select({ n: count() })
      .from(timingBellProfiles)
      .where(eq(timingBellProfiles.organizationId, orgId)),
    db
      .select({ n: count() })
      .from(timingTimetables)
      .where(eq(timingTimetables.organizationId, orgId)),
    db
      .select({ n: count() })
      .from(healthQrCampaigns)
      .where(eq(healthQrCampaigns.organizationId, orgId)),
    db
      .select({
        id: orgGovernancePolicies.id,
        aiProcessingOptOut: orgGovernancePolicies.aiProcessingOptOut,
        vacationModeEnabled: orgGovernancePolicies.vacationModeEnabled,
      })
      .from(orgGovernancePolicies)
      .where(eq(orgGovernancePolicies.scopeKey, orgScopeKey(orgId)))
      .limit(1),
    db
      .select({ n: count() })
      .from(visitSimulationRuns)
      .where(eq(visitSimulationRuns.organizationId, orgId)),
  ]);

  const activeMembersCount = Number(activeMembersRow?.n ?? 0);
  const bellProfilesCount = Number(bellProfilesRow?.n ?? 0);
  const timetablesCount = Number(timetablesRow?.n ?? 0);
  const healthCampaignsCount = Number(healthCampaignsRow?.n ?? 0);
  const visitSimsCount = Number(visitSimRow?.n ?? 0);

  const completedIds = progressRow?.completedStepsJson ?? [];
  const metrics = computeSetupWizardMetrics(completedIds);
  const completedSet = new Set<string>(metrics.completedStepIds);
  const notesMap = progressRow?.stepNotesJson ?? {};

  const autoSignals: Record<
    SetupWizardStepId,
    { ready: boolean; hintAr: string }
  > = {
    school_profile: {
      ready: Boolean(progressRow?.schoolStage || orgCtx.organizationSettings?.schoolStage),
      hintAr: progressRow?.schoolStage
        ? `تم تحديد المرحلة (${progressRow.schoolStage})${progressRow.complexModeEnabled ? " مع وضع المجمع المدرسي" : ""}.`
        : "حدّد المرحلة الدراسية ونمط المجمع والمدينة للانطلاق.",
    },
    roles_structure: {
      ready: activeMembersCount >= 2,
      hintAr:
        activeMembersCount >= 2
          ? `يوجد ${activeMembersCount} منسوب نشط في المدرسة حالياً.`
          : `المنسوبون النشطون حالياً: ${activeMembersCount} — أضف الوكلاء والموجهين والمعلمين.`,
    },
    timing_adhan: {
      ready: bellProfilesCount > 0 || timetablesCount > 0,
      hintAr:
        bellProfilesCount > 0 || timetablesCount > 0
          ? `تم إعداد ${bellProfilesCount} ملف جرس/أذان و${timetablesCount} جدول مدرسي.`
          : "اختر التوقيت الشتوي/الصيفي وأذان المدينة أو استورد الجدول المدرسي.",
    },
    health_compliance: {
      ready: healthCampaignsCount > 0,
      hintAr:
        healthCampaignsCount > 0
          ? `تم تفعيل ${healthCampaignsCount} حملة حصر صحي QR للأسر.`
          : "أطلق حملة الحصر الصحي QR الـ 16 حالة وملف الالتزام الـ 8.",
    },
    pdpl_ai_policy: {
      ready: Boolean(govPolicyRow),
      hintAr: govPolicyRow
        ? govPolicyRow.aiProcessingOptOut
          ? "سياسة الحوكمة مفعّلة (الوضع المحلي 100% — AI Opt-Out نشط)."
          : "سياسة الحوكمة مفعّلة مع التنقيح المحلي التلقائي PDPL."
        : "اضبط خيار AI Opt-Out ونافذة الإجازة المدرسية.",
    },
    etec_baseline: {
      ready: visitSimsCount > 0,
      hintAr:
        visitSimsCount > 0
          ? `تم توليد ${visitSimsCount} لقطة محاكاة جاهزية ETEC للمدرسة.`
          : "شغّل محاكاة يوم الزيارة لتوليد خط الأساس ETEC (49/50/52 مؤشراً).",
    },
  };

  const steps: Array<
    SetupWizardStepDefinition & {
      readonly completed: boolean;
      readonly autoDetectedReady: boolean;
      readonly liveHintAr: string;
      readonly notes: Record<string, unknown> | null;
    }
  > = SETUP_WIZARD_STEPS_6.map(step => ({
    ...step,
    completed: completedSet.has(step.stepId),
    autoDetectedReady: autoSignals[step.stepId].ready,
    liveHintAr: autoSignals[step.stepId].hintAr,
    notes: notesMap[step.stepId] ?? null,
  }));

  return {
    organizationId: orgId,
    organizationName: orgCtx.organizationName,
    canEdit: orgCtx.isOrgLeadership,
    schoolStage: progressRow?.schoolStage ?? null,
    complexModeEnabled: progressRow?.complexModeEnabled ?? false,
    schoolGenderMode: progressRow?.schoolGenderMode ?? null,
    calendarRegion: progressRow?.calendarRegion ?? "general_kingdom",
    cityId: progressRow?.cityId ?? "riyadh",
    ...metrics,
    startedAt: progressRow?.startedAt ? progressRow.startedAt.toISOString() : null,
    completedAt: progressRow?.completedAt ? progressRow.completedAt.toISOString() : null,
    updatedAt: progressRow?.updatedAt ? progressRow.updatedAt.toISOString() : null,
    steps,
  };
}

// ─── DTO Formatters ──────────────────────────────────────────────────────────

function formatPolicyDto(row: OrgGovernancePolicy | null | undefined) {
  if (!row) return null;
  return {
    id: row.id,
    scopeType: row.scopeType,
    scopeKey: row.scopeKey,
    organizationId: row.organizationId,
    userId: row.userId,
    aiProcessingOptOut: row.aiProcessingOptOut,
    aiOptOutReasonAr: row.aiOptOutReasonAr ?? null,
    vacationModeEnabled: row.vacationModeEnabled,
    vacationStartDateIso: row.vacationStartDateIso ?? null,
    vacationEndDateIso: row.vacationEndDateIso ?? null,
    vacationLabelAr: row.vacationLabelAr ?? null,
    pauseNonCriticalReminders: row.pauseNonCriticalReminders,
    pauseSlaEscalations: row.pauseSlaEscalations,
    vaultKeyVersion: row.vaultKeyVersion,
    vaultShreddedAt: row.vaultShreddedAt ? row.vaultShreddedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function formatShredEventDto(row: OrgCryptoShredEvent) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    executedByUserId: row.executedByUserId,
    previousKeyVersion: row.previousKeyVersion,
    shreddedRowsCount: row.shreddedRowsCount,
    affectedAliasIdsCount: row.affectedAliasIdsCount,
    reasonAr: row.reasonAr,
    destructionCertificateHash: row.destructionCertificateHash,
    receiptCode: row.receiptCode,
    executedAt: row.executedAt.toISOString(),
  };
}

// ─── tRPC Router (`enterpriseOpsRouter`) ─────────────────────────────────────

export const enterpriseOpsRouter = router({
  /**
   * `S-04` + `S-05`: Returns organization & user governance policies, effective AI Opt-Out state,
   * live Saudi School Vacation Mode evaluation, and official Saudi holiday presets.
   */
  getGovernancePolicies: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          asOfDateIso: z.string().regex(ISO_DATE_RE).optional(),
        })
        .strict()
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgId = input?.organizationId;
      let orgCtx: ActiveOrgContext | null = null;
      if (orgId) {
        orgCtx = await requireActiveOrgMembership(db, ctx.user.id, orgId);
      }

      const keys = [userScopeKey(ctx.user.id)];
      if (orgId) keys.push(orgScopeKey(orgId));

      const rows = await db
        .select()
        .from(orgGovernancePolicies)
        .where(inArray(orgGovernancePolicies.scopeKey, keys));

      const userPolicy = rows.find(r => r.scopeKey === userScopeKey(ctx.user.id)) ?? null;
      const orgPolicy = orgId
        ? (rows.find(r => r.scopeKey === orgScopeKey(orgId)) ?? null)
        : null;

      const orgOptedOut = Boolean(orgPolicy?.aiProcessingOptOut);
      const userOptedOut = Boolean(userPolicy?.aiProcessingOptOut);
      const effectiveAiOptOut = orgOptedOut || userOptedOut;
      const effectiveAiOptOutScope: AiOptOutScope | "none" = orgOptedOut
        ? "organization"
        : userOptedOut
          ? "user"
          : "none";

      const evalDate = input?.asOfDateIso ?? new Date();
      const vacationStatus = evaluateSchoolVacationWindow(orgPolicy, evalDate);

      const regionRaw =
        typeof orgCtx?.organizationSettings?.calendarRegion === "string"
          ? orgCtx.organizationSettings.calendarRegion
          : "general_kingdom";
      const calendarRegion: SaudiCalendarRegion = resolveSaudiCalendarRegion(regionRaw);
      const officialHolidayPresets = getOfficialHolidaysForRegion(
        calendarRegion,
        "1448-1449هـ",
      ).map(h => ({
        id: h.id,
        labelAr: h.title,
        startsOn: h.startsOn,
        endsOn: h.endsOn,
        kind: h.kind,
      }));

      return {
        organizationId: orgId ?? null,
        organizationName: orgCtx?.organizationName ?? null,
        canEditOrgPolicy: orgCtx?.isOrgLeadership ?? false,
        canExecuteCryptoShred: orgCtx?.isOwnerOrPrincipal ?? false,
        canExportTenantBundle: orgCtx?.isOwnerOrPrincipal ?? false,
        cryptoShredConfirmPhraseAr: CRYPTO_SHRED_CONFIRM_PHRASE,
        effectiveAiOptOut,
        effectiveAiOptOutScope,
        effectiveAiOptOutLabelAr:
          effectiveAiOptOutScope === "none"
            ? "المعالجة الذكية المنقّحة مفعّلة مع التنقيح المحلي التلقائي PDPL"
            : AI_OPT_OUT_SCOPE_LABELS_AR[effectiveAiOptOutScope],
        organizationPolicy: formatPolicyDto(orgPolicy),
        userPolicy: formatPolicyDto(userPolicy),
        vacationStatus,
        officialHolidayPresets,
      };
    }),

  /**
   * `S-04` + `S-05`: Updates either the user's personal AI Opt-Out preference (`scopeType: "user"`)
   * or the school-wide AI Opt-Out & Saudi Vacation Mode configuration (`scopeType: "organization"`).
   */
  updateGovernancePolicies: protectedProcedure
    .input(
      z
        .object({
          scopeType: z.enum(AI_OPT_OUT_SCOPES).default("organization"),
          organizationId: z.number().int().positive().optional(),
          aiProcessingOptOut: z.boolean().optional(),
          aiOptOutReasonAr: z.string().trim().max(240).nullable().optional(),
          vacationModeEnabled: z.boolean().optional(),
          vacationStartDateIso: z.string().trim().max(16).nullable().optional(),
          vacationEndDateIso: z.string().trim().max(16).nullable().optional(),
          vacationLabelAr: z.string().trim().max(160).nullable().optional(),
          pauseNonCriticalReminders: z.boolean().optional(),
          pauseSlaEscalations: z.boolean().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();

      if (input.scopeType === "user") {
        const key = userScopeKey(ctx.user.id);
        const [existing] = await db
          .select()
          .from(orgGovernancePolicies)
          .where(eq(orgGovernancePolicies.scopeKey, key))
          .limit(1);

        const nextOptOut = input.aiProcessingOptOut ?? existing?.aiProcessingOptOut ?? false;
        const nextReason =
          input.aiOptOutReasonAr !== undefined
            ? input.aiOptOutReasonAr
            : (existing?.aiOptOutReasonAr ?? null);

        await db
          .insert(orgGovernancePolicies)
          .values({
            scopeType: "user",
            scopeKey: key,
            organizationId: null,
            userId: ctx.user.id,
            aiProcessingOptOut: nextOptOut,
            aiOptOutReasonAr: nextReason,
            vacationModeEnabled: false,
            pauseNonCriticalReminders: true,
            pauseSlaEscalations: true,
            vaultKeyVersion: 1,
            updatedByUserId: ctx.user.id,
          })
          .onDuplicateKeyUpdate({
            set: {
              aiProcessingOptOut: nextOptOut,
              aiOptOutReasonAr: nextReason,
              updatedByUserId: ctx.user.id,
            },
          });

        const [saved] = await db
          .select()
          .from(orgGovernancePolicies)
          .where(eq(orgGovernancePolicies.scopeKey, key))
          .limit(1);

        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: ENTERPRISE_OPS_AUDIT_ACTIONS.governancePolicyUpdated,
          resourceType: "user",
          resourceId: String(ctx.user.id),
          metadata: {
            scopeType: "user",
            aiProcessingOptOut: nextOptOut,
          },
        });

        return {
          scopeType: "user" as const,
          policy: formatPolicyDto(saved),
          vacationStatus: evaluateSchoolVacationWindow(null),
        };
      }

      // Organization-scoped governance policy update
      if (!input.organizationId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "معرّف المدرسة مطلوب لتحديث سياسات الحوكمة المؤسسية.",
        });
      }

      await requireOrgLeadership(
        db,
        ctx.user.id,
        input.organizationId,
        "تحديث سياسات الحوكمة ووضع الإجازة",
      );

      const key = orgScopeKey(input.organizationId);
      const [existing] = await db
        .select()
        .from(orgGovernancePolicies)
        .where(eq(orgGovernancePolicies.scopeKey, key))
        .limit(1);

      const startIso =
        input.vacationStartDateIso !== undefined
          ? assertValidOptionalIsoDate(input.vacationStartDateIso, "تاريخ بداية الإجازة")
          : (existing?.vacationStartDateIso ?? null);
      const endIso =
        input.vacationEndDateIso !== undefined
          ? assertValidOptionalIsoDate(input.vacationEndDateIso, "تاريخ نهاية الإجازة")
          : (existing?.vacationEndDateIso ?? null);

      if (startIso && endIso && endIso < startIso) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "تاريخ نهاية الإجازة يجب أن يكون مساوياً لتاريخ البداية أو بعده.",
        });
      }

      const nextAiOptOut = input.aiProcessingOptOut ?? existing?.aiProcessingOptOut ?? false;
      const nextReason =
        input.aiOptOutReasonAr !== undefined
          ? input.aiOptOutReasonAr
          : (existing?.aiOptOutReasonAr ?? null);
      const nextVacationEnabled =
        input.vacationModeEnabled ?? existing?.vacationModeEnabled ?? false;
      const nextVacationLabel =
        input.vacationLabelAr !== undefined
          ? input.vacationLabelAr
          : (existing?.vacationLabelAr ?? null);
      const nextPauseReminders =
        input.pauseNonCriticalReminders ?? existing?.pauseNonCriticalReminders ?? true;
      const nextPauseSla =
        input.pauseSlaEscalations ?? existing?.pauseSlaEscalations ?? true;

      await db
        .insert(orgGovernancePolicies)
        .values({
          scopeType: "organization",
          scopeKey: key,
          organizationId: input.organizationId,
          userId: null,
          aiProcessingOptOut: nextAiOptOut,
          aiOptOutReasonAr: nextReason,
          vacationModeEnabled: nextVacationEnabled,
          vacationStartDateIso: startIso,
          vacationEndDateIso: endIso,
          vacationLabelAr: nextVacationLabel,
          pauseNonCriticalReminders: nextPauseReminders,
          pauseSlaEscalations: nextPauseSla,
          vaultKeyVersion: existing?.vaultKeyVersion ?? 1,
          updatedByUserId: ctx.user.id,
        })
        .onDuplicateKeyUpdate({
          set: {
            aiProcessingOptOut: nextAiOptOut,
            aiOptOutReasonAr: nextReason,
            vacationModeEnabled: nextVacationEnabled,
            vacationStartDateIso: startIso,
            vacationEndDateIso: endIso,
            vacationLabelAr: nextVacationLabel,
            pauseNonCriticalReminders: nextPauseReminders,
            pauseSlaEscalations: nextPauseSla,
            updatedByUserId: ctx.user.id,
          },
        });

      const [saved] = await db
        .select()
        .from(orgGovernancePolicies)
        .where(eq(orgGovernancePolicies.scopeKey, key))
        .limit(1);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: ENTERPRISE_OPS_AUDIT_ACTIONS.governancePolicyUpdated,
        resourceType: "organization",
        resourceId: String(input.organizationId),
        metadata: {
          scopeType: "organization",
          organizationId: input.organizationId,
          aiProcessingOptOut: nextAiOptOut,
          vacationModeEnabled: nextVacationEnabled,
          vacationStartDateIso: startIso,
          vacationEndDateIso: endIso,
        },
      });

      return {
        scopeType: "organization" as const,
        policy: formatPolicyDto(saved),
        vacationStatus: evaluateSchoolVacationWindow(saved),
      };
    }),

  /**
   * `S-03` Crypto-Shredding: Strictly school owner/principal ONLY.
   * Requires exact Arabic confirmation phrase (`إتلاف مفاتيح المدرسة نهائياً`) + reason.
   * Atomically destroys the org's vault key version & overwrites all `student_identity_vault`
   * ciphertexts/IVs/authTags for that org with cryptographic tombstones (`keyVersion = 0`),
   * permanently rendering all vaulted student identities mathematically unrecoverable!
   */
  executeOrgCryptoShred: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          confirmPhrase: z.string().min(1).max(120),
          reasonAr: z.string().trim().min(5).max(1000),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();

      // Strictly school owner or active principal ONLY (`FORBIDDEN` for non-owners!)
      await requireSchoolOwnerOrPrincipal(
        db,
        ctx.user.id,
        input.organizationId,
        "الإتلاف التشفيري لمفاتيح خزنة المدرسة",
      );

      if (!isExactCryptoShredConfirmPhrase(input.confirmPhrase)) {
        await db
          .insert(auditLogs)
          .values({
            actorUserId: ctx.user.id,
            action: ENTERPRISE_OPS_AUDIT_ACTIONS.cryptoShredRejected,
            resourceType: "organization",
            resourceId: String(input.organizationId),
            metadata: {
              organizationId: input.organizationId,
              reason: "confirmation_phrase_mismatch",
            },
          })
          .catch(() => undefined);

        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `${ENTERPRISE_OPS_SHRED_PHRASE_MISMATCH_CODE}: يجب كتابة عبارة التأكيد حرفياً: «${CRYPTO_SHRED_CONFIRM_PHRASE}» لإتمام الإتلاف التشفيري.`,
        });
      }

      const now = nowUtcSecond();
      const receiptCode = buildCryptoShredReceiptCode();
      const confirmationPhraseHash = sha256Hex(CRYPTO_SHRED_CONFIRM_PHRASE);
      const nonceHex = randomBytes(16).toString("hex");

      const result = await db.transaction(async tx => {
        const key = orgScopeKey(input.organizationId);
        const [existingPolicy] = await tx
          .select({
            id: orgGovernancePolicies.id,
            vaultKeyVersion: orgGovernancePolicies.vaultKeyVersion,
          })
          .from(orgGovernancePolicies)
          .where(eq(orgGovernancePolicies.scopeKey, key))
          .limit(1);

        const previousKeyVersion = existingPolicy?.vaultKeyVersion ?? 1;

        const vaultRows = await tx
          .select({
            studentAliasId: studentIdentityVault.studentAliasId,
          })
          .from(studentIdentityVault)
          .where(eq(studentIdentityVault.organizationId, input.organizationId));

        // Cryptographically overwrite every vault row for this org with irreversible tombstones
        const zeroIvBase64 = Buffer.alloc(12, 0).toString("base64");
        const zeroTagBase64 = Buffer.alloc(16, 0).toString("base64");

        for (const row of vaultRows) {
          const randomTombstoneBlob = randomBytes(64).toString("base64");
          await tx
            .update(studentIdentityVault)
            .set({
              encryptedPayloadBlob: randomTombstoneBlob,
              iv: zeroIvBase64,
              authTag: zeroTagBase64,
              keyVersion: 0,
            })
            .where(
              and(
                eq(studentIdentityVault.organizationId, input.organizationId),
                eq(studentIdentityVault.studentAliasId, row.studentAliasId),
              ),
            );
        }

        // Wipe per-org HMAC dedup fingerprints derived from the destroyed key
        const orgAliases = await tx
          .select({ id: schoolStudentAliases.id })
          .from(schoolStudentAliases)
          .where(eq(schoolStudentAliases.organizationId, input.organizationId));

        if (orgAliases.length > 0) {
          await tx
            .update(schoolStudentAliases)
            .set({ noorHashFingerprint: null })
            .where(eq(schoolStudentAliases.organizationId, input.organizationId));
        }

        // Mark org vault key destroyed (`vaultKeyVersion = 0`, `vaultShreddedAt = now`)
        await tx
          .insert(orgGovernancePolicies)
          .values({
            scopeType: "organization",
            scopeKey: key,
            organizationId: input.organizationId,
            userId: null,
            aiProcessingOptOut: false,
            vacationModeEnabled: false,
            pauseNonCriticalReminders: true,
            pauseSlaEscalations: true,
            vaultKeyVersion: 0,
            vaultShreddedAt: now,
            updatedByUserId: ctx.user.id,
          })
          .onDuplicateKeyUpdate({
            set: {
              vaultKeyVersion: 0,
              vaultShreddedAt: now,
              updatedByUserId: ctx.user.id,
            },
          });

        const shreddedRowsCount = vaultRows.length;
        const affectedAliasIdsCount = orgAliases.length;
        const destructionCertificateHash = computeDestructionCertificateHash({
          organizationId: input.organizationId,
          executedByUserId: ctx.user.id,
          previousKeyVersion,
          shreddedRowsCount,
          affectedAliasIdsCount,
          receiptCode,
          executedAtIso: now.toISOString(),
          nonceHex,
        });

        const [insertRes] = await tx.insert(orgCryptoShredEvents).values({
          organizationId: input.organizationId,
          executedByUserId: ctx.user.id,
          previousKeyVersion,
          shreddedRowsCount,
          affectedAliasIdsCount,
          confirmationPhraseHash,
          reasonAr: input.reasonAr,
          destructionCertificateHash,
          receiptCode,
          executedAt: now,
        });

        const eventId = Number(insertRes.insertId);

        // Immutable audit receipt (zero student PII)
        await tx.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: ENTERPRISE_OPS_AUDIT_ACTIONS.cryptoShredExecuted,
          resourceType: "organization",
          resourceId: String(input.organizationId),
          metadata: {
            organizationId: input.organizationId,
            shredEventId: eventId,
            receiptCode,
            previousKeyVersion,
            newKeyVersion: 0,
            shreddedRowsCount,
            affectedAliasIdsCount,
            destructionCertificateHash,
          },
        });

        const [createdEvent] = await tx
          .select()
          .from(orgCryptoShredEvents)
          .where(eq(orgCryptoShredEvents.id, eventId))
          .limit(1);

        return createdEvent!;
      });

      return {
        shredded: true as const,
        vaultKeyVersion: 0 as const,
        event: formatShredEventDto(result),
        certificateSummaryAr:
          `تم إتلاف مفتاح خزنة المدرسة تشفيرياً (${result.receiptCode}) وطمس ${result.shreddedRowsCount} سجل هوية مشفّر نهائياً بصورة غير قابلة للاسترجاع رياضياً.`,
      };
    }),

  /**
   * `S-03`: Lists immutable Crypto-Shredding destruction certificates for an organization.
   * Scoped strictly to active school leadership (`owner`, `principal`, or `admin`).
   */
  listCryptoShredEvents: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          limit: z.number().int().min(1).max(50).default(20),
        })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireOrgLeadership(
        db,
        ctx.user.id,
        input.organizationId,
        "عرض سجل شهادات الإتلاف التشفيري",
      );

      const rows = await db
        .select()
        .from(orgCryptoShredEvents)
        .where(eq(orgCryptoShredEvents.organizationId, input.organizationId))
        .orderBy(desc(orgCryptoShredEvents.executedAt), desc(orgCryptoShredEvents.id))
        .limit(input.limit);

      return {
        organizationId: input.organizationId,
        events: rows.map(formatShredEventDto),
      };
    }),

  /**
   * `S-06` Full Tenant Data Portability Export (`json` | UTF-8 BOM `csv`).
   * Strictly school owner/principal ONLY (`FORBIDDEN` otherwise), rate-limited,
   * exports non-clinical operational datasets ONLY, deep-redacts secrets/PII,
   * computes SHA-256 checksum, and logs immutable `audit_logs`.
   */
  exportTenantPortabilityBundle: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          format: z.enum(EXPORT_FORMATS).default("json"),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgCtx = await requireSchoolOwnerOrPrincipal(
        db,
        ctx.user.id,
        input.organizationId,
        "تصدير حزمة بيانات المدرسة الكاملة (قابلية النقل)",
      );

      if (
        !tenantExportBurstLimiter.allow(
          getClientIp(ctx),
          `tenant-export:${input.organizationId}`,
        ) ||
        !tenantExportOrgBurstLimiter.allow(
          `org:${input.organizationId}`,
          "tenant-export",
        )
      ) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "طلبات تصدير متتالية كثيرة لهذه المدرسة. انتظر دقيقة ثم حاول مجددًا.",
        });
      }

      const now = nowUtcSecond();
      await assertTenantExportHourlyQuota(db, input.organizationId, now);

      const bundle = await collectTenantPortabilityBundle(db, orgCtx, now);
      const artifact = serializeTenantPortabilityBundle(bundle, input.format);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: ENTERPRISE_OPS_AUDIT_ACTIONS.tenantPortabilityExport,
        resourceType: "organization",
        resourceId: String(input.organizationId),
        metadata: {
          organizationId: input.organizationId,
          format: input.format,
          bytes: artifact.bytes,
          sha256: artifact.sha256,
          totalRows: bundle.totalRows,
          sectionCount: bundle.sections.length,
        },
      });

      return {
        ...artifact,
        organizationId: bundle.organizationId,
        organizationName: bundle.organizationName,
        generatedAt: bundle.generatedAt,
        totalRows: bundle.totalRows,
        excludedDatasets: bundle.excludedDatasets,
        sections: bundle.sections.map(s => ({
          key: s.key,
          titleAr: s.titleAr,
          rowCount: s.rowCount,
          truncated: s.truncated,
        })),
      };
    }),

  /**
   * 30-Minute School Setup Wizard: Fetches live 6-step progress, completion %,
   * estimated remaining minutes, and auto-detected operational signals for an organization.
   */
  getSetupWizardState: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
        })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgCtx = await requireActiveOrgMembership(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [progressRow] = await db
        .select()
        .from(orgSetupWizardProgress)
        .where(eq(orgSetupWizardProgress.organizationId, input.organizationId))
        .limit(1);

      return buildEnrichedSetupWizardState(db, orgCtx, progressRow ?? null);
    }),

  /**
   * 30-Minute School Setup Wizard: Marks one of the 6 onboarding steps complete/incomplete,
   * updates optional school profile metadata, recomputes % and remaining minutes, and persists.
   */
  completeSetupWizardStep: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          stepId: z.enum(SETUP_WIZARD_STEP_IDS_6),
          completed: z.boolean().default(true),
          notes: z.record(z.string(), z.unknown()).optional(),
          schoolStage: z.enum(SCHOOL_STAGES_EXTENDED).optional(),
          complexModeEnabled: z.boolean().optional(),
          schoolGenderMode: z.enum(SCHOOL_GENDER_MODES_EXTENDED).optional(),
          calendarRegion: z.enum(CALENDAR_REGION_VALUES).optional(),
          cityId: z.string().trim().min(2).max(32).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgCtx = await requireOrgLeadership(
        db,
        ctx.user.id,
        input.organizationId,
        "تحديث خطوات معالج إعداد المدرسة",
      );

      const [existing] = await db
        .select()
        .from(orgSetupWizardProgress)
        .where(eq(orgSetupWizardProgress.organizationId, input.organizationId))
        .limit(1);

      const currentSet = new Set<string>(existing?.completedStepsJson ?? []);
      if (input.completed) {
        currentSet.add(input.stepId);
      } else {
        currentSet.delete(input.stepId);
      }

      const metrics = computeSetupWizardMetrics(Array.from(currentSet));
      const nextNotes: Record<string, Record<string, unknown>> = {
        ...(existing?.stepNotesJson ?? {}),
      };
      if (input.notes) {
        nextNotes[input.stepId] = deepRedactTenantExportValue(
          input.notes,
        ) as Record<string, unknown>;
      }

      const now = nowUtcSecond();
      const completedAt = metrics.isCompleted ? (existing?.completedAt ?? now) : null;
      const nextStage = input.schoolStage ?? existing?.schoolStage ?? null;
      const nextComplex = input.complexModeEnabled ?? existing?.complexModeEnabled ?? false;
      const nextGender = input.schoolGenderMode ?? existing?.schoolGenderMode ?? null;
      const nextRegion = input.calendarRegion ?? existing?.calendarRegion ?? "general_kingdom";
      const nextCity = input.cityId ?? existing?.cityId ?? "riyadh";

      await db
        .insert(orgSetupWizardProgress)
        .values({
          organizationId: input.organizationId,
          completedStepsJson: [...metrics.completedStepIds],
          stepNotesJson: nextNotes,
          schoolStage: nextStage,
          complexModeEnabled: nextComplex,
          schoolGenderMode: nextGender,
          calendarRegion: nextRegion,
          cityId: nextCity,
          completionPercent: metrics.completionPercent,
          estimatedMinutesRemaining: metrics.estimatedMinutesRemaining,
          startedAt: existing?.startedAt ?? now,
          completedAt,
          updatedByUserId: ctx.user.id,
        })
        .onDuplicateKeyUpdate({
          set: {
            completedStepsJson: [...metrics.completedStepIds],
            stepNotesJson: nextNotes,
            schoolStage: nextStage,
            complexModeEnabled: nextComplex,
            schoolGenderMode: nextGender,
            calendarRegion: nextRegion,
            cityId: nextCity,
            completionPercent: metrics.completionPercent,
            estimatedMinutesRemaining: metrics.estimatedMinutesRemaining,
            completedAt,
            updatedByUserId: ctx.user.id,
          },
        });

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: ENTERPRISE_OPS_AUDIT_ACTIONS.setupWizardStepUpdated,
        resourceType: "organization",
        resourceId: String(input.organizationId),
        metadata: {
          organizationId: input.organizationId,
          stepId: input.stepId,
          completed: input.completed,
          completionPercent: metrics.completionPercent,
          estimatedMinutesRemaining: metrics.estimatedMinutesRemaining,
        },
      });

      const [saved] = await db
        .select()
        .from(orgSetupWizardProgress)
        .where(eq(orgSetupWizardProgress.organizationId, input.organizationId))
        .limit(1);

      return buildEnrichedSetupWizardState(db, orgCtx, saved ?? null);
    }),

  /**
   * 30-Minute School Setup Wizard Quick-Start:
   * Configures core Saudi school profile (stage, complex mode, gender mode, regional MoE calendar,
   * city adhan) + initializes org PDPL / AI Opt-Out & optional Vacation Mode policy in one atomic step,
   * automatically marking `school_profile` and `pdpl_ai_policy` completed!
   */
  bootstrapSchoolQuickStart: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          schoolNameAr: z.string().trim().min(2).max(240).optional(),
          schoolStage: z.enum(SCHOOL_STAGES_EXTENDED),
          complexModeEnabled: z.boolean().default(false),
          schoolGenderMode: z.enum(SCHOOL_GENDER_MODES_EXTENDED).default("boys"),
          calendarRegion: z.enum(CALENDAR_REGION_VALUES).default("general_kingdom"),
          cityId: z.string().trim().min(2).max(32).default("riyadh"),
          aiProcessingOptOut: z.boolean().default(false),
          vacationModeEnabled: z.boolean().default(false),
          vacationStartDateIso: z.string().trim().max(16).nullable().optional(),
          vacationEndDateIso: z.string().trim().max(16).nullable().optional(),
          vacationLabelAr: z.string().trim().max(160).nullable().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgCtx = await requireOrgLeadership(
        db,
        ctx.user.id,
        input.organizationId,
        "التهيئة السريعة للمدرسة",
      );

      const startIso = assertValidOptionalIsoDate(
        input.vacationStartDateIso,
        "تاريخ بداية الإجازة",
      );
      const endIso = assertValidOptionalIsoDate(
        input.vacationEndDateIso,
        "تاريخ نهاية الإجازة",
      );
      if (startIso && endIso && endIso < startIso) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "تاريخ نهاية الإجازة يجب أن يكون مساوياً لتاريخ البداية أو بعده.",
        });
      }

      const now = nowUtcSecond();
      const govKey = orgScopeKey(input.organizationId);

      await db.transaction(async tx => {
        const mergedSettings: Record<string, unknown> = {
          ...(orgCtx.organizationSettings ?? {}),
          schoolStage: input.schoolStage,
          complexModeEnabled: input.complexModeEnabled,
          schoolGenderMode: input.schoolGenderMode,
          calendarRegion: input.calendarRegion,
          cityId: input.cityId,
          quickStartBootstrappedAt: now.toISOString(),
        };

        await tx
          .update(organizations)
          .set({
            ...(input.schoolNameAr ? { name: input.schoolNameAr } : {}),
            settings: mergedSettings,
          })
          .where(eq(organizations.id, input.organizationId));

        await tx
          .insert(orgGovernancePolicies)
          .values({
            scopeType: "organization",
            scopeKey: govKey,
            organizationId: input.organizationId,
            userId: null,
            aiProcessingOptOut: input.aiProcessingOptOut,
            vacationModeEnabled: input.vacationModeEnabled,
            vacationStartDateIso: startIso,
            vacationEndDateIso: endIso,
            vacationLabelAr: input.vacationLabelAr ?? null,
            pauseNonCriticalReminders: true,
            pauseSlaEscalations: true,
            vaultKeyVersion: 1,
            updatedByUserId: ctx.user.id,
          })
          .onDuplicateKeyUpdate({
            set: {
              aiProcessingOptOut: input.aiProcessingOptOut,
              vacationModeEnabled: input.vacationModeEnabled,
              vacationStartDateIso: startIso,
              vacationEndDateIso: endIso,
              vacationLabelAr: input.vacationLabelAr ?? null,
              updatedByUserId: ctx.user.id,
            },
          });

        const [existingWizard] = await tx
          .select()
          .from(orgSetupWizardProgress)
          .where(eq(orgSetupWizardProgress.organizationId, input.organizationId))
          .limit(1);

        const nextCompleted = new Set<string>(existingWizard?.completedStepsJson ?? []);
        nextCompleted.add("school_profile");
        nextCompleted.add("pdpl_ai_policy");
        const metrics = computeSetupWizardMetrics(Array.from(nextCompleted));

        const nextNotes: Record<string, Record<string, unknown>> = {
          ...(existingWizard?.stepNotesJson ?? {}),
          school_profile: {
            schoolStage: input.schoolStage,
            complexModeEnabled: input.complexModeEnabled,
            schoolGenderMode: input.schoolGenderMode,
            calendarRegion: input.calendarRegion,
            cityId: input.cityId,
          },
          pdpl_ai_policy: {
            aiProcessingOptOut: input.aiProcessingOptOut,
            vacationModeEnabled: input.vacationModeEnabled,
          },
        };

        await tx
          .insert(orgSetupWizardProgress)
          .values({
            organizationId: input.organizationId,
            completedStepsJson: [...metrics.completedStepIds],
            stepNotesJson: nextNotes,
            schoolStage: input.schoolStage,
            complexModeEnabled: input.complexModeEnabled,
            schoolGenderMode: input.schoolGenderMode,
            calendarRegion: input.calendarRegion,
            cityId: input.cityId,
            completionPercent: metrics.completionPercent,
            estimatedMinutesRemaining: metrics.estimatedMinutesRemaining,
            startedAt: existingWizard?.startedAt ?? now,
            completedAt: metrics.isCompleted ? (existingWizard?.completedAt ?? now) : null,
            updatedByUserId: ctx.user.id,
          })
          .onDuplicateKeyUpdate({
            set: {
              completedStepsJson: [...metrics.completedStepIds],
              stepNotesJson: nextNotes,
              schoolStage: input.schoolStage,
              complexModeEnabled: input.complexModeEnabled,
              schoolGenderMode: input.schoolGenderMode,
              calendarRegion: input.calendarRegion,
              cityId: input.cityId,
              completionPercent: metrics.completionPercent,
              estimatedMinutesRemaining: metrics.estimatedMinutesRemaining,
              completedAt: metrics.isCompleted ? (existingWizard?.completedAt ?? now) : null,
              updatedByUserId: ctx.user.id,
            },
          });

        await tx.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: ENTERPRISE_OPS_AUDIT_ACTIONS.setupWizardQuickStart,
          resourceType: "organization",
          resourceId: String(input.organizationId),
          metadata: {
            organizationId: input.organizationId,
            schoolStage: input.schoolStage,
            complexModeEnabled: input.complexModeEnabled,
            calendarRegion: input.calendarRegion,
            cityId: input.cityId,
            aiProcessingOptOut: input.aiProcessingOptOut,
          },
        });
      });

      const refreshedOrgCtx = await requireActiveOrgMembership(
        db,
        ctx.user.id,
        input.organizationId,
      );
      const [savedWizard] = await db
        .select()
        .from(orgSetupWizardProgress)
        .where(eq(orgSetupWizardProgress.organizationId, input.organizationId))
        .limit(1);
      const [savedPolicy] = await db
        .select()
        .from(orgGovernancePolicies)
        .where(eq(orgGovernancePolicies.scopeKey, govKey))
        .limit(1);

      return {
        bootstrapped: true as const,
        wizard: await buildEnrichedSetupWizardState(db, refreshedOrgCtx, savedWizard ?? null),
        governancePolicy: formatPolicyDto(savedPolicy),
        vacationStatus: evaluateSchoolVacationWindow(savedPolicy),
      };
    }),
});

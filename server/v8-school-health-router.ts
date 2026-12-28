/**
 * SERS v8.1-S7 (`SCH-HEALTH`) — School Health Backend tRPC Router
 *
 * Security, PDPL & Saudi MoE / ETEC Invariants:
 * - Strict PDPL `LOG-09, LOG-11` (`0` medical diagnosis leak to teachers, PE teachers,
 *   canteen operators, or principal summary / executive PDFs).
 * - Student legal names & guardian phones are encrypted with per-org HKDF AES-256-GCM
 *   in `student_identity_vault`; every unmask is strictly authorized & audit-logged.
 * - Anonymous school-wide canteen allergen notices (`HC-04` / `HC-07` / `HC-10`) contain
 *   ZERO student names, ZERO alias codes, and ZERO medical diagnosis terms.
 * - Automatic clinic pattern alerts: >=2 visits in 7 days (medical/injury/chronic) and
 *   >=3 communicable visits in same grade/section in 72 hours (grade/section aggregate only).
 * - PHC referrals automatically track 3 Saudi school working days SLA (skipping Fri/Sat).
 * - Canteen `م ن 107` auto-escalates to a real `SAFE-LOG` record in `school_module_records`
 *   + principal/vice-principal `notifications` when `consecutiveFailCount >= 2` or
 *   `criticalFailuresCount >= 1`.
 * - `HLT-INV` dispense enforces a HARD `409 CONFLICT` lock whenever the selected batch or
 *   item `nearestExpiryDate` is expired (`<= today`).
 * - `KS-07` 11-second executive health PDF report, Canteen `م ن 107` PDF, Committee Minute
 *   PDF, and Parent QR Poster PDF wired directly to `server/v8-health-pdf-renderer.ts`.
 */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, notifications, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import {
  healthCanteenInspections,
  healthCaseRecords,
  healthClinicVisits,
  healthCommitteeMinutes,
  healthFirstAidInventory,
  healthInventoryTransactions,
  healthJointPlanPrograms,
  healthPhcReferrals,
  healthQrCampaigns,
  healthVaccinationConsents,
  schoolStudentAliases,
  studentSafetyBadges,
  type HealthFirstAidInventoryItem,
} from "../drizzle/school-health";
import { schoolModuleRecords, workAssignments } from "../drizzle/school-modules";
import {
  CANONICAL_HEALTH_CONDITIONS,
  CANONICAL_HEALTH_CONDITIONS_BY_ID,
  CANTEEN_ALERT_CONDITION_IDS,
  CANTEEN_MN107_BY_CODE,
  CANTEEN_MN107_CHECKLIST,
  CLINIC_VISIT_COMPLAINTS,
  CLINIC_VISIT_DISPOSITIONS,
  CLINIC_VISIT_SEVERITIES,
  CLINIC_VISIT_SOURCE_MODULES,
  COMMITTEE_MINUTE_STATUSES,
  computeNearestExpiryDate,
  computePhcDueFollowUpAt,
  containsMedicalDiagnosisLeak,
  evaluateCanteenChecklist,
  formatStudentAliasCode,
  HEALTH_14_STANDARD_LINKS,
  HEALTH_CASE_SEVERITIES,
  HEALTH_CASE_TRIAGE_STATUSES,
  HEALTH_COMMITTEE_MINUTE_CODES,
  HEALTH_COMMITTEE_MINUTE_TEMPLATES,
  HEALTH_CONDITION_IDS,
  HEALTH_QR_CAMPAIGN_TYPES,
  isHealthBatchExpired,
  JOINT_PLAN_1448H_PROGRAMS,
  JOINT_PLAN_PROGRAM_STATUSES,
  NON_DIAGNOSTIC_BADGE_ALLOWLIST,
  PE_EXEMPTION_LEVELS,
  PHC_REFERRAL_STATUSES,
  SAFETY_BADGE_CATEGORIES,
  STUDENT_ALIAS_GENDERS,
  VACCINATION_CONSENT_DECISIONS,
  type CanteenChecklistEntry,
  type CanteenEscalationStatus,
  type ClinicTriggeredAlert,
  type HealthCaseSeverity,
  type HealthCommitteeMinuteCode,
  type HealthConditionId,
  type HealthInventoryBatch,
  type PeExemptionLevel,
  type PhcReferralStatus,
  type SafetyBadgeCategory,
} from "../shared/school-health-contracts";
import { filterSmartDocumentsByDomainOrRole } from "../shared/smart-documents-catalog";
import { isAssignmentWritableNow } from "./assignment-db";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import {
  renderCanteen107Pdf,
  renderElevenSecondHealthReportPdf,
  renderHealthCommitteeMinutePdf,
  renderHealthQrPosterPdf,
  type HealthPdfRenderOptions,
} from "./v8-health-pdf-renderer";
import {
  assertHealthVaultAccess,
  assertPdplAnonymousCanteenNotice,
  assertPdplNoDiagnosisLeak,
  assertPdplPayloadZeroDiagnosisLeak,
  buildPdplVerifiedSafetyBadge,
  computeOrgStudentFingerprint,
  HealthVaultForbiddenError,
  HealthVaultTamperError,
  revealStudentIdentityFromVault,
  upsertStudentIdentityVaultRecord,
} from "./v8-health-vault";

// ─── Public QR Rate Limiter & Test Hooks ─────────────────────────────────────

function buildHealthQrRateLimiter() {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts: 80,
    maxTokenAttempts: 40,
    maxBuckets: 10_000,
  });
}

let healthPublicQrRateLimiter = buildHealthQrRateLimiter();

export function resetHealthPublicQrRateLimiterForTests(): void {
  healthPublicQrRateLimiter = buildHealthQrRateLimiter();
}

let pdfRenderOptionsOverride: HealthPdfRenderOptions | undefined;

export function setHealthPdfRenderOptionsForTests(
  options: HealthPdfRenderOptions | undefined,
): void {
  pdfRenderOptionsOverride = options;
}

// ─── Constants & Internal Helpers ────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

const SEVERITY_RANK: Readonly<Record<HealthCaseSeverity, number>> = {
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
};

const PE_EXEMPTION_RANK: Readonly<Record<PeExemptionLevel, number>> = {
  none: 0,
  modified: 1,
  full_exemption: 2,
};

const MEDICAL_PATTERN_COMPLAINTS = new Set<string>([
  "fainting_dizziness",
  "respiratory_distress",
  "metabolic_fatigue",
  "allergic_reaction",
]);

const INJURY_PATTERN_COMPLAINTS = new Set<string>([
  "injury_yard",
  "injury_classroom",
]);

const CANTEEN_AND_INVENTORY_ROLE_PACKS = new Set<string>([
  "counselor-health",
  "counselor-student",
  "deputy-student",
  "deputy-school",
  "deputy-school-affairs",
  "principal",
]);

const PRINCIPAL_ESCALATION_ROLE_PACKS = new Set<string>([
  "principal",
  "deputy-school",
  "deputy-school-affairs",
  "deputy-student",
]);

const OPEN_PHC_STATUSES = new Set<PhcReferralStatus>([
  "issued",
  "guardian_received",
  "awaiting_phc_reply",
  "overdue_followup",
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_MONTH_RE = /^\d{4}-\d{2}$/;

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً.",
    });
  }
  return db;
}

function isMysqlDuplicateError(error: unknown): boolean {
  let curr: unknown = error;
  while (curr && typeof curr === "object") {
    const obj = curr as { code?: unknown; errno?: unknown; cause?: unknown };
    if (obj.code === "ER_DUP_ENTRY" || obj.errno === 1062) return true;
    curr = obj.cause;
  }
  return false;
}

function mapVaultError(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  if (err instanceof HealthVaultForbiddenError) {
    throw new TRPCError({ code: "FORBIDDEN", message: err.message });
  }
  if (err instanceof HealthVaultTamperError) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: err.message });
  }
  throw err;
}

function resolveClientIp(req: unknown): string {
  if (!req || typeof req !== "object") return "unknown";
  const r = req as {
    ip?: unknown;
    headers?: Record<string, unknown>;
    socket?: { remoteAddress?: unknown };
  };
  const forwarded = r.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  if (typeof r.ip === "string" && r.ip.trim()) return r.ip.trim();
  if (typeof r.socket?.remoteAddress === "string" && r.socket.remoteAddress.trim()) {
    return r.socket.remoteAddress.trim();
  }
  return "unknown";
}

function resolveBaseOrigin(req: unknown, override?: string): string {
  if (override?.trim()) {
    return override.trim().replace(/\/+$/, "");
  }
  if (req && typeof req === "object") {
    const r = req as { headers?: Record<string, unknown>; protocol?: unknown };
    const host = r.headers?.host;
    if (typeof host === "string" && host.trim()) {
      const protoHeader = r.headers?.["x-forwarded-proto"];
      const proto =
        typeof protoHeader === "string" && protoHeader.trim()
          ? protoHeader.split(",")[0]!.trim()
          : typeof r.protocol === "string" && r.protocol.trim()
            ? r.protocol.trim()
            : "https";
      return `${proto}://${host.trim()}`;
    }
  }
  return "https://sers.edu.sa";
}

function generatePublicToken(): string {
  return randomBytes(24).toString("base64url").slice(0, 32);
}

function generateVerifyCode12(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(12);
  let out = "";
  for (let i = 0; i < 12; i += 1) {
    out += chars[bytes[i]! % chars.length];
  }
  return out;
}

function formatIsoDateUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function requireActiveOrgMembership(
  db: DbLike,
  userId: number,
  organizationId: number,
): Promise<{
  org: { id: number; name: string; status: string };
  membership: { id: number; role: string; status: string };
}> {
  const [org] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      status: organizations.status,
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
      message: "لا تملك عضوية نشطة في هذه المدرسة.",
    });
  }

  return { org, membership };
}

async function assertHealthOpsAccess(
  db: DbLike,
  actorUserId: number,
  organizationId: number,
): Promise<{
  org: { id: number; name: string; status: string };
  membership: { id: number; role: string; status: string };
}> {
  const ctx = await requireActiveOrgMembership(db, actorUserId, organizationId);
  if (ctx.membership.role === "owner" || ctx.membership.role === "admin") {
    return ctx;
  }

  const now = new Date();
  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, actorUserId),
      ),
    );
  const hasPack = assignments.some(
    row => isAssignmentWritableNow(row, now) && CANTEEN_AND_INVENTORY_ROLE_PACKS.has(row.rolePackId),
  );
  if (hasPack) {
    return ctx;
  }

  try {
    await assertHealthVaultAccess({
      actorUserId,
      organizationId,
      allowSchoolAdmin: true,
      db,
    });
    return ctx;
  } catch (err) {
    mapVaultError(err);
  }
}

async function assertClinicalAccess(
  db: DbLike,
  actorUserId: number,
  organizationId: number,
) {
  try {
    return await assertHealthVaultAccess({
      actorUserId,
      organizationId,
      allowSchoolAdmin: true,
      db,
    });
  } catch (err) {
    mapVaultError(err);
  }
}

async function allocateNextStudentAliasInTx(
  tx: DbTransaction,
  input: {
    organizationId: number;
    grade: string;
    section: string;
    gender: "male" | "female";
    birthYearMonth?: string | null;
    noorHashFingerprint?: string | null;
  },
) {
  const [countRow] = await tx
    .select({ maxId: sql<number>`COALESCE(MAX(${schoolStudentAliases.id}), 0)`, cnt: sql<number>`COUNT(*)` })
    .from(schoolStudentAliases)
    .where(eq(schoolStudentAliases.organizationId, input.organizationId));

  let seq = Number(countRow?.cnt ?? 0) + 1;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const aliasCode = formatStudentAliasCode(input.organizationId, seq + attempt);
    try {
      const [inserted] = await tx.insert(schoolStudentAliases).values({
        organizationId: input.organizationId,
        aliasCode,
        grade: input.grade.trim().slice(0, 64),
        section: input.section.trim().slice(0, 32),
        gender: input.gender,
        birthYearMonth: input.birthYearMonth?.trim() || null,
        noorHashFingerprint: input.noorHashFingerprint ?? null,
        status: "active",
      });
      return {
        id: Number(inserted.insertId),
        aliasCode,
      };
    } catch (err) {
      if (isMysqlDuplicateError(err)) {
        seq += 1;
        continue;
      }
      throw err;
    }
  }
  // High-entropy fallback if high concurrency
  const fallbackSeq = Math.floor(10000 + Math.random() * 89999);
  const aliasCode = formatStudentAliasCode(input.organizationId, fallbackSeq);
  const [inserted] = await tx.insert(schoolStudentAliases).values({
    organizationId: input.organizationId,
    aliasCode,
    grade: input.grade.trim().slice(0, 64),
    section: input.section.trim().slice(0, 32),
    gender: input.gender,
    birthYearMonth: input.birthYearMonth?.trim() || null,
    noorHashFingerprint: input.noorHashFingerprint ?? null,
    status: "active",
  });
  return {
    id: Number(inserted.insertId),
    aliasCode,
  };
}

async function resolveEscalationRecipientsInTx(
  tx: DbTransaction,
  organizationId: number,
  fallbackActorUserId?: number,
): Promise<number[]> {
  const recipients = new Set<number>();

  const orgMembers = await tx
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.status, "active"),
      ),
    );

  for (const m of orgMembers) {
    if (m.role === "owner" || m.role === "admin") {
      recipients.add(m.userId);
    }
  }

  const now = new Date();
  const assignments = await tx
    .select()
    .from(workAssignments)
    .where(eq(workAssignments.organizationId, organizationId));

  for (const row of assignments) {
    if (isAssignmentWritableNow(row, now) && PRINCIPAL_ESCALATION_ROLE_PACKS.has(row.rolePackId)) {
      recipients.add(row.assigneeUserId);
    }
  }

  if (recipients.size === 0 && fallbackActorUserId) {
    recipients.add(fallbackActorUserId);
  }

  return Array.from(recipients);
}

async function insertNotificationsBestEffortInTx(
  tx: DbTransaction,
  recipientUserIds: readonly number[],
  payload: {
    type: string;
    dedupeKeyPrefix: string;
    title: string;
    body: string;
    targetType: string;
    targetId: string;
  },
): Promise<number> {
  // PDPL guard: never leak diagnoses into notifications
  assertPdplNoDiagnosisLeak(payload.title, "notification.title");
  assertPdplNoDiagnosisLeak(payload.body, "notification.body");

  let sent = 0;
  for (const userId of recipientUserIds) {
    const dedupeKey = `${payload.dedupeKeyPrefix}:u${userId}`.slice(0, 255);
    await tx
      .insert(notifications)
      .values({
        userId,
        type: payload.type.slice(0, 64),
        dedupeKey,
        title: payload.title.slice(0, 255),
        body: payload.body,
        targetType: payload.targetType.slice(0, 64),
        targetId: payload.targetId.slice(0, 128),
      })
      .onDuplicateKeyUpdate({
        set: {
          title: payload.title.slice(0, 255),
          body: payload.body,
        },
      });
    sent += 1;
  }
  return sent;
}

function buildPublicCampaignPath(
  campaignType: "intake_16_conditions" | "vaccination_consent",
  publicToken: string,
): string {
  return campaignType === "vaccination_consent"
    ? `/p/vaccination/${publicToken}`
    : `/p/health-intake/${publicToken}`;
}

function computeInventoryHealthMeta(
  item: HealthFirstAidInventoryItem,
  referenceDate: Date = new Date(),
) {
  const batches = Array.isArray(item.batchesJson) ? item.batchesJson : [];
  const thirtyDaysLater = new Date(referenceDate.getTime() + 30 * 24 * 60 * 60 * 1000);
  const nearestDate = item.nearestExpiryDate ?? computeNearestExpiryDate(batches);
  const isExpired =
    (nearestDate ? isHealthBatchExpired(nearestDate, referenceDate) : false) ||
    batches.some(b => b.qty > 0 && isHealthBatchExpired(b.expiryDate, referenceDate));
  const isExpiringSoon =
    !isExpired &&
    nearestDate !== null &&
    nearestDate.getTime() <= thirtyDaysLater.getTime();
  const isLowStock = item.totalQty <= item.minStockThreshold;

  return {
    isExpired,
    isExpiringSoon,
    isLowStock,
    nearestExpiryIso: nearestDate ? formatIsoDateUtc(nearestDate) : null,
    batchesWithStatus: batches.map(b => ({
      ...b,
      isExpired: isHealthBatchExpired(b.expiryDate, referenceDate),
      isExpiringSoon:
        !isHealthBatchExpired(b.expiryDate, referenceDate) &&
        new Date(`${b.expiryDate.slice(0, 10)}T00:00:00.000Z`).getTime() <=
          thirtyDaysLater.getTime(),
    })),
  };
}

function computePhcSlaMeta(
  row: { status: PhcReferralStatus; dueFollowUpAt: Date; replyReceivedAt: Date | null },
  now: Date = new Date(),
) {
  const isOpen = OPEN_PHC_STATUSES.has(row.status);
  const msDiff = row.dueFollowUpAt.getTime() - now.getTime();
  const isOverdue = isOpen && msDiff < 0;
  const effectiveStatus: PhcReferralStatus = isOverdue ? "overdue_followup" : row.status;
  const daysDelta = Math.ceil(Math.abs(msDiff) / (24 * 60 * 60 * 1000));
  return {
    isOverdue,
    effectiveStatus,
    daysOverdue: isOverdue ? Math.max(1, daysDelta) : 0,
    daysRemaining: !isOverdue && isOpen ? Math.max(0, daysDelta) : 0,
  };
}

async function computeSchoolHealthOverviewInternal(
  db: DbLike,
  organizationId: number,
  schoolName: string,
  academicYearLabel: string,
) {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [
    aliasesRows,
    casesRows,
    badgesRows,
    visitsRows,
    phcRows,
    canteenRows,
    inventoryRows,
    jointPlanRows,
    vaccinationRows,
    minutesRows,
    qrCampaignsRows,
  ] = await Promise.all([
    db
      .select({ id: schoolStudentAliases.id, status: schoolStudentAliases.status })
      .from(schoolStudentAliases)
      .where(eq(schoolStudentAliases.organizationId, organizationId)),
    db
      .select({
        id: healthCaseRecords.id,
        triageStatus: healthCaseRecords.triageStatus,
        severity: healthCaseRecords.severity,
        canteenAlertTriggered: healthCaseRecords.canteenAlertTriggered,
        canteenAnonymousNoticeAr: healthCaseRecords.canteenAnonymousNoticeAr,
      })
      .from(healthCaseRecords)
      .where(eq(healthCaseRecords.organizationId, organizationId)),
    db
      .select({
        id: studentSafetyBadges.id,
        peExemptionLevel: studentSafetyBadges.peExemptionLevel,
        isActive: studentSafetyBadges.isActive,
      })
      .from(studentSafetyBadges)
      .where(eq(studentSafetyBadges.organizationId, organizationId)),
    db
      .select({
        id: healthClinicVisits.id,
        visitedAt: healthClinicVisits.visitedAt,
        severity: healthClinicVisits.severity,
        medicationConsentVerified: healthClinicVisits.medicationConsentVerified,
        triggeredAlertsJson: healthClinicVisits.triggeredAlertsJson,
      })
      .from(healthClinicVisits)
      .where(eq(healthClinicVisits.organizationId, organizationId))
      .orderBy(desc(healthClinicVisits.visitedAt)),
    db
      .select({
        id: healthPhcReferrals.id,
        status: healthPhcReferrals.status,
        dueFollowUpAt: healthPhcReferrals.dueFollowUpAt,
        replyReceivedAt: healthPhcReferrals.replyReceivedAt,
      })
      .from(healthPhcReferrals)
      .where(eq(healthPhcReferrals.organizationId, organizationId)),
    db
      .select({
        id: healthCanteenInspections.id,
        inspectionDate: healthCanteenInspections.inspectionDate,
        scorePercent: healthCanteenInspections.scorePercent,
        criticalFailuresCount: healthCanteenInspections.criticalFailuresCount,
        consecutiveFailCount: healthCanteenInspections.consecutiveFailCount,
        escalationStatus: healthCanteenInspections.escalationStatus,
        linkedSafeLogRecordId: healthCanteenInspections.linkedSafeLogRecordId,
      })
      .from(healthCanteenInspections)
      .where(eq(healthCanteenInspections.organizationId, organizationId))
      .orderBy(desc(healthCanteenInspections.inspectionDate)),
    db
      .select()
      .from(healthFirstAidInventory)
      .where(
        and(
          eq(healthFirstAidInventory.organizationId, organizationId),
          eq(healthFirstAidInventory.isActive, true),
        ),
      ),
    db
      .select()
      .from(healthJointPlanPrograms)
      .where(
        and(
          eq(healthJointPlanPrograms.organizationId, organizationId),
          eq(healthJointPlanPrograms.academicYearLabel, academicYearLabel),
        ),
      )
      .orderBy(asc(healthJointPlanPrograms.ordinal)),
    db
      .select({
        id: healthVaccinationConsents.id,
        decision: healthVaccinationConsents.decision,
      })
      .from(healthVaccinationConsents)
      .where(eq(healthVaccinationConsents.organizationId, organizationId)),
    db
      .select()
      .from(healthCommitteeMinutes)
      .where(
        and(
          eq(healthCommitteeMinutes.organizationId, organizationId),
          eq(healthCommitteeMinutes.academicYearLabel, academicYearLabel),
        ),
      )
      .orderBy(asc(healthCommitteeMinutes.meetingNumber)),
    db
      .select({
        id: healthQrCampaigns.id,
        campaignType: healthQrCampaigns.campaignType,
        submissionsCount: healthQrCampaigns.submissionsCount,
        isActive: healthQrCampaigns.isActive,
      })
      .from(healthQrCampaigns)
      .where(eq(healthQrCampaigns.organizationId, organizationId)),
  ]);

  const activeCases = casesRows.filter(c => c.triageStatus !== "rejected_invalid");
  const pendingTriageCasesCount = casesRows.filter(c => c.triageStatus === "pending_triage").length;
  const activeBadges = badgesRows.filter(b => b.isActive);
  const peExemptionCount = activeBadges.filter(b => b.peExemptionLevel === "full_exemption").length;
  const peModifiedCount = activeBadges.filter(b => b.peExemptionLevel === "modified").length;

  // Anonymous school-wide canteen notices (strictly verified zero diagnosis / zero student alias)
  const anonymousCanteenNoticesSet = new Set<string>();
  for (const c of activeCases) {
    if (c.canteenAlertTriggered && c.canteenAnonymousNoticeAr?.trim()) {
      const notice = c.canteenAnonymousNoticeAr.trim();
      assertPdplAnonymousCanteenNotice(notice);
      anonymousCanteenNoticesSet.add(notice);
    }
  }
  const anonymousCanteenNotices = Array.from(anonymousCanteenNoticesSet);

  // Clinic visits & pattern alerts (strictly anonymized — zero student aliases or diagnoses)
  const recentVisits = visitsRows.filter(v => v.visitedAt.getTime() >= sevenDaysAgo.getTime());
  const urgentVisitsCount = visitsRows.filter(v => v.severity === "urgent_emergency").length;
  const clinicVisitsWithConsentCount = visitsRows.filter(v => v.medicationConsentVerified).length;

  const activeAlerts: Array<{
    id: string;
    category: "pattern" | "infectious_cluster" | "canteen_escalation" | "inventory_expiry" | "phc_overdue";
    severity: "high" | "critical";
    titleAr: string;
    summaryAr: string;
  }> = [];

  let activePatternAlertsCount = 0;
  for (const v of recentVisits) {
    const alerts = Array.isArray(v.triggeredAlertsJson) ? v.triggeredAlertsJson : [];
    for (let idx = 0; idx < alerts.length; idx += 1) {
      const alert = alerts[idx]!;
      activePatternAlertsCount += 1;
      // Strip any STU-xxx-xxxx alias from principal-level overview alert summary for strict PDPL
      const anonymizedSummary = alert.messageAr.replace(/\bSTU-\d+-\d+\b/gi, "حالة طلابية مرمّزة");
      activeAlerts.push({
        id: `visit-${v.id}-${idx}`,
        category: alert.alertType === "CLUSTER_ALERT_INFECTIOUS" ? "infectious_cluster" : "pattern",
        severity: alert.severity,
        titleAr:
          alert.alertType === "CLUSTER_ALERT_INFECTIOUS"
            ? "تنبيه اشتباه معدي على مستوى الشعبة (72 ساعة)"
            : alert.alertType === "PATTERN_ALERT_SAFEGUARDING"
              ? "تنبيه تكرار إصابات خلال 7 أيام"
              : "تنبيه تكرار مراجعة العيادة خلال 7 أيام",
        summaryAr: anonymizedSummary,
      });
    }
  }

  // PHC Referrals 3-working-day SLA
  let overduePhcReferralsCount = 0;
  let closedOrRepliedPhcCount = 0;
  let withinThreeDaySlaCount = 0;
  for (const r of phcRows) {
    const meta = computePhcSlaMeta(r, now);
    if (meta.isOverdue) {
      overduePhcReferralsCount += 1;
    }
    if (r.status === "reply_received" || r.status === "closed") {
      closedOrRepliedPhcCount += 1;
      if (!r.replyReceivedAt || r.replyReceivedAt.getTime() <= r.dueFollowUpAt.getTime()) {
        withinThreeDaySlaCount += 1;
      }
    }
  }
  if (overduePhcReferralsCount > 0) {
    activeAlerts.push({
      id: "phc-overdue-summary",
      category: "phc_overdue",
      severity: "high",
      titleAr: "إحالات مركز صحي متجاوزة لمهلة الـ 3 أيام دراسية",
      summaryAr: `يوجد ${overduePhcReferralsCount} إحالة مفتوحة تجاوزت مهلة المتابعة (3 أيام دراسية) وتستلزم متابعة عاجلة مع ولي الأمر.`,
    });
  }

  // Canteen compliance
  const latestCanteen = canteenRows[0] ?? null;
  const canteenAvgScorePercent =
    canteenRows.length > 0
      ? Math.round(
          canteenRows.reduce((sum, row) => sum + row.scorePercent, 0) / canteenRows.length,
        )
      : 0;
  const canteenCriticalFailuresTotal = canteenRows.reduce(
    (sum, row) => sum + row.criticalFailuresCount,
    0,
  );
  const canteenEscalatedCount = canteenRows.filter(
    row => row.escalationStatus === "escalated_to_principal",
  ).length;
  const safeLogEscalationsCount = canteenRows.filter(
    row => row.linkedSafeLogRecordId !== null,
  ).length;

  if (latestCanteen && latestCanteen.escalationStatus === "escalated_to_principal") {
    activeAlerts.push({
      id: `canteen-esc-${latestCanteen.id}`,
      category: "canteen_escalation",
      severity: "critical",
      titleAr: "تصعيد مخالفة المقصف المدرسي (م ن 107) إلى SAFE-LOG",
      summaryAr: `آخر جولة بتاريخ ${latestCanteen.inspectionDate} سجلت نسبة ${latestCanteen.scorePercent}% مع ${latestCanteen.criticalFailuresCount} بند حرج وتصعيد تلقائي لمدير المدرسة.`,
    });
  }

  // Inventory expiry & low stock
  let expiringInventorySoonCount = 0;
  let expiredInventoryCount = 0;
  let lowStockInventoryCount = 0;
  const expiringBatches: Array<{
    inventoryItemId: number;
    itemCode: string;
    itemNameAr: string;
    totalQty: number;
    nearestExpiryDate: string | null;
    isExpired: boolean;
    isExpiringSoon: boolean;
    isLowStock: boolean;
  }> = [];

  for (const item of inventoryRows) {
    const meta = computeInventoryHealthMeta(item, now);
    if (meta.isExpired) expiredInventoryCount += 1;
    if (meta.isExpiringSoon) expiringInventorySoonCount += 1;
    if (meta.isLowStock) lowStockInventoryCount += 1;
    if (meta.isExpired || meta.isExpiringSoon) {
      const safeItemNameAr =
        item.studentAliasId != null || containsMedicalDiagnosisLeak(item.itemNameAr)
          ? "مستلزم طوارئ طبي مقيد (عيادة المدرسة)"
          : item.itemNameAr;
      expiringBatches.push({
        inventoryItemId: item.id,
        itemCode: item.itemCode,
        itemNameAr: safeItemNameAr,
        totalQty: item.totalQty,
        nearestExpiryDate: meta.nearestExpiryIso,
        isExpired: meta.isExpired,
        isExpiringSoon: meta.isExpiringSoon,
        isLowStock: meta.isLowStock,
      });
    }
  }
  if (expiredInventoryCount > 0 || expiringInventorySoonCount > 0) {
    activeAlerts.push({
      id: "hlt-inv-expiry",
      category: "inventory_expiry",
      severity: expiredInventoryCount > 0 ? "critical" : "high",
      titleAr: "تنبيه صلاحية مستلزمات العيادة (HLT-INV)",
      summaryAr: `يوجد ${expiredInventoryCount} صنف منتهي الصلاحية (مقفل ضد الصرف 409) و${expiringInventorySoonCount} صنف قريب الانتهاء خلال 30 يوماً.`,
    });
  }

  // 25 Joint-Plan 1448H progress
  const jointPlanTotal = JOINT_PLAN_1448H_PROGRAMS.length;
  const jointPlanCompletedCount = jointPlanRows.filter(
    p => p.status === "completed" || p.status === "completed_with_impact",
  ).length;
  const jointPlanCompletionPercent =
    jointPlanTotal > 0 ? Math.round((jointPlanCompletedCount / jointPlanTotal) * 100) : 0;

  // Vaccination consents
  const vaccinationConsentsCount = vaccinationRows.length;
  const vaccinationConsentedCount = vaccinationRows.filter(v => v.decision === "consented").length;
  const vaccinationDeclinedCount = vaccinationRows.filter(v => v.decision === "declined").length;

  // 5 Committee minutes
  const committeeMinutesTotal = HEALTH_COMMITTEE_MINUTE_TEMPLATES.length;
  const committeeMinutesCompletedCount = minutesRows.length;
  const committeeMinutesApprovedCount = minutesRows.filter(
    m => m.status === "approved" || m.status === "archived",
  ).length;

  // 14 Standards Readiness computed from real DB evidence
  const qrIntakeSubmissionsTotal = qrCampaignsRows
    .filter(c => c.campaignType === "intake_16_conditions")
    .reduce((sum, c) => sum + c.submissionsCount, 0);

  const standardsReadiness = HEALTH_14_STANDARD_LINKS.map(std => {
    let evidenceCount = 0;
    switch (std.standardCode) {
      case "SA-HEALTH-PERF-01":
        evidenceCount = committeeMinutesCompletedCount;
        break;
      case "SA-HEALTH-PERF-03":
        evidenceCount = qrIntakeSubmissionsTotal + vaccinationConsentsCount + phcRows.length;
        break;
      case "SA-HEALTH-PERF-10":
        evidenceCount = visitsRows.length + phcRows.length;
        break;
      case "SA-HEALTH-PERF-12":
        evidenceCount = jointPlanCompletedCount;
        break;
      case "SA-HEALTH-PERF-13":
        evidenceCount = activeCases.length + activeBadges.length;
        break;
      case "SA-HEALTH-PERF-14":
        evidenceCount = canteenRows.length + inventoryRows.length;
        break;
      default:
        evidenceCount =
          jointPlanRows.filter(
            p =>
              (p.status === "completed" || p.status === "completed_with_impact") &&
              Array.isArray(p.linkedStandardsJson) &&
              p.linkedStandardsJson.includes(std.standardCode),
          ).length +
          minutesRows.filter(
            m =>
              Array.isArray(m.linkedStandardsJson) &&
              m.linkedStandardsJson.includes(std.standardCode),
          ).length;
        break;
    }
    return {
      ...std,
      evidenceCount,
      isReady: evidenceCount > 0,
    };
  });

  const standardsReadyCount = standardsReadiness.filter(s => s.isReady).length;
  const standardsReadinessPercent = Math.round(
    (standardsReadyCount / HEALTH_14_STANDARD_LINKS.length) * 100,
  );

  const liveSmartDocs = filterSmartDocumentsByDomainOrRole({ domain: "health_core" }).map(d => ({
    code: d.code,
    titleAr: d.titleAr,
    summaryAr: d.summaryAr,
    status: d.status,
    confidentialDefault: d.confidentialDefault,
    etecIndicators: d.etecIndicators,
    moeCriteria: d.moeCriteria,
  }));

  const payload = {
    organizationId,
    schoolName,
    academicYearLabel,
    pdplAnonymized: true as const,
    summary: {
      totalStudentAliases: aliasesRows.length,
      qrIntakeSubmissionsCount: qrIntakeSubmissionsTotal,
      activeCasesCount: activeCases.length,
      pendingTriageCasesCount,
      activeSafetyBadgesCount: activeBadges.length,
      peExemptionCount,
      peModifiedCount,
      activeAnonymousCanteenAlertsCount: anonymousCanteenNotices.length,
      clinicVisitsTotalCount: visitsRows.length,
      clinicVisitsLast7DaysCount: recentVisits.length,
      clinicVisitsWithConsentCount,
      urgentVisitsCount,
      activePatternAlertsCount,
      totalPhcReferralsCount: phcRows.length,
      closedOrRepliedPhcCount,
      withinThreeDaySlaCount,
      overduePhcReferralsCount,
      canteenInspectionsCount: canteenRows.length,
      canteenLatestScorePercent: latestCanteen?.scorePercent ?? null,
      canteenLatestInspectionDate: latestCanteen?.inspectionDate ?? null,
      canteenAvgScorePercent,
      canteenCompliancePercent: canteenAvgScorePercent,
      canteenCriticalFailuresTotal,
      canteenConsecutiveFailCount: latestCanteen?.consecutiveFailCount ?? 0,
      canteenEscalationStatus: (latestCanteen?.escalationStatus ?? "none") as CanteenEscalationStatus,
      canteenEscalatedCount,
      safeLogEscalationsCount,
      inventoryTotalItems: inventoryRows.length,
      inventoryValidItems: Math.max(0, inventoryRows.length - expiredInventoryCount),
      expiringInventorySoonCount,
      expiredInventoryCount,
      lowStockInventoryCount,
      jointPlanTotal,
      jointPlanSeededCount: jointPlanRows.length,
      jointPlanCompletedCount,
      jointPlanCompletionPercent,
      vaccinationConsentsCount,
      vaccinationConsentedCount,
      vaccinationDeclinedCount,
      committeeMinutesTotal,
      committeeMinutesCompletedCount,
      committeeMinutesApprovedCount,
      standardsTotal: HEALTH_14_STANDARD_LINKS.length,
      standardsReadyCount,
      standardsReadinessPercent,
      liveSmartDocsCount: liveSmartDocs.length,
    },
    activeAlerts,
    anonymousCanteenNotices,
    expiringBatches,
    standardsReadiness,
    liveSmartDocs,
    _internalRaw: {
      jointPlanRows,
      minutesRows,
    },
  };

  // Hard PDPL gate on the public/principal overview payload (excluding _internalRaw)
  const { _internalRaw, ...publicOverview } = payload;
  assertPdplPayloadZeroDiagnosisLeak(publicOverview, "schoolHealth.overview");

  return { publicOverview, jointPlanRows: _internalRaw.jointPlanRows, minutesRows: _internalRaw.minutesRows };
}

// ─── Zod Schemas ─────────────────────────────────────────────────────────────

const organizationIdSchema = z.number().int().positive();

const createQrCampaignInputSchema = z.object({
  organizationId: organizationIdSchema,
  campaignType: z.enum(HEALTH_QR_CAMPAIGN_TYPES),
  titleAr: z.string().trim().min(3).max(200),
  vaccineNameAr: z.string().trim().max(160).optional().nullable(),
  academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
  allowedGrades: z.array(z.string().trim().min(1).max(64)).max(24).optional(),
  expiresInDays: z.number().int().min(1).max(365).default(60),
});

const submitHealthIntakeQrInputSchema = z.object({
  token: z.string().trim().min(8).max(64),
  submissionNonce: z.string().trim().min(4).max(96).optional(),
  studentFullName: z.string().trim().min(2).max(160),
  guardianName: z.string().trim().max(160).optional(),
  guardianPhone: z.string().trim().min(7).max(32),
  emergencyContactPhone: z.string().trim().max(32).optional(),
  grade: z.string().trim().min(1).max(64),
  section: z.string().trim().min(1).max(32),
  gender: z.enum(STUDENT_ALIAS_GENDERS).default("male"),
  birthYearMonth: z
    .string()
    .trim()
    .regex(YEAR_MONTH_RE, "صيغة سنة وشهر الميلاد يجب أن تكون YYYY-MM")
    .optional(),
  noorIdentifier: z.string().trim().max(64).optional(),
  conditionCodes: z.array(z.enum(HEALTH_CONDITION_IDS)).max(16),
  clinicalNotesAr: z.string().trim().max(2000).optional(),
  emergencyProtocolAr: z.string().trim().max(2000).optional(),
  hasMedicationAtSchool: z.boolean().default(false),
  medicationNameAr: z.string().trim().max(200).optional(),
  requestsPeExemption: z.boolean().default(false),
  guardianConsentAccepted: z.literal(true),
});

const logClinicVisitInputSchema = z.object({
  organizationId: organizationIdSchema,
  studentAliasId: z.number().int().positive(),
  sourceModule: z.enum(CLINIC_VISIT_SOURCE_MODULES).default("SCH-HEALTH"),
  sourceRefId: z.number().int().positive().optional().nullable(),
  visitedAt: z.string().datetime().optional(),
  complaintCategory: z.enum(CLINIC_VISIT_COMPLAINTS),
  severity: z.enum(CLINIC_VISIT_SEVERITIES).default("mild"),
  symptomsNoteAr: z.string().trim().max(2000).optional(),
  firstAidActionAr: z.string().trim().max(2000).optional(),
  medicationDispensedAr: z.string().trim().max(200).optional(),
  medicationConsentVerified: z.boolean().default(false),
  disposition: z.enum(CLINIC_VISIT_DISPOSITIONS).default("returned_to_class"),
  guardianNotified: z.boolean().default(false),
});

const createPhcReferralInputSchema = z.object({
  organizationId: organizationIdSchema,
  studentAliasId: z.number().int().positive(),
  clinicVisitId: z.number().int().positive().optional().nullable(),
  phcCenterNameAr: z.string().trim().min(2).max(200),
  reasonSummaryAr: z.string().trim().min(3).max(2000),
  issuedAt: z.string().datetime().optional(),
});

const updatePhcReferralStatusInputSchema = z.object({
  organizationId: organizationIdSchema,
  referralId: z.number().int().positive(),
  status: z.enum(PHC_REFERRAL_STATUSES),
  feedbackSummaryAr: z.string().trim().max(2000).optional(),
  resultedInPeExemption: z.boolean().optional(),
});

const canteenChecklistEntrySchema = z.object({
  code: z.string().trim().min(2).max(32),
  passed: z.boolean(),
  isCritical: z.boolean().optional(),
  noteAr: z.string().trim().max(300).optional(),
});

const submitCanteenInspectionInputSchema = z.object({
  organizationId: organizationIdSchema,
  inspectionDate: z.string().trim().regex(ISO_DATE_RE, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD"),
  operatorNameAr: z.string().trim().max(160).optional(),
  checklistItems: z.array(canteenChecklistEntrySchema).min(1).max(60),
  photoAssetIds: z.array(z.number().int().positive()).max(12).default([]),
  operatorAcknowledged: z.boolean().default(false),
  notesAr: z.string().trim().max(2000).optional(),
});

const inventoryBatchSchema = z.object({
  batchNo: z.string().trim().min(1).max(64),
  qty: z.number().int().min(0).max(100_000),
  expiryDate: z.string().trim().regex(ISO_DATE_RE, "تاريخ الانتهاء يجب أن يكون بصيغة YYYY-MM-DD"),
});

const addInventoryItemInputSchema = z.object({
  organizationId: organizationIdSchema,
  itemCode: z.string().trim().min(1).max(64),
  itemNameAr: z.string().trim().min(2).max(200),
  categoryAr: z.string().trim().max(100).default("إسعافات أولية"),
  unitAr: z.string().trim().max(48).default("عبوة"),
  locationLabelAr: z.string().trim().max(128).default("العيادة المدرسية"),
  batches: z.array(inventoryBatchSchema).min(1).max(50),
  minStockThreshold: z.number().int().min(0).max(10_000).default(5),
  studentAliasId: z.number().int().positive().optional().nullable(),
});

const dispenseInventoryInputSchema = z.object({
  organizationId: organizationIdSchema,
  inventoryItemId: z.number().int().positive(),
  batchNo: z.string().trim().min(1).max(64).optional(),
  qty: z.number().int().min(1).max(10_000),
  clinicVisitId: z.number().int().positive().optional().nullable(),
  noteAr: z.string().trim().max(500).optional(),
});

const restockInventoryInputSchema = z.object({
  organizationId: organizationIdSchema,
  inventoryItemId: z.number().int().positive(),
  batchNo: z.string().trim().min(1).max(64),
  qty: z.number().int().min(1).max(100_000),
  expiryDate: z.string().trim().regex(ISO_DATE_RE, "تاريخ الانتهاء يجب أن يكون بصيغة YYYY-MM-DD"),
  mode: z.enum(["restock", "expired_disposal"]).default("restock"),
  noteAr: z.string().trim().max(500).optional(),
});

const submitVaccinationConsentQrInputSchema = z.object({
  token: z.string().trim().min(8).max(64),
  submissionNonce: z.string().trim().min(4).max(96).optional(),
  studentFullName: z.string().trim().min(2).max(160),
  guardianName: z.string().trim().max(160).optional(),
  guardianPhone: z.string().trim().min(7).max(32),
  grade: z.string().trim().min(1).max(64),
  section: z.string().trim().min(1).max(32),
  gender: z.enum(STUDENT_ALIAS_GENDERS).default("male"),
  birthYearMonth: z
    .string()
    .trim()
    .regex(YEAR_MONTH_RE, "صيغة سنة وشهر الميلاد يجب أن تكون YYYY-MM")
    .optional(),
  decision: z.enum(VACCINATION_CONSENT_DECISIONS),
  guardianNoteAr: z.string().trim().max(1000).optional(),
  guardianAcknowledgedPdpl: z.literal(true),
});

const saveCommitteeMinuteInputSchema = z.object({
  organizationId: organizationIdSchema,
  academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
  minuteCode: z.enum(HEALTH_COMMITTEE_MINUTE_CODES),
  meetingNumber: z.number().int().min(1).max(20).optional(),
  titleAr: z.string().trim().min(3).max(240).optional(),
  meetingDate: z.string().trim().regex(ISO_DATE_RE, "التاريخ يجب أن يكون بصيغة YYYY-MM-DD"),
  locationAr: z.string().trim().max(160).default("مقر المدرسة"),
  attendees: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        roleAr: z.string().trim().min(1).max(120),
        attended: z.boolean(),
      }),
    )
    .min(1)
    .max(30),
  agendaItems: z.array(z.string().trim().min(2).max(300)).min(1).max(30),
  decisions: z.array(z.string().trim().min(2).max(400)).min(1).max(30),
  linkedStandards: z.array(z.string().trim().min(2).max(64)).max(20).optional(),
  status: z.enum(COMMITTEE_MINUTE_STATUSES).default("approved"),
});

// ─── School Health tRPC Router ───────────────────────────────────────────────

export const schoolHealthRouter = router({
  // -------------------------------------------------------------------------
  // 1. Overview (PDPL-Anonymized Principal / Counselor Dashboard)
  // -------------------------------------------------------------------------
  overview: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);
      const { publicOverview } = await computeSchoolHealthOverviewInternal(
        db,
        input.organizationId,
        org.name,
        input.academicYearLabel,
      );
      return publicOverview;
    }),

  // -------------------------------------------------------------------------
  // 2. 16-Condition QR Campaign, Vault, Safety Badges & Clinical Cases
  // -------------------------------------------------------------------------
  createQrCampaign: protectedProcedure
    .input(createQrCampaignInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      const publicToken = generatePublicToken();
      const expiresAt = new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000);

      const [inserted] = await db.insert(healthQrCampaigns).values({
        organizationId: input.organizationId,
        campaignType: input.campaignType,
        titleAr: input.titleAr,
        vaccineNameAr: input.vaccineNameAr?.trim() || null,
        academicYearLabel: input.academicYearLabel,
        publicToken,
        allowedGradesJson: input.allowedGrades ?? null,
        expiresAt,
        isActive: true,
        submissionsCount: 0,
        createdByUserId: ctx.user.id,
      });

      const id = Number(inserted.insertId);
      const [row] = await db
        .select()
        .from(healthQrCampaigns)
        .where(eq(healthQrCampaigns.id, id))
        .limit(1);

      const publicPath = buildPublicCampaignPath(input.campaignType, publicToken);
      return {
        ...row!,
        publicPath,
      };
    }),

  listQrCampaigns: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        campaignType: z.enum(HEALTH_QR_CAMPAIGN_TYPES).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select()
        .from(healthQrCampaigns)
        .where(
          and(
            eq(healthQrCampaigns.organizationId, input.organizationId),
            input.campaignType ? eq(healthQrCampaigns.campaignType, input.campaignType) : undefined,
          ),
        )
        .orderBy(desc(healthQrCampaigns.createdAt));

      return rows.map(row => ({
        ...row,
        publicPath: buildPublicCampaignPath(row.campaignType, row.publicToken),
        isExpired: row.expiresAt.getTime() <= Date.now(),
      }));
    }),

  getPublicCampaign: publicProcedure
    .input(z.object({ token: z.string().trim().min(8).max(64) }))
    .query(async ({ ctx, input }) => {
      const ip = resolveClientIp(ctx.req);
      if (!healthPublicQrRateLimiter.allow(ip, `get:${input.token}`)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح للطلبات المؤقتة، يرجى المحاولة بعد قليل.",
        });
      }

      const db = await requireDb();
      const [row] = await db
        .select({
          id: healthQrCampaigns.id,
          campaignType: healthQrCampaigns.campaignType,
          titleAr: healthQrCampaigns.titleAr,
          vaccineNameAr: healthQrCampaigns.vaccineNameAr,
          academicYearLabel: healthQrCampaigns.academicYearLabel,
          allowedGradesJson: healthQrCampaigns.allowedGradesJson,
          expiresAt: healthQrCampaigns.expiresAt,
          isActive: healthQrCampaigns.isActive,
          schoolName: organizations.name,
        })
        .from(healthQrCampaigns)
        .innerJoin(organizations, eq(organizations.id, healthQrCampaigns.organizationId))
        .where(eq(healthQrCampaigns.publicToken, input.token))
        .limit(1);

      if (!row || !row.isActive || row.expiresAt.getTime() <= Date.now()) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رابط الحملة الصحية غير صالح أو منتهي الصلاحية.",
        });
      }

      return {
        campaignType: row.campaignType,
        titleAr: row.titleAr,
        vaccineNameAr: row.vaccineNameAr,
        academicYearLabel: row.academicYearLabel,
        schoolName: row.schoolName,
        allowedGrades: row.allowedGradesJson ?? [],
        expiresAt: row.expiresAt,
        conditions:
          row.campaignType === "intake_16_conditions"
            ? CANONICAL_HEALTH_CONDITIONS.map(c => ({
                id: c.id,
                nameAr: c.nameAr,
                defaultSeverity: c.defaultSeverity,
                suggestsPeAdjustment: c.suggestsPeAdjustment,
                requiresEmergencyMedication: c.requiresEmergencyMedication,
              }))
            : [],
        pdplAssuranceAr:
          "تُشفر بيانات الطالب وولي الأمر فوراً بمعيار AES-256-GCM داخل خزنة معزولة للمدرسة، ولا يظهر التشخيص الطبي مطلقاً للمعلمين أو المقصف وفق نظام حماية البيانات الشخصية السعودي (PDPL).",
      };
    }),

  submitHealthIntakeQr: publicProcedure
    .input(submitHealthIntakeQrInputSchema)
    .mutation(async ({ ctx, input }) => {
      const ip = resolveClientIp(ctx.req);
      if (!healthPublicQrRateLimiter.allow(ip, `intake:${input.token}`)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح لإرسال الاستمارة مؤقتاً، يرجى المحاولة لاحقاً.",
        });
      }

      const db = await requireDb();

      return db.transaction(async tx => {
        const [campaign] = await tx
          .select()
          .from(healthQrCampaigns)
          .where(
            and(
              eq(healthQrCampaigns.publicToken, input.token),
              eq(healthQrCampaigns.campaignType, "intake_16_conditions"),
              eq(healthQrCampaigns.isActive, true),
            ),
          )
          .limit(1);

        if (!campaign || campaign.expiresAt.getTime() <= Date.now()) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رابط استمارة الحصر الصحي غير صالح أو منتهي الصلاحية.",
          });
        }

        if (input.submissionNonce) {
          const [existing] = await tx
            .select({
              id: healthCaseRecords.id,
              studentAliasId: healthCaseRecords.studentAliasId,
              canteenAlertTriggered: healthCaseRecords.canteenAlertTriggered,
            })
            .from(healthCaseRecords)
            .where(
              and(
                eq(healthCaseRecords.organizationId, campaign.organizationId),
                eq(healthCaseRecords.submissionNonce, input.submissionNonce),
              ),
            )
            .limit(1);

          if (existing) {
            const [alias] = await tx
              .select({ aliasCode: schoolStudentAliases.aliasCode })
              .from(schoolStudentAliases)
              .where(eq(schoolStudentAliases.id, existing.studentAliasId))
              .limit(1);
            return {
              ok: true as const,
              deduplicated: true,
              caseRecordId: existing.id,
              studentAliasId: existing.studentAliasId,
              aliasCode: alias?.aliasCode ?? "",
              badgeCreated: true,
              canteenAlertTriggered: existing.canteenAlertTriggered,
              pdplEncrypted: true as const,
            };
          }
        }

        const uniqueConditions = Array.from(new Set(input.conditionCodes)) as HealthConditionId[];

        const noorHashFingerprint = input.noorIdentifier?.trim()
          ? computeOrgStudentFingerprint(campaign.organizationId, input.noorIdentifier.trim())
          : null;

        // 1. Create anonymous student alias (ZERO raw student name)
        const alias = await allocateNextStudentAliasInTx(tx, {
          organizationId: campaign.organizationId,
          grade: input.grade,
          section: input.section,
          gender: input.gender,
          birthYearMonth: input.birthYearMonth ?? null,
          noorHashFingerprint,
        });

        // 2. Encrypt PII into per-org AES-256-GCM student_identity_vault
        await upsertStudentIdentityVaultRecord({
          organizationId: campaign.organizationId,
          studentAliasId: alias.id,
          payload: {
            studentFullName: input.studentFullName,
            guardianPhone: input.guardianPhone,
            guardianName: input.guardianName,
            emergencyContactPhone: input.emergencyContactPhone,
          },
          db: tx,
        });

        let caseRecordId: number | null = null;
        let badgeCreated = false;
        let canteenAlertTriggered = false;

        if (uniqueConditions.length > 0) {
          const condDefs = uniqueConditions.map(id => CANONICAL_HEALTH_CONDITIONS_BY_ID[id]);

          // Determine highest severity & PE exemption
          let primaryDef = condDefs[0]!;
          let highestSeverity: HealthCaseSeverity = primaryDef.defaultSeverity;
          let highestPeLevel: PeExemptionLevel = input.requestsPeExemption
            ? "full_exemption"
            : primaryDef.defaultPeExemptionLevel;
          let badgeCategory: SafetyBadgeCategory = input.requestsPeExemption
            ? "pe_medical_exemption"
            : primaryDef.defaultBadgeCategory;

          for (const def of condDefs) {
            if (SEVERITY_RANK[def.defaultSeverity] > SEVERITY_RANK[highestSeverity]) {
              highestSeverity = def.defaultSeverity;
              primaryDef = def;
            }
            if (PE_EXEMPTION_RANK[def.defaultPeExemptionLevel] > PE_EXEMPTION_RANK[highestPeLevel]) {
              highestPeLevel = def.defaultPeExemptionLevel;
            }
          }
          if (highestPeLevel === "full_exemption") {
            badgeCategory = "pe_medical_exemption";
          } else if (highestSeverity === "critical") {
            badgeCategory = "emergency_action_card";
          } else if (highestPeLevel === "modified") {
            badgeCategory = "pe_modified_activity";
          }

          // Anonymous school-wide canteen allergen alert ONLY on allergen conditions (`HC-04`/`HC-07`/`HC-10` or `triggersAnonymousCanteenAlert`)
          const allergenDefs = condDefs.filter(
            d =>
              d.triggersAnonymousCanteenAlert ||
              (CANTEEN_ALERT_CONDITION_IDS as readonly string[]).includes(d.id),
          );
          let canteenAnonymousNoticeAr: string | null = null;
          if (allergenDefs.length > 0) {
            canteenAlertTriggered = true;
            const notices = Array.from(
              new Set(
                allergenDefs
                  .map(d => d.canteenAnonymousNoticeAr)
                  .filter((n): n is string => Boolean(n && n.trim())),
              ),
            );
            canteenAnonymousNoticeAr =
              notices.length > 0
                ? notices.join(" | ").slice(0, 320)
                : "تنبيه سلامة غذائية عام للمقصف المدرسي (بدون أي بيانات طلابية): الالتزام التام بقائمة الأغذية المسموحة ومنع المسببات الغذائية المحظورة.";
            // Hard PDPL verification: zero student alias, zero student name, zero guardian phone, zero diagnosis!
            assertPdplAnonymousCanteenNotice(canteenAnonymousNoticeAr, [
              input.studentFullName,
              alias.aliasCode,
              input.guardianPhone,
              ...(input.guardianName ? [input.guardianName] : []),
            ]);
          }

          // 3. Store clinical detail strictly in health_case_records
          const [insertedCase] = await tx.insert(healthCaseRecords).values({
            organizationId: campaign.organizationId,
            studentAliasId: alias.id,
            campaignId: campaign.id,
            submissionNonce: input.submissionNonce ?? null,
            conditionCodesJson: uniqueConditions,
            primaryConditionCode: primaryDef.id,
            severity: highestSeverity,
            triageStatus: "pending_triage",
            clinicalNotesAr: input.clinicalNotesAr?.trim() || null,
            emergencyProtocolAr: input.emergencyProtocolAr?.trim() || null,
            hasMedicationAtSchool: input.hasMedicationAtSchool,
            medicationNameAr: input.medicationNameAr?.trim() || null,
            requestsPeExemption: input.requestsPeExemption,
            guardianConsentAccepted: true,
            canteenAlertTriggered,
            canteenAnonymousNoticeAr,
          });
          caseRecordId = Number(insertedCase.insertId);

          // 4. Create strictly non-diagnostic PDPL safety badge
          const verifiedBadge = buildPdplVerifiedSafetyBadge({
            badgeCategory,
            customSafeGuidanceAr: primaryDef.defaultSafeGuidanceAr,
            strictRejectOnLeak: true,
          });

          await tx.insert(studentSafetyBadges).values({
            organizationId: campaign.organizationId,
            studentAliasId: alias.id,
            sourceModuleCode: "SCH-HEALTH",
            sourceRecordId: caseRecordId,
            badgeCategory: verifiedBadge.badgeCategory,
            badgeLabelAr: verifiedBadge.badgeLabelAr,
            safeActionGuidanceAr: verifiedBadge.safeActionGuidanceAr,
            peExemptionLevel: highestPeLevel,
            isActive: true,
            acknowledgedByJson: [],
          });
          badgeCreated = true;

          // 5. Emit anonymous school-wide canteen notification (ZERO student alias/name/diagnosis!)
          if (canteenAlertTriggered && canteenAnonymousNoticeAr) {
            const recipients = await resolveEscalationRecipientsInTx(
              tx,
              campaign.organizationId,
              campaign.createdByUserId,
            );
            await insertNotificationsBestEffortInTx(tx, recipients, {
              type: "canteen_anonymous_allergen_alert",
              dedupeKeyPrefix: `canteen-allergen-${campaign.organizationId}-${caseRecordId}`,
              title: "تنبيه سلامة غذائية عام للمقصف المدرسي (مجهول PDPL)",
              body: canteenAnonymousNoticeAr,
              targetType: "school_health",
              targetId: String(campaign.organizationId),
            });
          }
        }

        // Increment campaign submission counter
        await tx
          .update(healthQrCampaigns)
          .set({ submissionsCount: sql`${healthQrCampaigns.submissionsCount} + 1` })
          .where(eq(healthQrCampaigns.id, campaign.id));

        // Return strictly zero PII and zero clinical details
        return {
          ok: true as const,
          deduplicated: false,
          caseRecordId,
          studentAliasId: alias.id,
          aliasCode: alias.aliasCode,
          badgeCreated,
          canteenAlertTriggered,
          pdplEncrypted: true as const,
        };
      });
    }),

  listSafetyBadges: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        grade: z.string().trim().max(64).optional(),
        section: z.string().trim().max(32).optional(),
        peExemptionOnly: z.boolean().default(false),
        activeOnly: z.boolean().default(true),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      // Strictly selects ONLY non-diagnostic badge columns & anonymous student alias metadata.
      // NEVER joins health_case_records or student_identity_vault!
      const rows = await db
        .select({
          id: studentSafetyBadges.id,
          organizationId: studentSafetyBadges.organizationId,
          studentAliasId: studentSafetyBadges.studentAliasId,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
          gender: schoolStudentAliases.gender,
          sourceModuleCode: studentSafetyBadges.sourceModuleCode,
          badgeCategory: studentSafetyBadges.badgeCategory,
          badgeLabelAr: studentSafetyBadges.badgeLabelAr,
          safeActionGuidanceAr: studentSafetyBadges.safeActionGuidanceAr,
          peExemptionLevel: studentSafetyBadges.peExemptionLevel,
          isActive: studentSafetyBadges.isActive,
          validFrom: studentSafetyBadges.validFrom,
          validUntil: studentSafetyBadges.validUntil,
          acknowledgedByJson: studentSafetyBadges.acknowledgedByJson,
          createdAt: studentSafetyBadges.createdAt,
        })
        .from(studentSafetyBadges)
        .innerJoin(
          schoolStudentAliases,
          eq(schoolStudentAliases.id, studentSafetyBadges.studentAliasId),
        )
        .where(
          and(
            eq(studentSafetyBadges.organizationId, input.organizationId),
            input.activeOnly ? eq(studentSafetyBadges.isActive, true) : undefined,
            input.grade ? eq(schoolStudentAliases.grade, input.grade) : undefined,
            input.section ? eq(schoolStudentAliases.section, input.section) : undefined,
          ),
        )
        .orderBy(desc(studentSafetyBadges.createdAt));

      const filtered = input.peExemptionOnly
        ? rows.filter(r => r.peExemptionLevel !== "none")
        : rows;

      const sanitized = filtered.map(r => {
        const verified = buildPdplVerifiedSafetyBadge({
          badgeCategory: r.badgeCategory,
          customSafeGuidanceAr: r.safeActionGuidanceAr,
        });
        return {
          id: r.id,
          studentAliasId: r.studentAliasId,
          aliasCode: r.aliasCode,
          grade: r.grade,
          section: r.section,
          gender: r.gender,
          sourceModuleCode: r.sourceModuleCode,
          badgeCategory: verified.badgeCategory,
          badgeLabelAr: verified.badgeLabelAr,
          safeActionGuidanceAr: verified.safeActionGuidanceAr,
          peExemptionLevel: r.peExemptionLevel,
          isActive: r.isActive,
          validFrom: r.validFrom,
          validUntil: r.validUntil,
          acknowledgedCount: Array.isArray(r.acknowledgedByJson) ? r.acknowledgedByJson.length : 0,
          acknowledgedByMe: Array.isArray(r.acknowledgedByJson)
            ? r.acknowledgedByJson.some(a => a.userId === ctx.user.id)
            : false,
          containsDiagnosis: false as const,
          pdplCompliant: true as const,
        };
      });

      assertPdplPayloadZeroDiagnosisLeak(sanitized, "schoolHealth.listSafetyBadges");
      return sanitized;
    }),

  acknowledgeSafetyBadge: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        badgeId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const [badge] = await db
        .select()
        .from(studentSafetyBadges)
        .where(
          and(
            eq(studentSafetyBadges.id, input.badgeId),
            eq(studentSafetyBadges.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!badge) {
        throw new TRPCError({ code: "NOT_FOUND", message: "شارة السلامة غير موجودة." });
      }

      const existing = Array.isArray(badge.acknowledgedByJson) ? badge.acknowledgedByJson : [];
      const already = existing.some(e => e.userId === ctx.user.id);
      const nextAck = already
        ? existing
        : [...existing, { userId: ctx.user.id, acknowledgedAt: new Date().toISOString() }];

      await db
        .update(studentSafetyBadges)
        .set({ acknowledgedByJson: nextAck })
        .where(eq(studentSafetyBadges.id, badge.id));

      return { ok: true as const, badgeId: badge.id, acknowledgedCount: nextAck.length };
    }),

  listClinicalCases: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        triageStatus: z.enum(HEALTH_CASE_TRIAGE_STATUSES).optional(),
        severity: z.enum(HEALTH_CASE_SEVERITIES).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const auth = await assertClinicalAccess(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select({
          id: healthCaseRecords.id,
          organizationId: healthCaseRecords.organizationId,
          studentAliasId: healthCaseRecords.studentAliasId,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
          gender: schoolStudentAliases.gender,
          campaignId: healthCaseRecords.campaignId,
          conditionCodesJson: healthCaseRecords.conditionCodesJson,
          primaryConditionCode: healthCaseRecords.primaryConditionCode,
          severity: healthCaseRecords.severity,
          triageStatus: healthCaseRecords.triageStatus,
          clinicalNotesAr: healthCaseRecords.clinicalNotesAr,
          emergencyProtocolAr: healthCaseRecords.emergencyProtocolAr,
          hasMedicationAtSchool: healthCaseRecords.hasMedicationAtSchool,
          medicationNameAr: healthCaseRecords.medicationNameAr,
          requestsPeExemption: healthCaseRecords.requestsPeExemption,
          canteenAlertTriggered: healthCaseRecords.canteenAlertTriggered,
          canteenAnonymousNoticeAr: healthCaseRecords.canteenAnonymousNoticeAr,
          triagedByUserId: healthCaseRecords.triagedByUserId,
          triagedAt: healthCaseRecords.triagedAt,
          createdAt: healthCaseRecords.createdAt,
        })
        .from(healthCaseRecords)
        .innerJoin(
          schoolStudentAliases,
          eq(schoolStudentAliases.id, healthCaseRecords.studentAliasId),
        )
        .where(
          and(
            eq(healthCaseRecords.organizationId, input.organizationId),
            input.triageStatus ? eq(healthCaseRecords.triageStatus, input.triageStatus) : undefined,
            input.severity ? eq(healthCaseRecords.severity, input.severity) : undefined,
          ),
        )
        .orderBy(desc(healthCaseRecords.createdAt));

      // Audit log clinical case listing (zero student PII logged)
      await db.insert(auditLogs).values({
        actorUserId: auth.actorUserId,
        action: "health_cases.list",
        resourceType: "health_case_records",
        resourceId: String(input.organizationId),
        metadata: {
          organizationId: input.organizationId,
          authorizedRole: auth.authorizedRole,
          count: rows.length,
        },
      });

      return rows.map(r => {
        const primaryDef =
          CANONICAL_HEALTH_CONDITIONS_BY_ID[r.primaryConditionCode as HealthConditionId];
        return {
          ...r,
          primaryConditionNameAr: primaryDef?.nameAr ?? r.primaryConditionCode,
          conditionNamesAr: (r.conditionCodesJson ?? []).map(
            code => CANONICAL_HEALTH_CONDITIONS_BY_ID[code]?.nameAr ?? code,
          ),
        };
      });
    }),

  triageClinicalCase: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        caseId: z.number().int().positive(),
        triageStatus: z.enum(HEALTH_CASE_TRIAGE_STATUSES),
        severity: z.enum(HEALTH_CASE_SEVERITIES).optional(),
        clinicalNotesAr: z.string().trim().max(2000).optional(),
        emergencyProtocolAr: z.string().trim().max(2000).optional(),
        badgeCategory: z.enum(SAFETY_BADGE_CATEGORIES).optional(),
        peExemptionLevel: z.enum(PE_EXEMPTION_LEVELS).optional(),
        safeActionGuidanceAr: z.string().trim().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertClinicalAccess(db, ctx.user.id, input.organizationId);

      return db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(healthCaseRecords)
          .where(
            and(
              eq(healthCaseRecords.id, input.caseId),
              eq(healthCaseRecords.organizationId, input.organizationId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({ code: "NOT_FOUND", message: "الحالة الصحية غير موجودة." });
        }

        await tx
          .update(healthCaseRecords)
          .set({
            triageStatus: input.triageStatus,
            ...(input.severity ? { severity: input.severity } : {}),
            ...(input.clinicalNotesAr !== undefined ? { clinicalNotesAr: input.clinicalNotesAr } : {}),
            ...(input.emergencyProtocolAr !== undefined
              ? { emergencyProtocolAr: input.emergencyProtocolAr }
              : {}),
            triagedByUserId: ctx.user.id,
            triagedAt: new Date(),
          })
          .where(eq(healthCaseRecords.id, existing.id));

        if (input.badgeCategory || input.peExemptionLevel || input.safeActionGuidanceAr) {
          const cat: SafetyBadgeCategory = input.badgeCategory ?? "health_safety_alert";
          const verified = buildPdplVerifiedSafetyBadge({
            badgeCategory: cat,
            customSafeGuidanceAr: input.safeActionGuidanceAr,
            strictRejectOnLeak: true,
          });
          const [existingBadge] = await tx
            .select()
            .from(studentSafetyBadges)
            .where(
              and(
                eq(studentSafetyBadges.organizationId, input.organizationId),
                eq(studentSafetyBadges.studentAliasId, existing.studentAliasId),
                eq(studentSafetyBadges.sourceRecordId, existing.id),
              ),
            )
            .limit(1);

          const isActive = input.triageStatus !== "rejected_invalid" && input.triageStatus !== "resolved";
          if (existingBadge) {
            await tx
              .update(studentSafetyBadges)
              .set({
                badgeCategory: verified.badgeCategory,
                badgeLabelAr: verified.badgeLabelAr,
                safeActionGuidanceAr: verified.safeActionGuidanceAr,
                peExemptionLevel:
                  input.peExemptionLevel ??
                  NON_DIAGNOSTIC_BADGE_ALLOWLIST[verified.badgeCategory].defaultPeExemptionLevel,
                isActive,
              })
              .where(eq(studentSafetyBadges.id, existingBadge.id));
          } else {
            await tx.insert(studentSafetyBadges).values({
              organizationId: input.organizationId,
              studentAliasId: existing.studentAliasId,
              sourceModuleCode: "SCH-HEALTH",
              sourceRecordId: existing.id,
              badgeCategory: verified.badgeCategory,
              badgeLabelAr: verified.badgeLabelAr,
              safeActionGuidanceAr: verified.safeActionGuidanceAr,
              peExemptionLevel:
                input.peExemptionLevel ??
                NON_DIAGNOSTIC_BADGE_ALLOWLIST[verified.badgeCategory].defaultPeExemptionLevel,
              isActive,
              acknowledgedByJson: [],
              createdByUserId: ctx.user.id,
            });
          }
        } else if (
          input.triageStatus === "rejected_invalid" ||
          input.triageStatus === "resolved"
        ) {
          await tx
            .update(studentSafetyBadges)
            .set({ isActive: false })
            .where(
              and(
                eq(studentSafetyBadges.organizationId, input.organizationId),
                eq(studentSafetyBadges.studentAliasId, existing.studentAliasId),
                eq(studentSafetyBadges.sourceRecordId, existing.id),
              ),
            );
        }

        return { ok: true as const, caseId: existing.id, triageStatus: input.triageStatus };
      });
    }),

  revealStudentIdentity: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        studentAliasId: z.number().int().positive(),
        reason: z.string().trim().min(3).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      try {
        return await revealStudentIdentityFromVault({
          actorUserId: ctx.user.id,
          organizationId: input.organizationId,
          studentAliasId: input.studentAliasId,
          reason: input.reason,
          allowSchoolAdmin: true,
          db,
        });
      } catch (err) {
        mapVaultError(err);
      }
    }),

  listStudentAliases: protectedProcedure
    .input(z.object({ organizationId: organizationIdSchema }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);
      const rows = await db
        .select({
          id: schoolStudentAliases.id,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
          gender: schoolStudentAliases.gender,
          status: schoolStudentAliases.status,
        })
        .from(schoolStudentAliases)
        .where(eq(schoolStudentAliases.organizationId, input.organizationId))
        .orderBy(desc(schoolStudentAliases.id));
      assertPdplPayloadZeroDiagnosisLeak(rows, "schoolHealth.listStudentAliases");
      return rows;
    }),

  // -------------------------------------------------------------------------
  // 3. Clinic Visits & Automatic Pattern Alerts
  // -------------------------------------------------------------------------
  logClinicVisit: protectedProcedure
    .input(logClinicVisitInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      const visitTime = input.visitedAt ? new Date(input.visitedAt) : new Date();
      if (Number.isNaN(visitTime.getTime())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ زيارة العيادة غير صالح." });
      }

      return db.transaction(async tx => {
        const [alias] = await tx
          .select()
          .from(schoolStudentAliases)
          .where(
            and(
              eq(schoolStudentAliases.id, input.studentAliasId),
              eq(schoolStudentAliases.organizationId, input.organizationId),
            ),
          )
          .limit(1);

        if (!alias) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الطالب المرمّز غير موجود ضمن هذه المدرسة.",
          });
        }

        const triggeredAlerts: ClinicTriggeredAlert[] = [];
        const sevenDaysBefore = new Date(visitTime.getTime() - 7 * 24 * 60 * 60 * 1000);
        const seventyTwoHoursBefore = new Date(visitTime.getTime() - 72 * 60 * 60 * 1000);

        // 1) Student-level 7-day repeat visit detection
        const recentStudentVisits = await tx
          .select({
            id: healthClinicVisits.id,
            complaintCategory: healthClinicVisits.complaintCategory,
            visitedAt: healthClinicVisits.visitedAt,
          })
          .from(healthClinicVisits)
          .where(
            and(
              eq(healthClinicVisits.organizationId, input.organizationId),
              eq(healthClinicVisits.studentAliasId, alias.id),
              gte(healthClinicVisits.visitedAt, sevenDaysBefore),
            ),
          );

        const totalVisitsIn7Days = recentStudentVisits.length + 1;
        const medicalVisitsCount =
          recentStudentVisits.filter(v => MEDICAL_PATTERN_COMPLAINTS.has(v.complaintCategory))
            .length + (MEDICAL_PATTERN_COMPLAINTS.has(input.complaintCategory) ? 1 : 0);
        const injuryVisitsCount =
          recentStudentVisits.filter(v => INJURY_PATTERN_COMPLAINTS.has(v.complaintCategory))
            .length + (INJURY_PATTERN_COMPLAINTS.has(input.complaintCategory) ? 1 : 0);

        if (MEDICAL_PATTERN_COMPLAINTS.has(input.complaintCategory) && medicalVisitsCount >= 2) {
          triggeredAlerts.push({
            alertType: "PATTERN_ALERT_MEDICAL",
            severity: "critical",
            messageAr: `تنبيه تكرار مراجعة صحية (${medicalVisitsCount} زيارات خلال 7 أيام) للطالب ${alias.aliasCode} — يُوصى بإحالة للمركز الصحي وإشعار ولي الأمر.`,
            count: medicalVisitsCount,
            windowHours: 168,
            createdAtIso: visitTime.toISOString(),
          });
        }

        if (INJURY_PATTERN_COMPLAINTS.has(input.complaintCategory) && injuryVisitsCount >= 2) {
          triggeredAlerts.push({
            alertType: "PATTERN_ALERT_SAFEGUARDING",
            severity: "high",
            messageAr: `تنبيه تكرار إصابات (${injuryVisitsCount} زيارات خلال 7 أيام) للطالب ${alias.aliasCode} — يُوصى بمراجعة السلامة البيئية والتنسيق مع التوجيه الطلابي.`,
            count: injuryVisitsCount,
            windowHours: 168,
            createdAtIso: visitTime.toISOString(),
          });
        }

        // Also check chronic case repeat visits (>= 2 in 7 days for student with active health_case_records)
        if (
          totalVisitsIn7Days >= 2 &&
          !triggeredAlerts.some(a => a.alertType === "PATTERN_ALERT_MEDICAL")
        ) {
          const [activeCase] = await tx
            .select({ id: healthCaseRecords.id })
            .from(healthCaseRecords)
            .where(
              and(
                eq(healthCaseRecords.organizationId, input.organizationId),
                eq(healthCaseRecords.studentAliasId, alias.id),
              ),
            )
            .limit(1);

          if (activeCase) {
            triggeredAlerts.push({
              alertType: "PATTERN_ALERT_MEDICAL",
              severity: "critical",
              messageAr: `تنبيه متابعة حالة مزمنة (${totalVisitsIn7Days} زيارات للعيادة خلال 7 أيام) للطالب ${alias.aliasCode} — يُوصى بمراجعة خطة الرعاية وإشعار ولي الأمر.`,
              count: totalVisitsIn7Days,
              windowHours: 168,
              createdAtIso: visitTime.toISOString(),
            });
          }
        }

        // 2) Class-section 72-hour communicable cluster detection (>= 3 communicable complaints in same grade+section)
        if (input.complaintCategory === "fever_infectious") {
          const recentCommunicable = await tx
            .select({
              id: healthClinicVisits.id,
              studentAliasId: healthClinicVisits.studentAliasId,
            })
            .from(healthClinicVisits)
            .innerJoin(
              schoolStudentAliases,
              eq(schoolStudentAliases.id, healthClinicVisits.studentAliasId),
            )
            .where(
              and(
                eq(healthClinicVisits.organizationId, input.organizationId),
                eq(healthClinicVisits.complaintCategory, "fever_infectious"),
                gte(healthClinicVisits.visitedAt, seventyTwoHoursBefore),
                eq(schoolStudentAliases.grade, alias.grade),
                eq(schoolStudentAliases.section, alias.section),
              ),
            );

          const clusterCount = recentCommunicable.length + 1;
          if (clusterCount >= 3) {
            const clusterMessage = `تنبيه اشتباه معدي على مستوى الصف ${alias.grade} الشعبة ${alias.section} (${clusterCount} حالات خلال 72 ساعة) — يُوصى بإجراءات التهوية والتعقيم والتنسيق مع المركز الصحي.`;
            triggeredAlerts.push({
              alertType: "CLUSTER_ALERT_INFECTIOUS",
              severity: "critical",
              messageAr: clusterMessage,
              count: clusterCount,
              windowHours: 72,
              createdAtIso: visitTime.toISOString(),
            });

            // Notify leadership with strictly grade/section aggregate (ZERO student aliases/names/diagnoses)
            const recipients = await resolveEscalationRecipientsInTx(
              tx,
              input.organizationId,
              ctx.user.id,
            );
            await insertNotificationsBestEffortInTx(tx, recipients, {
              type: "health_infectious_cluster_alert",
              dedupeKeyPrefix: `hlt-cluster-${input.organizationId}-${alias.grade}-${alias.section}-${formatIsoDateUtc(visitTime)}`,
              title: "تنبيه وقائي: اشتباه تفشٍ معدي على مستوى الشعبة (72 ساعة)",
              body: clusterMessage,
              targetType: "school_health",
              targetId: String(input.organizationId),
            });
          }
        }

        const [inserted] = await tx.insert(healthClinicVisits).values({
          organizationId: input.organizationId,
          studentAliasId: alias.id,
          sourceModule: input.sourceModule,
          sourceRefId: input.sourceRefId ?? null,
          visitedAt: visitTime,
          complaintCategory: input.complaintCategory,
          severity: input.severity,
          symptomsNoteAr: input.symptomsNoteAr?.trim() || null,
          firstAidActionAr: input.firstAidActionAr?.trim() || null,
          medicationDispensedAr: input.medicationDispensedAr?.trim() || null,
          medicationConsentVerified: input.medicationConsentVerified,
          disposition: input.disposition,
          guardianNotifiedAt: input.guardianNotified ? visitTime : null,
          triggeredAlertsJson: triggeredAlerts,
          loggedByUserId: ctx.user.id,
        });

        const visitId = Number(inserted.insertId);
        return {
          id: visitId,
          organizationId: input.organizationId,
          studentAliasId: alias.id,
          aliasCode: alias.aliasCode,
          grade: alias.grade,
          section: alias.section,
          visitedAt: visitTime,
          complaintCategory: input.complaintCategory,
          severity: input.severity,
          medicationConsentVerified: input.medicationConsentVerified,
          medicationConsentWarning: Boolean(
            input.medicationDispensedAr?.trim() && !input.medicationConsentVerified,
          ),
          disposition: input.disposition,
          triggeredAlerts,
        };
      });
    }),

  listClinicVisits: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        studentAliasId: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(200).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertClinicalAccess(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select({
          id: healthClinicVisits.id,
          organizationId: healthClinicVisits.organizationId,
          studentAliasId: healthClinicVisits.studentAliasId,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
          sourceModule: healthClinicVisits.sourceModule,
          visitedAt: healthClinicVisits.visitedAt,
          complaintCategory: healthClinicVisits.complaintCategory,
          severity: healthClinicVisits.severity,
          symptomsNoteAr: healthClinicVisits.symptomsNoteAr,
          firstAidActionAr: healthClinicVisits.firstAidActionAr,
          medicationDispensedAr: healthClinicVisits.medicationDispensedAr,
          medicationConsentVerified: healthClinicVisits.medicationConsentVerified,
          disposition: healthClinicVisits.disposition,
          guardianNotifiedAt: healthClinicVisits.guardianNotifiedAt,
          triggeredAlertsJson: healthClinicVisits.triggeredAlertsJson,
          loggedByUserId: healthClinicVisits.loggedByUserId,
          createdAt: healthClinicVisits.createdAt,
        })
        .from(healthClinicVisits)
        .innerJoin(
          schoolStudentAliases,
          eq(schoolStudentAliases.id, healthClinicVisits.studentAliasId),
        )
        .where(
          and(
            eq(healthClinicVisits.organizationId, input.organizationId),
            input.studentAliasId
              ? eq(healthClinicVisits.studentAliasId, input.studentAliasId)
              : undefined,
          ),
        )
        .orderBy(desc(healthClinicVisits.visitedAt))
        .limit(input.limit);

      return rows;
    }),

  // -------------------------------------------------------------------------
  // 4. PHC Referrals (3-Working-Day SLA)
  // -------------------------------------------------------------------------
  createPhcReferral: protectedProcedure
    .input(createPhcReferralInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertClinicalAccess(db, ctx.user.id, input.organizationId);

      const issuedAt = input.issuedAt ? new Date(input.issuedAt) : new Date();
      if (Number.isNaN(issuedAt.getTime())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ إصدار الإحالة غير صالح." });
      }
      const dueFollowUpAt = computePhcDueFollowUpAt(issuedAt, 3);

      const [alias] = await db
        .select()
        .from(schoolStudentAliases)
        .where(
          and(
            eq(schoolStudentAliases.id, input.studentAliasId),
            eq(schoolStudentAliases.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!alias) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الطالب المرمّز غير موجود ضمن هذه المدرسة.",
        });
      }

      if (input.clinicVisitId) {
        const [visit] = await db
          .select({ id: healthClinicVisits.id })
          .from(healthClinicVisits)
          .where(
            and(
              eq(healthClinicVisits.id, input.clinicVisitId),
              eq(healthClinicVisits.organizationId, input.organizationId),
            ),
          )
          .limit(1);
        if (!visit) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "زيارة العيادة المرتبطة غير موجودة ضمن هذه المدرسة.",
          });
        }
      }

      const referralCode = `PHC-${input.organizationId}-${randomBytes(4).toString("hex").toUpperCase()}`;
      const now = new Date();
      const initialStatus: PhcReferralStatus =
        dueFollowUpAt.getTime() < now.getTime() ? "overdue_followup" : "issued";

      const [inserted] = await db.insert(healthPhcReferrals).values({
        organizationId: input.organizationId,
        studentAliasId: alias.id,
        clinicVisitId: input.clinicVisitId ?? null,
        referralCode,
        phcCenterNameAr: input.phcCenterNameAr,
        reasonSummaryAr: input.reasonSummaryAr,
        issuedAt,
        dueFollowUpAt,
        status: initialStatus,
        createdByUserId: ctx.user.id,
      });

      const sla = computePhcSlaMeta(
        { status: initialStatus, dueFollowUpAt, replyReceivedAt: null },
        now,
      );

      return {
        id: Number(inserted.insertId),
        organizationId: input.organizationId,
        studentAliasId: alias.id,
        aliasCode: alias.aliasCode,
        referralCode,
        phcCenterNameAr: input.phcCenterNameAr,
        reasonSummaryAr: input.reasonSummaryAr,
        issuedAt,
        dueFollowUpAt,
        status: initialStatus,
        ...sla,
      };
    }),

  updatePhcReferralStatus: protectedProcedure
    .input(updatePhcReferralStatusInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertClinicalAccess(db, ctx.user.id, input.organizationId);

      return db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(healthPhcReferrals)
          .where(
            and(
              eq(healthPhcReferrals.id, input.referralId),
              eq(healthPhcReferrals.organizationId, input.organizationId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "إحالة المركز الصحي غير موجودة ضمن هذه المدرسة.",
          });
        }

        const isCompleted = input.status === "reply_received" || input.status === "closed";
        const replyReceivedAt = isCompleted
          ? existing.replyReceivedAt ?? new Date()
          : existing.replyReceivedAt;

        await tx
          .update(healthPhcReferrals)
          .set({
            status: input.status,
            ...(input.feedbackSummaryAr !== undefined
              ? { feedbackSummaryAr: input.feedbackSummaryAr }
              : {}),
            ...(input.resultedInPeExemption !== undefined
              ? { resultedInPeExemption: input.resultedInPeExemption }
              : {}),
            replyReceivedAt,
          })
          .where(eq(healthPhcReferrals.id, existing.id));

        if (input.resultedInPeExemption) {
          const verified = buildPdplVerifiedSafetyBadge({
            badgeCategory: "pe_medical_exemption",
            strictRejectOnLeak: true,
          });
          await tx.insert(studentSafetyBadges).values({
            organizationId: input.organizationId,
            studentAliasId: existing.studentAliasId,
            sourceModuleCode: "SCH-HEALTH",
            sourceRecordId: existing.id,
            badgeCategory: verified.badgeCategory,
            badgeLabelAr: verified.badgeLabelAr,
            safeActionGuidanceAr: verified.safeActionGuidanceAr,
            peExemptionLevel: "full_exemption",
            isActive: true,
            acknowledgedByJson: [],
            createdByUserId: ctx.user.id,
          });
        }

        const sla = computePhcSlaMeta({
          status: input.status,
          dueFollowUpAt: existing.dueFollowUpAt,
          replyReceivedAt,
        });

        return {
          id: existing.id,
          status: input.status,
          replyReceivedAt,
          resultedInPeExemption: input.resultedInPeExemption ?? existing.resultedInPeExemption,
          ...sla,
        };
      });
    }),

  listPhcReferrals: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        status: z.enum(PHC_REFERRAL_STATUSES).optional(),
        overdueOnly: z.boolean().default(false),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertClinicalAccess(db, ctx.user.id, input.organizationId);

      const now = new Date();
      const rows = await db
        .select({
          id: healthPhcReferrals.id,
          organizationId: healthPhcReferrals.organizationId,
          studentAliasId: healthPhcReferrals.studentAliasId,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
          clinicVisitId: healthPhcReferrals.clinicVisitId,
          referralCode: healthPhcReferrals.referralCode,
          phcCenterNameAr: healthPhcReferrals.phcCenterNameAr,
          reasonSummaryAr: healthPhcReferrals.reasonSummaryAr,
          issuedAt: healthPhcReferrals.issuedAt,
          dueFollowUpAt: healthPhcReferrals.dueFollowUpAt,
          status: healthPhcReferrals.status,
          feedbackSummaryAr: healthPhcReferrals.feedbackSummaryAr,
          replyReceivedAt: healthPhcReferrals.replyReceivedAt,
          resultedInPeExemption: healthPhcReferrals.resultedInPeExemption,
          createdAt: healthPhcReferrals.createdAt,
        })
        .from(healthPhcReferrals)
        .innerJoin(
          schoolStudentAliases,
          eq(schoolStudentAliases.id, healthPhcReferrals.studentAliasId),
        )
        .where(eq(healthPhcReferrals.organizationId, input.organizationId))
        .orderBy(desc(healthPhcReferrals.issuedAt));

      // Auto-sync overdue status in DB for open referrals past 3-working-day SLA
      const overdueIdsToPersist: number[] = [];
      const enriched = rows.map(row => {
        const sla = computePhcSlaMeta(row, now);
        if (sla.isOverdue && row.status !== "overdue_followup") {
          overdueIdsToPersist.push(row.id);
        }
        return {
          ...row,
          status: sla.effectiveStatus,
          ...sla,
        };
      });

      if (overdueIdsToPersist.length > 0) {
        await db
          .update(healthPhcReferrals)
          .set({ status: "overdue_followup" })
          .where(inArray(healthPhcReferrals.id, overdueIdsToPersist));
      }

      return enriched.filter(r => {
        if (input.overdueOnly && !r.isOverdue) return false;
        if (input.status && r.status !== input.status) return false;
        return true;
      });
    }),

  // -------------------------------------------------------------------------
  // 5. Canteen `م ن 107` & Automatic Escalation to Real `SAFE-LOG`
  // -------------------------------------------------------------------------
  submitCanteenInspection: protectedProcedure
    .input(submitCanteenInspectionInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      if (input.notesAr) {
        assertPdplNoDiagnosisLeak(input.notesAr, "canteen_inspection.notesAr");
      }

      const normalizedEntries: CanteenChecklistEntry[] = input.checklistItems.map(item => {
        if (item.noteAr) {
          assertPdplNoDiagnosisLeak(item.noteAr, `canteen_inspection.${item.code}`);
        }
        const def = CANTEEN_MN107_BY_CODE[item.code];
        return {
          code: item.code,
          passed: item.passed,
          isCritical: def?.isCritical ?? Boolean(item.isCritical),
          ...(item.noteAr?.trim() ? { noteAr: item.noteAr.trim() } : {}),
        };
      });

      const evaluation = evaluateCanteenChecklist(normalizedEntries);

      try {
        return await db.transaction(async tx => {
          // Check prior inspection date to compute consecutiveFailCount accurately
          const [prevInspection] = await tx
            .select({
              id: healthCanteenInspections.id,
              inspectionDate: healthCanteenInspections.inspectionDate,
              consecutiveFailCount: healthCanteenInspections.consecutiveFailCount,
              scorePercent: healthCanteenInspections.scorePercent,
              criticalFailuresCount: healthCanteenInspections.criticalFailuresCount,
            })
            .from(healthCanteenInspections)
            .where(
              and(
                eq(healthCanteenInspections.organizationId, input.organizationId),
                lt(healthCanteenInspections.inspectionDate, input.inspectionDate),
              ),
            )
            .orderBy(desc(healthCanteenInspections.inspectionDate))
            .limit(1);

          const isFail = !evaluation.isPass;
          const prevWasFail =
            prevInspection !== undefined &&
            (prevInspection.consecutiveFailCount > 0 ||
              prevInspection.criticalFailuresCount > 0 ||
              prevInspection.scorePercent < 80);

          const consecutiveFailCount = isFail ? (prevWasFail ? prevInspection.consecutiveFailCount + 1 : 1) : 0;

          const shouldEscalateToSafeLog =
            consecutiveFailCount >= 2 || evaluation.criticalFailuresCount >= 1;

          const escalationStatus: CanteenEscalationStatus = shouldEscalateToSafeLog
            ? "escalated_to_principal"
            : isFail
              ? "operator_warning"
              : "none";

          let linkedSafeLogRecordId: number | null = null;
          let notificationsSentCount = 0;

          if (shouldEscalateToSafeLog) {
            const failedLabels = evaluation.failedItemCodes
              .map(code => CANTEEN_MN107_BY_CODE[code]?.labelAr ?? code)
              .slice(0, 6);

            const findingText =
              `تصعيد مخالفة المقصف المدرسي (نموذج م ن 107) بتاريخ ${input.inspectionDate}: ` +
              `درجة الالتزام ${evaluation.scorePercent}% · بنود حرجة مخالفة: ${evaluation.criticalFailuresCount} · ` +
              `أيام رسوب متتالية: ${consecutiveFailCount}` +
              (failedLabels.length > 0 ? ` · أبرز المخالفات: ${failedLabels.join("؛ ")}` : "");

            const safeLogPayload = {
              finding: findingText,
              hazardNote: input.notesAr?.trim() || "مخالفة اشتراطات المقصف المدرسي وفق نموذج م ن 107",
              extinguishersReady: null as string | null,
              severity: "critical",
              sourceModule: "SCH-HEALTH",
              canteenInspectionDate: input.inspectionDate,
              scorePercent: evaluation.scorePercent,
              criticalFailuresCount: evaluation.criticalFailuresCount,
              consecutiveFailCount,
              failedItemCodes: [...evaluation.failedItemCodes],
              operatorNameAr: input.operatorNameAr?.trim() || null,
              requestedAssigneeUserId: null as number | null,
              notes: input.notesAr?.trim() || null,
              proofAssetId: null as number | null,
              evidenceAssetId: input.photoAssetIds[0] ?? null,
              photoAssetIds: input.photoAssetIds,
            };

            const [insertedSafeLog] = await tx.insert(schoolModuleRecords).values({
              moduleCode: "SAFE-LOG",
              ownerType: "organization",
              ownerUserId: null,
              organizationId: input.organizationId,
              creatorUserId: ctx.user.id,
              assigneeUserId: null,
              assignmentId: null,
              title: `تصعيد مخالفة المقصف المدرسي (م ن 107) — ${input.inspectionDate}`.slice(0, 255),
              status: "open",
              revision: 1,
              payloadJson: safeLogPayload,
            });
            linkedSafeLogRecordId = Number(insertedSafeLog.insertId);

            // Notify principal & vice-principals in the organization
            const recipients = await resolveEscalationRecipientsInTx(
              tx,
              input.organizationId,
              ctx.user.id,
            );
            notificationsSentCount = await insertNotificationsBestEffortInTx(tx, recipients, {
              type: "canteen_safelog_escalation",
              dedupeKeyPrefix: `canteen-safelog-${input.organizationId}-${input.inspectionDate}-${linkedSafeLogRecordId}`,
              title: `تصعيد عاجل: مخالفة المقصف المدرسي (م ن 107) — بلاغ SAFE-LOG #${linkedSafeLogRecordId}`,
              body: findingText,
              targetType: "safe_log",
              targetId: String(linkedSafeLogRecordId),
            });
          }

          const [inserted] = await tx.insert(healthCanteenInspections).values({
            organizationId: input.organizationId,
            inspectionDate: input.inspectionDate,
            inspectorUserId: ctx.user.id,
            operatorNameAr: input.operatorNameAr?.trim() || null,
            checklistItemsJson: normalizedEntries,
            scorePercent: evaluation.scorePercent,
            criticalFailuresCount: evaluation.criticalFailuresCount,
            failedItemCodesJson: [...evaluation.failedItemCodes],
            photoAssetIdsJson: input.photoAssetIds,
            operatorAcknowledged: input.operatorAcknowledged,
            notesAr: input.notesAr?.trim() || null,
            consecutiveFailCount,
            escalationStatus,
            linkedSafeLogRecordId,
          });

          return {
            id: Number(inserted.insertId),
            organizationId: input.organizationId,
            inspectionDate: input.inspectionDate,
            operatorNameAr: input.operatorNameAr?.trim() || null,
            scorePercent: evaluation.scorePercent,
            criticalFailuresCount: evaluation.criticalFailuresCount,
            failedItemCodes: evaluation.failedItemCodes,
            isPass: evaluation.isPass,
            consecutiveFailCount,
            escalationStatus,
            linkedSafeLogRecordId,
            notificationsSentCount,
          };
        });
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `تم تسجيل فحص المقصف المدرسي (م ن 107) لتاريخ ${input.inspectionDate} مسبقاً.`,
          });
        }
        throw err;
      }
    }),

  listCanteenInspections: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        limit: z.number().int().min(1).max(120).default(30),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select()
        .from(healthCanteenInspections)
        .where(eq(healthCanteenInspections.organizationId, input.organizationId))
        .orderBy(desc(healthCanteenInspections.inspectionDate))
        .limit(input.limit);

      const avgScorePercent =
        rows.length > 0
          ? Math.round(rows.reduce((s, r) => s + r.scorePercent, 0) / rows.length)
          : 0;

      return {
        checklistCatalog: CANTEEN_MN107_CHECKLIST,
        avgScorePercent,
        escalatedCount: rows.filter(r => r.escalationStatus === "escalated_to_principal").length,
        inspections: rows,
      };
    }),

  // -------------------------------------------------------------------------
  // 6. `HLT-INV` First-Aid Inventory (`409 CONFLICT` Expiry Lock)
  // -------------------------------------------------------------------------
  addInventoryItem: protectedProcedure
    .input(addInventoryItemInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      if (input.studentAliasId) {
        const [alias] = await db
          .select({ id: schoolStudentAliases.id })
          .from(schoolStudentAliases)
          .where(
            and(
              eq(schoolStudentAliases.id, input.studentAliasId),
              eq(schoolStudentAliases.organizationId, input.organizationId),
            ),
          )
          .limit(1);
        if (!alias) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الطالب المرمّز غير موجود ضمن هذه المدرسة.",
          });
        }
      }

      const batches: HealthInventoryBatch[] = input.batches.map(b => ({
        batchNo: b.batchNo,
        qty: b.qty,
        expiryDate: b.expiryDate,
      }));
      const totalQty = batches.reduce((sum, b) => sum + b.qty, 0);
      const nearestExpiryDate = computeNearestExpiryDate(batches);

      try {
        return await db.transaction(async tx => {
          const [inserted] = await tx.insert(healthFirstAidInventory).values({
            organizationId: input.organizationId,
            itemCode: input.itemCode,
            itemNameAr: input.itemNameAr,
            categoryAr: input.categoryAr,
            unitAr: input.unitAr,
            locationLabelAr: input.locationLabelAr,
            batchesJson: batches,
            totalQty,
            nearestExpiryDate,
            minStockThreshold: input.minStockThreshold,
            studentAliasId: input.studentAliasId ?? null,
            isActive: true,
            createdByUserId: ctx.user.id,
          });

          const itemId = Number(inserted.insertId);
          for (const b of batches) {
            if (b.qty > 0) {
              await tx.insert(healthInventoryTransactions).values({
                organizationId: input.organizationId,
                inventoryItemId: itemId,
                txType: "initial_stock",
                batchNo: b.batchNo,
                qtyDelta: b.qty,
                expiryDate: b.expiryDate,
                noteAr: "رصيد افتتاحي للدفعة",
                actorUserId: ctx.user.id,
              });
            }
          }

          const [saved] = await tx
            .select()
            .from(healthFirstAidInventory)
            .where(eq(healthFirstAidInventory.id, itemId))
            .limit(1);

          return {
            ...saved!,
            ...computeInventoryHealthMeta(saved!),
          };
        });
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `رمز الصنف ${input.itemCode} مسجل مسبقاً في جرد العيادة.`,
          });
        }
        throw err;
      }
    }),

  listInventory: protectedProcedure
    .input(z.object({ organizationId: organizationIdSchema }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      // Determine if caller has clinical health-counselor / school-admin vault privilege
      let hasClinicalAccess = false;
      try {
        await assertHealthVaultAccess({
          actorUserId: ctx.user.id,
          organizationId: input.organizationId,
          allowSchoolAdmin: true,
          db,
        });
        hasClinicalAccess = true;
      } catch {
        hasClinicalAccess = false;
      }

      const rows = await db
        .select()
        .from(healthFirstAidInventory)
        .where(
          and(
            eq(healthFirstAidInventory.organizationId, input.organizationId),
            eq(healthFirstAidInventory.isActive, true),
          ),
        )
        .orderBy(asc(healthFirstAidInventory.nearestExpiryDate), asc(healthFirstAidInventory.id));

      const now = new Date();
      const visibleRows = hasClinicalAccess
        ? rows
        : rows.filter(row => row.studentAliasId == null);

      const mapped = visibleRows.map(row => {
        const sanitizedItemNameAr =
          !hasClinicalAccess && containsMedicalDiagnosisLeak(row.itemNameAr)
            ? "مستلزم طوارئ طبي مقيد (عيادة المدرسة)"
            : row.itemNameAr;
        const sanitizedCategoryAr =
          !hasClinicalAccess && containsMedicalDiagnosisLeak(row.categoryAr)
            ? "مستلزمات عيادة"
            : row.categoryAr;
        return {
          ...row,
          itemNameAr: sanitizedItemNameAr,
          categoryAr: sanitizedCategoryAr,
          studentAliasId: hasClinicalAccess ? row.studentAliasId : null,
          ...computeInventoryHealthMeta(row, now),
        };
      });

      if (!hasClinicalAccess) {
        assertPdplPayloadZeroDiagnosisLeak(mapped, "schoolHealth.listInventory");
      }

      return mapped;
    }),

  dispenseInventory: protectedProcedure
    .input(dispenseInventoryInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      // Always evaluate expiry against authoritative server UTC clock (never client-controlled)
      const refDate = new Date();

      return db.transaction(async tx => {
        const [item] = await tx
          .select()
          .from(healthFirstAidInventory)
          .where(
            and(
              eq(healthFirstAidInventory.id, input.inventoryItemId),
              eq(healthFirstAidInventory.organizationId, input.organizationId),
              eq(healthFirstAidInventory.isActive, true),
            ),
          )
          .limit(1)
          .for("update");

        if (!item) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "صنف العيادة غير موجود ضمن هذه المدرسة.",
          });
        }

        if (input.clinicVisitId != null) {
          const [visit] = await tx
            .select({ id: healthClinicVisits.id })
            .from(healthClinicVisits)
            .where(
              and(
                eq(healthClinicVisits.id, input.clinicVisitId),
                eq(healthClinicVisits.organizationId, input.organizationId),
              ),
            )
            .limit(1);
          if (!visit) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "زيارة العيادة المرتبطة غير موجودة ضمن هذه المدرسة.",
            });
          }
        }

        const batches: HealthInventoryBatch[] = Array.isArray(item.batchesJson)
          ? [...item.batchesJson]
          : [];

        // Select requested batch or earliest non-empty batch (FEFO)
        let targetIdx = -1;
        if (input.batchNo) {
          targetIdx = batches.findIndex(b => b.batchNo === input.batchNo);
        } else {
          const sortedIndices = batches
            .map((b, idx) => ({ b, idx }))
            .filter(({ b }) => b.qty > 0)
            .sort((a, b) => a.b.expiryDate.localeCompare(b.b.expiryDate));
          targetIdx = sortedIndices[0]?.idx ?? -1;
        }

        if (targetIdx < 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "لا توجد دفعة متاحة للصرف لهذا الصنف.",
          });
        }

        const targetBatch = batches[targetIdx]!;

        // HARD 409 CONFLICT EXPIRY LOCK:
        // Reject dispensing if the selected batch OR the item's nearestExpiryDate is expired!
        if (
          isHealthBatchExpired(targetBatch.expiryDate, refDate) ||
          (item.nearestExpiryDate && isHealthBatchExpired(item.nearestExpiryDate, refDate))
        ) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `ITEM_EXPIRED_QUARANTINED: يُمنع صرف الصنف «${item.itemNameAr}» (الدفعة ${targetBatch.batchNo}) لانتهاء الصلاحية — يجب تسجيل حركة إتلاف آمن (expired_disposal) أولاً.`,
          });
        }

        if (targetBatch.qty < input.qty) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `الرصيد المتاح في الدفعة ${targetBatch.batchNo} (${targetBatch.qty}) غير كافٍ لصرف الكمية المطلوبة (${input.qty}).`,
          });
        }

        const nextBatches: HealthInventoryBatch[] = batches.map((b, idx) =>
          idx === targetIdx ? { ...b, qty: b.qty - input.qty } : b,
        );
        const nextTotalQty = nextBatches.reduce((s, b) => s + b.qty, 0);
        const nextNearestExpiry = computeNearestExpiryDate(nextBatches);

        await tx
          .update(healthFirstAidInventory)
          .set({
            batchesJson: nextBatches,
            totalQty: nextTotalQty,
            nearestExpiryDate: nextNearestExpiry,
          })
          .where(eq(healthFirstAidInventory.id, item.id));

        const [txInserted] = await tx.insert(healthInventoryTransactions).values({
          organizationId: input.organizationId,
          inventoryItemId: item.id,
          txType: "dispense",
          batchNo: targetBatch.batchNo,
          qtyDelta: -input.qty,
          expiryDate: targetBatch.expiryDate,
          clinicVisitId: input.clinicVisitId ?? null,
          noteAr: input.noteAr?.trim() || "صرف من عهدة العيادة",
          actorUserId: ctx.user.id,
        });

        return {
          transactionId: Number(txInserted.insertId),
          inventoryItemId: item.id,
          batchNo: targetBatch.batchNo,
          dispensedQty: input.qty,
          remainingBatchQty: targetBatch.qty - input.qty,
          totalQty: nextTotalQty,
          nearestExpiryDate: nextNearestExpiry ? formatIsoDateUtc(nextNearestExpiry) : null,
        };
      });
    }),

  restockInventory: protectedProcedure
    .input(restockInventoryInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      const now = new Date();
      if (input.mode === "restock" && isHealthBatchExpired(input.expiryDate, now)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن توريد دفعة جديدة منتهية الصلاحية إلى العيادة المدرسية.",
        });
      }

      return db.transaction(async tx => {
        const [item] = await tx
          .select()
          .from(healthFirstAidInventory)
          .where(
            and(
              eq(healthFirstAidInventory.id, input.inventoryItemId),
              eq(healthFirstAidInventory.organizationId, input.organizationId),
              eq(healthFirstAidInventory.isActive, true),
            ),
          )
          .limit(1)
          .for("update");

        if (!item) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "صنف العيادة غير موجود ضمن هذه المدرسة.",
          });
        }

        const batches: HealthInventoryBatch[] = Array.isArray(item.batchesJson)
          ? [...item.batchesJson]
          : [];
        const existingIdx = batches.findIndex(b => b.batchNo === input.batchNo);

        let qtyDelta = input.qty;
        let nextBatches: HealthInventoryBatch[];

        if (input.mode === "expired_disposal") {
          if (existingIdx < 0) {
            throw new TRPCError({ code: "NOT_FOUND", message: "الدفعة المطلوب إتلافها غير موجودة." });
          }
          const disposedQty = Math.min(batches[existingIdx]!.qty, input.qty);
          qtyDelta = -disposedQty;
          nextBatches = batches.map((b, idx) =>
            idx === existingIdx ? { ...b, qty: Math.max(0, b.qty - disposedQty) } : b,
          );
        } else {
          if (existingIdx >= 0) {
            nextBatches = batches.map((b, idx) =>
              idx === existingIdx
                ? { ...b, qty: b.qty + input.qty, expiryDate: input.expiryDate }
                : b,
            );
          } else {
            nextBatches = [
              ...batches,
              { batchNo: input.batchNo, qty: input.qty, expiryDate: input.expiryDate },
            ];
          }
        }

        const nextTotalQty = nextBatches.reduce((s, b) => s + b.qty, 0);
        const nextNearestExpiry = computeNearestExpiryDate(nextBatches);

        await tx
          .update(healthFirstAidInventory)
          .set({
            batchesJson: nextBatches,
            totalQty: nextTotalQty,
            nearestExpiryDate: nextNearestExpiry,
          })
          .where(eq(healthFirstAidInventory.id, item.id));

        const [txInserted] = await tx.insert(healthInventoryTransactions).values({
          organizationId: input.organizationId,
          inventoryItemId: item.id,
          txType: input.mode,
          batchNo: input.batchNo,
          qtyDelta,
          expiryDate: input.expiryDate,
          noteAr:
            input.noteAr?.trim() ||
            (input.mode === "expired_disposal"
              ? "إتلاف آمن لدفعة منتهية الصلاحية"
              : "تعزيز رصيد العيادة"),
          actorUserId: ctx.user.id,
        });

        return {
          transactionId: Number(txInserted.insertId),
          inventoryItemId: item.id,
          mode: input.mode,
          totalQty: nextTotalQty,
          nearestExpiryDate: nextNearestExpiry ? formatIsoDateUtc(nextNearestExpiry) : null,
        };
      });
    }),

  // -------------------------------------------------------------------------
  // 7. 25 Joint-Plan 1448H Programs, Vaccination QR, 5 Minutes & PDFs (KS-07)
  // -------------------------------------------------------------------------
  seedJointPlan25: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      await db.transaction(async tx => {
        for (const prog of JOINT_PLAN_1448H_PROGRAMS) {
          await tx
            .insert(healthJointPlanPrograms)
            .values({
              organizationId: input.organizationId,
              academicYearLabel: input.academicYearLabel,
              termLabel: prog.recommendedTerm,
              programCode: prog.programCode,
              ordinal: prog.ordinal,
              titleAr: prog.titleAr,
              domainAr: prog.domainAr,
              targetGroupAr: prog.targetGroupAr,
              status: "planned",
              targetCount: 0,
              reachedCount: 0,
              linkedStandardsJson: [...prog.linkedStandardCodes],
              updatedByUserId: ctx.user.id,
            })
            .onDuplicateKeyUpdate({
              set: {
                ordinal: prog.ordinal,
                titleAr: prog.titleAr,
                domainAr: prog.domainAr,
                targetGroupAr: prog.targetGroupAr,
              },
            });
        }
      });

      const programs = await db
        .select()
        .from(healthJointPlanPrograms)
        .where(
          and(
            eq(healthJointPlanPrograms.organizationId, input.organizationId),
            eq(healthJointPlanPrograms.academicYearLabel, input.academicYearLabel),
          ),
        )
        .orderBy(asc(healthJointPlanPrograms.ordinal));

      return {
        seededCount: programs.length,
        academicYearLabel: input.academicYearLabel,
        programs,
      };
    }),

  listJointPlan: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
        status: z.enum(JOINT_PLAN_PROGRAM_STATUSES).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select()
        .from(healthJointPlanPrograms)
        .where(
          and(
            eq(healthJointPlanPrograms.organizationId, input.organizationId),
            eq(healthJointPlanPrograms.academicYearLabel, input.academicYearLabel),
            input.status ? eq(healthJointPlanPrograms.status, input.status) : undefined,
          ),
        )
        .orderBy(asc(healthJointPlanPrograms.ordinal));

      const completedCount = rows.filter(
        r => r.status === "completed" || r.status === "completed_with_impact",
      ).length;

      return {
        academicYearLabel: input.academicYearLabel,
        totalCanonicalCount: JOINT_PLAN_1448H_PROGRAMS.length,
        completedCount,
        completionPercent: Math.round(
          (completedCount / JOINT_PLAN_1448H_PROGRAMS.length) * 100,
        ),
        programs: rows,
      };
    }),

  updateJointPlanProgram: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        programId: z.number().int().positive(),
        status: z.enum(JOINT_PLAN_PROGRAM_STATUSES).optional(),
        targetCount: z.number().int().min(0).max(50_000).optional(),
        reachedCount: z.number().int().min(0).max(50_000).optional(),
        preScorePercent: z.number().int().min(0).max(100).optional().nullable(),
        postScorePercent: z.number().int().min(0).max(100).optional().nullable(),
        impactSummaryAr: z.string().trim().max(1500).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      if (input.impactSummaryAr) {
        assertPdplNoDiagnosisLeak(input.impactSummaryAr, "joint_plan.impactSummaryAr");
      }

      const [existing] = await db
        .select()
        .from(healthJointPlanPrograms)
        .where(
          and(
            eq(healthJointPlanPrograms.id, input.programId),
            eq(healthJointPlanPrograms.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "البرنامج الصحي غير موجود ضمن الخطة المشتركة لهذه المدرسة.",
        });
      }

      const nextStatus = input.status ?? existing.status;
      const isNowDone = nextStatus === "completed" || nextStatus === "completed_with_impact";

      await db
        .update(healthJointPlanPrograms)
        .set({
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.targetCount !== undefined ? { targetCount: input.targetCount } : {}),
          ...(input.reachedCount !== undefined ? { reachedCount: input.reachedCount } : {}),
          ...(input.preScorePercent !== undefined ? { preScorePercent: input.preScorePercent } : {}),
          ...(input.postScorePercent !== undefined ? { postScorePercent: input.postScorePercent } : {}),
          ...(input.impactSummaryAr !== undefined ? { impactSummaryAr: input.impactSummaryAr } : {}),
          completedAt: isNowDone ? existing.completedAt ?? new Date() : null,
          updatedByUserId: ctx.user.id,
        })
        .where(eq(healthJointPlanPrograms.id, existing.id));

      const [updated] = await db
        .select()
        .from(healthJointPlanPrograms)
        .where(eq(healthJointPlanPrograms.id, existing.id))
        .limit(1);

      return updated!;
    }),

  submitVaccinationConsentQr: publicProcedure
    .input(submitVaccinationConsentQrInputSchema)
    .mutation(async ({ ctx, input }) => {
      const ip = resolveClientIp(ctx.req);
      if (!healthPublicQrRateLimiter.allow(ip, `vacc:${input.token}`)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح لإرسال موافقة التطعيم مؤقتاً.",
        });
      }

      const db = await requireDb();

      return db.transaction(async tx => {
        const [campaign] = await tx
          .select()
          .from(healthQrCampaigns)
          .where(
            and(
              eq(healthQrCampaigns.publicToken, input.token),
              eq(healthQrCampaigns.campaignType, "vaccination_consent"),
              eq(healthQrCampaigns.isActive, true),
            ),
          )
          .limit(1);

        if (!campaign || campaign.expiresAt.getTime() <= Date.now()) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رابط حملة موافقة التطعيم غير صالح أو منتهي الصلاحية.",
          });
        }

        if (input.submissionNonce) {
          const [existing] = await tx
            .select()
            .from(healthVaccinationConsents)
            .where(
              and(
                eq(healthVaccinationConsents.organizationId, campaign.organizationId),
                eq(healthVaccinationConsents.submissionNonce, input.submissionNonce),
              ),
            )
            .limit(1);

          if (existing) {
            const [alias] = await tx
              .select({ aliasCode: schoolStudentAliases.aliasCode })
              .from(schoolStudentAliases)
              .where(eq(schoolStudentAliases.id, existing.studentAliasId))
              .limit(1);
            return {
              ok: true as const,
              deduplicated: true,
              consentId: existing.id,
              studentAliasId: existing.studentAliasId,
              aliasCode: alias?.aliasCode ?? "",
              decision: existing.decision,
              pdplEncrypted: true as const,
            };
          }
        }

        const alias = await allocateNextStudentAliasInTx(tx, {
          organizationId: campaign.organizationId,
          grade: input.grade,
          section: input.section,
          gender: input.gender,
          birthYearMonth: input.birthYearMonth ?? null,
        });

        await upsertStudentIdentityVaultRecord({
          organizationId: campaign.organizationId,
          studentAliasId: alias.id,
          payload: {
            studentFullName: input.studentFullName,
            guardianPhone: input.guardianPhone,
            guardianName: input.guardianName,
          },
          db: tx,
        });

        const [inserted] = await tx.insert(healthVaccinationConsents).values({
          organizationId: campaign.organizationId,
          campaignId: campaign.id,
          studentAliasId: alias.id,
          vaccineNameAr: campaign.vaccineNameAr || campaign.titleAr.slice(0, 160),
          decision: input.decision,
          submissionNonce: input.submissionNonce ?? null,
          guardianNoteAr: input.guardianNoteAr?.trim() || null,
          guardianAcknowledgedPdpl: true,
        });

        await tx
          .update(healthQrCampaigns)
          .set({ submissionsCount: sql`${healthQrCampaigns.submissionsCount} + 1` })
          .where(eq(healthQrCampaigns.id, campaign.id));

        return {
          ok: true as const,
          deduplicated: false,
          consentId: Number(inserted.insertId),
          studentAliasId: alias.id,
          aliasCode: alias.aliasCode,
          decision: input.decision,
          pdplEncrypted: true as const,
        };
      });
    }),

  listVaccinationConsents: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        campaignId: z.number().int().positive().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertClinicalAccess(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select({
          id: healthVaccinationConsents.id,
          campaignId: healthVaccinationConsents.campaignId,
          studentAliasId: healthVaccinationConsents.studentAliasId,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
          vaccineNameAr: healthVaccinationConsents.vaccineNameAr,
          decision: healthVaccinationConsents.decision,
          guardianNoteAr: healthVaccinationConsents.guardianNoteAr,
          submittedAt: healthVaccinationConsents.submittedAt,
        })
        .from(healthVaccinationConsents)
        .innerJoin(
          schoolStudentAliases,
          eq(schoolStudentAliases.id, healthVaccinationConsents.studentAliasId),
        )
        .where(
          and(
            eq(healthVaccinationConsents.organizationId, input.organizationId),
            input.campaignId
              ? eq(healthVaccinationConsents.campaignId, input.campaignId)
              : undefined,
          ),
        )
        .orderBy(desc(healthVaccinationConsents.submittedAt));

      const counts = {
        total: rows.length,
        consented: rows.filter(r => r.decision === "consented").length,
        declined: rows.filter(r => r.decision === "declined").length,
        alreadyVaccinated: rows.filter(r => r.decision === "already_vaccinated").length,
        medicalDeferral: rows.filter(r => r.decision === "medical_deferral").length,
      };

      return { counts, consents: rows };
    }),

  saveCommitteeMinute: protectedProcedure
    .input(saveCommitteeMinuteInputSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertHealthOpsAccess(db, ctx.user.id, input.organizationId);

      const template = HEALTH_COMMITTEE_MINUTE_TEMPLATES.find(t => t.code === input.minuteCode);
      const titleAr = input.titleAr?.trim() || template?.titleAr || "محضر لجنة التوجيه الصحي";
      const meetingNumber = input.meetingNumber ?? template?.ordinal ?? 1;
      const linkedStandards = input.linkedStandards ?? [...(template?.linkedStandardCodes ?? [])];

      // PDPL guard: committee minutes must never contain student diagnoses
      assertPdplPayloadZeroDiagnosisLeak(
        {
          titleAr,
          agendaItems: input.agendaItems,
          decisions: input.decisions,
        },
        "schoolHealth.saveCommitteeMinute",
      );

      const verifyCode = generateVerifyCode12();
      const isApproved = input.status === "approved" || input.status === "archived";

      await db
        .insert(healthCommitteeMinutes)
        .values({
          organizationId: input.organizationId,
          academicYearLabel: input.academicYearLabel,
          minuteCode: input.minuteCode,
          meetingNumber,
          titleAr,
          meetingDate: input.meetingDate,
          locationAr: input.locationAr,
          attendeesJson: input.attendees,
          agendaItemsJson: input.agendaItems,
          decisionsJson: input.decisions,
          linkedStandardsJson: linkedStandards,
          status: input.status,
          verifyCode,
          createdByUserId: ctx.user.id,
          approvedByUserId: isApproved ? ctx.user.id : null,
          approvedAt: isApproved ? new Date() : null,
        })
        .onDuplicateKeyUpdate({
          set: {
            meetingNumber,
            titleAr,
            meetingDate: input.meetingDate,
            locationAr: input.locationAr,
            attendeesJson: input.attendees,
            agendaItemsJson: input.agendaItems,
            decisionsJson: input.decisions,
            linkedStandardsJson: linkedStandards,
            status: input.status,
            approvedByUserId: isApproved ? ctx.user.id : null,
            approvedAt: isApproved ? new Date() : null,
          },
        });

      const [saved] = await db
        .select()
        .from(healthCommitteeMinutes)
        .where(
          and(
            eq(healthCommitteeMinutes.organizationId, input.organizationId),
            eq(healthCommitteeMinutes.academicYearLabel, input.academicYearLabel),
            eq(healthCommitteeMinutes.minuteCode, input.minuteCode),
          ),
        )
        .limit(1);

      return saved!;
    }),

  listCommitteeMinutes: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select()
        .from(healthCommitteeMinutes)
        .where(
          and(
            eq(healthCommitteeMinutes.organizationId, input.organizationId),
            eq(healthCommitteeMinutes.academicYearLabel, input.academicYearLabel),
          ),
        )
        .orderBy(asc(healthCommitteeMinutes.meetingNumber));

      return {
        templates: HEALTH_COMMITTEE_MINUTE_TEMPLATES,
        minutes: rows,
      };
    }),

  // -------------------------------------------------------------------------
  // 8. Official Health PDF Exports (`KS-07` <11s, `م ن 107`, Minutes, QR Poster)
  // -------------------------------------------------------------------------
  exportElevenSecondReportPdf: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
        healthCounselorName: z.string().trim().max(120).optional(),
        principalName: z.string().trim().max(120).optional(),
        executiveSummaryNotesAr: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      if (input.executiveSummaryNotesAr) {
        assertPdplNoDiagnosisLeak(
          input.executiveSummaryNotesAr,
          "exportElevenSecondReportPdf.notes",
        );
      }

      const { publicOverview, jointPlanRows, minutesRows } =
        await computeSchoolHealthOverviewInternal(
          db,
          input.organizationId,
          org.name,
          input.academicYearLabel,
        );

      const s = publicOverview.summary;
      const phcSlaPct =
        s.totalPhcReferralsCount > 0
          ? Math.round(
              ((s.totalPhcReferralsCount - s.overduePhcReferralsCount) /
                s.totalPhcReferralsCount) *
                100,
            )
          : 100;

      const pdfInput = {
        schoolName: org.name,
        academicYear: input.academicYearLabel,
        gregorianDate: formatIsoDateUtc(new Date()),
        healthCounselorName: input.healthCounselorName?.trim() || ctx.user.name || "الموجه الصحي",
        principalName: input.principalName?.trim() || "مدير المدرسة",
        principalTitleAr: "مدير المدرسة",
        verifyCode12: generateVerifyCode12(),
        screeningAndClinic: {
          totalEnrolledStudents: Math.max(s.totalStudentAliases, s.qrIntakeSubmissionsCount),
          qrIntakeSubmissionsCount: s.qrIntakeSubmissionsCount,
          verifiedActiveCasesCount: s.activeCasesCount,
          activeSafetyBadgesCount: s.activeSafetyBadgesCount,
          peExemptionsCount: s.peExemptionCount,
          peModifiedCount: s.peModifiedCount,
          clinicVisitsTotal: s.clinicVisitsTotalCount,
          clinicVisitsWithConsentCount: s.clinicVisitsWithConsentCount,
          urgentVisitsCount: s.urgentVisitsCount,
          activePatternAlertsCount: s.activePatternAlertsCount,
          vaccinationTotalConsents: s.vaccinationConsentsCount,
          vaccinationConsentedCount: s.vaccinationConsentedCount,
          vaccinationDeclinedCount: s.vaccinationDeclinedCount,
          inventoryTotalItems: s.inventoryTotalItems,
          inventoryValidItems: s.inventoryValidItems,
          inventoryExpiringSoonCount: s.expiringInventorySoonCount,
          inventoryExpiredLockedCount: s.expiredInventoryCount,
        },
        canteen: {
          totalInspections: s.canteenInspectionsCount,
          averageScorePercent: s.canteenAvgScorePercent,
          latestScorePercent: s.canteenLatestScorePercent,
          latestInspectionDate: s.canteenLatestInspectionDate,
          criticalFailuresTotal: s.canteenCriticalFailuresTotal,
          consecutiveFailCount: s.canteenConsecutiveFailCount,
          escalationStatus: s.canteenEscalationStatus,
          safeLogEscalationsCount: s.safeLogEscalationsCount,
          anonymousAllergenAlertsActiveCount: s.activeAnonymousCanteenAlertsCount,
        },
        phcReferrals: {
          totalReferrals: s.totalPhcReferralsCount,
          closedOrRepliedCount: s.closedOrRepliedPhcCount,
          withinThreeDaySlaCount: s.withinThreeDaySlaCount,
          overdueCount: s.overduePhcReferralsCount,
          slaCompliancePercent: phcSlaPct,
        },
        jointPlanPrograms: jointPlanRows.map(p => ({
          programCode: p.programCode,
          status: p.status,
          participantsCount: p.reachedCount,
          impactSummaryAr: p.impactSummaryAr,
          preMetricValue: p.preScorePercent,
          postMetricValue: p.postScorePercent,
          completedAt: p.completedAt ? formatIsoDateUtc(p.completedAt) : null,
        })),
        committeeMinutes: minutesRows.map(m => ({
          code: m.minuteCode as HealthCommitteeMinuteCode,
          status: m.status,
          meetingDate: m.meetingDate,
          decisionsCount: Array.isArray(m.decisionsJson) ? m.decisionsJson.length : 0,
          attendeesCount: Array.isArray(m.attendeesJson)
            ? m.attendeesJson.filter(a => a.attended).length
            : 0,
        })),
        standardsEvidence: publicOverview.standardsReadiness.map(st => ({
          standardCode: st.standardCode,
          evidenceCount: st.evidenceCount,
          ready: st.isReady,
        })),
        executiveSummaryNotesAr: input.executiveSummaryNotesAr?.trim() || null,
      };

      assertPdplPayloadZeroDiagnosisLeak(pdfInput, "exportElevenSecondReportPdf.input");

      const rendered = await renderElevenSecondHealthReportPdf(pdfInput, pdfRenderOptionsOverride);

      return {
        pdfBase64: rendered.pdfBuffer.toString("base64"),
        filename: rendered.filename,
        mimeType: rendered.mimeType,
        bytes: rendered.bytes,
        elapsedMs: rendered.elapsedMs,
        pdplVerified: true as const,
      };
    }),

  exportCanteen107Pdf: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        inspectionId: z.number().int().positive(),
        principalName: z.string().trim().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const [inspection] = await db
        .select()
        .from(healthCanteenInspections)
        .where(
          and(
            eq(healthCanteenInspections.id, input.inspectionId),
            eq(healthCanteenInspections.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!inspection) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "سجل فحص المقصف المدرسي غير موجود ضمن هذه المدرسة.",
        });
      }

      const [inspector] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, inspection.inspectorUserId))
        .limit(1);

      // Include active anonymous school-wide allergen notices (strictly zero student aliases/diagnoses)
      const caseNotices = await db
        .select({ notice: healthCaseRecords.canteenAnonymousNoticeAr })
        .from(healthCaseRecords)
        .where(
          and(
            eq(healthCaseRecords.organizationId, input.organizationId),
            eq(healthCaseRecords.canteenAlertTriggered, true),
          ),
        );
      const anonymousAllergenRemindersAr = Array.from(
        new Set(
          caseNotices
            .map(c => c.notice?.trim())
            .filter((n): n is string => Boolean(n)),
        ),
      );

      const rendered = await renderCanteen107Pdf(
        {
          schoolName: org.name,
          inspectionDate: inspection.inspectionDate,
          inspectorName: inspector?.name || ctx.user.name || "الموجه الصحي",
          operatorName: inspection.operatorNameAr,
          operatorAcknowledged: inspection.operatorAcknowledged,
          principalName: input.principalName?.trim() || "مدير المدرسة",
          principalTitleAr: "مدير المدرسة",
          entries: inspection.checklistItemsJson ?? [],
          scorePercent: inspection.scorePercent,
          criticalFailuresCount: inspection.criticalFailuresCount,
          consecutiveFailCount: inspection.consecutiveFailCount,
          escalationStatus: inspection.escalationStatus,
          linkedSafeLogRecordId: inspection.linkedSafeLogRecordId,
          generalNotesAr: inspection.notesAr,
          anonymousAllergenRemindersAr,
          verifyCode12: generateVerifyCode12(),
        },
        pdfRenderOptionsOverride,
      );

      return {
        pdfBase64: rendered.pdfBuffer.toString("base64"),
        filename: rendered.filename,
        mimeType: rendered.mimeType,
        bytes: rendered.bytes,
        elapsedMs: rendered.elapsedMs,
      };
    }),

  exportCommitteeMinutePdf: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        minuteId: z.number().int().positive(),
        principalName: z.string().trim().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const [minute] = await db
        .select()
        .from(healthCommitteeMinutes)
        .where(
          and(
            eq(healthCommitteeMinutes.id, input.minuteId),
            eq(healthCommitteeMinutes.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!minute) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "محضر لجنة التوجيه الصحي غير موجود ضمن هذه المدرسة.",
        });
      }

      const rendered = await renderHealthCommitteeMinutePdf(
        {
          schoolName: org.name,
          academicYear: minute.academicYearLabel,
          minuteCode: minute.minuteCode as HealthCommitteeMinuteCode,
          titleAr: minute.titleAr,
          meetingNumber: minute.meetingNumber,
          meetingDate: minute.meetingDate,
          meetingLocationAr: minute.locationAr,
          status: minute.status,
          agendaItems: minute.agendaItemsJson ?? [],
          decisions: minute.decisionsJson ?? [],
          attendees: minute.attendeesJson ?? [],
          linkedStandardCodes: minute.linkedStandardsJson ?? [],
          principalName: input.principalName?.trim() || "مدير المدرسة",
          principalTitleAr: "مدير المدرسة",
          healthCounselorName: ctx.user.name || "الموجه الصحي",
          verifyCode12: minute.verifyCode,
        },
        pdfRenderOptionsOverride,
      );

      return {
        pdfBase64: rendered.pdfBuffer.toString("base64"),
        filename: rendered.filename,
        mimeType: rendered.mimeType,
        bytes: rendered.bytes,
        elapsedMs: rendered.elapsedMs,
      };
    }),

  exportQrPosterPdf: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        campaignId: z.number().int().positive(),
        baseOrigin: z.string().trim().url().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await requireActiveOrgMembership(db, ctx.user.id, input.organizationId);

      const [campaign] = await db
        .select()
        .from(healthQrCampaigns)
        .where(
          and(
            eq(healthQrCampaigns.id, input.campaignId),
            eq(healthQrCampaigns.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!campaign) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الحملة الصحية غير موجودة ضمن هذه المدرسة.",
        });
      }

      const origin = resolveBaseOrigin(ctx.req, input.baseOrigin);
      const qrUrl = `${origin}${buildPublicCampaignPath(campaign.campaignType, campaign.publicToken)}`;

      const rendered = await renderHealthQrPosterPdf(
        {
          schoolName: org.name,
          academicYear: campaign.academicYearLabel,
          campaignType: campaign.campaignType,
          campaignTitleAr: campaign.titleAr,
          qrUrl,
          campaignCode: campaign.publicToken.slice(0, 10).toUpperCase(),
          vaccineNameAr: campaign.vaccineNameAr,
          targetGradesAr:
            campaign.allowedGradesJson && campaign.allowedGradesJson.length > 0
              ? campaign.allowedGradesJson.join("، ")
              : "جميع الصفوف الدراسية",
          expiresAt: formatIsoDateUtc(campaign.expiresAt),
          healthCounselorName: ctx.user.name || "الموجه الصحي",
        },
        pdfRenderOptionsOverride,
      );

      return {
        pdfBase64: rendered.pdfBuffer.toString("base64"),
        filename: rendered.filename,
        mimeType: rendered.mimeType,
        bytes: rendered.bytes,
        elapsedMs: rendered.elapsedMs,
        qrUrl,
      };
    }),
});

export type SchoolHealthRouter = typeof schoolHealthRouter;

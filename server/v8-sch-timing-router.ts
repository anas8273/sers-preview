/**
 * SERS v8.1-S9 (`SCH-TIMING` Mode A) — School Timing & Daily Operations Backend tRPC Router
 *
 * Security, Concurrency, PDPL & Saudi MoE Invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on ALL org procedures.
 * - Cross-org IDOR isolation: every ID lookup/mutation filters strictly by `organizationId`.
 * - Atomic Two-VP Concurrency Race Lock (`LOG-15`): `assignWaitingSlot` executes inside a MySQL
 *   transaction relying on `UNIQUE(organizationId, dateIso, periodIndex, classLabel)` + duplicate-key
 *   mapping so two concurrent `Promise.all` VP requests result in EXACTLY 1 success and 1 clean
 *   `CONFLICT` (HTTP 409: `WAITING_SLOT_ALREADY_ASSIGNED`) with zero unhandled 500s.
 * - 9:00 AM Early-Exit Permission Auto-Cascade: `recordEarlyExitPermission` resolves affected periods
 *   (`period.endTime > effectiveFromTime`), transitions exiting teacher's accepted/assigned waiting slots
 *   to `reassigned_after_exit`, and immediately assigns replacement substitutes so NO class sits empty.
 * - Non-Saudi Staff Iqama Tracker (`KS-09`): strictly restricted to active school admin / principal /
 *   vice-principal (`IQAMA_ADMIN_FORBIDDEN`), stores ONLY masked last-4 digits, auto-computes
 *   90/60/30-day & expired warning alerts.
 * - Public endpoints (`getPublicKioskSnapshot`, `getPublicStaffPoll`, `submitStaffPollVote`) are
 *   strictly rate-limited via `createPublicOutputRateLimiter` and expose ZERO sensitive PII.
 * - `SAFE-DRILL` completion writes a real linked `SAFE-LOG` record in `school_module_records`.
 * - SERS PDFs (`exportFairnessCertificatePdf`, `exportConsolidatedTermPlanPdf`) use independent
 *   `headerMode: "commercial"` & `showMinistryLogo: false` (zero MoE impersonation).
 */

import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import {
  timingBellProfiles,
  timingDutyRosters,
  timingKioskDisplays,
  timingSafeDrills,
  timingStaffAbsences,
  timingStaffIqamas,
  timingStaffPolls,
  timingStaffPollVotes,
  timingTimetables,
  timingTimetableSlots,
  timingWaitingAssignments,
  type TimingBellProfile,
  type TimingSafeDrill,
  type TimingStaffIqama,
  type TimingStaffPoll,
  type TimingTimetable,
  type TimingWaitingAssignment,
  type WaitingReassignmentAuditEntry,
} from "../drizzle/sch-timing";
import { schoolModuleRecords, workAssignments } from "../drizzle/school-modules";
import type { NumeralMode } from "../shared/arabic-plural";
import {
  ABSENCE_EVENT_TYPES,
  ABSENCE_SOURCES,
  BELL_SCHEDULE_MODE_LABELS_AR,
  BELL_SCHEDULE_MODES,
  bellPeriodItemSchema,
  buildDefaultBellPeriods,
  buildWhatsAppShareUrl,
  classifyIqamaExpiry,
  COMPLEX_STAGE_KEYS,
  COMPLEX_STAGE_LABELS_AR,
  computeSaudiCityPrayerTimes,
  computeTimetableFairnessScore,
  createStaffPollInputSchema,
  DUTY_KIND_LABELS_AR,
  DUTY_KINDS,
  formatWaitingWhatsAppSlip,
  IMPORT_SOURCE_KINDS,
  IMPORT_SOURCE_LABELS_AR,
  IQAMA_ADMIN_FORBIDDEN_CODE,
  IQAMA_STATUSES,
  maskIqamaLast4,
  normalizeArabicPersonName,
  resolveAffectedPeriodsAfterExit,
  SAFE_DRILL_TYPE_LABELS_AR,
  SAFE_DRILL_TYPES,
  SAUDI_CITIES_ADHAN,
  SAUDI_SCHOOL_DAYS,
  solveGlobalWaitingAssignments,
  STAFF_POLL_CLOSED_CODE,
  STAFF_POLL_DUPLICATE_VOTE_CODE,
  submitStaffPollVoteInputSchema,
  timetableImportPayloadSchema,
  WAITING_ASSIGNMENT_STATUSES,
  WAITING_ESCALATION_TIER_LABELS_AR,
  WAITING_ESCALATION_TIERS,
  WAITING_REASON_CODES,
  WAITING_REASON_LABELS_AR,
  WAITING_SLOT_ALREADY_ASSIGNED_CODE,
  type BellPeriodItem,
  type BellScheduleMode,
  type ComplexStageKey,
  type DutyKind,
  type ImportSourceKind,
  type KioskEmergencyDrillOverlay,
  type KioskWaitingBoardItem,
  type PublicKioskSnapshot,
  type PublicStaffPollView,
  type SafeDrillType,
  type SaudiCityId,
  type TimetableFairnessReport,
  type TimetableImportPayload,
  type UncoveredWaitingSlot,
  type WaitingReasonCode,
  type WaitingStaffRoleKind,
  type WaitingTeacherCandidate,
} from "../shared/sch-timing-contracts";
import { SMART_DOCUMENTS_CATALOG_BATCH1 } from "../shared/smart-documents-catalog";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import {
  parseAlUrfMdb,
  parseAscOmanXml,
  parseExcelTimetableMatrix,
  parseHuduriAbsenceCsv,
  TimingImportError,
} from "./v8-timing-importers";

// ─── Rate Limiters (Public Kiosk & Staff QR Vote Endpoints) ──────────────────

function createKioskLimiter(maxIpAttempts = 120, maxTokenAttempts = 60) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

function createPollReadLimiter(maxIpAttempts = 90, maxTokenAttempts = 45) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

function createPollVoteLimiter(maxIpAttempts = 40, maxTokenAttempts = 25) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

let kioskPublicLimiter = createKioskLimiter();
let pollReadPublicLimiter = createPollReadLimiter();
let pollVotePublicLimiter = createPollVoteLimiter();

/** Test-only helper to configure/reset SCH-TIMING public rate limiters deterministically. */
export function resetSchTimingRateLimitersForTests(options?: {
  kioskMaxIp?: number;
  kioskMaxToken?: number;
  pollReadMaxIp?: number;
  pollReadMaxToken?: number;
  pollVoteMaxIp?: number;
  pollVoteMaxToken?: number;
}) {
  kioskPublicLimiter = createKioskLimiter(
    options?.kioskMaxIp ?? 120,
    options?.kioskMaxToken ?? 60,
  );
  pollReadPublicLimiter = createPollReadLimiter(
    options?.pollReadMaxIp ?? 90,
    options?.pollReadMaxToken ?? 45,
  );
  pollVotePublicLimiter = createPollVoteLimiter(
    options?.pollVoteMaxIp ?? 40,
    options?.pollVoteMaxToken ?? 25,
  );
}

// ─── Internal Types & Helpers ────────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^\d{2}:\d{2}$/;

const IQAMA_ADMIN_ROLE_PACKS = new Set<string>([
  "principal",
  "deputy-school",
  "deputy-school-affairs",
  "deputy-student",
  "deputy-educational",
  "deputy-admin",
  "vice-principal",
]);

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

function getTodayRiyadhDateIso(): string {
  const now = new Date();
  const riyadhMs = now.getTime() + 3 * 60 * 60 * 1000;
  return new Date(riyadhMs).toISOString().slice(0, 10);
}

function getSaudiDayOfWeek(dateIso: string): number {
  const parsed = Date.parse(`${dateIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return 0;
  const dow = new Date(parsed).getUTCDay(); // 0=Sun .. 4=Thu, 5=Fri, 6=Sat
  return dow <= 4 ? dow : 0;
}

function getClientIp(ctx: TrpcContext): string {
  const forwarded = ctx.req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
}

function isMysqlDuplicateError(error: unknown): boolean {
  let curr: unknown = error;
  while (curr && typeof curr === "object") {
    const obj = curr as { code?: unknown; errno?: unknown; sqlState?: unknown; cause?: unknown };
    if (obj.code === "ER_DUP_ENTRY" || obj.errno === 1062) return true;
    curr = obj.cause;
  }
  return false;
}

function isMysqlDeadlockError(error: unknown): boolean {
  let curr: unknown = error;
  while (curr && typeof curr === "object") {
    const obj = curr as { code?: unknown; errno?: unknown; cause?: unknown };
    if (obj.code === "ER_LOCK_DEADLOCK" || obj.errno === 1213) return true;
    curr = obj.cause;
  }
  return false;
}

function generateSecureToken(prefix: string): string {
  return `${prefix}_${randomBytes(18).toString("hex")}`;
}

function hashVoterFingerprint(pollId: number, voterIdentifier: string): string {
  const normalized = voterIdentifier.trim().toLowerCase();
  return createHash("sha256")
    .update(`sers-staff-poll:${pollId}:${normalized}`, "utf8")
    .digest("hex");
}

function sanitizeFilenameSegment(raw: string): string {
  const ascii = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || "sers-timing";
}

function isSaudiCityId(value: string): value is SaudiCityId {
  return SAUDI_CITIES_ADHAN.some(c => c.id === value);
}

function resolveSaudiCityId(raw?: string | null): SaudiCityId {
  if (raw && isSaudiCityId(raw)) return raw;
  return "riyadh";
}

async function assertActiveOrgMembership(
  db: DbLike,
  organizationId: number,
  userId: number,
) {
  const [org] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "المدرسة المطلوبة غير موجودة.",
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

async function resolveActiveOrg(
  db: DbLike,
  userId: number,
  requestedOrganizationId?: number,
): Promise<{ org: { id: number; name: string }; membership: { id: number; role: string; status: string } }> {
  if (requestedOrganizationId !== undefined) {
    return assertActiveOrgMembership(db, requestedOrganizationId, userId);
  }

  const [first] = await db
    .select({
      orgId: organizations.id,
      orgName: organizations.name,
      membershipId: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(eq(memberships.userId, userId), eq(memberships.status, "active")),
    )
    .orderBy(asc(memberships.id))
    .limit(1);

  if (!first) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا توجد مدرسة نشطة مرتبطة بحسابك حالياً.",
    });
  }

  return {
    org: { id: first.orgId, name: first.orgName },
    membership: { id: first.membershipId, role: first.role, status: first.status },
  };
}

/**
 * Strictly restricts Non-Saudi Staff Iqama procedures (`KS-09`) to active school
 * owners, admins, principals, or vice-principals. Regular teachers / non-admins get FORBIDDEN.
 */
async function assertIqamaAdminRole(
  db: DbLike,
  userId: number,
  requestedOrganizationId?: number,
) {
  const { org, membership } = await resolveActiveOrg(db, userId, requestedOrganizationId);

  if (membership.role === "owner" || membership.role === "admin") {
    return { org, membership };
  }

  const now = new Date();
  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, org.id),
        eq(workAssignments.assigneeUserId, userId),
      ),
    );

  const hasAdminPack = assignments.some(
    a => isAssignmentWritableNow(a, now) && IQAMA_ADMIN_ROLE_PACKS.has(a.rolePackId),
  );

  if (!hasAdminPack) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `${IQAMA_ADMIN_FORBIDDEN_CODE}: الوصول لسجل متابعة الإقامات مقتصر على مدير المدرسة أو الوكيل أو مسؤول المنشأة فقط.`,
    });
  }

  return { org, membership };
}

async function writeTimingAuditLogInTx(
  tx: DbTransaction,
  params: {
    userId: number;
    action: string;
    entityType: string;
    entityId?: number;
    details: Record<string, unknown>;
  },
) {
  const flatMeta: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(params.details)) {
    if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      flatMeta[k] = v;
    } else if (v !== undefined) {
      flatMeta[k] = JSON.stringify(v);
    }
  }
  await tx.insert(auditLogs).values({
    actorUserId: params.userId,
    action: params.action.slice(0, 128),
    resourceType: params.entityType.slice(0, 64),
    resourceId: params.entityId !== undefined ? String(params.entityId) : null,
    metadata: flatMeta,
  });
}

function getLiveSmartDocsCount(): number {
  return SMART_DOCUMENTS_CATALOG_BATCH1.filter(d => d.status === "live").length;
}

// ─── DTO Formatters ──────────────────────────────────────────────────────────

function formatBellProfileView(profile: TimingBellProfile, dateIso: string) {
  const cityId = resolveSaudiCityId(profile.cityId);
  const adhan = computeSaudiCityPrayerTimes(cityId, dateIso);
  const periods =
    Array.isArray(profile.periodsJson) && profile.periodsJson.length > 0
      ? profile.periodsJson
      : buildDefaultBellPeriods(profile.mode, profile.stageKey);
  const complexStagesEnabled: ComplexStageKey[] =
    Array.isArray(profile.complexStagesJson) && profile.complexStagesJson.length > 0
      ? profile.complexStagesJson
      : [profile.stageKey];

  return {
    id: profile.id,
    organizationId: profile.organizationId,
    nameAr: profile.nameAr,
    mode: profile.mode,
    modeLabelAr: BELL_SCHEDULE_MODE_LABELS_AR[profile.mode],
    stageKey: profile.stageKey,
    complexStagesEnabled,
    cityId,
    cityNameAr: adhan.cityNameAr,
    adhanEnabled: profile.adhanEnabled,
    dhuhrTime: adhan.dhuhrTime,
    asrTime: adhan.asrTime,
    adhan,
    isActive: profile.isActive,
    periods,
  };
}

function formatTimetableView(row: TimingTimetable) {
  const report = row.fairnessReportJson ?? null;
  const complexStagesEnabled: ComplexStageKey[] =
    Array.isArray(row.complexStagesJson) && row.complexStagesJson.length > 0
      ? row.complexStagesJson
      : [row.stageKey];

  return {
    id: row.id,
    organizationId: row.organizationId,
    titleAr: row.titleAr,
    sourceKind: row.sourceKind,
    sourceKindLabelAr: IMPORT_SOURCE_LABELS_AR[row.sourceKind],
    stageKey: row.stageKey,
    complexStagesEnabled,
    daysPerWeek: row.daysPerWeek,
    periodsPerDay: row.periodsPerDay,
    isActive: row.isActive,
    fairnessScore: row.fairnessScore,
    fairnessGradeTier: row.fairnessGradeTier,
    fairnessGradeAr: report?.gradeLabelAr ?? "مُقيَّم",
    teacherCount: row.teacherCount,
    classCount: row.classCount,
    slotCount: row.slotCount,
    warnings: row.warningsJson ?? [],
    fairnessReport: report,
    createdAtIso: row.createdAt.toISOString(),
  };
}

function formatWaitingAssignmentView(row: TimingWaitingAssignment) {
  const slip = row.whatsappSlipText ?? "";
  return {
    id: row.id,
    organizationId: row.organizationId,
    absenceId: row.absenceId,
    dateIso: row.dateIso,
    periodIndex: row.periodIndex,
    classLabel: row.classLabel,
    subjectName: row.subjectName,
    absentTeacherKey: row.absentTeacherKey,
    absentTeacherName: row.absentTeacherName,
    assignedTeacherKey: row.assignedTeacherKey,
    assignedTeacherName: row.assignedTeacherName,
    previousAssignedTeacherKey: row.previousAssignedTeacherKey,
    previousAssignedTeacherName: row.previousAssignedTeacherName,
    escalationTier: row.escalationTier,
    escalationTierLabelAr: WAITING_ESCALATION_TIER_LABELS_AR[row.escalationTier],
    escalationNoteAr: row.escalationNoteAr,
    mergedWithClassLabel: row.mergedWithClassLabel,
    waitingReasonCode: row.waitingReasonCode,
    waitingReasonAr:
      row.waitingReasonAr || WAITING_REASON_LABELS_AR[row.waitingReasonCode],
    fairnessCost: Number((row.fairnessCostMilli / 1000).toFixed(3)),
    costBreakdown: row.costBreakdownJson ?? null,
    status: row.status,
    whatsappSlipText: slip,
    whatsappShareUrl: buildWhatsAppShareUrl(slip),
    farisReminderIncluded: row.farisReminderIncluded,
    reassignmentHistory: row.reassignmentHistoryJson ?? [],
    reassignedAtIso: row.reassignedAt ? row.reassignedAt.toISOString() : null,
    createdAtIso: row.createdAt.toISOString(),
  };
}

function formatSafeDrillView(row: TimingSafeDrill) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    drillType: row.drillType,
    drillTypeLabelAr: SAFE_DRILL_TYPE_LABELS_AR[row.drillType],
    status: row.status,
    assemblyPointAr: row.assemblyPointAr,
    instructionsAr:
      row.instructionsAr ??
      "التوجه بهدوء عبر أقرب مخرج طوارئ إلى نقطة التجمع المعتمدة.",
    startedAtIso: row.startedAt.toISOString(),
    completedAtIso: row.completedAt ? row.completedAt.toISOString() : null,
    durationSeconds: row.durationSeconds ?? null,
    evacuatedCount: row.evacuatedCount ?? null,
    participantsCount: row.evacuatedCount ?? null,
    notesAr: row.notesAr ?? null,
    safeLogRecordId: row.safeLogRecordId ?? null,
    linkedSafeLogRecordId: row.safeLogRecordId ?? null,
  };
}

function formatIqamaView(row: TimingStaffIqama, refDateIso?: string) {
  const cls = classifyIqamaExpiry(row.expiryDateIso, refDateIso);
  return {
    id: row.id,
    organizationId: row.organizationId,
    staffNameAr: row.staffNameAr,
    roleTitleAr: row.roleTitleAr,
    jobTitleAr: row.roleTitleAr,
    nationalityAr: row.nationalityAr,
    iqamaLast4: row.iqamaLast4,
    maskedIqamaDisplay: `******${row.iqamaLast4}`,
    expiryDateIso: row.expiryDateIso,
    daysRemaining: cls.daysRemaining,
    alertLevel: cls.alertLevel,
    alertLabelAr: cls.labelAr,
    badgeTone: cls.badgeTone,
    requiresImmediateAction: cls.requiresImmediateAction,
    status: row.status,
    notesAr: row.notesAr ?? null,
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

async function buildPollViewWithCounts(
  db: DbLike,
  poll: TimingStaffPoll,
  schoolNameAr: string,
): Promise<PublicStaffPollView & { id: number; createdAtIso: string; publicVotePath: string }> {
  const voteCounts = await db
    .select({
      optionId: timingStaffPollVotes.optionId,
      cnt: sql<number>`COUNT(*)`,
    })
    .from(timingStaffPollVotes)
    .where(eq(timingStaffPollVotes.pollId, poll.id))
    .groupBy(timingStaffPollVotes.optionId);

  const countMap = new Map<string, number>();
  let totalVotes = 0;
  for (const r of voteCounts) {
    const n = Number(r.cnt) || 0;
    countMap.set(r.optionId, n);
    totalVotes += n;
  }

  const options = (poll.optionsJson ?? []).map(opt => {
    const voteCount = countMap.get(opt.id) ?? 0;
    const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
    return {
      id: opt.id,
      labelAr: opt.labelAr,
      descriptionAr: opt.descriptionAr,
      voteCount,
      percent,
    };
  });

  return {
    id: poll.id,
    pollId: poll.id,
    token: poll.pollToken,
    publicVotePath: `/p/staff-vote/${poll.pollToken}`,
    schoolNameAr,
    titleAr: poll.titleAr,
    descriptionAr: poll.descriptionAr ?? null,
    category: poll.category,
    status: poll.status,
    closesAtIso: poll.closesAtIso ?? null,
    totalVotes,
    options,
    createdAtIso: poll.createdAt.toISOString(),
  };
}

// ─── Waiting Candidate Pool Builder (Timetable + Duty Rosters + Year Load) ───

async function buildWaitingCandidatePoolInTx(
  tx: DbTransaction,
  params: {
    organizationId: number;
    dateIso: string;
    dayOfWeek: number;
    absentTeacherKeys: ReadonlySet<string>;
    extraCandidates?: readonly WaitingTeacherCandidate[];
    excludeTeacherKeys?: ReadonlySet<string>;
  },
): Promise<{
  candidates: WaitingTeacherCandidate[];
  activeTimetableId: number | null;
  todaySlots: Array<typeof timingTimetableSlots.$inferSelect>;
  existingAssignments: TimingWaitingAssignment[];
}> {
  const [activeTimetable] = await tx
    .select({ id: timingTimetables.id })
    .from(timingTimetables)
    .where(
      and(
        eq(timingTimetables.organizationId, params.organizationId),
        eq(timingTimetables.isActive, true),
      ),
    )
    .orderBy(desc(timingTimetables.id))
    .limit(1);

  const todaySlots = activeTimetable
    ? await tx
        .select()
        .from(timingTimetableSlots)
        .where(
          and(
            eq(timingTimetableSlots.timetableId, activeTimetable.id),
            eq(timingTimetableSlots.organizationId, params.organizationId),
            eq(timingTimetableSlots.dayOfWeek, params.dayOfWeek),
          ),
        )
    : [];

  const allTimetableSlots = activeTimetable
    ? await tx
        .select({
          teacherKey: timingTimetableSlots.teacherKey,
          teacherName: timingTimetableSlots.teacherName,
          subjectName: timingTimetableSlots.subjectName,
          durationPeriods: timingTimetableSlots.durationPeriods,
          isWaitingReserve: timingTimetableSlots.isWaitingReserve,
        })
        .from(timingTimetableSlots)
        .where(
          and(
            eq(timingTimetableSlots.timetableId, activeTimetable.id),
            eq(timingTimetableSlots.organizationId, params.organizationId),
          ),
        )
    : [];

  // Duty rosters for this weekday
  const duties = await tx
    .select()
    .from(timingDutyRosters)
    .where(
      and(
        eq(timingDutyRosters.organizationId, params.organizationId),
        eq(timingDutyRosters.dayOfWeek, params.dayOfWeek),
        eq(timingDutyRosters.isActive, true),
      ),
    );

  // Existing waiting assignments today
  const existingAssignments = await tx
    .select()
    .from(timingWaitingAssignments)
    .where(
      and(
        eq(timingWaitingAssignments.organizationId, params.organizationId),
        eq(timingWaitingAssignments.dateIso, params.dateIso),
      ),
    );

  // Existing absences today
  const existingAbsences = await tx
    .select({
      teacherKey: timingStaffAbsences.teacherKey,
      eventType: timingStaffAbsences.eventType,
    })
    .from(timingStaffAbsences)
    .where(
      and(
        eq(timingStaffAbsences.organizationId, params.organizationId),
        eq(timingStaffAbsences.dateIso, params.dateIso),
      ),
    );

  // Cumulative year waiting counts per teacher
  const yearCountsRows = await tx
    .select({
      teacherKey: timingWaitingAssignments.assignedTeacherKey,
      cnt: sql<number>`COUNT(*)`,
    })
    .from(timingWaitingAssignments)
    .where(
      and(
        eq(timingWaitingAssignments.organizationId, params.organizationId),
        ne(timingWaitingAssignments.status, "cancelled"),
        ne(timingWaitingAssignments.status, "declined"),
      ),
    )
    .groupBy(timingWaitingAssignments.assignedTeacherKey);

  const yearCountMap = new Map<string, number>();
  for (const r of yearCountsRows) {
    yearCountMap.set(r.teacherKey, Number(r.cnt) || 0);
  }

  const candidateMap = new Map<string, WaitingTeacherCandidate>();

  const ensureCandidate = (
    keyRaw: string,
    nameRaw: string,
    roleKind: WaitingStaffRoleKind = "teacher",
  ): WaitingTeacherCandidate => {
    const key = keyRaw || normalizeArabicPersonName(nameRaw) || nameRaw;
    let cand = candidateMap.get(key);
    if (!cand) {
      cand = {
        teacherKey: key,
        teacherName: nameRaw.trim(),
        roleKind,
        weeklyQuota: 24,
        coreWeeklyPeriods: 0,
        yearWaitingCount: yearCountMap.get(key) ?? 0,
        todayBusyPeriods: [],
        hasSupervisionToday: false,
        supervisionPeriods: [],
        isAbsent: false,
      };
      candidateMap.set(key, cand);
    }
    return cand;
  };

  // Seed from full weekly timetable so even teachers with 0 classes today are available!
  for (const s of allTimetableSlots) {
    if (s.isWaitingReserve) continue;
    const c = ensureCandidate(s.teacherKey, s.teacherName, "teacher");
    c.coreWeeklyPeriods = (c.coreWeeklyPeriods ?? 0) + Math.min(4, Math.max(1, s.durationPeriods ?? 1));
    if (!c.subjectPrimaryAr && s.subjectName) {
      c.subjectPrimaryAr = s.subjectName;
    }
  }

  // Mark today's teaching busy periods
  for (const s of todaySlots) {
    if (s.isWaitingReserve) continue;
    const c = ensureCandidate(s.teacherKey, s.teacherName, "teacher");
    const dur = Math.min(4, Math.max(1, s.durationPeriods ?? 1));
    for (let offset = 0; offset < dur; offset++) {
      const p = s.periodIndex + offset;
      if (!c.todayBusyPeriods.includes(p)) {
        c.todayBusyPeriods.push(p);
      }
    }
  }

  // Mark today's duty rosters (`timing_duty_rosters`)
  for (const d of duties) {
    const c = candidateMap.get(d.staffKey);
    if (c) {
      c.hasSupervisionToday = true;
      if (typeof d.adjacentPeriodIndex === "number" && d.adjacentPeriodIndex >= 1) {
        c.supervisionPeriods = Array.from(
          new Set([...(c.supervisionPeriods ?? []), d.adjacentPeriodIndex]),
        );
      }
    }
  }

  // Mark today's already-assigned active waiting periods as busy
  for (const w of existingAssignments) {
    if (w.status === "cancelled" || w.status === "declined") continue;
    const c = candidateMap.get(w.assignedTeacherKey);
    if (c && !c.todayBusyPeriods.includes(w.periodIndex)) {
      c.todayBusyPeriods.push(w.periodIndex);
    }
  }

  // Merge caller-supplied extra candidates (e.g., Tier 2 activity/LRC/admin backup or custom pool)
  for (const extra of params.extraCandidates ?? []) {
    const key = extra.teacherKey || normalizeArabicPersonName(extra.teacherName) || extra.teacherName;
    const existing = candidateMap.get(key);
    if (!existing) {
      candidateMap.set(key, {
        ...extra,
        teacherKey: key,
        yearWaitingCount: extra.yearWaitingCount ?? yearCountMap.get(key) ?? 0,
        todayBusyPeriods: Array.from(new Set(extra.todayBusyPeriods)),
        supervisionPeriods: Array.from(new Set(extra.supervisionPeriods ?? [])),
      });
    } else {
      existing.roleKind = extra.roleKind ?? existing.roleKind;
      existing.subjectPrimaryAr = extra.subjectPrimaryAr ?? existing.subjectPrimaryAr;
      existing.weeklyQuota = extra.weeklyQuota ?? existing.weeklyQuota;
      existing.coreWeeklyPeriods = extra.coreWeeklyPeriods ?? existing.coreWeeklyPeriods;
      existing.yearWaitingCount = Math.max(existing.yearWaitingCount, extra.yearWaitingCount);
      existing.todayBusyPeriods = Array.from(
        new Set([...existing.todayBusyPeriods, ...extra.todayBusyPeriods]),
      );
      existing.hasSupervisionToday = existing.hasSupervisionToday || Boolean(extra.hasSupervisionToday);
      existing.supervisionPeriods = Array.from(
        new Set([...(existing.supervisionPeriods ?? []), ...(extra.supervisionPeriods ?? [])]),
      );
      existing.isAbsent = existing.isAbsent || Boolean(extra.isAbsent);
      existing.isMakmalVisiting = extra.isMakmalVisiting ?? existing.isMakmalVisiting;
      existing.exemptFromWaiting = extra.exemptFromWaiting ?? existing.exemptFromWaiting;
      existing.maxWaitingPerDay = extra.maxWaitingPerDay ?? existing.maxWaitingPerDay;
      existing.maxConsecutiveHardCap = extra.maxConsecutiveHardCap ?? existing.maxConsecutiveHardCap;
      existing.phoneNumber = extra.phoneNumber ?? existing.phoneNumber;
    }
  }

  // Apply absent & excluded flags
  const absentUnion = new Set<string>(params.absentTeacherKeys);
  for (const a of existingAbsences) {
    if (a.eventType === "full_day_absence" || a.eventType === "sick_leave" || a.eventType === "official_assignment") {
      absentUnion.add(a.teacherKey);
    }
  }
  for (const ex of Array.from(params.excludeTeacherKeys ?? [])) {
    absentUnion.add(ex);
  }

  for (const [k, cand] of Array.from(candidateMap.entries())) {
    if (absentUnion.has(k)) {
      cand.isAbsent = true;
    }
  }

  return {
    candidates: Array.from(candidateMap.values()),
    activeTimetableId: activeTimetable?.id ?? null,
    todaySlots,
    existingAssignments,
  };
}

// ─── Independent Commercial RTL A4 PDF Builders (Zero MoE Impersonation) ─────

export function buildFairnessCertificatePdfHtml(input: {
  schoolNameAr: string;
  timetableTitleAr: string;
  sourceKindLabelAr: string;
  stageLabelAr: string;
  complexStagesLabelsAr: string[];
  fairnessReport: TimetableFairnessReport;
  issuedDateIso: string;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  const { fairnessReport } = input;
  const dimensionRows = fairnessReport.dimensions.map(d => [
    d.labelAr,
    `${d.score} / ${d.maxScore}`,
    `${d.percent}%`,
    d.detailAr,
  ]);

  const teacherSummaryRows = fairnessReport.teacherBreakdown.slice(0, 30).map(t => [
    t.teacherName,
    `${t.weeklyPeriods} / ${t.quota}`,
    String(t.gapsCount),
    `${t.firstPeriodCount} / ${t.lastPeriodCount}`,
    String(t.goldenEarlyExitDays),
    String(t.maxConsecutiveStreak),
  ]);

  return renderSmartDocumentHtml({
    code: "SERS-TIM-01",
    titleAr: "شهادة عدالة الجدول المدرسي (/100)",
    subtitleAr: `${input.timetableTitleAr} — تقييم موضوعي لعدالة توزيع الحصص والفراغات`,
    schoolName: input.schoolNameAr,
    academicYear: "1448هـ",
    hijriDate: input.issuedDateIso,
    themeId: input.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: input.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: input.schoolNameAr,
      subtitleAr: "شهادة عدالة الجدول المدرسي (/100) — منصة SERS المستقلة",
      linesAr: [
        `مصدر الاستيراد: ${input.sourceKindLabelAr}`,
        input.complexStagesLabelsAr.length > 1
          ? `وضع المجمع المدرسي: ${input.complexStagesLabelsAr.join(" · ")}`
          : `المرحلة: ${input.stageLabelAr}`,
      ],
    },
    metaFields: [
      { label: "الدرجة النهائية", value: `${fairnessReport.totalScore} / 100` },
      { label: "التصنيف العام", value: fairnessReport.gradeLabelAr },
      { label: "عدد المعلمين", value: String(fairnessReport.teacherCount) },
      { label: "إجمالي الحصص المجدولة", value: String(fairnessReport.totalSlots) },
      { label: "تاريخ الإصدار", value: input.issuedDateIso },
    ],
    kpis: [
      { label: "مؤشر العدالة العام", value: `${fairnessReport.totalScore} / 100` },
      { label: "عدد المعلمين", value: String(fairnessReport.teacherCount) },
      { label: "إجمالي الحصص", value: String(fairnessReport.totalSlots) },
      { label: "عدد أبعاد القياس", value: String(fairnessReport.dimensions.length) },
    ],
    table: {
      headers: ["معيار العدالة", "الدرجة المحققة", "النسبة", "التفصيل التحليلي"],
      rows: dimensionRows,
      nowrapColumns: [1, 2],
    },
    sections: [
      {
        title: "التوصيات التطويرية للجدول المدرسي",
        body: fairnessReport.recommendationsAr.map((r, i) => `${i + 1}. ${r}`).join("\n"),
      },
      ...(teacherSummaryRows.length > 0
        ? [
            {
              title: "ملخص مؤشرات العدالة على مستوى المعلمين",
              body: teacherSummaryRows
                .map(
                  r =>
                    `• ${r[0]} — النصاب (${r[1]}) · الفراغات (${r[2]}) · الأولى/الأخيرة (${r[3]}) · الأيام الذهبية (${r[4]}) · أقصى تتابع (${r[5]})`,
                )
                .join("\n"),
            },
          ]
        : []),
    ],
    signers: [
      { roleTitle: "وكيل الشؤون التعليمية", name: "توقيع الوكيل" },
      { roleTitle: "مدير المدرسة", name: "اعتماد مدير المدرسة" },
    ],
  });
}

export function buildConsolidatedTermPlanPdfHtml(input: {
  schoolNameAr: string;
  termLabelAr: string;
  academicYear: string;
  issuedDateIso: string;
  activeTimetable: {
    titleAr: string;
    fairnessScore: number;
    teacherCount: number;
    classCount: number;
    complexStagesLabelsAr: string[];
  } | null;
  activeBell: {
    nameAr: string;
    modeLabelAr: string;
    cityNameAr: string;
    dhuhrTime: string;
    asrTime: string;
    periods: BellPeriodItem[];
  };
  duties: Array<{
    dayLabelAr: string;
    dutyKindLabelAr: string;
    staffName: string;
    zoneLabelAr: string;
  }>;
  recentDrills: Array<{
    drillTypeLabelAr: string;
    assemblyPointAr: string;
    status: string;
    durationSeconds: number | null;
    safeLogRecordId: number | null;
  }>;
  pollsSummary: Array<{
    titleAr: string;
    totalVotes: number;
    topOptionLabelAr: string;
    topOptionPercent: number;
  }>;
  notesAr?: string | null;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  const bellRows = input.activeBell.periods.map(p => [
    p.labelAr,
    p.startTime,
    p.endTime,
    `${p.durationMinutes} دقيقة`,
  ]);

  const dutiesBody =
    input.duties.length > 0
      ? input.duties
          .slice(0, 25)
          .map(d => `• ${d.dayLabelAr} — ${d.dutyKindLabelAr}: ${d.staffName} (${d.zoneLabelAr})`)
          .join("\n")
      : "لم تُسجّل مناوبات يومية بعد في قاعدة البيانات.";

  const pollsBody =
    input.pollsSummary.length > 0
      ? input.pollsSummary
          .map(
            p =>
              `• ${p.titleAr} (إجمالي الأصوات: ${p.totalVotes}) — الخيار الأعلى: ${p.topOptionLabelAr} (${p.topOptionPercent}%)`,
          )
          .join("\n")
      : "لا توجد استطلاعات منسوبين مسجلة لهذا الفصل بعد.";

  const drillsBody =
    input.recentDrills.length > 0
      ? input.recentDrills
          .slice(0, 10)
          .map(
            d =>
              `• ${d.drillTypeLabelAr} — نقطة التجمع: ${d.assemblyPointAr} · الحالة: ${d.status}` +
              (d.durationSeconds != null ? ` · المدة: ${d.durationSeconds} ثانية` : "") +
              (d.safeLogRecordId != null ? ` · سجل SAFE-LOG #${d.safeLogRecordId}` : ""),
          )
          .join("\n")
      : "لم تُنفّذ تجارب إخلاء SAFE-DRILL بعد في هذا الفصل.";

  return renderSmartDocumentHtml({
    code: "SERS-TIM-06",
    titleAr: "خطة الفصل الدراسي المجمّعة وتنظيم اليوم المدرسي",
    subtitleAr: `${input.termLabelAr} — العام الدراسي ${input.academicYear}`,
    schoolName: input.schoolNameAr,
    academicYear: input.academicYear,
    academicTerm: input.termLabelAr,
    hijriDate: input.issuedDateIso,
    themeId: input.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: input.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: input.schoolNameAr,
      subtitleAr: "خطة الفصل الدراسي المجمّعة — منصة SERS المستقلة",
      linesAr: [
        `ملف الجرس النشط: ${input.activeBell.nameAr} (${input.activeBell.modeLabelAr})`,
        `أذان المدينة (${input.activeBell.cityNameAr}): الظهر ${input.activeBell.dhuhrTime} · العصر ${input.activeBell.asrTime}`,
      ],
    },
    metaFields: [
      { label: "الفصل الدراسي", value: input.termLabelAr },
      { label: "العام الدراسي", value: input.academicYear },
      {
        label: "عدالة الجدول النشط",
        value: input.activeTimetable ? `${input.activeTimetable.fairnessScore} / 100` : "غير مستورد بعد",
      },
      { label: "مدينة الأذان", value: `${input.activeBell.cityNameAr} (الظهر ${input.activeBell.dhuhrTime})` },
      { label: "تاريخ الإصدار", value: input.issuedDateIso },
    ],
    kpis: [
      {
        label: "مؤشر العدالة",
        value: input.activeTimetable ? `${input.activeTimetable.fairnessScore}/100` : "—",
      },
      { label: "بنود المناوبات", value: String(input.duties.length) },
      { label: "تجارب الإخلاء", value: String(input.recentDrills.length) },
      { label: "قرارات التصويت QR", value: String(input.pollsSummary.length) },
    ],
    table: {
      headers: ["الحدث / الحصة", "البداية", "النهاية", "المدة"],
      rows: bellRows,
      nowrapColumns: [1, 2, 3],
    },
    sections: [
      {
        title: "جدول المناوبات والإشراف اليومي (MySQL)",
        body: dutiesBody,
      },
      {
        title: "نتائج تصويت منسوبي المدرسة عبر QR (C-06)",
        body: pollsBody,
      },
      {
        title: "سجل تجارب الإخلاء والسلامة (SAFE-DRILL -> SAFE-LOG)",
        body: drillsBody,
      },
      ...(input.notesAr?.trim()
        ? [{ title: "توجيهات وملاحظات إدارة المدرسة", body: input.notesAr.trim() }]
        : []),
    ],
    signers: [
      { roleTitle: "وكيل الشؤون المدرسية", name: "توقيع الوكيل" },
      { roleTitle: "مدير المدرسة", name: "اعتماد مدير المدرسة" },
    ],
  });
}

// ─── Main tRPC Router (`schTimingRouter`) ────────────────────────────────────

export const schTimingRouter = router({
  // ── 1. Overview (Org-Scoped KPI Summary) ──────────────────────────────────
  overview: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          dateIso: z.string().regex(ISO_DATE_RE).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);
      const dateIso = input?.dateIso ?? getTodayRiyadhDateIso();

      const [activeTimetableRow] = await db
        .select()
        .from(timingTimetables)
        .where(
          and(
            eq(timingTimetables.organizationId, org.id),
            eq(timingTimetables.isActive, true),
          ),
        )
        .orderBy(desc(timingTimetables.id))
        .limit(1);

      const [activeBellRow] = await db
        .select()
        .from(timingBellProfiles)
        .where(
          and(
            eq(timingBellProfiles.organizationId, org.id),
            eq(timingBellProfiles.isActive, true),
          ),
        )
        .orderBy(desc(timingBellProfiles.id))
        .limit(1);

      const todayWaitings = await db
        .select()
        .from(timingWaitingAssignments)
        .where(
          and(
            eq(timingWaitingAssignments.organizationId, org.id),
            eq(timingWaitingAssignments.dateIso, dateIso),
          ),
        );

      const activeDuties = await db
        .select({ id: timingDutyRosters.id })
        .from(timingDutyRosters)
        .where(
          and(
            eq(timingDutyRosters.organizationId, org.id),
            eq(timingDutyRosters.isActive, true),
          ),
        );

      const recentDrills = await db
        .select()
        .from(timingSafeDrills)
        .where(eq(timingSafeDrills.organizationId, org.id))
        .orderBy(desc(timingSafeDrills.id))
        .limit(5);

      // Count expiring/expired Iqamas without leaking any personal Iqama details
      const iqamaRows = await db
        .select({
          expiryDateIso: timingStaffIqamas.expiryDateIso,
          status: timingStaffIqamas.status,
        })
        .from(timingStaffIqamas)
        .where(eq(timingStaffIqamas.organizationId, org.id));

      const expiringIqamasCount = iqamaRows.filter(
        r =>
          r.status !== "archived" &&
          r.status !== "renewed" &&
          classifyIqamaExpiry(r.expiryDateIso, dateIso).alertLevel !== "safe",
      ).length;

      const openPolls = await db
        .select({ id: timingStaffPolls.id })
        .from(timingStaffPolls)
        .where(
          and(
            eq(timingStaffPolls.organizationId, org.id),
            eq(timingStaffPolls.status, "open"),
          ),
        );

      const activeBell = activeBellRow
        ? formatBellProfileView(activeBellRow, dateIso)
        : null;
      const defaultAdhan = computeSaudiCityPrayerTimes(
        activeBell?.cityId ?? "riyadh",
        dateIso,
      );

      const todayEscalationsCount = todayWaitings.filter(
        w => w.escalationTier !== "tier1_free_teacher",
      ).length;
      const reassignedAfterExitCount = todayWaitings.filter(
        w => w.status === "reassigned_after_exit",
      ).length;
      const activeDrillsCount = recentDrills.filter(d => d.status === "active").length;
      const liveSmartDocsCount = getLiveSmartDocsCount();

      return {
        organizationId: org.id,
        schoolNameAr: org.name,
        dateIso,
        kpis: {
          activeFairnessScore: activeTimetableRow?.fairnessScore ?? null,
          todayWaitingCount: todayWaitings.length,
          todayEscalationsCount,
          activeBellModeLabelAr: activeBell
            ? activeBell.modeLabelAr
            : BELL_SCHEDULE_MODE_LABELS_AR.winter,
          activeCityNameAr: activeBell?.cityNameAr ?? defaultAdhan.cityNameAr,
          activeDrillsCount,
          expiringIqamasCount,
          openPollsCount: openPolls.length,
          liveSmartDocsCount,
        },
        activeTimetable: activeTimetableRow ? formatTimetableView(activeTimetableRow) : null,
        activeBellProfile: activeBell,
        adhan: activeBell?.adhan ?? defaultAdhan,
        waitingSummary: {
          total: todayWaitings.length,
          tier1Count: todayWaitings.filter(w => w.escalationTier === "tier1_free_teacher").length,
          tier2Count: todayWaitings.filter(w => w.escalationTier === "tier2_activity_admin_backup").length,
          tier3Count: todayWaitings.filter(w => w.escalationTier === "tier3_class_merge_vp").length,
          reassignedAfterExitCount,
        },
        activeDutiesCount: activeDuties.length,
        recentSafeDrills: recentDrills.map(formatSafeDrillView),
        expiringIqamasCount,
        openPollsCount: openPolls.length,
        liveSmartDocsCount,
      };
    }),

  // ── 2. Self-Serve Import & Fairness Certificate (/100) ────────────────────
  importTimetable: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        sourceKind: z.enum([...IMPORT_SOURCE_KINDS, "json"] as const),
        titleAr: z.string().trim().min(2).max(200).optional(),
        stageKey: z.enum(COMPLEX_STAGE_KEYS).default("primary"),
        complexStagesEnabled: z.array(z.enum(COMPLEX_STAGE_KEYS)).optional(),
        fileBase64: z.string().min(4).max(22_000_000).optional(),
        structuredPayload: timetableImportPayloadSchema.optional(),
        teacherQuotas: z.record(z.string(), z.number().int().min(1).max(35)).optional(),
        activate: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      let payload: TimetableImportPayload;
      try {
        if (input.structuredPayload) {
          payload = input.structuredPayload;
        } else if (input.fileBase64) {
          const cleanB64 = input.fileBase64.includes(",")
            ? input.fileBase64.split(",").pop()!
            : input.fileBase64;
          const buffer = Buffer.from(cleanB64, "base64");
          if (input.sourceKind === "asc_oman_xml") {
            payload = parseAscOmanXml(buffer, {
              titleAr: input.titleAr,
              stageKey: input.stageKey,
            });
          } else if (input.sourceKind === "alurf_mdb") {
            payload = parseAlUrfMdb(buffer, {
              titleAr: input.titleAr,
              stageKey: input.stageKey,
            });
          } else {
            payload = await parseExcelTimetableMatrix(buffer, {
              titleAr: input.titleAr,
              stageKey: input.stageKey,
            });
          }
        } else {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "يرجى إرفاق ملف الجدول (XML / MDB / Excel) أو تمرير بيانات جدول منظمة.",
          });
        }
      } catch (err) {
        if (err instanceof TRPCError) throw err;
        if (err instanceof TimingImportError) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `${err.code}: ${err.message}`,
            cause: err,
          });
        }
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            err instanceof Error
              ? `تعذّر قراءة ملف الجدول: ${err.message}`
              : "تعذّر قراءة ملف الجدول.",
        });
      }

      const resolvedSourceKind: ImportSourceKind =
        input.sourceKind === "json" ? payload.sourceKind : input.sourceKind;
      const resolvedTitleAr = (input.titleAr?.trim() || payload.titleAr || "الجدول المدرسي").slice(0, 200);
      const resolvedStageKey: ComplexStageKey = input.stageKey ?? payload.stageKey ?? "primary";
      const complexStagesEnabled: ComplexStageKey[] =
        input.complexStagesEnabled && input.complexStagesEnabled.length > 0
          ? Array.from(new Set(input.complexStagesEnabled))
          : payload.complexStagesEnabled && payload.complexStagesEnabled.length > 0
            ? Array.from(new Set(payload.complexStagesEnabled))
            : [resolvedStageKey];

      // Gather existing duty counts per teacher for supervision fairness dimension
      const dutyRows = await db
        .select({ staffKey: timingDutyRosters.staffKey })
        .from(timingDutyRosters)
        .where(
          and(
            eq(timingDutyRosters.organizationId, org.id),
            eq(timingDutyRosters.isActive, true),
          ),
        );

      const teacherSupervisionCounts: Record<string, number> = {};
      for (const d of dutyRows) {
        teacherSupervisionCounts[d.staffKey] = (teacherSupervisionCounts[d.staffKey] ?? 0) + 1;
      }

      const teacherQuotas: Record<string, number> = { ...(input.teacherQuotas ?? {}) };
      for (const t of payload.teachers) {
        if (t.weeklyQuota && !teacherQuotas[t.key]) {
          teacherQuotas[t.key] = t.weeklyQuota;
        }
      }

      const fairnessReport = computeTimetableFairnessScore({
        slots: payload.slots,
        daysPerWeek: payload.daysPerWeek,
        periodsPerDay: payload.periodsPerDay,
        teacherQuotas,
        teacherSupervisionCounts,
      });

      const distinctTeachers = new Set<string>();
      const distinctClasses = new Set<string>();
      for (const s of payload.slots) {
        distinctTeachers.add(s.teacherKey || normalizeArabicPersonName(s.teacherName) || s.teacherName);
        distinctClasses.add(s.classLabel);
      }

      const created = await db.transaction(async tx => {
        if (input.activate) {
          await tx
            .update(timingTimetables)
            .set({ isActive: false })
            .where(eq(timingTimetables.organizationId, org.id));
        }

        const [inserted] = await tx.insert(timingTimetables).values({
          organizationId: org.id,
          titleAr: resolvedTitleAr,
          sourceKind: resolvedSourceKind,
          stageKey: resolvedStageKey,
          complexStagesJson: complexStagesEnabled,
          daysPerWeek: payload.daysPerWeek,
          periodsPerDay: payload.periodsPerDay,
          teacherCount: distinctTeachers.size,
          classCount: distinctClasses.size,
          slotCount: payload.slots.length,
          fairnessScore: fairnessReport.totalScore,
          fairnessGradeTier: fairnessReport.gradeTier,
          fairnessReportJson: fairnessReport,
          warningsJson: payload.warnings ?? [],
          isActive: input.activate,
          createdByUserId: ctx.user.id,
        });
        const timetableId = Number(inserted.insertId);

        // Insert slots in chunks of 400
        const slotRows = payload.slots.map(s => ({
          timetableId,
          organizationId: org.id,
          dayOfWeek: s.dayOfWeek,
          periodIndex: s.periodIndex,
          teacherKey: (
            s.teacherKey ||
            normalizeArabicPersonName(s.teacherName) ||
            s.teacherName
          ).slice(0, 160),
          teacherName: s.teacherName.slice(0, 160),
          classLabel: s.classLabel.slice(0, 80),
          subjectName: s.subjectName.slice(0, 120),
          roomLabel: s.roomLabel ? s.roomLabel.slice(0, 80) : null,
          stageKey: s.stageKey ?? resolvedStageKey,
          durationPeriods: Math.min(4, Math.max(1, s.durationPeriods ?? 1)),
          isLocked: Boolean(s.isLocked),
          isWaitingReserve: Boolean(s.isWaitingReserve),
        }));

        const CHUNK_SIZE = 400;
        for (let i = 0; i < slotRows.length; i += CHUNK_SIZE) {
          await tx.insert(timingTimetableSlots).values(slotRows.slice(i, i + CHUNK_SIZE));
        }

        await writeTimingAuditLogInTx(tx, {
          userId: ctx.user.id,
          action: "timing.timetable.import",
          entityType: "timing_timetable",
          entityId: timetableId,
          details: {
            organizationId: org.id,
            sourceKind: resolvedSourceKind,
            fairnessScore: fairnessReport.totalScore,
            slotCount: slotRows.length,
          },
        });

        const [savedRow] = await tx
          .select()
          .from(timingTimetables)
          .where(eq(timingTimetables.id, timetableId))
          .limit(1);

        return savedRow!;
      });

      return {
        timetable: formatTimetableView(created),
        fairnessReport,
        warnings: payload.warnings ?? [],
        detectedPeriods: payload.detectedPeriods ?? [],
      };
    }),

  listTimetables: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);

      const rows = await db
        .select()
        .from(timingTimetables)
        .where(eq(timingTimetables.organizationId, org.id))
        .orderBy(desc(timingTimetables.isActive), desc(timingTimetables.id));

      return rows.map(formatTimetableView);
    }),

  exportFairnessCertificatePdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        timetableId: z.number().int().positive().optional(),
        numeralMode: z.enum(["arabic_indic", "western"]).default("western"),
        themeId: z.string().trim().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const [tt] = input.timetableId
        ? await db
            .select()
            .from(timingTimetables)
            .where(
              and(
                eq(timingTimetables.id, input.timetableId),
                eq(timingTimetables.organizationId, org.id),
              ),
            )
            .limit(1)
        : await db
            .select()
            .from(timingTimetables)
            .where(
              and(
                eq(timingTimetables.organizationId, org.id),
                eq(timingTimetables.isActive, true),
              ),
            )
            .orderBy(desc(timingTimetables.id))
            .limit(1);

      if (!tt) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الجدول الدراسي المطلوب غير موجود أو لا ينتمي لهذه المدرسة.",
        });
      }

      let report = tt.fairnessReportJson;
      if (!report) {
        const slots = await db
          .select()
          .from(timingTimetableSlots)
          .where(eq(timingTimetableSlots.timetableId, tt.id));
        report = computeTimetableFairnessScore({
          slots: slots.map(s => ({
            dayOfWeek: s.dayOfWeek,
            periodIndex: s.periodIndex,
            teacherKey: s.teacherKey,
            teacherName: s.teacherName,
            classLabel: s.classLabel,
            subjectName: s.subjectName,
            roomLabel: s.roomLabel ?? undefined,
            stageKey: s.stageKey,
            durationPeriods: s.durationPeriods,
            isLocked: s.isLocked,
            isWaitingReserve: s.isWaitingReserve,
          })),
          daysPerWeek: tt.daysPerWeek,
          periodsPerDay: tt.periodsPerDay,
        });
      }

      const complexStages =
        Array.isArray(tt.complexStagesJson) && tt.complexStagesJson.length > 0
          ? tt.complexStagesJson
          : [tt.stageKey];

      const html = buildFairnessCertificatePdfHtml({
        schoolNameAr: org.name,
        timetableTitleAr: tt.titleAr,
        sourceKindLabelAr: IMPORT_SOURCE_LABELS_AR[tt.sourceKind],
        stageLabelAr: COMPLEX_STAGE_LABELS_AR[tt.stageKey],
        complexStagesLabelsAr: complexStages.map(s => COMPLEX_STAGE_LABELS_AR[s]),
        fairnessReport: report,
        issuedDateIso: getTodayRiyadhDateIso(),
        numeralMode: input.numeralMode,
        themeId: input.themeId,
      });

      const pdfBuffer = await renderHtmlToPdf(html, {
        embedOnlyFonts: true,
        format: "A4",
        printBackground: true,
        numeralMode: input.numeralMode,
        themeId: input.themeId ?? "diriyah-emerald",
      });

      return {
        pdfBase64: pdfBuffer.toString("base64"),
        filename: `sers-fairness-cert-${tt.id}-${sanitizeFilenameSegment(tt.stageKey)}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        fairnessScore: report.totalScore,
        gradeLabelAr: report.gradeLabelAr,
        html,
      };
    }),

  // ── 3. Bell Profiles, Saudi City Adhan (`KS-10`) & 3-Stage Complex (`KS-09`)
  listBellProfiles: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          dateIso: z.string().regex(ISO_DATE_RE).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);
      const dateIso = input?.dateIso ?? getTodayRiyadhDateIso();

      const rows = await db
        .select()
        .from(timingBellProfiles)
        .where(eq(timingBellProfiles.organizationId, org.id))
        .orderBy(desc(timingBellProfiles.isActive), desc(timingBellProfiles.id));

      return {
        profiles: rows.map(r => formatBellProfileView(r, dateIso)),
        saudiCities: SAUDI_CITIES_ADHAN,
        dateIso,
      };
    }),

  saveBellProfile: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        id: z.number().int().positive().optional(),
        nameAr: z.string().trim().min(2).max(160),
        mode: z.enum(BELL_SCHEDULE_MODES).default("winter"),
        stageKey: z.enum(COMPLEX_STAGE_KEYS).default("primary"),
        complexStagesEnabled: z.array(z.enum(COMPLEX_STAGE_KEYS)).optional(),
        cityId: z.string().trim().min(2).max(32).default("riyadh"),
        adhanEnabled: z.boolean().default(true),
        periods: z.array(bellPeriodItemSchema).optional(),
        isActive: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);
      const cityId = resolveSaudiCityId(input.cityId);
      const periods =
        input.periods && input.periods.length > 0
          ? input.periods
          : buildDefaultBellPeriods(input.mode, input.stageKey);
      const complexStages: ComplexStageKey[] =
        input.complexStagesEnabled && input.complexStagesEnabled.length > 0
          ? Array.from(new Set(input.complexStagesEnabled))
          : [input.stageKey];

      const saved = await db.transaction(async tx => {
        if (input.isActive) {
          await tx
            .update(timingBellProfiles)
            .set({ isActive: false })
            .where(eq(timingBellProfiles.organizationId, org.id));
        }

        if (input.id) {
          const [existing] = await tx
            .select()
            .from(timingBellProfiles)
            .where(
              and(
                eq(timingBellProfiles.id, input.id),
                eq(timingBellProfiles.organizationId, org.id),
              ),
            )
            .limit(1);

          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "ملف الجرس المطلوب غير موجود في هذه المدرسة.",
            });
          }

          await tx
            .update(timingBellProfiles)
            .set({
              nameAr: input.nameAr,
              mode: input.mode,
              stageKey: input.stageKey,
              complexStagesJson: complexStages,
              cityId,
              adhanEnabled: input.adhanEnabled,
              periodsJson: periods,
              isActive: input.isActive,
            })
            .where(eq(timingBellProfiles.id, existing.id));

          const [updated] = await tx
            .select()
            .from(timingBellProfiles)
            .where(eq(timingBellProfiles.id, existing.id))
            .limit(1);

          return updated!;
        }

        const [inserted] = await tx.insert(timingBellProfiles).values({
          organizationId: org.id,
          nameAr: input.nameAr,
          mode: input.mode,
          stageKey: input.stageKey,
          complexStagesJson: complexStages,
          cityId,
          adhanEnabled: input.adhanEnabled,
          periodsJson: periods,
          isActive: input.isActive,
          createdByUserId: ctx.user.id,
        });

        const [created] = await tx
          .select()
          .from(timingBellProfiles)
          .where(eq(timingBellProfiles.id, Number(inserted.insertId)))
          .limit(1);

        return created!;
      });

      return formatBellProfileView(saved, getTodayRiyadhDateIso());
    }),

  activateBellProfile: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        profileId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const activated = await db.transaction(async tx => {
        const [target] = await tx
          .select()
          .from(timingBellProfiles)
          .where(
            and(
              eq(timingBellProfiles.id, input.profileId),
              eq(timingBellProfiles.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!target) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "ملف الجرس المطلوب غير موجود في هذه المدرسة.",
          });
        }

        await tx
          .update(timingBellProfiles)
          .set({ isActive: false })
          .where(eq(timingBellProfiles.organizationId, org.id));

        await tx
          .update(timingBellProfiles)
          .set({ isActive: true })
          .where(eq(timingBellProfiles.id, target.id));

        const [updated] = await tx
          .select()
          .from(timingBellProfiles)
          .where(eq(timingBellProfiles.id, target.id))
          .limit(1);

        return updated!;
      });

      return formatBellProfileView(activated, getTodayRiyadhDateIso());
    }),

  // ── 4. 25-Period Global Waiting Solver + 3-Tier Escalation + Huduri CSV ───
  reportAbsenceAndSolveWaiting: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        dateIso: z.string().regex(ISO_DATE_RE),
        dayOfWeek: z.number().int().min(0).max(4).optional(),
        absences: z
          .array(
            z.object({
              teacherName: z.string().trim().min(2).max(160),
              teacherKey: z.string().trim().max(160).optional(),
              eventType: z.enum(ABSENCE_EVENT_TYPES).default("full_day_absence"),
              source: z.enum(ABSENCE_SOURCES).default("manual"),
              waitingReasonCode: z.enum(WAITING_REASON_CODES).default("other"),
              reasonAr: z.string().trim().max(240).optional(),
              effectiveFromTime: z.string().regex(HHMM_RE).optional(),
            }),
          )
          .min(1)
          .max(40),
        uncoveredSlotsOverride: z
          .array(
            z.object({
              periodIndex: z.number().int().min(1).max(12),
              classLabel: z.string().trim().min(1).max(80),
              subjectName: z.string().trim().min(1).max(120),
              absentTeacherName: z.string().trim().min(1).max(160),
              absentTeacherKey: z.string().trim().max(160).optional(),
              waitingReasonCode: z.enum(WAITING_REASON_CODES).optional(),
              waitingReasonAr: z.string().trim().max(240).optional(),
              stageKey: z.enum(COMPLEX_STAGE_KEYS).optional(),
            }),
          )
          .optional(),
        candidatesOverride: z
          .array(
            z.object({
              teacherKey: z.string().trim().min(1).max(160),
              teacherName: z.string().trim().min(1).max(160),
              subjectPrimaryAr: z.string().trim().max(120).optional(),
              roleKind: z
                .enum([
                  "teacher",
                  "activity_leader",
                  "lrc_librarian",
                  "lab_technician",
                  "counselor",
                  "admin_backup",
                  "vice_principal",
                ])
                .optional(),
              weeklyQuota: z.number().int().min(1).max(35).optional(),
              coreWeeklyPeriods: z.number().int().min(0).max(35).optional(),
              yearWaitingCount: z.number().int().min(0).default(0),
              todayBusyPeriods: z.array(z.number().int().min(1).max(12)).default([]),
              hasSupervisionToday: z.boolean().optional(),
              supervisionPeriods: z.array(z.number().int().min(1).max(12)).optional(),
              isAbsent: z.boolean().optional(),
              isMakmalVisiting: z.boolean().optional(),
              exemptFromWaiting: z.boolean().optional(),
              maxWaitingPerDay: z.number().int().min(1).max(6).optional(),
              maxConsecutiveHardCap: z.number().int().min(2).max(7).optional(),
              phoneNumber: z.string().trim().max(32).nullable().optional(),
            }),
          )
          .optional(),
        vicePrincipalNameAr: z.string().trim().max(160).optional(),
        includeFarisLeaveReminder: z.boolean().default(true),
        crisisMode: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);
      const dayOfWeek = input.dayOfWeek ?? getSaudiDayOfWeek(input.dateIso);

      return db.transaction(async tx => {
        const insertedAbsenceIds = new Map<string, number>();
        const absenceRecords: Array<typeof timingStaffAbsences.$inferSelect> = [];
        const absentMetaByKey = new Map<
          string,
          { teacherName: string; waitingReasonCode: WaitingReasonCode; reasonAr: string }
        >();

        // 1. Persist all reported staff absences
        for (const abs of input.absences) {
          const teacherKey = (
            abs.teacherKey ||
            normalizeArabicPersonName(abs.teacherName) ||
            abs.teacherName
          ).slice(0, 160);
          const reasonAr =
            abs.reasonAr?.trim() || WAITING_REASON_LABELS_AR[abs.waitingReasonCode];

          const [ins] = await tx.insert(timingStaffAbsences).values({
            organizationId: org.id,
            dateIso: input.dateIso,
            teacherKey,
            teacherName: abs.teacherName,
            eventType: abs.eventType,
            source: abs.source,
            waitingReasonCode: abs.waitingReasonCode,
            reasonAr,
            effectiveFromTime: abs.effectiveFromTime ?? null,
            affectedPeriodsJson: [],
            farisReminderSent: input.includeFarisLeaveReminder,
            recordedByUserId: ctx.user.id,
          });
          const absId = Number(ins.insertId);
          insertedAbsenceIds.set(teacherKey, absId);
          absentMetaByKey.set(teacherKey, {
            teacherName: abs.teacherName,
            waitingReasonCode: abs.waitingReasonCode,
            reasonAr,
          });
        }

        const absentKeysSet = new Set(Array.from(insertedAbsenceIds.keys()));

        // 2. Build candidate pool (timetable + duty rosters + daily/yearly loads)
        const { candidates, todaySlots, existingAssignments } =
          await buildWaitingCandidatePoolInTx(tx, {
            organizationId: org.id,
            dateIso: input.dateIso,
            dayOfWeek,
            absentTeacherKeys: absentKeysSet,
            extraCandidates: input.candidatesOverride,
          });

        const alreadyCoveredSlotKeys = new Set(
          existingAssignments.map(w => `${w.periodIndex}::${w.classLabel}`),
        );

        // 3. Determine uncovered periods
        let uncoveredSlots: UncoveredWaitingSlot[] = [];
        if (input.uncoveredSlotsOverride && input.uncoveredSlotsOverride.length > 0) {
          uncoveredSlots = input.uncoveredSlotsOverride.filter(
            s => !alreadyCoveredSlotKeys.has(`${s.periodIndex}::${s.classLabel}`),
          );
        } else {
          for (const slot of todaySlots) {
            if (slot.isWaitingReserve) continue;
            if (!absentKeysSet.has(slot.teacherKey)) continue;
            const dur = Math.min(4, Math.max(1, slot.durationPeriods ?? 1));
            const meta = absentMetaByKey.get(slot.teacherKey);
            for (let offset = 0; offset < dur; offset++) {
              const p = slot.periodIndex + offset;
              const key = `${p}::${slot.classLabel}`;
              if (alreadyCoveredSlotKeys.has(key)) continue;
              alreadyCoveredSlotKeys.add(key);
              uncoveredSlots.push({
                periodIndex: p,
                classLabel: slot.classLabel,
                subjectName: slot.subjectName,
                absentTeacherName: meta?.teacherName ?? slot.teacherName,
                absentTeacherKey: slot.teacherKey,
                waitingReasonCode: meta?.waitingReasonCode ?? "other",
                waitingReasonAr: meta?.reasonAr ?? WAITING_REASON_LABELS_AR.other,
                stageKey: slot.stageKey,
              });
            }
          }
        }

        // 4. Solve all uncovered periods globally in 1 deterministic pass (Tier 1 -> Tier 2 -> Tier 3)
        const solved = solveGlobalWaitingAssignments({
          schoolNameAr: org.name,
          dateIso: input.dateIso,
          uncoveredSlots,
          candidates,
          vicePrincipalNameAr: input.vicePrincipalNameAr,
          includeFarisLeaveReminder: input.includeFarisLeaveReminder,
          crisisMode: input.crisisMode,
        });

        // 5. Persist solved waiting assignments atomically
        const persistedIds: number[] = [];
        const periodsByAbsentKey = new Map<string, number[]>();

        for (const item of solved.assignments) {
          const absentKey = normalizeArabicPersonName(item.absentTeacherName) || item.absentTeacherName;
          const absenceId = insertedAbsenceIds.get(absentKey) ?? null;

          const pList = periodsByAbsentKey.get(absentKey) ?? [];
          pList.push(item.periodIndex);
          periodsByAbsentKey.set(absentKey, pList);

          try {
            const [ins] = await tx.insert(timingWaitingAssignments).values({
              organizationId: org.id,
              absenceId,
              dateIso: input.dateIso,
              periodIndex: item.periodIndex,
              classLabel: item.classLabel.slice(0, 80),
              subjectName: item.subjectName.slice(0, 120),
              absentTeacherKey: absentKey.slice(0, 160),
              absentTeacherName: item.absentTeacherName.slice(0, 160),
              assignedTeacherKey: item.assignedTeacherKey.slice(0, 160),
              assignedTeacherName: item.assignedTeacherName.slice(0, 160),
              escalationTier: item.escalationTier,
              escalationNoteAr: item.escalationNoteAr.slice(0, 280),
              mergedWithClassLabel: item.mergedWithClassLabel
                ? item.mergedWithClassLabel.slice(0, 80)
                : null,
              waitingReasonCode: item.waitingReasonCode,
              waitingReasonAr: item.waitingReasonAr.slice(0, 240),
              fairnessCostMilli: Math.round(item.costBreakdown.totalCost * 1000),
              costBreakdownJson: item.costBreakdown,
              status: "assigned",
              whatsappSlipText: item.whatsappSlipText,
              farisReminderIncluded: input.includeFarisLeaveReminder,
              assignedByUserId: ctx.user.id,
            });
            persistedIds.push(Number(ins.insertId));
          } catch (err) {
            if (isMysqlDuplicateError(err)) {
              throw new TRPCError({
                code: "CONFLICT",
                message: `${WAITING_SLOT_ALREADY_ASSIGNED_CODE}: تم إسناد حصة الانتظار (${item.classLabel} — الحصة ${item.periodIndex}) مسبقاً.`,
              });
            }
            throw err;
          }
        }

        // Update cascadeProcessedAt + affectedPeriodsJson on inserted absences
        const now = new Date();
        for (const [tKey, absId] of Array.from(insertedAbsenceIds.entries())) {
          const affected = Array.from(new Set(periodsByAbsentKey.get(tKey) ?? [])).sort(
            (a, b) => a - b,
          );
          await tx
            .update(timingStaffAbsences)
            .set({
              affectedPeriodsJson: affected,
              cascadeProcessedAt: now,
            })
            .where(eq(timingStaffAbsences.id, absId));
          const [row] = await tx
            .select()
            .from(timingStaffAbsences)
            .where(eq(timingStaffAbsences.id, absId))
            .limit(1);
          if (row) absenceRecords.push(row);
        }

        const persistedRows =
          persistedIds.length > 0
            ? await tx
                .select()
                .from(timingWaitingAssignments)
                .where(inArray(timingWaitingAssignments.id, persistedIds))
                .orderBy(
                  asc(timingWaitingAssignments.periodIndex),
                  asc(timingWaitingAssignments.classLabel),
                )
            : [];

        await writeTimingAuditLogInTx(tx, {
          userId: ctx.user.id,
          action: "timing.waiting.solve_batch",
          entityType: "timing_waiting_assignments",
          details: {
            organizationId: org.id,
            dateIso: input.dateIso,
            absencesCount: absenceRecords.length,
            summary: solved.summary,
          },
        });

        return {
          absences: absenceRecords.map(a => ({
            id: a.id,
            dateIso: a.dateIso,
            teacherKey: a.teacherKey,
            teacherName: a.teacherName,
            eventType: a.eventType,
            source: a.source,
            waitingReasonCode: a.waitingReasonCode,
            reasonAr: a.reasonAr ?? WAITING_REASON_LABELS_AR[a.waitingReasonCode],
            effectiveFromTime: a.effectiveFromTime,
            farisReminderNotified: a.farisReminderSent,
            affectedPeriods: a.affectedPeriodsJson ?? [],
            affectedPeriodsCount: (a.affectedPeriodsJson ?? []).length,
          })),
          persistedAssignments: persistedRows.map(formatWaitingAssignmentView),
          summary: solved.summary,
          warningsAr: solved.warningsAr,
          farisLeaveReminderAr: input.includeFarisLeaveReminder
            ? "تذكير نظام فارس (KS-10): يُرجى التأكد من توثيق الإجازة أو الاستئذان في نظام فارس واعتماد إسناد حصص الانتظار."
            : null,
        };
      });
    }),

  importHuduriAbsencesCsv: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        dateIso: z.string().regex(ISO_DATE_RE).optional(),
        csvText: z.string().trim().min(5).max(500_000),
        autoSolveWaiting: z.boolean().default(true),
        vicePrincipalNameAr: z.string().trim().max(160).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);
      const defaultDateIso = input.dateIso ?? getTodayRiyadhDateIso();

      let parsed;
      try {
        parsed = parseHuduriAbsenceCsv(input.csvText, defaultDateIso);
      } catch (err) {
        if (err instanceof TimingImportError) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `${err.code}: ${err.message}`,
            cause: err,
          });
        }
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            err instanceof Error
              ? `تعذّر قراءة ملف غياب حضوري/نور/فارس CSV: ${err.message}`
              : "تعذّر قراءة ملف غياب حضوري/نور/فارس CSV.",
        });
      }
      if (parsed.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لم يتم العثور على صفوف غياب صالحة في ملف حضوري/نور/فارس CSV.",
        });
      }

      const targetDateIso = parsed[0]!.dateIso;
      const dayOfWeek = getSaudiDayOfWeek(targetDateIso);

      return db.transaction(async tx => {
        const insertedIds = new Map<string, number>();
        const absentMetaByKey = new Map<
          string,
          { teacherName: string; waitingReasonCode: WaitingReasonCode; reasonAr: string }
        >();

        for (const row of parsed) {
          const [ins] = await tx.insert(timingStaffAbsences).values({
            organizationId: org.id,
            dateIso: row.dateIso,
            teacherKey: row.teacherKey.slice(0, 160),
            teacherName: row.teacherName.slice(0, 160),
            eventType: row.eventType,
            source: row.source,
            waitingReasonCode: row.waitingReasonCode,
            reasonAr: row.reasonAr.slice(0, 240),
            effectiveFromTime: row.effectiveFromTime,
            affectedPeriodsJson: [],
            farisReminderSent: true,
            recordedByUserId: ctx.user.id,
          });
          insertedIds.set(row.teacherKey, Number(ins.insertId));
          absentMetaByKey.set(row.teacherKey, {
            teacherName: row.teacherName,
            waitingReasonCode: row.waitingReasonCode,
            reasonAr: row.reasonAr,
          });
        }

        const persistedAssignmentIds: number[] = [];
        let summary = {
          totalUncovered: 0,
          coveredCount: 0,
          tier1Count: 0,
          tier2Count: 0,
          tier3Count: 0,
          maxAssignedToSingleTeacher: 0,
          averageFairnessCost: 0,
        };
        let warningsAr: string[] = [];

        if (input.autoSolveWaiting) {
          const absentKeys = new Set(Array.from(insertedIds.keys()));
          const { candidates, todaySlots, existingAssignments } =
            await buildWaitingCandidatePoolInTx(tx, {
              organizationId: org.id,
              dateIso: targetDateIso,
              dayOfWeek,
              absentTeacherKeys: absentKeys,
            });

          const coveredKeys = new Set(
            existingAssignments.map(w => `${w.periodIndex}::${w.classLabel}`),
          );
          const uncovered: UncoveredWaitingSlot[] = [];
          for (const slot of todaySlots) {
            if (slot.isWaitingReserve || !absentKeys.has(slot.teacherKey)) continue;
            const meta = absentMetaByKey.get(slot.teacherKey);
            const key = `${slot.periodIndex}::${slot.classLabel}`;
            if (coveredKeys.has(key)) continue;
            coveredKeys.add(key);
            uncovered.push({
              periodIndex: slot.periodIndex,
              classLabel: slot.classLabel,
              subjectName: slot.subjectName,
              absentTeacherName: meta?.teacherName ?? slot.teacherName,
              absentTeacherKey: slot.teacherKey,
              waitingReasonCode: meta?.waitingReasonCode ?? "other",
              waitingReasonAr: meta?.reasonAr ?? WAITING_REASON_LABELS_AR.other,
              stageKey: slot.stageKey,
            });
          }

          if (uncovered.length > 0) {
            const solved = solveGlobalWaitingAssignments({
              schoolNameAr: org.name,
              dateIso: targetDateIso,
              uncoveredSlots: uncovered,
              candidates,
              vicePrincipalNameAr: input.vicePrincipalNameAr,
              includeFarisLeaveReminder: true,
            });
            summary = solved.summary;
            warningsAr = solved.warningsAr;

            for (const item of solved.assignments) {
              const absentKey =
                normalizeArabicPersonName(item.absentTeacherName) || item.absentTeacherName;
              try {
                const [ins] = await tx.insert(timingWaitingAssignments).values({
                  organizationId: org.id,
                  absenceId: insertedIds.get(absentKey) ?? null,
                  dateIso: targetDateIso,
                  periodIndex: item.periodIndex,
                  classLabel: item.classLabel.slice(0, 80),
                  subjectName: item.subjectName.slice(0, 120),
                  absentTeacherKey: absentKey.slice(0, 160),
                  absentTeacherName: item.absentTeacherName.slice(0, 160),
                  assignedTeacherKey: item.assignedTeacherKey.slice(0, 160),
                  assignedTeacherName: item.assignedTeacherName.slice(0, 160),
                  escalationTier: item.escalationTier,
                  escalationNoteAr: item.escalationNoteAr.slice(0, 280),
                  mergedWithClassLabel: item.mergedWithClassLabel ?? null,
                  waitingReasonCode: item.waitingReasonCode,
                  waitingReasonAr: item.waitingReasonAr.slice(0, 240),
                  fairnessCostMilli: Math.round(item.costBreakdown.totalCost * 1000),
                  costBreakdownJson: item.costBreakdown,
                  status: "assigned",
                  whatsappSlipText: item.whatsappSlipText,
                  farisReminderIncluded: true,
                  assignedByUserId: ctx.user.id,
                });
                persistedAssignmentIds.push(Number(ins.insertId));
              } catch (err) {
                if (!isMysqlDuplicateError(err)) throw err;
              }
            }
          }
        }

        const persistedRows =
          persistedAssignmentIds.length > 0
            ? await tx
                .select()
                .from(timingWaitingAssignments)
                .where(inArray(timingWaitingAssignments.id, persistedAssignmentIds))
            : [];

        return {
          parsedCount: parsed.length,
          dateIso: targetDateIso,
          importedAbsences: parsed,
          persistedAssignments: persistedRows.map(formatWaitingAssignmentView),
          summary,
          warningsAr,
        };
      });
    }),

  listWaitingBoard: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          dateIso: z.string().regex(ISO_DATE_RE).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);
      const dateIso = input?.dateIso ?? getTodayRiyadhDateIso();

      const assignments = await db
        .select()
        .from(timingWaitingAssignments)
        .where(
          and(
            eq(timingWaitingAssignments.organizationId, org.id),
            eq(timingWaitingAssignments.dateIso, dateIso),
          ),
        )
        .orderBy(
          asc(timingWaitingAssignments.periodIndex),
          asc(timingWaitingAssignments.classLabel),
        );

      const absences = await db
        .select()
        .from(timingStaffAbsences)
        .where(
          and(
            eq(timingStaffAbsences.organizationId, org.id),
            eq(timingStaffAbsences.dateIso, dateIso),
          ),
        )
        .orderBy(desc(timingStaffAbsences.id));

      return {
        dateIso,
        assignments: assignments.map(formatWaitingAssignmentView),
        absences: absences.map(a => ({
          id: a.id,
          dateIso: a.dateIso,
          teacherKey: a.teacherKey,
          teacherName: a.teacherName,
          eventType: a.eventType,
          source: a.source,
          effectiveFromTime: a.effectiveFromTime,
          waitingReasonCode: a.waitingReasonCode,
          reasonAr: a.reasonAr ?? WAITING_REASON_LABELS_AR[a.waitingReasonCode],
          farisReminderNotified: a.farisReminderSent,
          affectedPeriods: a.affectedPeriodsJson ?? [],
          affectedPeriodsCount: (a.affectedPeriodsJson ?? []).length,
        })),
        summary: {
          total: assignments.length,
          tier1Count: assignments.filter(a => a.escalationTier === "tier1_free_teacher").length,
          tier2Count: assignments.filter(a => a.escalationTier === "tier2_activity_admin_backup").length,
          tier3Count: assignments.filter(a => a.escalationTier === "tier3_class_merge_vp").length,
          reassignedAfterExitCount: assignments.filter(a => a.status === "reassigned_after_exit").length,
        },
      };
    }),

  // ── 5. 9:00 AM Early-Exit Permission Auto-Cascade ─────────────────────────
  recordEarlyExitPermission: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        dateIso: z.string().regex(ISO_DATE_RE),
        teacherName: z.string().trim().min(2).max(160),
        teacherKey: z.string().trim().max(160).optional(),
        effectiveFromTime: z.string().regex(HHMM_RE), // e.g. "09:00"
        reasonAr: z.string().trim().max(240).optional(),
        dayOfWeek: z.number().int().min(0).max(4).optional(),
        vicePrincipalNameAr: z.string().trim().max(160).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);
      const dayOfWeek = input.dayOfWeek ?? getSaudiDayOfWeek(input.dateIso);
      const exitingKey = (
        input.teacherKey ||
        normalizeArabicPersonName(input.teacherName) ||
        input.teacherName
      ).slice(0, 160);
      const reasonAr =
        input.reasonAr?.trim() ||
        `استئذان خروج مبكر اعتباراً من الساعة ${input.effectiveFromTime}`;

      return db.transaction(async tx => {
        // 1. Resolve affected periods from active bell profile where period.endTime > effectiveFromTime
        const [activeBell] = await tx
          .select()
          .from(timingBellProfiles)
          .where(
            and(
              eq(timingBellProfiles.organizationId, org.id),
              eq(timingBellProfiles.isActive, true),
            ),
          )
          .orderBy(desc(timingBellProfiles.id))
          .limit(1);

        const periods: BellPeriodItem[] =
          activeBell && Array.isArray(activeBell.periodsJson) && activeBell.periodsJson.length > 0
            ? activeBell.periodsJson
            : buildDefaultBellPeriods("winter", "primary");

        const affectedPeriods = resolveAffectedPeriodsAfterExit(
          periods,
          input.effectiveFromTime,
        );
        const affectedSet = new Set(affectedPeriods);

        // 2. Persist the early-exit permission event
        const [insAbsence] = await tx.insert(timingStaffAbsences).values({
          organizationId: org.id,
          dateIso: input.dateIso,
          teacherKey: exitingKey,
          teacherName: input.teacherName,
          eventType: "early_exit_permission",
          source: "manual",
          waitingReasonCode: "early_exit",
          reasonAr,
          effectiveFromTime: input.effectiveFromTime,
          affectedPeriodsJson: affectedPeriods,
          farisReminderSent: true,
          recordedByUserId: ctx.user.id,
        });
        const absenceId = Number(insAbsence.insertId);

        // 3. Build replacement candidate pool STRICTLY excluding the exiting teacher
        const { candidates, todaySlots, existingAssignments } =
          await buildWaitingCandidatePoolInTx(tx, {
            organizationId: org.id,
            dateIso: input.dateIso,
            dayOfWeek,
            absentTeacherKeys: new Set([exitingKey]),
            excludeTeacherKeys: new Set([exitingKey]),
          });

        // 4. Identify ALL existing active/accepted waiting slots currently assigned to the exiting teacher
        const impactedWaitings = existingAssignments.filter(
          w =>
            w.assignedTeacherKey === exitingKey &&
            affectedSet.has(w.periodIndex) &&
            (w.status === "assigned" || w.status === "accepted"),
        );

        const impactedWaitingByKey = new Map<string, TimingWaitingAssignment>();
        const slotsToSolve: UncoveredWaitingSlot[] = [];

        for (const w of impactedWaitings) {
          const slotKey = `${w.periodIndex}::${w.classLabel}`;
          impactedWaitingByKey.set(slotKey, w);
          slotsToSolve.push({
            periodIndex: w.periodIndex,
            classLabel: w.classLabel,
            subjectName: w.subjectName,
            absentTeacherName: w.absentTeacherName,
            absentTeacherKey: w.absentTeacherKey ?? undefined,
            waitingReasonCode: "early_exit",
            waitingReasonAr: `إعادة إسناد تلقائية بعد استئذان (${input.teacherName}) الساعة ${input.effectiveFromTime}`,
          });
        }

        // Also cover the exiting teacher's OWN core timetable classes after effectiveFromTime!
        const existingSlotKeys = new Set(
          existingAssignments.map(w => `${w.periodIndex}::${w.classLabel}`),
        );
        for (const s of todaySlots) {
          if (s.isWaitingReserve) continue;
          if (s.teacherKey !== exitingKey) continue;
          const dur = Math.min(4, Math.max(1, s.durationPeriods ?? 1));
          for (let offset = 0; offset < dur; offset++) {
            const p = s.periodIndex + offset;
            if (!affectedSet.has(p)) continue;
            const slotKey = `${p}::${s.classLabel}`;
            if (existingSlotKeys.has(slotKey)) continue;
            existingSlotKeys.add(slotKey);
            slotsToSolve.push({
              periodIndex: p,
              classLabel: s.classLabel,
              subjectName: s.subjectName,
              absentTeacherName: input.teacherName,
              absentTeacherKey: exitingKey,
              waitingReasonCode: "early_exit",
              waitingReasonAr: reasonAr,
              stageKey: s.stageKey,
            });
          }
        }

        // 5. Solve all impacted + own slots globally so NO class sits empty!
        const solved = solveGlobalWaitingAssignments({
          schoolNameAr: org.name,
          dateIso: input.dateIso,
          uncoveredSlots: slotsToSolve,
          candidates,
          vicePrincipalNameAr: input.vicePrincipalNameAr,
          includeFarisLeaveReminder: true,
        });

        const now = new Date();
        const nowIso = now.toISOString();
        const reassignedIds: number[] = [];
        const newOwnSlotIds: number[] = [];

        for (const item of solved.assignments) {
          const slotKey = `${item.periodIndex}::${item.classLabel}`;
          const existingWaiting = impactedWaitingByKey.get(slotKey);

          if (existingWaiting) {
            const history: WaitingReassignmentAuditEntry[] = [
              ...(existingWaiting.reassignmentHistoryJson ?? []),
              {
                fromTeacherName: existingWaiting.assignedTeacherName,
                toTeacherName: item.assignedTeacherName,
                reasonAr: `استئذان خروج مبكر (${input.effectiveFromTime}) — ${reasonAr}`,
                reassignedAtIso: nowIso,
              },
            ];

            await tx
              .update(timingWaitingAssignments)
              .set({
                previousAssignedTeacherKey: existingWaiting.assignedTeacherKey,
                previousAssignedTeacherName: existingWaiting.assignedTeacherName,
                assignedTeacherKey: item.assignedTeacherKey.slice(0, 160),
                assignedTeacherName: item.assignedTeacherName.slice(0, 160),
                escalationTier: item.escalationTier,
                escalationNoteAr: item.escalationNoteAr.slice(0, 280),
                mergedWithClassLabel: item.mergedWithClassLabel ?? null,
                waitingReasonCode: "early_exit",
                waitingReasonAr: item.waitingReasonAr.slice(0, 240),
                fairnessCostMilli: Math.round(item.costBreakdown.totalCost * 1000),
                costBreakdownJson: item.costBreakdown,
                status: "reassigned_after_exit",
                whatsappSlipText: item.whatsappSlipText,
                farisReminderIncluded: true,
                reassignmentHistoryJson: history,
                reassignedAt: now,
              })
              .where(eq(timingWaitingAssignments.id, existingWaiting.id));

            reassignedIds.push(existingWaiting.id);
          } else {
            try {
              const [ins] = await tx.insert(timingWaitingAssignments).values({
                organizationId: org.id,
                absenceId,
                dateIso: input.dateIso,
                periodIndex: item.periodIndex,
                classLabel: item.classLabel.slice(0, 80),
                subjectName: item.subjectName.slice(0, 120),
                absentTeacherKey: exitingKey,
                absentTeacherName: input.teacherName.slice(0, 160),
                assignedTeacherKey: item.assignedTeacherKey.slice(0, 160),
                assignedTeacherName: item.assignedTeacherName.slice(0, 160),
                escalationTier: item.escalationTier,
                escalationNoteAr: item.escalationNoteAr.slice(0, 280),
                mergedWithClassLabel: item.mergedWithClassLabel ?? null,
                waitingReasonCode: "early_exit",
                waitingReasonAr: reasonAr.slice(0, 240),
                fairnessCostMilli: Math.round(item.costBreakdown.totalCost * 1000),
                costBreakdownJson: item.costBreakdown,
                status: "assigned",
                whatsappSlipText: item.whatsappSlipText,
                farisReminderIncluded: true,
                assignedByUserId: ctx.user.id,
              });
              newOwnSlotIds.push(Number(ins.insertId));
            } catch (err) {
              if (isMysqlDuplicateError(err) || isMysqlDeadlockError(err)) {
                throw new TRPCError({
                  code: "CONFLICT",
                  message: `${WAITING_SLOT_ALREADY_ASSIGNED_CODE}: تم إسناد حصة الانتظار (${item.classLabel} — الحصة ${item.periodIndex}) قبل لحظات.`,
                });
              }
              throw err;
            }
          }
        }

        await tx
          .update(timingStaffAbsences)
          .set({ cascadeProcessedAt: now })
          .where(eq(timingStaffAbsences.id, absenceId));

        const reassignedRows =
          reassignedIds.length > 0
            ? await tx
                .select()
                .from(timingWaitingAssignments)
                .where(inArray(timingWaitingAssignments.id, reassignedIds))
            : [];

        const newOwnRows =
          newOwnSlotIds.length > 0
            ? await tx
                .select()
                .from(timingWaitingAssignments)
                .where(inArray(timingWaitingAssignments.id, newOwnSlotIds))
            : [];

        await writeTimingAuditLogInTx(tx, {
          userId: ctx.user.id,
          action: "timing.early_exit.cascade",
          entityType: "timing_staff_absences",
          entityId: absenceId,
          details: {
            organizationId: org.id,
            dateIso: input.dateIso,
            effectiveFromTime: input.effectiveFromTime,
            affectedPeriods,
            reassignedWaitingCount: reassignedRows.length,
            newlyCoveredOwnSlotsCount: newOwnRows.length,
          },
        });

        return {
          absenceId,
          dateIso: input.dateIso,
          teacherName: input.teacherName,
          effectiveFromTime: input.effectiveFromTime,
          affectedPeriods,
          reassignedWaitingSlots: reassignedRows.map(formatWaitingAssignmentView),
          newlyCoveredOwnSlots: newOwnRows.map(formatWaitingAssignmentView),
          summary: solved.summary,
          warningsAr: solved.warningsAr,
        };
      });
    }),

  // ── 6. Atomic Two-VP Concurrency Race Lock (`LOG-15`) ─────────────────────
  assignWaitingSlot: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        dateIso: z.string().regex(ISO_DATE_RE),
        periodIndex: z.number().int().min(1).max(12),
        classLabel: z.string().trim().min(1).max(80),
        subjectName: z.string().trim().min(1).max(120),
        absentTeacherName: z.string().trim().min(1).max(160),
        absentTeacherKey: z.string().trim().max(160).optional(),
        assignedTeacherName: z.string().trim().min(1).max(160),
        assignedTeacherKey: z.string().trim().max(160).optional(),
        escalationTier: z.enum(WAITING_ESCALATION_TIERS).default("tier1_free_teacher"),
        waitingReasonCode: z.enum(WAITING_REASON_CODES).default("other"),
        waitingReasonAr: z.string().trim().max(240).optional(),
        status: z.enum(["assigned", "accepted"]).default("assigned"),
        absenceId: z.number().int().positive().nullable().optional(),
        includeFarisLeaveReminder: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const absentKey = (
        input.absentTeacherKey ||
        normalizeArabicPersonName(input.absentTeacherName) ||
        input.absentTeacherName
      ).slice(0, 160);
      const assignedKey = (
        input.assignedTeacherKey ||
        normalizeArabicPersonName(input.assignedTeacherName) ||
        input.assignedTeacherName
      ).slice(0, 160);
      const reasonAr =
        input.waitingReasonAr?.trim() || WAITING_REASON_LABELS_AR[input.waitingReasonCode];
      const whatsappSlipText = formatWaitingWhatsAppSlip({
        schoolNameAr: org.name,
        dateIso: input.dateIso,
        periodIndex: input.periodIndex,
        classLabel: input.classLabel,
        subjectName: input.subjectName,
        absentTeacherName: input.absentTeacherName,
        assignedTeacherName: input.assignedTeacherName,
        waitingReasonCode: input.waitingReasonCode,
        waitingReasonAr: reasonAr,
        escalationTier: input.escalationTier,
        includeFarisLeaveReminder: input.includeFarisLeaveReminder,
      });

      try {
        const created = await db.transaction(async tx => {
          if (input.absenceId != null) {
            const [absenceRow] = await tx
              .select({ id: timingStaffAbsences.id })
              .from(timingStaffAbsences)
              .where(
                and(
                  eq(timingStaffAbsences.id, input.absenceId),
                  eq(timingStaffAbsences.organizationId, org.id),
                ),
              )
              .limit(1);

            if (!absenceRow) {
              throw new TRPCError({
                code: "NOT_FOUND",
                message: "سجل الغياب المرتبط غير موجود في هذه المدرسة.",
              });
            }
          }

          // Direct atomic INSERT relying on InnoDB UNIQUE(organizationId, dateIso, periodIndex, classLabel).
          // Under concurrent Two-VP Promise.all execution, InnoDB guarantees exactly 1 winner & 1 ER_DUP_ENTRY!
          const [inserted] = await tx.insert(timingWaitingAssignments).values({
            organizationId: org.id,
            absenceId: input.absenceId ?? null,
            dateIso: input.dateIso,
            periodIndex: input.periodIndex,
            classLabel: input.classLabel,
            subjectName: input.subjectName,
            absentTeacherKey: absentKey,
            absentTeacherName: input.absentTeacherName,
            assignedTeacherKey: assignedKey,
            assignedTeacherName: input.assignedTeacherName,
            escalationTier: input.escalationTier,
            escalationNoteAr: WAITING_ESCALATION_TIER_LABELS_AR[input.escalationTier],
            waitingReasonCode: input.waitingReasonCode,
            waitingReasonAr: reasonAr,
            fairnessCostMilli: 0,
            status: input.status,
            whatsappSlipText,
            farisReminderIncluded: input.includeFarisLeaveReminder,
            assignedByUserId: ctx.user.id,
          });

          const [row] = await tx
            .select()
            .from(timingWaitingAssignments)
            .where(eq(timingWaitingAssignments.id, Number(inserted.insertId)))
            .limit(1);

          return row!;
        });

        return formatWaitingAssignmentView(created);
      } catch (error) {
        if (isMysqlDuplicateError(error) || isMysqlDeadlockError(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${WAITING_SLOT_ALREADY_ASSIGNED_CODE}: تم إسناد حصة الانتظار (${input.classLabel} — الحصة ${input.periodIndex}) قبل لحظات بواسطة وكيل آخر.`,
          });
        }
        throw error;
      }
    }),

  updateWaitingStatus: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        assignmentId: z.number().int().positive(),
        status: z.enum(WAITING_ASSIGNMENT_STATUSES),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const [existing] = await db
        .select()
        .from(timingWaitingAssignments)
        .where(
          and(
            eq(timingWaitingAssignments.id, input.assignmentId),
            eq(timingWaitingAssignments.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "سجل الانتظار المطلوب غير موجود في هذه المدرسة.",
        });
      }

      await db
        .update(timingWaitingAssignments)
        .set({ status: input.status })
        .where(eq(timingWaitingAssignments.id, existing.id));

      const [updated] = await db
        .select()
        .from(timingWaitingAssignments)
        .where(eq(timingWaitingAssignments.id, existing.id))
        .limit(1);

      return formatWaitingAssignmentView(updated!);
    }),

  // ── 7. Offline-Ready Kiosk (`/kiosk/:token`) & `SAFE-DRILL` Override ──────
  createOrRotateKiosk: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        kioskId: z.number().int().positive().optional(),
        displayNameAr: z.string().trim().min(2).max(160),
        bellProfileId: z.number().int().positive().nullable().optional(),
        complexStagesEnabled: z.array(z.enum(COMPLEX_STAGE_KEYS)).optional(),
        tickerMessagesAr: z.array(z.string().trim().min(1).max(240)).max(20).optional(),
        rotateToken: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      // Verify bellProfileId belongs to the same org if specified
      if (input.bellProfileId) {
        const [bell] = await db
          .select({ id: timingBellProfiles.id })
          .from(timingBellProfiles)
          .where(
            and(
              eq(timingBellProfiles.id, input.bellProfileId),
              eq(timingBellProfiles.organizationId, org.id),
            ),
          )
          .limit(1);
        if (!bell) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "ملف الجرس المحدد غير موجود في هذه المدرسة.",
          });
        }
      }

      const defaultTicker = [
        `أهلاً بكم في ${org.name} — يوم دراسي موفق ومثمر بإذن الله.`,
        "يُرجى الالتزام بمواعيد الحصص والمناوبة اليومية وفق الجدول المعتمد.",
      ];

      if (input.kioskId) {
        const [existing] = await db
          .select()
          .from(timingKioskDisplays)
          .where(
            and(
              eq(timingKioskDisplays.id, input.kioskId),
              eq(timingKioskDisplays.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "شاشة العرض المطلوبة غير موجودة في هذه المدرسة.",
          });
        }

        const nextToken = input.rotateToken
          ? generateSecureToken("ksk")
          : existing.kioskToken;

        await db
          .update(timingKioskDisplays)
          .set({
            displayNameAr: input.displayNameAr,
            kioskToken: nextToken,
            bellProfileId:
              input.bellProfileId !== undefined
                ? input.bellProfileId
                : existing.bellProfileId,
            complexStagesJson:
              input.complexStagesEnabled ?? existing.complexStagesJson ?? ["primary"],
            tickerMessagesJson:
              input.tickerMessagesAr ?? existing.tickerMessagesJson ?? defaultTicker,
            isActive: true,
          })
          .where(eq(timingKioskDisplays.id, existing.id));

        const [updated] = await db
          .select()
          .from(timingKioskDisplays)
          .where(eq(timingKioskDisplays.id, existing.id))
          .limit(1);

        return {
          id: updated!.id,
          displayNameAr: updated!.displayNameAr,
          token: updated!.kioskToken,
          kioskPath: `/kiosk/${updated!.kioskToken}`,
          isActive: updated!.isActive,
          complexStagesEnabled: updated!.complexStagesJson ?? ["primary"],
          tickerMessagesAr: updated!.tickerMessagesJson ?? [],
          lastSeenAtIso: updated!.lastSyncedAt ? updated!.lastSyncedAt.toISOString() : null,
        };
      }

      const kioskToken = generateSecureToken("ksk");
      const [inserted] = await db.insert(timingKioskDisplays).values({
        organizationId: org.id,
        displayNameAr: input.displayNameAr,
        kioskToken,
        bellProfileId: input.bellProfileId ?? null,
        complexStagesJson: input.complexStagesEnabled ?? ["primary"],
        tickerMessagesJson: input.tickerMessagesAr ?? defaultTicker,
        isActive: true,
        createdByUserId: ctx.user.id,
      });

      const [created] = await db
        .select()
        .from(timingKioskDisplays)
        .where(eq(timingKioskDisplays.id, Number(inserted.insertId)))
        .limit(1);

      return {
        id: created!.id,
        displayNameAr: created!.displayNameAr,
        token: created!.kioskToken,
        kioskPath: `/kiosk/${created!.kioskToken}`,
        isActive: created!.isActive,
        complexStagesEnabled: created!.complexStagesJson ?? ["primary"],
        tickerMessagesAr: created!.tickerMessagesJson ?? [],
        lastSeenAtIso: null,
      };
    }),

  listKiosks: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);

      const rows = await db
        .select()
        .from(timingKioskDisplays)
        .where(eq(timingKioskDisplays.organizationId, org.id))
        .orderBy(desc(timingKioskDisplays.id));

      return rows.map(r => ({
        id: r.id,
        displayNameAr: r.displayNameAr,
        token: r.kioskToken,
        kioskPath: `/kiosk/${r.kioskToken}`,
        isActive: r.isActive,
        bellProfileId: r.bellProfileId,
        complexStagesEnabled: r.complexStagesJson ?? ["primary"],
        tickerMessagesAr: r.tickerMessagesJson ?? [],
        lastSeenAtIso: r.lastSyncedAt ? r.lastSyncedAt.toISOString() : null,
      }));
    }),

  getPublicKioskSnapshot: publicProcedure
    .input(
      z.object({
        token: z.string().trim().min(6).max(128),
        dateIso: z.string().regex(ISO_DATE_RE).optional(),
      }),
    )
    .query(async ({ ctx, input }): Promise<PublicKioskSnapshot> => {
      const ip = getClientIp(ctx);
      if (!kioskPublicLimiter.allow(ip, input.token)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح لطلبات شاشة العرض. يُرجى المحاولة بعد قليل.",
        });
      }

      const db = await requireDb();
      const [kiosk] = await db
        .select()
        .from(timingKioskDisplays)
        .where(
          and(
            eq(timingKioskDisplays.kioskToken, input.token),
            eq(timingKioskDisplays.isActive, true),
          ),
        )
        .limit(1);

      if (!kiosk) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رمز شاشة العرض غير صالح أو غير نشط.",
        });
      }

      const [org] = await db
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, kiosk.organizationId))
        .limit(1);

      const dateIso = input.dateIso ?? getTodayRiyadhDateIso();
      const dayOfWeek = getSaudiDayOfWeek(dateIso);

      // Resolve linked or active bell profile
      const [bellRow] = kiosk.bellProfileId
        ? await db
            .select()
            .from(timingBellProfiles)
            .where(
              and(
                eq(timingBellProfiles.id, kiosk.bellProfileId),
                eq(timingBellProfiles.organizationId, kiosk.organizationId),
              ),
            )
            .limit(1)
        : await db
            .select()
            .from(timingBellProfiles)
            .where(
              and(
                eq(timingBellProfiles.organizationId, kiosk.organizationId),
                eq(timingBellProfiles.isActive, true),
              ),
            )
            .orderBy(desc(timingBellProfiles.id))
            .limit(1);

      const bellMode: BellScheduleMode = bellRow?.mode ?? "winter";
      const bellStage: ComplexStageKey = bellRow?.stageKey ?? "primary";
      const bellCityId = resolveSaudiCityId(bellRow?.cityId);
      const bellPeriods: BellPeriodItem[] =
        bellRow && Array.isArray(bellRow.periodsJson) && bellRow.periodsJson.length > 0
          ? bellRow.periodsJson
          : buildDefaultBellPeriods(bellMode, bellStage);

      const adhan = computeSaudiCityPrayerTimes(bellCityId, dateIso);

      // Today's waiting board — strictly ZERO sensitive PII (no phone, email, nationalId, absence notes, Iqama)
      const waitings = await db
        .select({
          periodIndex: timingWaitingAssignments.periodIndex,
          classLabel: timingWaitingAssignments.classLabel,
          subjectName: timingWaitingAssignments.subjectName,
          assignedTeacherName: timingWaitingAssignments.assignedTeacherName,
          absentTeacherName: timingWaitingAssignments.absentTeacherName,
          escalationTier: timingWaitingAssignments.escalationTier,
          status: timingWaitingAssignments.status,
        })
        .from(timingWaitingAssignments)
        .where(
          and(
            eq(timingWaitingAssignments.organizationId, kiosk.organizationId),
            eq(timingWaitingAssignments.dateIso, dateIso),
            ne(timingWaitingAssignments.status, "cancelled"),
          ),
        )
        .orderBy(
          asc(timingWaitingAssignments.periodIndex),
          asc(timingWaitingAssignments.classLabel),
        );

      const waitingBoard: KioskWaitingBoardItem[] = waitings.map(w => ({
        periodIndex: w.periodIndex,
        classLabel: w.classLabel,
        subjectName: w.subjectName,
        assignedTeacherName: w.assignedTeacherName,
        absentTeacherName: w.absentTeacherName,
        escalationTier: w.escalationTier,
        status: w.status,
      }));

      // Today's active duties (zero PII)
      const duties = await db
        .select({
          dutyKind: timingDutyRosters.dutyKind,
          staffName: timingDutyRosters.staffName,
          zoneLabelAr: timingDutyRosters.zoneLabelAr,
        })
        .from(timingDutyRosters)
        .where(
          and(
            eq(timingDutyRosters.organizationId, kiosk.organizationId),
            eq(timingDutyRosters.dayOfWeek, dayOfWeek),
            eq(timingDutyRosters.isActive, true),
          ),
        )
        .orderBy(asc(timingDutyRosters.dutyKind), asc(timingDutyRosters.id));

      // Active SAFE-DRILL emergency override (if any)
      const [activeDrill] = await db
        .select()
        .from(timingSafeDrills)
        .where(
          and(
            eq(timingSafeDrills.organizationId, kiosk.organizationId),
            eq(timingSafeDrills.status, "active"),
          ),
        )
        .orderBy(desc(timingSafeDrills.id))
        .limit(1);

      const activeEmergencyDrill: KioskEmergencyDrillOverlay | null = activeDrill
        ? {
            drillId: activeDrill.id,
            drillType: activeDrill.drillType,
            drillTypeLabelAr: SAFE_DRILL_TYPE_LABELS_AR[activeDrill.drillType],
            assemblyPointAr: activeDrill.assemblyPointAr,
            instructionsAr:
              activeDrill.instructionsAr ??
              "تنبيه إخلاء — يُرجى التوجه فوراً وبهدوء إلى نقطة التجمع المعتمدة.",
            startedAtIso: activeDrill.startedAt.toISOString(),
          }
        : null;

      // Best-effort heartbeat update
      await db
        .update(timingKioskDisplays)
        .set({ lastSyncedAt: new Date() })
        .where(eq(timingKioskDisplays.id, kiosk.id));

      const complexStagesEnabled: ComplexStageKey[] =
        Array.isArray(kiosk.complexStagesJson) && kiosk.complexStagesJson.length > 0
          ? kiosk.complexStagesJson
          : Array.isArray(bellRow?.complexStagesJson) && bellRow.complexStagesJson.length > 0
            ? bellRow.complexStagesJson
            : [bellStage];

      return {
        token: kiosk.kioskToken,
        schoolNameAr: org?.name ?? "المدرسة",
        displayNameAr: kiosk.displayNameAr,
        dateIso,
        syncedAtIso: new Date().toISOString(),
        complexStagesEnabled,
        bellProfile: {
          nameAr: bellRow?.nameAr ?? BELL_SCHEDULE_MODE_LABELS_AR[bellMode],
          mode: bellMode,
          stageKey: bellStage,
          cityId: bellCityId,
          periods: bellPeriods,
        },
        adhan,
        waitingBoard,
        todayDuties: duties.map(d => ({
          dutyKind: d.dutyKind,
          dutyKindLabelAr: DUTY_KIND_LABELS_AR[d.dutyKind],
          staffName: d.staffName,
          zoneLabelAr: d.zoneLabelAr,
        })),
        tickerMessagesAr:
          Array.isArray(kiosk.tickerMessagesJson) && kiosk.tickerMessagesJson.length > 0
            ? kiosk.tickerMessagesJson
            : [`مرحباً بكم في ${org?.name ?? "المدرسة"}`],
        activeEmergencyDrill,
      };
    }),

  triggerSafeDrill: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        drillType: z.enum(SAFE_DRILL_TYPES).default("fire_evacuation"),
        assemblyPointAr: z.string().trim().min(2).max(200),
        instructionsAr: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const created = await db.transaction(async tx => {
        const [inserted] = await tx.insert(timingSafeDrills).values({
          organizationId: org.id,
          drillType: input.drillType,
          status: "active",
          assemblyPointAr: input.assemblyPointAr,
          instructionsAr:
            input.instructionsAr?.trim() ||
            "الرجاء التوجه فوراً وبهدوء عبر أقرب مخرج طوارئ إلى نقطة التجمع المعتمدة.",
          startedAt: new Date(),
          triggeredByUserId: ctx.user.id,
        });
        const drillId = Number(inserted.insertId);

        await writeTimingAuditLogInTx(tx, {
          userId: ctx.user.id,
          action: "timing.safe_drill.trigger",
          entityType: "timing_safe_drills",
          entityId: drillId,
          details: {
            organizationId: org.id,
            drillType: input.drillType,
            assemblyPointAr: input.assemblyPointAr,
          },
        });

        const [row] = await tx
          .select()
          .from(timingSafeDrills)
          .where(eq(timingSafeDrills.id, drillId))
          .limit(1);

        return row!;
      });

      return formatSafeDrillView(created);
    }),

  completeSafeDrill: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        drillId: z.number().int().positive(),
        evacuatedCount: z.number().int().min(0).max(20_000).optional(),
        participantsCount: z.number().int().min(0).max(20_000).optional(),
        durationSeconds: z.number().int().min(1).max(86_400).optional(),
        notesAr: z.string().trim().max(1500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const completed = await db.transaction(async tx => {
        const [drill] = await tx
          .select()
          .from(timingSafeDrills)
          .where(
            and(
              eq(timingSafeDrills.id, input.drillId),
              eq(timingSafeDrills.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!drill) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "تجربة الإخلاء المطلوبة غير موجودة في هذه المدرسة.",
          });
        }

        if (drill.status !== "active" || drill.safeLogRecordId != null) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "تم إنهاء تجربة الإخلاء مسبقاً وتوثيقها في سجل SAFE-LOG.",
          });
        }

        const completedAt = new Date();
        const computedSeconds = Math.max(
          1,
          Math.round((completedAt.getTime() - drill.startedAt.getTime()) / 1000),
        );
        const durationSeconds = input.durationSeconds ?? computedSeconds;
        const evacuatedCount = input.evacuatedCount ?? input.participantsCount ?? null;
        const drillTypeLabelAr = SAFE_DRILL_TYPE_LABELS_AR[drill.drillType];

        // Atomic InnoDB conditional claim prevents concurrent double-completion from creating 2 SAFE-LOG rows
        const [claimRes] = await tx
          .update(timingSafeDrills)
          .set({
            status: "completed",
            completedAt,
            durationSeconds,
            evacuatedCount,
            notesAr: input.notesAr?.trim() || null,
            completedByUserId: ctx.user.id,
          })
          .where(
            and(
              eq(timingSafeDrills.id, drill.id),
              eq(timingSafeDrills.organizationId, org.id),
              eq(timingSafeDrills.status, "active"),
              isNull(timingSafeDrills.safeLogRecordId),
            ),
          );

        if (!claimRes || Number(claimRes.affectedRows ?? 0) === 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "تم إنهاء تجربة الإخلاء مسبقاً وتوثيقها في سجل SAFE-LOG.",
          });
        }

        // Persist REAL `SAFE-LOG` record into `school_module_records`
        const finding =
          `تم تنفيذ تجربة السلامة والإخلاء (${drillTypeLabelAr}) بنقطة التجمع (${drill.assemblyPointAr}) ` +
          `خلال (${durationSeconds}) ثانية` +
          (evacuatedCount !== null ? ` بمشاركة (${evacuatedCount}) فرداً.` : ".") +
          (input.notesAr?.trim() ? ` ملاحظات: ${input.notesAr.trim()}` : "");

        const [insertedSafeLog] = await tx.insert(schoolModuleRecords).values({
          moduleCode: "SAFE-LOG",
          ownerType: "organization",
          ownerUserId: null,
          organizationId: org.id,
          creatorUserId: ctx.user.id,
          assigneeUserId: null,
          assignmentId: null,
          title: `سجل تجربة إخلاء ميدانية (${drillTypeLabelAr}) — SAFE-DRILL #${drill.id}`.slice(
            0,
            255,
          ),
          status: "completed",
          revision: 1,
          payloadJson: {
            sourceModule: "SCH-TIMING",
            drillId: drill.id,
            drillType: drill.drillType,
            drillTypeLabelAr,
            assemblyPointAr: drill.assemblyPointAr,
            durationSeconds,
            evacuatedCount,
            startedAtIso: drill.startedAt.toISOString(),
            completedAtIso: completedAt.toISOString(),
            finding,
            notesAr: input.notesAr?.trim() || null,
            severity: "info",
          },
        });
        const safeLogRecordId = Number(insertedSafeLog.insertId);

        await tx
          .update(timingSafeDrills)
          .set({ safeLogRecordId })
          .where(
            and(
              eq(timingSafeDrills.id, drill.id),
              eq(timingSafeDrills.organizationId, org.id),
            ),
          );

        await writeTimingAuditLogInTx(tx, {
          userId: ctx.user.id,
          action: "timing.safe_drill.complete",
          entityType: "timing_safe_drills",
          entityId: drill.id,
          details: {
            organizationId: org.id,
            durationSeconds,
            evacuatedCount,
            safeLogRecordId,
          },
        });

        const [updated] = await tx
          .select()
          .from(timingSafeDrills)
          .where(eq(timingSafeDrills.id, drill.id))
          .limit(1);

        return updated!;
      });

      return formatSafeDrillView(completed);
    }),

  listSafeDrills: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);

      const rows = await db
        .select()
        .from(timingSafeDrills)
        .where(eq(timingSafeDrills.organizationId, org.id))
        .orderBy(desc(timingSafeDrills.id));

      return rows.map(formatSafeDrillView);
    }),

  // ── 8. MySQL Duty Rosters ─────────────────────────────────────────────────
  listDuties: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);

      const rows = await db
        .select()
        .from(timingDutyRosters)
        .where(
          and(
            eq(timingDutyRosters.organizationId, org.id),
            eq(timingDutyRosters.isActive, true),
          ),
        )
        .orderBy(
          asc(timingDutyRosters.dayOfWeek),
          asc(timingDutyRosters.dutyKind),
          asc(timingDutyRosters.id),
        );

      return rows.map(r => ({
        id: r.id,
        organizationId: r.organizationId,
        dayOfWeek: r.dayOfWeek,
        dayLabelAr: SAUDI_SCHOOL_DAYS[r.dayOfWeek]?.labelAr ?? `اليوم ${r.dayOfWeek}`,
        dutyKind: r.dutyKind,
        dutyKindLabelAr: DUTY_KIND_LABELS_AR[r.dutyKind],
        staffKey: r.staffKey,
        staffName: r.staffName,
        zoneLabelAr: r.zoneLabelAr,
        adjacentPeriodIndex: r.adjacentPeriodIndex ?? null,
        stageKey: r.stageKey,
        notesAr: r.notesAr ?? null,
      }));
    }),

  saveDuty: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        id: z.number().int().positive().optional(),
        dayOfWeek: z.number().int().min(0).max(4),
        dutyKind: z.enum(DUTY_KINDS),
        staffName: z.string().trim().min(2).max(160),
        staffKey: z.string().trim().max(160).optional(),
        zoneLabelAr: z.string().trim().min(2).max(160),
        adjacentPeriodIndex: z.number().int().min(1).max(12).nullable().optional(),
        stageKey: z.enum(COMPLEX_STAGE_KEYS).default("primary"),
        notesAr: z.string().trim().max(280).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);
      const staffKey = (
        input.staffKey ||
        normalizeArabicPersonName(input.staffName) ||
        input.staffName
      ).slice(0, 160);

      if (input.id) {
        const [existing] = await db
          .select()
          .from(timingDutyRosters)
          .where(
            and(
              eq(timingDutyRosters.id, input.id),
              eq(timingDutyRosters.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "سجل المناوبة المطلوب غير موجود في هذه المدرسة.",
          });
        }

        await db
          .update(timingDutyRosters)
          .set({
            dayOfWeek: input.dayOfWeek,
            dutyKind: input.dutyKind,
            staffKey,
            staffName: input.staffName,
            zoneLabelAr: input.zoneLabelAr,
            adjacentPeriodIndex: input.adjacentPeriodIndex ?? null,
            stageKey: input.stageKey,
            notesAr: input.notesAr?.trim() || null,
          })
          .where(eq(timingDutyRosters.id, existing.id));

        const [updated] = await db
          .select()
          .from(timingDutyRosters)
          .where(eq(timingDutyRosters.id, existing.id))
          .limit(1);

        return {
          id: updated!.id,
          dayOfWeek: updated!.dayOfWeek,
          dayLabelAr: SAUDI_SCHOOL_DAYS[updated!.dayOfWeek]?.labelAr ?? "",
          dutyKind: updated!.dutyKind,
          dutyKindLabelAr: DUTY_KIND_LABELS_AR[updated!.dutyKind],
          staffKey: updated!.staffKey,
          staffName: updated!.staffName,
          zoneLabelAr: updated!.zoneLabelAr,
          adjacentPeriodIndex: updated!.adjacentPeriodIndex ?? null,
          stageKey: updated!.stageKey,
          notesAr: updated!.notesAr ?? null,
        };
      }

      const [inserted] = await db.insert(timingDutyRosters).values({
        organizationId: org.id,
        dayOfWeek: input.dayOfWeek,
        dutyKind: input.dutyKind,
        staffKey,
        staffName: input.staffName,
        zoneLabelAr: input.zoneLabelAr,
        adjacentPeriodIndex: input.adjacentPeriodIndex ?? null,
        stageKey: input.stageKey,
        notesAr: input.notesAr?.trim() || null,
        isActive: true,
        createdByUserId: ctx.user.id,
      });

      const [created] = await db
        .select()
        .from(timingDutyRosters)
        .where(eq(timingDutyRosters.id, Number(inserted.insertId)))
        .limit(1);

      return {
        id: created!.id,
        dayOfWeek: created!.dayOfWeek,
        dayLabelAr: SAUDI_SCHOOL_DAYS[created!.dayOfWeek]?.labelAr ?? "",
        dutyKind: created!.dutyKind,
        dutyKindLabelAr: DUTY_KIND_LABELS_AR[created!.dutyKind],
        staffKey: created!.staffKey,
        staffName: created!.staffName,
        zoneLabelAr: created!.zoneLabelAr,
        adjacentPeriodIndex: created!.adjacentPeriodIndex ?? null,
        stageKey: created!.stageKey,
        notesAr: created!.notesAr ?? null,
      };
    }),

  deleteDuty: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        dutyId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const [existing] = await db
        .select({ id: timingDutyRosters.id })
        .from(timingDutyRosters)
        .where(
          and(
            eq(timingDutyRosters.id, input.dutyId),
            eq(timingDutyRosters.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "سجل المناوبة المطلوب غير موجود في هذه المدرسة.",
        });
      }

      await db
        .delete(timingDutyRosters)
        .where(
          and(
            eq(timingDutyRosters.id, existing.id),
            eq(timingDutyRosters.organizationId, org.id),
          ),
        );

      return { ok: true, deletedId: existing.id };
    }),

  // ── 9. Non-Saudi Staff Iqama Tracker (`KS-09`) — Strictly Admin/Principal/VP
  listIqamas: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          referenceDateIso: z.string().regex(ISO_DATE_RE).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertIqamaAdminRole(db, ctx.user.id, input?.organizationId);
      const refDate = input?.referenceDateIso ?? getTodayRiyadhDateIso();

      const rows = await db
        .select()
        .from(timingStaffIqamas)
        .where(eq(timingStaffIqamas.organizationId, org.id))
        .orderBy(asc(timingStaffIqamas.expiryDateIso), asc(timingStaffIqamas.id));

      const items = rows.map(r => formatIqamaView(r, refDate));
      return {
        items,
        summary: {
          total: items.length,
          expired: items.filter(i => i.alertLevel === "expired").length,
          urgent30d: items.filter(i => i.alertLevel === "urgent_30d").length,
          warn60d: items.filter(i => i.alertLevel === "warn_60d").length,
          warn90d: items.filter(i => i.alertLevel === "warn_90d").length,
          safe: items.filter(i => i.alertLevel === "safe").length,
        },
      };
    }),

  saveIqama: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        id: z.number().int().positive().optional(),
        staffNameAr: z.string().trim().min(2).max(160),
        roleTitleAr: z.string().trim().min(2).max(120).optional(),
        jobTitleAr: z.string().trim().min(2).max(120).optional(),
        nationalityAr: z.string().trim().min(2).max(80),
        iqamaLast4: z.string().trim().min(4).max(20), // Always masked to last-4 digits before DB storage!
        expiryDateIso: z.string().regex(ISO_DATE_RE),
        status: z.enum(IQAMA_STATUSES).default("active"),
        notesAr: z.string().trim().max(280).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertIqamaAdminRole(db, ctx.user.id, input.organizationId);

      // Strict PDPL masking: store ONLY last 4 digits, never full Iqama number
      const maskedLast4 = maskIqamaLast4(input.iqamaLast4);
      const roleTitleAr = (input.roleTitleAr ?? input.jobTitleAr ?? "منسوب تعليمي").slice(0, 120);
      const classification = classifyIqamaExpiry(input.expiryDateIso);

      if (input.id) {
        const [existing] = await db
          .select()
          .from(timingStaffIqamas)
          .where(
            and(
              eq(timingStaffIqamas.id, input.id),
              eq(timingStaffIqamas.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "سجل الإقامة المطلوب غير موجود في هذه المدرسة.",
          });
        }

        await db
          .update(timingStaffIqamas)
          .set({
            staffNameAr: input.staffNameAr,
            roleTitleAr,
            nationalityAr: input.nationalityAr,
            iqamaLast4: maskedLast4,
            expiryDateIso: input.expiryDateIso,
            alertLevel: classification.alertLevel,
            status: input.status,
            notesAr: input.notesAr?.trim() || null,
          })
          .where(eq(timingStaffIqamas.id, existing.id));

        const [updated] = await db
          .select()
          .from(timingStaffIqamas)
          .where(eq(timingStaffIqamas.id, existing.id))
          .limit(1);

        return formatIqamaView(updated!);
      }

      const [inserted] = await db.insert(timingStaffIqamas).values({
        organizationId: org.id,
        staffNameAr: input.staffNameAr,
        roleTitleAr,
        nationalityAr: input.nationalityAr,
        iqamaLast4: maskedLast4,
        expiryDateIso: input.expiryDateIso,
        alertLevel: classification.alertLevel,
        status: input.status,
        notesAr: input.notesAr?.trim() || null,
        createdByUserId: ctx.user.id,
      });

      const [created] = await db
        .select()
        .from(timingStaffIqamas)
        .where(eq(timingStaffIqamas.id, Number(inserted.insertId)))
        .limit(1);

      return formatIqamaView(created!);
    }),

  updateIqamaStatus: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        iqamaId: z.number().int().positive(),
        status: z.enum(IQAMA_STATUSES),
        expiryDateIso: z.string().regex(ISO_DATE_RE).optional(),
        notesAr: z.string().trim().max(280).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertIqamaAdminRole(db, ctx.user.id, input.organizationId);

      const [existing] = await db
        .select()
        .from(timingStaffIqamas)
        .where(
          and(
            eq(timingStaffIqamas.id, input.iqamaId),
            eq(timingStaffIqamas.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "سجل الإقامة المطلوب غير موجود في هذه المدرسة.",
        });
      }

      const nextExpiry = input.expiryDateIso ?? existing.expiryDateIso;
      const cls = classifyIqamaExpiry(nextExpiry);

      await db
        .update(timingStaffIqamas)
        .set({
          status: input.status,
          expiryDateIso: nextExpiry,
          alertLevel: cls.alertLevel,
          notesAr: input.notesAr !== undefined ? input.notesAr.trim() || null : existing.notesAr,
        })
        .where(eq(timingStaffIqamas.id, existing.id));

      const [updated] = await db
        .select()
        .from(timingStaffIqamas)
        .where(eq(timingStaffIqamas.id, existing.id))
        .limit(1);

      return formatIqamaView(updated!);
    }),

  // ── 10. Consolidated Term Plan & Staff QR Voting (`C-06`) ─────────────────
  createStaffPoll: protectedProcedure
    .input(
      createStaffPollInputSchema.extend({
        organizationId: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const pollToken = generateSecureToken("pol");
      const [inserted] = await db.insert(timingStaffPolls).values({
        organizationId: org.id,
        pollToken,
        titleAr: input.titleAr,
        descriptionAr: input.descriptionAr?.trim() || null,
        category: input.category,
        optionsJson: input.options,
        status: "open",
        closesAtIso: input.closesAtIso?.trim() || null,
        createdByUserId: ctx.user.id,
      });

      const [created] = await db
        .select()
        .from(timingStaffPolls)
        .where(eq(timingStaffPolls.id, Number(inserted.insertId)))
        .limit(1);

      return buildPollViewWithCounts(db, created!, org.name);
    }),

  listStaffPolls: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input?.organizationId);

      const polls = await db
        .select()
        .from(timingStaffPolls)
        .where(eq(timingStaffPolls.organizationId, org.id))
        .orderBy(desc(timingStaffPolls.id));

      const results = [];
      for (const poll of polls) {
        results.push(await buildPollViewWithCounts(db, poll, org.name));
      }
      return results;
    }),

  closeStaffPoll: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        pollId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const [existing] = await db
        .select()
        .from(timingStaffPolls)
        .where(
          and(
            eq(timingStaffPolls.id, input.pollId),
            eq(timingStaffPolls.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الاستطلاع المطلوب غير موجود في هذه المدرسة.",
        });
      }

      await db
        .update(timingStaffPolls)
        .set({ status: "closed" })
        .where(eq(timingStaffPolls.id, existing.id));

      const [updated] = await db
        .select()
        .from(timingStaffPolls)
        .where(eq(timingStaffPolls.id, existing.id))
        .limit(1);

      return buildPollViewWithCounts(db, updated!, org.name);
    }),

  getPublicStaffPoll: publicProcedure
    .input(
      z.object({
        token: z.string().trim().min(6).max(128),
      }),
    )
    .query(async ({ ctx, input }): Promise<PublicStaffPollView> => {
      const ip = getClientIp(ctx);
      if (!pollReadPublicLimiter.allow(ip, input.token)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "طلبات متكررة كثيرة على صفحة التصويت. يُرجى المحاولة بعد قليل.",
        });
      }

      const db = await requireDb();
      const [poll] = await db
        .select()
        .from(timingStaffPolls)
        .where(eq(timingStaffPolls.pollToken, input.token))
        .limit(1);

      if (!poll) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رابط التصويت غير صالح أو غير موجود.",
        });
      }

      const [org] = await db
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, poll.organizationId))
        .limit(1);

      const view = await buildPollViewWithCounts(db, poll, org?.name ?? "المدرسة");
      // Return strict PublicStaffPollView (zero internal metadata or voter PII)
      return {
        pollId: view.pollId,
        token: view.token,
        schoolNameAr: view.schoolNameAr,
        titleAr: view.titleAr,
        descriptionAr: view.descriptionAr,
        category: view.category,
        status: view.status,
        closesAtIso: view.closesAtIso,
        totalVotes: view.totalVotes,
        options: view.options,
      };
    }),

  submitStaffPollVote: publicProcedure
    .input(submitStaffPollVoteInputSchema)
    .mutation(async ({ ctx, input }) => {
      const ip = getClientIp(ctx);
      if (!pollVotePublicLimiter.allow(ip, input.token)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز حد محاولات التصويت. يُرجى المحاولة بعد قليل.",
        });
      }

      const db = await requireDb();
      const [poll] = await db
        .select()
        .from(timingStaffPolls)
        .where(eq(timingStaffPolls.pollToken, input.token))
        .limit(1);

      if (!poll) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رابط التصويت غير صالح أو غير موجود.",
        });
      }

      const isPastClose =
        Boolean(poll.closesAtIso) &&
        Number.isFinite(Date.parse(poll.closesAtIso!)) &&
        Date.parse(poll.closesAtIso!) < Date.now();

      if (poll.status !== "open" || isPastClose) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `${STAFF_POLL_CLOSED_CODE}: هذا الاستطلاع مغلق ولا يقبل أصواتاً جديدة.`,
        });
      }

      const validOption = (poll.optionsJson ?? []).some(o => o.id === input.optionId);
      if (!validOption) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "الخيار المحدد غير مدرج ضمن خيارات هذا الاستطلاع.",
        });
      }

      // Hash voter identifier server-side (even if already hashed client-side) — ZERO raw PII persisted!
      const voterFingerprintHash = hashVoterFingerprint(poll.id, input.voterIdentifier);

      let voteId: number;
      try {
        const [inserted] = await db.insert(timingStaffPollVotes).values({
          pollId: poll.id,
          organizationId: poll.organizationId,
          optionId: input.optionId,
          voterFingerprintHash,
          noteAr: input.noteAr?.trim() || null,
        });
        voteId = Number(inserted.insertId);
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${STAFF_POLL_DUPLICATE_VOTE_CODE}: تم تسجيل تصويتك مسبقاً في هذا الاستطلاع.`,
          });
        }
        throw err;
      }

      const [org] = await db
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, poll.organizationId))
        .limit(1);

      const refreshed = await buildPollViewWithCounts(db, poll, org?.name ?? "المدرسة");
      const publicPoll: PublicStaffPollView = {
        pollId: refreshed.pollId,
        token: refreshed.token,
        schoolNameAr: refreshed.schoolNameAr,
        titleAr: refreshed.titleAr,
        descriptionAr: refreshed.descriptionAr,
        category: refreshed.category,
        status: refreshed.status,
        closesAtIso: refreshed.closesAtIso,
        totalVotes: refreshed.totalVotes,
        options: refreshed.options,
      };

      return {
        ok: true as const,
        voteId,
        poll: publicPoll,
      };
    }),

  exportConsolidatedTermPlanPdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        termLabelAr: z.string().trim().min(2).max(120).default("الفصل الدراسي الأول"),
        academicYear: z.string().trim().min(2).max(40).default("1448هـ"),
        numeralMode: z.enum(["arabic_indic", "western"]).default("western"),
        themeId: z.string().trim().max(64).optional(),
        notesAr: z.string().trim().max(1500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);
      const dateIso = getTodayRiyadhDateIso();

      const [activeTimetableRow] = await db
        .select()
        .from(timingTimetables)
        .where(
          and(
            eq(timingTimetables.organizationId, org.id),
            eq(timingTimetables.isActive, true),
          ),
        )
        .orderBy(desc(timingTimetables.id))
        .limit(1);

      const [activeBellRow] = await db
        .select()
        .from(timingBellProfiles)
        .where(
          and(
            eq(timingBellProfiles.organizationId, org.id),
            eq(timingBellProfiles.isActive, true),
          ),
        )
        .orderBy(desc(timingBellProfiles.id))
        .limit(1);

      const duties = await db
        .select()
        .from(timingDutyRosters)
        .where(
          and(
            eq(timingDutyRosters.organizationId, org.id),
            eq(timingDutyRosters.isActive, true),
          ),
        )
        .orderBy(asc(timingDutyRosters.dayOfWeek), asc(timingDutyRosters.dutyKind));

      const drills = await db
        .select()
        .from(timingSafeDrills)
        .where(eq(timingSafeDrills.organizationId, org.id))
        .orderBy(desc(timingSafeDrills.id))
        .limit(10);

      const polls = await db
        .select()
        .from(timingStaffPolls)
        .where(eq(timingStaffPolls.organizationId, org.id))
        .orderBy(desc(timingStaffPolls.id))
        .limit(8);

      const pollsSummary = [];
      for (const poll of polls) {
        const view = await buildPollViewWithCounts(db, poll, org.name);
        const top = [...view.options].sort((a, b) => b.voteCount - a.voteCount)[0];
        pollsSummary.push({
          titleAr: view.titleAr,
          totalVotes: view.totalVotes,
          topOptionLabelAr: top?.labelAr ?? "—",
          topOptionPercent: top?.percent ?? 0,
        });
      }

      const activeBell = activeBellRow
        ? formatBellProfileView(activeBellRow, dateIso)
        : (() => {
            const adhan = computeSaudiCityPrayerTimes("riyadh", dateIso);
            return {
              nameAr: BELL_SCHEDULE_MODE_LABELS_AR.winter,
              modeLabelAr: BELL_SCHEDULE_MODE_LABELS_AR.winter,
              cityNameAr: adhan.cityNameAr,
              dhuhrTime: adhan.dhuhrTime,
              asrTime: adhan.asrTime,
              periods: buildDefaultBellPeriods("winter", "primary"),
            };
          })();

      const html = buildConsolidatedTermPlanPdfHtml({
        schoolNameAr: org.name,
        termLabelAr: input.termLabelAr,
        academicYear: input.academicYear,
        issuedDateIso: dateIso,
        activeTimetable: activeTimetableRow
          ? {
              titleAr: activeTimetableRow.titleAr,
              fairnessScore: activeTimetableRow.fairnessScore,
              teacherCount: activeTimetableRow.teacherCount,
              classCount: activeTimetableRow.classCount,
              complexStagesLabelsAr: (
                activeTimetableRow.complexStagesJson ?? [activeTimetableRow.stageKey]
              ).map(s => COMPLEX_STAGE_LABELS_AR[s]),
            }
          : null,
        activeBell,
        duties: duties.map(d => ({
          dayLabelAr: SAUDI_SCHOOL_DAYS[d.dayOfWeek]?.labelAr ?? "",
          dutyKindLabelAr: DUTY_KIND_LABELS_AR[d.dutyKind],
          staffName: d.staffName,
          zoneLabelAr: d.zoneLabelAr,
        })),
        recentDrills: drills.map(d => ({
          drillTypeLabelAr: SAFE_DRILL_TYPE_LABELS_AR[d.drillType],
          assemblyPointAr: d.assemblyPointAr,
          status: d.status,
          durationSeconds: d.durationSeconds ?? null,
          safeLogRecordId: d.safeLogRecordId ?? null,
        })),
        pollsSummary,
        notesAr: input.notesAr ?? null,
        numeralMode: input.numeralMode,
        themeId: input.themeId,
      });

      const pdfBuffer = await renderHtmlToPdf(html, {
        embedOnlyFonts: true,
        format: "A4",
        printBackground: true,
        numeralMode: input.numeralMode,
        themeId: input.themeId ?? "diriyah-emerald",
      });

      return {
        pdfBase64: pdfBuffer.toString("base64"),
        filename: `sers-term-plan-${org.id}-${dateIso}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        html,
      };
    }),
});

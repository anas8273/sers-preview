/**
 * SERS v8.1-S10a (`VISIT-API`) — AI ETEC Visit Day Simulation, 11 Readiness Booklets,
 * Evaluator QR & Free Supervisor Read-Only Portals (`KS-08`/`C-13`), and
 * 25-Criteria Classroom Observation & Formal Teacher Appeal Channel (`C-07`).
 *
 * Security, PDPL & Saudi MoE/ETEC Invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on ALL org procedures.
 * - Zero clinical/Vault PII exposure: aggregation NEVER queries `student_identity_vault`,
 *   `health_case_records`, or individual student clinical/behavioral records; public reviewer
 *   portals (`/p/evaluator/:token`, `/p/supervisor/:token`) are strictly read-only, rate-limited,
 *   atomically increment `accessCount + 1`, return `NOT_FOUND` when revoked/expired, and verify
 *   zero medical diagnosis leak via `containsMedicalDiagnosisLeak`.
 * - Classroom observation (`C-07`) strictly verifies `teacherUserId` has an ACTIVE membership in
 *   `organizationId` (blocking cross-org IDOR), scopes `listClassroomVisits` so regular teachers
 *   see ONLY their own visits, restricts `acknowledgeClassroomVisit` & `submitVisitAppeal` strictly
 *   to the observed `teacherUserId`, blocks duplicate active appeals atomically with HTTP 409
 *   `CONFLICT` (`VISIT_APPEAL_ALREADY_ACTIVE`), and restricts `resolveVisitAppeal` strictly to
 *   active school admin/principal/vice-principal (`FORBIDDEN` otherwise).
 * - Independent `headerMode: "commercial"` & `showMinistryLogo: false` on ALL SERS PDF exports.
 * - Zero deprecated Saudi school titles (always «مدير / مديرة المدرسة»).
 */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  contentBlocks,
  memberships,
  organizations,
  workItems,
} from "../drizzle/domain-core";
import { evidenceMultiStandardLinks } from "../drizzle/evidence-interlink";
import {
  classroomVisitAppeals,
  classroomVisitObservations,
  parentAbsenceExcuses,
  parentDisclosurePackets,
  reviewerPortalTokens,
  visitSimulationRuns,
  type ClassroomVisitAppeal,
  type ClassroomVisitObservation,
} from "../drizzle/launch-ops";
import {
  peEquipmentInventory,
  peTournaments,
  teacherWeeklyPlans,
} from "../drizzle/pe-sports";
import {
  timingBellProfiles,
  timingDutyRosters,
  timingSafeDrills,
  timingTimetables,
  timingWaitingAssignments,
} from "../drizzle/sch-timing";
import { auditLogs, users } from "../drizzle/schema";
import {
  healthCanteenInspections,
  healthCommitteeMinutes,
  healthFirstAidInventory,
  healthJointPlanPrograms,
} from "../drizzle/school-health";
import {
  diagnosticPairs,
  schoolModuleRecords,
  workAssignments,
} from "../drizzle/school-modules";
import type { NumeralMode } from "../shared/arabic-plural";
import {
  buildEvaluatorPortalPath,
  buildSupervisorPortalPath,
  CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE,
  CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS,
  CLASSROOM_VISIT_APPEAL_STATUS_LABELS_AR,
  CLASSROOM_VISIT_CRITERIA_25,
  CLASSROOM_VISIT_CRITERIA_BY_ID,
  CLASSROOM_VISIT_DOMAINS_5,
  CLASSROOM_VISIT_STATUS_LABELS_AR,
  CLASSROOM_VISIT_STATUSES,
  CLASSROOM_VISIT_TYPE_LABELS_AR,
  CLASSROOM_VISIT_TYPES,
  computeClassroomVisitScore,
  computeSaudiWorkingDaysDeadlineIso,
  ETEC_READINESS_BOOKLET_IDS_11,
  ETEC_READINESS_BOOKLETS_11,
  ETEC_READINESS_BOOKLETS_BY_ID,
  REVIEWER_PORTAL_KIND_LABELS_AR,
  REVIEWER_PORTAL_KINDS,
  REVIEWER_PORTAL_STATUSES,
  VISIT_SIMULATION_TRACK_LABELS_AR,
  VISIT_SIMULATION_TRACKS,
  type ClassroomVisitDomainAverage,
  type ClassroomVisitScoreResult,
  type ClassroomVisitStatus,
  type ClassroomVisitType,
  type EtecReadinessBookletDefinition,
  type EtecReadinessBookletId,
  type ReviewerPortalKind,
  type ReviewerPortalStatus,
  type VisitSimulationActionDay,
  type VisitSimulationAiMode,
  type VisitSimulationDomainScore,
  type VisitSimulationGapFlag,
  type VisitSimulationInterviewQa,
  type VisitSimulationTrack,
} from "../shared/launch-ops-contracts";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import {
  ETEC_2026_ED2_TRACKS,
  ETEC_COMPLIANCE_8,
  evaluateEtecCompliance8,
  SELF_EVALUATION_DOMAINS,
  type EtecCompliance8InputEntry,
  type EtecCompliance8Summary,
} from "../shared/self-evaluation";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { invokeAiRouter2026 } from "./ai-router-2026";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

// ─── Constants & Error Codes ─────────────────────────────────────────────────

export const REVIEWER_PORTAL_UNAVAILABLE_CODE = "REVIEWER_PORTAL_UNAVAILABLE" as const;
export const TEACHER_NOT_ACTIVE_IN_ORG_CODE = "TEACHER_NOT_ACTIVE_IN_ORG" as const;
export const VISIT_LEADERSHIP_FORBIDDEN_CODE = "VISIT_LEADERSHIP_FORBIDDEN" as const;
export const VISIT_TEACHER_ONLY_CODE = "VISIT_TEACHER_ONLY" as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const LEADERSHIP_ROLE_PACKS = new Set<string>([
  "principal",
  "deputy-school",
  "deputy-school-affairs",
  "deputy-student",
  "deputy-educational",
  "deputy-admin",
  "vice-principal",
  "academic-supervisor",
  "educational-supervisor",
  "supervisor",
]);

const APPEAL_ADMIN_ROLE_PACKS = new Set<string>([
  "principal",
  "deputy-school",
  "deputy-school-affairs",
  "deputy-student",
  "deputy-educational",
  "deputy-admin",
  "vice-principal",
]);

// ─── Rate Limiter (Public Reviewer Portals: Evaluator & Supervisor) ──────────

function createReviewerPortalLimiter(maxIpAttempts = 90, maxTokenAttempts = 45) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

let reviewerPortalPublicLimiter = createReviewerPortalLimiter();

/** Test-only helper to configure/reset public reviewer portal rate limiter deterministically. */
export function resetVisitReadinessRateLimitersForTests(options?: {
  maxIp?: number;
  maxToken?: number;
}) {
  reviewerPortalPublicLimiter = createReviewerPortalLimiter(
    options?.maxIp ?? 90,
    options?.maxToken ?? 45,
  );
}

// ─── Injectable AI Invoker Hook (Defaults to `invokeAiRouter2026`) ────────────

type VisitAiInvoker = typeof invokeAiRouter2026;
let activeVisitAiInvoker: VisitAiInvoker = invokeAiRouter2026;

/** Test-only helper to override or restore the AI invocation function. */
export function setVisitSimulationAiInvokerForTests(invoker?: VisitAiInvoker | null) {
  activeVisitAiInvoker = invoker ?? invokeAiRouter2026;
}

// ─── Internal DB & Auth Helpers ──────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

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
  const riyadhMs = Date.now() + 3 * 60 * 60 * 1000;
  return new Date(riyadhMs).toISOString().slice(0, 10);
}

function getClientIp(ctx: TrpcContext): string {
  const forwarded = ctx.req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
}

function generateSecureToken(prefix: string): string {
  return `${prefix}_${randomBytes(18).toString("hex")}`;
}

function generateVerifyCode12(): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = randomBytes(12);
  let out = "";
  for (let i = 0; i < 12; i += 1) {
    out += alphabet[bytes[i]! % alphabet.length]!;
  }
  return out;
}

function sanitizeFilenameSegment(raw: string): string {
  const ascii = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || "sers-visit";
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

async function assertActiveOrgMembership(
  db: DbLike,
  organizationId: number,
  userId: number,
) {
  const [org] = await db
    .select({ id: organizations.id, name: organizations.name })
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
) {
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
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active")))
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

async function hasRolePackAccess(
  db: DbLike,
  organizationId: number,
  userId: number,
  allowedPacks: ReadonlySet<string>,
): Promise<boolean> {
  const now = new Date();
  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, userId),
      ),
    );

  return assignments.some(
    a => isAssignmentWritableNow(a, now) && allowedPacks.has(a.rolePackId),
  );
}

async function isSchoolLeadershipUser(
  db: DbLike,
  organizationId: number,
  userId: number,
  membershipRole: string,
  strictAdminOnly = false,
): Promise<boolean> {
  if (membershipRole === "owner" || membershipRole === "admin") {
    return true;
  }
  return hasRolePackAccess(
    db,
    organizationId,
    userId,
    strictAdminOnly ? APPEAL_ADMIN_ROLE_PACKS : LEADERSHIP_ROLE_PACKS,
  );
}

async function assertSchoolLeadershipRole(
  db: DbLike,
  userId: number,
  requestedOrganizationId?: number,
  options?: { strictAdminOnly?: boolean; messageAr?: string },
) {
  const { org, membership } = await resolveActiveOrg(db, userId, requestedOrganizationId);
  const allowed = await isSchoolLeadershipUser(
    db,
    org.id,
    userId,
    membership.role,
    options?.strictAdminOnly ?? false,
  );

  if (!allowed) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        options?.messageAr ??
        `${VISIT_LEADERSHIP_FORBIDDEN_CODE}: هذا الإجراء مقتصر على مدير / مديرة المدرسة أو الوكيل أو مسؤول المنشأة النشط فقط.`,
    });
  }

  return { org, membership };
}

async function writeVisitAuditLog(
  db: DbLike,
  params: {
    userId: number;
    action: string;
    resourceType: string;
    resourceId?: string | number;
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
  await db.insert(auditLogs).values({
    actorUserId: params.userId,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId !== undefined ? String(params.resourceId) : null,
    metadata: flatMeta,
  });
}

// ─── ETEC 2026 Ed.2 (1–5) Scoring & Live School Readiness Aggregation ────────

export function computeEtecLevel5FromScore100(score100: number): {
  level5: 1 | 2 | 3 | 4 | 5;
  labelAr: string;
  statusAr: string;
} {
  const s = Math.max(0, Math.min(100, Math.round(score100)));
  if (s >= 90) {
    return { level5: 5, labelAr: "التميز المؤسسي (المستوى 5)", statusAr: "جاهزية متميزة للزيارة" };
  }
  if (s >= 78) {
    return { level5: 4, labelAr: "التقدم المتسارع (المستوى 4)", statusAr: "جاهزية متقدمة" };
  }
  if (s >= 65) {
    return { level5: 3, labelAr: "الانطلاق المنتظم (المستوى 3)", statusAr: "جاهزية متوسطة تحتاج تعزيزًا" };
  }
  if (s >= 50) {
    return { level5: 2, labelAr: "التهيئة المتقدمة (المستوى 2)", statusAr: "فجوات متوسطة قبل الزيارة" };
  }
  return { level5: 1, labelAr: "التهيئة التأسيسية (المستوى 1)", statusAr: "أولوية تدخل عاجل قبل الزيارة" };
}

export interface ReadinessBookletLiveStatus {
  readonly id: EtecReadinessBookletId;
  readonly order: number;
  readonly code: string;
  readonly titleAr: string;
  readonly domainAr: string;
  readonly ownerRoleAr: string;
  readonly etecIndicatorCount: number;
  readonly descriptionAr: string;
  readonly checklistItemsAr: readonly string[];
  readonly smartDocCodes: readonly string[];
  readonly progressPercent: number;
  readonly statusAr: string;
  readonly liveEvidenceCount: number;
  readonly checklistReadiness: ReadonlyArray<{
    readonly itemAr: string;
    readonly completed: boolean;
  }>;
}

export interface LiveSchoolReadinessSnapshot {
  readonly organizationId: number;
  readonly schoolNameAr: string;
  readonly trackKey: VisitSimulationTrack;
  readonly trackLabelAr: string;
  readonly expectedIndicatorCount: 49 | 50 | 52;
  readonly overallScore100: number;
  readonly etecLevel5: 1 | 2 | 3 | 4 | 5;
  readonly etecLevelLabelAr: string;
  readonly compliance8: EtecCompliance8Summary;
  readonly domainScores: readonly VisitSimulationDomainScore[];
  readonly booklets: readonly ReadinessBookletLiveStatus[];
  readonly averageBookletProgressPercent: number;
  readonly aggregates: {
    readonly totalWorkItems: number;
    readonly approvedWorkItems: number;
    readonly multiStandardLinksCount: number;
    readonly etecCoveredIndicatorsCount: number;
    readonly selfEvalRatedIndicatorsCount: number;
    readonly diagnosticPairsCount: number;
    readonly classroomVisitsCount: number;
    readonly classroomVisitsAvg100: number;
    readonly classroomVisitsAcknowledgedCount: number;
    readonly openAppealsCount: number;
    readonly canteenInspectionsCount: number;
    readonly jointHealthProgramsCount: number;
    readonly healthCommitteeMinutesCount: number;
    readonly firstAidInventoryCount: number;
    readonly peTournamentsCount: number;
    readonly peEquipmentCount: number;
    readonly teacherWeeklyPlansCount: number;
    readonly activeTimetableFairness100: number;
    readonly activeBellProfilesCount: number;
    readonly coveredWaitingSlotsCount: number;
    readonly dutyRostersCount: number;
    readonly completedSafeDrillsCount: number;
    readonly safeLogRecordsCount: number;
    readonly paperlessPacketsCount: number;
    readonly paperlessSignedCount: number;
    readonly absenceExcusesCount: number;
    readonly absenceExcusesReviewedCount: number;
  };
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function bookletStatusLabelAr(progress: number): string {
  if (progress >= 85) return "مكتمل وجاهز للزيارة";
  if (progress >= 65) return "تقدم جيد";
  if (progress >= 40) return "قيد الاستكمال";
  return "يحتاج تفعيلًا عاجلًا";
}

/**
 * Aggregates STRICTLY ANONYMIZED operational & readiness metrics for an organization from MySQL 8.4.
 * NEVER touches `student_identity_vault`, `health_case_records`, `health_clinic_visits`, or any
 * clinical/student PII tables (`LOG-05, 07, 09, 11, 26`).
 */
async function aggregateSchoolReadiness(
  db: DbLike,
  organizationId: number,
  schoolNameAr: string,
  trackKey: VisitSimulationTrack,
): Promise<LiveSchoolReadinessSnapshot> {
  const track = ETEC_2026_ED2_TRACKS[trackKey];

  // Run strictly scoped, non-clinical org aggregate queries in parallel
  const [
    orgWorkItems,
    multiLinks,
    diagPairs,
    obsRows,
    openAppealsRows,
    canteenCountRow,
    jointProgramsRows,
    healthMinutesRow,
    firstAidRow,
    peTournamentsRow,
    peEquipRow,
    weeklyPlansRow,
    timetablesRows,
    bellProfilesRow,
    waitingCoveredRow,
    dutyRostersRow,
    safeDrillsRows,
    safeLogsRow,
    paperlessRows,
    excusesRows,
  ] = await Promise.all([
    db
      .select({
        id: workItems.id,
        type: workItems.type,
        status: workItems.status,
        metadata: workItems.metadata,
      })
      .from(workItems)
      .where(
        and(
          eq(workItems.ownerType, "organization"),
          eq(workItems.ownerOrganizationId, organizationId),
          isNull(workItems.deletedAt),
        ),
      ),
    db
      .select({
        framework: evidenceMultiStandardLinks.framework,
        indicatorCode: evidenceMultiStandardLinks.indicatorCode,
      })
      .from(evidenceMultiStandardLinks)
      .where(eq(evidenceMultiStandardLinks.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(diagnosticPairs)
      .where(eq(diagnosticPairs.organizationId, organizationId)),
    db
      .select({
        weightedScore100: classroomVisitObservations.weightedScore100,
        status: classroomVisitObservations.status,
      })
      .from(classroomVisitObservations)
      .where(eq(classroomVisitObservations.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(classroomVisitAppeals)
      .where(
        and(
          eq(classroomVisitAppeals.organizationId, organizationId),
          inArray(classroomVisitAppeals.status, ["pending", "under_review"]),
        ),
      ),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(healthCanteenInspections)
      .where(eq(healthCanteenInspections.organizationId, organizationId)),
    db
      .select({ status: healthJointPlanPrograms.status })
      .from(healthJointPlanPrograms)
      .where(eq(healthJointPlanPrograms.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(healthCommitteeMinutes)
      .where(eq(healthCommitteeMinutes.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(healthFirstAidInventory)
      .where(eq(healthFirstAidInventory.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(peTournaments)
      .where(eq(peTournaments.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(peEquipmentInventory)
      .where(eq(peEquipmentInventory.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(teacherWeeklyPlans)
      .where(eq(teacherWeeklyPlans.organizationId, organizationId)),
    db
      .select({
        fairnessScore: timingTimetables.fairnessScore,
        isActive: timingTimetables.isActive,
      })
      .from(timingTimetables)
      .where(eq(timingTimetables.organizationId, organizationId))
      .orderBy(desc(timingTimetables.isActive), desc(timingTimetables.id))
      .limit(5),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(timingBellProfiles)
      .where(
        and(
          eq(timingBellProfiles.organizationId, organizationId),
          eq(timingBellProfiles.isActive, true),
        ),
      ),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(timingWaitingAssignments)
      .where(
        and(
          eq(timingWaitingAssignments.organizationId, organizationId),
          inArray(timingWaitingAssignments.status, ["assigned", "accepted", "completed"]),
        ),
      ),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(timingDutyRosters)
      .where(eq(timingDutyRosters.organizationId, organizationId)),
    db
      .select({ status: timingSafeDrills.status })
      .from(timingSafeDrills)
      .where(eq(timingSafeDrills.organizationId, organizationId)),
    db
      .select({ cnt: sql<number>`count(*)` })
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, organizationId),
          eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      ),
    db
      .select({ status: parentDisclosurePackets.status })
      .from(parentDisclosurePackets)
      .where(eq(parentDisclosurePackets.organizationId, organizationId)),
    db
      .select({ status: parentAbsenceExcuses.status })
      .from(parentAbsenceExcuses)
      .where(eq(parentAbsenceExcuses.organizationId, organizationId)),
  ]);

  // Read latest self-evaluation cycle block (if exists) for explicit ratings & Compliance-8 entries
  const seWorkIds = orgWorkItems
    .filter(w => w.type === "portfolio" && w.metadata?.module === "self_evaluation")
    .map(w => w.id);

  let selfEvalRatedIndicatorsCount = 0;
  let storedCompliance8: Record<string, EtecCompliance8InputEntry> = {};

  if (seWorkIds.length > 0) {
    const [latestBlock] = await db
      .select({ data: contentBlocks.data })
      .from(contentBlocks)
      .where(
        and(
          inArray(contentBlocks.workItemId, seWorkIds),
          eq(contentBlocks.blockType, "self_evaluation_cycle"),
        ),
      )
      .orderBy(desc(contentBlocks.updatedAt), desc(contentBlocks.id))
      .limit(1);

    if (latestBlock?.data && typeof latestBlock.data === "object") {
      const data = latestBlock.data as {
        assessments?: Record<string, { level?: number | null; rationale?: string }>;
        compliance8?: Record<string, EtecCompliance8InputEntry>;
      };
      if (data.assessments && typeof data.assessments === "object") {
        for (const entry of Object.values(data.assessments)) {
          if (entry && typeof entry.level === "number" && entry.level >= 1) {
            selfEvalRatedIndicatorsCount += 1;
          }
        }
      }
      if (data.compliance8 && typeof data.compliance8 === "object") {
        storedCompliance8 = { ...data.compliance8 };
      }
    }
  }

  const totalWorkItems = orgWorkItems.length;
  const approvedWorkItems = orgWorkItems.filter(w => w.status === "approved").length;
  const multiStandardLinksCount = multiLinks.length;
  const etecCoveredIndicatorsCount = new Set(
    multiLinks
      .filter(l => l.framework === "etec_2026_v2")
      .map(l => l.indicatorCode),
  ).size;
  const complianceLinksSet = new Set(
    multiLinks
      .filter(l => l.framework === "compliance_8")
      .map(l => l.indicatorCode),
  );

  const diagnosticPairsCount = Number(diagPairs[0]?.cnt ?? 0);
  const classroomVisitsCount = obsRows.length;
  const classroomVisitsAvg100 =
    classroomVisitsCount > 0
      ? Math.round(
          obsRows.reduce((acc, r) => acc + Number(r.weightedScore100 ?? 0), 0) /
            classroomVisitsCount,
        )
      : 0;
  const classroomVisitsAcknowledgedCount = obsRows.filter(
    r => r.status === "acknowledged" || r.status === "finalized",
  ).length;
  const openAppealsCount = Number(openAppealsRows[0]?.cnt ?? 0);

  const canteenInspectionsCount = Number(canteenCountRow[0]?.cnt ?? 0);
  const jointHealthProgramsCount = jointProgramsRows.length;
  const healthCommitteeMinutesCount = Number(healthMinutesRow[0]?.cnt ?? 0);
  const firstAidInventoryCount = Number(firstAidRow[0]?.cnt ?? 0);

  const peTournamentsCount = Number(peTournamentsRow[0]?.cnt ?? 0);
  const peEquipmentCount = Number(peEquipRow[0]?.cnt ?? 0);
  const teacherWeeklyPlansCount = Number(weeklyPlansRow[0]?.cnt ?? 0);

  const activeTimetableFairness100 = Number(timetablesRows[0]?.fairnessScore ?? 0);
  const activeBellProfilesCount = Number(bellProfilesRow[0]?.cnt ?? 0);
  const coveredWaitingSlotsCount = Number(waitingCoveredRow[0]?.cnt ?? 0);
  const dutyRostersCount = Number(dutyRostersRow[0]?.cnt ?? 0);
  const completedSafeDrillsCount = safeDrillsRows.filter(
    d => d.status === "completed",
  ).length;
  const safeLogRecordsCount = Number(safeLogsRow[0]?.cnt ?? 0);

  const paperlessPacketsCount = paperlessRows.length;
  const paperlessSignedCount = paperlessRows.filter(p => p.status === "signed").length;
  const absenceExcusesCount = excusesRows.length;
  const absenceExcusesReviewedCount = excusesRows.filter(
    e => e.status === "approved" || e.status === "rejected",
  ).length;

  // Synthesize Compliance-8 merging explicit self-evaluation entries + live operational evidence
  const mergedCompliance8: Record<string, EtecCompliance8InputEntry> = { ...storedCompliance8 };
  const upgradeCompliance = (
    key: string,
    liveStatus: "met" | "partial" | "not_met",
    note: string,
  ) => {
    const rank = { not_met: 0, partial: 1, met: 2 } as const;
    const existing = mergedCompliance8[key];
    const currentStatus = existing?.status ?? "not_met";
    const resolvedStatus =
      complianceLinksSet.has(key)
        ? "met"
        : rank[liveStatus] > rank[currentStatus]
          ? liveStatus
          : currentStatus;
    mergedCompliance8[key] = {
      status: resolvedStatus,
      evidenceAssetIds: existing?.evidenceAssetIds,
      note: existing?.note || note,
    };
  };

  upgradeCompliance(
    "COMP-01",
    absenceExcusesReviewedCount > 0 || paperlessSignedCount > 0
      ? "met"
      : absenceExcusesCount > 0 || paperlessPacketsCount > 0
        ? "partial"
        : "not_met",
    "رصد المواظبة وأعذار الغياب الرقمية وتوقيعات ولي الأمر",
  );
  upgradeCompliance(
    "COMP-02",
    completedSafeDrillsCount >= 2 || (completedSafeDrillsCount >= 1 && safeLogRecordsCount >= 1)
      ? "met"
      : completedSafeDrillsCount >= 1 || safeLogRecordsCount >= 1
        ? "partial"
        : "not_met",
    "تجارب الإخلاء الفرضي SAFE-DRILL وسجلات السلامة SAFE-LOG",
  );
  upgradeCompliance(
    "COMP-03",
    approvedWorkItems >= 3 ? "met" : totalWorkItems >= 1 ? "partial" : "not_met",
    "بيانات المدرسة والمنسوبين والتكليفات والوثائق المعتمدة",
  );
  upgradeCompliance(
    "COMP-04",
    paperlessPacketsCount > 0 || healthCommitteeMinutesCount > 0 ? "met" : "partial",
    "تطبيق سياسة خصوصية المتعلم PDPL ومنع تسرب التشخيصات",
  );
  upgradeCompliance(
    "COMP-05",
    canteenInspectionsCount >= 1 && (jointHealthProgramsCount >= 1 || firstAidInventoryCount >= 1)
      ? "met"
      : canteenInspectionsCount >= 1 || jointHealthProgramsCount >= 1 || firstAidInventoryCount >= 1
        ? "partial"
        : "not_met",
    "فحص المقصف (م ن 107) وجاهزية العيادة والخطة الصحية المشتركة",
  );
  upgradeCompliance(
    "COMP-06",
    activeTimetableFairness100 >= 75 && (coveredWaitingSlotsCount >= 1 || activeBellProfilesCount >= 1)
      ? "met"
      : activeTimetableFairness100 > 0 || activeBellProfilesCount >= 1 || coveredWaitingSlotsCount >= 1
        ? "partial"
        : "not_met",
    "عدالة الجدول المدرسي وتغطية حصص الانتظار وانتظام الجرس",
  );
  upgradeCompliance(
    "COMP-07",
    diagnosticPairsCount >= 2
      ? "met"
      : diagnosticPairsCount >= 1 || classroomVisitsCount >= 1
        ? "partial"
        : "not_met",
    "القياسات التشخيصية والخطط العلاجية ونزاهة التقويم",
  );
  upgradeCompliance(
    "COMP-08",
    paperlessSignedCount >= 1 && (approvedWorkItems >= 1 || dutyRostersCount >= 1)
      ? "met"
      : paperlessPacketsCount >= 1 || totalWorkItems >= 1 || dutyRostersCount >= 1
        ? "partial"
        : "not_met",
    "الحوكمة التشغيلية وتفعيل اللجان والتواصل الأسري الرقمي",
  );

  const compliance8 = evaluateEtecCompliance8(mergedCompliance8);

  // Compute live progress % for each of the 11 ETEC Readiness Booklets (`KS-08`)
  const booklets: ReadinessBookletLiveStatus[] = ETEC_READINESS_BOOKLETS_11.map(
    (def: EtecReadinessBookletDefinition) => {
      let progress = 0;
      let liveCount = 0;
      switch (def.id) {
        case "BK-01": {
          liveCount = totalWorkItems + approvedWorkItems + dutyRostersCount;
          progress = clampPct(
            Math.min(40, totalWorkItems * 10) +
              Math.min(35, approvedWorkItems * 12) +
              Math.min(25, dutyRostersCount * 15),
          );
          break;
        }
        case "BK-02": {
          const covered = Math.max(etecCoveredIndicatorsCount, selfEvalRatedIndicatorsCount);
          liveCount = covered + multiStandardLinksCount;
          progress = clampPct(
            Math.min(60, (covered / track.expectedIndicatorCount) * 100) +
              Math.min(40, multiStandardLinksCount * 8),
          );
          break;
        }
        case "BK-03": {
          liveCount = classroomVisitsCount + teacherWeeklyPlansCount;
          progress = clampPct(
            Math.min(45, classroomVisitsCount * 18) +
              Math.min(30, classroomVisitsAvg100 * 0.3) +
              Math.min(25, teacherWeeklyPlansCount * 10),
          );
          break;
        }
        case "BK-04": {
          liveCount = diagnosticPairsCount + approvedWorkItems;
          progress = clampPct(
            Math.min(65, diagnosticPairsCount * 25) + Math.min(35, approvedWorkItems * 10),
          );
          break;
        }
        case "BK-05": {
          liveCount = compliance8.metCount + compliance8.partialCount;
          progress = clampPct(compliance8.compliancePercent);
          break;
        }
        case "BK-06": {
          liveCount =
            canteenInspectionsCount +
            jointHealthProgramsCount +
            healthCommitteeMinutesCount +
            firstAidInventoryCount;
          progress = clampPct(
            Math.min(30, canteenInspectionsCount * 20) +
              Math.min(30, jointHealthProgramsCount * 10) +
              Math.min(20, healthCommitteeMinutesCount * 15) +
              Math.min(20, firstAidInventoryCount * 10),
          );
          break;
        }
        case "BK-07": {
          liveCount = completedSafeDrillsCount + safeLogRecordsCount;
          progress = clampPct(
            Math.min(60, completedSafeDrillsCount * 30) +
              Math.min(40, safeLogRecordsCount * 20),
          );
          break;
        }
        case "BK-08": {
          liveCount = absenceExcusesCount + absenceExcusesReviewedCount + paperlessSignedCount;
          progress = clampPct(
            Math.min(40, absenceExcusesCount * 20) +
              Math.min(35, absenceExcusesReviewedCount * 20) +
              Math.min(25, paperlessSignedCount * 10),
          );
          break;
        }
        case "BK-09": {
          liveCount = peTournamentsCount + peEquipmentCount;
          progress = clampPct(
            Math.min(55, peTournamentsCount * 30) + Math.min(45, peEquipmentCount * 15),
          );
          break;
        }
        case "BK-10": {
          liveCount = paperlessPacketsCount + paperlessSignedCount;
          progress = clampPct(
            Math.min(50, paperlessPacketsCount * 18) + Math.min(50, paperlessSignedCount * 25),
          );
          break;
        }
        case "BK-11": {
          liveCount =
            (activeTimetableFairness100 > 0 ? 1 : 0) +
            activeBellProfilesCount +
            coveredWaitingSlotsCount +
            dutyRostersCount;
          progress = clampPct(
            Math.min(45, activeTimetableFairness100 * 0.45) +
              Math.min(20, activeBellProfilesCount * 20) +
              Math.min(20, coveredWaitingSlotsCount * 10) +
              Math.min(15, dutyRostersCount * 15),
          );
          break;
        }
      }

      const completedThresholdCount = Math.round(
        (progress / 100) * def.checklistItemsAr.length,
      );

      return {
        id: def.id,
        order: def.order,
        code: def.code,
        titleAr: def.titleAr,
        domainAr: def.domainAr,
        ownerRoleAr: def.ownerRoleAr,
        etecIndicatorCount: def.etecIndicatorCount,
        descriptionAr: def.descriptionAr,
        checklistItemsAr: def.checklistItemsAr,
        smartDocCodes: def.smartDocCodes,
        progressPercent: progress,
        statusAr: bookletStatusLabelAr(progress),
        liveEvidenceCount: liveCount,
        checklistReadiness: def.checklistItemsAr.map((itemAr, idx) => ({
          itemAr,
          completed: idx < completedThresholdCount,
        })),
      };
    },
  );

  const bookletById = new Map(booklets.map(b => [b.id, b]));
  const avgOf = (ids: EtecReadinessBookletId[]) =>
    clampPct(
      ids.reduce((sum, id) => sum + (bookletById.get(id)?.progressPercent ?? 0), 0) /
        ids.length,
    );

  // Domain scores mapped directly onto the 4 ETEC 2026 Ed.2 domains (weights: 25/35/25/15)
  const rawDomainScoreByKey: Record<string, number> = {
    administration: clampPct(
      avgOf(["BK-01", "BK-02", "BK-05", "BK-10", "BK-11"]) * 0.7 +
        compliance8.compliancePercent * 0.3,
    ),
    teaching_learning: clampPct(
      avgOf(["BK-03", "BK-11"]) * 0.65 +
        (classroomVisitsAvg100 > 0 ? classroomVisitsAvg100 : avgOf(["BK-03"])) * 0.35,
    ),
    learning_outcomes: clampPct(avgOf(["BK-04", "BK-08", "BK-09"])),
    school_environment: clampPct(avgOf(["BK-06", "BK-07"])),
  };

  let weightedOverall = 0;
  const domainScores: VisitSimulationDomainScore[] = SELF_EVALUATION_DOMAINS.map(domain => {
    const score100 = rawDomainScoreByKey[domain.key] ?? 0;
    const indicatorCount = track.indicators.filter(i => i.domainKey === domain.key).length;
    const levelInfo = computeEtecLevel5FromScore100(score100);
    weightedOverall += score100 * (domain.weightPercent / 100);
    return {
      domainKey: domain.key,
      domainTitleAr: domain.title,
      score100,
      level5: levelInfo.level5,
      indicatorCount,
      statusAr: levelInfo.statusAr,
    };
  });

  // Blend 85% weighted 4-domain score + 15% Compliance-8 gate score
  const overallScore100 = clampPct(
    weightedOverall * 0.85 + compliance8.compliancePercent * 0.15,
  );
  const overallLevel = computeEtecLevel5FromScore100(overallScore100);
  const averageBookletProgressPercent = clampPct(
    booklets.reduce((acc, b) => acc + b.progressPercent, 0) / booklets.length,
  );

  return {
    organizationId,
    schoolNameAr,
    trackKey,
    trackLabelAr: VISIT_SIMULATION_TRACK_LABELS_AR[trackKey],
    expectedIndicatorCount: track.expectedIndicatorCount,
    overallScore100,
    etecLevel5: overallLevel.level5,
    etecLevelLabelAr: overallLevel.labelAr,
    compliance8,
    domainScores,
    booklets,
    averageBookletProgressPercent,
    aggregates: {
      totalWorkItems,
      approvedWorkItems,
      multiStandardLinksCount,
      etecCoveredIndicatorsCount,
      selfEvalRatedIndicatorsCount,
      diagnosticPairsCount,
      classroomVisitsCount,
      classroomVisitsAvg100,
      classroomVisitsAcknowledgedCount,
      openAppealsCount,
      canteenInspectionsCount,
      jointHealthProgramsCount,
      healthCommitteeMinutesCount,
      firstAidInventoryCount,
      peTournamentsCount,
      peEquipmentCount,
      teacherWeeklyPlansCount,
      activeTimetableFairness100,
      activeBellProfilesCount,
      coveredWaitingSlotsCount,
      dutyRostersCount,
      completedSafeDrillsCount,
      safeLogRecordsCount,
      paperlessPacketsCount,
      paperlessSignedCount,
      absenceExcusesCount,
      absenceExcusesReviewedCount,
    },
  };
}

// ─── AI Synthesis + Deterministic Arabic Fallback ────────────────────────────

export interface VisitSimulationNarrativeResult {
  readonly interviewQa: readonly VisitSimulationInterviewQa[];
  readonly redFlags: readonly VisitSimulationGapFlag[];
  readonly actionPlan7Days: readonly VisitSimulationActionDay[];
  readonly aiEngineMode: VisitSimulationAiMode;
  readonly aiModelUsed: string | null;
}

export function buildDeterministicVisitSimulationNarrative(
  snapshot: LiveSchoolReadinessSnapshot,
): Omit<VisitSimulationNarrativeResult, "aiEngineMode" | "aiModelUsed"> {
  const { aggregates, compliance8, booklets, domainScores } = snapshot;

  const interviewQa: VisitSimulationInterviewQa[] = [
    {
      targetRoleAr: "مدير / مديرة المدرسة",
      questionAr: `كيف تتابع إدارة المدرسة استيفاء مؤشرات إطار ${snapshot.trackLabelAr} وبنود الامتثال الثمانية (Compliance-8)؟`,
      modelAnswerAr: `تُدار الجاهزية عبر لوحة موحدة تربط الخطة التشغيلية بشواهد الأثر المعتمدة (${aggregates.approvedWorkItems} وثيقة معتمدة و${aggregates.multiStandardLinksCount} رابط معياري)، مع نسبة امتثال حالية ${Math.round(compliance8.compliancePercent)}% ومتابعة أسبوعية لسد البنود غير المكتملة.`,
      evidenceHintAr: "كتيب BK-01 (القيادة والتخطيط) + كتيب BK-05 (الامتثال المؤسسي الثمانية)",
    },
    {
      targetRoleAr: "وكيل / وكيلة الشؤون التعليمية",
      questionAr: "ما آلية تنفيذ الزيارات الصفية وفق الـ 25 معيارًا وضمان موضوعية التقييم وحق المعلم في التظلم؟",
      modelAnswerAr: `تُنفذ الزيارات الصفية عبر استمارة موحدة من 5 مجالات و25 معيارًا موزونة من 100 (تم توثيق ${aggregates.classroomVisitsCount} زيارة بمتوسط ${aggregates.classroomVisitsAvg100}/100)، مع إتاحة اطلاع المعلم الرقمي وقناة تظلم رسمية بمهلة 5 أيام عمل سعودية.`,
      evidenceHintAr: "كتيب BK-03 (التعليم والتعلم والزيارات الصفية) + سجلات التغذية الراجعة",
    },
    {
      targetRoleAr: "وكيل / وكيلة الشؤون المدرسية",
      questionAr: "كيف تضمن المدرسة عدالة الجداول الدراسية وتغطية حصص الانتظار دون هدر لزمن التعلم؟",
      modelAnswerAr: `يُقاس الجدول المدرسي بشهادة عدالة موضوعية (الدرجة الحالية ${aggregates.activeTimetableFairness100}/100) مع ربط مباشر بسجل حصص الانتظار (${aggregates.coveredWaitingSlotsCount} حصة مغطاة) وتفعيل الجرس المدرسي والمناوبات اليومية.`,
      evidenceHintAr: "كتيب BK-11 (التشغيل والجداول العادلة) + شهادة عدالة الجدول SERS-TIM-01",
    },
    {
      targetRoleAr: "الموجه / الموجهة الصحية",
      questionAr: "كيف تطبق المدرسة معايير السلامة الصحية والمقصف (م ن 107) مع حماية خصوصية بيانات الطلبة (PDPL)؟",
      modelAnswerAr: `تُفصل البيانات السريرية في خزنة مشفرة خاصة بالمختص فقط دون كشف أي تشخيصات، وتُعرض للقيادة والمقوّم إحصاءات مجهولة الهوية فقط مع توثيق ${aggregates.canteenInspectionsCount} جولة مقصف و${aggregates.jointHealthProgramsCount} برنامجًا من الخطة الصحية المشتركة.`,
      evidenceHintAr: "كتيب BK-06 (الصحة المدرسية والمقصف) + محاضر اللجنة الصحية",
    },
    {
      targetRoleAr: "منسق الأمن والسلامة",
      questionAr: "ما مدى جاهزية المدرسة لتجارب الإخلاء الفرضي وإغلاق ملاحظات المخاطر في المبنى المدرسي؟",
      modelAnswerAr: `تم توثيق ${aggregates.completedSafeDrillsCount} تجربة إخلاء فرضي مكتملة و${aggregates.safeLogRecordsCount} سجل سلامة SAFE-LOG، مع توزيع نقاط التجمع ومراجعة دورية لطفايات الحريق ومخارج الطوارئ.`,
      evidenceHintAr: "كتيب BK-07 (الأمن والسلامة وخطط الإخلاء الفرضي SAFE-DRILL)",
    },
    {
      targetRoleAr: "لجنة التحصيل الدراسي ونافس",
      questionAr: "كيف توظف المدرسة نتائج الاختبارات التشخيصية ونافس في بناء الخطط العلاجية وقياس أثرها؟",
      modelAnswerAr: `تُحلل الاختبارات التشخيصية القبلية والبعدية (${aggregates.diagnosticPairsCount} دورة قياس تشخيصي) وتُبنى خطط علاجية موجهة للطلبة دون 60% مع متابعة الفجوات المهارية وتدريبات نافس.`,
      evidenceHintAr: "كتيب BK-04 (نواتج التعلم ونافس والخطط العلاجية)",
    },
  ];

  const redFlags: VisitSimulationGapFlag[] = [];

  for (const item of compliance8.items) {
    if (item.status !== "met") {
      redFlags.push({
        code: item.key,
        severity: item.status === "not_met" ? "critical" : "high",
        domainAr: "الامتثال المؤسسي (Compliance-8)",
        issueAr: `البند الإلزامي «${item.titleAr}» في حالة (${item.status === "not_met" ? "غير مستوفى" : "مستوفى جزئيًا"}).`,
        actionAr:
          ETEC_COMPLIANCE_8.find(c => c.key === item.key)?.requiredEvidenceHintAr ??
          "استكمال الشاهد الرسمي وربطه بملف الامتثال قبل موعد الزيارة.",
      });
    }
  }

  if (aggregates.classroomVisitsCount === 0) {
    redFlags.push({
      code: "GAP-CLASS-VISIT",
      severity: "high",
      domainAr: "التعليم والتعلم",
      issueAr: "لا توجد زيارات صفية موثقة وفق الاستمارة الموحدة ذات الـ 25 معيارًا.",
      actionAr: "تنفيذ وتوثيق زيارات صفية عاجلة لعيّنة من المعلمين وتفعيل اطلاع المعلم الرقمي.",
    });
  }

  if (aggregates.completedSafeDrillsCount < 2) {
    redFlags.push({
      code: "GAP-SAFE-DRILL",
      severity: aggregates.completedSafeDrillsCount === 0 ? "critical" : "medium",
      domainAr: "البيئة المدرسية والسلامة",
      issueAr: `عدد تجارب الإخلاء الفرضي المكتملة (${aggregates.completedSafeDrillsCount}) أقل من المستهدف الفصلي (2).`,
      actionAr: "تنفيذ تجربة إخلاء فرضي موقوتة وتوثيق زمن الإخلاء وربط التقرير بسجل SAFE-LOG.",
    });
  }

  if (aggregates.canteenInspectionsCount === 0) {
    redFlags.push({
      code: "GAP-HEALTH-107",
      severity: "high",
      domainAr: "البيئة المدرسية والصحة",
      issueAr: "لم تُسجل جولات فحص المقصف المدرسي وفق نموذج (م ن 107).",
      actionAr: "توثيق فحص المقصف (م ن 107) وجرد الإسعافات الأولية دون تضمين أي بيانات مرضية شخصية.",
    });
  }

  if (aggregates.activeTimetableFairness100 < 75) {
    redFlags.push({
      code: "GAP-TIMING-FAIRNESS",
      severity: "medium",
      domainAr: "التشغيل المدرسي",
      issueAr: `درجة عدالة الجدول المدرسي الحالية (${aggregates.activeTimetableFairness100}/100) دون عتبة التميز (75/100).`,
      actionAr: "استيراد الجدول المحدث وتوليد شهادة العدالة (/100) وتوثيق تغطية حصص الانتظار.",
    });
  }

  if (redFlags.length === 0) {
    redFlags.push({
      code: "READY-CHECK-01",
      severity: "medium",
      domainAr: "المراجعة الختامية قبل الزيارة",
      issueAr: "المؤشرات الأساسية مستوفاة؛ يُوصى بإجراء جولة محاكاة ميدانية ختامية مع المقوّم الداخلي.",
      actionAr: "إصدار باركود المقوّم الخارجي (/p/evaluator) ومراجعة ترتيب الكتيبات الـ 11 قبل يوم الزيارة.",
    });
  }

  const weakestBooklets = [...booklets]
    .sort((a, b) => a.progressPercent - b.progressPercent)
    .slice(0, 4);

  const weakestDomain = [...domainScores].sort((a, b) => a.score100 - b.score100)[0];

  const actionPlan7Days: VisitSimulationActionDay[] = [
    {
      dayNumber: 1,
      titleAr: "اليوم الأول: إغلاق فجوات الامتثال المؤسسي الحرجة (Compliance-8)",
      ownerRoleAr: "مدير / مديرة المدرسة",
      tasksAr: [
        `مراجعة بنود الامتثال الثمانية غير المكتملة (${compliance8.missingKeys.length} بنود) وتكليف أصحابها بموعد إغلاق خلال 48 ساعة.`,
        "اعتماد قرارات تشكيل اللجان المدرسية ومحاضرها ضمن كتيب BK-01 وBK-05.",
      ],
    },
    {
      dayNumber: 2,
      titleAr: "اليوم الثاني: استكمال الزيارات الصفية (25 معيارًا) وتوحيد التغذية الراجعة",
      ownerRoleAr: "وكيل / وكيلة الشؤون التعليمية",
      tasksAr: [
        "استكمال الزيارات الصفية المجدولة وتوثيق الاطلاع الرقمي للمعلمين وإغلاق أي تظلمات مفتوحة.",
        "تصدير نماذج PDF للزيارات الصفية المتميزة لإدراجها في كتيب التعليم والتعلم BK-03.",
      ],
    },
    {
      dayNumber: 3,
      titleAr: "اليوم الثالث: تدقيق نواتج التعلم والخطط العلاجية وتدريبات نافس",
      ownerRoleAr: "لجنة التحصيل الدراسي ونافس",
      tasksAr: [
        "تحديث تقارير القياس القبلي والبعدي وتوثيق أثر الخطط العلاجية للطلبة دون 60% في كتيب BK-04.",
        "التحقق من استكمال شواهد معالجة الفاقد التعليمي وربطها بمؤشرات المجال الثالث.",
      ],
    },
    {
      dayNumber: 4,
      titleAr: "اليوم الرابع: جاهزية البيئة المدرسية والصحة والمقصف والأمن والسلامة",
      ownerRoleAr: "الموجه الصحي ومنسق الأمن والسلامة",
      tasksAr: [
        "تنفيذ جولة فحص المقصف (م ن 107) وتحديث جرد حقيبة الإسعافات وبرامج الخطة المشتركة في BK-06.",
        "تنفيذ تجربة إخلاء فرضي موقوتة وتوثيق فحص المخارج والطفايات في SAFE-LOG ضمن BK-07.",
      ],
    },
    {
      dayNumber: 5,
      titleAr: "اليوم الخامس: حوكمة التشغيل والجداول العادلة ومدرسة بلا ورق والشراكة الأسرية",
      ownerRoleAr: "وكيل الشؤون المدرسية ومنسق الشراكة",
      tasksAr: [
        "تصدير شهادة عدالة الجدول المدرسي (/100) وتحديث سجلات الانتظار والمناوبة في BK-11.",
        "اعتماد أعذار الغياب المعلقة وتوثيق إحصاءات مدرسة بلا ورق والشراكة المجتمعية في BK-08 وBK-10.",
      ],
    },
    {
      dayNumber: 6,
      titleAr: `اليوم السادس: معالجة أضعف الكتيبات (${weakestBooklets.map(b => b.id).join("، ")}) ورفع جاهزية مجال ${weakestDomain?.domainTitleAr ?? "الأولوية"}`,
      ownerRoleAr: "فريق التقويم الذاتي والجودة",
      tasksAr: [
        ...weakestBooklets.slice(0, 2).map(
          b => `رفع نسبة إنجاز ${b.titleAr} (الحالية ${b.progressPercent}%) واستكمال الشواهد الناقصة.`,
        ),
        "تصدير نسخ PDF لجميع الكتيبات الـ 11 ومراجعة فهرس الشواهد الرقمية.",
      ],
    },
    {
      dayNumber: 7,
      titleAr: "اليوم السابع: بروفة المقابلات وتفعيل باركود المقوّم الخارجي (/p/evaluator)",
      ownerRoleAr: "مدير / مديرة المدرسة وفريق التميز",
      tasksAr: [
        "إجراء مقابلة محاكاة لمدة 30 دقيقة مع الإدارة والمعلمين والمنسقين باستخدام بنك الأسئلة المتوقعة.",
        "إصدار رابط وباركود المقوّم الخارجي المقيّد بالقراءة فقط والتحقق من خلوه التام من أي بيانات شخصية حساسة.",
      ],
    },
  ];

  return {
    interviewQa,
    redFlags: redFlags.slice(0, 10),
    actionPlan7Days,
  };
}

async function generateVisitSimulationNarrative(
  snapshot: LiveSchoolReadinessSnapshot,
  useAi: boolean,
): Promise<VisitSimulationNarrativeResult> {
  const fallback = buildDeterministicVisitSimulationNarrative(snapshot);
  if (!useAi) {
    return {
      ...fallback,
      aiEngineMode: "deterministic_fallback",
      aiModelUsed: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  if (typeof timer.unref === "function") timer.unref();

  try {
    // Strictly anonymized metrics payload — ZERO student/staff PII sent to AI
    const anonymizedContext = {
      track: snapshot.trackLabelAr,
      expectedIndicators: snapshot.expectedIndicatorCount,
      overallScore100: snapshot.overallScore100,
      etecLevel5: snapshot.etecLevel5,
      compliance8Percent: snapshot.compliance8.compliancePercent,
      missingComplianceKeys: snapshot.compliance8.missingKeys,
      domainScores: snapshot.domainScores.map(d => ({
        domain: d.domainTitleAr,
        score100: d.score100,
        level5: d.level5,
      })),
      weakBooklets: snapshot.booklets
        .filter(b => b.progressPercent < 70)
        .map(b => ({ id: b.id, titleAr: b.titleAr, progressPercent: b.progressPercent })),
    };

    const res = await activeVisitAiInvoker({
      taskClass: "structured_form",
      systemInstruction:
        "أنت مقوّم خبير في هيئة تقويم التعليم والتدريب (ETEC 2026 الإصدار الثاني). التزم باللغة العربية الفصحى، واستخدم مصطلح «مدير / مديرة المدرسة» فقط، ولا تذكر أي بيانات شخصية، وأعد JSON صالحاً فقط.",
      prompt: `حلّل مؤشرات الجاهزية المدرسية المجهولة الهوية التالية وأنتج JSON يحتوي على interviewQa (مصفوفة من 6 أسئلة مقابلة مع targetRoleAr, questionAr, modelAnswerAr, evidenceHintAr) و redFlags (مصفوفة فجوات مع code, severity: critical|high|medium, domainAr, issueAr, actionAr) و actionPlan7Days (7 أيام مع dayNumber, titleAr, ownerRoleAr, tasksAr):\n${JSON.stringify(anonymizedContext)}`,
      maxOutputTokens: 4096,
      signal: controller.signal,
    });

    const rawText = String(res.choices?.[0]?.message?.content ?? "").trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("AI response did not contain JSON object");
    }
    const parsed = JSON.parse(jsonMatch[0]) as {
      interviewQa?: unknown;
      redFlags?: unknown;
      actionPlan7Days?: unknown;
    };

    const qaSchema = z.array(
      z.object({
        targetRoleAr: z.string().min(2),
        questionAr: z.string().min(5),
        modelAnswerAr: z.string().min(5),
        evidenceHintAr: z.string().min(2),
      }),
    );
    const flagSchema = z.array(
      z.object({
        code: z.string().min(2),
        severity: z.enum(["critical", "high", "medium"]),
        domainAr: z.string().min(2),
        issueAr: z.string().min(5),
        actionAr: z.string().min(5),
      }),
    );
    const planSchema = z.array(
      z.object({
        dayNumber: z.number().int().min(1).max(7),
        titleAr: z.string().min(3),
        ownerRoleAr: z.string().min(2),
        tasksAr: z.array(z.string().min(3)).min(1),
      }),
    );

    const qaParsed = qaSchema.safeParse(parsed.interviewQa);
    const flagsParsed = flagSchema.safeParse(parsed.redFlags);
    const planParsed = planSchema.safeParse(parsed.actionPlan7Days);

    const scrubForbidden = (s: string) =>
      s
        .replace(/\u0642\u0627\u0626\u062f\s*\u0627\u0644\u0645\u062f\u0631\u0633\u0629/g, "مدير المدرسة")
        .replace(/\u0642\u0627\u0626\u062f\u0629\s*\u0627\u0644\u0645\u062f\u0631\u0633\u0629/g, "مديرة المدرسة")
        .replace(/\u0642\u0627\u0626\u062f\s*\u0645\u062f\u0631\u0633\u0629/g, "مدير مدرسة")
        .replace(/\u0642\u0627\u0626\u062f\u0629\s*\u0645\u062f\u0631\u0633\u0629/g, "مديرة مدرسة");

    const interviewQa =
      qaParsed.success && qaParsed.data.length >= 3
        ? qaParsed.data.map(q => ({
            targetRoleAr: scrubForbidden(q.targetRoleAr),
            questionAr: scrubForbidden(q.questionAr),
            modelAnswerAr: scrubForbidden(q.modelAnswerAr),
            evidenceHintAr: scrubForbidden(q.evidenceHintAr),
          }))
        : fallback.interviewQa;

    const redFlags =
      flagsParsed.success && flagsParsed.data.length >= 1
        ? flagsParsed.data.map(f => ({
            ...f,
            domainAr: scrubForbidden(f.domainAr),
            issueAr: scrubForbidden(f.issueAr),
            actionAr: scrubForbidden(f.actionAr),
          }))
        : fallback.redFlags;

    const actionPlan7Days =
      planParsed.success && planParsed.data.length === 7
        ? planParsed.data.map(p => ({
            ...p,
            titleAr: scrubForbidden(p.titleAr),
            ownerRoleAr: scrubForbidden(p.ownerRoleAr),
            tasksAr: p.tasksAr.map(scrubForbidden),
          }))
        : fallback.actionPlan7Days;

    return {
      interviewQa,
      redFlags,
      actionPlan7Days,
      aiEngineMode: "gemini_2026",
      aiModelUsed: res.model ?? "gemini-2026",
    };
  } catch {
    return {
      ...fallback,
      aiEngineMode: "deterministic_fallback",
      aiModelUsed: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ─── Commercial PDF HTML Builders (`headerMode: "commercial"`) ───────────────

export function buildReadinessBookletPdfHtml(input: {
  schoolNameAr: string;
  booklet: ReadinessBookletLiveStatus;
  trackLabelAr: string;
  overallScore100: number;
  etecLevelLabelAr: string;
  compliance8Percent: number;
  issuedDateIso: string;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  const { booklet } = input;
  return renderSmartDocumentHtml({
    code: booklet.code,
    titleAr: booklet.titleAr,
    subtitleAr: `كتيب جاهزية زيارة التقويم الخارجي (${booklet.id}) — ${input.trackLabelAr}`,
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
      subtitleAr: `حزمة كتيبات الجاهزية الـ 11 (${booklet.code}) — منصة SERS المستقلة`,
      linesAr: [
        `المجال: ${booklet.domainAr}`,
        `المسؤول التنظيمي: ${booklet.ownerRoleAr}`,
      ],
    },
    metaFields: [
      { label: "رمز الكتيب", value: `${booklet.id} (${booklet.code})` },
      { label: "نسبة الجاهزية الحية", value: `${booklet.progressPercent}%` },
      { label: "حالة الكتيب", value: booklet.statusAr },
      { label: "عدد المؤشرات المرتبطة", value: String(booklet.etecIndicatorCount) },
      { label: "تاريخ الإصدار", value: input.issuedDateIso },
    ],
    kpis: [
      { label: "جاهزية الكتيب", value: `${booklet.progressPercent}%` },
      { label: "مؤشر المدرسة العام", value: `${input.overallScore100} / 100` },
      { label: "الامتثال الثمانية", value: `${Math.round(input.compliance8Percent)}%` },
      { label: "الشواهد الحية", value: String(booklet.liveEvidenceCount) },
    ],
    table: {
      headers: ["م", "بند التحقق والمراجعة", "حالة الاستيفاء"],
      rows: booklet.checklistReadiness.map((c, idx) => [
        String(idx + 1),
        c.itemAr,
        c.completed ? "مستوفى وموثّق" : "قيد الاستكمال",
      ]),
      nowrapColumns: [0, 2],
    },
    sections: [
      {
        title: "نطاق الكتيب ووصفه التنفيذي",
        body: `${booklet.descriptionAr}\nالمستوى التقديري العام للمدرسة: ${input.etecLevelLabelAr}.`,
      },
      {
        title: "الوثائق الذكية المرتبطة بالكتيب",
        body: `رموز الوثائق المعتمدة في سيرس: ${booklet.smartDocCodes.join(" · ")}.\nملاحظة خصوصية (PDPL): هذا الكتيب إحصائي وتنظيمي بالكامل ولا يتضمن أي بيانات طبية أو تشخيصية فردية للطلبة.`,
      },
    ],
    signers: [
      { roleTitle: booklet.ownerRoleAr, name: "................................" },
      { roleTitle: "مدير / مديرة المدرسة", name: "................................" },
    ],
  });
}

export function buildClassroomVisitPdfHtml(input: {
  schoolNameAr: string;
  observation: ClassroomVisitObservation;
  scoreResult: ClassroomVisitScoreResult;
  appeal?: ClassroomVisitAppeal | null;
  issuedDateIso: string;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  const { observation, scoreResult, appeal } = input;
  const criteriaScores = observation.criteriaScoresJson ?? {};

  const criteriaRows = CLASSROOM_VISIT_CRITERIA_25.map(c => {
    const score = Number(criteriaScores[c.id] ?? 0);
    return [c.id, c.domainTitleAr, c.labelAr, `${score} / 5`];
  });

  const domainSummaryBody = scoreResult.domainAverages
    .map(
      d =>
        `• ${d.titleAr}: متوسط ${d.average5} / 5 (${d.score20} / 20 — ${d.percent}%)`,
    )
    .join("\n");

  const appealSectionBody = appeal
    ? `حالة التظلم: ${CLASSROOM_VISIT_APPEAL_STATUS_LABELS_AR[appeal.status]}\nالمعايير محل التظلم: ${(appeal.disputedCriteriaCodesJson ?? []).join("، ")}\nمهلة البت النظامية (5 أيام عمل): ${appeal.slaDueDateIso}${appeal.resolutionNoteAr ? `\nقرار الإدارة المدرسية: ${appeal.resolutionNoteAr}` : ""}`
    : `لا يوجد تظلم مسجل على هذه الزيارة. يحق للمعلم رفع تظلم رسمي خلال ${CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS} أيام عمل سعودية حتى تاريخ ${observation.appealDeadlineIso}.`;

  return renderSmartDocumentHtml({
    code: "SERS-CV-25",
    titleAr: "استمارة الزيارة الصفية الموحدة (25 معيارًا)",
    subtitleAr: `${CLASSROOM_VISIT_TYPE_LABELS_AR[observation.visitType]} — المادة: ${observation.subjectAr} (${observation.gradeLabelAr})`,
    schoolName: input.schoolNameAr,
    academicYear: "1448هـ",
    hijriDate: input.issuedDateIso,
    themeId: input.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: input.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    verifyCode12: observation.verifyCode12,
    commercialIssuer: {
      titleAr: input.schoolNameAr,
      subtitleAr: "استمارة الزيارة الصفية الموحدة (25 معيارًا) — منصة SERS المستقلة",
      linesAr: [
        `المعلم / المعلمة: ${observation.teacherNameAr}`,
        `الزائر / المقوّم: ${observation.observerNameAr}`,
      ],
    },
    metaFields: [
      { label: "الدرجة الموزونة", value: `${observation.weightedScore100} / 100` },
      { label: "التقدير", value: observation.performanceTierAr },
      { label: "تاريخ الزيارة", value: observation.visitDateIso },
      { label: "الحصة", value: `الحصة ${observation.periodIndex}` },
      { label: "حالة الاستمارة", value: CLASSROOM_VISIT_STATUS_LABELS_AR[observation.status] },
      { label: "رمز التحقق", value: observation.verifyCode12 },
    ],
    kpis: [
      { label: "الدرجة الموزونة", value: `${observation.weightedScore100} / 100` },
      { label: "المتوسط العام", value: `${scoreResult.averageScale5} / 5` },
      { label: "عدد المعايير", value: "25 معيارًا" },
      { label: "مهلة التظلم", value: observation.appealDeadlineIso },
    ],
    table: {
      headers: ["الرمز", "المجال", "المعيار الصفي", "الدرجة"],
      rows: criteriaRows,
      nowrapColumns: [0, 3],
    },
    sections: [
      {
        title: "ملخص متوسطات المجالات الخمسة",
        body: domainSummaryBody,
      },
      {
        title: "نقاط القوة وفرص التحسين والتوصيات",
        body: [
          `موضوع الدرس: ${observation.lessonTitleAr}`,
          `نقاط القوة: ${observation.strengthsAr || "—"}`,
          `مجالات التحسين: ${observation.improvementAreasAr || "—"}`,
          `التوصيات التطويرية: ${observation.recommendationsAr || "—"}`,
        ].join("\n"),
      },
      {
        title: "حالة اطلاع المعلم وقناة التظلم النظامية (5 أيام عمل)",
        body: `${
          observation.acknowledgedByTeacherAt
            ? `تم اطلاع المعلم إلكترونيًا بتاريخ ${observation.acknowledgedByTeacherAt.toISOString().slice(0, 10)}${observation.teacherAckNoteAr ? ` — ملاحظة المعلم: ${observation.teacherAckNoteAr}` : ""}.`
            : "بانتظار اطلاع المعلم إلكترونيًا."
        }\n${appealSectionBody}`,
      },
    ],
    signers: [
      { roleTitle: "المعلم / المعلمة", name: observation.teacherNameAr },
      { roleTitle: "الزائر التربوي", name: observation.observerNameAr },
      { roleTitle: "مدير / مديرة المدرسة", name: "................................" },
    ],
  });
}

// ─── Zod Schemas for Procedure Inputs ────────────────────────────────────────

const criteriaScoresSchema = z
  .record(z.string(), z.number().min(1).max(5))
  .superRefine((scores, ctx) => {
    for (const c of CLASSROOM_VISIT_CRITERIA_25) {
      const val = scores[c.id];
      if (typeof val !== "number" || !Number.isFinite(val) || val < 1 || val > 5) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `يجب إدخال درجة صالحة بين 1 و 5 للمعيار ${c.id}`,
          path: [c.id],
        });
      }
    }
  });

const numeralModeSchema = z.enum(["arabic_indic", "western"]).optional();

// ─── Main tRPC Router (`visitReadinessRouter`) ───────────────────────────────

export const visitReadinessRouter = router({
  // ═══ 1. AI ETEC Visit Day Simulation & 11 Readiness Booklets (`KS-08`) ═════

  runVisitSimulation: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        trackKey: z.enum(VISIT_SIMULATION_TRACKS).default("public_49"),
        useAi: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const snapshot = await aggregateSchoolReadiness(
        db,
        org.id,
        org.name,
        input.trackKey,
      );

      const narrative = await generateVisitSimulationNarrative(snapshot, input.useAi);

      const readinessSnapshotPayload: Record<string, unknown> = {
        trackKey: snapshot.trackKey,
        trackLabelAr: snapshot.trackLabelAr,
        expectedIndicatorCount: snapshot.expectedIndicatorCount,
        domainScores: snapshot.domainScores,
        compliance8: {
          metCount: snapshot.compliance8.metCount,
          partialCount: snapshot.compliance8.partialCount,
          notMetCount: snapshot.compliance8.notMetCount,
          compliancePercent: snapshot.compliance8.compliancePercent,
          missingKeys: snapshot.compliance8.missingKeys,
        },
        averageBookletProgressPercent: snapshot.averageBookletProgressPercent,
        aggregates: snapshot.aggregates,
      };

      const [inserted] = await db.insert(visitSimulationRuns).values({
        organizationId: org.id,
        trackKey: snapshot.trackKey,
        overallScore100: snapshot.overallScore100,
        etecLevel: snapshot.etecLevel5,
        etecLevelLabelAr: snapshot.etecLevelLabelAr,
        compliance8Score: Math.round(snapshot.compliance8.compliancePercent),
        readinessSnapshotJson: readinessSnapshotPayload,
        interviewQaJson: narrative.interviewQa as unknown as Array<Record<string, unknown>>,
        redFlagsJson: narrative.redFlags as unknown as Array<Record<string, unknown>>,
        actionPlan7DaysJson: narrative.actionPlan7Days as unknown as Array<Record<string, unknown>>,
        aiEngineMode: narrative.aiEngineMode,
        aiModelUsed: narrative.aiModelUsed,
        createdByUserId: ctx.user.id,
      });

      const runId = Number(inserted.insertId);
      await writeVisitAuditLog(db, {
        userId: ctx.user.id,
        action: "visit_readiness.simulation.run",
        resourceType: "visit_simulation_run",
        resourceId: runId,
        details: {
          organizationId: org.id,
          trackKey: snapshot.trackKey,
          overallScore100: snapshot.overallScore100,
          etecLevel5: snapshot.etecLevel5,
          aiEngineMode: narrative.aiEngineMode,
        },
      });

      const [savedRun] = await db
        .select()
        .from(visitSimulationRuns)
        .where(eq(visitSimulationRuns.id, runId))
        .limit(1);

      return {
        run: savedRun!,
        domainScores: snapshot.domainScores,
        compliance8: snapshot.compliance8,
        booklets: snapshot.booklets,
        interviewQa: narrative.interviewQa,
        redFlags: narrative.redFlags,
        actionPlan7Days: narrative.actionPlan7Days,
        aiEngineMode: narrative.aiEngineMode,
        aiModelUsed: narrative.aiModelUsed,
      };
    }),

  listVisitSimulations: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(50).default(15),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const rows = await db
        .select()
        .from(visitSimulationRuns)
        .where(eq(visitSimulationRuns.organizationId, org.id))
        .orderBy(desc(visitSimulationRuns.createdAt), desc(visitSimulationRuns.id))
        .limit(input.limit);

      return {
        organizationId: org.id,
        schoolNameAr: org.name,
        runs: rows,
      };
    }),

  getReadinessBooklets: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        trackKey: z.enum(VISIT_SIMULATION_TRACKS).default("public_49"),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const snapshot = await aggregateSchoolReadiness(
        db,
        org.id,
        org.name,
        input.trackKey,
      );

      return {
        organizationId: org.id,
        schoolNameAr: org.name,
        trackKey: snapshot.trackKey,
        trackLabelAr: snapshot.trackLabelAr,
        overallScore100: snapshot.overallScore100,
        etecLevel5: snapshot.etecLevel5,
        etecLevelLabelAr: snapshot.etecLevelLabelAr,
        compliance8Percent: Math.round(snapshot.compliance8.compliancePercent),
        averageProgressPercent: snapshot.averageBookletProgressPercent,
        totalBooklets: snapshot.booklets.length,
        booklets: snapshot.booklets,
      };
    }),

  exportReadinessBookletPdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        bookletId: z.enum(ETEC_READINESS_BOOKLET_IDS_11),
        trackKey: z.enum(VISIT_SIMULATION_TRACKS).default("public_49"),
        themeId: z.string().trim().max(64).optional(),
        numeralMode: numeralModeSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const snapshot = await aggregateSchoolReadiness(
        db,
        org.id,
        org.name,
        input.trackKey,
      );

      const booklet = snapshot.booklets.find(b => b.id === input.bookletId);
      if (!booklet) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "كتيب الجاهزية المطلوب غير موجود.",
        });
      }

      const issuedDateIso = getTodayRiyadhDateIso();
      const html = buildReadinessBookletPdfHtml({
        schoolNameAr: org.name,
        booklet,
        trackLabelAr: snapshot.trackLabelAr,
        overallScore100: snapshot.overallScore100,
        etecLevelLabelAr: snapshot.etecLevelLabelAr,
        compliance8Percent: snapshot.compliance8.compliancePercent,
        issuedDateIso,
        themeId: input.themeId,
        numeralMode: input.numeralMode,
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
        filename: `sers-booklet-${sanitizeFilenameSegment(booklet.id)}-${issuedDateIso}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        booklet,
        html,
      };
    }),

  // ═══ 2. Evaluator QR (`/p/evaluator/:token`) & Free Supervisor Portal ══════

  createReviewerPortalToken: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        portalKind: z.enum(REVIEWER_PORTAL_KINDS),
        titleAr: z.string().trim().min(3).max(200),
        reviewerNameAr: z.string().trim().max(160).optional(),
        reviewerAffiliationAr: z.string().trim().max(200).optional(),
        allowedBookletCodes: z.array(z.enum(ETEC_READINESS_BOOKLET_IDS_11)).max(11).optional(),
        expiresInHours: z.number().int().min(1).max(2160).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSchoolLeadershipRole(db, ctx.user.id, input.organizationId);

      const defaultHours = input.portalKind === "etec_evaluator" ? 168 : 336;
      const ttlHours = input.expiresInHours ?? defaultHours;
      const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
      const tokenPrefix = input.portalKind === "etec_evaluator" ? "ev" : "sv";
      const token = generateSecureToken(tokenPrefix);

      const allowedCodes =
        input.allowedBookletCodes && input.allowedBookletCodes.length > 0
          ? Array.from(new Set(input.allowedBookletCodes))
          : null;

      const [inserted] = await db.insert(reviewerPortalTokens).values({
        organizationId: org.id,
        portalKind: input.portalKind,
        token,
        titleAr: input.titleAr,
        reviewerNameAr: input.reviewerNameAr?.trim() || null,
        reviewerAffiliationAr: input.reviewerAffiliationAr?.trim() || null,
        allowedBookletCodesJson: allowedCodes,
        status: "active",
        expiresAt,
        accessCount: 0,
        createdByUserId: ctx.user.id,
      });

      const tokenId = Number(inserted.insertId);
      await writeVisitAuditLog(db, {
        userId: ctx.user.id,
        action: "visit_readiness.reviewer_token.create",
        resourceType: "reviewer_portal_token",
        resourceId: tokenId,
        details: {
          organizationId: org.id,
          portalKind: input.portalKind,
          expiresAt: expiresAt.toISOString(),
        },
      });

      const [row] = await db
        .select()
        .from(reviewerPortalTokens)
        .where(eq(reviewerPortalTokens.id, tokenId))
        .limit(1);

      const portalPath =
        input.portalKind === "etec_evaluator"
          ? buildEvaluatorPortalPath(token)
          : buildSupervisorPortalPath(token);

      return {
        tokenRecord: row!,
        portalPath,
        portalKindLabelAr: REVIEWER_PORTAL_KIND_LABELS_AR[input.portalKind],
      };
    }),

  listReviewerPortalTokens: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        portalKind: z.enum(REVIEWER_PORTAL_KINDS).optional(),
        status: z.enum(REVIEWER_PORTAL_STATUSES).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const conditions = [eq(reviewerPortalTokens.organizationId, org.id)];
      if (input.portalKind) {
        conditions.push(eq(reviewerPortalTokens.portalKind, input.portalKind));
      }
      if (input.status) {
        conditions.push(eq(reviewerPortalTokens.status, input.status));
      }

      const rows = await db
        .select()
        .from(reviewerPortalTokens)
        .where(and(...conditions))
        .orderBy(desc(reviewerPortalTokens.createdAt), desc(reviewerPortalTokens.id))
        .limit(100);

      const nowMs = Date.now();
      return {
        organizationId: org.id,
        tokens: rows.map(row => {
          const effectiveStatus: ReviewerPortalStatus =
            row.status === "active" && row.expiresAt.getTime() <= nowMs
              ? "expired"
              : row.status;
          const portalPath =
            row.portalKind === "etec_evaluator"
              ? buildEvaluatorPortalPath(row.token)
              : buildSupervisorPortalPath(row.token);
          return {
            ...row,
            effectiveStatus,
            portalPath,
            portalKindLabelAr: REVIEWER_PORTAL_KIND_LABELS_AR[row.portalKind],
          };
        }),
      };
    }),

  revokeReviewerPortalToken: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        tokenId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSchoolLeadershipRole(db, ctx.user.id, input.organizationId);

      const [existing] = await db
        .select()
        .from(reviewerPortalTokens)
        .where(
          and(
            eq(reviewerPortalTokens.id, input.tokenId),
            eq(reviewerPortalTokens.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رمز البوابة المطلوب غير موجود في هذه المدرسة.",
        });
      }

      const revokedAt = new Date();
      await db
        .update(reviewerPortalTokens)
        .set({
          status: "revoked",
          revokedAt,
          revokedByUserId: ctx.user.id,
        })
        .where(
          and(
            eq(reviewerPortalTokens.id, existing.id),
            eq(reviewerPortalTokens.organizationId, org.id),
          ),
        );

      await writeVisitAuditLog(db, {
        userId: ctx.user.id,
        action: "visit_readiness.reviewer_token.revoke",
        resourceType: "reviewer_portal_token",
        resourceId: existing.id,
        details: { organizationId: org.id, portalKind: existing.portalKind },
      });

      return {
        id: existing.id,
        status: "revoked" as const,
        revokedAt,
      };
    }),

  getPublicReviewerPortal: publicProcedure
    .input(
      z.object({
        token: z.string().trim().min(12).max(128),
        expectedPortalKind: z.enum(REVIEWER_PORTAL_KINDS).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const clientIp = getClientIp(ctx);
      if (!reviewerPortalPublicLimiter.allow(clientIp, input.token)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "تم تجاوز الحد المسموح لطلبات استعراض بوابة المراجعة، يرجى المحاولة لاحقًا.",
        });
      }

      const db = await requireDb();
      const [tokenRow] = await db
        .select()
        .from(reviewerPortalTokens)
        .where(eq(reviewerPortalTokens.token, input.token))
        .limit(1);

      if (!tokenRow) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${REVIEWER_PORTAL_UNAVAILABLE_CODE}: رابط بوابة المراجعة غير صالح أو منتهٍ.`,
        });
      }

      if (input.expectedPortalKind && tokenRow.portalKind !== input.expectedPortalKind) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${REVIEWER_PORTAL_UNAVAILABLE_CODE}: نوع رابط البوابة غير مطابق.`,
        });
      }

      const now = new Date();
      if (tokenRow.status !== "active") {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${REVIEWER_PORTAL_UNAVAILABLE_CODE}: تم إلغاء هذا الرابط أو انتهت صلاحيته.`,
        });
      }

      if (tokenRow.expiresAt.getTime() <= now.getTime()) {
        await db
          .update(reviewerPortalTokens)
          .set({ status: "expired" })
          .where(eq(reviewerPortalTokens.id, tokenRow.id));
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${REVIEWER_PORTAL_UNAVAILABLE_CODE}: انتهت صلاحية رابط بوابة المراجعة.`,
        });
      }

      // Atomic `accessCount + 1` update guarded by active status
      await db
        .update(reviewerPortalTokens)
        .set({
          accessCount: sql`${reviewerPortalTokens.accessCount} + 1`,
          lastAccessedAt: now,
        })
        .where(
          and(
            eq(reviewerPortalTokens.id, tokenRow.id),
            eq(reviewerPortalTokens.status, "active"),
          ),
        );

      const [refreshedToken] = await db
        .select({
          accessCount: reviewerPortalTokens.accessCount,
          lastAccessedAt: reviewerPortalTokens.lastAccessedAt,
        })
        .from(reviewerPortalTokens)
        .where(eq(reviewerPortalTokens.id, tokenRow.id))
        .limit(1);

      const [org] = await db
        .select({ id: organizations.id, name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, tokenRow.organizationId))
        .limit(1);

      if (!org) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `${REVIEWER_PORTAL_UNAVAILABLE_CODE}: بيانات المدرسة غير متاحة.`,
        });
      }

      const [latestSim] = await db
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
        .where(eq(visitSimulationRuns.organizationId, org.id))
        .orderBy(desc(visitSimulationRuns.createdAt), desc(visitSimulationRuns.id))
        .limit(1);

      const trackKey: VisitSimulationTrack = latestSim?.trackKey ?? "public_49";
      const snapshot = await aggregateSchoolReadiness(db, org.id, org.name, trackKey);

      const allowedSet =
        Array.isArray(tokenRow.allowedBookletCodesJson) &&
        tokenRow.allowedBookletCodesJson.length > 0
          ? new Set(tokenRow.allowedBookletCodesJson)
          : null;

      const visibleBooklets = snapshot.booklets
        .filter(b => !allowedSet || allowedSet.has(b.id))
        .map(b => ({
          id: b.id,
          order: b.order,
          code: b.code,
          titleAr: b.titleAr,
          domainAr: b.domainAr,
          ownerRoleAr: b.ownerRoleAr,
          etecIndicatorCount: b.etecIndicatorCount,
          progressPercent: b.progressPercent,
          statusAr: b.statusAr,
          liveEvidenceCount: b.liveEvidenceCount,
          checklistReadiness: b.checklistReadiness,
        }));

      // Strictly anonymized read-only summary — ZERO student/clinical/Vault/staff personal PII
      const publicPayload = {
        readOnly: true as const,
        portalKind: tokenRow.portalKind as ReviewerPortalKind,
        portalKindLabelAr: REVIEWER_PORTAL_KIND_LABELS_AR[tokenRow.portalKind],
        titleAr: tokenRow.titleAr,
        reviewerNameAr: tokenRow.reviewerNameAr,
        reviewerAffiliationAr: tokenRow.reviewerAffiliationAr,
        expiresAt: tokenRow.expiresAt,
        accessCount: refreshedToken?.accessCount ?? tokenRow.accessCount + 1,
        lastAccessedAt: refreshedToken?.lastAccessedAt ?? now,
        school: {
          nameAr: org.name,
        },
        readinessOverview: {
          trackKey: snapshot.trackKey,
          trackLabelAr: snapshot.trackLabelAr,
          expectedIndicatorCount: snapshot.expectedIndicatorCount,
          overallScore100: snapshot.overallScore100,
          etecLevel5: snapshot.etecLevel5,
          etecLevelLabelAr: snapshot.etecLevelLabelAr,
          averageBookletProgressPercent: snapshot.averageBookletProgressPercent,
          domainScores: snapshot.domainScores,
        },
        latestSimulation: latestSim
          ? {
              trackKey: latestSim.trackKey,
              overallScore100: latestSim.overallScore100,
              etecLevel: latestSim.etecLevel,
              etecLevelLabelAr: latestSim.etecLevelLabelAr,
              compliance8Score: latestSim.compliance8Score,
              createdAt: latestSim.createdAt,
            }
          : null,
        compliance8Summary: {
          totalCount: snapshot.compliance8.totalCount,
          metCount: snapshot.compliance8.metCount,
          partialCount: snapshot.compliance8.partialCount,
          notMetCount: snapshot.compliance8.notMetCount,
          compliancePercent: snapshot.compliance8.compliancePercent,
          isFullyCompliant: snapshot.compliance8.isFullyCompliant,
          items: snapshot.compliance8.items.map(i => ({
            key: i.key,
            ordinal: i.ordinal,
            titleAr: i.titleAr,
            status: i.status,
          })),
        },
        classroomObservationSummary: {
          totalVisits: snapshot.aggregates.classroomVisitsCount,
          averageWeightedScore100: snapshot.aggregates.classroomVisitsAvg100,
          acknowledgedCount: snapshot.aggregates.classroomVisitsAcknowledgedCount,
        },
        healthAndSafetyOperationalSummary: {
          canteenInspectionsCount: snapshot.aggregates.canteenInspectionsCount,
          jointHealthProgramsCount: snapshot.aggregates.jointHealthProgramsCount,
          healthCommitteeMinutesCount: snapshot.aggregates.healthCommitteeMinutesCount,
          completedSafeDrillsCount: snapshot.aggregates.completedSafeDrillsCount,
          safeLogRecordsCount: snapshot.aggregates.safeLogRecordsCount,
          paperlessSignedCount: snapshot.aggregates.paperlessSignedCount,
          activeTimetableFairness100: snapshot.aggregates.activeTimetableFairness100,
          pdplPrivacyNoticeAr:
            "حمايةً للخصوصية وفق نظام حماية البيانات الشخصية (PDPL)، تعرض هذه البوابة مؤشرات جاهزية مدرسية مجمّعة ومجهولة الهوية للقراءة فقط دون أي سجلات طبية أو بيانات طلابية فردية.",
        },
        booklets: visibleBooklets,
      };

      // Defense-in-depth clinical PII check
      if (containsMedicalDiagnosisLeak(JSON.stringify(publicPayload))) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "تم حجب الاستجابة تلقائيًا بواسطة جدار حماية الخصوصية الطبية (PDPL).",
        });
      }

      return publicPayload;
    }),

  // ═══ 3. 25-Criteria Classroom Observation & Formal Teacher Appeal (`C-07`) ═

  createClassroomVisit: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        teacherUserId: z.number().int().positive(),
        subjectAr: z.string().trim().min(2).max(120),
        gradeLabelAr: z.string().trim().min(1).max(120),
        lessonTitleAr: z.string().trim().min(3).max(240),
        visitDateIso: z
          .string()
          .regex(ISO_DATE_RE, "صيغة تاريخ الزيارة يجب أن تكون YYYY-MM-DD")
          .optional(),
        periodIndex: z.number().int().min(1).max(10).default(1),
        visitType: z.enum(CLASSROOM_VISIT_TYPES).default("planned"),
        criteriaScores: criteriaScoresSchema,
        strengthsAr: z.string().trim().max(2000).optional(),
        improvementAreasAr: z.string().trim().max(2000).optional(),
        recommendationsAr: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org, membership } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      // Formal visits require school leadership/observer role; peer visits allow any active org member observing another member
      const isLeader = await isSchoolLeadershipUser(
        db,
        org.id,
        ctx.user.id,
        membership.role,
        false,
      );
      if (!isLeader && input.visitType !== "peer") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `${VISIT_LEADERSHIP_FORBIDDEN_CODE}: توثيق الزيارات الصفية الرسمية مقتصر على مدير / مديرة المدرسة أو الوكيل أو المشرف النشط في المدرسة.`,
        });
      }

      if (input.visitType === "peer" && input.teacherUserId === ctx.user.id) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن للمعلم توثيق زيارة تبادل خبرات لنفسه.",
        });
      }

      // STRICT cross-org IDOR guard: verify `teacherUserId` has an ACTIVE membership in `org.id`!
      const [teacherMembership] = await db
        .select({
          membershipId: memberships.id,
          userId: users.id,
          teacherName: users.name,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.organizationId, org.id),
            eq(memberships.userId, input.teacherUserId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1);

      if (!teacherMembership) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `${TEACHER_NOT_ACTIVE_IN_ORG_CODE}: المعلم المحدد ليس عضوًا نشطًا في هذه المدرسة.`,
        });
      }

      const [observerUser] = await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, ctx.user.id))
        .limit(1);

      const scoreResult = computeClassroomVisitScore(input.criteriaScores);
      const visitDateIso = input.visitDateIso ?? getTodayRiyadhDateIso();
      const appealDeadlineIso = computeSaudiWorkingDaysDeadlineIso(
        visitDateIso,
        CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS,
      );

      const domainAveragesRecord: Record<string, number> = {};
      for (const d of scoreResult.domainAverages) {
        domainAveragesRecord[d.domainId] = d.average5;
      }

      const normalizedScores: Record<string, number> = {};
      for (const c of CLASSROOM_VISIT_CRITERIA_25) {
        normalizedScores[c.id] = Number(input.criteriaScores[c.id]!);
      }

      const verifyCode12 = generateVerifyCode12();
      const teacherNameAr = (teacherMembership.teacherName || `معلم #${input.teacherUserId}`).trim();
      const observerNameAr = (observerUser?.name || ctx.user.name || `مقوّم #${ctx.user.id}`).trim();

      const [inserted] = await db.insert(classroomVisitObservations).values({
        organizationId: org.id,
        teacherUserId: input.teacherUserId,
        observerUserId: ctx.user.id,
        teacherNameAr,
        observerNameAr,
        subjectAr: input.subjectAr,
        gradeLabelAr: input.gradeLabelAr,
        lessonTitleAr: input.lessonTitleAr,
        visitDateIso,
        periodIndex: input.periodIndex,
        visitType: input.visitType as ClassroomVisitType,
        criteriaScoresJson: normalizedScores,
        domainAveragesJson: domainAveragesRecord,
        weightedScore100: Math.round(scoreResult.weightedScore100),
        performanceTierAr: scoreResult.gradeLabelAr,
        strengthsAr: input.strengthsAr?.trim() || null,
        improvementAreasAr: input.improvementAreasAr?.trim() || null,
        recommendationsAr: input.recommendationsAr?.trim() || null,
        status: "submitted",
        appealDeadlineIso,
        verifyCode12,
      });

      const obsId = Number(inserted.insertId);
      await writeVisitAuditLog(db, {
        userId: ctx.user.id,
        action: "visit_readiness.classroom_visit.create",
        resourceType: "classroom_visit_observation",
        resourceId: obsId,
        details: {
          organizationId: org.id,
          teacherUserId: input.teacherUserId,
          weightedScore100: scoreResult.weightedScore100,
          visitType: input.visitType,
        },
      });

      const [saved] = await db
        .select()
        .from(classroomVisitObservations)
        .where(eq(classroomVisitObservations.id, obsId))
        .limit(1);

      return {
        observation: saved!,
        scoreResult,
      };
    }),

  listClassroomVisits: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        teacherUserId: z.number().int().positive().optional(),
        status: z.enum(CLASSROOM_VISIT_STATUSES).optional(),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org, membership } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const isLeader = await isSchoolLeadershipUser(
        db,
        org.id,
        ctx.user.id,
        membership.role,
        false,
      );

      const conditions = [eq(classroomVisitObservations.organizationId, org.id)];

      if (isLeader) {
        if (input.teacherUserId !== undefined) {
          conditions.push(eq(classroomVisitObservations.teacherUserId, input.teacherUserId));
        }
      } else {
        // Non-leader teacher/observer sees ONLY visits where they are the observed teacher or observer
        conditions.push(
          or(
            eq(classroomVisitObservations.teacherUserId, ctx.user.id),
            eq(classroomVisitObservations.observerUserId, ctx.user.id),
          )!,
        );
      }

      if (input.status) {
        conditions.push(eq(classroomVisitObservations.status, input.status));
      }

      const observations = await db
        .select()
        .from(classroomVisitObservations)
        .where(and(...conditions))
        .orderBy(
          desc(classroomVisitObservations.visitDateIso),
          desc(classroomVisitObservations.id),
        )
        .limit(input.limit);

      const obsIds = observations.map(o => o.id);
      const appeals =
        obsIds.length > 0
          ? await db
              .select()
              .from(classroomVisitAppeals)
              .where(
                and(
                  eq(classroomVisitAppeals.organizationId, org.id),
                  inArray(classroomVisitAppeals.observationId, obsIds),
                ),
              )
              .orderBy(desc(classroomVisitAppeals.id))
          : [];

      const appealsByObs = new Map<number, ClassroomVisitAppeal[]>();
      for (const a of appeals) {
        const list = appealsByObs.get(a.observationId) ?? [];
        list.push(a);
        appealsByObs.set(a.observationId, list);
      }

      return {
        organizationId: org.id,
        viewerScope: isLeader ? ("organization" as const) : ("self_or_observer" as const),
        visits: observations.map(obs => {
          const obsAppeals = appealsByObs.get(obs.id) ?? [];
          const activeAppeal =
            obsAppeals.find(a => a.status === "pending" || a.status === "under_review") ??
            null;
          const domainAverages: ClassroomVisitDomainAverage[] = CLASSROOM_VISIT_DOMAINS_5.map(
            d => {
              const avg5 = Number(obs.domainAveragesJson?.[d.id] ?? 0);
              return {
                domainId: d.id,
                titleAr: d.titleAr,
                average5: avg5,
                score20: Math.round((avg5 / 5) * d.weightPercent * 100) / 100,
                percent: Math.round((avg5 / 5) * 100),
              };
            },
          );
          return {
            ...obs,
            statusLabelAr: CLASSROOM_VISIT_STATUS_LABELS_AR[obs.status],
            visitTypeLabelAr: CLASSROOM_VISIT_TYPE_LABELS_AR[obs.visitType],
            domainAverages,
            activeAppeal,
            appeals: obsAppeals,
          };
        }),
      };
    }),

  acknowledgeClassroomVisit: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        observationId: z.number().int().positive(),
        teacherAckNoteAr: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const [obs] = await db
        .select()
        .from(classroomVisitObservations)
        .where(
          and(
            eq(classroomVisitObservations.id, input.observationId),
            eq(classroomVisitObservations.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!obs) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "استمارة الزيارة الصفية غير موجودة في هذه المدرسة.",
        });
      }

      if (obs.teacherUserId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `${VISIT_TEACHER_ONLY_CODE}: لا يحق سوى للمعلم المعني بالزيارة الصفية تأكيد الاطلاع عليها.`,
        });
      }

      if (obs.status === "appealed" || obs.status === "finalized") {
        throw new TRPCError({
          code: "CONFLICT",
          message: "لا يمكن تعديل حالة الاطلاع بعد فتح تظلم أو اعتماد الاستمارة نهائيًا.",
        });
      }

      const now = new Date();
      await db
        .update(classroomVisitObservations)
        .set({
          status: "acknowledged",
          acknowledgedByTeacherAt: now,
          teacherAckNoteAr: input.teacherAckNoteAr?.trim() || null,
        })
        .where(
          and(
            eq(classroomVisitObservations.id, obs.id),
            eq(classroomVisitObservations.organizationId, org.id),
          ),
        );

      await writeVisitAuditLog(db, {
        userId: ctx.user.id,
        action: "visit_readiness.classroom_visit.acknowledge",
        resourceType: "classroom_visit_observation",
        resourceId: obs.id,
        details: { organizationId: org.id },
      });

      const [updated] = await db
        .select()
        .from(classroomVisitObservations)
        .where(eq(classroomVisitObservations.id, obs.id))
        .limit(1);

      return { observation: updated! };
    }),

  submitVisitAppeal: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        observationId: z.number().int().positive(),
        disputedCriteriaCodes: z
          .array(z.string().trim().min(2).max(16))
          .min(1)
          .max(25)
          .superRefine((codes, ctx) => {
            for (const code of codes) {
              if (!CLASSROOM_VISIT_CRITERIA_BY_ID[code]) {
                ctx.addIssue({
                  code: z.ZodIssueCode.custom,
                  message: `رمز المعيار غير معتمد: ${code}`,
                });
              }
            }
          }),
        reasonAr: z.string().trim().min(10).max(2500),
        supportingEvidenceNoteAr: z.string().trim().max(1500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const [obs] = await db
        .select()
        .from(classroomVisitObservations)
        .where(
          and(
            eq(classroomVisitObservations.id, input.observationId),
            eq(classroomVisitObservations.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!obs) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "استمارة الزيارة الصفية غير موجودة في هذه المدرسة.",
        });
      }

      // Strictly ONLY the observed `teacherUserId` can appeal
      if (obs.teacherUserId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `${VISIT_TEACHER_ONLY_CODE}: رفع التظلم الرسمي على الزيارة الصفية مقتصر حصرًا على المعلم المعني بالزيارة.`,
        });
      }

      if (obs.status === "finalized") {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "VISIT_OBSERVATION_FINALIZED: تم اعتماد استمارة الزيارة الصفية نهائيًا ولا يمكن رفع تظلم جديد عليها.",
        });
      }

      const uniqueDisputedCodes = Array.from(new Set(input.disputedCriteriaCodes));
      const slaDueDateIso = computeSaudiWorkingDaysDeadlineIso(
        getTodayRiyadhDateIso(),
        CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS,
      );
      const activeLockKey = `active:${obs.id}`;

      try {
        const appealId = await db.transaction(async tx => {
          const [lockedObs] = await tx
            .select({ id: classroomVisitObservations.id, status: classroomVisitObservations.status })
            .from(classroomVisitObservations)
            .where(
              and(
                eq(classroomVisitObservations.id, obs.id),
                eq(classroomVisitObservations.organizationId, org.id),
              ),
            )
            .limit(1)
            .for("update");

          if (!lockedObs) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "استمارة الزيارة الصفية غير موجودة في هذه المدرسة.",
            });
          }

          if (lockedObs.status === "finalized") {
            throw new TRPCError({
              code: "CONFLICT",
              message:
                "VISIT_OBSERVATION_FINALIZED: تم اعتماد استمارة الزيارة الصفية نهائيًا ولا يمكن رفع تظلم جديد عليها.",
            });
          }

          const [existingOpen] = await tx
            .select({ id: classroomVisitAppeals.id })
            .from(classroomVisitAppeals)
            .where(
              and(
                eq(classroomVisitAppeals.organizationId, org.id),
                eq(classroomVisitAppeals.observationId, obs.id),
                inArray(classroomVisitAppeals.status, ["pending", "under_review"]),
              ),
            )
            .limit(1);

          if (existingOpen) {
            throw new TRPCError({
              code: "CONFLICT",
              message: `${CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE}: يوجد تظلم نشط بالفعل لهذه الزيارة الصفية ولا يمكن رفع تظلم مكرر قبل البت فيه.`,
            });
          }

          const [inserted] = await tx.insert(classroomVisitAppeals).values({
            organizationId: org.id,
            observationId: obs.id,
            teacherUserId: ctx.user.id,
            disputedCriteriaCodesJson: uniqueDisputedCodes,
            reasonAr: input.reasonAr,
            supportingEvidenceNoteAr: input.supportingEvidenceNoteAr?.trim() || null,
            status: "pending",
            activeLockKey,
            slaDueDateIso,
          });

          await tx
            .update(classroomVisitObservations)
            .set({ status: "appealed" })
            .where(
              and(
                eq(classroomVisitObservations.id, obs.id),
                eq(classroomVisitObservations.organizationId, org.id),
              ),
            );

          await writeVisitAuditLog(tx, {
            userId: ctx.user.id,
            action: "visit_readiness.classroom_visit.appeal.submit",
            resourceType: "classroom_visit_appeal",
            resourceId: Number(inserted.insertId),
            details: {
              organizationId: org.id,
              observationId: obs.id,
              disputedCount: uniqueDisputedCodes.length,
              slaDueDateIso,
            },
          });

          return Number(inserted.insertId);
        });

        const [savedAppeal] = await db
          .select()
          .from(classroomVisitAppeals)
          .where(eq(classroomVisitAppeals.id, appealId))
          .limit(1);

        return {
          appeal: savedAppeal!,
          statusLabelAr: CLASSROOM_VISIT_APPEAL_STATUS_LABELS_AR[savedAppeal!.status],
        };
      } catch (err) {
        if (err instanceof TRPCError) throw err;
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE}: يوجد تظلم نشط بالفعل لهذه الزيارة الصفية.`,
          });
        }
        throw err;
      }
    }),

  resolveVisitAppeal: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        appealId: z.number().int().positive(),
        decision: z.enum(["upheld", "partially_upheld", "dismissed"]),
        resolutionNoteAr: z.string().trim().min(5).max(2500),
        adjustedWeightedScore100: z.number().int().min(0).max(100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      // Strictly ONLY active school admin / principal / vice-principal
      const { org } = await assertSchoolLeadershipRole(db, ctx.user.id, input.organizationId, {
        strictAdminOnly: true,
        messageAr: `${VISIT_LEADERSHIP_FORBIDDEN_CODE}: البت في تظلمات الزيارات الصفية مقتصر على مدير / مديرة المدرسة أو الوكيل أو مسؤول المنشأة فقط.`,
      });

      const [appeal] = await db
        .select()
        .from(classroomVisitAppeals)
        .where(
          and(
            eq(classroomVisitAppeals.id, input.appealId),
            eq(classroomVisitAppeals.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!appeal) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "طلب التظلم المطلوب غير موجود في هذه المدرسة.",
        });
      }

      if (appeal.status !== "pending" && appeal.status !== "under_review") {
        throw new TRPCError({
          code: "CONFLICT",
          message: "تم البت في هذا التظلم مسبقًا وإغلاقه.",
        });
      }

      const resolvedAt = new Date();
      const applyAdjustedScore =
        (input.decision === "upheld" || input.decision === "partially_upheld") &&
        input.adjustedWeightedScore100 !== undefined;

      const resolvedTierAr = (score: number) =>
        score >= 90
          ? "متميز"
          : score >= 80
            ? "متقدم"
            : score >= 65
              ? "جيد / يحتاج تطويرًا محددًا"
              : "يحتاج خطة دعم مهني";

      await db.transaction(async tx => {
        await tx
          .update(classroomVisitAppeals)
          .set({
            status: input.decision,
            activeLockKey: null,
            resolvedByUserId: ctx.user.id,
            resolutionNoteAr: input.resolutionNoteAr,
            adjustedWeightedScore100: applyAdjustedScore
              ? input.adjustedWeightedScore100!
              : null,
            resolvedAt,
          })
          .where(
            and(
              eq(classroomVisitAppeals.id, appeal.id),
              eq(classroomVisitAppeals.organizationId, org.id),
            ),
          );

        const obsPatch: Partial<typeof classroomVisitObservations.$inferInsert> = {
          status: "finalized" as ClassroomVisitStatus,
        };
        if (applyAdjustedScore) {
          obsPatch.weightedScore100 = input.adjustedWeightedScore100!;
          obsPatch.performanceTierAr = resolvedTierAr(input.adjustedWeightedScore100!);
        }

        await tx
          .update(classroomVisitObservations)
          .set(obsPatch)
          .where(
            and(
              eq(classroomVisitObservations.id, appeal.observationId),
              eq(classroomVisitObservations.organizationId, org.id),
            ),
          );

        await writeVisitAuditLog(tx, {
          userId: ctx.user.id,
          action: "visit_readiness.classroom_visit.appeal.resolve",
          resourceType: "classroom_visit_appeal",
          resourceId: appeal.id,
          details: {
            organizationId: org.id,
            observationId: appeal.observationId,
            decision: input.decision,
            adjustedWeightedScore100: applyAdjustedScore
              ? input.adjustedWeightedScore100!
              : null,
          },
        });
      });

      const [updatedAppeal] = await db
        .select()
        .from(classroomVisitAppeals)
        .where(eq(classroomVisitAppeals.id, appeal.id))
        .limit(1);

      const [updatedObs] = await db
        .select()
        .from(classroomVisitObservations)
        .where(eq(classroomVisitObservations.id, appeal.observationId))
        .limit(1);

      return {
        appeal: updatedAppeal!,
        observation: updatedObs!,
        statusLabelAr: CLASSROOM_VISIT_APPEAL_STATUS_LABELS_AR[updatedAppeal!.status],
      };
    }),

  exportClassroomVisitPdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        observationId: z.number().int().positive(),
        themeId: z.string().trim().max(64).optional(),
        numeralMode: numeralModeSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org, membership } = await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const [obs] = await db
        .select()
        .from(classroomVisitObservations)
        .where(
          and(
            eq(classroomVisitObservations.id, input.observationId),
            eq(classroomVisitObservations.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!obs) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "استمارة الزيارة الصفية غير موجودة في هذه المدرسة.",
        });
      }

      const isLeader = await isSchoolLeadershipUser(
        db,
        org.id,
        ctx.user.id,
        membership.role,
        false,
      );
      if (!isLeader && obs.teacherUserId !== ctx.user.id && obs.observerUserId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "لا تملك صلاحية تصدير استمارة زيارة صفية تخص معلمًا آخر.",
        });
      }

      const [latestAppeal] = await db
        .select()
        .from(classroomVisitAppeals)
        .where(
          and(
            eq(classroomVisitAppeals.organizationId, org.id),
            eq(classroomVisitAppeals.observationId, obs.id),
          ),
        )
        .orderBy(desc(classroomVisitAppeals.id))
        .limit(1);

      const scoreResult = computeClassroomVisitScore(obs.criteriaScoresJson);
      const issuedDateIso = getTodayRiyadhDateIso();

      const html = buildClassroomVisitPdfHtml({
        schoolNameAr: org.name,
        observation: obs,
        scoreResult,
        appeal: latestAppeal ?? null,
        issuedDateIso,
        themeId: input.themeId,
        numeralMode: input.numeralMode,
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
        filename: `sers-classroom-visit-${obs.id}-${obs.verifyCode12}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        observation: obs,
        html,
      };
    }),
});

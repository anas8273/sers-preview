/**
 * SERS v8.2-S11 — 5-Track Saudi High School Algorithmic Timetable Solver tRPC Router
 * (`CSP + Kempe-Chain + LNS` in `worker_threads` + Mid-Term Repair >=95% + Care Cards PDPL)
 *
 * Security, Privacy & Saudi MoE Invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on ALL org endpoints.
 * - Solver mutations & Care Cards (`listCareCards`, `saveCareCard`, `deleteCareCard`,
 *   `solveSchoolTimetable`, `repairMidTermTimetable`, `applyKempeSwap`, `publishSolverRun`)
 *   are strictly restricted to active school owners, admins, principals, or vice-principals
 *   (`SOLVER_ADMIN_FORBIDDEN`); regular teachers/non-admins receive `FORBIDDEN`.
 * - Cross-org IDOR isolation: every `runId`, `baseRunId`, `baseTimetableId`, and `careCardId`
 *   lookup filters strictly by `organizationId = org.id` (`NOT_FOUND` on mismatch).
 * - PDPL Zero-Diagnosis Guard: `containsMedicalDiagnosisLeak` blocks ANY clinical/medical
 *   diagnosis text in Care Cards (`operationalNoteAr`, `ruleLabelAr`, `teacherNameAr`) and
 *   inline solver Care Card payloads (`CARE_CARD_MEDICAL_LEAK_BLOCKED`).
 * - Independent commercial SERS PDFs (`headerMode: "commercial"`, `showMinistryLogo: false`),
 *   official Saudi MoE terminology (`مدير المدرسة` / `مديرة المدرسة`), zero forbidden copy.
 */

import { and, asc, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import { timingTimetables, timingTimetableSlots } from "../drizzle/sch-timing";
import { auditLogs } from "../drizzle/schema";
import { workAssignments } from "../drizzle/school-modules";
import {
  timingCareCards,
  timingSolverRuns,
  type SolverRunDiffSummary,
  type SolverRunInputSummary,
  type TimingCareCard,
  type TimingSolverRun,
} from "../drizzle/timetable-solver";
import type { NumeralMode } from "../shared/arabic-plural";
import {
  ACTIVITY_SCHEDULE_MODE_LABELS_AR,
  ACTIVITY_SCHEDULE_MODES,
  buildSample5TrackHighSchoolProblem,
  CARE_CARD_PRIORITY_LABELS_AR,
  CARE_CARD_PRIORITY_LEVELS,
  CARE_CARD_RULE_CODES,
  CARE_CARD_RULE_DESCRIPTIONS_AR,
  CARE_CARD_RULE_LABELS_AR,
  computeFloorSwitchMetrics,
  dayPeriodCoordSchema,
  DEFAULT_ACTIVITY_SLOT,
  MAX_KEMPE_DEPTH,
  MAX_SOLVER_CLASSES,
  MAX_SOLVER_SLOTS,
  MAX_SOLVER_TEACHERS,
  MAX_SOLVER_TIME_MS,
  MIDTERM_CHANGE_KIND_LABELS_AR,
  MIDTERM_CHANGE_KINDS,
  SAUDI_HS_TRACK_CODES,
  SAUDI_HS_TRACK_LABELS_AR,
  SAUDI_HS_TRACKS_5,
  SOLVER_ROOM_KIND_LABELS_AR,
  SOLVER_ROOM_KINDS,
  solvedSlotsToImportedSlots,
  solverCareCardSchema,
  solveTimetableInputSchema,
  type ActivityScheduleMode,
  type CareCardRuleCode,
  type MidTermRepairInput,
  type SaudiHsTrackCode,
  type SolvedTimetableSlot,
  type SolverCareCard,
  type SolverClassInput,
  type SolverLessonDemand,
  type SolverRoomInput,
  type SolverTeacherInput,
  type SolveTimetableInput,
} from "../shared/hs-tracks-solver-contracts";
import {
  COMPLEX_STAGE_KEYS,
  computeTimetableFairnessScore,
  normalizeArabicPersonName,
  SAUDI_SCHOOL_DAYS,
  type TimetableFairnessReport,
} from "../shared/sch-timing-contracts";
import {
  containsMedicalDiagnosisLeak,
  findMedicalDiagnosisLeaks,
} from "../shared/school-health-contracts";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import { applyKempeChainSwap } from "./v8-timetable-solver-core";
import {
  runMidTermRepairInWorker,
  runSolveTimetableInWorker,
} from "./v8-timetable-solver.worker";

// ─── Structured Error Codes ──────────────────────────────────────────────────

export const SOLVER_ADMIN_FORBIDDEN_CODE = "SOLVER_ADMIN_FORBIDDEN" as const;
export const CARE_CARD_MEDICAL_LEAK_BLOCKED_CODE =
  "CARE_CARD_MEDICAL_LEAK_BLOCKED" as const;
export const SOLVER_RATE_LIMIT_EXCEEDED_CODE =
  "SOLVER_RATE_LIMIT_EXCEEDED" as const;

// ─── Rate Limiters (CPU-Intensive Solver Protection) ─────────────────────────

function createSolverLimiter(maxIpAttempts = 40, maxTokenAttempts = 20) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

let solverRunLimiter = createSolverLimiter();

/** Test-only helper to configure/reset timetable solver rate limiters deterministically. */
export function resetTimetableSolverRateLimitersForTests(options?: {
  maxIpAttempts?: number;
  maxTokenAttempts?: number;
}) {
  solverRunLimiter = createSolverLimiter(
    options?.maxIpAttempts ?? 40,
    options?.maxTokenAttempts ?? 20,
  );
}

// ─── Internal Types & Authorization Helpers ──────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

const SOLVER_ADMIN_ROLE_PACKS = new Set<string>([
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

function getClientIp(ctx: TrpcContext): string {
  const forwarded = ctx.req?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
}

function sanitizeFilenameSegment(raw: string): string {
  const ascii = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || "sers-solver";
}

function enforceSolverRateLimit(ctx: TrpcContext, orgId: number, userId: number) {
  const ip = getClientIp(ctx);
  const token = `solver:org:${orgId}:user:${userId}`;
  if (!solverRunLimiter.allow(ip, token)) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `${SOLVER_RATE_LIMIT_EXCEEDED_CODE}: تم تجاوز الحد المؤقت لتشغيل محرك الجداول. يرجى الانتظار قليلاً ثم إعادة المحاولة.`,
    });
  }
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
): Promise<{
  org: { id: number; name: string };
  membership: { id: number; role: string; status: string };
}> {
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
    membership: {
      id: first.membershipId,
      role: first.role,
      status: first.status,
    },
  };
}

/**
 * Strictly restricts Timetable Solver mutations and Care Cards to active school
 * owners, admins, principals, or vice-principals (`SOLVER_ADMIN_FORBIDDEN`).
 */
async function assertSolverAdminRole(
  db: DbLike,
  userId: number,
  requestedOrganizationId?: number,
) {
  const { org, membership } = await resolveActiveOrg(
    db,
    userId,
    requestedOrganizationId,
  );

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
    a =>
      isAssignmentWritableNow(a, now) &&
      SOLVER_ADMIN_ROLE_PACKS.has(a.rolePackId),
  );

  if (!hasAdminPack) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `${SOLVER_ADMIN_FORBIDDEN_CODE}: صلاحية محرك الجداول وبطاقات الرعاية التشغيلية مقتصرة على مدير المدرسة أو الوكيل أو مسؤول المنشأة فقط.`,
    });
  }

  return { org, membership };
}

function assertNonMedicalCareCardText(
  fields: ReadonlyArray<{ label: string; value?: string | null }>,
) {
  for (const field of fields) {
    if (!field.value) continue;
    if (containsMedicalDiagnosisLeak(field.value)) {
      const leaks = findMedicalDiagnosisLeaks(field.value);
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `${CARE_CARD_MEDICAL_LEAK_BLOCKED_CODE}: يُحظر إدخال أي تشخيص طبي أو مصطلح سريري في بطاقات الرعاية التشغيلية التزاماً بنظام حماية البيانات الشخصية (PDPL). الحقل المخالف: ${field.label}${leaks.length > 0 ? ` (${leaks.length})` : ""}.`,
      });
    }
  }
}

async function writeSolverAuditLog(
  db: DbLike,
  params: {
    userId: number;
    action: string;
    resourceType: string;
    resourceId?: string | number;
    metadata: Record<string, string | number | boolean | null>;
  },
) {
  await db.insert(auditLogs).values({
    actorUserId: params.userId,
    action: params.action,
    resourceType: params.resourceType,
    resourceId:
      params.resourceId !== undefined ? String(params.resourceId) : null,
    metadata: params.metadata,
  });
}

// ─── Care Card & Run Formatters ──────────────────────────────────────────────

function isValidCareCardRuleCode(code: string): code is CareCardRuleCode {
  return (CARE_CARD_RULE_CODES as readonly string[]).includes(code);
}

function formatCareCardView(row: TimingCareCard) {
  const validCode: CareCardRuleCode = isValidCareCardRuleCode(row.ruleCode)
    ? row.ruleCode
    : "no_period_1";
  return {
    id: row.id,
    organizationId: row.organizationId,
    teacherKey: row.teacherKey,
    teacherNameAr: row.teacherNameAr,
    ruleCode: validCode,
    ruleLabelAr: row.ruleLabelAr || CARE_CARD_RULE_LABELS_AR[validCode],
    priorityLevel: row.priorityLevel,
    priorityLabelAr: CARE_CARD_PRIORITY_LABELS_AR[row.priorityLevel],
    operationalNoteAr: row.operationalNoteAr ?? null,
    isActive: row.isActive,
    createdByUserId: row.createdByUserId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function dbCareCardsToSolverCards(rows: readonly TimingCareCard[]): SolverCareCard[] {
  const out: SolverCareCard[] = [];
  for (const row of rows) {
    if (!row.isActive) continue;
    if (!isValidCareCardRuleCode(row.ruleCode)) continue;
    out.push({
      id: `db_cc_${row.id}`,
      teacherKey: row.teacherKey,
      teacherNameAr: row.teacherNameAr,
      ruleCode: row.ruleCode,
      ruleLabelAr: row.ruleLabelAr,
      priorityLevel: row.priorityLevel,
      operationalNoteAr: row.operationalNoteAr ?? undefined,
      isActive: true,
    });
  }
  return out;
}

function mergeCareCards(
  orgCards: readonly SolverCareCard[],
  inlineCards: readonly z.input<typeof solverCareCardSchema>[],
): SolverCareCard[] {
  const byKey = new Map<string, SolverCareCard>();
  for (const c of inlineCards) {
    if (c.isActive === false) continue;
    const normalized: SolverCareCard = {
      ...c,
      priorityLevel: c.priorityLevel ?? "hard",
      isActive: true,
    };
    byKey.set(`${normalized.teacherKey}::${normalized.ruleCode}`, normalized);
  }
  for (const c of orgCards) {
    if (!c.isActive) continue;
    // Org-persisted Care Cards take precedence for matching (teacherKey, ruleCode)
    byKey.set(`${c.teacherKey}::${c.ruleCode}`, c);
  }
  return Array.from(byKey.values());
}

function formatSolverRunSummary(row: TimingSolverRun) {
  const summary = row.inputSummaryJson;
  return {
    id: row.id,
    organizationId: row.organizationId,
    titleAr: row.titleAr,
    runKind: row.runKind,
    activityMode: row.activityMode,
    activityModeLabelAr: ACTIVITY_SCHEDULE_MODE_LABELS_AR[row.activityMode],
    tracks: (row.tracksJson ?? []) as SaudiHsTrackCode[],
    fairnessScore100: row.fairnessScore100,
    hardConflictsCount: row.hardConflictsCount,
    preserveRatioPct: row.preserveRatioPct ?? null,
    floorSwitchesCount: row.floorSwitchesCount,
    elapsedMs: row.elapsedMs,
    publishedTimetableId: row.publishedTimetableId ?? null,
    slotCount: Array.isArray(row.resultSlotsJson) ? row.resultSlotsJson.length : 0,
    classCount: summary?.classCount ?? 0,
    teacherCount: summary?.teacherCount ?? 0,
    careCardsAppliedCount: summary?.careCardsAppliedCount ?? 0,
    executedInWorker: summary?.executedInWorker ?? false,
    createdByUserId: row.createdByUserId,
    createdAtIso: row.createdAt.toISOString(),
  };
}

/**
 * Synthesizes a valid `SolveTimetableInput` directly from persisted `SolvedTimetableSlot[]`
 * (e.g. when running Mid-Term Repair against an imported `timing_timetables` record that
 * wasn't originally generated by the solver).
 */
function synthesizeProblemFromSlots(params: {
  titleAr: string;
  slots: readonly SolvedTimetableSlot[];
  daysPerWeek: number;
  periodsPerDay: number;
  activityMode: ActivityScheduleMode;
  tracksEnabled?: readonly SaudiHsTrackCode[];
  careCards?: readonly SolverCareCard[];
}): SolveTimetableInput {
  const academicSlots = params.slots.filter(s => !s.isActivitySlot);
  const classMap = new Map<string, SolverClassInput>();
  const teacherMap = new Map<string, SolverTeacherInput>();
  const roomMap = new Map<string, SolverRoomInput>();
  const demandMap = new Map<
    string,
    {
      classKey: string;
      classLabel: string;
      subjectName: string;
      teacherKey: string;
      teacherName: string;
      weeklyPeriods: number;
      roomKey?: string;
    }
  >();

  for (const s of academicSlots) {
    if (!classMap.has(s.classKey)) {
      const homeroomKey = s.roomKey || `room_home_${s.classKey}`;
      classMap.set(s.classKey, {
        key: s.classKey,
        labelAr: s.classLabel,
        trackCode: s.trackCode ?? "general",
        gradeLevel: 11,
        floorNumber: s.floorNumber ?? 0,
        homeroomKey,
        homeroomLabel: s.roomLabel ?? `قاعة ${s.classLabel}`,
        stageKey: s.stageKey ?? "secondary",
      });
      if (!roomMap.has(homeroomKey)) {
        roomMap.set(homeroomKey, {
          key: homeroomKey,
          labelAr: s.roomLabel ?? `قاعة ${s.classLabel}`,
          roomKind: "homeroom",
          floorNumber: s.floorNumber ?? 0,
          concurrentCapacity: 1,
        });
      }
    }

    if (!teacherMap.has(s.teacherKey)) {
      teacherMap.set(s.teacherKey, {
        key: s.teacherKey,
        nameAr: s.teacherName,
        weeklyQuota: 24,
        subjectPrimaryAr: s.subjectName,
        blockedSlots: [],
        isMakmalVisiting: false,
        preferredFloor: s.floorNumber ?? 0,
        supervisionCount: 0,
      });
    }

    const dKey = `${s.classKey}::${s.subjectName}::${s.teacherKey}`;
    const existing = demandMap.get(dKey);
    if (existing) {
      existing.weeklyPeriods = Math.min(10, existing.weeklyPeriods + 1);
    } else {
      demandMap.set(dKey, {
        classKey: s.classKey,
        classLabel: s.classLabel,
        subjectName: s.subjectName,
        teacherKey: s.teacherKey,
        teacherName: s.teacherName,
        weeklyPeriods: 1,
        roomKey: s.roomKey || `room_home_${s.classKey}`,
      });
    }
  }

  // Add 2 shared ground-floor rooms so `ground_floor_only` Care Cards always remain feasible
  for (let g = 1; g <= 2; g++) {
    const k = `room_ground_shared_${g}`;
    if (!roomMap.has(k)) {
      roomMap.set(k, {
        key: k,
        labelAr: `قاعة الدور الأرضي المساندة ${g}`,
        roomKind: "homeroom",
        floorNumber: 0,
        concurrentCapacity: 1,
      });
    }
  }

  const lessons: SolverLessonDemand[] = Array.from(demandMap.entries()).map(
    ([, d], idx) => ({
      id: `synth_lsn_${idx + 1}`,
      classKey: d.classKey,
      classLabel: d.classLabel,
      subjectName: d.subjectName,
      teacherKey: d.teacherKey,
      teacherName: d.teacherName,
      weeklyPeriods: d.weeklyPeriods,
      durationPeriods: 1,
      requiredRoomKind: "homeroom",
      roomKey: d.roomKey,
      isHeavySubject: false,
      allowSameDayRepeat: true,
    }),
  );

  const actSlot = params.slots.find(s => s.isActivitySlot);
  const tracks =
    params.tracksEnabled && params.tracksEnabled.length > 0
      ? [...params.tracksEnabled]
      : (Array.from(
          new Set(
            Array.from(classMap.values()).map(c => c.trackCode),
          ),
        ) as SaudiHsTrackCode[]);

  return {
    titleAr: params.titleAr,
    daysPerWeek: Math.min(5, Math.max(1, params.daysPerWeek)),
    periodsPerDay: Math.min(8, Math.max(4, params.periodsPerDay)),
    activityMode: params.activityMode,
    activitySlot: actSlot
      ? { dayOfWeek: actSlot.dayOfWeek, periodIndex: actSlot.periodIndex }
      : DEFAULT_ACTIVITY_SLOT,
    tracksEnabled: tracks.length > 0 ? tracks : ["general"],
    classes: Array.from(classMap.values()).slice(0, MAX_SOLVER_CLASSES),
    teachers: Array.from(teacherMap.values()).slice(0, MAX_SOLVER_TEACHERS),
    rooms: Array.from(roomMap.values()).slice(0, 200),
    lessons: lessons.slice(0, MAX_SOLVER_SLOTS),
    plcGroups: [],
    careCards: [...(params.careCards ?? [])],
    lockedSlots: [],
    breakAfterPeriod: 3,
    optimizationBudgetMs: 1_500,
    seed: 1448,
  };
}

// ─── Commercial SERS RTL A4 Schedule + Justice Certificate PDF Builder ───────

export function buildSolvedSchedulePdfHtml(input: {
  schoolNameAr: string;
  runTitleAr: string;
  runId: number;
  runKind: "generate" | "midterm_repair";
  activityMode: ActivityScheduleMode;
  tracks: readonly SaudiHsTrackCode[];
  fairnessReport: TimetableFairnessReport;
  floorSwitchesCount: number;
  hardConflictsCount: number;
  preserveRatioPct: number | null;
  elapsedMs: number;
  slots: readonly SolvedTimetableSlot[];
  viewMode?: "master" | "class" | "teacher";
  filterKey?: string;
  issuedDateIso: string;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  const { fairnessReport } = input;
  const viewMode = input.viewMode ?? "master";
  const trackLabels = input.tracks.map(t => SAUDI_HS_TRACK_LABELS_AR[t] ?? t);
  const activityLabel = ACTIVITY_SCHEDULE_MODE_LABELS_AR[input.activityMode];
  const runKindLabel =
    input.runKind === "midterm_repair"
      ? "ترميم منتصف الفصل غير التدميري"
      : "توليد خوارزمي متكامل (CSP + Kempe + LNS)";

  // Build RTL timetable matrix rows for selected class/teacher or master class overview
  let tableHeaders: string[];
  let tableRows: string[][];

  if (viewMode === "class" || viewMode === "teacher") {
    const filtered = input.slots.filter(s => {
      if (!input.filterKey) return true;
      return viewMode === "class"
        ? s.classKey === input.filterKey || s.classLabel === input.filterKey
        : s.teacherKey === input.filterKey || s.teacherName === input.filterKey;
    });
    const maxP = Math.max(
      6,
      Math.min(
        8,
        filtered.reduce((m, s) => Math.max(m, s.periodIndex), 7),
      ),
    );
    tableHeaders = [
      "اليوم",
      ...Array.from({ length: maxP }, (_, idx) => `ح${idx + 1}`),
    ];
    tableRows = SAUDI_SCHOOL_DAYS.map(day => {
      const cells: string[] = [day.labelAr];
      for (let p = 1; p <= maxP; p++) {
        const hit = filtered.find(
          s => s.dayOfWeek === day.dayOfWeek && s.periodIndex === p,
        );
        if (!hit) {
          cells.push("—");
        } else if (viewMode === "class") {
          cells.push(`${hit.subjectName} (${hit.teacherName})`);
        } else {
          cells.push(`${hit.subjectName} — ${hit.classLabel}`);
        }
      }
      return cells;
    });
  } else {
    // Master overview: Fairness Certificate Dimensions + Schedule Summary
    tableHeaders = [
      "معيار شهادة العدالة (/100)",
      "الدرجة المحققة",
      "النسبة",
      "التحليل التشغيلي",
    ];
    tableRows = fairnessReport.dimensions.map(d => [
      d.labelAr,
      `${d.score} / ${d.maxScore}`,
      `${d.percent}%`,
      d.detailAr,
    ]);
  }

  // Group concise schedule summary by class (strictly zero medical/Care Card personal notes!)
  const classSummaryMap = new Map<
    string,
    { label: string; trackAr: string; slotsCount: number; subjects: Set<string> }
  >();
  for (const s of input.slots) {
    if (s.isActivitySlot) continue;
    let entry = classSummaryMap.get(s.classKey);
    if (!entry) {
      entry = {
        label: s.classLabel,
        trackAr: s.trackCode ? SAUDI_HS_TRACK_LABELS_AR[s.trackCode] : "المسار العام",
        slotsCount: 0,
        subjects: new Set<string>(),
      };
      classSummaryMap.set(s.classKey, entry);
    }
    entry.slotsCount += 1;
    entry.subjects.add(s.subjectName);
  }

  const classSummaryLines = Array.from(classSummaryMap.values())
    .slice(0, 24)
    .map(
      c =>
        `• ${c.label} (${c.trackAr}) — ${c.slotsCount} حصة أسبوعية · ${c.subjects.size} مادة`,
    );

  const teacherSummaryLines = fairnessReport.teacherBreakdown
    .slice(0, 24)
    .map(
      t =>
        `• ${t.teacherName} — النصاب (${t.weeklyPeriods}/${t.quota}) · الفراغات (${t.gapsCount}) · الأولى/الأخيرة (${t.firstPeriodCount}/${t.lastPeriodCount}) · الأيام الذهبية (${t.goldenEarlyExitDays})`,
    );

  return renderSmartDocumentHtml({
    code: "SERS-SOL-11",
    titleAr: "الجدول المدرسي الخوارزمي وشهادة العدالة (/100)",
    subtitleAr: `${input.runTitleAr} — ${runKindLabel}`,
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
      subtitleAr: "محرك الجداول الذكي لمسارات الثانوي — منصة SERS المستقلة",
      linesAr: [
        `وضع النشاط (KS-10): ${activityLabel}`,
        `المسارات المفعّلة: ${trackLabels.join(" · ") || "المسار العام"}`,
      ],
    },
    metaFields: [
      { label: "رقم التشغيل", value: `#${input.runId}` },
      { label: "شهادة العدالة", value: `${fairnessReport.totalScore} / 100` },
      { label: "التعارضات الصلبة", value: String(input.hardConflictsCount) },
      { label: "تبديلات الأدوار", value: String(input.floorSwitchesCount) },
      ...(input.preserveRatioPct !== null
        ? [{ label: "نسبة ثبات الترميم", value: `${input.preserveRatioPct}%` }]
        : []),
      { label: "تاريخ الإصدار", value: input.issuedDateIso },
    ],
    kpis: [
      { label: "مؤشر العدالة", value: `${fairnessReport.totalScore}/100` },
      { label: "التعارضات الصلبة", value: String(input.hardConflictsCount) },
      { label: "تبديلات الأدوار", value: String(input.floorSwitchesCount) },
      {
        label: input.preserveRatioPct !== null ? "نسبة الثبات" : "زمن المعالجة",
        value:
          input.preserveRatioPct !== null
            ? `${input.preserveRatioPct}%`
            : `${input.elapsedMs} مللي ثانية`,
      },
    ],
    table: {
      headers: tableHeaders,
      rows: tableRows,
      nowrapColumns: viewMode === "master" ? [1, 2] : [0],
    },
    sections: [
      {
        title: "ملخص الشُعب والمسارات الثانوية المجدولة",
        body:
          classSummaryLines.length > 0
            ? classSummaryLines.join("\n")
            : "لا توجد شعب مجدولة ضمن هذا التشغيل.",
      },
      {
        title: "مؤشرات العدالة على مستوى المعلمين (خصوصية تامة — دون بيانات طبية)",
        body:
          teacherSummaryLines.length > 0
            ? teacherSummaryLines.join("\n")
            : "لا توجد بيانات معلمين لهذا التشغيل.",
      },
      ...(fairnessReport.recommendationsAr.length > 0
        ? [
            {
              title: "توصيات التحسين الخوارزمي",
              body: fairnessReport.recommendationsAr
                .map((r, i) => `${i + 1}. ${r}`)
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

// ─── Main tRPC Router (`timetableSolverRouter`) ──────────────────────────────

export const timetableSolverRouter = router({
  // ── 1. Public Track Presets & Sample 5-Track Generator ────────────────────
  getTrackPresets: publicProcedure
    .input(
      z
        .object({
          classesPerTrack: z.number().int().min(1).max(6).default(2),
          activityMode: z.enum(ACTIVITY_SCHEDULE_MODES).default("with_activity"),
          tracks: z.array(z.enum(SAUDI_HS_TRACK_CODES)).min(1).max(5).optional(),
          includeCareCards: z.boolean().default(true),
          includePlcGroups: z.boolean().default(true),
          includeMakmalTeacher: z.boolean().default(true),
        })
        .optional(),
    )
    .query(({ input }) => {
      const sampleProblem = buildSample5TrackHighSchoolProblem({
        classesPerTrack: input?.classesPerTrack ?? 2,
        activityMode: input?.activityMode ?? "with_activity",
        tracks: input?.tracks,
        includeCareCards: input?.includeCareCards ?? true,
        includePlcGroups: input?.includePlcGroups ?? true,
        includeMakmalTeacher: input?.includeMakmalTeacher ?? true,
      });

      return {
        tracks: SAUDI_HS_TRACKS_5,
        trackLabelsAr: SAUDI_HS_TRACK_LABELS_AR,
        activityModes: ACTIVITY_SCHEDULE_MODES.map(code => ({
          code,
          labelAr: ACTIVITY_SCHEDULE_MODE_LABELS_AR[code],
        })),
        defaultActivitySlot: DEFAULT_ACTIVITY_SLOT,
        careCardRules: CARE_CARD_RULE_CODES.map(ruleCode => ({
          ruleCode,
          labelAr: CARE_CARD_RULE_LABELS_AR[ruleCode],
          descriptionAr: CARE_CARD_RULE_DESCRIPTIONS_AR[ruleCode],
        })),
        careCardPriorities: CARE_CARD_PRIORITY_LEVELS.map(level => ({
          level,
          labelAr: CARE_CARD_PRIORITY_LABELS_AR[level],
        })),
        midTermChangeKinds: MIDTERM_CHANGE_KINDS.map(code => ({
          code,
          labelAr: MIDTERM_CHANGE_KIND_LABELS_AR[code],
        })),
        roomKinds: SOLVER_ROOM_KINDS.map(code => ({
          code,
          labelAr: SOLVER_ROOM_KIND_LABELS_AR[code],
        })),
        schoolDays: SAUDI_SCHOOL_DAYS,
        sampleProblem,
        bounds: {
          maxClasses: MAX_SOLVER_CLASSES,
          maxTeachers: MAX_SOLVER_TEACHERS,
          maxSlots: MAX_SOLVER_SLOTS,
          maxTimeMs: MAX_SOLVER_TIME_MS,
          maxKempeDepth: MAX_KEMPE_DEPTH,
        },
      };
    }),

  // ── 2. Solve School Timetable (`CSP + Kempe + LNS` in `worker_threads`) ───
  solveSchoolTimetable: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        problem: solveTimetableInputSchema,
        includeOrgCareCards: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSolverAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );
      enforceSolverRateLimit(ctx, org.id, ctx.user.id);

      // Block any clinical/medical leak in inline Care Cards before solver runs
      for (const card of input.problem.careCards ?? []) {
        assertNonMedicalCareCardText([
          { label: "الملاحظة التشغيلية", value: card.operationalNoteAr },
          { label: "وصف القاعدة", value: card.ruleLabelAr },
          { label: "اسم المعلم", value: card.teacherNameAr },
        ]);
      }

      const orgCareCardRows = input.includeOrgCareCards
        ? await db
            .select()
            .from(timingCareCards)
            .where(
              and(
                eq(timingCareCards.organizationId, org.id),
                eq(timingCareCards.isActive, true),
              ),
            )
            .orderBy(asc(timingCareCards.id))
        : [];

      const mergedCareCards = mergeCareCards(
        dbCareCardsToSolverCards(orgCareCardRows),
        input.problem.careCards ?? [],
      );

      const solverPayload: SolveTimetableInput = {
        ...input.problem,
        careCards: mergedCareCards,
      };

      let result;
      try {
        result = await runSolveTimetableInWorker(solverPayload, {
          timeoutMs: Math.min(
            MAX_SOLVER_TIME_MS + 4_000,
            (input.problem.optimizationBudgetMs ?? 2_500) + 5_000,
          ),
        });
      } catch (err) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message:
            err instanceof Error
              ? err.message
              : "تعذر تنفيذ محرك الجدولة في مسار العمل الخلفي.",
        });
      }

      const inputSummary: SolverRunInputSummary = {
        daysPerWeek: result.daysPerWeek,
        periodsPerDay: result.periodsPerDay,
        classCount: result.stats.classCount,
        teacherCount: result.stats.teacherCount,
        roomCount: input.problem.rooms.length,
        lessonCount: input.problem.lessons.length,
        careCardsAppliedCount: mergedCareCards.length,
        plcGroupsCount: input.problem.plcGroups.length,
        activitySlot: result.activitySlot,
        seed: result.stats.seed,
        executedInWorker: Boolean(result.stats.executedInWorker),
        problemSnapshot: solverPayload,
        plcSlots: result.plcSlots,
        fairnessReport: result.fairnessReport,
        floorMetrics: result.floorMetrics,
        constraintAudit: result.constraintAudit,
        diagnosticsAr: result.diagnosticsAr,
      };

      const [inserted] = await db.insert(timingSolverRuns).values({
        organizationId: org.id,
        titleAr: input.problem.titleAr.slice(0, 200),
        runKind: "generate",
        activityMode: result.activityMode,
        tracksJson: [...input.problem.tracksEnabled],
        fairnessScore100: result.fairnessScore100,
        hardConflictsCount: result.hardConflictsCount,
        preserveRatioPct: null,
        floorSwitchesCount: result.floorMetrics.totalFloorSwitches,
        elapsedMs: Math.max(0, Math.round(result.stats.elapsedMs)),
        inputSummaryJson: inputSummary,
        resultSlotsJson: [...result.slots],
        diffSummaryJson: null,
        publishedTimetableId: null,
        createdByUserId: ctx.user.id,
      });

      const runId = Number(inserted.insertId);
      await writeSolverAuditLog(db, {
        userId: ctx.user.id,
        action: "timing.solver.generate",
        resourceType: "timing_solver_run",
        resourceId: runId,
        metadata: {
          organizationId: org.id,
          activityMode: result.activityMode,
          fairnessScore100: result.fairnessScore100,
          hardConflictsCount: result.hardConflictsCount,
          floorSwitchesCount: result.floorMetrics.totalFloorSwitches,
          careCardsAppliedCount: mergedCareCards.length,
          executedInWorker: Boolean(result.stats.executedInWorker),
        },
      });

      const [savedRun] = await db
        .select()
        .from(timingSolverRuns)
        .where(eq(timingSolverRuns.id, runId))
        .limit(1);

      return {
        run: formatSolverRunSummary(savedRun!),
        result,
        fairnessReport: result.fairnessReport,
        fairnessScore100: result.fairnessScore100,
        floorMetrics: result.floorMetrics,
        slots: result.slots,
        plcSlots: result.plcSlots,
        constraintAudit: result.constraintAudit,
        diagnosticsAr: result.diagnosticsAr,
        careCardsAppliedCount: mergedCareCards.length,
      };
    }),

  // ── 3. Non-Destructive Mid-Term Timetable Repair (`>=95%` Preservation) ───
  repairMidTermTimetable: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        baseRunId: z.number().int().positive().optional(),
        baseTimetableId: z.number().int().positive().optional(),
        titleAr: z.string().trim().min(2).max(200).optional(),
        changeKind: z.enum(MIDTERM_CHANGE_KINDS).default("teacher_transfer"),
        teacherTransfer: z
          .object({
            fromTeacherKey: z.string().trim().min(1).max(160),
            toTeacherKey: z.string().trim().min(1).max(160),
            toTeacherName: z.string().trim().min(1).max(160).optional(),
            classKeys: z.array(z.string().trim().min(1).max(80)).optional(),
          })
          .optional(),
        addedCareCards: z.array(solverCareCardSchema).max(50).default([]),
        newActivityMode: z.enum(ACTIVITY_SCHEDULE_MODES).optional(),
        newActivitySlot: dayPeriodCoordSchema.optional(),
        blockedTeacherSlots: z
          .array(
            z.object({
              teacherKey: z.string().trim().min(1).max(160),
              dayOfWeek: z.number().int().min(0).max(4),
              periodIndex: z.number().int().min(1).max(8),
            }),
          )
          .max(100)
          .default([]),
        includeOrgCareCards: z.boolean().default(true),
        optimizationBudgetMs: z
          .number()
          .int()
          .min(100)
          .max(MAX_SOLVER_TIME_MS)
          .default(1_800),
        seed: z.number().int().min(1).max(2_147_483_647).default(1448),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSolverAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );
      enforceSolverRateLimit(ctx, org.id, ctx.user.id);

      // PDPL zero-diagnosis check on any added Care Cards
      for (const card of input.addedCareCards) {
        assertNonMedicalCareCardText([
          { label: "الملاحظة التشغيلية", value: card.operationalNoteAr },
          { label: "وصف القاعدة", value: card.ruleLabelAr },
          { label: "اسم المعلم", value: card.teacherNameAr },
        ]);
      }

      let baseSlots: SolvedTimetableSlot[] = [];
      let baseProblem: SolveTimetableInput | null = null;
      let baseTitleAr = "ترميم منتصف الفصل";
      let baseTracks: SaudiHsTrackCode[] = ["general"];
      let baseActivityMode: ActivityScheduleMode = "with_activity";
      let resolvedBaseRunId: number | null = null;
      let resolvedBaseTimetableId: number | null = null;

      if (input.baseRunId !== undefined) {
        const [baseRun] = await db
          .select()
          .from(timingSolverRuns)
          .where(
            and(
              eq(timingSolverRuns.id, input.baseRunId),
              eq(timingSolverRuns.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!baseRun) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "تشغيل الجدول الأساسي غير موجود أو لا ينتمي لهذه المدرسة.",
          });
        }

        resolvedBaseRunId = baseRun.id;
        baseSlots = Array.isArray(baseRun.resultSlotsJson)
          ? baseRun.resultSlotsJson
          : [];
        baseTitleAr = input.titleAr ?? `ترميم منتصف الفصل — ${baseRun.titleAr}`;
        baseTracks =
          Array.isArray(baseRun.tracksJson) && baseRun.tracksJson.length > 0
            ? baseRun.tracksJson
            : ["general"];
        baseActivityMode = input.newActivityMode ?? baseRun.activityMode;
        baseProblem =
          baseRun.inputSummaryJson?.problemSnapshot ??
          synthesizeProblemFromSlots({
            titleAr: baseTitleAr,
            slots: baseSlots,
            daysPerWeek: baseRun.inputSummaryJson?.daysPerWeek ?? 5,
            periodsPerDay: baseRun.inputSummaryJson?.periodsPerDay ?? 7,
            activityMode: baseActivityMode,
            tracksEnabled: baseTracks,
          });
      } else {
        const [baseTimetable] = input.baseTimetableId
          ? await db
              .select()
              .from(timingTimetables)
              .where(
                and(
                  eq(timingTimetables.id, input.baseTimetableId),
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

        if (!baseTimetable) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message:
              "لا يوجد جدول مدرسي أساسي نشط أو مطابق لهذه المدرسة لإجراء ترميم منتصف الفصل.",
          });
        }

        resolvedBaseTimetableId = baseTimetable.id;
        const ttSlots = await db
          .select()
          .from(timingTimetableSlots)
          .where(
            and(
              eq(timingTimetableSlots.timetableId, baseTimetable.id),
              eq(timingTimetableSlots.organizationId, org.id),
            ),
          )
          .orderBy(
            asc(timingTimetableSlots.dayOfWeek),
            asc(timingTimetableSlots.periodIndex),
          );

        if (ttSlots.length === 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "الجدول الأساسي لا يحتوي على حصص مسجلة لترميمها.",
          });
        }

        baseSlots = ttSlots.map(s => {
          const isActivity =
            s.isWaitingReserve && s.teacherKey === "school_activity_supervisor";
          const classKey = `cls_${normalizeArabicPersonName(s.classLabel) || s.classLabel}`
            .replace(/\s+/g, "_")
            .slice(0, 72);
          return {
            slotId: `tt_${s.id}`,
            dayOfWeek: s.dayOfWeek,
            periodIndex: s.periodIndex,
            teacherKey: s.teacherKey,
            teacherName: s.teacherName,
            classKey,
            classLabel: s.classLabel,
            subjectName: s.subjectName,
            roomLabel: s.roomLabel ?? undefined,
            floorNumber: 0,
            trackCode: "general",
            stageKey: s.stageKey,
            durationPeriods: s.durationPeriods >= 2 ? 2 : 1,
            isLocked: s.isLocked,
            isWaitingReserve: s.isWaitingReserve,
            isActivitySlot: isActivity,
          };
        });

        baseTitleAr =
          input.titleAr ?? `ترميم منتصف الفصل — ${baseTimetable.titleAr}`;
        baseActivityMode =
          input.newActivityMode ??
          (baseSlots.some(s => s.isActivitySlot)
            ? "with_activity"
            : "without_activity");
        baseProblem = synthesizeProblemFromSlots({
          titleAr: baseTitleAr,
          slots: baseSlots,
          daysPerWeek: baseTimetable.daysPerWeek,
          periodsPerDay: baseTimetable.periodsPerDay,
          activityMode: baseActivityMode,
          tracksEnabled: ["general"],
        });
      }

      if (baseSlots.length === 0 || !baseProblem) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا توجد حصص صالحة في الجدول الأساسي لتنفيذ الترميم.",
        });
      }

      // Merge org active Care Cards into problem
      const orgCareCardRows = input.includeOrgCareCards
        ? await db
            .select()
            .from(timingCareCards)
            .where(
              and(
                eq(timingCareCards.organizationId, org.id),
                eq(timingCareCards.isActive, true),
              ),
            )
            .orderBy(asc(timingCareCards.id))
        : [];

      const mergedCareCards = mergeCareCards(
        dbCareCardsToSolverCards(orgCareCardRows),
        baseProblem.careCards ?? [],
      );

      // Ensure replacement teacher exists in problem.teachers if transferring to a new teacher
      const teachersCopy = [...baseProblem.teachers];
      if (
        input.teacherTransfer &&
        !teachersCopy.some(t => t.key === input.teacherTransfer!.toTeacherKey)
      ) {
        teachersCopy.push({
          key: input.teacherTransfer.toTeacherKey,
          nameAr:
            input.teacherTransfer.toTeacherName ??
            input.teacherTransfer.toTeacherKey,
          weeklyQuota: 24,
          blockedSlots: [],
          isMakmalVisiting: false,
          preferredFloor: 0,
          supervisionCount: 0,
        });
      }

      const updatedProblem: SolveTimetableInput = {
        ...baseProblem,
        titleAr: baseTitleAr.slice(0, 200),
        activityMode: input.newActivityMode ?? baseProblem.activityMode,
        activitySlot: input.newActivitySlot ?? baseProblem.activitySlot,
        teachers: teachersCopy,
        careCards: mergedCareCards,
      };

      const repairPayload: MidTermRepairInput = {
        titleAr: baseTitleAr.slice(0, 200),
        baseSlots,
        problem: updatedProblem,
        changeKind: input.changeKind,
        teacherTransfer: input.teacherTransfer,
        addedCareCards: input.addedCareCards,
        newActivityMode: input.newActivityMode,
        newActivitySlot: input.newActivitySlot,
        blockedTeacherSlots: input.blockedTeacherSlots,
        optimizationBudgetMs: input.optimizationBudgetMs,
        seed: input.seed,
      };

      let repairResult;
      try {
        repairResult = await runMidTermRepairInWorker(repairPayload, {
          timeoutMs: Math.min(
            MAX_SOLVER_TIME_MS + 4_000,
            input.optimizationBudgetMs + 5_000,
          ),
        });
      } catch (err) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message:
            err instanceof Error
              ? err.message
              : "تعذر تنفيذ ترميم منتصف الفصل في مسار العمل الخلفي.",
        });
      }

      const finalActivityMode: ActivityScheduleMode =
        input.newActivityMode ?? baseActivityMode;

      const diffSummary: SolverRunDiffSummary = {
        baseRunId: resolvedBaseRunId,
        baseTimetableId: resolvedBaseTimetableId,
        changeKind: input.changeKind,
        totalBaseSlots: repairResult.totalBaseSlots,
        unchangedSlotsCount: repairResult.unchangedSlotsCount,
        changedSlotsCount: repairResult.changedSlotsCount,
        preserveRatioPct: repairResult.preserveRatioPct,
        beforeFairnessScore100: repairResult.beforeFairnessScore100,
        afterFairnessScore100: repairResult.afterFairnessScore100,
        affectedTeacherKeys: repairResult.affectedTeacherKeys,
        affectedClassKeys: repairResult.affectedClassKeys,
        changedSlots: repairResult.changedSlots,
        summaryAr: repairResult.summaryAr,
      };

      const inputSummary: SolverRunInputSummary = {
        daysPerWeek: updatedProblem.daysPerWeek ?? 5,
        periodsPerDay: updatedProblem.periodsPerDay ?? 7,
        classCount: updatedProblem.classes.length,
        teacherCount: updatedProblem.teachers.length,
        roomCount: updatedProblem.rooms?.length ?? 0,
        lessonCount: updatedProblem.lessons.length,
        careCardsAppliedCount:
          mergedCareCards.length + input.addedCareCards.length,
        plcGroupsCount: updatedProblem.plcGroups?.length ?? 0,
        activitySlot:
          finalActivityMode === "with_activity"
            ? updatedProblem.activitySlot ?? DEFAULT_ACTIVITY_SLOT
            : null,
        seed: input.seed,
        executedInWorker: Boolean(repairResult.executedInWorker),
        problemSnapshot: updatedProblem,
        fairnessReport: repairResult.fairnessReport,
        floorMetrics: repairResult.floorMetrics,
      };

      const [inserted] = await db.insert(timingSolverRuns).values({
        organizationId: org.id,
        titleAr: baseTitleAr.slice(0, 200),
        runKind: "midterm_repair",
        activityMode: finalActivityMode,
        tracksJson: baseTracks,
        fairnessScore100: repairResult.afterFairnessScore100,
        hardConflictsCount: repairResult.hardConflictsCount,
        preserveRatioPct: repairResult.preserveRatioPct,
        floorSwitchesCount: repairResult.floorMetrics.totalFloorSwitches,
        elapsedMs: Math.max(0, Math.round(repairResult.elapsedMs)),
        inputSummaryJson: inputSummary,
        resultSlotsJson: [...repairResult.slots],
        diffSummaryJson: diffSummary,
        publishedTimetableId: null,
        createdByUserId: ctx.user.id,
      });

      const runId = Number(inserted.insertId);
      await writeSolverAuditLog(db, {
        userId: ctx.user.id,
        action: "timing.solver.midterm_repair",
        resourceType: "timing_solver_run",
        resourceId: runId,
        metadata: {
          organizationId: org.id,
          baseRunId: resolvedBaseRunId,
          baseTimetableId: resolvedBaseTimetableId,
          changeKind: input.changeKind,
          preserveRatioPct: repairResult.preserveRatioPct,
          changedSlotsCount: repairResult.changedSlotsCount,
          hardConflictsCount: repairResult.hardConflictsCount,
        },
      });

      const [savedRun] = await db
        .select()
        .from(timingSolverRuns)
        .where(eq(timingSolverRuns.id, runId))
        .limit(1);

      return {
        run: formatSolverRunSummary(savedRun!),
        result: repairResult,
        preserveRatioPct: repairResult.preserveRatioPct,
        changedSlots: repairResult.changedSlots,
        slots: repairResult.slots,
        fairnessReport: repairResult.fairnessReport,
        floorMetrics: repairResult.floorMetrics,
        diffSummary,
      };
    }),

  // ── 4. Interactive 6×1 Kempe-Chain Swap Preview / Commit ──────────────────
  applyKempeSwap: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          runId: z.number().int().positive(),
          sourceSlotId: z.string().trim().min(1).max(160).optional(),
          sourceCoord: z
            .object({
              classKey: z.string().trim().min(1).max(80),
              dayOfWeek: z.number().int().min(0).max(4),
              periodIndex: z.number().int().min(1).max(8),
            })
            .optional(),
          targetDayOfWeek: z.number().int().min(0).max(4),
          targetPeriodIndex: z.number().int().min(1).max(8),
          maxDepth: z.number().int().min(1).max(8).default(MAX_KEMPE_DEPTH),
          commit: z.boolean().default(false),
        })
        .refine(v => Boolean(v.sourceSlotId || v.sourceCoord), {
          message: "يجب تحديد الحصة المصدر عبر sourceSlotId أو sourceCoord.",
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSolverAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [run] = await db
        .select()
        .from(timingSolverRuns)
        .where(
          and(
            eq(timingSolverRuns.id, input.runId),
            eq(timingSolverRuns.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!run) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "تشغيل الجدول المطلوب غير موجود أو لا ينتمي لهذه المدرسة.",
        });
      }

      const currentSlots = Array.isArray(run.resultSlotsJson)
        ? run.resultSlotsJson
        : [];
      if (currentSlots.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "التشغيل لا يحتوي على حصص صالحة لتنفيذ تبديل Kempe.",
        });
      }

      const orgCareCardRows = await db
        .select()
        .from(timingCareCards)
        .where(
          and(
            eq(timingCareCards.organizationId, org.id),
            eq(timingCareCards.isActive, true),
          ),
        );

      const snap = run.inputSummaryJson;
      const mergedCareCards = mergeCareCards(
        dbCareCardsToSolverCards(orgCareCardRows),
        snap?.problemSnapshot?.careCards ?? [],
      );

      const swapResult = applyKempeChainSwap({
        slots: currentSlots,
        sourceSlotId: input.sourceSlotId,
        sourceCoord: input.sourceCoord,
        targetDayOfWeek: input.targetDayOfWeek,
        targetPeriodIndex: input.targetPeriodIndex,
        daysPerWeek: snap?.daysPerWeek ?? 5,
        periodsPerDay: snap?.periodsPerDay ?? 7,
        activityMode: run.activityMode,
        activitySlot: snap?.activitySlot ?? undefined,
        teachers: snap?.problemSnapshot?.teachers ?? [],
        classes: snap?.problemSnapshot?.classes ?? [],
        rooms: snap?.problemSnapshot?.rooms ?? [],
        careCards: mergedCareCards,
        plcSlots: (snap?.plcSlots ?? []).map(p => ({
          groupId: p.groupId,
          nameAr: p.nameAr,
          dayOfWeek: p.dayOfWeek,
          periodIndex: p.periodIndex,
          teacherKeys: [...p.teacherKeys],
        })),
        maxDepth: input.maxDepth,
      });

      let committed = false;
      if (input.commit && swapResult.ok && swapResult.hardConflictsCount === 0) {
        const updatedFloorMetrics = computeFloorSwitchMetrics(
          swapResult.updatedSlots,
          snap?.floorMetrics?.initialFloorSwitches,
        );
        const updatedSummary: SolverRunInputSummary | null = snap
          ? {
              ...snap,
              fairnessReport: swapResult.fairnessReport,
              floorMetrics: updatedFloorMetrics,
            }
          : null;

        await db
          .update(timingSolverRuns)
          .set({
            resultSlotsJson: [...swapResult.updatedSlots],
            fairnessScore100: swapResult.afterFairnessScore100,
            hardConflictsCount: swapResult.hardConflictsCount,
            floorSwitchesCount: updatedFloorMetrics.totalFloorSwitches,
            inputSummaryJson: updatedSummary,
          })
          .where(
            and(
              eq(timingSolverRuns.id, run.id),
              eq(timingSolverRuns.organizationId, org.id),
            ),
          );

        await writeSolverAuditLog(db, {
          userId: ctx.user.id,
          action: "timing.solver.kempe_swap.commit",
          resourceType: "timing_solver_run",
          resourceId: run.id,
          metadata: {
            organizationId: org.id,
            chainLength: swapResult.chainLength,
            beforeFairnessScore100: swapResult.beforeFairnessScore100,
            afterFairnessScore100: swapResult.afterFairnessScore100,
          },
        });
        committed = true;
      }

      return {
        runId: run.id,
        committed,
        result: swapResult,
        ok: swapResult.ok,
        chainLength: swapResult.chainLength,
        steps: swapResult.steps,
        updatedSlots: swapResult.updatedSlots,
        beforeFairnessScore100: swapResult.beforeFairnessScore100,
        afterFairnessScore100: swapResult.afterFairnessScore100,
        summaryAr: swapResult.summaryAr,
        failureReasonAr: swapResult.failureReasonAr ?? null,
      };
    }),

  // ── 5. Atomic Publish into Active `timing_timetables` + `timing_timetable_slots`
  publishSolverRun: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        runId: z.number().int().positive(),
        titleAr: z.string().trim().min(2).max(200).optional(),
        stageKey: z.enum(COMPLEX_STAGE_KEYS).default("secondary"),
        activate: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSolverAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [run] = await db
        .select()
        .from(timingSolverRuns)
        .where(
          and(
            eq(timingSolverRuns.id, input.runId),
            eq(timingSolverRuns.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!run) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "تشغيل الجدول المطلوب غير موجود أو لا ينتمي لهذه المدرسة.",
        });
      }

      const slots = Array.isArray(run.resultSlotsJson) ? run.resultSlotsJson : [];
      if (slots.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن نشر جدول فارغ إلى جدول المدرسة النشط.",
        });
      }
      if (run.hardConflictsCount > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "لا يمكن اعتماد جدول يحتوي على تعارضات صلبة غير محلولة في جدول المدرسة النشط.",
        });
      }

      const daysPerWeek = run.inputSummaryJson?.daysPerWeek ?? 5;
      const periodsPerDay = run.inputSummaryJson?.periodsPerDay ?? 7;
      const academicSlots = slots.filter(s => !s.isActivitySlot);

      const fairnessReport = computeTimetableFairnessScore({
        slots: solvedSlotsToImportedSlots(academicSlots),
        daysPerWeek,
        periodsPerDay,
      });

      const distinctTeachers = new Set(academicSlots.map(s => s.teacherKey));
      const distinctClasses = new Set(academicSlots.map(s => s.classLabel));
      const publishTitleAr = (input.titleAr ?? run.titleAr).slice(0, 200);

      const published = await db.transaction(async tx => {
        if (input.activate) {
          await tx
            .update(timingTimetables)
            .set({ isActive: false })
            .where(eq(timingTimetables.organizationId, org.id));
        }

        const [insTt] = await tx.insert(timingTimetables).values({
          organizationId: org.id,
          titleAr: publishTitleAr,
          sourceKind: "excel_matrix",
          stageKey: input.stageKey,
          complexStagesJson: [input.stageKey],
          daysPerWeek,
          periodsPerDay,
          teacherCount: distinctTeachers.size,
          classCount: distinctClasses.size,
          slotCount: slots.length,
          fairnessScore: fairnessReport.totalScore,
          fairnessGradeTier: fairnessReport.gradeTier,
          fairnessReportJson: fairnessReport,
          warningsJson: [],
          isActive: input.activate,
          createdByUserId: ctx.user.id,
        });

        const timetableId = Number(insTt.insertId);

        // Activity slots are persisted with `isWaitingReserve: true` so SCH-TIMING Waiting Solver
        // never selects the synthetic activity supervisor while Kiosk/timetables retain full visibility.
        const slotRows = slots.map(s => ({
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
          stageKey: s.stageKey ?? input.stageKey,
          durationPeriods: Math.min(4, Math.max(1, s.durationPeriods ?? 1)),
          isLocked: Boolean(s.isLocked || s.isActivitySlot),
          isWaitingReserve: Boolean(s.isWaitingReserve || s.isActivitySlot),
        }));

        const CHUNK_SIZE = 400;
        for (let i = 0; i < slotRows.length; i += CHUNK_SIZE) {
          await tx
            .insert(timingTimetableSlots)
            .values(slotRows.slice(i, i + CHUNK_SIZE));
        }

        await tx
          .update(timingSolverRuns)
          .set({ publishedTimetableId: timetableId })
          .where(
            and(
              eq(timingSolverRuns.id, run.id),
              eq(timingSolverRuns.organizationId, org.id),
            ),
          );

        await writeSolverAuditLog(tx, {
          userId: ctx.user.id,
          action: "timing.solver.publish",
          resourceType: "timing_timetable",
          resourceId: timetableId,
          metadata: {
            organizationId: org.id,
            solverRunId: run.id,
            slotCount: slotRows.length,
            teacherCount: distinctTeachers.size,
            classCount: distinctClasses.size,
            fairnessScore: fairnessReport.totalScore,
            isActive: input.activate,
          },
        });

        return {
          timetableId,
          slotCount: slotRows.length,
        };
      });

      return {
        runId: run.id,
        timetableId: published.timetableId,
        published: true,
        isActive: input.activate,
        slotCount: published.slotCount,
        teacherCount: distinctTeachers.size,
        classCount: distinctClasses.size,
        fairnessScore: fairnessReport.totalScore,
        fairnessGradeTier: fairnessReport.gradeTier,
      };
    }),

  // ── 6. Org-Scoped Run History & Single Run Inspection ─────────────────────
  listSolverRuns: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          limit: z.number().int().min(1).max(100).default(30),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const rows = await db
        .select()
        .from(timingSolverRuns)
        .where(eq(timingSolverRuns.organizationId, org.id))
        .orderBy(desc(timingSolverRuns.id))
        .limit(input?.limit ?? 30);

      return {
        organizationId: org.id,
        schoolNameAr: org.name,
        runs: rows.map(formatSolverRunSummary),
      };
    }),

  getSolverRun: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        runId: z.number().int().positive(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [run] = await db
        .select()
        .from(timingSolverRuns)
        .where(
          and(
            eq(timingSolverRuns.id, input.runId),
            eq(timingSolverRuns.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!run) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "تشغيل الجدول المطلوب غير موجود أو لا ينتمي لهذه المدرسة.",
        });
      }

      const slots = Array.isArray(run.resultSlotsJson) ? run.resultSlotsJson : [];
      const snap = run.inputSummaryJson;
      const fairnessReport =
        snap?.fairnessReport ??
        computeTimetableFairnessScore({
          slots: solvedSlotsToImportedSlots(slots.filter(s => !s.isActivitySlot)),
          daysPerWeek: snap?.daysPerWeek ?? 5,
          periodsPerDay: snap?.periodsPerDay ?? 7,
        });
      const floorMetrics =
        snap?.floorMetrics ?? computeFloorSwitchMetrics(slots);

      return {
        run: formatSolverRunSummary(run),
        slots: [...slots],
        plcSlots: [...(snap?.plcSlots ?? [])],
        fairnessReport,
        floorMetrics,
        constraintAudit: [...(snap?.constraintAudit ?? [])],
        diffSummary: run.diffSummaryJson ?? null,
        diagnosticsAr: [...(snap?.diagnosticsAr ?? [])],
      };
    }),

  // ── 7. Care Cards CRUD (Strictly Admin/Principal/VP + PDPL Zero-Diagnosis) ─
  listCareCards: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          includeInactive: z.boolean().default(false),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSolverAdminRole(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const conditions = [eq(timingCareCards.organizationId, org.id)];
      if (!input?.includeInactive) {
        conditions.push(eq(timingCareCards.isActive, true));
      }

      const rows = await db
        .select()
        .from(timingCareCards)
        .where(and(...conditions))
        .orderBy(desc(timingCareCards.isActive), asc(timingCareCards.id));

      return {
        organizationId: org.id,
        cards: rows.map(formatCareCardView),
      };
    }),

  saveCareCard: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        id: z.number().int().positive().optional(),
        teacherKey: z.string().trim().min(1).max(160).optional(),
        teacherNameAr: z.string().trim().min(2).max(160),
        ruleCode: z.enum(CARE_CARD_RULE_CODES),
        ruleLabelAr: z.string().trim().min(2).max(200).optional(),
        priorityLevel: z.enum(CARE_CARD_PRIORITY_LEVELS).default("hard"),
        operationalNoteAr: z.string().trim().max(280).nullable().optional(),
        isActive: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSolverAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const resolvedRuleLabelAr = (
        input.ruleLabelAr?.trim() || CARE_CARD_RULE_LABELS_AR[input.ruleCode]
      ).slice(0, 200);
      const resolvedNote = input.operationalNoteAr?.trim() || null;

      // Strict PDPL non-medical guard on ALL free-text Care Card fields
      assertNonMedicalCareCardText([
        { label: "الملاحظة التشغيلية", value: resolvedNote },
        { label: "وصف القاعدة", value: resolvedRuleLabelAr },
        { label: "اسم المعلم", value: input.teacherNameAr },
      ]);

      const resolvedTeacherKey = (
        input.teacherKey?.trim() ||
        normalizeArabicPersonName(input.teacherNameAr) ||
        input.teacherNameAr.trim()
      ).slice(0, 160);

      if (input.id !== undefined) {
        const [existing] = await db
          .select()
          .from(timingCareCards)
          .where(
            and(
              eq(timingCareCards.id, input.id),
              eq(timingCareCards.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "بطاقة الرعاية المطلوبة غير موجودة أو لا تنتمي لهذه المدرسة.",
          });
        }

        await db
          .update(timingCareCards)
          .set({
            teacherKey: resolvedTeacherKey,
            teacherNameAr: input.teacherNameAr.slice(0, 160),
            ruleCode: input.ruleCode,
            ruleLabelAr: resolvedRuleLabelAr,
            priorityLevel: input.priorityLevel,
            operationalNoteAr: resolvedNote ? resolvedNote.slice(0, 280) : null,
            isActive: input.isActive,
          })
          .where(
            and(
              eq(timingCareCards.id, existing.id),
              eq(timingCareCards.organizationId, org.id),
            ),
          );

        await writeSolverAuditLog(db, {
          userId: ctx.user.id,
          action: "timing.care_card.update",
          resourceType: "timing_care_card",
          resourceId: existing.id,
          metadata: {
            organizationId: org.id,
            ruleCode: input.ruleCode,
            priorityLevel: input.priorityLevel,
            isActive: input.isActive,
          },
        });

        const [updated] = await db
          .select()
          .from(timingCareCards)
          .where(eq(timingCareCards.id, existing.id))
          .limit(1);

        return { card: formatCareCardView(updated!) };
      }

      const [inserted] = await db.insert(timingCareCards).values({
        organizationId: org.id,
        teacherKey: resolvedTeacherKey,
        teacherNameAr: input.teacherNameAr.slice(0, 160),
        ruleCode: input.ruleCode,
        ruleLabelAr: resolvedRuleLabelAr,
        priorityLevel: input.priorityLevel,
        operationalNoteAr: resolvedNote ? resolvedNote.slice(0, 280) : null,
        isActive: input.isActive,
        createdByUserId: ctx.user.id,
      });

      const cardId = Number(inserted.insertId);
      await writeSolverAuditLog(db, {
        userId: ctx.user.id,
        action: "timing.care_card.create",
        resourceType: "timing_care_card",
        resourceId: cardId,
        metadata: {
          organizationId: org.id,
          ruleCode: input.ruleCode,
          priorityLevel: input.priorityLevel,
          isActive: input.isActive,
        },
      });

      const [created] = await db
        .select()
        .from(timingCareCards)
        .where(eq(timingCareCards.id, cardId))
        .limit(1);

      return { card: formatCareCardView(created!) };
    }),

  deleteCareCard: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        careCardId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertSolverAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select({ id: timingCareCards.id, ruleCode: timingCareCards.ruleCode })
        .from(timingCareCards)
        .where(
          and(
            eq(timingCareCards.id, input.careCardId),
            eq(timingCareCards.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "بطاقة الرعاية المطلوبة غير موجودة أو لا تنتمي لهذه المدرسة.",
        });
      }

      await db
        .delete(timingCareCards)
        .where(
          and(
            eq(timingCareCards.id, existing.id),
            eq(timingCareCards.organizationId, org.id),
          ),
        );

      await writeSolverAuditLog(db, {
        userId: ctx.user.id,
        action: "timing.care_card.delete",
        resourceType: "timing_care_card",
        resourceId: existing.id,
        metadata: {
          organizationId: org.id,
          ruleCode: existing.ruleCode,
        },
      });

      return {
        deleted: true as const,
        careCardId: existing.id,
      };
    }),

  // ── 8. Export RTL A4 Solved Schedule + Justice Certificate PDF (Commercial) ─
  exportSolvedSchedulePdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        runId: z.number().int().positive(),
        viewMode: z.enum(["master", "class", "teacher"]).default("master"),
        filterKey: z.string().trim().max(160).optional(),
        numeralMode: z.enum(["arabic_indic", "western"]).default("western"),
        themeId: z.string().trim().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [run] = await db
        .select()
        .from(timingSolverRuns)
        .where(
          and(
            eq(timingSolverRuns.id, input.runId),
            eq(timingSolverRuns.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!run) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "تشغيل الجدول المطلوب غير موجود أو لا ينتمي لهذه المدرسة.",
        });
      }

      const slots = Array.isArray(run.resultSlotsJson) ? run.resultSlotsJson : [];
      const snap = run.inputSummaryJson;
      const fairnessReport =
        snap?.fairnessReport ??
        computeTimetableFairnessScore({
          slots: solvedSlotsToImportedSlots(slots.filter(s => !s.isActivitySlot)),
          daysPerWeek: snap?.daysPerWeek ?? 5,
          periodsPerDay: snap?.periodsPerDay ?? 7,
        });

      const html = buildSolvedSchedulePdfHtml({
        schoolNameAr: org.name,
        runTitleAr: run.titleAr,
        runId: run.id,
        runKind: run.runKind,
        activityMode: run.activityMode,
        tracks: (run.tracksJson ?? ["general"]) as SaudiHsTrackCode[],
        fairnessReport,
        floorSwitchesCount: run.floorSwitchesCount,
        hardConflictsCount: run.hardConflictsCount,
        preserveRatioPct: run.preserveRatioPct ?? null,
        elapsedMs: run.elapsedMs,
        slots,
        viewMode: input.viewMode,
        filterKey: input.filterKey,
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
        filename: `sers-solver-schedule-${run.id}-${sanitizeFilenameSegment(input.viewMode)}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        fairnessScore100: fairnessReport.totalScore,
        html,
      };
    }),
});

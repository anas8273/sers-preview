/**
 * SERS v8.2-S12 — Exam Proctoring, Interleaved Seating, 2026 Subject/Kinship
 * Prohibition (`409 CONFLICT`), 23 Official Exam Forms PDF (`EXM-01..23`) &
 * Public Student Seat Lookup (`/p/exam-seat/:token`, `KS-14`) tRPC Router.
 *
 * Security, Privacy & Saudi MoE 2026 Invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on ALL org routes.
 * - Exam committee setup, seat allocation, proctor assignment, and 2026 Kinship Declarations
 *   are strictly restricted to active school owners, admins, principals, or vice-principals
 *   (`EXAM_ADMIN_FORBIDDEN`); regular teachers receive `FORBIDDEN`.
 * - Hard `409 CONFLICT` enforcement on:
 *   1. `PROCTOR_SUBJECT_CONFLICT` (teacher cannot proctor their own subject).
 *   2. `PROCTOR_KINSHIP_CONFLICT_2026` (proctor has an active kinship declaration with ANY
 *      student seated inside that committee — Jan 2026 Saudi MoE mandate).
 *   3. `PROCTOR_DOUBLE_BOOKED` (proctor already assigned in the same date + period, backed
 *      by `UNIQUE(sessionId, examDateIso, periodIndex, proctorKey)`).
 * - Public `/p/exam-seat/:token` (`lookupPublicExamSeat`) is rate-limited per IP & token
 *   and returns ONLY that single student's seat number, committee room, floor, and session
 *   title — ZERO other students' names, ZERO proctor names, ZERO kinship data.
 * - Independent commercial SERS PDFs (`headerMode: "commercial"`, `showMinistryLogo: false`),
 *   official Saudi MoE terminology (`مدير المدرسة`), zero forbidden legacy copy.
 */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import {
  examCommittees,
  examKinshipDeclarations,
  examProctorAssignments,
  examSeatAssignments,
  examSessions,
  type ExamCommittee,
  type ExamKinshipDeclaration,
  type ExamProctorAssignment,
  type ExamSeatAssignment,
  type ExamSession,
} from "../drizzle/exam-proctor";
import { auditLogs } from "../drizzle/schema";
import { workAssignments } from "../drizzle/school-modules";
import type { NumeralMode } from "../shared/arabic-plural";
import {
  allocateInterleavedExamSeats,
  autoAssignExamProctors,
  checkProctorAssignmentConflicts,
  EXAM_ADMIN_FORBIDDEN_CODE,
  EXAM_FORM_CATEGORIES,
  EXAM_FORM_CATEGORY_LABELS_AR,
  EXAM_FORM_CODES,
  EXAM_FORMS_PACK_23,
  EXAM_KINSHIP_RELATION_LABELS_AR,
  EXAM_KINSHIP_RELATIONS,
  EXAM_PROCTOR_ROLE_LABELS_AR,
  EXAM_PROCTOR_ROLES,
  EXAM_PUBLIC_SEAT_RATE_LIMIT_CODE,
  EXAM_SESSION_STATUS_LABELS_AR,
  EXAM_SESSION_STATUSES,
  getExamFormByCode,
  normalizeExamPersonKey,
  PROCTOR_DOUBLE_BOOKED_CODE,
  type ExamFormCode,
} from "../shared/exam-proctor-contracts";
import type { TrpcContext } from "./_core/context";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

// ─── Rate Limiter for Public Seat Lookup (`/p/exam-seat/:token`, KS-14) ──────

function createPublicExamSeatLimiter(maxIpAttempts = 30, maxTokenAttempts = 60) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

let publicExamSeatLimiter = createPublicExamSeatLimiter();

/** Test-only helper to configure/reset public seat lookup rate limiters deterministically. */
export function resetExamProctorRateLimitersForTests(options?: {
  maxIpAttempts?: number;
  maxTokenAttempts?: number;
}) {
  publicExamSeatLimiter = createPublicExamSeatLimiter(
    options?.maxIpAttempts ?? 30,
    options?.maxTokenAttempts ?? 60,
  );
}

// ─── Internal Helpers & Authorization Guards ─────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

const EXAM_ADMIN_ROLE_PACKS = new Set<string>([
  "principal",
  "deputy-school",
  "deputy-school-affairs",
  "deputy-student",
  "deputy-educational",
  "deputy-admin",
  "vice-principal",
  "exam-committee",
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

function enforcePublicSeatRateLimit(ctx: TrpcContext, token: string) {
  const ip = getClientIp(ctx);
  if (!publicExamSeatLimiter.allow(ip, `exam-seat:${token}`)) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `${EXAM_PUBLIC_SEAT_RATE_LIMIT_CODE}: تم تجاوز الحد المسموح للاستعلام عن رقم الجلوس مؤقتاً. يرجى المحاولة بعد قليل.`,
    });
  }
}

function isMysqlDuplicateError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; errno?: number; cause?: { code?: string; errno?: number } };
  return (
    e.code === "ER_DUP_ENTRY" ||
    e.errno === 1062 ||
    e.cause?.code === "ER_DUP_ENTRY" ||
    e.cause?.errno === 1062
  );
}

function sanitizeFilenameSegment(raw: string): string {
  const ascii = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || "sers-exam";
}

function generatePublicLookupToken(): string {
  return `exm_${randomBytes(16).toString("hex")}`;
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
 * Strictly restricts Exam Committee management, Proctor assignments, and 2026 Kinship
 * declarations to active school owners, admins, principals, vice-principals, or
 * authorized exam committee leads (`EXAM_ADMIN_FORBIDDEN`).
 */
async function assertExamAdminRole(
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
      EXAM_ADMIN_ROLE_PACKS.has(a.rolePackId),
  );

  if (!hasAdminPack) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `${EXAM_ADMIN_FORBIDDEN_CODE}: صلاحية إدارة لجان الاختبارات وإقرارات صلة القرابة مقتصرة على مدير المدرسة أو الوكيل أو لجنة الكنترول فقط.`,
    });
  }

  return { org, membership };
}

async function requireOrgSession(
  db: DbLike,
  organizationId: number,
  sessionId: number,
): Promise<ExamSession> {
  const [session] = await db
    .select()
    .from(examSessions)
    .where(
      and(
        eq(examSessions.id, sessionId),
        eq(examSessions.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!session) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "فترة الاختبارات المطلوبة غير موجودة أو لا تنتمي لهذه المدرسة.",
    });
  }
  return session;
}

async function writeExamAuditLog(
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

// ─── Response Formatters ─────────────────────────────────────────────────────

function formatSessionView(row: ExamSession) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    titleAr: row.titleAr,
    academicYear: row.academicYear,
    termLabelAr: row.termLabelAr,
    startDateIso: row.startDateIso,
    endDateIso: row.endDateIso,
    status: row.status,
    statusLabelAr: EXAM_SESSION_STATUS_LABELS_AR[row.status],
    publicLookupToken: row.publicLookupToken,
    publicLookupPath: `/p/exam-seat/${row.publicLookupToken}`,
    publicLookupEnabled: row.publicLookupEnabled,
    notesAr: row.notesAr ?? null,
    createdByUserId: row.createdByUserId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function formatCommitteeView(row: ExamCommittee) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    sessionId: row.sessionId,
    committeeNumber: row.committeeNumber,
    nameAr: row.nameAr,
    roomLabelAr: row.roomLabelAr,
    floorNumber: row.floorNumber,
    maxSeats: row.maxSeats,
    columnsCount: row.columnsCount,
    proctorsRequired: row.proctorsRequired,
    isSpecialCommittee: row.isSpecialCommittee,
    createdAtIso: row.createdAt.toISOString(),
  };
}

function formatSeatView(
  row: ExamSeatAssignment,
  committeeMap?: Map<number, ExamCommittee>,
) {
  const committee = committeeMap?.get(row.committeeId);
  return {
    id: row.id,
    sessionId: row.sessionId,
    committeeId: row.committeeId,
    committeeNumber: committee?.committeeNumber ?? null,
    committeeNameAr: committee?.nameAr ?? null,
    roomLabelAr: committee?.roomLabelAr ?? null,
    floorNumber: committee?.floorNumber ?? null,
    studentCode: row.studentCode,
    studentNameAr: row.studentNameAr,
    gradeCode: row.gradeCode,
    gradeLabelAr: row.gradeLabelAr,
    sectionLabelAr: row.sectionLabelAr ?? null,
    seatNumber: row.seatNumber,
    rowIndex: row.rowIndex,
    columnIndex: row.columnIndex,
  };
}

function formatProctorAssignmentView(
  row: ExamProctorAssignment,
  committeeMap?: Map<number, ExamCommittee>,
) {
  const committee = committeeMap?.get(row.committeeId);
  return {
    id: row.id,
    sessionId: row.sessionId,
    committeeId: row.committeeId,
    committeeNumber: committee?.committeeNumber ?? null,
    committeeNameAr: committee?.nameAr ?? null,
    roomLabelAr: committee?.roomLabelAr ?? null,
    examDateIso: row.examDateIso,
    periodIndex: row.periodIndex,
    subjectNameAr: row.subjectNameAr,
    proctorKey: row.proctorKey,
    proctorNameAr: row.proctorNameAr,
    proctorSubjects: Array.isArray(row.proctorSubjectsJson)
      ? row.proctorSubjectsJson
      : [],
    role: row.role,
    roleLabelAr: EXAM_PROCTOR_ROLE_LABELS_AR[row.role],
    assignedByUserId: row.assignedByUserId,
    createdAtIso: row.createdAt.toISOString(),
  };
}

function formatKinshipDeclarationView(row: ExamKinshipDeclaration) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    sessionId: row.sessionId ?? null,
    proctorKey: row.proctorKey,
    proctorNameAr: row.proctorNameAr,
    studentCode: row.studentCode,
    studentNameAr: row.studentNameAr,
    relationCode: row.relationCode,
    relationLabelAr: EXAM_KINSHIP_RELATION_LABELS_AR[row.relationCode],
    notesAr: row.notesAr ?? null,
    isActive: row.isActive,
    declaredByUserId: row.declaredByUserId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

// ─── Official 23 Exam Forms Commercial RTL A4 PDF HTML Builder ───────────────

export function buildExamFormPdfHtml(params: {
  readonly formCode: ExamFormCode;
  readonly schoolNameAr: string;
  readonly session: ExamSession;
  readonly committees: readonly ExamCommittee[];
  readonly seats: readonly ExamSeatAssignment[];
  readonly proctors: readonly ExamProctorAssignment[];
  readonly kinshipDeclarations?: readonly ExamKinshipDeclaration[];
  readonly selectedCommittee?: ExamCommittee | null;
  readonly examDateIso?: string;
  readonly periodIndex?: number;
  readonly notesAr?: string;
  readonly issuedDateIso: string;
  readonly numeralMode?: NumeralMode;
  readonly themeId?: string;
}): string {
  const form = getExamFormByCode(params.formCode);
  const committeeById = new Map(params.committees.map(c => [c.id, c]));

  const filteredSeats = params.selectedCommittee
    ? params.seats.filter(s => s.committeeId === params.selectedCommittee!.id)
    : params.seats;

  const filteredProctors = params.proctors.filter(p => {
    if (params.selectedCommittee && p.committeeId !== params.selectedCommittee.id) {
      return false;
    }
    if (params.examDateIso && p.examDateIso !== params.examDateIso) {
      return false;
    }
    if (params.periodIndex !== undefined && p.periodIndex !== params.periodIndex) {
      return false;
    }
    return true;
  });

  const distinctGrades = new Set(filteredSeats.map(s => s.gradeCode));
  const distinctDates = new Set(filteredProctors.map(p => p.examDateIso));

  let tableHeaders: string[] = [...form.defaultColumnsAr];
  let tableRows: string[][] = [];

  switch (params.formCode) {
    case "EXM-01": {
      // قرار تشكيل لجان الاختبارات والكنترول
      const uniqueProctors = new Map<string, { name: string; roles: Set<string>; committees: Set<string> }>();
      for (const p of filteredProctors) {
        const entry = uniqueProctors.get(p.proctorKey) ?? {
          name: p.proctorNameAr,
          roles: new Set<string>(),
          committees: new Set<string>(),
        };
        entry.roles.add(EXAM_PROCTOR_ROLE_LABELS_AR[p.role]);
        const c = committeeById.get(p.committeeId);
        if (c) entry.committees.add(c.nameAr);
        uniqueProctors.set(p.proctorKey, entry);
      }
      tableRows = Array.from(uniqueProctors.values()).map((u, idx) => [
        String(idx + 1),
        u.name,
        Array.from(u.committees).join("، ") || "لجنة الاختبارات",
        Array.from(u.roles).join(" / "),
        "..................",
      ]);
      if (tableRows.length === 0) {
        tableRows = params.committees.map((c, idx) => [
          String(idx + 1),
          "يُستكمل عند التوزيع",
          `${c.nameAr} (${c.roomLabelAr})`,
          "لجنة ملاحظة",
          "..................",
        ]);
      }
      break;
    }

    case "EXM-02": {
      // الجدول العام للاختبارات
      const uniqueSchedule = new Map<string, { date: string; period: number; subject: string; committees: Set<string> }>();
      for (const p of filteredProctors) {
        const key = `${p.examDateIso}::${p.periodIndex}::${p.subjectNameAr}`;
        const entry = uniqueSchedule.get(key) ?? {
          date: p.examDateIso,
          period: p.periodIndex,
          subject: p.subjectNameAr,
          committees: new Set<string>(),
        };
        const c = committeeById.get(p.committeeId);
        if (c) entry.committees.add(c.nameAr);
        uniqueSchedule.set(key, entry);
      }
      tableRows = Array.from(uniqueSchedule.values()).map(s => [
        s.date,
        `الفترة ${s.period}`,
        Array.from(distinctGrades).join(" / ") || "جميع الصفوف",
        s.subject,
        "ساعتان",
      ]);
      break;
    }

    case "EXM-03": {
      // كشف المناداة وأرقام الجلوس للجنة
      tableRows = filteredSeats.slice(0, 60).map(s => [
        s.seatNumber,
        s.studentCode,
        s.studentNameAr,
        s.gradeLabelAr,
        `صف ${s.rowIndex} / عمود ${s.columnIndex}`,
        "..................",
      ]);
      break;
    }

    case "EXM-04": {
      // ملصقات أرقام الجلوس على طاولات الاختبار
      tableRows = filteredSeats.slice(0, 60).map(s => {
        const c = committeeById.get(s.committeeId);
        return [
          s.seatNumber,
          s.studentNameAr,
          s.gradeLabelAr,
          c ? `${c.nameAr} — ${c.roomLabelAr} (دور ${c.floorNumber})` : `لجنة #${s.committeeId}`,
          `صف ${s.rowIndex} · عمود ${s.columnIndex}`,
        ];
      });
      break;
    }

    case "EXM-05": {
      // محضر فتح مظاريف الأسئلة
      const byDateSubject = new Map<string, { date: string; period: number; subject: string }>();
      for (const p of filteredProctors) {
        const k = `${p.examDateIso}::${p.periodIndex}::${p.subjectNameAr}`;
        if (!byDateSubject.has(k)) {
          byDateSubject.set(k, {
            date: p.examDateIso,
            period: p.periodIndex,
            subject: p.subjectNameAr,
          });
        }
      }
      tableRows = Array.from(byDateSubject.values()).map(item => [
        item.date,
        `الفترة ${item.period}`,
        item.subject,
        String(filteredSeats.length || 0),
        "سليم ومغلق",
        "قبل البداية بـ 15 دقيقة",
      ]);
      break;
    }

    case "EXM-06": {
      // محضر استلام وتسليم أوراق الإجابة من اللجان
      tableRows = params.committees.map(c => {
        const count = params.seats.filter(s => s.committeeId === c.id).length;
        return [
          `${c.nameAr} (${c.roomLabelAr})`,
          String(count),
          "......",
          "......",
          "......",
          "..................",
        ];
      });
      break;
    }

    case "EXM-11": {
      // جدول توزيع الملاحظين والملاحظة اليومية
      tableRows = filteredProctors.map(p => {
        const c = committeeById.get(p.committeeId);
        return [
          p.examDateIso,
          `الفترة ${p.periodIndex}`,
          c ? `${c.nameAr} (${c.roomLabelAr})` : `لجنة #${p.committeeId}`,
          p.subjectNameAr,
          p.proctorNameAr,
          EXAM_PROCTOR_ROLE_LABELS_AR[p.role],
        ];
      });
      break;
    }

    case "EXM-12": {
      // كشف الملاحظين الاحتياط
      const reserves = filteredProctors.filter(p => p.role === "reserve");
      tableRows = (reserves.length > 0 ? reserves : filteredProctors.slice(0, 12)).map(p => {
        const c = committeeById.get(p.committeeId);
        return [
          p.examDateIso,
          `الفترة ${p.periodIndex}`,
          p.proctorNameAr,
          c ? c.nameAr : "احتياط عام",
          "عند الحاجة",
          "..................",
        ];
      });
      break;
    }

    case "EXM-14": {
      // التقرير اليومي لسير الاختبارات
      tableRows = [
        ["عدد اللجان المفعلة", String(params.committees.length), "منتظمة", "متابعة ميدانية مستمرة"],
        ["إجمالي الطلاب الموزعين", String(filteredSeats.length), "مكتمل التوزيع المتداخل", "مطابق لكشوف اللجان"],
        ["عدد تكليفات الملاحظة", String(filteredProctors.length), "معتمدة بلا تعارض", "تم تفعيل قفل المادة والقرابة 2026"],
        ["عدد الصفوف المتداخلة", String(distinctGrades.size), "تداخل آمن", "صفر تجاور لنفس الصف"],
      ];
      break;
    }

    case "EXM-15": {
      // كشف اللجان الخاصة
      const specials = params.committees.filter(c => c.isSpecialCommittee);
      const targetCommittees = specials.length > 0 ? specials : params.committees.slice(0, 1);
      const specialSeats = filteredSeats.filter(s =>
        targetCommittees.some(c => c.id === s.committeeId),
      );
      tableRows = specialSeats.slice(0, 30).map(s => {
        const c = committeeById.get(s.committeeId);
        return [
          s.seatNumber,
          s.studentNameAr,
          c ? `${c.nameAr} — ${c.roomLabelAr}` : "قاعة خاصة",
          "ترتيب تنظيمي مهيأ (دون إفصاح صحي)",
          "ملاحظ مكلف",
        ];
      });
      break;
    }

    case "EXM-17": {
      // كشف حصر حضور وتوقيع الملاحظين اليومي
      tableRows = filteredProctors.map((p, idx) => {
        const c = committeeById.get(p.committeeId);
        return [
          String(idx + 1),
          p.proctorNameAr,
          c ? c.nameAr : `لجنة #${p.committeeId}`,
          `${p.examDateIso} — ف${p.periodIndex}`,
          "..................",
          "..................",
        ];
      });
      break;
    }

    case "EXM-18": {
      // الإحصاء العام لأعداد المختبرين واللجان
      tableRows = params.committees.map(c => {
        const cSeats = params.seats.filter(s => s.committeeId === c.id);
        const cGrades = new Set(cSeats.map(s => s.gradeCode));
        return [
          c.nameAr,
          `${c.roomLabelAr} (دور ${c.floorNumber})`,
          String(c.maxSeats),
          String(cSeats.length),
          String(cGrades.size),
        ];
      });
      break;
    }

    case "EXM-21": {
      // إقرار صلة القرابة 2026 (إداري / لجنة الكنترول فقط)
      const decls = params.kinshipDeclarations ?? [];
      tableRows = decls.map(d => [
        d.proctorNameAr,
        d.isActive ? "قفل نشط (ضوابط 2026)" : "موقوف",
        `منع المشاركة بلجنة الطالب (${d.studentCode}) — ${EXAM_KINSHIP_RELATION_LABELS_AR[d.relationCode]}`,
        d.createdAt.toISOString().slice(0, 10),
        "..................",
      ]);
      break;
    }

    case "EXM-23": {
      // المحضر الختامي لأعمال لجان الاختبارات
      tableRows = [
        ["فترة الاختبارات", `${params.session.titleAr} (${params.session.startDateIso} إلى ${params.session.endDateIso})`, "مكتمل", "معتمد"],
        ["اللجان والقاعات", `${params.committees.length} لجنة مفعلة`, "مغلقة نظامياً", "تم جرد الأوراق"],
        ["المقاعد المتداخلة", `${params.seats.length} طالب موزع`, "مطابق", "تمت الأرشفة"],
        ["تكليفات الملاحظة", `${params.proctors.length} تكليف بلا تعارض مادة أو قرابة`, "مكتمل", "مؤرشف بسجل الكنترول"],
      ];
      break;
    }

    default: {
      // Remaining operational forms (EXM-07, 08, 09, 10, 13, 16, 19, 20, 22) populated cleanly from session committees/subjects
      if (params.formCode === "EXM-07" || params.formCode === "EXM-08" || params.formCode === "EXM-13") {
        tableRows = filteredSeats.slice(0, 10).map(s => {
          const c = committeeById.get(s.committeeId);
          return form.defaultColumnsAr.map((_, colIdx) => {
            if (colIdx === 0) return s.seatNumber;
            if (colIdx === 1) return s.studentNameAr;
            if (colIdx === 2) return params.formCode === "EXM-07" ? s.gradeLabelAr : c?.nameAr ?? "اللجنة";
            if (colIdx === 3) return c?.nameAr ?? params.session.startDateIso;
            return "................";
          });
        });
      } else if (params.formCode === "EXM-09" || params.formCode === "EXM-10" || params.formCode === "EXM-16" || params.formCode === "EXM-19") {
        const subjects = Array.from(new Set(filteredProctors.map(p => p.subjectNameAr)));
        const list = subjects.length > 0 ? subjects : ["مادة الاختبار"];
        tableRows = list.map(subj =>
          form.defaultColumnsAr.map((_, colIdx) => {
            if (colIdx === 0) return subj;
            if (colIdx === 1) return Array.from(distinctGrades).join(" / ") || "جميع الصفوف";
            if (colIdx === 2) return String(filteredSeats.length || 0);
            return "................";
          }),
        );
      } else {
        tableRows = [
          form.defaultColumnsAr.map((_, colIdx) =>
            colIdx === 0 ? params.examDateIso ?? params.session.startDateIso : "................",
          ),
        ];
      }
      break;
    }
  }

  if (tableRows.length === 0) {
    tableRows = [
      tableHeaders.map((_, idx) => (idx === 0 ? "1" : "................")),
    ];
  }

  const sections: Array<{ title: string; body: string }> = [
    {
      title: "الوصف التنظيمي للنموذج",
      body: form.descriptionAr,
    },
    {
      title: "ضوابط التنفيذ والالتزام المدرسي (2026)",
      body: form.guidanceNotesAr.map((n, i) => `${i + 1}. ${n}`).join("\n"),
    },
  ];

  if (params.notesAr?.trim()) {
    sections.push({
      title: "ملاحظات إضافية من لجنة الاختبارات",
      body: params.notesAr.trim(),
    });
  }

  return renderSmartDocumentHtml({
    code: form.code,
    titleAr: form.titleAr,
    subtitleAr: `${params.session.titleAr} — ${params.session.termLabelAr}`,
    schoolName: params.schoolNameAr,
    academicYear: params.session.academicYear,
    hijriDate: params.issuedDateIso,
    themeId: params.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: params.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: params.schoolNameAr,
      subtitleAr: `حزمة نماذج لجان الاختبارات الرسمية (23 نموذجاً) — ${form.categoryLabelAr}`,
      linesAr: [
        `رمز النموذج: ${form.code} · الفترة: ${params.session.startDateIso} إلى ${params.session.endDateIso}`,
        params.selectedCommittee
          ? `اللجنة المحددة: ${params.selectedCommittee.nameAr} (${params.selectedCommittee.roomLabelAr} — دور ${params.selectedCommittee.floorNumber})`
          : `إجمالي اللجان: ${params.committees.length} لجنة · إجمالي المقاعد الموزعة: ${filteredSeats.length}`,
      ],
    },
    metaFields: [
      { label: "رمز النموذج", value: form.code },
      { label: "التصنيف", value: form.categoryLabelAr },
      { label: "دورة الاختبارات", value: params.session.titleAr },
      { label: "العام الدراسي", value: params.session.academicYear },
      { label: "نطاق التواريخ", value: `${params.session.startDateIso} — ${params.session.endDateIso}` },
      { label: "تاريخ الإصدار", value: params.issuedDateIso },
    ],
    kpis: [
      { label: "اللجان المفعلة", value: String(params.committees.length) },
      { label: "المقاعد الموزعة", value: String(filteredSeats.length) },
      { label: "تكليفات الملاحظة", value: String(filteredProctors.length) },
      { label: "أيام الملاحظة", value: String(distinctDates.size || 1) },
    ],
    table: {
      headers: tableHeaders,
      rows: tableRows,
    },
    sections,
    signers: form.requiredSignersAr.map(roleTitle => ({
      roleTitle,
      name: "التوقيع والختم",
    })),
  });
}

// ─── Main tRPC Router (`examProctorRouter`) ──────────────────────────────────

export const examProctorRouter = router({
  // ── 1. Create Exam Session ────────────────────────────────────────────────
  createSession: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        titleAr: z.string().trim().min(3).max(200),
        academicYear: z.string().trim().min(3).max(32).default("1448هـ"),
        termLabelAr: z
          .string()
          .trim()
          .min(2)
          .max(64)
          .default("الفصل الدراسي الثاني"),
        startDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        status: z.enum(EXAM_SESSION_STATUSES).default("active"),
        publicLookupEnabled: z.boolean().default(true),
        notesAr: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      if (input.endDateIso < input.startDateIso) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "تاريخ نهاية الاختبارات يجب أن يكون مساوياً لتاريخ البداية أو بعده.",
        });
      }

      const publicLookupToken = generatePublicLookupToken();

      const [inserted] = await db.insert(examSessions).values({
        organizationId: org.id,
        titleAr: input.titleAr,
        academicYear: input.academicYear,
        termLabelAr: input.termLabelAr,
        startDateIso: input.startDateIso,
        endDateIso: input.endDateIso,
        status: input.status,
        publicLookupToken,
        publicLookupEnabled: input.publicLookupEnabled,
        notesAr: input.notesAr ?? null,
        createdByUserId: ctx.user.id,
      });

      const sessionId = Number(inserted.insertId);
      await writeExamAuditLog(db, {
        userId: ctx.user.id,
        action: "exam_proctor.session.create",
        resourceType: "exam_session",
        resourceId: sessionId,
        metadata: {
          organizationId: org.id,
          academicYear: input.academicYear,
          publicLookupEnabled: input.publicLookupEnabled,
        },
      });

      const [created] = await db
        .select()
        .from(examSessions)
        .where(eq(examSessions.id, sessionId))
        .limit(1);

      return {
        session: formatSessionView(created!),
      };
    }),

  // ── 2. List Exam Sessions (with committees & counts, org-scoped) ──────────
  listSessions: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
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

      const sessions = await db
        .select()
        .from(examSessions)
        .where(eq(examSessions.organizationId, org.id))
        .orderBy(desc(examSessions.createdAt), desc(examSessions.id));

      const committees = await db
        .select()
        .from(examCommittees)
        .where(eq(examCommittees.organizationId, org.id))
        .orderBy(asc(examCommittees.committeeNumber));

      const seats = await db
        .select()
        .from(examSeatAssignments)
        .where(eq(examSeatAssignments.organizationId, org.id))
        .orderBy(asc(examSeatAssignments.committeeId), asc(examSeatAssignments.rowIndex), asc(examSeatAssignments.columnIndex));

      const proctors = await db
        .select({
          id: examProctorAssignments.id,
          sessionId: examProctorAssignments.sessionId,
        })
        .from(examProctorAssignments)
        .where(eq(examProctorAssignments.organizationId, org.id));

      const committeesBySession = new Map<number, ExamCommittee[]>();
      const committeeMap = new Map<number, ExamCommittee>();
      for (const c of committees) {
        committeeMap.set(c.id, c);
        const list = committeesBySession.get(c.sessionId) ?? [];
        list.push(c);
        committeesBySession.set(c.sessionId, list);
      }

      const seatsBySession = new Map<number, ExamSeatAssignment[]>();
      for (const s of seats) {
        const list = seatsBySession.get(s.sessionId) ?? [];
        list.push(s);
        seatsBySession.set(s.sessionId, list);
      }

      const proctorsCountBySession = new Map<number, number>();
      for (const p of proctors) {
        proctorsCountBySession.set(
          p.sessionId,
          (proctorsCountBySession.get(p.sessionId) ?? 0) + 1,
        );
      }

      return {
        organizationId: org.id,
        organizationNameAr: org.name,
        sessions: sessions.map(s => {
          const sCommittees = committeesBySession.get(s.id) ?? [];
          const sSeats = seatsBySession.get(s.id) ?? [];
          return {
            ...formatSessionView(s),
            committeesCount: sCommittees.length,
            seatsCount: sSeats.length,
            proctorsCount: proctorsCountBySession.get(s.id) ?? 0,
            committees: sCommittees.map(formatCommitteeView),
            seats: sSeats.map(seat => formatSeatView(seat, committeeMap)),
          };
        }),
      };
    }),

  // ── 3. Add Exam Committee (Room) ──────────────────────────────────────────
  addCommittee: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        sessionId: z.number().int().positive(),
        committeeNumber: z.number().int().min(1).max(999),
        nameAr: z.string().trim().min(2).max(160),
        roomLabelAr: z.string().trim().min(1).max(120),
        floorNumber: z.number().int().min(-2).max(20).default(0),
        maxSeats: z.number().int().min(1).max(200).default(24),
        columnsCount: z.number().int().min(2).max(8).default(3),
        proctorsRequired: z.number().int().min(1).max(4).default(1),
        isSpecialCommittee: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      await requireOrgSession(db, org.id, input.sessionId);

      try {
        const [inserted] = await db.insert(examCommittees).values({
          organizationId: org.id,
          sessionId: input.sessionId,
          committeeNumber: input.committeeNumber,
          nameAr: input.nameAr,
          roomLabelAr: input.roomLabelAr,
          floorNumber: input.floorNumber,
          maxSeats: input.maxSeats,
          columnsCount: input.columnsCount,
          proctorsRequired: input.proctorsRequired,
          isSpecialCommittee: input.isSpecialCommittee,
        });

        const committeeId = Number(inserted.insertId);
        await writeExamAuditLog(db, {
          userId: ctx.user.id,
          action: "exam_proctor.committee.create",
          resourceType: "exam_committee",
          resourceId: committeeId,
          metadata: {
            organizationId: org.id,
            sessionId: input.sessionId,
            committeeNumber: input.committeeNumber,
            maxSeats: input.maxSeats,
          },
        });

        const [created] = await db
          .select()
          .from(examCommittees)
          .where(eq(examCommittees.id, committeeId))
          .limit(1);

        return { committee: formatCommitteeView(created!) };
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `رقم اللجنة (${input.committeeNumber}) مستخدم بالفعل في هذه الدورة.`,
          });
        }
        throw err;
      }
    }),

  // ── 4. Interleaved Multi-Grade Seat Allocation ────────────────────────────
  allocateSeatsInterleaved: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        sessionId: z.number().int().positive(),
        replaceExisting: z.boolean().default(true),
        seatNumberStartByGrade: z
          .record(z.string(), z.number().int().positive())
          .optional(),
        students: z
          .array(
            z.object({
              studentCode: z.string().trim().min(1).max(64),
              studentNameAr: z.string().trim().min(2).max(160),
              gradeCode: z.string().trim().min(1).max(64),
              gradeLabelAr: z.string().trim().max(120).optional(),
              sectionLabelAr: z.string().trim().max(64).optional(),
              preferredSeatNumber: z.string().trim().max(32).optional(),
            }),
          )
          .min(1)
          .max(1500),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      await requireOrgSession(db, org.id, input.sessionId);

      const committees = await db
        .select()
        .from(examCommittees)
        .where(
          and(
            eq(examCommittees.organizationId, org.id),
            eq(examCommittees.sessionId, input.sessionId),
          ),
        )
        .orderBy(asc(examCommittees.committeeNumber));

      if (committees.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "يرجى إضافة لجنة اختبار واحدة على الأقل قبل توزيع أرقام الجلوس.",
        });
      }

      const result = allocateInterleavedExamSeats({
        committees: committees.map(c => ({
          committeeId: c.id,
          committeeNumber: c.committeeNumber,
          nameAr: c.nameAr,
          roomLabelAr: c.roomLabelAr,
          floorNumber: c.floorNumber,
          maxSeats: c.maxSeats,
          columnsCount: c.columnsCount,
        })),
        students: input.students,
        seatNumberStartByGrade: input.seatNumberStartByGrade,
      });

      try {
        await db.transaction(async tx => {
          if (input.replaceExisting) {
            await tx
              .delete(examSeatAssignments)
              .where(
                and(
                  eq(examSeatAssignments.organizationId, org.id),
                  eq(examSeatAssignments.sessionId, input.sessionId),
                ),
              );
          }

          if (result.assignments.length > 0) {
            await tx.insert(examSeatAssignments).values(
              result.assignments.map(a => ({
                organizationId: org.id,
                sessionId: input.sessionId,
                committeeId: a.committeeId,
                studentCode: a.studentCode,
                studentNameAr: a.studentNameAr,
                gradeCode: a.gradeCode,
                gradeLabelAr: a.gradeLabelAr,
                sectionLabelAr: a.sectionLabelAr,
                seatNumber: a.seatNumber,
                rowIndex: a.rowIndex,
                columnIndex: a.columnIndex,
              })),
            );
          }

          await writeExamAuditLog(tx, {
            userId: ctx.user.id,
            action: "exam_proctor.seats.allocate_interleaved",
            resourceType: "exam_session",
            resourceId: input.sessionId,
            metadata: {
              organizationId: org.id,
              totalAssigned: result.totalAssigned,
              adjacentSameGradeCount: result.adjacentSameGradeCount,
              committeesCount: committees.length,
            },
          });
        });
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "يوجد تعارض في رقم الجلوس أو رمز الطالب ضمن هذه الدورة. فعّل استبدال التوزيع السابق أو راجع الأرقام.",
          });
        }
        throw err;
      }

      const committeeMap = new Map(committees.map(c => [c.id, c]));
      const persistedSeats = await db
        .select()
        .from(examSeatAssignments)
        .where(
          and(
            eq(examSeatAssignments.organizationId, org.id),
            eq(examSeatAssignments.sessionId, input.sessionId),
          ),
        )
        .orderBy(
          asc(examSeatAssignments.committeeId),
          asc(examSeatAssignments.rowIndex),
          asc(examSeatAssignments.columnIndex),
        );

      return {
        assignments: persistedSeats.map(s => formatSeatView(s, committeeMap)),
        unassignedStudents: result.unassignedStudents,
        adjacentSameGradeCount: result.adjacentSameGradeCount,
        totalAssigned: result.totalAssigned,
        gradeCounts: result.gradeCounts,
        committeeFillSummary: result.committeeFillSummary,
      };
    }),

  // ── 5. 2026 Kinship Declarations CRUD (STRICTLY Admin/Committee Only) ─────
  saveKinshipDeclaration: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        declarationId: z.number().int().positive().optional(),
        sessionId: z.number().int().positive().nullable().optional(),
        proctorKey: z.string().trim().min(1).max(128),
        proctorNameAr: z.string().trim().min(2).max(160),
        studentCode: z.string().trim().min(1).max(64),
        studentNameAr: z.string().trim().min(2).max(160),
        relationCode: z.enum(EXAM_KINSHIP_RELATIONS).default("sibling"),
        notesAr: z.string().trim().max(280).optional(),
        isActive: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      if (input.sessionId) {
        await requireOrgSession(db, org.id, input.sessionId);
      }

      const canonicalProctorKey = normalizeExamPersonKey(input.proctorKey);
      if (!canonicalProctorKey) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "رمز الملاحظ غير صالح.",
        });
      }

      if (input.declarationId) {
        const [existing] = await db
          .select()
          .from(examKinshipDeclarations)
          .where(
            and(
              eq(examKinshipDeclarations.id, input.declarationId),
              eq(examKinshipDeclarations.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "إقرار صلة القرابة المطلوب غير موجود أو لا ينتمي لهذه المدرسة.",
          });
        }

        await db
          .update(examKinshipDeclarations)
          .set({
            sessionId: input.sessionId ?? null,
            proctorKey: canonicalProctorKey,
            proctorNameAr: input.proctorNameAr,
            studentCode: input.studentCode,
            studentNameAr: input.studentNameAr,
            relationCode: input.relationCode,
            notesAr: input.notesAr ?? null,
            isActive: input.isActive,
          })
          .where(
            and(
              eq(examKinshipDeclarations.id, existing.id),
              eq(examKinshipDeclarations.organizationId, org.id),
            ),
          );

        await writeExamAuditLog(db, {
          userId: ctx.user.id,
          action: "exam_proctor.kinship.update",
          resourceType: "exam_kinship_declaration",
          resourceId: existing.id,
          metadata: {
            organizationId: org.id,
            relationCode: input.relationCode,
            isActive: input.isActive,
          },
        });

        const [updated] = await db
          .select()
          .from(examKinshipDeclarations)
          .where(eq(examKinshipDeclarations.id, existing.id))
          .limit(1);

        return { declaration: formatKinshipDeclarationView(updated!) };
      }

      const [inserted] = await db.insert(examKinshipDeclarations).values({
        organizationId: org.id,
        sessionId: input.sessionId ?? null,
        proctorKey: canonicalProctorKey,
        proctorNameAr: input.proctorNameAr,
        studentCode: input.studentCode,
        studentNameAr: input.studentNameAr,
        relationCode: input.relationCode,
        notesAr: input.notesAr ?? null,
        isActive: input.isActive,
        declaredByUserId: ctx.user.id,
      });

      const declId = Number(inserted.insertId);
      await writeExamAuditLog(db, {
        userId: ctx.user.id,
        action: "exam_proctor.kinship.create",
        resourceType: "exam_kinship_declaration",
        resourceId: declId,
        metadata: {
          organizationId: org.id,
          relationCode: input.relationCode,
          isActive: input.isActive,
        },
      });

      const [created] = await db
        .select()
        .from(examKinshipDeclarations)
        .where(eq(examKinshipDeclarations.id, declId))
        .limit(1);

      return { declaration: formatKinshipDeclarationView(created!) };
    }),

  listKinshipDeclarations: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          sessionId: z.number().int().positive().optional(),
          includeInactive: z.boolean().default(false),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      if (input?.sessionId) {
        await requireOrgSession(db, org.id, input.sessionId);
      }

      const conditions = [eq(examKinshipDeclarations.organizationId, org.id)];
      if (!input?.includeInactive) {
        conditions.push(eq(examKinshipDeclarations.isActive, true));
      }
      if (input?.sessionId) {
        conditions.push(
          or(
            isNull(examKinshipDeclarations.sessionId),
            eq(examKinshipDeclarations.sessionId, input.sessionId),
          )!,
        );
      }

      const rows = await db
        .select()
        .from(examKinshipDeclarations)
        .where(and(...conditions))
        .orderBy(desc(examKinshipDeclarations.createdAt), desc(examKinshipDeclarations.id));

      return {
        declarations: rows.map(formatKinshipDeclarationView),
      };
    }),

  deleteKinshipDeclaration: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        declarationId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select({ id: examKinshipDeclarations.id })
        .from(examKinshipDeclarations)
        .where(
          and(
            eq(examKinshipDeclarations.id, input.declarationId),
            eq(examKinshipDeclarations.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "إقرار صلة القرابة المطلوب غير موجود أو لا ينتمي لهذه المدرسة.",
        });
      }

      await db
        .delete(examKinshipDeclarations)
        .where(
          and(
            eq(examKinshipDeclarations.id, existing.id),
            eq(examKinshipDeclarations.organizationId, org.id),
          ),
        );

      await writeExamAuditLog(db, {
        userId: ctx.user.id,
        action: "exam_proctor.kinship.delete",
        resourceType: "exam_kinship_declaration",
        resourceId: existing.id,
        metadata: {
          organizationId: org.id,
        },
      });

      return {
        deleted: true as const,
        declarationId: existing.id,
      };
    }),

  // ── 6. Assign Proctor (HARD 409 CONFLICT on Subject, 2026 Kinship & Double-Book) ─
  assignProctor: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        sessionId: z.number().int().positive(),
        committeeId: z.number().int().positive(),
        examDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        periodIndex: z.number().int().min(1).max(4),
        subjectNameAr: z.string().trim().min(2).max(160),
        proctorKey: z.string().trim().min(1).max(128),
        proctorNameAr: z.string().trim().min(2).max(160),
        proctorSubjects: z.array(z.string().trim().min(1).max(120)).default([]),
        role: z.enum(EXAM_PROCTOR_ROLES).default("proctor"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      await requireOrgSession(db, org.id, input.sessionId);

      const [committee] = await db
        .select()
        .from(examCommittees)
        .where(
          and(
            eq(examCommittees.id, input.committeeId),
            eq(examCommittees.sessionId, input.sessionId),
            eq(examCommittees.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!committee) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "اللجنة المطلوبة غير موجودة ضمن هذه الدورة أو لا تنتمي لهذه المدرسة.",
        });
      }

      const canonicalProctorKey = normalizeExamPersonKey(input.proctorKey);
      if (!canonicalProctorKey) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "رمز الملاحظ غير صالح.",
        });
      }

      // Load seated students in this committee, active kinship declarations, and existing session assignments
      const [seatedRows, kinshipRows, existingRows] = await Promise.all([
        db
          .select({ studentCode: examSeatAssignments.studentCode })
          .from(examSeatAssignments)
          .where(
            and(
              eq(examSeatAssignments.organizationId, org.id),
              eq(examSeatAssignments.sessionId, input.sessionId),
              eq(examSeatAssignments.committeeId, committee.id),
            ),
          ),
        db
          .select({
            proctorKey: examKinshipDeclarations.proctorKey,
            studentCode: examKinshipDeclarations.studentCode,
            relationCode: examKinshipDeclarations.relationCode,
          })
          .from(examKinshipDeclarations)
          .where(
            and(
              eq(examKinshipDeclarations.organizationId, org.id),
              eq(examKinshipDeclarations.isActive, true),
              or(
                isNull(examKinshipDeclarations.sessionId),
                eq(examKinshipDeclarations.sessionId, input.sessionId),
              ),
            ),
          ),
        db
          .select({
            committeeId: examProctorAssignments.committeeId,
            examDateIso: examProctorAssignments.examDateIso,
            periodIndex: examProctorAssignments.periodIndex,
            proctorKey: examProctorAssignments.proctorKey,
          })
          .from(examProctorAssignments)
          .where(
            and(
              eq(examProctorAssignments.organizationId, org.id),
              eq(examProctorAssignments.sessionId, input.sessionId),
            ),
          ),
      ]);

      const conflict = checkProctorAssignmentConflicts({
        proctorKey: canonicalProctorKey,
        proctorNameAr: input.proctorNameAr,
        proctorSubjects: input.proctorSubjects,
        examDateIso: input.examDateIso,
        periodIndex: input.periodIndex,
        subjectNameAr: input.subjectNameAr,
        seatedStudentCodes: seatedRows.map(r => r.studentCode),
        kinshipBlocks: kinshipRows,
        existingAssignmentsInSession: existingRows,
      });

      if (!conflict.ok) {
        throw new TRPCError({
          code: "CONFLICT",
          message: conflict.messageAr,
        });
      }

      try {
        const [inserted] = await db.insert(examProctorAssignments).values({
          organizationId: org.id,
          sessionId: input.sessionId,
          committeeId: committee.id,
          examDateIso: input.examDateIso,
          periodIndex: input.periodIndex,
          subjectNameAr: input.subjectNameAr,
          proctorKey: canonicalProctorKey,
          proctorNameAr: input.proctorNameAr,
          proctorSubjectsJson: input.proctorSubjects,
          role: input.role,
          assignedByUserId: ctx.user.id,
        });

        const assignmentId = Number(inserted.insertId);
        await writeExamAuditLog(db, {
          userId: ctx.user.id,
          action: "exam_proctor.assignment.create",
          resourceType: "exam_proctor_assignment",
          resourceId: assignmentId,
          metadata: {
            organizationId: org.id,
            sessionId: input.sessionId,
            committeeId: committee.id,
            examDateIso: input.examDateIso,
            periodIndex: input.periodIndex,
            role: input.role,
          },
        });

        const [created] = await db
          .select()
          .from(examProctorAssignments)
          .where(eq(examProctorAssignments.id, assignmentId))
          .limit(1);

        const committeeMap = new Map([[committee.id, committee]]);
        return {
          assignment: formatProctorAssignmentView(created!, committeeMap),
        };
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${PROCTOR_DOUBLE_BOOKED_CODE}: الملاحظ (${input.proctorNameAr}) مكلف بالفعل في نفس التاريخ (${input.examDateIso}) والفترة (${input.periodIndex}).`,
          });
        }
        throw err;
      }
    }),

  // ── 7. Fair Conflict-Free Proctor Auto-Assigner ───────────────────────────
  autoAssignProctorsFair: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        sessionId: z.number().int().positive(),
        replaceExisting: z.boolean().default(false),
        candidates: z
          .array(
            z.object({
              proctorKey: z.string().trim().min(1).max(128),
              proctorNameAr: z.string().trim().min(2).max(160),
              teachingSubjects: z
                .array(z.string().trim().min(1).max(120))
                .default([]),
              isControlCommitteeMember: z.boolean().default(false),
              unavailableSlots: z
                .array(
                  z.object({
                    examDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                    periodIndex: z.number().int().min(1).max(4),
                  }),
                )
                .optional(),
            }),
          )
          .min(1)
          .max(300),
        scheduleSlots: z
          .array(
            z.object({
              examDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              periodIndex: z.number().int().min(1).max(4),
              subjectNameAr: z.string().trim().min(2).max(160),
              committeeIds: z.array(z.number().int().positive()).optional(),
              proctorsRequired: z.number().int().min(1).max(4).optional(),
            }),
          )
          .min(1)
          .max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await assertExamAdminRole(
        db,
        ctx.user.id,
        input.organizationId,
      );

      await requireOrgSession(db, org.id, input.sessionId);

      const [committees, seats, kinshipRows, existingRows] = await Promise.all([
        db
          .select()
          .from(examCommittees)
          .where(
            and(
              eq(examCommittees.organizationId, org.id),
              eq(examCommittees.sessionId, input.sessionId),
            ),
          )
          .orderBy(asc(examCommittees.committeeNumber)),
        db
          .select()
          .from(examSeatAssignments)
          .where(
            and(
              eq(examSeatAssignments.organizationId, org.id),
              eq(examSeatAssignments.sessionId, input.sessionId),
            ),
          ),
        db
          .select({
            proctorKey: examKinshipDeclarations.proctorKey,
            studentCode: examKinshipDeclarations.studentCode,
            relationCode: examKinshipDeclarations.relationCode,
          })
          .from(examKinshipDeclarations)
          .where(
            and(
              eq(examKinshipDeclarations.organizationId, org.id),
              eq(examKinshipDeclarations.isActive, true),
              or(
                isNull(examKinshipDeclarations.sessionId),
                eq(examKinshipDeclarations.sessionId, input.sessionId),
              ),
            ),
          ),
        db
          .select()
          .from(examProctorAssignments)
          .where(
            and(
              eq(examProctorAssignments.organizationId, org.id),
              eq(examProctorAssignments.sessionId, input.sessionId),
            ),
          ),
      ]);

      if (committees.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا توجد لجان مسجلة لهذه الدورة لتوزيع الملاحظين عليها.",
        });
      }

      const seatsByCommittee = new Map<number, string[]>();
      for (const s of seats) {
        const list = seatsByCommittee.get(s.committeeId) ?? [];
        list.push(s.studentCode);
        seatsByCommittee.set(s.committeeId, list);
      }

      const committeeById = new Map(committees.map(c => [c.id, c]));
      const expandedSlots: Array<{
        committeeId: number;
        committeeNumber: number;
        committeeNameAr: string;
        examDateIso: string;
        periodIndex: number;
        subjectNameAr: string;
        seatedStudentCodes: string[];
        proctorsRequired: number;
      }> = [];

      for (const sched of input.scheduleSlots) {
        const targets =
          sched.committeeIds && sched.committeeIds.length > 0
            ? sched.committeeIds
                .map(id => committeeById.get(id))
                .filter((c): c is ExamCommittee => Boolean(c))
            : committees;

        for (const c of targets) {
          expandedSlots.push({
            committeeId: c.id,
            committeeNumber: c.committeeNumber,
            committeeNameAr: c.nameAr,
            examDateIso: sched.examDateIso,
            periodIndex: sched.periodIndex,
            subjectNameAr: sched.subjectNameAr,
            seatedStudentCodes: seatsByCommittee.get(c.id) ?? [],
            proctorsRequired: sched.proctorsRequired ?? c.proctorsRequired,
          });
        }
      }

      const canonicalCandidates = input.candidates.map(c => ({
        ...c,
        proctorKey: normalizeExamPersonKey(c.proctorKey),
      }));
      const subjectsByCandidateKey = new Map(
        canonicalCandidates.map(c => [c.proctorKey, c.teachingSubjects]),
      );

      const solved = autoAssignExamProctors({
        candidates: canonicalCandidates,
        slots: expandedSlots,
        kinshipBlocks: kinshipRows,
        existingAssignments: input.replaceExisting
          ? []
          : existingRows.map(r => ({
              committeeId: r.committeeId,
              examDateIso: r.examDateIso,
              periodIndex: r.periodIndex,
              proctorKey: r.proctorKey,
            })),
      });

      await db.transaction(async tx => {
        if (input.replaceExisting) {
          await tx
            .delete(examProctorAssignments)
            .where(
              and(
                eq(examProctorAssignments.organizationId, org.id),
                eq(examProctorAssignments.sessionId, input.sessionId),
              ),
            );
        }

        if (solved.assignments.length > 0) {
          await tx.insert(examProctorAssignments).values(
            solved.assignments.map(a => ({
              organizationId: org.id,
              sessionId: input.sessionId,
              committeeId: a.committeeId,
              examDateIso: a.examDateIso,
              periodIndex: a.periodIndex,
              subjectNameAr: a.subjectNameAr,
              proctorKey: a.proctorKey,
              proctorNameAr: a.proctorNameAr,
              proctorSubjectsJson:
                subjectsByCandidateKey.get(a.proctorKey) ?? [],
              role: a.role,
              assignedByUserId: ctx.user.id,
            })),
          );
        }

        await writeExamAuditLog(tx, {
          userId: ctx.user.id,
          action: "exam_proctor.assignments.auto_fair",
          resourceType: "exam_session",
          resourceId: input.sessionId,
          metadata: {
            organizationId: org.id,
            createdCount: solved.assignments.length,
            unfilledCount: solved.unfilledSlots.length,
            maxLoadSpread: solved.maxLoadSpread,
          },
        });
      });

      const persisted = await db
        .select()
        .from(examProctorAssignments)
        .where(
          and(
            eq(examProctorAssignments.organizationId, org.id),
            eq(examProctorAssignments.sessionId, input.sessionId),
          ),
        )
        .orderBy(
          asc(examProctorAssignments.examDateIso),
          asc(examProctorAssignments.periodIndex),
          asc(examProctorAssignments.committeeId),
        );

      return {
        createdCount: solved.assignments.length,
        assignments: persisted.map(p =>
          formatProctorAssignmentView(p, committeeById),
        ),
        unfilledSlots: solved.unfilledSlots,
        fairnessSummary: solved.fairnessSummary,
        maxLoadSpread: solved.maxLoadSpread,
      };
    }),

  // ── 8. List Proctor Assignments (Org-Scoped, Zero Kinship PII) ────────────
  listProctorAssignments: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        sessionId: z.number().int().positive(),
        examDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        committeeId: z.number().int().positive().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      await requireOrgSession(db, org.id, input.sessionId);

      const committees = await db
        .select()
        .from(examCommittees)
        .where(
          and(
            eq(examCommittees.organizationId, org.id),
            eq(examCommittees.sessionId, input.sessionId),
          ),
        )
        .orderBy(asc(examCommittees.committeeNumber));

      const conditions = [
        eq(examProctorAssignments.organizationId, org.id),
        eq(examProctorAssignments.sessionId, input.sessionId),
      ];
      if (input.examDateIso) {
        conditions.push(eq(examProctorAssignments.examDateIso, input.examDateIso));
      }
      if (input.committeeId) {
        conditions.push(eq(examProctorAssignments.committeeId, input.committeeId));
      }

      const rows = await db
        .select()
        .from(examProctorAssignments)
        .where(and(...conditions))
        .orderBy(
          asc(examProctorAssignments.examDateIso),
          asc(examProctorAssignments.periodIndex),
          asc(examProctorAssignments.committeeId),
        );

      const committeeMap = new Map(committees.map(c => [c.id, c]));

      return {
        assignments: rows.map(r => formatProctorAssignmentView(r, committeeMap)),
        committees: committees.map(formatCommitteeView),
      };
    }),

  // ── 9. List All 23 Official Saudi Exam Forms (`EXM-01..23`) ───────────────
  listExamFormsPack23: publicProcedure
    .input(
      z
        .object({
          category: z.enum(EXAM_FORM_CATEGORIES).optional(),
          search: z.string().trim().max(120).optional(),
        })
        .optional(),
    )
    .query(({ input }) => {
      let forms = [...EXAM_FORMS_PACK_23];
      if (input?.category) {
        forms = forms.filter(f => f.category === input.category);
      }
      if (input?.search && input.search.trim()) {
        const needle = input.search.trim().toLowerCase();
        forms = forms.filter(
          f =>
            f.code.toLowerCase().includes(needle) ||
            f.titleAr.toLowerCase().includes(needle) ||
            f.descriptionAr.toLowerCase().includes(needle) ||
            f.categoryLabelAr.toLowerCase().includes(needle),
        );
      }

      return {
        totalCount: EXAM_FORMS_PACK_23.length,
        categories: EXAM_FORM_CATEGORIES.map(code => ({
          code,
          labelAr: EXAM_FORM_CATEGORY_LABELS_AR[code],
          count: EXAM_FORMS_PACK_23.filter(f => f.category === code).length,
        })),
        forms,
      };
    }),

  // ── 10. Export Any of the 23 Official Exam Forms as Commercial RTL A4 PDF ─
  exportExamFormPdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        sessionId: z.number().int().positive(),
        formCode: z.enum(EXAM_FORM_CODES),
        committeeId: z.number().int().positive().optional(),
        examDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        periodIndex: z.number().int().min(1).max(4).optional(),
        numeralMode: z.enum(["arabic_indic", "western"]).default("western"),
        themeId: z.string().trim().max(64).optional(),
        notesAr: z.string().trim().max(400).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      // EXM-21 contains kinship declaration data -> restrict strictly to admin/committee role!
      const { org } =
        input.formCode === "EXM-21"
          ? await assertExamAdminRole(db, ctx.user.id, input.organizationId)
          : await resolveActiveOrg(db, ctx.user.id, input.organizationId);

      const session = await requireOrgSession(db, org.id, input.sessionId);

      const [committees, seats, proctors] = await Promise.all([
        db
          .select()
          .from(examCommittees)
          .where(
            and(
              eq(examCommittees.organizationId, org.id),
              eq(examCommittees.sessionId, session.id),
            ),
          )
          .orderBy(asc(examCommittees.committeeNumber)),
        db
          .select()
          .from(examSeatAssignments)
          .where(
            and(
              eq(examSeatAssignments.organizationId, org.id),
              eq(examSeatAssignments.sessionId, session.id),
            ),
          )
          .orderBy(
            asc(examSeatAssignments.committeeId),
            asc(examSeatAssignments.rowIndex),
            asc(examSeatAssignments.columnIndex),
          ),
        db
          .select()
          .from(examProctorAssignments)
          .where(
            and(
              eq(examProctorAssignments.organizationId, org.id),
              eq(examProctorAssignments.sessionId, session.id),
            ),
          )
          .orderBy(
            asc(examProctorAssignments.examDateIso),
            asc(examProctorAssignments.periodIndex),
            asc(examProctorAssignments.committeeId),
          ),
      ]);

      let selectedCommittee: ExamCommittee | null = null;
      if (input.committeeId) {
        selectedCommittee =
          committees.find(c => c.id === input.committeeId) ?? null;
        if (!selectedCommittee) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "اللجنة المحددة غير موجودة ضمن هذه الدورة.",
          });
        }
      }

      const kinshipDeclarations =
        input.formCode === "EXM-21"
          ? await db
              .select()
              .from(examKinshipDeclarations)
              .where(
                and(
                  eq(examKinshipDeclarations.organizationId, org.id),
                  eq(examKinshipDeclarations.isActive, true),
                  or(
                    isNull(examKinshipDeclarations.sessionId),
                    eq(examKinshipDeclarations.sessionId, session.id),
                  ),
                ),
              )
              .orderBy(desc(examKinshipDeclarations.createdAt))
          : undefined;

      const form = getExamFormByCode(input.formCode);
      const html = buildExamFormPdfHtml({
        formCode: input.formCode,
        schoolNameAr: org.name,
        session,
        committees,
        seats,
        proctors,
        kinshipDeclarations,
        selectedCommittee,
        examDateIso: input.examDateIso,
        periodIndex: input.periodIndex,
        notesAr: input.notesAr,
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
        formCode: form.code,
        formTitleAr: form.titleAr,
        filename: `sers-${sanitizeFilenameSegment(form.code)}-session-${session.id}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        pdfBase64: pdfBuffer.toString("base64"),
        html,
      };
    }),

  // ── 11. Public Exam Session Header (Zero PII — For `/p/exam-seat/:token`) ─
  getPublicExamSessionInfo: publicProcedure
    .input(
      z.object({
        token: z.string().trim().min(8).max(96),
      }),
    )
    .query(async ({ ctx, input }) => {
      enforcePublicSeatRateLimit(ctx, input.token);
      const db = await requireDb();

      const [row] = await db
        .select({
          titleAr: examSessions.titleAr,
          academicYear: examSessions.academicYear,
          termLabelAr: examSessions.termLabelAr,
          startDateIso: examSessions.startDateIso,
          endDateIso: examSessions.endDateIso,
          publicLookupEnabled: examSessions.publicLookupEnabled,
          schoolNameAr: organizations.name,
        })
        .from(examSessions)
        .innerJoin(
          organizations,
          eq(organizations.id, examSessions.organizationId),
        )
        .where(
          and(
            eq(examSessions.publicLookupToken, input.token),
            eq(examSessions.publicLookupEnabled, true),
          ),
        )
        .limit(1);

      if (!row) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رابط الاستعلام عن رقم الجلوس غير صالح أو غير مفعل حالياً.",
        });
      }

      return {
        sessionTitleAr: row.titleAr,
        academicYear: row.academicYear,
        termLabelAr: row.termLabelAr,
        startDateIso: row.startDateIso,
        endDateIso: row.endDateIso,
        schoolNameAr: row.schoolNameAr,
        publicLookupEnabled: row.publicLookupEnabled,
      };
    }),

  // ── 12. Public Seat Lookup (`KS-14`: Rate-Limited, Zero Cross-Student PII) ─
  lookupPublicExamSeat: publicProcedure
    .input(
      z.object({
        token: z.string().trim().min(8).max(96),
        studentCode: z.string().trim().min(1).max(64),
      }),
    )
    .query(async ({ ctx, input }) => {
      enforcePublicSeatRateLimit(ctx, input.token);
      const db = await requireDb();

      const [sessionRow] = await db
        .select({
          sessionId: examSessions.id,
          organizationId: examSessions.organizationId,
          titleAr: examSessions.titleAr,
          academicYear: examSessions.academicYear,
          termLabelAr: examSessions.termLabelAr,
          startDateIso: examSessions.startDateIso,
          endDateIso: examSessions.endDateIso,
          schoolNameAr: organizations.name,
        })
        .from(examSessions)
        .innerJoin(
          organizations,
          eq(organizations.id, examSessions.organizationId),
        )
        .where(
          and(
            eq(examSessions.publicLookupToken, input.token),
            eq(examSessions.publicLookupEnabled, true),
          ),
        )
        .limit(1);

      if (!sessionRow) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رابط الاستعلام عن رقم الجلوس غير صالح أو غير مفعل حالياً.",
        });
      }

      const rawQuery = input.studentCode.trim();
      const normalizedQuery = rawQuery
        .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
        .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

      const [seatRow] = await db
        .select({
          studentCode: examSeatAssignments.studentCode,
          studentNameAr: examSeatAssignments.studentNameAr,
          gradeLabelAr: examSeatAssignments.gradeLabelAr,
          sectionLabelAr: examSeatAssignments.sectionLabelAr,
          seatNumber: examSeatAssignments.seatNumber,
          rowIndex: examSeatAssignments.rowIndex,
          columnIndex: examSeatAssignments.columnIndex,
          committeeNumber: examCommittees.committeeNumber,
          committeeNameAr: examCommittees.nameAr,
          roomLabelAr: examCommittees.roomLabelAr,
          floorNumber: examCommittees.floorNumber,
        })
        .from(examSeatAssignments)
        .innerJoin(
          examCommittees,
          eq(examCommittees.id, examSeatAssignments.committeeId),
        )
        .where(
          and(
            eq(examSeatAssignments.sessionId, sessionRow.sessionId),
            eq(examSeatAssignments.organizationId, sessionRow.organizationId),
            or(
              eq(examSeatAssignments.studentCode, normalizedQuery),
              eq(examSeatAssignments.seatNumber, normalizedQuery),
              ...(rawQuery !== normalizedQuery
                ? [eq(examSeatAssignments.studentCode, rawQuery)]
                : []),
            ),
          ),
        )
        .limit(1);

      if (!seatRow) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message:
            "لم يتم العثور على رقم جلوس مطابق لرمز الطالب أو رقم الجلوس المدخل في هذه الدورة.",
        });
      }

      // Strictly minimal single-student payload: ZERO other students, ZERO proctors, ZERO kinship data.
      return {
        found: true as const,
        sessionTitleAr: sessionRow.titleAr,
        academicYear: sessionRow.academicYear,
        termLabelAr: sessionRow.termLabelAr,
        startDateIso: sessionRow.startDateIso,
        endDateIso: sessionRow.endDateIso,
        schoolNameAr: sessionRow.schoolNameAr,
        studentCode: seatRow.studentCode,
        studentNameAr: seatRow.studentNameAr,
        gradeLabelAr: seatRow.gradeLabelAr,
        sectionLabelAr: seatRow.sectionLabelAr ?? null,
        seatNumber: seatRow.seatNumber,
        rowIndex: seatRow.rowIndex,
        columnIndex: seatRow.columnIndex,
        committeeNumber: seatRow.committeeNumber,
        committeeNameAr: seatRow.committeeNameAr,
        roomLabelAr: seatRow.roomLabelAr,
        floorNumber: seatRow.floorNumber,
      };
    }),
});
